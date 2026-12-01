// The held-out check reads each held-out session's own level (task CHECKLEVEL; supervisor ruling 2026-12-01; plan 2
// E10 row; R35, R38, R40; C62a "In a run", C86):
// - a held-out session's `measured` = its `observe(measure(session))` read as `runChain` reads a session it learns
//   from: each `levelReads` entry at that session's own value (`sessionValue`: the fold's learned value updated by the
//   observations of every session of that round, the fold's τs), every other read at the fold's learned
//   value (else declared); `predicted` stays the fold's learned value. Oracle: a from-scratch `sessionValue` of the
//   held-out session with the fold's values (leave session and leave round; the AI stage and the human stage, which
//   reads the AI stage's session values);
// - the planted offsets come back: the downstream toy's held-out value of the session at its own level is the driver's
//   planted offset from that level, not the offset plus the level's step;
// - an estimator without `levelReads` gives the same rows as today's definition, deep equal (every read the fold's);
// - the folds on worker threads: identical at 1 and 3 threads, and equal to the in-process check, in the level world.
// Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import { isPerRaceLength, known, unknown, type EntryKey, type ProfileId, type ProfileValue, type SessionRef } from '@pitwall/domain';
import { levelScale, sessionValue, termMembers, termVariance, type LapState } from '@pitwall/analysis';
import { chainOrder, type DeepReadonly, type Estimator, type EstimatorId, type Observation, type ReadValue } from '@pitwall/engine/readers';
import { heldName, heldOutChain, heldOutChainOnThreads, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import { isHumanProfile, runChain, sessionName, STAGES, statOf, type ChainInput, type ChainResult, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, PERSON, ref, sessionRef, TRACK } from '../learn/support.ts';
import { HI_LEVEL, LEVEL_KEY, levelToys, levelWorld, PLANTED, toys, WARM_KEY, world } from './fold-world.ts';

const LEAVES = ['session', 'round'] as const;

/** The level world's chain input: four rounds at ≈ 1000 and round `hi`, whose race alone runs at `HI_LEVEL`. */
const levelInput = (): ChainInput => chainInput({ ...levelToys(), sessions: levelWorld(4) });

/** The held-out session at its own level: round `hi`'s race. */
const HI = heldName(sessionRef(92));

// ---------------------------------------------------------------------------------------------------------------------
// The definitions

/** The sessions once (by `heldName`) and the held-out units in listing order, as the check defines them. */
function unitsOf(input: ChainInput, leave: 'session' | 'round'): { once: ChainSession[]; units: [string, ChainSession[]][] } {
  const seen = new Set<string>();
  const once = input.sessions.filter((s) => !seen.has(heldName(s.ref)) && seen.add(heldName(s.ref)) !== undefined);
  const units = new Map<string, ChainSession[]>();
  for (const s of once) {
    const name = leave === 'session' ? heldName(s.ref) : s.round;
    units.set(name, [...(units.get(name) ?? []), s]);
  }
  return { once, units: [...units] };
}

/** Every normal value an observation holds by profile and entry (a block's as its marginals). */
function observed(o: ReturnType<Estimator<unknown>['observe']>): { profile: ProfileId; key: EntryKey; obs: Observation }[] {
  const split = (r: string) => ({ profile: r.slice(0, r.indexOf('|')), key: r.slice(r.indexOf('|') + 1) });
  const out = Object.entries(o.values).map(([r, obs]) => ({ ...split(r), obs }));
  for (const b of o.blocks) b.refs.forEach((r, i) => out.push({ ...split(r), obs: { kind: 'normal', value: b.values[i] as number, variance: b.covariance[i]?.[i] as number, df: b.df, sensitivities: {} } }));
  return out;
}

const roleOf = (p: ProfileId): HeldOutRow['role'] => (p.startsWith('driver:ai:') ? 'ai' : p.startsWith('driver:person:') ? 'human' : 'none');

/** A learned value without its learning date (the check's rows carry none). */
const undated = (v: ProfileValue): ProfileValue => {
  if (v.source.kind !== 'learned') return v;
  const { learnedAt: _date, ...source } = v.source;
  return { ...v, source: source as typeof v.source };
};

/**
 * The rows `foldRows` gives for held-out sessions observed with `readOf(fold, unit members, session)`: per member, per
 * estimator in chain order, per stage, a row per value of its own entries the fold predicts (at the session's setting
 * for a per-setting entry, R68), z = (measured − predicted) / √(total² + variance).
 */
function rowsWith(
  input: ChainInput,
  leave: 'session' | 'round',
  readOf: (e: Estimator<unknown>, fold: ChainResult | undefined, members: readonly ChainSession[], m: ChainSession) => ReadValue,
): Map<EstimatorId, HeldOutRow[]> {
  const order = chainOrder(input.estimators);
  const out = new Map<EstimatorId, HeldOutRow[]>(order.map((e) => [e.id, []]));
  const { once, units } = unitsOf(input, leave);
  for (const [held, members] of units) {
    const training = once.filter((s) => !members.includes(s));
    const fold = training.some((s) => !s.open) ? runChain({ ...input, sessions: training }) : undefined;
    for (const m of members) {
      const rl = m.slice.settings.raceLength;
      for (const e of order) {
        for (const stage of STAGES) {
          const stat = statOf(e, m, stage, input);
          if (stat === undefined) continue;
          for (const { profile, key, obs } of observed(e.observe(stat, readOf(e, fold, members, m), input.ctx))) {
            if (!e.entries.includes(key) || (stage === 'human') !== isHumanProfile(profile)) continue;
            const d = input.entries.find((x) => x.key === key);
            const at = d !== undefined && isPerRaceLength(d) && rl !== 'unknown' ? `${key}#${rl}` : key;
            const learned = fold?.values[profile]?.[at];
            if (learned === undefined || obs.kind !== 'normal') continue;
            const predicted = undated(learned);
            const spread = Math.sqrt(predicted.total ** 2 + obs.variance);
            const z = predicted.value.known && Number.isFinite(obs.value) && spread > 0 ? known((obs.value - predicted.value.value) / spread, 0) : unknown('insufficientData');
            out.get(e.id)?.push({ held, profile, key, role: roleOf(profile), predicted, measured: known(obs.value, 0), z });
          }
        }
      }
    }
  }
  return out;
}

/** The fold's learned value, else the declared default: every read of today's definition. */
const foldRead = (input: ChainInput, fold: ChainResult | undefined): ReadValue => (p, k) => fold?.values[p]?.[k] ?? input.declared(p, k);

/**
 * The oracle's session value of the level toy's track value in held-out session `m` (math §3.2, R35, R40): from scratch,
 * `sessionValue` of the fold's learned value, its term variance from the fold's values (`termMembers`, `termVariance`),
 * the fold's τs (else declared), the observations of the given sessions of `m`'s round (the check: every session of that round), `m` the target.
 */
function oracleLevel(input: ChainInput, fold: ChainResult | undefined, members: readonly ChainSession[], m: ChainSession): ProfileValue | undefined {
  const read = foldRead(input, fold);
  const learned = fold?.values[TRACK]?.[LEVEL_KEY];
  if (learned === undefined || !learned.value.known) return undefined;
  const base = input.estimators.find((e) => e.id === 'toy-base') as Estimator<unknown>;
  const d = input.entries.find((x) => x.key === LEVEL_KEY);
  if (d === undefined) throw new Error('no level entry');
  const tau = (suffix: string): number => {
    const v = read(TRACK, `${LEVEL_KEY}.${suffix}`) ?? read('track:population', `${LEVEL_KEY}.${suffix}`);
    if (v === undefined || !v.value.known) throw new Error(`no τ ${suffix}`);
    return v.value.value;
  };
  const kind = m.slice.kind === 'none' ? 'practice' : m.slice.kind;
  const difficulty = m.slice.settings.aiDifficulty.known ? m.slice.settings.aiDifficulty.value : null;
  const state: LapState = { progressLaps: 0, fuelKg: 0, setAgeLaps: 0, wearPct: 0, difficulty, race: kind === 'race' };
  const members_ = termMembers(input.entries, [base], LEVEL_KEY, { car: null, driver: null, role: 'ai', track: TRACK }, { kind, difficulty, raceLength: 'unknown' }, state, 1);
  const coef = members_.find((x) => x.ref === ref(TRACK, LEVEL_KEY))?.coef ?? 0;
  const termVar = coef === 0 ? learned.total ** 2 : termVariance(members_, read) / (coef * coef);
  const round = members
    .filter((s) => s.round === m.round)
    .flatMap((s) => {
      const stat = statOf(base, s, 'ai', input);
      if (stat === undefined) return [];
      const obs = base.observe(stat, read, input.ctx).values[ref(TRACK, LEVEL_KEY)];
      return obs === undefined ? [] : [{ session: sessionName(s.ref), obs }];
    });
  return sessionValue(learned, termVar, { tauRound: tau('tauRound'), tauSession: tau('tauSession'), nu: input.hyper.nu, scale: levelScale(d, null) }, round, sessionName(m.ref));
}

/** The ruling's read: a `levelReads` estimator's read of the track level, naming a session, gives that session's own value (the oracle's); every other read the fold's. */
const rulingRead = (input: ChainInput) => (e: Estimator<unknown>, fold: ChainResult | undefined, members: readonly ChainSession[], m: ChainSession): ReadValue => {
  const base = foldRead(input, fold);
  if ((e.levelReads ?? []).length === 0) return base;
  // every session of m's round, training and held out, as runChain's session values read the round (supervisor ruling Q1 b; C62a "In a run")
  const level = oracleLevel(input, fold, input.sessions, m);
  return ((p: ProfileId, k: EntryKey, session?: DeepReadonly<SessionRef>) => {
    if (session !== undefined && p === TRACK && k === LEVEL_KEY && heldName(session) === heldName(m.ref) && level !== undefined) return level;
    return base(p, k);
  }) as ReadValue;
};

/** `a` equals `b` within a relative tolerance. */
const close = (a: number, b: number, label: string): void => {
  expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
};
const value = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);

// ---------------------------------------------------------------------------------------------------------------------
// 1. A held-out session's level reads are its own session values

describe('heldOutChain: a levelReads estimator reads each held-out session at its own level (CHECKLEVEL; R40, C62a)', () => {
  it('the oracle is the chain\'s own session value: over a run\'s learned values and each round\'s sessions it gives every training session the value runChain gives it', () => {
    const input = levelInput();
    const full = runChain(input);
    for (const s of input.sessions) {
      const round = input.sessions.filter((x) => x.round === s.round);
      const own = oracleLevel(input, full, round, s);
      const chain = full.bySession[sessionName(s.ref)]?.[TRACK]?.[LEVEL_KEY];
      expect(own, sessionName(s.ref)).toBeDefined();
      expect(chain, sessionName(s.ref)).toBeDefined();
      close(value((own as ProfileValue).value), value((chain as ProfileValue).value), `${sessionName(s.ref)} session value`);
    }
  });

  for (const leave of LEAVES) {
    it(`the premise: the held-out session at its own level has a session value far from the fold's track value (leave ${leave})`, () => {
      const input = levelInput();
      const { once, units } = unitsOf(input, leave);
      const [, members] = units.find(([, ms]) => ms.some((s) => heldName(s.ref) === HI)) as [string, ChainSession[]];
      const fold = runChain({ ...input, sessions: once.filter((s) => !members.includes(s)) });
      const m = members.find((s) => heldName(s.ref) === HI) as ChainSession;
      const own = oracleLevel(input, fold, once, m);
      // the fold's track value sits at the other sessions' level, the session's own value at its own
      expect(Math.abs(value((fold.values[TRACK]?.[LEVEL_KEY] as ProfileValue).value) - 1000)).toBeLessThan(10);
      expect(Math.abs(value((own as ProfileValue).value) - HI_LEVEL)).toBeLessThan(5);
    });

    it(`the downstream estimator's measured values equal observe read at each held-out session's own level, the from-scratch sessionValue with the fold's values (leave ${leave})`, () => {
      const input = levelInput();
      const want = rowsWith(input, leave, rulingRead(input)).get('toy-warm') ?? [];
      const got = heldOutChain(input, leave).byEstimator['toy-warm']?.perHeldOut ?? [];
      expect(got.length, 'toy-warm: rows').toBe(want.length);
      expect(want.length).toBeGreaterThan(0);
      expect(want.every((r) => r.key === WARM_KEY)).toBe(true);
      // both stages: the AI drivers' rows and the person's (the human stage reads the AI stage's session values)
      expect(want.some((r) => r.held === (leave === 'session' ? HI : 'hi') && r.profile === PERSON)).toBe(true);
      got.forEach((r, i) => {
        const w = want[i] as HeldOutRow;
        expect([r.held, r.profile, r.key, r.role], `row ${i}`).toEqual([w.held, w.profile, w.key, w.role]);
        close(value(r.measured), value(w.measured), `${w.held} ${w.profile} measured`);
        // predicted stays the fold's learned value
        close(value(r.predicted.value), value(w.predicted.value), `${w.held} ${w.profile} predicted`);
        close(r.predicted.total, w.predicted.total, `${w.held} ${w.profile} total`);
        expect(r.z.known, `${w.held} ${w.profile} z known`).toBe(w.z.known);
        if (r.z.known && w.z.known) close(r.z.value, w.z.value, `${w.held} ${w.profile} z`);
      });
    });

    it(`the planted offsets come back: the session at its own level gives each driver its offset from that level, not the level's step on top (leave ${leave})`, () => {
      const rows = heldOutChain(levelInput(), leave).byEstimator['toy-warm']?.perHeldOut ?? [];
      const held = leave === 'session' ? HI : 'hi';
      const planted = new Map<ProfileId, number>([...AI.map((p, i) => [p, PLANTED.ai[i] as number] as const), [PERSON, PLANTED.person]]);
      // round hi's race (and, in leave round, its practice): each driver's row
      const mine = rows.filter((r) => r.held === held);
      expect(mine.length).toBeGreaterThanOrEqual(planted.size);
      for (const r of mine) {
        const want = planted.get(r.profile);
        if (want === undefined) continue;
        // a few ms: the laps' wobble (± 2) and the level's shrinkage, far below the level's 100 ms step
        expect(Math.abs(value(r.measured) - want), `${r.profile} measured ${value(r.measured)} vs planted ${want}`).toBeLessThan(5);
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. An estimator without levelReads: the same rows as today

describe('heldOutChain: an estimator without levelReads gives the same rows as today (CHECKLEVEL)', () => {
  const worlds = [
    { label: 'the level world', input: levelInput },
    { label: 'the oracle world with a downstream read', input: () => chainInput({ ...toys({ withReads: true }), sessions: world(4, 2, { person: true }) }) },
  ];
  for (const w of worlds) {
    for (const leave of LEAVES) {
      it(`its rows deep-equal today's definition, every read the fold's learned value (${w.label}, leave ${leave})`, () => {
        const input = w.input();
        const today = rowsWith(input, leave, (_e, fold) => foldRead(input, fold));
        const result = heldOutChain(input, leave);
        const plain = chainOrder(input.estimators).filter((e) => (e.levelReads ?? []).length === 0);
        expect(plain.length).toBeGreaterThan(0);
        for (const e of plain) expect(result.byEstimator[e.id]?.perHeldOut, e.id).toEqual(today.get(e.id));
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. The folds on worker threads, in the level world

/** The module a fold worker imports: the fold world (`chainWork`, its `level` toys). */
const FOLD_WORLD = new URL('./fold-world.ts', import.meta.url).href;

/** `x` without any learning date (`learnedAt`). */
function withoutDates(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutDates);
  if (x === null || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'learnedAt').map(([k, v]) => [k, withoutDates(v)]));
}

describe('heldOutChainOnThreads in the level world (CHECKLEVEL; CHECKSPEED thread invariance)', () => {
  for (const leave of LEAVES) {
    it(`the result at 1 and 3 threads is identical and equals the in-process check's (leave ${leave})`, async () => {
      const sessions = levelWorld(4);
      const work = { moduleHref: FOLD_WORLD, args: { withReads: false, level: true } };
      const one = await heldOutChainOnThreads({ work, sessions, leave, threads: 1 });
      const three = await heldOutChainOnThreads({ work, sessions, leave, threads: 3 });
      expect(withoutDates(three)).toEqual(withoutDates(one));
      expect(withoutDates(three)).toEqual(withoutDates(heldOutChain(chainInput({ ...levelToys(), sessions }), leave)));
    });
  }
});
