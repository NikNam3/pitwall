// `track-wetness`'s slick scale on the race model (simulator switch Task W; R92; reviews A4, B3; contract C3, C39, C41,
// C43): a lap is put on the slick scale (the medium's, `dry-reference.ts`) with the simulator's own values. The slick
// compounds' dry offsets against medium are the race model's (`slickOffsetsFrom`: `baseMs · (freshOffset_k −
// freshOffset_medium)` through `lapValuesFrom`, the point values of the refined outputs the calculator declares); the
// inter's and the wet's offset and every slope are `wetParamsOf`'s (forecast-field's kept config values; the slick's
// slope 1). Nothing else gives an offset: not the track file, not forecast-field's dry offsets.
//
// Rows (plan Task W):
//  - "a soft lap's offset is the model's soft − medium": exactly on planted point values, and through the calculator
//    (a field on softs: a planted fresh offset moves the dry reference by baseMs · Δ);
//  - "an inter lap at a planted w reads w" (A4): an inter or wet field in rain of slope · w on planted offsets and
//    slopes reads w;
//  - the calibration path (`sourceReference`, review B12; calibration itself is Plan 3b): its own scale from
//    `wetParamsOf` and `priorOffsets` (moved here from `lap-model-params.ts`: the track file's offsets against its
//    medium, else forecast-field's config defaults).
import { carId, known, unknown, type Known, type NoiseCompound } from '@pitwall/domain';
import type { EngineView, PriorsDecl, StoredSource } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { generateRace, GENERATOR_DEFAULTS, type GeneratorCar, type GeneratorParams } from '../../../../test-support/race-generator/index.ts';
import type { BuilderRace } from '../../../../test-support/builders/long-race.ts';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { zandvoortTrack } from '../../../../test-support/track.ts';
import { degradationCalculator } from '../../src/degradation/calculator.ts';
import { DEGRADATION } from '../../src/degradation/index.ts';
import { lapValuesFrom } from '../../src/lap-model/from-profiles.ts';
import { FORECAST_FIELD_CONFIG } from '../../src/shared/forecast-field/config.ts';
import { TRACK_WETNESS_CONFIG } from '../../src/track-wetness/config.ts';
import { modelValuesOf } from '../../src/shared/model-values/index.ts';
import { trackWetnessCalculator } from '../../src/track-wetness/calculator.ts';
import { DRY_REF_KEY, priorOffsets, slickOffsetsFrom } from '../../src/track-wetness/dry-reference.ts';
import { TRACK_WETNESS_PRIORS } from '../../src/track-wetness/index.ts';
import { guardedQuick } from '../situated.ts';
import { declaredRace, plantAll, without } from '../shared/race-model/support.ts';
import { modelOf, onModel, plantedBy, type Plant } from './support.ts';

const calc = guardedQuick(trackWetnessCalculator);

const valueOf = <T>(k: Known<T>): T => {
  if (!k.known) throw new Error(`unknown: ${k.reason}`);
  return k.value;
};

describe("slickOffsetsFrom: the slick compounds' dry offsets against medium are the race model's (C43)", () => {
  const { roles, points } = declaredRace();
  const soft = roles.tyres.soft!;
  const medium = roles.tyres.medium!;
  const hard = roles.tyres.hard!;

  it("a soft lap's offset is the model's soft − medium: baseMs · (freshOffset_soft − freshOffset_medium); the hard's likewise; the medium's 0", () => {
    const planted = plantAll(points, [
      [roles.track, 'session-levels.base', 88_000],
      [soft, 'tyre-pace.freshOffset', -0.012],
      [medium, 'tyre-pace.freshOffset', 0.003],
      [hard, 'tyre-pace.freshOffset', 0.009],
    ]);
    const o = slickOffsetsFrom(modelValuesOf(planted), roles);
    expect(o.soft).toBeCloseTo(88_000 * (-0.012 - 0.003), 6);
    expect(o.hard).toBeCloseTo(88_000 * (0.009 - 0.003), 6);
    expect(o.medium).toBe(0);
  });

  it("the offsets are the lap model's: lapValuesFrom's baseMs · freshOffset of the compound less the medium's", () => {
    const m = modelValuesOf(points);
    const car = carId(0);
    const role = roles.cars[0]!.role;
    const offsetOf = (c: NoiseCompound): number => {
      const v = valueOf(lapValuesFrom(m, roles, car, role, c));
      return v.baseMs * v.freshOffset;
    };
    const o = slickOffsetsFrom(m, roles);
    expect(o.soft).toBeCloseTo(offsetOf('soft') - offsetOf('medium'), 6);
    expect(o.hard).toBeCloseTo(offsetOf('hard') - offsetOf('medium'), 6);
  });

  it('a compound without its values reads no offset, never a prior or 0 (C3)', () => {
    const noSoft = slickOffsetsFrom(modelValuesOf(without(points, soft, 'tyre-pace.freshOffset')), roles);
    expect(noSoft.soft).toBeUndefined();
    expect(noSoft.hard).toBeDefined();
    // the medium is every offset's zero point: without its values neither slick has one
    const noMedium = slickOffsetsFrom(modelValuesOf(without(points, medium, 'tyre-pace.freshOffset')), roles);
    expect(noMedium.soft).toBeUndefined();
    expect(noMedium.hard).toBeUndefined();
    // and without the track's T
    const noT = slickOffsetsFrom(modelValuesOf(without(points, roles.track, 'session-levels.base')), roles);
    expect(noT.soft).toBeUndefined();
    expect(noT.hard).toBeUndefined();
  });
});

/** An AI car of the probe field: σ 200 ms, ρ 0.3, 2 % mistakes, on mediums, no stop. */
const aiCar = (paceMs: number, over: Partial<GeneratorCar> = {}): GeneratorCar => ({
  paceMs,
  human: false,
  sigmaMs: 200,
  rho: 0.3,
  mistakeRate: 0.02,
  mistakeMedianMs: 1_500,
  mistakeSigmaLog: 0.6,
  wearFactor: 1,
  stops: [],
  startCompound: 'medium',
  ...over,
});

/** 8 AI cars 150 ms a lap apart, fastest on pole: the field spreads into free air and nobody is lapped. */
const field = (over: Partial<GeneratorCar> = {}): GeneratorCar[] => Array.from({ length: 8 }, (_, i) => aiCar(90_000 + 150 * i, over));

const params = (cars: GeneratorCar[], over: Partial<GeneratorParams>): GeneratorParams => ({ ...GENERATOR_DEFAULTS, cars: cars.length, field: cars, ...over });

/** The view after `frame` on the race model (`onModel`, `plant` moving its refined values), `degradation`'s output on it, `config` on top. */
function viewOf(race: BuilderRace, frame: number, o: { plant?: Plant; config?: EngineView['config'] } = {}): EngineView {
  const outputs = new Map([[DEGRADATION, degradationCalculator.compute(race.viewAt(frame))]]);
  const view = onModel(race.viewAt(frame, { outputs }), o.plant);
  return o.config === undefined ? view : { ...view, config: { ...view.config, ...o.config } };
}

const startOf = (race: BuilderRace, n: number): number => race.framesOfLap(n)[0]!;

/** The field on softs throughout, dry: every car's own dry reference is on the soft. */
let onSofts: BuilderRace;

beforeAll(() => {
  onSofts = generateRace(params(field({ startCompound: 'soft' }), { laps: 12 }), 9).race;
});

describe("the calculator's slick scale reads the race model's offsets (asof's live path; review B3)", () => {
  const DELTA = 0.01;

  it("a soft lap's offset is the model's soft − medium: a planted soft fresh offset moves the dry reference by −baseMs · Δ, a planted medium one by +baseMs · Δ", () => {
    const frame = startOf(onSofts, 10);
    const base = viewOf(onSofts, frame);
    const out = calc.compute(base);
    expect(out.dryRefSource.kind, "the field's own soft laps").toBe('session');
    const ref = valueOf(out.dryRefMs);
    const { roles, read } = modelOf(base);
    const t = read(roles.track, 'session-levels.base');
    const softer = valueOf(calc.compute(viewOf(onSofts, frame, { plant: plantedBy((r) => r.tyres.soft, 'tyre-pace.freshOffset', DELTA) })).dryRefMs);
    expect(Math.abs(softer - ref - -t * DELTA), `soft +${DELTA}: ${softer - ref} against ${-t * DELTA}`).toBeLessThanOrEqual(1);
    const mediumer = valueOf(calc.compute(viewOf(onSofts, frame, { plant: plantedBy((r) => r.tyres.medium, 'tyre-pace.freshOffset', DELTA) })).dryRefMs);
    expect(Math.abs(mediumer - ref - t * DELTA), `medium +${DELTA}: ${mediumer - ref} against ${t * DELTA}`).toBeLessThanOrEqual(1);
  });

  it("no other offset acts: the track file's compound offsets and forecast-field's dry offsets move nothing (C43)", () => {
    const frame = startOf(onSofts, 10);
    const base = viewOf(onSofts, frame);
    const ref = calc.compute(base).dryRefMs;
    const track = valueOf(base.track);
    const offsets = valueOf(track.defaults.compoundOffsetsMs);
    const moved: EngineView = {
      ...base,
      track: known({ ...track, defaults: { ...track.defaults, compoundOffsetsMs: known({ ...offsets, value: { ...offsets.value, soft: offsets.value.soft - 2_000, hard: offsets.value.hard + 2_000 } }, 0) } }, 0),
      config: { ...base.config, [TRACK_WETNESS_CONFIG.key]: { defaultSoftOffsetMs: -9_999, defaultHardOffsetMs: 9_999 } },
    };
    expect(calc.compute(moved).dryRefMs).toEqual(ref);
  });
});

describe("the calibration path's own scale (review B12; Plan 3b): priorOffsets, moved here from lap-model-params", () => {
  /** The committed track with its compound offsets planted (`soft`, `medium`, `hard` in ms, absolute). */
  const trackWith = (offsets: { soft: number; medium: number; hard: number }): EngineView['track'] => {
    const t = zandvoortTrack();
    return known({ ...t, defaults: { ...t.defaults, compoundOffsetsMs: known({ value: offsets, source: 'test' }, 0) } }, 0);
  };

  it("priorOffsets: the track file's soft and hard offsets against its medium", () => {
    expect(priorOffsets({ track: trackWith({ soft: -400, medium: 300, hard: 750 }), config: {} })).toEqual({ soft: -700, hard: 450 });
  });

  it("priorOffsets without a track file: track-wetness's config defaults (C47)", () => {
    const config = { [TRACK_WETNESS_CONFIG.key]: { defaultSoftOffsetMs: -654, defaultHardOffsetMs: 321 } };
    expect(priorOffsets({ track: unknown('notApplicable'), config })).toEqual({ soft: -654, hard: 321 });
  });

  /** A stored source: car 1's stint of 12 laps on `visual` from lap 2, each lap `ms(i)`, on `track`. */
  const source = (visual: 'soft' | 'medium', ms: (i: number) => number, track: EngineView['track']): StoredSource => {
    const actual = visual === 'soft' ? 'C4' : 'C3';
    const laps = Array.from({ length: 12 }, (_, i) =>
      lap({ carId: carId(1), lapNumber: i + 2, lapTimeMs: ms(i), actualCompound: actual, visualCompound: visual, tyreAgeAtStart: i, completedAt: (i + 2) * 95_000, fuelAtStartKg: known(100 - 1.6 * i, 0), fuelAtEndKg: known(98.4 - 1.6 * i, 0) }),
    );
    return {
      source: { sessionUid: '1', weekendId: 'w1', feedCar: carId(0), car: carId(1), firstLap: 2, excludedLaps: [] },
      phase: { kind: 'race', format: 'grandPrix' },
      aiDifficulty: unknown('notReceived'),
      projection: history({ laps }),
      stint: { carId: carId(1), firstLap: 2, lastLap: 13, actualCompound: actual, visualCompound: visual, tyreAgeAtFitting: 0, frame: 200 },
      laps,
      pitStops: [],
      sessionLaps: laps,
      track,
    };
  };

  it("a soft source's dry reference is moved to medium by priorOffsets: the same laps on softs read the prior's soft offset slower", () => {
    const decl = (TRACK_WETNESS_PRIORS as PriorsDecl).entries[DRY_REF_KEY];
    const aggregate = decl?.aggregate;
    if (aggregate === undefined) throw new Error(`${DRY_REF_KEY} declares an aggregate`);
    const ctx = { config: {}, overrides: {} };
    const track = trackWith({ soft: -400, medium: 300, hard: 750 });
    const ms = (i: number): number => 90_000 + 40 * i + (i % 3) * 30;
    const onMedium = valueOf(aggregate([source('medium', ms, track)], ctx));
    const onSoft = valueOf(aggregate([source('soft', ms, track)], ctx));
    expect(onSoft - onMedium).toBeCloseTo(700, -1);
  });
});

describe('an inter or wet lap at a planted w reads w (review A4; R92: the offsets and slopes are wetParamsOf\'s)', () => {
  /** The planted wetness on the slick scale, and per wet type the planted offset against medium and slope. */
  const W = 10_000;
  const PLANTED = {
    inter: { offsetMs: 4_200, slope: 0.4, config: (o: number, s: number) => ({ interOffsetMs: o, interMsPerWetnessMs: s }) },
    wet: { offsetMs: 7_000, slope: 0.3, config: (o: number, s: number) => ({ wetOffsetMs: o, wetMsPerWetnessMs: s }) },
  } as const;

  /** Per wet type: dry on mediums to lap 16, every car in on lap 16 for it, rain of slope · W on every compound from lap 17. */
  const races: Partial<Record<'inter' | 'wet', BuilderRace>> = {};
  beforeAll(() => {
    for (const type of ['inter', 'wet'] as const) {
      const p = PLANTED[type];
      // the generator's type on the lap model's scale: the medium's offset plus the planted offset against medium
      const compounds = { ...GENERATOR_DEFAULTS.compounds, [type]: { ...GENERATOR_DEFAULTS.compounds[type], offsetMs: GENERATOR_DEFAULTS.compounds.medium.offsetMs + p.offsetMs } };
      races[type] = generateRace(params(field({ stops: [{ lap: 16, compound: type }] }), { laps: 26, compounds, rain: { fromLap: 17, wetnessMs: p.slope * W } }), 9).race;
    }
  });

  for (const type of ['inter', 'wet'] as const) {
    it(`${type}: the state reads the planted w on the slick scale`, () => {
      const race = races[type]!;
      const p = PLANTED[type];
      const view = viewOf(race, startOf(race, 25), { config: { [FORECAST_FIELD_CONFIG.key]: p.config(p.offsetMs, p.slope) } });
      const state = valueOf(calc.compute(view).state);
      expect(Math.abs(state.wetnessMs - W), `state ${state.wetnessMs} against ${W}`).toBeLessThanOrEqual(1_500);
    });
  }
});
