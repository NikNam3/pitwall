// The held-out check harness (race model Plan 1 Task M11, Plan 2 Task M12; design §13; C62a, C84, C86): synthetic
// slices and the toy normal-mean estimator of M1 (`toyDriver`) with an `observe` (contract change 5), no stored session
// and no data dir. Leaving one session (or round) out equals refitting without it; the held-out session's measured value
// is its `observe(measure(session))`; the 80 % coverage of well-specified data is about 0.8; two feeds of one session
// count once; the rows split by role (handoff §7a) and by race-length setting (R50, R56); `--from-neutral` starts every
// declared value at its neutral start and the report sets each learned value beside its entry's expected value; a
// session of an open round is never learned from but may be predicted.
// D1 (FIXRUN5 lane CHECK; run5 revision §6 D1; R35): a row's predicted value is the new session's start (as
// `check/held-oracle.ts` `newSessionStart`), its score the PIT of the measured value under that predictive convolved
// with the observation's variance, and `coverage80` (as a whole, by role, by race-length setting) the share of rows
// whose PIT lies in [0.1, 0.9]. The toy declares no entry and reads no round or session τ, so its new-session start is
// the refit's value ± its total, scored as a normal (ν = ∞): the τ predictive itself is tested in
// `check/held-out-predictive.test.ts`.
import { carId, known, LEARN_HYPER_DEFAULTS, RACE_LENGTHS, unknown, type EntryKey, type Known, type ProfileId, type ProfileValue, type RaceLength, type SessionBasis, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { Neutral } from '@pitwall/analysis';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { normal, toyDriver, toySlice, type NormalStat, type ToyCar } from '../../../../packages/engine/test/support/toy-estimators.ts';
import { pv } from '../../../../packages/engine/test/support/profile-values.ts';
import { dropTail } from '../../../../packages/analysis/src/shared/estimation/matrix.ts';
import { findEstimator, parseCheckArgs } from '../../src/cli/commands/profiles.ts';
import { heldName, heldOut, startValues, type HeldOutResult, type HeldOutRole, type HeldOutRow, type HeldOutSession } from '../../src/profiles/check/held-out.ts';
import type { ChainInput, ChainResult } from '../../src/profiles/learn/chain.ts';
import { inside80, newSessionStart, PIT_TOL, scoreOf, type NewSessionStart } from './check/held-oracle.ts';
import { checkReport, reportText } from '../../src/profiles/check/report.ts';
import { checkSessions, type StoredCheckRow } from '../../src/profiles/check/stored-slices.ts';
import { associationOf } from '../../src/profiles/slices.ts';
import type { ResolvedValue } from '../../src/profiles/resolve.ts';
import { UsageError } from '../../src/cli/usage.ts';

// --- the toy estimator and its values -------------------------------------------------------------------------------

const KEY: EntryKey = 'toy.pace';
/** The between spread of the toy's pace, held by the AI driver population and driver defaults (R61). */
const TAU: EntryKey = `${KEY}.tauBetween`;
const AI_POP: ProfileId = 'driver:ai-population';
const AI: readonly ProfileId[] = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3'];

/** The AI drivers' pace shrinks toward the AI driver population's value, persons' toward driver defaults' (M1's toy). */
const PARENTS = { aiDriver: { profile: AI_POP, key: KEY }, person: { profile: 'driver:defaults', key: KEY } } as const;

/** One session's own value of one entry (P0's `Observation`, not exported by the engine's readers). */
type Observation = ReturnType<Estimator<unknown>['observe']>['values'][ValueRef];

/**
 * The toy's observation (contract change 5): each profile's own session value is its samples' mean plus `shift`, with
 * the variance of that mean under the toy's noise σ (σ²/n).
 */
const observeMean = (sigma: number, shift = 0) => (s: NormalStat): { values: Record<ValueRef, Observation>; blocks: [] } => ({
  values: Object.fromEntries(
    Object.entries(s).map(([p, { n, sum }]): [ValueRef, Observation] => [`${p}|${KEY}`, { kind: 'normal', value: sum / n + shift, variance: sigma ** 2 / n, df: n - 1, sensitivities: {} }]),
  ),
  blocks: [],
});
const estimator = (sigma = 0.3, shift = 0): Estimator<NormalStat> => ({ ...toyDriver(KEY, PARENTS, { sigma }), observe: observeMean(sigma, shift) });

/** The values the toy reads: the AI population's pace 3.0 ± 0.2 and a wide between spread τ (the shrinkage is then small). */
const valuesWith = (tau: number, parent = 3.0): ProfileValues => ({
  [AI_POP]: { [KEY]: pv(parent, 0.2), [TAU]: pv(tau, 0) },
  'driver:defaults': { [KEY]: pv(2.5, 0.3), [TAU]: pv(0.4, 0) },
});
const readOf = (values: ProfileValues): ReadValue => (p, k) => values[p]?.[k];
const READ = readOf(valuesWith(2));
const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

const num = (v: Known<number>): number => {
  if (!v.known) throw new Error(`expected a known number, got unknown(${v.reason})`);
  return v.value;
};

// --- synthetic sessions ---------------------------------------------------------------------------------------------

const ref = (i: number, weekend = 'w1'): SessionRef => ({ sessionUid: String(1000 + i), weekendId: weekend });

/** A toy session `i` of `round`: each AI driver's samples as its laps (M1's `toySlice`), named by session uid + weekend id. */
function session(i: number, cars: readonly ToyCar[], o: { round?: string; open?: boolean; feedCar?: number; raceLength?: RaceLength | 'unknown'; track?: number } = {}): HeldOutSession {
  const r = ref(i, o.round ?? 'w1');
  const slice = toySlice(cars, i);
  return {
    ref: r,
    slice: {
      ...slice,
      ref: r,
      feedCar: carId(o.feedCar ?? 0),
      settings: { ...slice.settings, raceLength: o.raceLength ?? 'unknown' },
      association: { ...slice.association, track: `track:${o.track ?? 3}` },
      round: o.round ?? 'w1',
    } as DeepReadonly<SessionSlice>,
    round: o.round ?? 'w1',
    open: o.open ?? false,
  };
}

/** Fixed samples: each AI driver `d` (index) at 2.5 + 0.4·d, with a session-dependent wobble. */
const fixedCars = (i: number, laps = 3): ToyCar[] =>
  AI.map((p, d) => ({ ai: p, samples: Array.from({ length: laps }, (_, n) => 2.5 + 0.4 * d + 0.05 * Math.sin(7 * i + 3 * n + d)) }));

/** The estimate of `slices` folded from empty (a refit from scratch). */
function refit(slices: readonly HeldOutSession[], read: ReadValue = READ): ProfileValues {
  const e = estimator();
  const s = slices.reduce<NormalStat>((acc, x) => e.combine(acc, e.measure(x.slice, CTX)), e.empty);
  return e.estimate(s, read, read, CTX);
}

/** The session's own value of each profile's entry: `observe(measure(session))` (contract change 5), normal observations only. */
function observed(x: HeldOutSession, e: Estimator<NormalStat> = estimator(), read: ReadValue = READ): Record<ProfileId, { value: number; variance: number }> {
  const out: Record<ProfileId, { value: number; variance: number }> = {};
  for (const [valueRef, o] of Object.entries(e.observe(e.measure(x.slice, CTX), read, CTX).values)) {
    if (o.kind !== 'normal') throw new Error('the toy observes normal values only');
    out[valueRef.slice(0, valueRef.lastIndexOf('|'))] = { value: o.value, variance: o.variance };
  }
  return out;
}

const rowsOf = (result: HeldOutResult, held: string) => result.perHeldOut.filter((r) => r.held === held);

/**
 * D1's predicted value of `profile`'s toy pace from the values `values` a fold learned (`check/held-oracle.ts`
 * `newSessionStart`): the toy declares no entry, so its start is the learned value ± its total, ν = ∞.
 */
function startOf(values: ProfileValues, profile: ProfileId): NewSessionStart {
  const start = newSessionStart({} as ChainInput, { values } as unknown as ChainResult, profile, KEY, undefined);
  if (start === undefined) throw new Error(`no learned value of ${profile}`);
  return start;
}

/** A row's PIT (D1); NaN where the check gives none. */
const pitOf = (r: HeldOutRow): number => (r.pit?.known === true ? r.pit.value : Number.NaN);

/** The row's PIT equals the oracle's under `start` for the measured value and its variance, within `PIT_TOL` (D1). */
function expectPit(row: HeldOutRow, start: NewSessionStart, measured: number, variance: number): void {
  const want = scoreOf(start, measured, variance).pit;
  expect(row.pit?.known, `${row.held} ${row.profile}: pit known (D1)`).toBe(true);
  if (!want.known) throw new Error('the oracle gives no PIT');
  expect(Math.abs(pitOf(row) - want.value), `${row.held} ${row.profile}: pit ${pitOf(row)} vs ${want.value}`).toBeLessThanOrEqual(PIT_TOL);
}

/**
 * The held-out numbers of `rows` as `heldOut` sums them up (D1): n the rows with a known PIT, their mean |measured −
 * predicted| and the share whose PIT lies in [0.1, 0.9]; unknown with none.
 */
function summary(rows: HeldOutResult['perHeldOut']): { n: number; meanAbs: Known<number>; coverage80: Known<number> } {
  const scored = rows.filter((r) => r.pit?.known === true && r.measured.known && r.predicted.value.known);
  if (scored.length === 0) return { n: 0, meanAbs: unknown('insufficientData'), coverage80: unknown('insufficientData') };
  const abs = scored.map((r) => Math.abs(num(r.measured) - num(r.predicted.value)));
  return {
    n: scored.length,
    meanAbs: known(abs.reduce((a, b) => a + b, 0) / scored.length, 0),
    coverage80: known(scored.filter((r) => inside80(pitOf(r))).length / scored.length, 0),
  };
}

/** Two summaries equal up to rounding. */
function expectSummary(got: { n: number; meanAbs: Known<number>; coverage80: Known<number> }, want: ReturnType<typeof summary>): void {
  expect(got.n).toBe(want.n);
  if (!want.meanAbs.known || !want.coverage80.known) {
    expect(got.meanAbs).toEqual(unknown('insufficientData'));
    expect(got.coverage80).toEqual(unknown('insufficientData'));
    return;
  }
  expect(num(got.meanAbs)).toBeCloseTo(want.meanAbs.value, 12);
  expect(num(got.coverage80)).toBeCloseTo(want.coverage80.value, 12);
}

describe('heldOut: leaving one out equals refitting without it', () => {
  const sessions = [0, 1, 2, 3].map((i) => session(i, fixedCars(i)));

  it('leave-one-session-out equals refitting without that session: predicted its new-session start, scored by PIT (D1)', () => {
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    for (const h of sessions) {
      const rows = rowsOf(result, heldName(h.ref));
      expect(rows.map((r) => r.profile).sort()).toEqual([...AI].sort());
      const refitted = refit(sessions.filter((x) => x !== h));
      const measured = observed(h);
      for (const row of rows) {
        expect(row.key).toBe(KEY);
        const start = startOf(refitted, row.profile);
        const want = start.predicted;
        expect(num(row.predicted.value)).toBeCloseTo(num(want.value), 9);
        expect(row.predicted.total).toBeCloseTo(want.total, 9);
        const m = measured[row.profile]!;
        expect(num(row.measured)).toBeCloseTo(m.value, 9);
        expect(num(row.z)).toBeCloseTo((m.value - num(want.value)) / Math.sqrt(want.total ** 2 + m.variance), 9);
        expectPit(row, start, m.value, m.variance);
      }
    }
    expect(result.n).toBe(sessions.length * AI.length);
    const pits = result.perHeldOut.map(pitOf);
    expect(num(result.coverage80)).toBeCloseTo(pits.filter(inside80).length / pits.length, 12);
    const abs = result.perHeldOut.map((r) => Math.abs(num(r.measured) - num(r.predicted.value)));
    expect(num(result.meanAbs)).toBeCloseTo(abs.reduce((a, b) => a + b, 0) / abs.length, 12);
  });

  it('the fitted values are the estimate over every training session', () => {
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    const all = refit(sessions);
    for (const p of AI) expect(num(result.fitted[p]![KEY]!.value)).toBeCloseTo(num(all[p]![KEY]!.value), 9);
  });

  it('leave-one-round-out equals refitting without every session of that round', () => {
    const byRound = [session(0, fixedCars(0), { round: 'r1' }), session(1, fixedCars(1), { round: 'r1' }), session(2, fixedCars(2), { round: 'r2' }), session(3, fixedCars(3), { round: 'r2' })];
    const result = heldOut(estimator(), byRound, 'round', READ, CTX);
    for (const round of ['r1', 'r2']) {
      const rows = rowsOf(result, round);
      const members = byRound.filter((x) => x.round === round);
      expect(rows).toHaveLength(members.length * AI.length);
      const refitted = refit(byRound.filter((x) => x.round !== round));
      for (const row of rows) {
        const start = startOf(refitted, row.profile);
        expect(num(row.predicted.value)).toBeCloseTo(num(start.predicted.value), 9);
        expect(row.predicted.total).toBeCloseTo(start.predicted.total, 9);
      }
    }
  });
});

/**
 * The toy over a list statistic whose `subtract` removes only its last entries (the shared `dropTail`, as the real
 * registry's list statistics: the spec's property is only `subtract(combine(a, b), b) = a`, math :460, C86): one entry
 * per session, folded into the toy's statistic only to estimate and observe.
 */
function tailOnly(base: Estimator<NormalStat> = estimator()): Estimator<readonly NormalStat[]> {
  const fold = (xs: readonly NormalStat[]): NormalStat => xs.reduce<NormalStat>((acc, x) => base.combine(acc, x), base.empty);
  return {
    ...(base as unknown as Estimator<readonly NormalStat[]>),
    empty: [],
    measure: (slice, ctx) => [base.measure(slice, ctx)],
    combine: (a, b) => [...a, ...b],
    subtract: (a, b) => dropTail(a, b),
    estimate: (s, read, prior, ctx) => base.estimate(fold(s), read, prior, ctx),
    observe: (s, read, ctx) => base.observe(fold(s), read, ctx),
  };
}

describe('heldOut over a statistic whose subtract removes only its last entries (CHECKSPEED fold fix; math :460, C86)', () => {
  /** The rows of `a` and `b` equal, row for row (up to the order of summing). */
  function expectSameRows(a: HeldOutResult, b: HeldOutResult): void {
    expect(a.perHeldOut.map((r) => [r.held, r.profile, r.key, r.role])).toEqual(b.perHeldOut.map((r) => [r.held, r.profile, r.key, r.role]));
    a.perHeldOut.forEach((r, i) => {
      const w = b.perHeldOut[i]!;
      expect(num(r.predicted.value)).toBeCloseTo(num(w.predicted.value), 9);
      expect(r.predicted.total).toBeCloseTo(w.predicted.total, 9);
      expect(num(r.measured)).toBeCloseTo(num(w.measured), 9);
      expect(num(r.z)).toBeCloseTo(num(w.z), 9);
      expect(r.pit?.known, `${r.held} ${r.profile}: pit known (D1)`).toBe(true);
      expect(pitOf(r)).toBeCloseTo(pitOf(w), 9);
    });
    expect(a.n).toBe(b.n);
    expect(a.skipped).toBe(b.skipped);
    for (const p of AI) expect(num(a.fitted[p]![KEY]!.value)).toBeCloseTo(num(b.fitted[p]![KEY]!.value), 9);
  }

  it('leave session, the held-out session in the middle: no throw; each prediction is the new-session start of the refit from scratch without it (D1)', () => {
    const sessions = [0, 1, 2, 3].map((i) => session(i, fixedCars(i)));
    const result = heldOut(tailOnly() as Estimator<unknown>, sessions, 'session', READ, CTX);
    for (const h of sessions) {
      const refitted = refit(sessions.filter((x) => x !== h));
      const rows = rowsOf(result, heldName(h.ref));
      expect(rows).toHaveLength(AI.length);
      for (const row of rows) expect(num(row.predicted.value)).toBeCloseTo(num(startOf(refitted, row.profile).predicted.value), 9);
    }
    expectSameRows(result, heldOut(estimator(), sessions, 'session', READ, CTX));
  });

  it('leave round, the held-out round in the middle: no throw; each prediction is the new-session start of the refit from scratch without its sessions (D1)', () => {
    const byRound = [0, 1, 2, 3, 4, 5].map((i) => session(i, fixedCars(i), { round: `r${Math.floor(i / 2)}` }));
    const result = heldOut(tailOnly() as Estimator<unknown>, byRound, 'round', READ, CTX);
    for (const round of ['r0', 'r1', 'r2']) {
      const refitted = refit(byRound.filter((x) => x.round !== round));
      const rows = rowsOf(result, round);
      expect(rows).toHaveLength(2 * AI.length);
      for (const row of rows) expect(num(row.predicted.value)).toBeCloseTo(num(startOf(refitted, row.profile).predicted.value), 9);
    }
    expectSameRows(result, heldOut(estimator(), byRound, 'round', READ, CTX));
  });

  it('with an open round: its session predicted from every closed one, never learned from', () => {
    const closed = [0, 1, 2].map((i) => session(i, fixedCars(i), { round: `r${i}` }));
    const open = session(3, fixedCars(3), { round: 'r9', open: true });
    const listed = [closed[0]!, open, closed[1]!, closed[2]!];
    for (const leave of ['session', 'round'] as const) {
      expectSameRows(heldOut(tailOnly() as Estimator<unknown>, listed, leave, READ, CTX), heldOut(estimator(), listed, leave, READ, CTX));
    }
  });
});

describe('heldOut: the measured value is the held-out session\'s observation (contract change 5)', () => {
  it('measured is observe\'s value; z sets it against the prediction over both spreads, the PIT under the predictive convolved with its variance (D1)', () => {
    // the observation shifted far from the session's own estimate: measured can only be observe's value
    const shifted = estimator(0.3, 100);
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i)));
    const result = heldOut(shifted, sessions, 'session', READ, CTX);
    expect(result.n).toBe(sessions.length * AI.length);
    for (const h of sessions) {
      const measured = observed(h, shifted);
      const own = shifted.estimate(shifted.measure(h.slice, CTX), READ, READ, CTX);
      for (const row of rowsOf(result, heldName(h.ref))) {
        const m = measured[row.profile]!;
        expect(num(row.measured)).toBeCloseTo(m.value, 9);
        expect(Math.abs(num(row.measured) - num(own[row.profile]![KEY]!.value))).toBeGreaterThan(50);
        expect(num(row.z)).toBeCloseTo((m.value - num(row.predicted.value)) / Math.sqrt(row.predicted.total ** 2 + m.variance), 9);
        expectPit(row, { predicted: row.predicted, nu: Infinity }, m.value, m.variance);
      }
    }
  });

  it('an estimator observing nothing gives no held-out row', () => {
    const silent: Estimator<NormalStat> = { ...estimator(), observe: () => ({ values: {}, blocks: [] }) };
    const result = heldOut(silent, [0, 1, 2].map((i) => session(i, fixedCars(i))), 'session', READ, CTX);
    expect(result.perHeldOut).toEqual([]);
    expect(result.n).toBe(0);
  });
});

describe('heldOut: by role and by race-length setting', () => {
  const PERSON: ProfileId = 'driver:person:p1';
  const CAR: ProfileId = 'car:5';
  /** Two AI drivers, a person and a car-only slot (its samples land on the car's profile: role none). */
  const mixedCars = (i: number): ToyCar[] => [
    { ai: AI[0]!, samples: [2.5 + 0.03 * i, 2.6, 2.55] },
    { ai: AI[1]!, samples: [2.9, 2.95 - 0.02 * i, 3.0] },
    { human: PERSON, samples: [2.2 + 0.05 * Math.sin(i), 2.3, 2.25] },
    { car: CAR, samples: [1.1, 1.2 + 0.01 * i, 1.15] },
  ];
  const roleOf = (p: ProfileId): HeldOutRole => (p.startsWith('driver:ai:') ? 'ai' : p.startsWith('driver:person:') ? 'human' : 'none');

  it('byRole splits AI and human rows: an AI driver\'s rows are ai, a person\'s human, every other profile\'s none (handoff §7a)', () => {
    const result = heldOut(estimator(), [0, 1, 2, 3].map((i) => session(i, mixedCars(i))), 'session', READ, CTX);
    const roles = new Set(result.perHeldOut.map((r) => r.role));
    expect(roles).toEqual(new Set(['ai', 'human', 'none']));
    for (const row of result.perHeldOut) expect(row.role, row.profile).toBe(roleOf(row.profile));
    for (const role of ['ai', 'human', 'none'] as const) expectSummary(result.byRole[role], summary(result.perHeldOut.filter((r) => r.role === role)));
    expect(result.byRole.ai.n + result.byRole.human.n + result.byRole.none.n).toBe(result.n);
  });

  it('a role without rows has n 0 and unknown numbers (C3)', () => {
    const result = heldOut(estimator(), [0, 1, 2].map((i) => session(i, fixedCars(i))), 'session', READ, CTX);
    expect(result.byRole.human).toEqual({ n: 0, meanAbs: unknown('insufficientData'), coverage80: unknown('insufficientData') });
    expect(result.byRole.ai.n).toBe(result.n);
  });

  it('byRaceLength slices the rows by their session\'s race-length setting, pooled across tracks (R50, R56)', () => {
    const sessions = [
      session(0, fixedCars(0), { raceLength: 'short', track: 3 }),
      session(1, fixedCars(1), { raceLength: 'short', track: 10 }),
      session(2, fixedCars(2), { raceLength: 'full', track: 3 }),
      session(3, fixedCars(3), { raceLength: 'full', track: 26 }),
      session(4, fixedCars(4), { raceLength: 'unknown', track: 10 }),
    ];
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    expect(Object.keys(result.byRaceLength).sort()).toEqual([...RACE_LENGTHS, 'unknown'].sort());
    const settingOf = new Map(sessions.map((s) => [heldName(s.ref), s.slice.settings.raceLength]));
    for (const setting of [...RACE_LENGTHS, 'unknown'] as const) {
      expectSummary(result.byRaceLength[setting], summary(result.perHeldOut.filter((r) => settingOf.get(r.held) === setting)));
    }
    // two tracks each, one slice per setting
    expect(result.byRaceLength.short.n).toBe(2 * AI.length);
    expect(result.byRaceLength.full.n).toBe(2 * AI.length);
    expect(result.byRaceLength.unknown.n).toBe(AI.length);
    expect(result.byRaceLength.medium).toEqual({ n: 0, meanAbs: unknown('insufficientData'), coverage80: unknown('insufficientData') });
  });

  it('leaving a round out, each row still counts under its own session\'s setting', () => {
    const sessions = [
      session(0, fixedCars(0), { round: 'r1', raceLength: 'medium' }),
      session(1, fixedCars(1), { round: 'r1', raceLength: 'medium' }),
      session(2, fixedCars(2), { round: 'r2', raceLength: 'long' }),
      session(3, fixedCars(3), { round: 'r2', raceLength: 'long' }),
    ];
    const result = heldOut(estimator(), sessions, 'round', READ, CTX);
    expect(result.byRaceLength.medium.n).toBe(2 * AI.length);
    expect(result.byRaceLength.long.n).toBe(2 * AI.length);
  });
});

describe('heldOut: coverage80', () => {
  /** 60 simulated fields: each AI driver's true pace drawn about the parent with τ, 5 sessions of 4 laps with noise σ_data. */
  function simulatedCoverage(sigmaModel: number): number {
    const tau = 2;
    const rng = createRng(11);
    const draws = Array.from({ length: 60 }, () => {
      const truth = AI.map(() => 3.0 + tau * normal(rng));
      const sessions = [0, 1, 2, 3, 4].map((i) => session(i, AI.map((p, d) => ({ ai: p, samples: Array.from({ length: 4 }, () => truth[d]! + 0.3 * normal(rng)) }))));
      return heldOut(estimator(sigmaModel), sessions, 'session', readOf(valuesWith(tau)), CTX);
    });
    const n = draws.reduce((a, d) => a + d.n, 0);
    return draws.reduce((a, d) => a + num(d.coverage80) * d.n, 0) / n;
  }

  it('coverage80 of well-specified simulated data is 0.8 ± 0.1', () => {
    const coverage = simulatedCoverage(0.3);
    expect(coverage).toBeGreaterThanOrEqual(0.7);
    expect(coverage).toBeLessThanOrEqual(0.9);
  });

  it('an estimator whose spreads are too narrow (σ 0.1 on data of σ 0.3) covers well under 0.8', () => {
    expect(simulatedCoverage(0.1)).toBeLessThan(0.6);
  });
});

describe('heldOut: one session, one count', () => {
  it('two feeds count once', () => {
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i)));
    const twice = [...sessions, session(1, fixedCars(1), { feedCar: 5 })];
    const once = heldOut(estimator(), sessions, 'session', READ, CTX);
    const both = heldOut(estimator(), twice, 'session', READ, CTX);
    expect(both.n).toBe(once.n);
    expect(both.perHeldOut).toEqual(once.perHeldOut);
    expect(both.fitted).toEqual(once.fitted);
  });

  it('checkSessions reads each session from one feed: the one with the most laps', () => {
    const basis: SessionBasis = { practice: [], qualifying: null };
    const rows: StoredCheckRow[] = [
      { ref: ref(1), playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis },
      { ref: ref(1), playerCar: carId(3), laps: 24, kind: 'practice', trackId: 26, complete: true, basis },
      { ref: ref(2), playerCar: carId(0), laps: 10, kind: 'practice', trackId: 26, complete: true, basis },
    ];
    const plans = checkSessions(rows);
    expect(plans).toHaveLength(2);
    expect(plans.find((p) => p.ref.sessionUid === ref(1).sessionUid)?.feedCar).toBe(carId(3));
    expect(plans.find((p) => p.ref.sessionUid === ref(2).sessionUid)?.feedCar).toBe(carId(0));
  });
});

describe('heldOut: open rounds', () => {
  const closed = [session(0, fixedCars(0), { round: 'r1' }), session(1, fixedCars(1), { round: 'r1' }), session(2, fixedCars(2), { round: 'r1' })];
  const open = session(3, fixedCars(3, 6).map((c) => ({ ...c, samples: c.samples.map((x) => x + 1) })), { round: 'r2', open: true });

  it('a session of an open round is left out of the training sets (never learned from, C62a) but may be predicted', () => {
    const result = heldOut(estimator(), [...closed, open], 'session', READ, CTX);
    // never learned from: the fitted values and every other session's prediction leave it out
    const fitted = refit(closed);
    for (const p of AI) expect(num(result.fitted[p]![KEY]!.value)).toBeCloseTo(num(fitted[p]![KEY]!.value), 9);
    for (const h of closed) {
      const refitted = refit(closed.filter((x) => x !== h));
      for (const row of rowsOf(result, heldName(h.ref))) expect(num(row.predicted.value)).toBeCloseTo(num(startOf(refitted, row.profile).predicted.value), 9);
    }
    // predicted: the new-session start from every training session (D1)
    const rows = rowsOf(result, heldName(open.ref));
    expect(rows.map((r) => r.profile).sort()).toEqual([...AI].sort());
    for (const row of rows) {
      const start = startOf(fitted, row.profile);
      expect(num(row.predicted.value)).toBeCloseTo(num(start.predicted.value), 9);
      expectPit(row, start, num(row.measured), observed(open)[row.profile]!.variance);
    }
  });

  it('leaving its round out predicts it from every closed round (its new-session start, D1)', () => {
    const result = heldOut(estimator(), [...closed, open], 'round', READ, CTX);
    const fitted = refit(closed);
    const rows = rowsOf(result, 'r2');
    expect(rows).toHaveLength(AI.length);
    for (const row of rows) expect(num(row.predicted.value)).toBeCloseTo(num(startOf(fitted, row.profile).predicted.value), 9);
  });

  it('checkSessions: a round whose race is not stored complete is open; the incomplete race itself is not read', () => {
    const practice = ref(10, 'w2');
    const qualifying = ref(11, 'w2');
    const race = ref(12, 'w2');
    const otherPractice = ref(20, 'w3');
    const otherRace = ref(21, 'w3');
    const none: SessionBasis = { practice: [], qualifying: null };
    const rows: StoredCheckRow[] = [
      { ref: practice, playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis: none },
      { ref: qualifying, playerCar: carId(0), laps: 8, kind: 'qualifying', trackId: 26, complete: true, basis: { practice: [practice], qualifying: null } },
      { ref: race, playerCar: carId(0), laps: 4, kind: 'race', trackId: 26, complete: false, basis: { practice: [], qualifying } },
      { ref: otherPractice, playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis: none },
      { ref: otherRace, playerCar: carId(0), laps: 50, kind: 'race', trackId: 26, complete: true, basis: { practice: [otherPractice], qualifying: null } },
    ];
    const plans = checkSessions(rows);
    const of = (r: SessionRef) => plans.find((p) => p.ref.sessionUid === r.sessionUid && p.ref.weekendId === r.weekendId);
    expect(of(race)).toBeUndefined();
    expect(of(practice)?.open).toBe(true);
    expect(of(qualifying)?.open).toBe(true);
    expect(of(practice)?.round).toBe(of(qualifying)?.round);
    expect(of(otherPractice)?.open).toBe(false);
    expect(of(otherRace)?.open).toBe(false);
    expect(of(otherRace)?.round).toBe(of(otherPractice)?.round);
    expect(of(otherRace)?.round).not.toBe(of(practice)?.round);
  });

  it('checkSessions --track keeps the sessions on that track only', () => {
    const none: SessionBasis = { practice: [], qualifying: null };
    const rows: StoredCheckRow[] = [
      { ref: ref(1), playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis: none },
      { ref: ref(2, 'w9'), playerCar: carId(0), laps: 20, kind: 'practice', trackId: 10, complete: true, basis: none },
    ];
    expect(checkSessions(rows, { track: 10 }).map((p) => p.ref)).toEqual([ref(2, 'w9')]);
  });
});

describe('--from-neutral and the report', () => {
  const resolvedValue = (value: number, total: number, resolvedFrom: ResolvedValue['resolvedFrom']): ResolvedValue => ({ ...pv(value, total), resolvedFrom });
  /** The store's resolved values: the AI population's pace declared at 50 ± 1, its τ declared at 0.5; a rating as the ratings file states it. */
  const RESOLVED: Record<ProfileId, Record<EntryKey, ResolvedValue>> = {
    [AI_POP]: { [KEY]: resolvedValue(50, 1, 'declared'), [TAU]: resolvedValue(0.5, 0, 'declared') },
    'driver:defaults': { [KEY]: resolvedValue(40, 1, 'declared'), [TAU]: resolvedValue(0.4, 0, 'declared') },
    'driver:ai:1': { 'ratings.pace': resolvedValue(85, 0, 'declared') },
  };
  const NEUTRAL: Record<EntryKey, Neutral> = {
    [KEY]: { value: 0, spread: 2.5, note: 'offsets 0' },
    [TAU]: { value: 1, spread: 1, note: 'a wide prior' },
    'ratings.pace': { gameStated: true, note: 'the game states it' },
  };
  const neutralOf = (key: EntryKey): Neutral | undefined => NEUTRAL[key];
  const EXPECTED = { value: 2.9, spread: 0.2, source: 'toy research' };
  const expectedOf = (key: EntryKey) => (key === KEY ? EXPECTED : undefined);

  it('--from-neutral starts every value at its neutral default; a game-stated value stays as the game states it', () => {
    const read = startValues(RESOLVED, { fromNeutral: true, neutralOf });
    const pace = read(AI_POP, KEY)!;
    expect(pace.value).toEqual(known(0, 0));
    expect(pace.total).toBe(2.5);
    expect(read(AI_POP, TAU)!.value).toEqual(known(1, 0));
    expect(read('driver:defaults', KEY)!.value).toEqual(known(0, 0));
    expect(read('driver:ai:1', 'ratings.pace')!.value).toEqual(known(85, 0));
    expect(read('driver:ai:9', KEY)).toBeUndefined();
  });

  it('without --from-neutral the check starts from the store\'s resolved values', () => {
    const read = startValues(RESOLVED, { fromNeutral: false, neutralOf });
    expect(read(AI_POP, KEY)!.value).toEqual(known(50, 0));
    expect(read(AI_POP, TAU)!.value).toEqual(known(0.5, 0));
  });

  it('--from-neutral learns from the neutral start, and the report compares each learned value with its entry\'s expected value', () => {
    // one lap per session: the start still shows in the learned values
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i, 1)));
    const fromNeutral = heldOut(estimator(), sessions, 'session', startValues(RESOLVED, { fromNeutral: true, neutralOf }), CTX);
    const fromDeclared = heldOut(estimator(), sessions, 'session', startValues(RESOLVED, { fromNeutral: false, neutralOf }), CTX);
    for (const p of AI) expect(num(fromNeutral.fitted[p]![KEY]!.value)).toBeLessThan(num(fromDeclared.fitted[p]![KEY]!.value));

    const report = checkReport(fromNeutral, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: true, expectedOf });
    expect(report.fromNeutral).toBe(true);
    expect(report.estimator).toBe('toy.toy.pace');
    expect(report.n).toBe(fromNeutral.n);
    expect(report.meanAbs).toEqual(fromNeutral.meanAbs);
    expect(report.coverage80).toEqual(fromNeutral.coverage80);
    expect(report.values.map((v) => v.profile).sort()).toEqual([...AI].sort());
    for (const v of report.values) {
      const learned: ProfileValue = fromNeutral.fitted[v.profile]![v.key]!;
      expect(v.key).toBe(KEY);
      expect(v.learned).toEqual(learned.value);
      expect(v.total).toBe(learned.total);
      expect(v.expected).toEqual(EXPECTED);
      expect(num(v.diff)).toBeCloseTo(num(learned.value) - EXPECTED.value, 12);
    }
    expect(report.against).toBeNull();
    const text = reportText(report);
    expect(text).toContain('toy.toy.pace');
    expect(text).toContain(KEY);
  });

  it('an entry without an expected value is reported with none and an unknown difference', () => {
    const sessions = [0, 1].map((i) => session(i, fixedCars(i)));
    const report = checkReport(heldOut(estimator(), sessions, 'session', READ, CTX), { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf: () => undefined });
    for (const v of report.values) {
      expect(v.expected).toBeNull();
      expect(v.diff.known).toBe(false);
    }
  });

  it('the report carries the check\'s numbers by role and by race-length setting', () => {
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i), { raceLength: i === 0 ? 'short' : 'full' }));
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    const report = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf });
    expect(report.byRole).toEqual(result.byRole);
    expect(report.byRaceLength).toEqual(result.byRaceLength);
    expect(report.dataErrors).toEqual([]);
  });

  it('a session whose sprint and grand prix differ in race-length setting is listed in the report as a data error (R75)', () => {
    const bad: SessionRef = { sessionUid: '7777', weekendId: 'w5' };
    const sessions = [0, 1].map((i) => session(i, fixedCars(i)));
    const report = checkReport(heldOut(estimator(), sessions, 'session', READ, CTX), {
      estimator: 'toy.toy.pace',
      leave: 'session',
      fromNeutral: false,
      expectedOf,
      dataErrors: [{ ref: bad, error: 'sprintAndRaceDiffer' }],
    });
    expect(report.dataErrors).toEqual([{ ref: bad, error: 'sprintAndRaceDiffer' }]);
    const text = reportText(report);
    expect(text).toContain(heldName(bad));
    expect(text).toContain('sprintAndRaceDiffer');
  });

  it('--against puts today\'s numbers beside the check\'s', () => {
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i)));
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    const report = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf, against: { meanAbs: 0.5, coverage80: 0.6 } });
    expect(report.against).toEqual({ meanAbs: { today: 0.5, now: result.meanAbs }, coverage80: { today: 0.6, now: result.coverage80 } });
    const partial = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf, against: { meanAbs: 0.5 } });
    expect(partial.against).toEqual({ meanAbs: { today: 0.5, now: result.meanAbs } });
  });

  it('n = 0 gives meanAbs and coverage80 unknown(\'insufficientData\'), and --json writes them as unknown', () => {
    // no held-out value: missing data is unknown(reason), never NaN or null (C3), as `pitwall score` reports it
    const result = heldOut(estimator(), [], 'session', READ, CTX);
    expect(result.n).toBe(0);
    expect(result.meanAbs).toEqual(unknown('insufficientData'));
    expect(result.coverage80).toEqual(unknown('insufficientData'));

    const report = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf, against: { meanAbs: 0.5, coverage80: 0.6 } });
    expect(report.meanAbs).toEqual(unknown('insufficientData'));
    expect(report.coverage80).toEqual(unknown('insufficientData'));
    expect(report.against).toEqual({ meanAbs: { today: 0.5, now: unknown('insufficientData') }, coverage80: { today: 0.6, now: unknown('insufficientData') } });

    // --json writes the report as JSON.stringify does (`pitwall profiles check`): each unknown with its reason
    const json = JSON.parse(JSON.stringify(report, null, 2)) as Record<string, unknown> & { against: { meanAbs: { now: unknown }; coverage80: { now: unknown } } };
    const missing = { known: false, reason: 'insufficientData' };
    expect(json['meanAbs']).toEqual(missing);
    expect(json['coverage80']).toEqual(missing);
    expect(json.against.meanAbs.now).toEqual(missing);
    expect(json.against.coverage80.now).toEqual(missing);

    expect(reportText(report)).toContain('meanAbs unknown (insufficientData)');
  });
});

describe('the association until M6', () => {
  it('AI frames name driver:ai:<driverId>, human frames are unassigned; each slot its team, each compound its tyre', () => {
    const association = associationOf({ trackId: 26, cars: [{ teamId: 0, driverId: 9 }, { teamId: 104, driverId: null }], compounds: [16, 18, 7] });
    expect(association).toEqual({
      track: 'track:26',
      car: ['car:0', 'car:104'],
      tyre: { 16: 'tyre:16', 18: 'tyre:18', 7: 'tyre:7' },
      aiDriver: ['driver:ai:9', null],
      humanDriver: [null, null],
    });
  });
});

describe('pitwall profiles check: its arguments', () => {
  it('reads the estimator id and every flag; --leave defaults to session', () => {
    expect(parseCheckArgs(['check', 'pit-stop.stop'], {})).toEqual({ estimator: 'pit-stop.stop', leave: 'session', fromNeutral: false });
    expect(parseCheckArgs(['check', 'fuel.base'], { leave: 'round', track: '26', 'from-neutral': true, json: 'out.json', against: 'today.json' })).toEqual({
      estimator: 'fuel.base',
      leave: 'round',
      track: 26,
      fromNeutral: true,
      json: 'out.json',
      against: 'today.json',
    });
  });

  it('a missing estimator, another verb, a bad --leave or --track is a usage error', () => {
    expect(() => parseCheckArgs(['check'], {})).toThrow(UsageError);
    expect(() => parseCheckArgs(['learn', 'fuel.base'], {})).toThrow(UsageError);
    expect(() => parseCheckArgs([], {})).toThrow(UsageError);
    expect(() => parseCheckArgs(['check', 'fuel.base', 'extra'], {})).toThrow(UsageError);
    expect(() => parseCheckArgs(['check', 'fuel.base'], { leave: 'lap' })).toThrow(UsageError);
    expect(() => parseCheckArgs(['check', 'fuel.base'], { track: 'zandvoort' })).toThrow(UsageError);
  });

  it('an unknown estimator id is a usage error naming the registered ones', () => {
    const e = estimator();
    expect(findEstimator(e.id, [e])).toBe(e);
    expect(() => findEstimator('nope', [e])).toThrow(UsageError);
    expect(() => findEstimator('nope', [e])).toThrow(e.id);
  });
});
