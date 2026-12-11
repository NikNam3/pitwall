// The race model's one builder (simulator switch Task B; math §2.1–§2.8, §12; R82, R83, R87, R90–R93; reviews A8, B7,
// B8, N6; C3, C43, C50, C51, C62c): `raceModelOf` over a source of values and the session's roles gives every car slot
// its model (lap values, start, wear, corner shares, burn, imperfection, racecraft, stops) and the race-level values
// (neutralised lap, pass difficulty, hazard, difficulty, wet values), per car and compound availability; `lapsToLimitFrom`
// is the one owner of the stint limit. A 20-car race on its declared run snapshot, planted values (`support.ts`).
import { entryOf } from '../../../src/shared/entries/index.ts';
import { NOISE_COMPOUNDS, type CarModel, type EntryKey, type ModelContext, type ModelRoles, type PointValues, type ProfileId, type RaceModel } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { lapFormulaMs, type LapState } from '../../../src/shared/lap-formula/index.ts';
import { drawnModelValues, modelValuesOf } from '../../../src/shared/model-values/index.ts';
import { lapsToLimitFrom, raceModelOf } from '../../../src/shared/race-model/index.ts';
import { CARS, compoundOfSlot, contextOf, cornerShares, declaredRace, driverOf, HUMAN_SLOT, known$, plantAll, refOf, tyreCode, valueIn, without } from './support.ts';

const { view, roles: ROLES, points: POINTS } = declaredRace();
const CTX = contextOf(view);

const modelOf = (points: PointValues = POINTS, roles: ModelRoles = ROLES, ctx: ModelContext = CTX): RaceModel => known$(raceModelOf(modelValuesOf(points), roles, ctx), 'race model');

/** Car `slot`'s model (the test fails without one). */
const carOf = (m: RaceModel, slot: number): CarModel => {
  const c = m.cars[slot];
  if (c === null || c === undefined) throw new Error(`no model of car ${slot}`);
  return c;
};

const AI_SLOT = 0;
const AI = driverOf(ROLES, AI_SLOT);
const TRACK = ROLES.track;
const TRACK_POPULATION: ProfileId = 'track:population';
const DEFAULTS: ProfileId = 'driver:defaults';
const MEDIUM = ROLES.tyres.medium as ProfileId;
const INTER = ROLES.tyres.inter as ProfileId;
const CAR_0 = ROLES.cars[AI_SLOT]?.car as ProfileId;

/** Level probabilities from log-odds against level 3: softmax of `[...logOdds, 0]`. */
const softmax = (logOdds: readonly number[]): number[] => {
  const e = [...logOdds, 0].map((x) => Math.exp(x));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};

/** Every key of an object tree (a `Known` holds `known`). */
const keysOf = (x: unknown): string[] => (typeof x !== 'object' || x === null ? [] : Object.entries(x).flatMap(([k, v]) => [k, ...keysOf(v)]));

describe('raceModelOf: one model per car slot, per compound availability (C43; review A8)', () => {
  it('a 20-car field: every slot its model, every compound its lap values and wear; the context carried into it', () => {
    const m = modelOf();
    for (let slot = 0; slot < CARS; slot++) {
      const car = carOf(m, slot);
      expect(car.role, `slot ${slot}`).toBe(ROLES.cars[slot]?.role);
      expect(car.slot, `slot ${slot}`).toBe(CTX.slots[slot]);
      expect(car.cornerShare, `slot ${slot}`).toEqual(CTX.cornerShare[slot]);
      for (const c of NOISE_COMPOUNDS) {
        expect(car.lap[c], `slot ${slot} ${c} lap`).not.toBeNull();
        expect(car.wear[c], `slot ${slot} ${c} wear`).not.toBeNull();
      }
    }
    expect(m.difficulty).toBe(CTX.difficulty);
    expect(m.wet).toEqual(CTX.wet);
  });

  it('a compound without a tyre role: null for it in every car (never offered), every other compound built', () => {
    const roles: ModelRoles = { ...ROLES, tyres: { ...ROLES.tyres, hard: null } };
    const m = modelOf(POINTS, roles);
    for (let slot = 0; slot < CARS; slot++) {
      const car = carOf(m, slot);
      expect(car.lap.hard, `slot ${slot}`).toBeNull();
      expect(car.wear.hard, `slot ${slot}`).toBeNull();
      expect(car.lap.soft, `slot ${slot}`).not.toBeNull();
      expect(car.lap.medium, `slot ${slot}`).not.toBeNull();
    }
  });

  it('a car slot without a running role: null; every other car built', () => {
    const cars = [...ROLES.cars];
    cars[5] = null;
    const m = modelOf(POINTS, { ...ROLES, cars });
    expect(m.cars[5]).toBeNull();
    for (const slot of [4, 6, HUMAN_SLOT]) expect(m.cars[slot], `slot ${slot}`).not.toBeNull();
  });

  it('a race-level value unknown: the model unknown, never a stand-in (C3)', () => {
    expect(raceModelOf(modelValuesOf(without(POINTS, TRACK, 'race-hazard.scPaceFactor')), ROLES, CTX).known).toBe(false);
    expect(raceModelOf(modelValuesOf(without(POINTS, TRACK, 'race-interaction.passDifficulty')), ROLES, CTX).known).toBe(false);
  });

  it('plain: a structured clone equals it, no Known inside (C50, C51)', () => {
    const m = modelOf();
    expect(structuredClone(m)).toEqual(m);
    expect(keysOf(m)).not.toContain('known');
  });
});

describe('Review focus 1: a role naming a never-learned profile is simulated with its own values', () => {
  it('a person never associated reads driver defaults: its pace, imperfection, burn, start and stop', () => {
    expect(ROLES.cars[HUMAN_SLOT]).toMatchObject({ role: 'human', human: DEFAULTS });
    const points = plantAll(POINTS, [
      [DEFAULTS, 'driver-pace.offset', 0.0123],
      [DEFAULTS, 'imperfection.scale', 640],
      [DEFAULTS, 'fuel.burnFactor', 1.07],
      [DEFAULTS, 'race-start.driverMs', 310],
      [DEFAULTS, 'pit-stop.releaseGapMs', 1700],
    ]);
    const m = modelOf(points);
    const human = carOf(m, HUMAN_SLOT);
    expect(human.role).toBe('human');
    expect(human.lap.medium?.driver).toBe(0.0123);
    expect(human.imperfection.scale).toBe(640);
    expect(human.burn.kgPerLap).toBeCloseTo(valueIn(modelValuesOf(points), TRACK, 'fuel.base') * 1.07, 9);
    expect(human.start.driverMs).toBe(310);
    expect(human.stop.green.releaseGapMs).toBe(1700);
  });

  it('a new AI driver reads its own never-learned profile (valued through its parent), never the population or another driver', () => {
    const slot = 3;
    const before = driverOf(ROLES, slot);
    const NEW: ProfileId = 'driver:ai:77';
    // its refined values: a never-learned profile's (each its parent's value), as another driver's declared ones
    const copied: PointValues = { ...POINTS };
    for (const [ref, v] of Object.entries(POINTS)) if (ref.startsWith(`${before}|`)) copied[`${NEW}|${ref.slice(before.length + 1)}`] = v;
    const points = plantAll(copied, [
      [NEW, 'driver-pace.offset', 0.0077],
      [NEW, 'imperfection.scale', 410],
      [before, 'driver-pace.offset', -0.004],
      ['driver:ai-population', 'driver-pace.offset', 0.009],
    ]);
    const cars = [...ROLES.cars];
    cars[slot] = { ...(cars[slot] as NonNullable<ModelRoles['cars'][number]>), ai: NEW };
    const m = modelOf(points, { ...ROLES, cars });
    const car = carOf(m, slot);
    expect(car.role).toBe('ai');
    for (const c of NOISE_COMPOUNDS) if (c !== 'hard' || ROLES.tyres.hard !== null) expect(car.lap[c], c).not.toBeNull();
    expect(car.lap[compoundOfSlot(slot)]?.driver).toBe(0.0077);
    expect(car.imperfection.scale).toBe(410);
    expect(Number.isFinite(car.burn.kgPerLap) && Number.isFinite(car.stop.green.laneMs)).toBe(true);
  });
});

describe('one race\'s draw moves the model through the same builders (math §12)', () => {
  it('a drawn T moves every car\'s baseMs and the neutralised baseMs alike', () => {
    const ref = refOf(POINTS, TRACK, 'session-levels.base');
    const t = POINTS[ref] as number;
    const point = modelOf();
    expect(point.neutralised.baseMs).toBe(t);
    const drawn = known$(raceModelOf(drawnModelValues(POINTS, [ref], Float64Array.of(t + 700)), ROLES, CTX), 'drawn model');
    expect(drawn.neutralised.baseMs).toBe(t + 700);
    for (let slot = 0; slot < CARS; slot++)
      for (const c of NOISE_COMPOUNDS) {
        expect(carOf(point, slot).lap[c]?.baseMs, `slot ${slot} ${c}`).toBe(t);
        expect(carOf(drawn, slot).lap[c]?.baseMs, `slot ${slot} ${c}`).toBe(t + 700);
      }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The imperfection (math §2.7; R91): E[ε] of the gamma at the role's scale and shape, by a numeric integral

/** ln Γ(x), x > 0 (Lanczos, g = 7). */
const lnGamma = (x: number): number => {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  const y = x - 1;
  let a = c[0] as number;
  const t = y + 7.5;
  for (let i = 1; i < 9; i++) a += (c[i] as number) / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
};

/** ∫ x · gammaPdf(x; shape, scale) dx over [0, scale · (shape + 80)] (Simpson, 400 000 intervals). */
const gammaMeanByIntegral = (scale: number, shape: number): number => {
  const pdf = (x: number): number => (x <= 0 ? 0 : Math.exp((shape - 1) * Math.log(x) - x / scale - shape * Math.log(scale) - lnGamma(shape)));
  const n = 400_000;
  const top = scale * (shape + 80);
  const h = top / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const x = i * h;
    s += (i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2) * x * pdf(x);
  }
  return (s * h) / 3;
};

describe('imperfection: the role\'s gamma and its mean, the big events, retirement (math §2.7; R91)', () => {
  it('meanMs = the family\'s mean E[ε] at the role\'s scale and shape (numeric integral, 1e-6)', () => {
    for (const [scale, shape] of [
      [380, 1.6],
      [250, 1],
      [900, 3.2],
    ] as const) {
      const imp = carOf(modelOf(plantAll(POINTS, [
        [AI, 'imperfection.scale', scale],
        [AI, 'imperfection.shape', shape],
      ])), AI_SLOT).imperfection;
      expect(imp.scale).toBe(scale);
      expect(imp.shape).toBe(shape);
      const mean = gammaMeanByIntegral(scale, shape);
      expect(Math.abs(imp.meanMs - mean), `scale ${scale} shape ${shape}`).toBeLessThanOrEqual(1e-6 * mean);
    }
  });

  it('the big-mistake rate and size and the retirement rate are the role\'s, at the race\'s setting', () => {
    const points = plantAll(POINTS, [
      [AI, 'incident-rates.bigMistake', 0.0042],
      [AI, 'incident-rates.bigMistakeSize', 9300],
      [AI, 'incident-rates.retirement', 0.0017],
    ]);
    expect(carOf(modelOf(points), AI_SLOT).imperfection).toMatchObject({ bigRatePerLap: 0.0042, bigSizeMs: 9300, retireRatePerLap: 0.0017 });
  });
});

describe('stops: per condition the track\'s lane loss, the role\'s own level probabilities (R87)', () => {
  const LEVELS = [2400, 2900, 3400] as const;
  const TRACK_ODDS = [-1, -0.5] as const;
  const AI_ODDS = [0.3, -0.2] as const;
  const DEFAULT_ODDS = [3, 1] as const;
  const points = plantAll(POINTS, [
    [TRACK, 'pit-stop.levelMs.1', LEVELS[0]],
    [TRACK, 'pit-stop.levelMs.2', LEVELS[1]],
    [TRACK, 'pit-stop.levelMs.3', LEVELS[2]],
    [TRACK, 'pit-stop.levelJitterMs', 30],
    [TRACK, 'pit-stop.levelOdds.1', TRACK_ODDS[0]],
    [TRACK, 'pit-stop.levelOdds.2', TRACK_ODDS[1]],
    [TRACK, 'pit-loss.laneMs.green', 15_000],
    [TRACK, 'pit-loss.laneMs.vsc', 11_000],
    [TRACK, 'pit-loss.laneMs.sc', 9_000],
    [TRACK, 'pit-loss.inLapShare', 0.35],
    [AI, 'pit-stop.driverLevelOdds.1', AI_ODDS[0]],
    [AI, 'pit-stop.driverLevelOdds.2', AI_ODDS[1]],
    [AI, 'pit-stop.releaseGapMs', 2100],
    [DEFAULTS, 'pit-stop.driverLevelOdds.1', DEFAULT_ODDS[0]],
    [DEFAULTS, 'pit-stop.driverLevelOdds.2', DEFAULT_ODDS[1]],
    [DEFAULTS, 'pit-stop.releaseGapMs', 1500],
  ]);
  const probabilitiesOf = (odds: readonly [number, number]): number[] => softmax(TRACK_ODDS.map((t, i) => t + (odds[i] as number)));
  const expectClose = (actual: readonly number[], expected: readonly number[]): void => actual.forEach((a, i) => expect(a, `[${i}]`).toBeCloseTo(expected[i] as number, 12));

  it('each condition its lane loss, the track\'s in-lap share, the track\'s levels and jitter', () => {
    const stop = carOf(modelOf(points), AI_SLOT).stop;
    expect([stop.green.laneMs, stop.vsc.laneMs, stop.sc.laneMs]).toEqual([15_000, 11_000, 9_000]);
    for (const c of ['green', 'vsc', 'sc'] as const) {
      expect(stop[c].inLapShare, c).toBeCloseTo(0.35, 12);
      expect([...stop[c].stationary.levelMs], c).toEqual([...LEVELS]);
      expect(stop[c].stationary.jitterMs, c).toBe(30);
    }
  });

  it('a human and an AI role get their own level probabilities and release gap', () => {
    const m = modelOf(points);
    const ai = carOf(m, AI_SLOT).stop.green;
    const human = carOf(m, HUMAN_SLOT).stop.green;
    expectClose(ai.stationary.probabilities, probabilitiesOf(AI_ODDS));
    expectClose(human.stationary.probabilities, probabilitiesOf(DEFAULT_ODDS));
    expect(ai.releaseGapMs).toBe(2100);
    expect(human.releaseGapMs).toBe(1500);
  });

  it('the same car on its other role reads that role\'s profile (its human role: driver defaults)', () => {
    const cars = [...ROLES.cars];
    cars[AI_SLOT] = { ...(cars[AI_SLOT] as NonNullable<ModelRoles['cars'][number]>), role: 'human' };
    const car = carOf(modelOf(points, { ...ROLES, cars }), AI_SLOT);
    expect(car.role).toBe('human');
    expectClose(car.stop.green.stationary.probabilities, probabilitiesOf(DEFAULT_ODDS));
    expect(car.stop.green.releaseGapMs).toBe(1500);
  });
});

describe('every per-car and race-level value from its builder over the source (C43)', () => {
  const T = 91_000;
  const points = plantAll(POINTS, [
    [TRACK, 'session-levels.base', T],
    [CAR_0, 'car-pace.offset', 0.004],
    [AI, 'driver-pace.offset', 0.003],
    [AI, 'driver-pace.difficultySlope', -0.0008],
    [AI, 'driver-pace.raceMode', 0.02],
    [MEDIUM, 'tyre-pace.freshOffset', 0.002],
    [MEDIUM, 'tyre-pace.lossScale', 1.2],
    [MEDIUM, 'tyre-warmup.lap1', 700],
    [MEDIUM, 'tyre-warmup.lap2', 120],
    [TRACK, 'track-evolution.evolution', -0.00004],
    [TRACK, 'track-evolution.fuelEffect', 30],
    [MEDIUM, 'wear-factors.tyre', 0.6],
    [TRACK, `wear-factors.trackCorrection.${tyreCode(ROLES, 'medium')}`, 1.1],
    [AI, 'wear-factors.driver', 0.95],
    [MEDIUM, 'wear-terms.neutralised.sc', 0.4],
    [MEDIUM, 'wear-terms.neutralised.vsc', 0.3],
    [TRACK, 'fuel.base', 1.7],
    [AI, 'fuel.burnFactor', 1.05],
    [TRACK, 'fuel.sc', 0.45],
    [TRACK, 'fuel.vsc', 0.6],
    [TRACK, 'race-start.lap1Ms', 1600],
    [TRACK, 'race-start.lap2Ms', 300],
    [TRACK_POPULATION, 'race-start.gridSlopeMs', 350],
    [AI, 'race-start.driverMs', -120],
    [AI, 'race-interaction.racecraft', 0.4],
    [TRACK, 'race-interaction.passDifficulty', 2.2],
    [TRACK, 'race-hazard.scPaceFactor', 1.3],
    [TRACK, 'race-hazard.scDeltaFactor', 1.1],
    [TRACK, 'race-hazard.scQueueGapMs', 900],
    [TRACK, 'race-hazard.vscPaceFactor', 1.25],
    [TRACK, 'race-hazard.sc', 0.012],
    [TRACK, 'race-hazard.vsc', 0.008],
    [TRACK, 'race-hazard.scLaps', 4.2],
    [TRACK, 'race-hazard.vscLaps', 2.3],
  ]);
  /** The model and the AI car's, built once on first use (each test fails on its own while the builder is missing). */
  let cache: { m: RaceModel; car: CarModel } | undefined;
  const built = (): { m: RaceModel; car: CarModel } => {
    if (cache === undefined) {
      const m = modelOf(points);
      cache = { m, car: carOf(m, AI_SLOT) };
    }
    return cache;
  };
  const read = (profile: ProfileId, key: EntryKey): number => valueIn(modelValuesOf(points), profile, key);

  it('the lap values: T, the car\'s, the role\'s and the compound\'s terms; no level term (fieldLevel 0)', () => {
    const { car } = built();
    expect(car.lap.medium).toEqual({
      baseMs: T,
      fieldLevel: 0,
      evolution: -0.00004,
      car: 0.004,
      driver: 0.003,
      difficulty: -0.0008,
      raceMode: 0.02,
      freshOffset: 0.002,
      lossCurveMs: [3, 6, 9, 12, 15, 20, 30].map((k) => read(MEDIUM, `tyre-pace.lossCurve.${k}`)),
      lossScale: 1.2,
      warmupMs: [700, 120],
      fuelEffectMsPerKg: 30,
    });
  });

  it('the wear: 70 / usable life × the tyre\'s factor × the track\'s correction × the role\'s factor; the tyre\'s neutralised factors', () => {
    const w = built().car.wear.medium;
    expect(w?.ratePct).toBeCloseTo((70 / (CTX.usableLifeLaps.medium as number)) * 0.6 * 1.1 * 0.95, 12);
    expect(w?.scFactor).toBe(0.4);
    expect(w?.vscFactor).toBe(0.3);
  });

  it('the burn: the track\'s base × the role\'s factor; the track\'s SC and VSC factors (A12 a)', () => {
    const { car } = built();
    expect(car.burn.kgPerLap).toBeCloseTo(1.7 * 1.05, 12);
    expect(car.burn.scFactor).toBe(0.45);
    expect(car.burn.vscFactor).toBe(0.6);
  });

  it('the start: the track\'s laps 1 and 2, the population\'s grid slope, the role\'s own start (R82)', () => {
    expect(built().car.start).toEqual({ lap1Ms: 1600, gridSlopeMs: 350, lap2Ms: 300, driverMs: -120 });
  });

  it('the role\'s racecraft; the track\'s pass difficulty', () => {
    const { m, car } = built();
    expect(car.racecraft).toBe(0.4);
    expect(m.passDifficulty).toBe(2.2);
  });

  it('the neutralised lap: T at the race\'s session value and R83\'s four (R88)', () => {
    expect(built().m.neutralised).toEqual({ baseMs: T, scPaceFactor: 1.3, scDeltaFactor: 1.1, scQueueGapMs: 900, vscPaceFactor: 1.25 });
  });

  it('the hazard: laps 1 to the race\'s last, the file\'s shape at the refined rates, the durations\' means the refined ones', () => {
    const { m } = built();
    const laps = m.hazard.byLap.map((b) => b.lap);
    expect(laps).toEqual(Array.from({ length: CTX.lapsTotal }, (_, i) => i + 1));
    const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
    // the file's shape scaled to the refined rates: the SC and VSC chances' means stand as the rates do (the lobby factor alike on both)
    expect(mean(m.hazard.byLap.map((b) => b.sc)) / mean(m.hazard.byLap.map((b) => b.vsc))).toBeCloseTo(0.012 / 0.008, 9);
    const meanLaps = (pmf: readonly number[]): number => pmf.reduce((s, p, i) => s + p * (i + 1), 0) / pmf.reduce((s, p) => s + p, 0);
    expect(meanLaps(m.hazard.durationLaps.sc)).toBeCloseTo(4.2, 9);
    expect(meanLaps(m.hazard.durationLaps.vsc)).toBeCloseTo(2.3, 9);
  });
});

describe('an inter or wet lap: the medium\'s slick values + the wet term (R92; reviews B7, N6)', () => {
  // the medium's and the inter's own values differ, so a lap reading the inter's shows
  const points = plantAll(POINTS, [
    [MEDIUM, 'tyre-pace.freshOffset', 0.002],
    [MEDIUM, 'tyre-pace.lossScale', 1.3],
    [INTER, 'tyre-pace.freshOffset', -0.01],
    [INTER, 'tyre-pace.lossScale', 0.7],
  ]);
  const s: LapState = { progressLaps: 10, fuelKg: 40, setAgeLaps: 5, wearPct: 12, difficulty: 95, race: true };
  const W = 2000;

  it('an inter or wet lap at wetness w = the medium\'s dry lap + offset + slope · w', () => {
    const m = modelOf(points);
    for (let slot = 0; slot < CARS; slot++) {
      const car = carOf(m, slot);
      const dry = lapFormulaMs(car.lap.medium as NonNullable<CarModel['lap']['medium']>, { ...s, difficulty: car.role === 'ai' ? 95 : null });
      for (const type of ['inter', 'wet'] as const) {
        const lap = car.lap[type];
        expect(lap, `slot ${slot} ${type}`).not.toBeNull();
        const wetLap = lapFormulaMs(lap as NonNullable<typeof lap>, { ...s, difficulty: car.role === 'ai' ? 95 : null, wetnessMs: W, tyreType: type }, undefined, m.wet);
        expect(wetLap - dry, `slot ${slot} ${type}`).toBeCloseTo(m.wet.offsetMs[type] + m.wet.slopePerMs[type] * W, 6);
      }
    }
  });

  it('in a draw it varies with the medium\'s values only: a drawn inter value moves no inter lap', () => {
    const point = carOf(modelOf(points), AI_SLOT);
    const mediumRef = refOf(points, MEDIUM, 'tyre-pace.freshOffset');
    const interRef = refOf(points, INTER, 'tyre-pace.freshOffset');
    const byMedium = carOf(known$(raceModelOf(drawnModelValues(points, [mediumRef], Float64Array.of(0.005)), ROLES, CTX)), AI_SLOT);
    expect(byMedium.lap.inter?.freshOffset).toBe(0.005);
    expect(byMedium.lap.wet?.freshOffset).toBe(0.005);
    const byInter = carOf(known$(raceModelOf(drawnModelValues(points, [interRef], Float64Array.of(-0.03)), ROLES, CTX)), AI_SLOT);
    expect(byInter.lap.inter).toEqual(point.lap.inter);
  });

  it('an inter\'s wear reads its deferred factors as points at their declared defaults; the model is known with a car on inters', () => {
    const slot = 3;
    expect(compoundOfSlot(slot)).toBe('inter');
    const m = modelOf();
    const car = carOf(m, slot);
    const declared = (key: EntryKey): number => {
      const d = entryOf(key)?.declared;
      if (d === undefined || !('value' in d)) throw new Error(`${key}: no stated declared default`);
      return known$(d.value, key);
    };
    const tyreFactor = valueIn(modelValuesOf(POINTS), INTER, 'wear-factors.tyre');
    expect(tyreFactor).toBe(declared('wear-factors.tyre'));
    const driverFactor = valueIn(modelValuesOf(POINTS), driverOf(ROLES, slot), 'wear-factors.driver');
    const expected = (70 / (CTX.usableLifeLaps.inter as number)) * tyreFactor * declared(`wear-factors.trackCorrection.${tyreCode(ROLES, 'inter')}`) * driverFactor;
    expect(car.wear.inter?.ratePct).toBeCloseTo(expected, 12);
    expect(car.wear.inter?.scFactor).toBe(valueIn(modelValuesOf(POINTS), INTER, 'wear-terms.neutralised.sc'));
  });
});

describe('lapsToLimitFrom: the stint limit on the worst corner (R90; review B8)', () => {
  const SHARES = { fl: 1.25, fr: 1.05, rl: 0.85, rr: 0.85 } as const;
  const ctxWith = (over: Partial<ModelContext>): ModelContext => ({ ...CTX, ...over });

  it('a fresh set: laps until the worst corner (mean rate × its share) reaches the limit, sooner than the mean', () => {
    const ctx = ctxWith({ cornerShare: cornerShares({ [AI_SLOT]: { medium: SHARES } }) });
    const m = modelOf(POINTS, ROLES, ctx);
    const rate = carOf(m, AI_SLOT).wear.medium?.ratePct as number;
    expect(rate).toBeGreaterThan(0);
    const laps = lapsToLimitFrom(m, ctx, AI_SLOT, 'medium', 0);
    expect(laps).toBeCloseTo(70 / (rate * 1.25), 9);
    expect(laps).toBeLessThan(70 / rate);
    // a later set of the fitted compound wears with the same shares (R90): the same limit
    expect(lapsToLimitFrom(m, ctx, AI_SLOT, 'medium', 0)).toBe(laps);
  });

  it('only the worst corner matters: another corner\'s share moves nothing', () => {
    const a = ctxWith({ cornerShare: cornerShares({ [AI_SLOT]: { medium: SHARES } }) });
    const b = ctxWith({ cornerShare: cornerShares({ [AI_SLOT]: { medium: { ...SHARES, fr: 1.2, rr: 0.7 } } }) });
    expect(lapsToLimitFrom(modelOf(POINTS, ROLES, b), b, AI_SLOT, 'medium', 0)).toBeCloseTo(lapsToLimitFrom(modelOf(POINTS, ROLES, a), a, AI_SLOT, 'medium', 0), 9);
  });

  it('shares 1 (a set before it has worn): the mean rate\'s laps; the limit is the context\'s', () => {
    const m = modelOf();
    const rate = carOf(m, AI_SLOT).wear.medium?.ratePct as number;
    expect(lapsToLimitFrom(m, CTX, AI_SLOT, 'medium', 0)).toBeCloseTo(70 / rate, 9);
    const at60 = ctxWith({ limitPct: 60 });
    expect(lapsToLimitFrom(modelOf(POINTS, ROLES, at60), at60, AI_SLOT, 'medium', 0)).toBeCloseTo(60 / rate, 9);
  });

  it('per car: each car\'s own shares', () => {
    const ctx = ctxWith({ cornerShare: cornerShares({ [AI_SLOT]: { medium: SHARES } }) });
    const m = modelOf(POINTS, ROLES, ctx);
    const other = 2;
    const rate = carOf(m, other).wear.medium?.ratePct as number;
    expect(lapsToLimitFrom(m, ctx, other, 'medium', 0)).toBeCloseTo(70 / rate, 9);
  });
});
