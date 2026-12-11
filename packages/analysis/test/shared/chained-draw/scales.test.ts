// The draw's scales (simulator switch Task A; R93, math §12; review B5, N5, N11): a positive quantity (range from 0,
// learned value above 0) is drawn on the log scale, moment-matched (`v̂ · exp(w − ½ σ_w²)`, `w = (σ_w / σ_lin) · (Σ s·δ
// + σ_own · z)`, `σ_w² = log(1 + (σ_lin / v̂)²)`, `z` normal), so its draws stay above 0 and average v̂; a share on the
// logit scale; the deviation handed on is `draw − v̂` in the entry's unit. A round or session level follows its value's
// layer-1 rule (R95, simulator switch Task L): a log-scale value's level is drawn normal and combines as
// `v · exp(w − ½ σ_w²)`, `w = (σ_w / σ_lin) · level`, `σ_lin` the level's linear spread (mean factor 1, never ≤ 0); a
// share's level normal, by the delta-method slope on the logit; an additive value's level keeps its Student-t; a count
// level (R43) still `v · exp(x)`. Additive values keep their Student-t (draw.test.ts). `chainedInput` marks each value's
// scale from its entry and leaves deferred refs out (R92). Means within 4 standard errors (review N11).
import type { LevelDraw, ProfileValue, ValueRef } from '@pitwall/domain';
import { asOfEnded, asOfNow, type AsOfView, type DeepReadonly, type EngineView, type ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { chainedInput, drawnRefs, type ChainedInput, type DrawScale } from '../../../src/shared/chained-draw/index.ts';
import { levelPosterior } from '../../../src/shared/estimation/chain.ts';
import { MODEL_ESTIMATORS } from '../../../src/shared/model-values/index.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../../src/shared/refine/index.ts';
import { association, learned, refineView } from '../refine/support.ts';
import { declaredRaceView } from '../race-model/support.ts';
import { drawMany, level, mean, of, quantile, sd, value } from './support.ts';

const N = 20_000;

/** |got − want| within `k` standard errors `se`. */
const within = (got: number, want: number, se: number, k = 4): void => {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(k * se);
};

const min = (x: Float64Array): number => x.reduce((a, b) => Math.min(a, b), Infinity);
const max = (x: Float64Array): number => x.reduce((a, b) => Math.max(a, b), -Infinity);

/** One value drawn alone on `scale`: `v ± own` (its linear total spread `own`). */
const alone = (ref: ValueRef, v: number, own: number, scale: DrawScale): ChainedInput => ({ values: [value(ref, v, own, {}, 0, { scale })], levels: [] });

describe('drawRace: the log scale (R93)', () => {
  const SCALE: ValueRef = 'driver:person:p|imperfection.scale';

  it("a never-learned person's imperfection.scale (250 ± 700): no draw ≤ 0, the mean is v̂ (4 se, 20 000 draws)", () => {
    const draws = of(drawMany(alone(SCALE, 250, 700, 'log'), N), SCALE);
    expect(min(draws)).toBeGreaterThan(0);
    within(mean(draws), 250, 700 / Math.sqrt(N));
  });

  it('moment-matched log-normal: log(draw) is normal with sd σ_w = √log(1 + (σ_lin / v̂)²), mean log v̂ − ½ σ_w²', () => {
    const draws = of(drawMany(alone(SCALE, 250, 700, 'log'), N), SCALE);
    const logs = draws.map((d) => Math.log(d));
    const sw = Math.sqrt(Math.log(1 + (700 / 250) ** 2));
    within(mean(logs), Math.log(250) - (sw * sw) / 2, sw / Math.sqrt(N));
    // the sd of a normal sample's sd is σ / √(2N)
    within(sd(logs), sw, sw / Math.sqrt(2 * N));
  });

  it('a narrow positive value: mean v̂ and sd σ_lin (4 se)', () => {
    const LANE: ValueRef = 'track:3|pit-loss.laneMs.green';
    const draws = of(drawMany(alone(LANE, 20_000, 400, 'log'), N), LANE);
    within(mean(draws), 20_000, 400 / Math.sqrt(N));
    within(sd(draws), 400, 400 / Math.sqrt(2 * N));
  });

  it('the deviation handed on is draw − v̂, in the entry\'s unit: a linear value reading a log-scale one moves by s · (draw − v̂)', () => {
    const LANE: ValueRef = 'track:3|pit-loss.laneMs.green';
    const STOP: ValueRef = 'driver:ai:3|pit-stop.releaseGapMs';
    const input: ChainedInput = { values: [value(LANE, 20_000, 400, {}, 0, { scale: 'log' }), value(STOP, 2_500, 0, { [LANE]: 0.25 })], levels: [] };
    const draws = drawMany(input, 2_000);
    const lane = of(draws, LANE);
    const stop = of(draws, STOP);
    for (let i = 0; i < lane.length; i++) expect(Math.abs((stop[i] as number) - 2_500 - 0.25 * ((lane[i] as number) - 20_000))).toBeLessThan(1e-9 * 20_000);
  });

  it('a log-scale value reading another: w = (σ_w / σ_lin) · s · δ, the draw v̂ · exp(w − ½ σ_w²) (own spread 0)', () => {
    const LANE: ValueRef = 'track:3|pit-loss.laneMs.green';
    const STOP: ValueRef = 'driver:ai:3|pit-stop.releaseGapMs';
    // the stop's linear total spread: 0.25 · 400 (all of it inherited)
    const input: ChainedInput = { values: [value(LANE, 20_000, 400), value(STOP, 2_500, 0, { [LANE]: 0.25 }, 0, { scale: 'log', total: 100 })], levels: [] };
    const draws = drawMany(input, 2_000);
    const lane = of(draws, LANE);
    const stop = of(draws, STOP);
    const sw = Math.sqrt(Math.log(1 + (100 / 2_500) ** 2));
    for (let i = 0; i < lane.length; i++) {
      const w = (sw / 100) * 0.25 * ((lane[i] as number) - 20_000);
      expect(Math.abs((stop[i] as number) - 2_500 * Math.exp(w - (sw * sw) / 2))).toBeLessThan(1e-9 * 2_500);
    }
  });

  it('a level far below its value never takes a log-scale value to 0 or below', () => {
    const WEAR: ValueRef = 'driver:ai:5|wear-factors.driver';
    const input: ChainedInput = {
      values: [value(WEAR, 0.5, 0.2, {}, 0, { scale: 'log' })],
      levels: [level(WEAR, { tauRound: 0.6, tauSession: 0.6, scale: 'log', observations: [{ session: 'live', value: -3, variance: 0.01, sensitivities: { [WEAR]: -1 } }] })],
    };
    expect(min(of(drawMany(input, N), WEAR))).toBeGreaterThan(0);
  });
});

describe('drawRace: the logit scale (R93)', () => {
  const SHARE: ValueRef = 'track:3|pit-loss.inLapShare';

  it("a share's draws stay in (0, 1), also wide and near its edge", () => {
    for (const [v, own] of [
      [0.9, 0.3],
      [0.05, 0.2],
      [0.5, 0.45],
    ] as const) {
      const draws = of(drawMany(alone(SHARE, v, own, 'logit'), 5_000), SHARE);
      expect(min(draws)).toBeGreaterThan(0);
      expect(max(draws)).toBeLessThan(1);
    }
  });

  it("a share's level combines on the logit: a level far above keeps it below 1", () => {
    const input: ChainedInput = {
      values: [value(SHARE, 0.8, 0.1, {}, 0, { scale: 'logit' })],
      levels: [level(SHARE, { tauRound: 0.3, tauSession: 0.3, scale: 'logit', observations: [{ session: 'live', value: 2, variance: 0.01, sensitivities: { [SHARE]: -1 } }] })],
    };
    const draws = of(drawMany(input, 5_000), SHARE);
    expect(min(draws)).toBeGreaterThan(0);
    expect(max(draws)).toBeLessThan(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A level follows its value's layer-1 rule (R95; math §12 "Scales")

/** The sample kurtosis m4 / m2² (a normal's 3, the Student-t ν 4's unbounded). */
const kurtosis = (x: ArrayLike<number>): number => {
  const m = mean(x);
  let m2 = 0;
  let m4 = 0;
  for (let i = 0; i < x.length; i++) {
    const d = (x[i] as number) - m;
    m2 += d * d;
    m4 += d * d * d * d;
  }
  m2 /= x.length;
  m4 /= x.length;
  return m4 / (m2 * m2);
};

/** A normal sample's kurtosis within 4 standard errors (√(24 / N)) of 3. */
const normalKurtosis = (x: ArrayLike<number>): void => within(kurtosis(x), 3, Math.sqrt(24 / x.length));

/** The value's own spread: negligible, so a draw's spread is its level's. */
const TINY = 1e-9;

/**
 * A value `v̂` (own spread negligible) on `scale` with a level of Student-t ν 4 (prior τ_round, τ_session, no
 * observations), and the level's linear spread σ_lin: its posterior sd (`levelPosterior`, the variance the draw uses).
 */
const withLevel = (ref: ValueRef, vHat: number, tau: { tauRound: number; tauSession: number }, scale: DrawScale, rate = false): { input: ChainedInput; sigmaLin: number } => {
  const l: LevelDraw & { scale: DrawScale } = { ...level(ref, { ...tau, nu: 4, scale }), rate };
  return { input: { values: [value(ref, vHat, TINY, {}, 0, { scale })], levels: [l] }, sigmaLin: Math.sqrt(levelPosterior(l, TINY * TINY).variance) };
};

const logit = (p: number): number => Math.log(p / (1 - p));

describe('drawRace: a level follows its value\'s layer-1 rule (R95)', () => {
  const WEAR: ValueRef = 'driver:ai:5|wear-factors.driver';
  const SCALE: ValueRef = 'driver:person:p|imperfection.scale';

  // a narrow level and a wide never-learned one (σ_lin / v̂ ≈ 3, as imperfection.scale's 700 on 250)
  for (const [ref, vHat, tau] of [
    [WEAR, 0.5, { tauRound: 0.12, tauSession: 0.1 }],
    [SCALE, 250, { tauRound: 500, tauSession: 400 }],
  ] as const) {
    it(`a log-scale level (v̂ ${vHat}, Student-t ν 4 declared): drawn normal, its factor > 0 with mean 1, log(factor) normal with sd σ_w and mean −½ σ_w²`, () => {
      const { input, sigmaLin } = withLevel(ref, vHat, tau, 'log');
      const factor = of(drawMany(input, N), ref).map((d) => d / vHat);
      expect(factor.every((f) => Number.isFinite(f)), 'every factor finite').toBe(true);
      expect(min(factor)).toBeGreaterThan(0);
      // the log-normal factor's sd is σ_lin / v̂ (moment-matched)
      within(mean(factor), 1, sigmaLin / vHat / Math.sqrt(N));
      const sw = Math.sqrt(Math.log1p((sigmaLin / vHat) ** 2));
      const logs = factor.map((f) => Math.log(f));
      within(mean(logs), -(sw * sw) / 2, sw / Math.sqrt(N));
      within(sd(logs), sw, sw / Math.sqrt(2 * N));
      normalKurtosis(logs);
    });
  }

  it("a share's level (Student-t ν 4 declared): drawn normal on the logit by the delta-method slope, in (0, 1), v̂ its median", () => {
    const SHARE: ValueRef = 'track:3|pit-loss.inLapShare';
    const vHat = 0.3;
    const { input, sigmaLin } = withLevel(SHARE, vHat, { tauRound: 0.1, tauSession: 0.08 }, 'logit');
    const draws = of(drawMany(input, N), SHARE);
    expect(min(draws)).toBeGreaterThan(0);
    expect(max(draws)).toBeLessThan(1);
    const slope = sigmaLin / (vHat * (1 - vHat));
    const logits = draws.map((d) => logit(d) - logit(vHat));
    // the median of a normal sample: standard error σ · √(π / 2) / √N
    within(quantile(logits, 0.5), 0, (slope * Math.sqrt(Math.PI / 2)) / Math.sqrt(N));
    within(sd(logits), slope, slope / Math.sqrt(2 * N));
    normalKurtosis(logits);
  });

  it("an additive value's level keeps its Student-t (ν 4): heavier-tailed than the normal", () => {
    const OFFSET: ValueRef = 'driver:ai:5|driver-pace.offset';
    const { input } = withLevel(OFFSET, 0.2, { tauRound: 0.3, tauSession: 0.4 }, 'linear');
    const levels = of(drawMany(input, N), OFFSET).map((d) => d - 0.2);
    expect(kurtosis(levels)).toBeGreaterThan(3 + 8 * Math.sqrt(24 / N));
  });

  it('a count level (R43) is unchanged: v · exp(x), log(draw / v̂) normal with mean 0 and sd √(τ_round² + τ_session² · ν / (ν − 2))', () => {
    const RATE: ValueRef = 'driver:ai:5|incident-rates.bigMistake';
    const vHat = 0.02;
    const tau = { tauRound: 0.3, tauSession: 0.4 };
    const { input } = withLevel(RATE, vHat, tau, 'log', true);
    const logs = of(drawMany(input, N), RATE).map((d) => Math.log(d / vHat));
    const want = Math.sqrt(tau.tauRound ** 2 + tau.tauSession ** 2 * (4 / (4 - 2)));
    within(mean(logs), 0, want / Math.sqrt(N));
    within(sd(logs), want, want / Math.sqrt(2 * N));
    normalKurtosis(logs);
  });
});

/**
 * The declared race (`withDeclaredProfiles`: every key its declared default, never learned) with every model estimator's
 * `round:<id>` and `refined:<id>` computed in chain order, as the scheduler hands them on: its levels are the refined
 * outputs' own (prior τ, no observations), not `withRefinedOutputs`' empty ones.
 */
const declaredWithLevels = (): EngineView => {
  let view = declaredRaceView();
  for (const e of MODEL_ESTIMATORS) {
    view = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundCalculator(e).compute(view)]]) };
    view = { ...view, outputs: new Map([...view.outputs, [refinedId(e.id), refinedCalculator(e, { live: ['laps'] }).compute(view)]]) };
  }
  return view;
};

describe('drawRace on a never-learned snapshot (R95; withDeclaredProfiles)', () => {
  it('no drawn log-scale value is ≤ 0 or non-finite (300 races of the declared race, every model estimator)', () => {
    const k = chainedInput(asOfNow(declaredWithLevels()), MODEL_ESTIMATORS, 'live');
    if (!k.known) throw new Error(`chainedInput unknown: ${k.reason}`);
    const input = k.value;
    const logRefs = input.values.filter((v) => v.scale === 'log').map((v) => v.ref);
    expect(logRefs.length, 'the declared race draws log-scale values').toBeGreaterThan(0);
    // levels on log-scale values are part of the draws checked (the property is about levels, R95); a level without its
    // own scale takes its value's (`planOf`)
    const logSet = new Set(logRefs);
    expect(input.levels.some((l) => !l.rate && logSet.has(l.ref) && (l.scale === undefined || l.scale === 'log')), 'some level moves a log-scale value').toBe(true);
    expect(drawnRefs(input)).toEqual(expect.arrayContaining(logRefs));
    const draws = drawMany(input, 300);
    for (const ref of logRefs) {
      const d = of(draws, ref);
      expect(d.every((x) => Number.isFinite(x)), `${ref}: every draw finite`).toBe(true);
      expect(min(d), ref).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// chainedInput: the scales from the entries, deferred refs left out, the as-of form

const PERSON = 'driver:person:p';

/** A run snapshot over real catalogue keys: a never-learned person, a share, an AI driver at 0, the inter's deferred values. */
const snapshot = (): ProfileValues => ({
  [PERSON]: { 'imperfection.scale': learned(250, 700), 'driver-pace.offset': learned(0.001, 0.002) },
  'driver:ai:5': { 'imperfection.scale': learned(0, 50) },
  'track:3': { 'pit-loss.inLapShare': learned(0.4, 0.1) },
  // compound 16 (a slick): its fresh offset read from the inter's (a deferred ref: a fixed input, never drawn)
  'tyre:16': { 'tyre-pace.freshOffset': learned(-0.01, 0.005, { own: 0.004, sensitivities: { 'tyre:7|tyre-pace.freshOffset': 0.5 } }), 'wear-terms.heatPerC': learned(0, 0.125) },
  'tyre:7': { 'tyre-pace.freshOffset': learned(0.02, 0.01), 'tyre-warmup.lap1': learned(1_500, 500) },
});

const viewOf = (values: ProfileValues = snapshot()): EngineView =>
  refineView({ values, assoc: association({ aiDriver: ['driver:ai:5', null], humanDriver: [null, PERSON], tyre: { 16: 'tyre:16', 7: 'tyre:7' } }) });

const inputOf = (view: DeepReadonly<AsOfView>): ChainedInput => {
  const k = chainedInput(view, []);
  if (!k.known) throw new Error(`chainedInput unknown: ${k.reason}`);
  return k.value;
};

const scaleOf = (input: ChainedInput, ref: ValueRef): DrawScale | undefined => (input.values.find((v) => v.ref === ref) as { scale?: DrawScale } | undefined)?.scale;

describe('chainedInput: each value\'s scale from its entry (R93)', () => {
  const inputNow = (): ChainedInput => inputOf(asOfNow(viewOf()));

  it('a positive quantity (range from 0) with v̂ > 0: log; a share: logit; a value whose range holds negatives: linear', () => {
    const input = inputNow();
    expect(scaleOf(input, `${PERSON}|imperfection.scale`)).toBe('log');
    expect(scaleOf(input, 'track:3|pit-loss.inLapShare')).toBe('logit');
    expect(scaleOf(input, `${PERSON}|driver-pace.offset`)).toBe('linear');
    expect(scaleOf(input, 'tyre:16|tyre-pace.freshOffset')).toBe('linear');
  });

  it('a positive quantity learned at 0 (v̂ not above 0): linear', () => {
    expect(scaleOf(inputNow(), 'driver:ai:5|imperfection.scale')).toBe('linear');
  });

  it("each value carries its linear total spread σ_lin (the profile value's total)", () => {
    const v = inputNow().values.find((x) => x.ref === `${PERSON}|imperfection.scale`) as { total?: number } | undefined;
    expect(v?.total).toBe(700);
  });

  it("a never-learned person's imperfection.scale drawn from the view: no draw ≤ 0, mean 250 (4 se)", () => {
    const draws = of(drawMany(inputNow(), N), `${PERSON}|imperfection.scale`);
    expect(min(draws)).toBeGreaterThan(0);
    within(mean(draws), 250, 700 / Math.sqrt(N));
  });
});

describe('chainedInput: deferred refs are never drawn (R92; review N6)', () => {
  it("the inter's values (tyre:7) and a deferred key are not in the chained input, also where a drawn value reads them", () => {
    const refs = inputOf(asOfNow(viewOf())).values.map((v) => v.ref);
    expect(refs.filter((r) => r.startsWith('tyre:7|'))).toEqual([]);
    expect(refs).not.toContain('tyre:16|wear-terms.heatPerC');
    // the value reading the deferred ref is drawn; the deferred ref stays its fixed input
    expect(refs).toContain('tyre:16|tyre-pace.freshOffset');
  });
});

describe('chainedInput on an as-of view (review A17)', () => {
  const K = 'wear-factors.driver';
  const wear = (): Record<string, ProfileValue> => ({ [K]: learned(1, 0.03), [`${K}#short`]: learned(1.2, 0.03), [`${K}#full`]: learned(0.9, 0.03) });
  const values: ProfileValues = { 'driver:ai:5': wear(), 'driver:ai:6': wear() };

  it("the setting is the as-of view's (view.fixed): an ended run with a short race assumed reads #short", () => {
    const view = refineView({ kind: 'race', raceLength: 'full', values });
    expect(inputOf(asOfNow(view)).values.map((v) => v.ref)).toContain(`driver:ai:5|${K}#full`);
    const ended = inputOf(asOfEnded(view, { laps: 50, raceLength: 'short' }));
    const refs = ended.values.map((v) => v.ref);
    expect(refs).toContain(`driver:ai:5|${K}#short`);
    expect(refs).not.toContain(`driver:ai:5|${K}#full`);
  });

  it('without profiles: unknown (C3)', () => {
    const none = { ...viewOf(), profiles: { known: false, reason: 'notApplicable' } } as EngineView;
    expect(chainedInput(asOfNow(none), []).known).toBe(false);
  });
});
