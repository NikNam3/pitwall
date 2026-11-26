// `checkEstimator` (contract C62a, C86; race-model M1; math §4.3, §6, design §2, §6, contract change 4): the one check
// every estimator's tests call. Toy estimators that keep each property pass it; a toy that breaks one fails with that
// property named. The expected value of a profile with no data of its own (`parentExpectation`) is pinned by numbers.
import { describe, expect, it } from 'vitest';
import { LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileValue, type ZeroPoint } from '@pitwall/domain';
import type { EstimatorCtx, ReadValue } from '../../src/calc/estimator-types.ts';
import { brokenProperty, checkEstimator, parentExpectation, type ParentContext } from '../support/estimator-properties.ts';
import { pv } from '../support/profile-values.ts';
import {
  decl,
  MY_TEAM,
  TOY_AI,
  TOY_CAR_SUM,
  TOY_PERSON,
  TOY_RATING,
  TOY_TEAMS,
  toyBlock,
  toyBlockCheck,
  toyCarBlock,
  toyCarCheck,
  toyDriver,
  toyDriverCheck,
  toySlice,
} from '../support/toy-estimators.ts';

const STOP = 'toy.stopMs';
const POPULATION_PARENTS = { aiDriver: { profile: 'driver:ai-population', key: STOP }, person: { profile: 'driver:defaults', key: STOP } } as const;

const WEAR = 'toy.wearFactor';
const AI_WEAR_1: ZeroPoint = { id: 'toy-ai-wear-1', key: WEAR, value: 1, on: { asParentOf: 'aiDriver' }, note: 'the AI field average = 1×' };
const WEAR_PARENTS = { aiDriver: { zeroPoint: AI_WEAR_1.id }, person: { profile: 'driver:defaults', key: WEAR } } as const;

const PACE = 'toy.paceOffset';
const RATING_PARENTS = { aiDriver: { rating: true }, person: { profile: 'driver:defaults', key: PACE } } as const;

/** The estimators' context: no config, the pipeline's default hyperparameters. */
const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** A read over `values` (profile → key → value). */
const reading =
  (values: Record<string, Record<EntryKey, ProfileValue>>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

describe('parentExpectation: no data → parent (C86, math §4.3)', () => {
  const ctx = (o: Partial<ParentContext> = {}): ParentContext => ({ zeroPoints: [AI_WEAR_1], entries: [], ...o });

  it('no data → parent: a zero-point parent 1 with τ_b 0.05 gives 1 ± 0.05 (total) and own 0.05', () => {
    const read = reading({ 'driver:ai-population': { [`${WEAR}.tauBetween`]: pv(0.05, 0) } });
    expect(parentExpectation({ zeroPoint: AI_WEAR_1.id }, { profile: 'driver:ai:9999', key: WEAR, kind: 'aiDriver' }, read, ctx())).toEqual({ value: 1, total: 0.05, own: 0.05 });
  });

  it('no data → parent: a parent 3.0 ± 0.2 with τ_b 0.15 gives total 0.25', () => {
    const read = reading({ 'driver:ai-population': { [STOP]: pv(3.0, 0.2), [`${STOP}.tauBetween`]: pv(0.15, 0) } });
    const e = parentExpectation(POPULATION_PARENTS.aiDriver, { profile: 'driver:ai:9999', key: STOP, kind: 'aiDriver' }, read, ctx());
    expect(e).toMatchObject({ value: 3.0, own: 0.15, sensitivities: { [`driver:ai-population|${STOP}`]: 1 }, spreadKind: 'parameter' });
    expect(typeof e === 'object' && e.total).toBeCloseTo(0.25, 12);
  });

  it('no data → parent for a level τ (R61): shrunk on the log scale, τ_b a spread of log τ', () => {
    const TAU = 'session-levels.base.tauSession';
    const read = reading({ 'track:population': { [TAU]: pv(0.0044, 0.001), [`${TAU}.tauBetween`]: pv(0.5, 0) } });
    const e = parentExpectation({ profile: 'track:population', key: TAU }, { profile: 'track:9999', key: TAU, kind: 'track' }, read, ctx());
    const Z = 1.959963984540054;
    const s = Math.hypot(0.5, Math.asinh((Z * 0.001) / 0.0044) / Z);
    expect(e).toMatchObject({ value: 0.0044, sensitivities: { [`track:population|${TAU}`]: 1 }, spreadKind: 'parameter' });
    expect(typeof e === 'object' && e.total).toBeCloseTo((0.0044 * Math.sinh(Z * s)) / Z, 12);
    expect(typeof e === 'object' && e.own).toBeCloseTo((0.0044 * Math.sinh(Z * 0.5)) / Z, 12);
    // in τ's own unit, never τ_b added to it (≈ 0.5 of a lap)
    expect(typeof e === 'object' && e.total).toBeLessThan(0.01);
  });

  it('the between spread where the catalogue holds it: a person whose entry\'s tauBetween lies only in the AI driver population reads it there (E9 Q1 a)', () => {
    const KEY = 'driver-pace.difficultySlope';
    const entries = [{ key: `${KEY}.tauBetween`, holder: 'driver:ai-population' }] as unknown as ParentContext['entries'];
    const read = reading({ 'driver:ai-population': { 'session-levels.difficultySlope': pv(-0.0008, 0.0002), [`${KEY}.tauBetween`]: pv(0.0003, 0) } });
    const e = parentExpectation({ profile: 'driver:ai-population', key: 'session-levels.difficultySlope' }, { profile: 'driver:person:x', key: KEY, kind: 'person' }, read, ctx({ entries }));
    expect(e).toMatchObject({ value: -0.0008, own: 0.0003 });
    expect(typeof e === 'object' && e.total).toBeCloseTo(Math.hypot(0.0003, 0.0002), 12);
  });

  it('a person\'s parent in driver defaults takes driver defaults\' between spread, not the AI driver population\'s (R61)', () => {
    const read = reading({ 'driver:defaults': { [STOP]: pv(2.5, 0.3), [`${STOP}.tauBetween`]: pv(0.4, 0) }, 'driver:ai-population': { [`${STOP}.tauBetween`]: pv(0.01, 0) } });
    const e = parentExpectation(POPULATION_PARENTS.person, { profile: 'driver:person:x', key: STOP, kind: 'person' }, read, ctx());
    expect(e).toMatchObject({ value: 2.5, own: 0.4 });
    expect(typeof e === 'object' && e.total).toBeCloseTo(0.5, 12);
  });

  it('no data → parent with a rating parent: value β·(rating − r_ref), sensitivity to β = rating − r_ref', () => {
    const read = reading({
      'driver:ai-population': { [`${PACE}.tauBetween`]: pv(0.1, 0), [TOY_RATING.slope]: pv(0.04, 0.01), [PACE]: pv(0.2, 0.05) },
      'driver:ai:9999': { 'ratings.pace': pv(90, 0) },
    });
    const e = parentExpectation({ rating: true }, { profile: 'driver:ai:9999', key: PACE, kind: 'aiDriver' }, read, ctx({ rating: TOY_RATING }));
    expect(e).toMatchObject({ own: 0.1, sensitivities: { [`driver:ai-population|${TOY_RATING.slope}`]: 5 }, spreadKind: 'parameter' });
    expect(typeof e === 'object' && e.value).toBeCloseTo(0.2, 12);
    expect(typeof e === 'object' && e.total).toBeCloseTo(Math.hypot(0.1, 5 * 0.01), 12);
    // unrated: the AI driver population's value, widened by the ratings' spread × the slope
    const unrated = parentExpectation({ rating: true }, { profile: 'driver:ai:9998', key: PACE, kind: 'aiDriver' }, read, ctx({ rating: TOY_RATING }));
    expect(unrated).toMatchObject({ value: 0.2, own: 0.1 });
    expect(typeof unrated === 'object' && unrated.total).toBeCloseTo(Math.hypot(0.1, 4 * 0.04, 0.05), 12);
  });

  it('a root parent: the declared default and its spread', () => {
    const entries = [decl(STOP, 'driver', { value: 3.3, spread: 1 })];
    expect(parentExpectation(null, { profile: 'driver:ai-population', key: STOP, kind: 'aiPopulation' }, reading({}), ctx({ entries }))).toEqual({ value: 3.3, total: 1 });
  });

  it('a missing between spread or parent value is named', () => {
    expect(parentExpectation(POPULATION_PARENTS.aiDriver, { profile: 'driver:ai:9999', key: STOP, kind: 'aiDriver' }, reading({}), ctx())).toMatch(/tauBetween in driver:ai-population/);
  });
});

describe('checkEstimator (C86)', () => {
  it('checkEstimator on a toy normal-mean estimator passes and on a broken (non-associative) one fails', () => {
    expect(brokenProperty(() => checkEstimator(toyDriver(STOP, POPULATION_PARENTS), toyDriverCheck(STOP, POPULATION_PARENTS)))).toBeUndefined();
    expect(brokenProperty(() => checkEstimator(toyDriver(STOP, POPULATION_PARENTS, { breaks: 'nonAssociative' }), toyDriverCheck(STOP, POPULATION_PARENTS)))).toBe('associative');
  });

  it('checkEstimator fails a toy estimator whose estimate shrinks toward something other than its declared parent', () => {
    expect(brokenProperty(() => checkEstimator(toyDriver(STOP, POPULATION_PARENTS, { breaks: 'wrongParent' }), toyDriverCheck(STOP, POPULATION_PARENTS)))).toBe('noDataParent');
  });

  it('a toy with a rating parent passes, for a rated and an unrated new AI driver', () => {
    expect(brokenProperty(() => checkEstimator(toyDriver(PACE, RATING_PARENTS, { rating: TOY_RATING }), toyDriverCheck(PACE, RATING_PARENTS)))).toBeUndefined();
  });

  it('checkEstimator fails a toy driver estimator whose AI and person parents take a fourth shape', () => {
    // swapped: the AI drivers shrink toward driver defaults, the persons toward the AI driver population
    const swapped = { aiDriver: { profile: 'driver:defaults', key: STOP }, person: { profile: 'driver:ai-population', key: STOP } } as const;
    expect(brokenProperty(() => checkEstimator(toyDriver(STOP, swapped), toyDriverCheck(STOP, swapped)))).toBe('fairness');
    // the same reference for both is allowed
    const same = { aiDriver: { profile: 'driver:ai-population', key: STOP }, person: { profile: 'driver:ai-population', key: STOP } } as const;
    expect(brokenProperty(() => checkEstimator(toyDriver(STOP, same), toyDriverCheck(STOP, same)))).not.toBe('fairness');
  });

  it('a parent naming a key its profile cannot hold fails', () => {
    const missing = { aiDriver: { profile: 'driver:ai-population', key: 'toy.nowhere' }, person: { profile: 'driver:defaults', key: 'toy.nowhere' } } as const;
    expect(brokenProperty(() => checkEstimator(toyDriver(STOP, missing), toyDriverCheck(STOP, missing)))).toBe('parents');
  });

  it('a zero point asParentOf a kind must be that kind\'s declared parent', () => {
    const populations = { aiDriver: { profile: 'driver:ai-population', key: WEAR }, person: { profile: 'driver:defaults', key: WEAR } } as const;
    expect(brokenProperty(() => checkEstimator(toyDriver(WEAR, populations), toyDriverCheck(WEAR, populations, { zeroPoints: [AI_WEAR_1] })))).toBe('parents');
  });

  it('a new AI driver with no data sits at 1 ± τ_between for the wear factor and leaves every other AI driver\'s estimate unchanged', () => {
    const check = toyDriverCheck(WEAR, WEAR_PARENTS, { defaults: 1.1, tauAi: 0.05, tauHuman: 0.2, zeroPoints: [AI_WEAR_1] });
    const toy = toyDriver(WEAR, WEAR_PARENTS, { zeroPoints: [AI_WEAR_1] });
    expect(brokenProperty(() => checkEstimator(toy, check))).toBeUndefined();
    const read: ReadValue = (p, k) => check.values[p]?.[k];
    const sessions = [toySlice([...TOY_AI.map((p) => ({ ai: p, samples: [0.9, 1.2, 1.05] })), { human: TOY_PERSON, samples: [1.3, 1.2] }])];
    const base = sessions.map((s) => toy.measure(s, CTX)).reduce(toy.combine, toy.empty);
    const before = toy.estimate(base, read, read, CTX);
    const after = toy.estimate(toy.combine(base, check.noData('driver:ai:9999')), read, read, CTX);
    expect(after['driver:ai:9999']![WEAR]).toMatchObject({ value: { known: true, value: 1 }, total: 0.05, own: 0.05 });
    for (const p of [...TOY_AI, TOY_PERSON]) expect(after[p]).toEqual(before[p]);
  });

  it('checkEstimator fails a toy estimator that breaks a mean-over zero point after one session', () => {
    expect(brokenProperty(() => checkEstimator(toyCarBlock(), toyCarCheck()))).toBeUndefined();
    expect(brokenProperty(() => checkEstimator(toyCarBlock({ breaks: 'noRecentring' }), toyCarCheck()))).toBe('zeroPoint');
  });

  it('a profile outside the reference set (My Team) learns its value without moving the set\'s mean: adding it leaves the mean over the set exactly at its value', () => {
    const check = toyCarCheck({ myTeam: true });
    const toy = toyCarBlock();
    expect(brokenProperty(() => checkEstimator(toy, check))).toBeUndefined();
    const read: ReadValue = (p, k) => check.values[p]?.[k];
    const teams = TOY_TEAMS.map((p, i) => ({ car: p, samples: [0.3 * (i - 1), 0.3 * (i - 1) + 0.1] }));
    const withoutMyTeam = toy.estimate(toy.measure(toySlice(teams), CTX), read, read, CTX);
    const withMyTeam = toy.estimate(toy.measure(toySlice([...teams, { car: MY_TEAM, samples: [1.4, 1.6, 1.5, 1.5] }]), CTX), read, read, CTX);
    const mean = (out: typeof withMyTeam) => TOY_TEAMS.reduce((m, p) => m + (out[p]!['toy.carOffset']!.value as { value: number }).value, 0) / TOY_TEAMS.length;
    expect(Math.abs(mean(withMyTeam) - TOY_CAR_SUM.value)).toBeLessThanOrEqual(1e-9);
    for (const p of TOY_TEAMS) expect(withMyTeam[p]).toEqual(withoutMyTeam[p]);
    // My Team's own value: its samples, shrunk toward the zero point by its few laps
    const mine = (withMyTeam[MY_TEAM]!['toy.carOffset']!.value as { value: number }).value;
    expect(mine).toBeGreaterThan(1.2);
    expect(mine).toBeLessThan(1.5);
  });

  it('a toy block whose entries live in a track profile, the track population and the AI driver population estimates all three in one call and passes', () => {
    expect(brokenProperty(() => checkEstimator(toyBlock(), toyBlockCheck()))).toBeUndefined();
  });

  it('recovery fails an estimator whose spreads are far too narrow', () => {
    const narrow = { ...toyDriver(STOP, POPULATION_PARENTS) };
    const estimate = narrow.estimate;
    narrow.estimate = (s, prior, read, ctx) =>
      Object.fromEntries(Object.entries(estimate(s, prior, read, ctx)).map(([p, byKey]) => [p, Object.fromEntries(Object.entries(byKey).map(([k, v]) => [k, Object.keys(s[p] ?? {}).length > 0 && (s[p]?.n ?? 0) > 0 ? { ...v, total: v.total / 50 } : v]))]));
    expect(brokenProperty(() => checkEstimator(narrow, toyDriverCheck(STOP, POPULATION_PARENTS)))).toBe('recovery');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Race model Plan 2 M8: the observe properties and the no-data τs (contract change 5, math §8.1, R61).

type ToyStat = Parameters<ReturnType<typeof toyDriver>['observe']>[0];

/**
 * The toy driver estimator with an `observe`: each profile's session mean plus `k · (pop − 3)` (0 at the snapshot's
 * 3.0), so its sensitivity to the AI driver population's value is `k`; `claimed` the sensitivity it reports.
 */
const observingToy = (o: { k?: number; claimed?: number; bias?: number } = {}) => {
  const { k = 0.5, claimed = k, bias = 0 } = o;
  const popRef = `driver:ai-population|${STOP}` as const;
  const e = toyDriver(STOP, POPULATION_PARENTS);
  return {
    ...e,
    observe: (s: ToyStat, read: ReadValue) => {
      const pop = read('driver:ai-population', STOP);
      const p0 = pop !== undefined && pop.value.known ? pop.value.value : 0;
      const values = Object.fromEntries(
        Object.entries(s)
          .filter(([, x]) => x.n > 0)
          .map(([p, { n, sum }]) => [`${p}|${STOP}`, { kind: 'normal' as const, value: sum / n + k * (p0 - 3) + bias, variance: 0.09 / n, df: n - 1, sensitivities: { [popRef]: claimed } }]),
      );
      return { values, blocks: [] };
    },
  };
};

/** `toyDriverCheck`'s draws with each session's planted θ_s: the toy plants no session level, so θ_s is each profile's truth. */
const plantedCheck = () => {
  const check = toyDriverCheck(STOP, POPULATION_PARENTS);
  return {
    ...check,
    simulate: (rng: Parameters<typeof check.simulate>[0]) => {
      const sim = check.simulate(rng);
      const theta = Object.fromEntries(Object.entries(sim.truth).map(([p, byKey]) => [`${p}|${STOP}`, byKey[STOP]!]));
      return { ...sim, sessionTruth: sim.sessions.map(() => theta) };
    },
  };
};

describe('checkEstimator: observe (M8; contract change 5)', () => {
  it('an observe whose sensitivities are its finite differences and whose values recover the planted θ_s passes', () => {
    expect(brokenProperty(() => checkEstimator(observingToy(), plantedCheck()))).toBeUndefined();
  });
  it("observe's sensitivities equal central finite differences of its value (1e-6): a wrong one fails", () => {
    expect(brokenProperty(() => checkEstimator(observingToy({ claimed: 0.25 }), plantedCheck()))).toBe('observeSensitivities');
  });
  it('observe recovers a planted session value θ_s within 2 spreads in ≥ 90 % of draws: a biased one fails', () => {
    expect(brokenProperty(() => checkEstimator(observingToy({ bias: 1 }), plantedCheck()))).toBe('observeRecovery');
  });
});

describe("checkEstimator: no data → the population's τs (M8; R61)", () => {
  const TAU = `${STOP}.tauSession`;
  /** The toy driver estimator that also gives each profile its `tauSession`: its population's, or `wrong` for a profile without data. */
  const withTaus = (wrong?: number) => {
    const e = toyDriver(STOP, POPULATION_PARENTS);
    const estimate = e.estimate;
    return {
      ...e,
      estimate: ((s, prior, read, ctx) => {
        const out = estimate(s, prior, read, ctx);
        return Object.fromEntries(
          Object.entries(out).map(([p, byKey]) => {
            const above = p.startsWith('driver:ai:') ? 'driver:ai-population' : 'driver:defaults';
            const own = wrong !== undefined && (s[p]?.n ?? 0) === 0 ? pv(wrong, 0) : (read(above, TAU) as ProfileValue);
            return [p, { ...byKey, [TAU]: own }];
          }),
        );
      }) as typeof estimate,
    };
  };
  const check = () => {
    const c = toyDriverCheck(STOP, POPULATION_PARENTS);
    return {
      ...c,
      values: { ...c.values, 'driver:ai-population': { ...c.values['driver:ai-population'], [TAU]: pv(0.2, 0) }, 'driver:defaults': { ...c.values['driver:defaults'], [TAU]: pv(0.5, 0) } },
    };
  };
  it("with no data of its own a profile's τs are its population's", () => {
    expect(brokenProperty(() => checkEstimator(withTaus(), check()))).toBeUndefined();
  });
  it('a profile without data holding another τ fails', () => {
    expect(brokenProperty(() => checkEstimator(withTaus(0.123), check()))).toBe('noDataTaus');
  });
});
