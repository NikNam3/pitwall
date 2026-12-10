// The held-out checks' oracle (tasks CHECKLEVEL, CHECKEARLY; R35, R40; C62a "In a run", C86), shared by the held-out
// level tests: the check's definitions from scratch (its units, its rows), the from-scratch `sessionValue` of the level
// toy's track value in a held-out session, and the sessions that session value reads (CHECKEARLY, user ruling
// 2026-12-01): a held session's round observations are those of its round's sessions that started before it, plus its
// own. "Before": an earlier `slice.startedAt`; at an equal `startedAt`, listed earlier in the check's input (the stored
// order, as `readStoredSlices` lists the sessions). Synthetic sessions only (C84).
import { isPerRaceLength, known, LEARN_HYPER_DEFAULTS, profileAbove, profileKindOf, unknown, type EntryDeclaration, type EntryKey, type ProfileId, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import { levelScale, sessionValue, termMembers, termVariance, type LapState } from '@pitwall/analysis';
import { chainOrder, type DeepReadonly, type Estimator, type EstimatorId, type Observation, type ReadValue } from '@pitwall/engine/readers';
import { expect } from 'vitest';
import { heldName, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import { isHumanProfile, runChain, sessionName, STAGES, statOf, type ChainInput, type ChainResult, type ChainSession, type Stage } from '../../../src/profiles/learn/chain.ts';
import { chainInput, declaredOf, field, ref, toySession, TRACK, withGenerated } from '../learn/support.ts';
import { LEVEL_KEY, levelToys, PLANTED } from './fold-world.ts';

export const LEAVES = ['session', 'round'] as const;

/** The sessions once (by `heldName`) and the held-out units in listing order, as the check defines them. */
export function unitsOf(input: ChainInput, leave: 'session' | 'round'): { once: ChainSession[]; units: [string, ChainSession[]][] } {
  const seen = new Set<string>();
  const once = input.sessions.filter((s) => !seen.has(heldName(s.ref)) && seen.add(heldName(s.ref)) !== undefined);
  const units = new Map<string, ChainSession[]>();
  for (const s of once) {
    const name = leave === 'session' ? heldName(s.ref) : s.round;
    units.set(name, [...(units.get(name) ?? []), s]);
  }
  return { once, units: [...units] };
}

/**
 * The sessions a held session `m`'s own session value reads (CHECKEARLY): its round's sessions of `listing` that started
 * before it (an earlier `startedAt`; at an equal one, listed before it), training or held, and `m` itself, in listing order.
 */
export function earlierOf(listing: readonly ChainSession[], m: ChainSession): ChainSession[] {
  const at = (s: ChainSession): number => Date.parse(s.slice.startedAt);
  const index = (s: ChainSession): number => listing.findIndex((x) => heldName(x.ref) === heldName(s.ref));
  return listing.filter(
    (s) => s.round === m.round && (heldName(s.ref) === heldName(m.ref) || at(s) < at(m) || (at(s) === at(m) && index(s) < index(m))),
  );
}

/** Every session of `m`'s round in `listing` (what a training session's own value reads: learning keeps the whole round). */
export const roundOf = (listing: readonly ChainSession[], m: ChainSession): ChainSession[] => listing.filter((s) => s.round === m.round);

/** Every normal value an observation holds by profile and entry (a block's as its marginals). */
function observed(o: ReturnType<Estimator<unknown>['observe']>): { profile: ProfileId; key: EntryKey; obs: Observation }[] {
  const split = (r: string) => ({ profile: r.slice(0, r.indexOf('|')), key: r.slice(r.indexOf('|') + 1) });
  const out = Object.entries(o.values).map(([r, obs]) => ({ ...split(r), obs }));
  for (const b of o.blocks) b.refs.forEach((r, i) => out.push({ ...split(r), obs: { kind: 'normal', value: b.values[i] as number, variance: b.covariance[i]?.[i] as number, df: b.df, sensitivities: {} } }));
  return out;
}

const POPULATION_KINDS: readonly string[] = ['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults'];

/**
 * A row's driver role as D12 labels it: an AI driver's 'ai', a person's 'human'; the AI driver population's 'ai',
 * driver defaults' 'human', every other population's the stage of the frames observed; else 'none'.
 */
export const roleOf = (p: ProfileId, stage: Stage): HeldOutRow['role'] => {
  if (p.startsWith('driver:ai:')) return 'ai';
  if (p.startsWith('driver:person:')) return 'human';
  let kind: string | null;
  try {
    kind = profileKindOf(p);
  } catch {
    kind = null;
  }
  if (kind === 'aiPopulation') return 'ai';
  if (kind === 'driverDefaults') return 'human';
  return kind !== null && POPULATION_KINDS.includes(kind) ? stage : 'none';
};

/** A learned value without its learning date (the check's rows carry none). */
const undated = (v: ProfileValue): ProfileValue => {
  if (v.source.kind !== 'learned') return v;
  const { learnedAt: _date, ...source } = v.source;
  return { ...v, source: source as typeof v.source };
};

// ---------------------------------------------------------------------------------------------------------------------
// D1 (FIXRUN5 lane CHECK; run5 revision §6 D1; math §3.1, §13; R35): a row's predicted value is the new session's
// start, and its score the PIT of the observation under that predictive

/** The standard normal CDF (Abramowitz–Stegun 7.1.26 for erf; error below 2·10⁻⁷). */
export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * The predictive CDF at `y` (D1): the value θ a Student-t with ν degrees of freedom, centre `mean` and standard deviation
 * `sd` (its scale sd·√((ν − 2)/ν); a normal for ν = ∞; scale `sd` for ν ≤ 2, as `sessionValue`'s widening takes no
 * factor there), convolved with the observation's normal error of variance `variance`: P(θ + ε ≤ y). Numerically, by
 * Simpson's rule over u = tan φ (the t's whole line), 4000 intervals.
 */
export function predictiveCdf(y: number, mean: number, sd: number, variance: number, nu: number): number {
  const v = Math.max(variance, 0);
  if (!Number.isFinite(nu)) return normalCdf((y - mean) / Math.sqrt(sd * sd + v || Number.MIN_VALUE));
  const scale = nu > 2 ? sd * Math.sqrt((nu - 2) / nu) : sd;
  const density = (u: number): number => (1 + (u * u) / nu) ** (-(nu + 1) / 2);
  const inner = (u: number): number => {
    const x = y - mean - scale * u;
    if (v === 0) return x >= 0 ? 1 : 0;
    return normalCdf(x / Math.sqrt(v));
  };
  const N = 4000;
  const a = -Math.PI / 2 + 1e-9;
  const b = Math.PI / 2 - 1e-9;
  const h = (b - a) / N;
  let mass = 0;
  let cdf = 0;
  for (let i = 0; i <= N; i++) {
    const phi = a + i * h;
    const u = Math.tan(phi);
    const w = (i === 0 || i === N ? 1 : i % 2 === 1 ? 4 : 2) * density(u) / Math.cos(phi) ** 2;
    mass += w;
    cdf += w * inner(u);
  }
  return cdf / mass;
}

/** A value's new-session start (D1) and its ν: the predictive a row is scored against. */
export type NewSessionStart = { predicted: ProfileValue; nu: number };

/**
 * D1's predicted value of `profile`'s held key `at` (its entry `d`): R35's new-session start, `sessionValue(learned,
 * termVar, the fold's τs at the held setting, [], 'new')` on the level's scale, for a kind-1 value of a profile that is
 * no population (each toy's term holds its one value, so termVar = the learned total²); its ν the τ_S value's recorded
 * ν (`nuOf`: a learned τ's hyper, else the default). Every other value (no levels): the learned value, scored as a normal
 * (ν = ∞). The τs: the profile's (`<at>.tauRound`, `.tauSession`), else its population's (`tausAt`), the fold's learned
 * value, else declared.
 */
export function newSessionStart(input: ChainInput, fold: ChainResult | undefined, profile: ProfileId, at: EntryKey, d: EntryDeclaration | undefined): NewSessionStart | undefined {
  const learned = fold?.values[profile]?.[at];
  if (learned === undefined) return undefined;
  const above = profileAbove(profile);
  const isPopulation = above === null || ['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults'].includes(profileKindOf(profile));
  if (d === undefined || d.kind !== 1 || isPopulation) return { predicted: undated(learned), nu: Infinity };
  const read = foldRead(input, fold);
  const tau = (suffix: 'tauRound' | 'tauSession'): ProfileValue | undefined => read(profile, `${at}.${suffix}`) ?? (above === null ? undefined : read(above, `${at}.${suffix}`));
  const round = tau('tauRound');
  const session = tau('tauSession');
  if (round === undefined || session === undefined || !round.value.known || !session.value.known) return { predicted: undated(learned), nu: Infinity };
  const nu = session.source.kind === 'learned' ? session.source.hyper.nu : LEARN_HYPER_DEFAULTS.nu;
  const v = sessionValue(learned, learned.total ** 2, { tauRound: round.value.value, tauSession: session.value.value, nu, scale: levelScale(d, null) }, [], 'new');
  return { predicted: undated(v), nu };
}

/**
 * A row's numbers from its new-session start (D1): z = (measured − predicted) / √(predicted.total² + variance), and the
 * PIT of the measured value under the predictive convolved with the observation's variance (`predictiveCdf`).
 */
export function scoreOf(start: NewSessionStart, measured: number, variance: number): { z: HeldOutRow['z']; pit: HeldOutRow['z'] } {
  const p = start.predicted;
  if (!p.value.known || !Number.isFinite(measured)) return { z: unknown('insufficientData'), pit: unknown('insufficientData') };
  const spread = Math.sqrt(p.total ** 2 + variance);
  if (!(spread > 0)) return { z: unknown('insufficientData'), pit: unknown('insufficientData') };
  return { z: known((measured - p.value.value) / spread, 0), pit: known(predictiveCdf(measured, p.value.value, p.total, variance, start.nu), 0) };
}

/** Whether a row is inside its 80 % predictive interval (D1): its PIT in [0.1, 0.9]. */
export const inside80 = (pit: number): boolean => pit >= 0.1 && pit <= 0.9;

/** The PIT tolerance against the oracle's quadrature (the check may integrate another way). */
export const PIT_TOL = 1e-4;

/**
 * The check's rows against the oracle's, row by row in order: unit, profile, key and role equal; measured, predicted
 * (value and total) and z within float tolerance; the PIT within `PIT_TOL` (D1).
 */
export function expectRowsClose(got: readonly HeldOutRow[], want: readonly HeldOutRow[], label: string): void {
  const close = (a: number, b: number, what: string): void => {
    expect(Math.abs(a - b), `${label} ${what}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
  };
  const num = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);
  expect(got.length, `${label}: rows`).toBe(want.length);
  got.forEach((r, i) => {
    const w = want[i] as HeldOutRow;
    const at = `${w.held} ${w.profile} ${w.key}`;
    expect([r.held, r.profile, r.key, r.role], `${label} row ${i}`).toEqual([w.held, w.profile, w.key, w.role]);
    close(num(r.measured), num(w.measured), `${at} measured`);
    expect(r.predicted.value.known, `${at} predicted known`).toBe(w.predicted.value.known);
    if (r.predicted.value.known && w.predicted.value.known) close(r.predicted.value.value, w.predicted.value.value, `${at} predicted`);
    close(r.predicted.total, w.predicted.total, `${at} predicted total (the new-session start's, D1)`);
    expect(r.z.known, `${at} z known`).toBe(w.z.known);
    if (r.z.known && w.z.known) close(r.z.value, w.z.value, `${at} z`);
    expect(r.pit, `${at} pit (D1)`).toBeDefined();
    const pit = r.pit as HeldOutRow['z'];
    const wp = w.pit as HeldOutRow['z'];
    expect(pit.known, `${at} pit known`).toBe(wp.known);
    if (pit.known && wp.known) expect(Math.abs(pit.value - wp.value), `${at} pit ${pit.value} vs ${wp.value}`).toBeLessThanOrEqual(PIT_TOL);
  });
}

/**
 * The rows `foldRows` gives for held-out sessions observed with `readOf(fold, unit members, session)`: per member, per
 * estimator in chain order, per stage, a row per value of its own entries the fold predicts (at the session's setting
 * for a per-setting entry, R68), predicted = its new-session start (D1, `newSessionStart`), z and the PIT from it (`scoreOf`).
 */
export function rowsWith(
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
            const start = newSessionStart(input, fold, profile, at, d);
            if (start === undefined || obs.kind !== 'normal') continue;
            const { z, pit } = scoreOf(start, obs.value, obs.variance);
            out.get(e.id)?.push({ held, profile, key, role: roleOf(profile, stage), predicted: start.predicted, measured: known(obs.value, 0), z, pit });
          }
        }
      }
    }
  }
  return out;
}

/** The fold's learned value, else the declared default: every read of the check's definition before CHECKLEVEL. */
export const foldRead = (input: ChainInput, fold: ChainResult | undefined): ReadValue => (p, k) => fold?.values[p]?.[k] ?? input.declared(p, k);

/**
 * The oracle's session value of the level toy's track value in session `m` (math §3.2, R35, R40): from scratch,
 * `sessionValue` of the fold's learned value, its term variance from the fold's values (`termMembers`, `termVariance`),
 * the fold's τs (else declared), the observations of the given sessions of `m`'s round, `m` the target.
 */
export function oracleLevel(input: ChainInput, fold: ChainResult | undefined, sessions: readonly ChainSession[], m: ChainSession): ProfileValue | undefined {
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
  const members = termMembers(input.entries, [base], LEVEL_KEY, { car: null, driver: null, role: 'ai', track: TRACK }, { kind, difficulty, raceLength: 'unknown' }, state, 1);
  const coef = members.find((x) => x.ref === ref(TRACK, LEVEL_KEY))?.coef ?? 0;
  const termVar = coef === 0 ? learned.total ** 2 : termVariance(members, read) / (coef * coef);
  const round = sessions
    .filter((s) => s.round === m.round)
    .flatMap((s) => {
      const stat = statOf(base, s, 'ai', input);
      if (stat === undefined) return [];
      const obs = base.observe(stat, read, input.ctx).values[ref(TRACK, LEVEL_KEY)];
      return obs === undefined ? [] : [{ session: sessionName(s.ref), obs }];
    });
  return sessionValue(learned, termVar, { tauRound: tau('tauRound'), tauSession: tau('tauSession'), nu: input.hyper.nu, scale: levelScale(d, null) }, round, sessionName(m.ref));
}

/**
 * The ruling's read (CHECKLEVEL, CHECKEARLY): a `levelReads` estimator's read of the track level, naming held session
 * `m`, gives `m`'s own value (the oracle over the sessions of its round in the check's input that started before it,
 * and `m`); every other read the fold's.
 */
export const rulingRead = (input: ChainInput) => (e: Estimator<unknown>, fold: ChainResult | undefined, _members: readonly ChainSession[], m: ChainSession): ReadValue => {
  const base = foldRead(input, fold);
  if ((e.levelReads ?? []).length === 0) return base;
  const level = oracleLevel(input, fold, earlierOf(unitsOf(input, 'session').once, m), m);
  return ((p: ProfileId, k: EntryKey, session?: DeepReadonly<SessionRef>) => {
    if (session !== undefined && p === TRACK && k === LEVEL_KEY && heldName(session) === heldName(m.ref) && level !== undefined) return level;
    return base(p, k);
  }) as ReadValue;
};

// ---------------------------------------------------------------------------------------------------------------------
// The early world (CHECKEARLY)

/** Round `pqr`'s levels: a practice, a qualifying and a race each 50 ms above the one before. */
export const PQR = { practice: 1060, qualifying: 1065, race: 1070 } as const;

/**
 * `n` rounds of a practice and a race at track level ≈ 1000 (a few ms apart, as the level world's), then round `pqr`: a
 * practice (3 days old), a qualifying (2) and a race (1) at `PQR`'s levels, listed race, practice, qualifying (so only
 * the start times order them); with `tie`, round `tie` too: a practice at 1000 listed before a race at 1100, both
 * started at the same time (the stored order breaks the tie). Every AI driver at its planted offset, a person in every
 * session at its own.
 */
export function earlyWorld(n: number, o: { tie?: boolean } = {}): ChainSession[] {
  const slots = (base: number, o: { perCar?: number; wobble?: number } = {}) =>
    field({ base, offsets: PLANTED.ai, wobble: o.wobble ?? 2, person: base + PLANTED.person, ...(o.perCar !== undefined && { perCar: o.perCar }) });
  const out: ChainSession[] = [];
  for (let r = 0; r < n; r += 1) {
    // rounds far apart (± 40), a round's sessions 1 ms apart: a wide round level, a narrow session level
    const level = 1000 + (r % 2 === 0 ? -1 : 1) * 20 * (1 + (r % 3));
    out.push(
      toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, daysOld: 7 * r + 5, slots: slots(level) }),
      toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, daysOld: 7 * r + 4, slots: slots(level + 1) }),
    );
  }
  // round pqr's practice thin and noisy (two laps a car, ± 15), so its round's other sessions pull its session value
  out.push(
    toySession({ uid: 83, kind: 'race', round: 'pqr', daysOld: 1, slots: slots(PQR.race) }),
    toySession({ uid: 81, kind: 'practice', round: 'pqr', daysOld: 3, slots: slots(PQR.practice, { perCar: 2, wobble: 15 }) }),
    toySession({ uid: 82, kind: 'qualifying', round: 'pqr', daysOld: 2, slots: slots(PQR.qualifying) }),
  );
  if (o.tie === true)
    out.push(
      // the tie round at round pqr's level, its practice thin and noisy as pqr's
      toySession({ uid: 71, kind: 'practice', round: 'tie', daysOld: 2, slots: slots(PQR.practice, { perCar: 2, wobble: 15 }) }),
      toySession({ uid: 72, kind: 'race', round: 'tie', daysOld: 2, slots: slots(PQR.race) }),
    );
  return out;
}

/** The early world's planted τs of the track level (a test's planted values, R35): a wide round level, a narrow session level. */
export const EARLY_TAU = { tauRound: 40, tauSession: 2 } as const;

/** The early world's chain input: the level toys over `earlyWorld(4, o)`, the track level's τs declared at `EARLY_TAU`. */
export function earlyInput(o: { tie?: boolean } = {}): ChainInput {
  const toys = levelToys();
  const entries = withGenerated(toys.entries);
  const plain = declaredOf(entries);
  const override: Record<ValueRef, ProfileValue> = {};
  for (const p of [TRACK, 'track:population'])
    for (const [suffix, v] of Object.entries(EARLY_TAU)) {
      const d = plain(p, `${LEVEL_KEY}.${suffix}`);
      if (d !== undefined) override[ref(p, `${LEVEL_KEY}.${suffix}`)] = { ...d, value: known(v, 0) };
    }
  return chainInput({ ...toys, sessions: earlyWorld(4, o), declared: declaredOf(entries, override) });
}
