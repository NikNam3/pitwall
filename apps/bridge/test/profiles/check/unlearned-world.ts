// The unlearned-track world (task SESSIONVALUE; C62a "In a run", C86 "no data: the parent ± its spread"; R35, R40), shared
// by the held-out check's test and learning's: a track with learned rounds and a second track whose only sessions are
// one round, its lap level planted far from the level entry's declared default; the oracle is the from-scratch
// `sessionValue` of a session's own track level, starting from the profile's resolved value (the fold's learned value,
// else the declared default ± its spread) and updated by the observations of the given sessions of its round.
// Synthetic sessions only (C84).
import { known, tausAt, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { levelScale, sessionValue, termMembers, termVariance, type LapState } from '@pitwall/analysis';
import type { Estimator, ReadValue } from '@pitwall/engine/readers';
import { sessionName, statOf, type ChainInput, type ChainResult, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { chainInput, declaredOf, entry, field, ref, toy, toySession, TRACK, withGenerated, type SessionReadValue, type ToyLog } from '../learn/support.ts';
import { PLANTED } from './fold-world.ts';

/** The level toy's entry (the track's lap level, kind 1) and the downstream toy's (each driver's lap less it). */
export const BASE_KEY = 'toy.base';
export const WARM_KEY = 'toy.warm';

/** The level entry's declared default (a toy's, not a research value) and its spread. */
export const DECLARED = { value: 2000, spread: 200 } as const;

/** The track learned from four rounds, and its planted level. */
export const LEARNED_TRACK: ProfileId = TRACK;
export const LEARNED_LEVEL = 1000;

/** The track whose only sessions are round `solo` (a practice, then a race), and its planted level, far from `DECLARED`. */
export const SOLO_TRACK: ProfileId = 'track:11';
export const SOLO_LEVEL = 1500;
export const SOLO_ROUND = 'solo';
export const SOLO_UIDS = { practice: 61, race: 62 } as const;

/** The track level a downstream read names at the lap's session, on the lap's own track (a `levelReads` read, R40). */
const minusLevel = (read: SessionReadValue, _profile: string, _rl: unknown, session: Parameters<SessionReadValue>[2]): number => {
  // the toy statistic does not carry the track: read both, the one the session's track holds answers
  const own = session === undefined ? undefined : (soloSession(session) ? read(SOLO_TRACK, BASE_KEY, session) : read(LEARNED_TRACK, BASE_KEY, session));
  return own !== undefined && own.value.known ? own.value.value : 0;
};

const SOLO_NAMES = new Set(Object.values(SOLO_UIDS).map((uid) => String(1000 + uid)));
const soloSession = (session: NonNullable<Parameters<SessionReadValue>[2]>): boolean => SOLO_NAMES.has(session.sessionUid);

/** `toy-base`, each track's lap level (kind 1); `toy-warm`, each driver's lap less its session's track level (`levelReads: ['toy-base']`). */
export function unlearnedToys(log: ToyLog = []) {
  return {
    log,
    estimators: [
      toy({ id: 'toy-base', key: BASE_KEY, who: 'track', log, discount: 'identity' }),
      toy({ id: 'toy-warm', key: WARM_KEY, who: 'driver', log, reads: ['toy-base'], levelReads: ['toy-base'], minus: minusLevel }),
    ] as Estimator<unknown>[],
    entries: [
      entry(BASE_KEY, 'track', { estimator: 'toy-base', kind: 1, range: [0, 4000], value: DECLARED.value, spread: DECLARED.spread }),
      entry(WARM_KEY, 'driver', { estimator: 'toy-warm' }),
    ],
  };
}

/**
 * Four rounds of a practice and a race on `LEARNED_TRACK` at ≈ `LEARNED_LEVEL`, then round `solo` on `SOLO_TRACK` at
 * `SOLO_LEVEL`: a practice (2 days old) and a race (1). Every AI driver at its planted offset from its session's level,
 * a person in every session at its own.
 */
export function unlearnedWorld(): ChainSession[] {
  const slots = (base: number) => field({ base, offsets: PLANTED.ai, wobble: 2, person: base + PLANTED.person });
  const out: ChainSession[] = [];
  for (let r = 0; r < 4; r += 1) {
    out.push(
      toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, daysOld: 7 * r + 5, slots: slots(LEARNED_LEVEL + 2 * r) }),
      toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, daysOld: 7 * r + 4, slots: slots(LEARNED_LEVEL + 2 * r + 1) }),
    );
  }
  out.push(
    toySession({ uid: SOLO_UIDS.practice, kind: 'practice', round: SOLO_ROUND, track: SOLO_TRACK, daysOld: 2, slots: slots(SOLO_LEVEL) }),
    toySession({ uid: SOLO_UIDS.race, kind: 'race', round: SOLO_ROUND, track: SOLO_TRACK, daysOld: 1, slots: slots(SOLO_LEVEL) }),
  );
  return out;
}

/** Narrow planted τs of the solo track's level (a test's planted values, R35): a narrow round and session level. */
export const SOLO_NARROW_TAU = { tauRound: 5, tauSession: 5 } as const;

/**
 * The world's chain input (`excluded`: learning's per-profile exclusions; `soloTaus`: the solo track's level τs declared
 * at these values instead of the generated defaults).
 */
export const unlearnedInput = (o: { excluded?: ChainInput['excluded']; soloTaus?: { tauRound: number; tauSession: number } } = {}): ChainInput => {
  const toys = unlearnedToys();
  const entries = withGenerated(toys.entries);
  const override: Record<ValueRef, ProfileValue> = {};
  if (o.soloTaus !== undefined) {
    const plain = declaredOf(entries);
    for (const [suffix, v] of Object.entries(o.soloTaus)) {
      const d = plain(SOLO_TRACK, `${BASE_KEY}.${suffix}`);
      if (d === undefined) throw new Error(`no declared ${BASE_KEY}.${suffix} of ${SOLO_TRACK}`);
      override[ref(SOLO_TRACK, `${BASE_KEY}.${suffix}`)] = { ...d, value: known(v, 0) };
    }
  }
  return chainInput({
    ...toys,
    sessions: unlearnedWorld(),
    ...(o.soloTaus !== undefined && { declared: declaredOf(entries, override) }),
    ...(o.excluded !== undefined && { excluded: o.excluded }),
  });
};

/** A run's read: its learned value, else the declared default (the resolved value with nothing overridden). */
export const resolvedRead = (input: ChainInput, run: ChainResult | undefined): ReadValue => (p, k) => run?.values[p]?.[k] ?? input.declared(p, k);

/**
 * The oracle (math §3.2, R35, R40; C62a "In a run"): session `m`'s own value of `track`'s level, from scratch:
 * `sessionValue` of the track's resolved value (`run`'s learned value, else the declared default ± its spread), its term
 * variance from the same reads (`termMembers`, `termVariance`), the track's τs (else its population's), the AI stage's
 * observations of the given sessions of `m`'s round, `m` the target.
 */
export function oracleAt(input: ChainInput, run: ChainResult | undefined, sessions: readonly ChainSession[], m: ChainSession, track: ProfileId): ProfileValue | undefined {
  const read = resolvedRead(input, run);
  const start = read(track, BASE_KEY);
  if (start === undefined || !start.value.known) return undefined;
  const base = input.estimators.find((e) => e.id === 'toy-base') as Estimator<unknown>;
  const d = input.entries.find((x) => x.key === BASE_KEY);
  if (d === undefined) throw new Error('no level entry');
  const record = (p: ProfileId): Record<EntryKey, ProfileValue> => {
    const r: Record<EntryKey, ProfileValue> = {};
    for (const suffix of ['tauRound', 'tauSession']) {
      const v = read(p, `${BASE_KEY}.${suffix}`);
      if (v !== undefined) r[`${BASE_KEY}.${suffix}`] = v;
    }
    return r;
  };
  const taus = tausAt(record(track), BASE_KEY, 'unknown', record('track:population'));
  const kind = m.slice.kind === 'none' ? 'practice' : m.slice.kind;
  const difficulty = m.slice.settings.aiDifficulty.known ? m.slice.settings.aiDifficulty.value : null;
  const state: LapState = { progressLaps: 0, fuelKg: 0, setAgeLaps: 0, wearPct: 0, difficulty, race: kind === 'race' };
  const members = termMembers(input.entries, [base], BASE_KEY, { car: null, driver: null, role: 'ai', track }, { kind, difficulty, raceLength: 'unknown' }, state, 1);
  const coef = members.find((x) => x.ref === ref(track, BASE_KEY))?.coef ?? 0;
  const termVar = coef === 0 ? start.total ** 2 : termVariance(members, read) / (coef * coef);
  const round = sessions
    .filter((s) => s.round === m.round)
    .flatMap((s) => {
      const stat = statOf(base, s, 'ai', input);
      if (stat === undefined) return [];
      const obs = base.observe(stat, read, input.ctx).values[ref(track, BASE_KEY)];
      return obs === undefined ? [] : [{ session: sessionName(s.ref), obs }];
    });
  return sessionValue(start, termVar, { tauRound: taus.round, tauSession: taus.session, nu: input.hyper.nu, scale: levelScale(d, null) }, round, sessionName(m.ref));
}
