// `incident-rates`' sensitivities are math §8.1's secants (R18; simulator switch IM2), each over the read's own spread,
// one-sided where a side leaves the read's declared range, shrunk where both do, through the one helper
// (`shared/refine/secant.ts`, C43):
// - a driver's pulled rate (retirement, big mistake) to its population's rate, fitted in the same estimate (before: a
//   step of the population's sd, its lower point floored at 1e-6, its upper point never held to the range);
// - a driver's pulled big-mistake size to its population's size, fitted in the same estimate (before: always central);
// - a session's big-mistake size observation to the driver's read log spread of sizes (before: a step of 1e-6 × the
//   log spread), computed here from two observations at the read's points;
// - a driver's pooled big-mistake size to its read log spread (IM3, IM2 Q2 a; C62a: a stored value holds its
//   sensitivity to each value it read; before: none), watched at the helper.
// The population is fitted in the same estimate (no outside handle), so those secants are watched at the helper
// (`secant-spy.ts`) and computed here from the recorded function.
import { describe, expect, it, vi } from 'vitest';
import type { EntryKey, ProfileId, ValueRef } from '@pitwall/domain';
import { createRng, type Estimator, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { SessionCounts, SessionSizes } from '../../src/incident-rates/counts.ts';
import { INCIDENT_RATES_ESTIMATORS } from '../../src/incident-rates/estimators.ts';
import {
  expectEdgeSecant,
  expectSecant,
  expectSecants,
  movedPastEdge,
  oneSided,
  pastEdge,
  readOf,
  resetSecants,
  secantAt,
  type EdgeRead,
  type Read,
} from '../shared/refine/secant-spy.ts';
import { onResult, secantPoints } from '../shared/refine/secant.ts';
import {
  BIG_MISTAKE_SIZE,
  CTX,
  estimatorOf,
  mergeValues,
  populationValues,
  ref,
  RETIREMENT,
  RETIREMENT_KEY,
  RETIREMENT_VALUES,
  SIGMA_KEY,
  SIM_DRIVERS,
  simulateBigMistakes,
  simulateRetirements,
  SIZE_KEY,
} from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const est = (id: string): Estimator<unknown> => estimatorOf(INCIDENT_RATES_ESTIMATORS, id);

const AI_POPULATION: ProfileId = 'driver:ai-population';
const AI: readonly ProfileId[] = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3'];

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** `e`'s estimate of `s` reading `values` (its prior and its reads), the helper's calls recorded from its start. */
const estimateOf = (e: Estimator<unknown>, s: unknown, values: ProfileValues): ProfileValues => {
  const read = lookup(values);
  resetSecants();
  return e.estimate(s, read, read, CTX);
};

/** `e`'s statistic of the simulated sessions. */
const measured = (e: Estimator<unknown>, sessions: readonly unknown[]): unknown => sessions.map((x) => e.measure(x as never, CTX)).reduce((a, x) => e.combine(a, x), e.empty);

/** The population's value as a read of `key` (the estimate's own value of it: its number and own spread). */
const populationRead = (out: ProfileValues, values: ProfileValues, key: EntryKey): Read => {
  const r = readOf(`${AI_POPULATION}|${key}` as ValueRef, out, lookup(values));
  if (r === undefined) throw new Error(`no population value of ${key}`);
  return r;
};

/** Sessions of `AI`'s counts (exposure 20 laps each), session `r`'s events of driver `i` `events[(i + r) % 3]`, each its own round. */
const countsStat = (events: readonly number[]): SessionCounts[] =>
  [0, 1, 2].map((r) => ({
    ref: { sessionUid: `c${r}` as never, weekendId: `w${r}` },
    round: `w${r}`,
    weight: 1,
    byProfile: Object.fromEntries(AI.map((p, i) => [p, { events: events[(i + r) % events.length] as number, exposure: 20 }])),
  }));

/** Sessions of `AI`'s big-mistake sizes, session `r`'s size of driver `i` `sizes[(i + r) % 3]`, each its own round. */
const sizesStat = (sizes: readonly number[], sessions = 2): SessionSizes[] =>
  Array.from({ length: sessions }, (_, r) => ({
    ref: { sessionUid: `z${r}` as never, weekendId: `w${r}` },
    round: `w${r}`,
    weight: 1,
    byProfile: Object.fromEntries(AI.map((p, i) => [p, [sizes[(i + r) % sizes.length] as number]])),
  }));

/** A population of `key` at `value` ± `total` on both sides (AI drivers and persons), its between spread `between`. */
const population = (key: EntryKey, value: number, total: number, between: number, taus: { round: number; session: number }, rate: boolean): ProfileValues =>
  populationValues(key, { ai: { value, total, tauBetween: between }, human: { value, total, tauBetween: between } }, taus, rate);

describe('incident-rates: a driver’s pulled rate to its population’s is a §8.1 secant (R18; simulator switch IM2)', () => {
  it('retirement: every driver’s sensitivity to its population’s rate, over the population’s own spread within its range', () => {
    const sim = simulateRetirements(createRng(11), 'sec');
    const out = estimateOf(est(RETIREMENT), measured(est(RETIREMENT), sim.sessions), RETIREMENT_VALUES);
    expect(expectSecants(out, lookup(RETIREMENT_VALUES), SIM_DRIVERS, [RETIREMENT_KEY])).toBeGreaterThan(0);
  });

  it('retirement: a population rate whose own spread passes its range’s upper edge gives the one-sided secant (no point past the range)', () => {
    // rates near the range's top (0.05 per lap), the population's prior there: its spread reaches past 0.05
    const values = population(RETIREMENT_KEY, 0.04, 0.01, 0.016, { round: 0.25, session: 0.3 }, true);
    const out = estimateOf(est(RETIREMENT), countsStat([2, 1, 1]), values);
    expect(oneSided(populationRead(out, values, RETIREMENT_KEY)), 'the population’s points one-sided').toBe(true);
    expect(expectSecants(out, lookup(values), AI, [RETIREMENT_KEY])).toBe(AI.length);
  });
});

describe('incident-rates: a driver’s pulled big-mistake size to its population’s is a §8.1 secant (R18; simulator switch IM2)', () => {
  it('big-mistake size: every driver’s sensitivity to its population’s size, over the population’s own spread within its range', () => {
    const sim = simulateBigMistakes(createRng(12), 'size', 'sec');
    const values = sim.values as ProfileValues;
    const out = estimateOf(est(BIG_MISTAKE_SIZE), measured(est(BIG_MISTAKE_SIZE), sim.sessions), values);
    expect(expectSecants(out, lookup(values), SIM_DRIVERS, [SIZE_KEY])).toBeGreaterThan(0);
  });

  it('big-mistake size: a population size whose own spread passes its range’s lower edge gives the one-sided secant', () => {
    // sizes just above the range's bottom (5 s), the population's prior there: its spread reaches below 5000 ms
    const values = mergeValues(
      population(SIZE_KEY, 6000, 3000, 1800, { round: 1000, session: 1500 }, false),
      Object.fromEntries(AI.map((p) => [p, { [SIGMA_KEY]: pv(0.3, 0.05) }])),
    );
    const out = estimateOf(est(BIG_MISTAKE_SIZE), sizesStat([5600, 6200, 7000]), values);
    expect(oneSided(populationRead(out, values, SIZE_KEY)), 'the population’s points one-sided').toBe(true);
    for (const p of AI) expect(Object.keys(out[p]?.[SIZE_KEY]?.sensitivities ?? {}), `${p}: its pull toward the population`).toContain(ref(AI_POPULATION, SIZE_KEY));
    expect(expectSecants(out, lookup(values), AI, [SIZE_KEY])).toBeGreaterThanOrEqual(AI.length);
  });
});

describe('incident-rates: a driver’s pooled big-mistake size to its read log spread is a §8.1 secant (C62a; simulator switch IM3, IM2 Q2 a)', () => {
  // each driver role's sessions pooled at its own learned log spread (the Huber scale): the stored size names that read
  const PERSON: ProfileId = 'driver:person:p1';
  const DRIVERS: readonly ProfileId[] = [...AI, PERSON];
  /** Each driver's read log spread: distinct values and own spreads, so each secant is found at its own read. */
  const SIGMAS: Readonly<Record<ProfileId, { x: number; own: number }>> = {
    'driver:ai:1': { x: 0.25, own: 0.03 },
    'driver:ai:2': { x: 0.35, own: 0.05 },
    'driver:ai:3': { x: 0.45, own: 0.07 },
    [PERSON]: { x: 0.4, own: 0.04 },
  };
  const sigmaValues = (): ProfileValues => Object.fromEntries(DRIVERS.map((p) => [p, { [SIGMA_KEY]: pv((SIGMAS[p] as { x: number }).x, 0.1, (SIGMAS[p] as { own: number }).own) }]));
  const valuesOf = (): ProfileValues => mergeValues(population(SIZE_KEY, 12_000, 1_500, 3_000, { round: 1_000, session: 1_500 }, false), sigmaValues());

  /** Two sessions (each its own round), each driver several sizes with one far out, so the Huber centre moves with the scale. */
  const stat = (): SessionSizes[] =>
    [0, 1].map((r) => ({
      ref: { sessionUid: `g${r}` as never, weekendId: `wg${r}` },
      round: `wg${r}`,
      weight: 1,
      byProfile: Object.fromEntries(DRIVERS.map((p, i) => [p, [6_000 + 500 * i, 7_000 + 300 * r, 8_000 + 200 * i, 30_000 - 2_000 * r - 1_000 * i]])),
    }));

  it('every driver’s stored size names its own read log spread, the secant over that read’s own spread within its range', () => {
    const values = valuesOf();
    const out = estimateOf(est(BIG_MISTAKE_SIZE), stat(), values);
    for (const p of DRIVERS) {
      const got = out[p]?.[SIZE_KEY]?.sensitivities[ref(p, SIGMA_KEY)];
      expect(got, `${p}: a sensitivity to its read log spread`).toBeDefined();
      const r = readOf(ref(p, SIGMA_KEY), out, lookup(values));
      expect(r, `${p}: its log spread read`).toBeDefined();
      expect(oneSided(r as Read), `${p}: its log spread inside its range (central)`).toBe(false);
      expectSecant(got as number, r as Read, `${p} ${SIZE_KEY} ← ${ref(p, SIGMA_KEY)}`);
    }
    expect(expectSecants(out, lookup(values), DRIVERS, [SIZE_KEY])).toBeGreaterThanOrEqual(2 * DRIVERS.length);
  });

  it('a read log spread whose own spread passes its range’s lower edge gives the one-sided secant', () => {
    const driver = AI[0] as ProfileId;
    const near: Read = { key: SIGMA_KEY, x: 0.1, own: 0.03 };
    const edge = pastEdge(near);
    expect(edge, 'the log spread’s range has a finite lower edge').toBeDefined();
    const values = mergeValues(valuesOf(), { [driver]: { [SIGMA_KEY]: pv(near.x, 0.1, near.own) } });
    const e: EdgeRead = { profile: driver, key: SIZE_KEY, ref: ref(driver, SIGMA_KEY), holder: driver, readKey: SIGMA_KEY, edge: edge as Read };
    expectEdgeSecant(estimateOf(est(BIG_MISTAKE_SIZE), stat(), movedPastEdge(values, e)), e);
  });
});

describe('incident-rates: a session’s big-mistake size observation to the read log spread is a §8.1 secant (R18; simulator switch IM2)', () => {
  const DRIVER = AI[0] as ProfileId;
  const SIZE_REF = ref(DRIVER, SIZE_KEY);
  const SIGMA_REF = ref(DRIVER, SIGMA_KEY);
  // one session's sizes, one far out: the Huber centre moves with the log spread, non-linearly
  const stat = (): SessionSizes[] => [{ ref: { sessionUid: 'o' as never, weekendId: 'wo' }, round: 'wo', weight: 1, byProfile: { [DRIVER]: [6000, 7000, 7500, 30000] } }];

  /** The observation of the driver's size at the read log spread `sigma` (own spread `own`). */
  const valueAt = (sigma: number, own: number): Extract<Observation, { kind: 'normal' }> => {
    const read: ReadValue = (profile, key) => (profile === DRIVER && key === SIGMA_KEY ? pv(sigma, Math.max(own, 0.05), own) : undefined);
    const o = est(BIG_MISTAKE_SIZE).observe(stat(), read, CTX).values[SIZE_REF];
    if (o === undefined || o.kind !== 'normal') throw new Error('no normal observation');
    return o;
  };

  const inside: Read = { key: SIGMA_KEY, x: 0.3, own: 0.08 };
  const cases: readonly { name: string; read: Read | undefined }[] = [
    { name: 'inside its range (central)', read: inside },
    { name: "its own spread past its range's edge (one-sided)", read: pastEdge(inside) },
  ];
  for (const c of cases) {
    it(`a log spread ${c.name}: the secant of two observations at its points`, () => {
      expect(c.read, 'the log spread’s range has a finite edge').toBeDefined();
      const r = c.read as Read;
      if (c.name.includes('one-sided')) expect(secantPoints(r.x, r.own, r.key)).toContain(0);
      const got = valueAt(r.x, r.own).sensitivities[SIGMA_REF];
      const want = secantAt((by) => valueAt(r.x + by, r.own).value, r, onResult(SIZE_REF, valueAt(r.x, r.own).value));
      expect(got, 'a sensitivity to the log spread').toBeDefined();
      expect(Math.abs((got as number) * (want.points[1] - want.points[0]) - want.rise), `${got} against the secant ${want.secant}`).toBeLessThanOrEqual(1e-9 * want.scale);
    });
  }
});
