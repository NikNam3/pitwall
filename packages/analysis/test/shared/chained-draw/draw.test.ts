// The two-layer draw (race model Plan 2 Task C7; math §8.1, §12; R35, R39, R45; C2): `drawRace` on hand-built inputs.
// Layer 1 draws each learned value from its own spread and its sensitivities to the values drawn before it (a block
// jointly); layer 2 draws each level from its posterior given those draws. Every moment is checked against
// `chainCovariance` (M2b) or `sessionValue` (M8), the two closed forms the draw must agree with.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { drawnRefs, drawRace, type ChainedInput } from '../../../src/shared/chained-draw/index.ts';
import { levelPosterior } from '../../../src/shared/estimation/chain.ts';
import { chainCovariance } from '../../../src/shared/estimation/index.ts';
import { rateSessionValue, sessionValue } from '../../../src/shared/refine/index.ts';
import { profileRng } from '../../../src/race-forecast/draws.ts';
import { learned, NU_NORMAL } from '../refine/support.ts';
import { covariance, drawMany, level, mean, of, quantile, sd, value } from './support.ts';

const N = 20_000;

/** Whether `got` lies within `tol` of `want`, `scale` the unit of the tolerance. */
const near = (got: number, want: number, scale: number, tol = 0.05): void => {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(tol * scale);
};

describe('drawRace: the draws equal the chain covariance (math §8.1, §12; R39)', () => {
  const G: ValueRef = 'track:3|track-evolution.fuelEffect';
  const CAR: ValueRef = 'car:0|car-pace.offset';
  const DRV: ValueRef = 'driver:ai:5|driver-pace.offset';
  // a kind-2 value inside the driver's term (R45): the term is DRV + 2 · W
  const W: ValueRef = 'driver:ai:5|driver-pace.difficultySlope';
  const input: ChainedInput = {
    values: [value(G, 30, 3), value(CAR, 2, 2, { [G]: 0.5 }), value(DRV, 1, 1, { [G]: 0.2, [CAR]: 1.5 }), value(W, 0.4, 0.5, { [G]: 0.1 })],
    levels: [
      // layer 2 (math §12 as amended, R81): the term's deviation from R35's posterior, minus its members' drawn deviations
      level(DRV, {
        tauRound: 1.5,
        tauSession: 2,
        members: [
          { ref: DRV, c: 1 },
          { ref: W, c: 2 },
        ],
        observations: [
          { session: 'b1', value: 0.8, variance: 1, sensitivities: { [DRV]: -1, [W]: -2, [G]: 0.3 } },
          { session: 'live', value: -0.5, variance: 0.5, sensitivities: { [DRV]: -1, [W]: -2 } },
        ],
      }),
      // a later level reads the driver's level drawn before it
      level(CAR, { tauRound: 1, tauSession: 1, observations: [{ session: 'b1', value: 1, variance: 2, sensitivities: { [CAR]: -1, [DRV]: 0.5 } }] }),
    ],
  };

  it('the draws\' covariance equals chainCovariance over both layers (5 % over 20 000 draws)', () => {
    const refs = [G, CAR, DRV, W];
    const want = chainCovariance(input.values, input.levels, refs);
    const draws = drawMany(input, N);
    refs.forEach((a, i) =>
      refs.forEach((b, j) => {
        const scale = Math.sqrt((want[i]?.[i] as number) * (want[j]?.[j] as number));
        near(covariance(of(draws, a), of(draws, b)), want[i]?.[j] as number, scale);
      }),
    );
    // a value without a level is centred on its learned value
    near(mean(of(draws, G)), 30, 3);
    // layer 2 conditions on the term (R81): the driver's term DRV + 2 · W, drawn first among the levels, is independent
    // of every layer-1 value whose level reads no earlier level (G, W), in chainCovariance's closed form and in the draws
    const at = (r: ValueRef): number => refs.indexOf(r);
    const termSd = Math.sqrt((want[at(DRV)]?.[at(DRV)] as number) + 4 * (want[at(DRV)]?.[at(W)] as number) + 4 * (want[at(W)]?.[at(W)] as number));
    const term = Float64Array.from(of(draws, DRV), (d, i) => d + 2 * (of(draws, W)[i] as number));
    const closedWith = (r: ValueRef): number => (want[at(DRV)]?.[at(r)] as number) + 2 * (want[at(W)]?.[at(r)] as number);
    for (const r of [G, W]) {
      expect(Math.abs(closedWith(r))).toBeLessThan(1e-9 * termSd * Math.sqrt(want[at(r)]?.[at(r)] as number));
      near(covariance(term, of(draws, r)), 0, termSd * sd(of(draws, r)));
    }
    // the car's level reads the driver's level drawn before it (sensitivity 0.5): the car's value carries g · 0.5 · D_DRV,
    // g its level's gain on that observation, D_DRV the driver's term deviation (R35's posterior variance)
    const layer1 = chainCovariance(input.values, [], refs);
    const termVar1 = (layer1[at(DRV)]?.[at(DRV)] as number) + 4 * (layer1[at(DRV)]?.[at(W)] as number) + 4 * (layer1[at(W)]?.[at(W)] as number);
    const varD = levelPosterior(input.levels[0] as LevelDraw, termVar1).variance;
    const g = levelPosterior(input.levels[1] as LevelDraw, layer1[at(CAR)]?.[at(CAR)] as number).gains[0] as number;
    const carCov = g * 0.5 * varD;
    expect(Math.abs(closedWith(CAR) - carCov)).toBeLessThan(1e-9 * termSd * Math.sqrt(want[at(CAR)]?.[at(CAR)] as number));
    near(covariance(term, of(draws, CAR)), carCov, termSd * sd(of(draws, CAR)));
  });

  it('drawnRefs: every value\'s ref, then every level\'s ref naming no value; one number per ref', () => {
    const extra: ValueRef = 'track:3|session-levels.base';
    const withExtra: ChainedInput = { values: input.values, levels: [...input.levels, level(extra, { tauRound: 1, tauSession: 1 })] };
    expect(drawnRefs(withExtra)).toEqual([G, CAR, DRV, W, extra]);
    expect(drawRace(withExtra, profileRng(1, 0))).toHaveLength(5);
  });
});

describe('drawRace: values that read each other (math §8.1, §12; R44, R99)', () => {
  // a track's base lap, learned from the fresh offset and the car offset, which are fractions of it
  const G: ValueRef = 'track:3|track-evolution.fuelEffect';
  const T: ValueRef = 'track:3|session-levels.base';
  const FRESH: ValueRef = 'tyre:16|tyre-pace.freshOffset';
  const CAR: ValueRef = 'car:0|car-pace.offset';
  const AFTER: ValueRef = 'driver:ai:5|driver-pace.offset';
  // the reads within the loop are strong, so a draw that dropped or lagged one misses the tolerance
  const loop = (values: Partial<Record<'fresh' | 'base', Parameters<typeof value>[5]>> = {}): ChainedInput => ({
    values: [
      value(AFTER, 0, 0.5, { [T]: 0.4 }),
      value(T, 90, 2, { [FRESH]: 0.8, [CAR]: -0.5, [G]: 0.6 }, 0, values.base),
      value(FRESH, 5, 1, { [T]: -0.6 }, 0, values.fresh),
      value(CAR, 1, 1.5, { [T]: 0.5 }),
      value(G, 3, 1),
    ],
    levels: [],
  });

  it('the draws\' covariance equals chainCovariance where values read each other, with a level on a looped term', () => {
    const input: ChainedInput = {
      values: loop().values,
      levels: [level(T, { tauRound: 1, tauSession: 1.5, members: [{ ref: T, c: 1 }, { ref: CAR, c: 2 }], observations: [{ session: 'b1', value: 1, variance: 1, sensitivities: { [T]: -1, [CAR]: -2 } }] })],
    };
    const refs = [AFTER, T, FRESH, CAR, G];
    const want = chainCovariance(input.values, input.levels, refs);
    const draws = drawMany(input, N);
    refs.forEach((a, i) =>
      refs.forEach((b, j) => {
        const scale = Math.sqrt((want[i]?.[i] as number) * (want[j]?.[j] as number));
        near(covariance(of(draws, a), of(draws, b)), want[i]?.[j] as number, scale);
      }),
    );
    near(mean(of(draws, G)), 3, 1);
  });

  it('every draw solves the loop: without own spread a looped value is exactly its reads\' deviations', () => {
    const input = loop();
    const exact: ChainedInput = { ...input, values: input.values.map((v) => (v.ref === T || v.ref === CAR ? { ...v, own: 0 } : v)) };
    const draws = drawMany(exact, 50);
    for (let i = 0; i < 50; i++) {
      const d = (ref: ValueRef, vHat: number): number => (of(draws, ref)[i] as number) - vHat;
      expect(d(T, 90)).toBeCloseTo(0.8 * d(FRESH, 5) - 0.5 * d(CAR, 1) + 0.6 * d(G, 3), 9);
      expect(d(CAR, 1)).toBeCloseTo(0.5 * d(T, 90), 9);
    }
  });

  it('a log-scale value in a loop keeps its mean v̂ and its linear total spread, above 0; a value outside reads its draw − v̂', () => {
    const linear = loop();
    const total = Math.sqrt(chainCovariance(linear.values, [], [T])[0]?.[0] as number);
    const input = loop({ base: { scale: 'log', total } });
    const draws = drawMany({ ...input, values: input.values.map((v) => (v.ref === AFTER ? { ...v, own: 0 } : v)) }, N);
    const t = of(draws, T);
    near(mean(t), 90, total);
    near(sd(t), total, total);
    expect(Math.min(...t)).toBeGreaterThan(0);
    for (let i = 0; i < 50; i++) expect(of(draws, AFTER)[i] as number).toBeCloseTo(0.4 * ((t[i] as number) - 90), 9);
  });
});

describe('drawRace: only σ_own enters layer 1 (math §12)', () => {
  it('only σ_own enters layer 1: a later value\'s spread is not counted twice', () => {
    const X: ValueRef = 'track:3|pit-loss.laneMs.green';
    const Y: ValueRef = 'driver:ai:3|pit-stop.stopMs';
    const draws = drawMany({ values: [value(X, 20_000, 400), value(Y, 2_500, 150, { [X]: 0.25 })], levels: [] }, N);
    // Y's total² = 0.25² · 400² + 150²: its inherited part arrives once, through X's draw
    const total = Math.sqrt(0.25 * 0.25 * 400 * 400 + 150 * 150);
    near(sd(of(draws, Y)), total, total);
    near(covariance(of(draws, X), of(draws, Y)), 0.25 * 400 * 400, 400 * total);
  });
});

describe('drawRace: integrated over layer 1, R35 (math §12; R35, R39)', () => {
  it("integrated over layer 1, a term's session value has R35's start and update (5 %)", () => {
    const X: ValueRef = 'driver:ai:5|driver-pace.offset';
    const x = learned(100, 3, { own: 3 });
    const tau = { tauRound: 5, tauSession: 8, nu: NU_NORMAL };
    const round = [
      { session: 'b1', obs: { kind: 'normal' as const, value: 120, variance: 100, df: 10, sensitivities: {} } },
      { session: 'live', obs: { kind: 'normal' as const, value: 110, variance: 25, df: 10, sensitivities: {} } },
    ];
    const want = sessionValue(x, 9, { ...tau, scale: { unit: 'entry' } }, round, 'live');
    if (!want.value.known) throw new Error('sessionValue gave no value');
    const input: ChainedInput = {
      values: [value(X, 100, 3)],
      levels: [
        level(X, {
          ...tau,
          target: 'live',
          observations: round.map((o) => ({ session: o.session, value: o.obs.value - 100, variance: o.obs.variance, sensitivities: { [X]: -1 } })),
        }),
      ],
    };
    const draws = of(drawMany(input, N), X);
    near(mean(draws), want.value.value, want.total);
    near(sd(draws), want.total, want.total);
  });

  it("a term's drawn value equals R35's draw whatever layer 1 drew (large learned spread, strong data)", () => {
    // the term X + 0.5 · Y (R45): X its kind-1 value, reading G; Y a kind-2 value inside it; learned spread √44 ≫ the τs
    const G: ValueRef = 'track:3|track-evolution.fuelEffect';
    const X: ValueRef = 'driver:ai:5|driver-pace.offset';
    const Y: ValueRef = 'driver:ai:5|driver-pace.difficultySlope';
    const termVar = 0.5 * 0.5 * 4 * 4 + 6 * 6 + 0.5 * 0.5 * 4 * 4;
    const tau = { tauRound: 1, tauSession: 1.5, nu: NU_NORMAL };
    const round = [
      { session: 'b1', obs: { kind: 'normal' as const, value: 112, variance: 1, df: 10, sensitivities: {} } },
      { session: 'live', obs: { kind: 'normal' as const, value: 108, variance: 1, df: 10, sensitivities: {} } },
    ];
    const want = sessionValue(learned(100, Math.sqrt(termVar), { own: 6 }), termVar, { ...tau, scale: { unit: 'entry' } }, round, 'live');
    if (!want.value.known) throw new Error('sessionValue gave no value');
    const input: ChainedInput = {
      values: [value(G, 30, 4), value(X, 100, 6, { [G]: 0.5 }), value(Y, 2, 4)],
      levels: [
        level(X, {
          ...tau,
          target: 'live',
          members: [
            { ref: X, c: 1 },
            { ref: Y, c: 0.5 },
          ],
          observations: round.map((o) => ({ session: o.session, value: o.obs.value - 100, variance: o.obs.variance, sensitivities: { [X]: -1, [Y]: -0.5 } })),
        }),
      ],
    };
    const draws = drawMany(input, N);
    const y = of(draws, Y);
    const g = of(draws, G);
    const term = Float64Array.from(of(draws, X), (x, i) => x + 0.5 * ((y[i] as number) - 2));
    // R35's start and update
    near(mean(term), want.value.value, want.total);
    near(sd(term), want.total, want.total);
    // whatever layer 1 drew: uncorrelated with every layer-1 draw, and the same mean where Y drew high or low
    near(covariance(term, y), 0, want.total * sd(y));
    near(covariance(term, g), 0, want.total * sd(g));
    const high = term.filter((_, i) => (y[i] as number) > 2 + 4);
    const low = term.filter((_, i) => (y[i] as number) < 2 - 4);
    near(mean(high), want.value.value, want.total, 0.1);
    near(mean(low), want.value.value, want.total, 0.1);
  });

  it("a count term's drawn value matches rateSessionValue's start and update (5 %)", () => {
    // a count entry (R43): its level on the log-rate, R35 linearised as rateSessionValue (ruling C): D_log from rateLevel
    // with prior P / v̂² + τ_round², the level D_log − Σ c δ_m / v̂; compared on the log-rate, where rateSessionValue's
    // start and update live (its value exp(logMean), its total logSd · value)
    const G: ValueRef = 'track:3|track-evolution.fuelEffect';
    const X: ValueRef = 'driver:ai:5|incident-rates.bigMistake';
    const rate = 0.02;
    const termVar = 0.0016 * 0.0016 + 0.0001 * 0.0001 * 4 * 4;
    const tau = { tauRound: 0.3, tauSession: 0.4, nu: NU_NORMAL };
    const round = [
      { session: 'b1', obs: { kind: 'counts' as const, events: 60, exposure: 2_000, sensitivities: {} } },
      { session: 'live', obs: { kind: 'counts' as const, events: 40, exposure: 1_600, sensitivities: {} } },
    ];
    const want = rateSessionValue(learned(rate, Math.sqrt(termVar), { own: 0.0016 }), termVar, tau, round, 'live');
    if (!want.value.known) throw new Error('rateSessionValue gave no value');
    const logMean = Math.log(want.value.value);
    const logSd = want.total / want.value.value;
    const countLevel: LevelDraw = {
      ref: X,
      target: 'live',
      ...tau,
      rate: true,
      members: [{ ref: X, c: 1 }],
      observations: round.map((o) => ({
        session: o.session,
        value: Math.log(Math.max(o.obs.events, 0.5) / o.obs.exposure) - Math.log(rate),
        variance: 1 / o.obs.events,
        events: o.obs.events,
        exposure: o.obs.exposure,
        sensitivities: { [X]: -1 },
      })),
    };
    const draws = drawMany({ values: [value(G, 30, 4), value(X, rate, 0.0016, { [G]: 0.0001 })], levels: [countLevel] }, N);
    const logTerm = of(draws, X).map((x) => Math.log(x));
    near(mean(logTerm), logMean, logSd);
    near(sd(logTerm), logSd, logSd);
    // whatever layer 1 drew: uncorrelated with the value it reads
    const g = of(draws, G);
    near(covariance(logTerm, g), 0, logSd * sd(g));
  });
});

describe('drawRace: sensitivities and blocks (math §8.1, §12)', () => {
  const DELTA: ValueRef = 'driver:ai-population|session-levels.difficultySlope';
  const S5: ValueRef = 'driver:ai:5|driver-pace.difficultySlope';
  const S6: ValueRef = 'driver:ai:6|driver-pace.difficultySlope';

  it('a high δ_diff draw moves the values computed from it by s_ij', () => {
    const input: ChainedInput = { values: [value(DELTA, -0.0008, 0.0002), value(S5, -0.0007, 0, { [DELTA]: 1 }), value(S6, -0.0009, 0.0001, { [DELTA]: 0.8 })], levels: [] };
    const draws = drawMany(input, N);
    const d = of(draws, DELTA);
    const s5 = of(draws, S5);
    // own spread 0: exactly s · (δ_diff's draw − its learned value), in every draw
    for (let i = 0; i < N; i++) expect(Math.abs((s5[i] as number) + 0.0007 - ((d[i] as number) + 0.0008))).toBeLessThan(1e-12);
    // own spread > 0: the regression on δ_diff's draw has slope s
    near(covariance(of(draws, S6), d) / covariance(d, d), 0.8, 0.8);
  });

  it('Σ C_c = 0 holds in every draw (1e-9)', () => {
    const sigma = 0.2;
    const cars: ValueRef[] = ['car:1|car-pace.offset', 'car:2|car-pace.offset', 'car:3|car-pace.offset', 'car:4|car-pace.offset'];
    const learnedValues = [0.1, -0.05, -0.02, -0.03];
    const n = cars.length;
    const values: ChainedValue[] = cars.map((ref, i) => ({
      ...value(ref, learnedValues[i] as number, sigma * Math.sqrt(1 - 1 / n)),
      block: { id: 'car-pace', covariance: Object.fromEntries(cars.map((other, j) => [other, sigma * sigma * ((i === j ? 1 : 0) - 1 / n)])) as Record<ValueRef, number> },
    }));
    const input: ChainedInput = { values: [...values, value('driver:ai:1|driver-pace.offset', 0, 0.1, { [cars[0] as ValueRef]: 1 })], levels: [] };
    const draws = drawMany(input, 2_000);
    for (let i = 0; i < 2_000; i++) {
      const sum = cars.reduce((s, c) => s + (of(draws, c)[i] as number), 0);
      expect(Math.abs(sum)).toBeLessThan(1e-9);
    }
    // each car keeps its own variance σ² (1 − 1/n)
    near(sd(of(draws, cars[1] as ValueRef)), sigma * Math.sqrt(1 - 1 / n), sigma * Math.sqrt(1 - 1 / n), 0.1);
  });
});

describe('drawRace: Student-t (math §12)', () => {
  const X: ValueRef = 'driver:ai:5|pit-stop.stopMs';
  /** |draw − v̂|'s 99 % quantile over its median: 5.841 / 0.765 for t with 3 df, 2.576 / 0.674 for the normal. */
  const tailRatio = (df: number): number => {
    const draws = of(drawMany({ values: [value(X, 2_500, 100, {}, df)], levels: [] }, 50_000), X);
    const dev = draws.map((d) => Math.abs(d - 2_500));
    return quantile(dev, 0.99) / quantile(dev, 0.5);
  };

  it('Student-t tails for df 3', () => {
    near(tailRatio(3), 5.841 / 0.7649, 5.841 / 0.7649, 0.1);
  });

  it('df 0 draws the normal', () => {
    near(tailRatio(0), 2.5758 / 0.6745, 2.5758 / 0.6745, 0.05);
  });
});

describe('drawRace: one seeded sub-stream per race index (C2; math §12)', () => {
  const X: ValueRef = 'track:3|session-levels.base';
  const input: ChainedInput = { values: [value(X, 0, 1), value('car:0|car-pace.offset', 0, 1, { [X]: 0.5 })], levels: [level(X, { tauRound: 1, tauSession: 1 })] };

  it('same seed and index: same draws; another index: independent', () => {
    expect(Array.from(drawRace(input, profileRng(5, 3)))).toEqual(Array.from(drawRace(input, profileRng(5, 3))));
    expect(Array.from(drawRace(input, profileRng(5, 3)))).not.toEqual(Array.from(drawRace(input, profileRng(5, 4))));
    expect(Array.from(drawRace(input, profileRng(5, 3)))).not.toEqual(Array.from(drawRace(input, profileRng(6, 3))));
    // neighbouring indices are uncorrelated
    const n = 4_000;
    const a = new Float64Array(n);
    const b = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      a[i] = drawRace(input, profileRng(5, i))[0] as number;
      b[i] = drawRace(input, profileRng(5, i + 1))[0] as number;
    }
    expect(Math.abs(covariance(a, b) / (sd(a) * sd(b)))).toBeLessThan(0.05);
  });

  it('drawRace reads only its generator: the same Rng state gives the same race', () => {
    const r1 = profileRng(9, 0);
    const r2 = profileRng(9, 0);
    expect(r1.next()).toBe(r2.next());
    expect(Array.from(drawRace(input, r1))).toEqual(Array.from(drawRace(input, r2)));
  });
});
