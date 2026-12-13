// `tyre-model` on the race model's values (simulator switch Task G; math §2.2, §3.2; R90, R92; C3, C39, C41, C43): per
// car and compound a corner's wear rate is the race model's mean rate (`wearRateFrom` over the refined outputs' point
// values, the car's usable lives through `usableLifeOf`) times the corner's share of the set's wear (`cornerShareOf`:
// observed on the compound, a later set of it inherits them, a compound never run the fitted set's, 1 before any wear);
// the laps to the limit are on the worst corner (`lapsToLimitFrom`'s rule, one owner of the stint limit); the loss per %
// is the slope of the tyre's loss curve (`lossScale · lossCurve`) at the wear now; ν = that loss × the mean rate; a fresh
// set's offset = `baseMs · freshOffset`. Every value comes from the empty run snapshot (`withDeclaredProfiles`, R92) with
// the values a test plants; no profile file, no data dir (C84).
import { carId, NOISE_COMPOUNDS, type CarId, type Corners, type LapRecord, type NoiseCompound, type ProfileId, type TyreModelCar } from '@pitwall/domain';
import { asOfNow, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { carState, realismHidden } from '../../../../test-support/builders/index.ts';
import { lapValuesFrom } from '../../src/lap-model/from-profiles.ts';
import { modelValuesOf, pointValuesOf, rolesOf } from '../../src/shared/model-values/index.ts';
import { tyreModelCalculator } from '../../src/tyre-model/index.ts';
import { cornerShareOf, usableLifeOf, wearRateFrom } from '../../src/tyre-model/from-profiles.ts';
import { guardedQuick } from '../situated.ts';
import { committedTrack, contextOf, known$, TRACK_ID } from '../shared/race-model/support.ts';
import { ACTUAL, carOf, CORNERS, gainLaps, liveSets, modelView, rolesOfModel, tyreSet, withModelValues, type ModelCar, type Planted } from './support.ts';

const model = guardedQuick(tyreModelCalculator);

/** A known number of a term or a `Known`; the test fails with its reason when it is unknown. */
const num = (k: { known: boolean; value?: unknown; reason?: string } | { value: { known: boolean; value?: unknown; reason?: string } }): number => {
  const v = 'known' in k ? k : k.value;
  if (!v.known) throw new Error(`unknown: ${(v as { reason: string }).reason}`);
  return v.value as number;
};

/** The game's sets of a car on `fitted` (at the fitted set's `wearPct`): a fresh one of each slick besides it, each compound its own usable life. */
const setsOn = (fitted: NoiseCompound, wearPct = 0) =>
  liveSets([
    tyreSet(fitted, { fitted: true, wearPct, usableLifeLaps: fitted === 'soft' ? 18 : fitted === 'hard' ? 40 : 28 }),
    tyreSet('soft', { usableLifeLaps: 18 }),
    tyreSet('medium', { usableLifeLaps: 28 }),
    tyreSet('hard', { usableLifeLaps: 40 }),
  ]);

/** A car of these tests: on `compound` with its sets, AI unless said otherwise. */
const car = (id: number, o: Omit<ModelCar, 'id'> = {}): ModelCar => ({ id, compound: 'medium', ...o, sets: o.sets ?? setsOn(o.compound ?? 'medium', typeof o.wearPct === 'number' ? o.wearPct : 0) });

/** The race view of `cars` and `laps` on its empty run snapshot with `planted` in it (R92). */
const raceOf = (cars: ModelCar[], o: { laps?: LapRecord[]; planted?: (view: EngineView) => Planted[] } = {}): EngineView => {
  const base = modelView(cars, { laps: o.laps ?? [] });
  return withModelValues(base, o.planted?.(base) ?? []);
};

/**
 * The race model's mean rate of `car` on `compound` in `view` (math §2.2): `wearRateFrom` on the view's point values and
 * roles, the car's usable lives through `usableLifeOf` (the owners `tyre-model` reads, C43).
 */
function meanRate(view: EngineView, car: number, compound: NoiseCompound): number {
  const asOf = asOfNow(view);
  const roles = known$(rolesOf(asOf), 'roles');
  const points = known$(pointValuesOf(asOf, roles, 'live'), 'points');
  const lives = Object.fromEntries(NOISE_COMPOUNDS.map((c) => {
    const life = usableLifeOf(asOf, carId(car), c);
    return [c, life.known ? life.value : null];
  })) as Record<NoiseCompound, number | null>;
  const ctx = contextOf({ ...view, track: committedTrack(TRACK_ID) }, { usableLifeLaps: lives });
  return known$(wearRateFrom(modelValuesOf(points), roles, ctx, carId(car), compound), `${compound} rate`).ratePct;
}

/** Car `id`'s corner rates on `compound` in `out`. */
const ratesOf = (out: TyreModelCar, compound: NoiseCompound): Corners<number> => ({
  fl: num(out.compounds[compound].wearRatePct.fl),
  fr: num(out.compounds[compound].wearRatePct.fr),
  rl: num(out.compounds[compound].wearRatePct.rl),
  rr: num(out.compounds[compound].wearRatePct.rr),
});

/** Medium's corner shares (mean 1): the front left wears most. */
const SHARES: Corners<number> = { fl: 1.3, fr: 1.1, rl: 0.8, rr: 0.8 };
/** The mean wear a lap of these stints adds, in %. */
const GAIN = 1.5;
const gainsOf = (shares: Corners<number>): Corners<number> => ({ fl: shares.fl * GAIN, fr: shares.fr * GAIN, rl: shares.rl * GAIN, rr: shares.rr * GAIN });

/** `n` laps of car `id` on medium from a new set, each corner gaining its share × `GAIN`. */
const stintOn = (id: number, n: number, compound: NoiseCompound = 'medium'): LapRecord[] => gainLaps(Array.from({ length: n }, () => gainsOf(SHARES)), { car: id, compound });

const expectCorners = (got: Corners<number>, want: Corners<number>, what: string): void => {
  for (const c of CORNERS) expect(got[c], `${what} ${c}`).toBeCloseTo(want[c], 9);
};

const times = (shares: Corners<number>, k: number): Corners<number> => ({ fl: shares.fl * k, fr: shares.fr * k, rl: shares.rl * k, rr: shares.rr * k });
const EVEN: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };

describe('tyre-model: a corner\'s rate = the race model\'s mean rate × its share (R90; math §2.2)', () => {
  it('shares 1 before any wear: every corner of every compound with a tyre role at the race model\'s mean rate', () => {
    const view = raceOf([car(0)]);
    const out = carOf(model.compute(view), 0);
    for (const c of ['soft', 'medium', 'hard'] as const) expectCorners(ratesOf(out, c), times(EVEN, meanRate(view, 0, c)), c);
  });

  it('a set that has worn: each corner the mean rate × its observed share of the set\'s wear', () => {
    const laps = stintOn(0, 4);
    const view = raceOf([car(0, { age: 4, wearPct: times(SHARES, 4 * GAIN) })], { laps });
    const shares = cornerShareOf(asOfNow(view), carId(0)).medium;
    expectCorners(shares, SHARES, 'observed shares');
    expectCorners(ratesOf(carOf(model.compute(view), 0), 'medium'), times(SHARES, meanRate(view, 0, 'medium')), 'medium');
  });

  it('the shares move no mean: the four corners\' rates average to the race model\'s mean rate', () => {
    const laps = stintOn(0, 4);
    const view = raceOf([car(0, { age: 4, wearPct: times(SHARES, 4 * GAIN) })], { laps });
    const r = ratesOf(carOf(model.compute(view), 0), 'medium');
    expect((r.fl + r.fr + r.rl + r.rr) / 4).toBeCloseTo(meanRate(view, 0, 'medium'), 9);
  });

  it('each car its own shares: a car without worn laps keeps 1 on every corner beside one that has them', () => {
    const view = raceOf([car(0, { age: 4, wearPct: times(SHARES, 4 * GAIN) }), car(1)], { laps: stintOn(0, 4) });
    const out = model.compute(view);
    expectCorners(ratesOf(carOf(out, 1), 'medium'), times(EVEN, meanRate(view, 1, 'medium')), 'car 1');
    expectCorners(ratesOf(carOf(out, 0), 'medium'), times(SHARES, meanRate(view, 0, 'medium')), 'car 0');
  });
});

describe('tyre-model: a later set inherits the shares (R90; user A19 b)', () => {
  /** Car 0 ran five laps on a medium and now runs a new medium (no lap on it yet); it never ran a soft or a hard. */
  const view = (): EngineView => raceOf([car(0, { age: 0, wearPct: 0 })], { laps: stintOn(0, 5) });

  it('a later set of the fitted compound: the shares observed on the compound\'s earlier set', () => {
    const v = view();
    expectCorners(ratesOf(carOf(model.compute(v), 0), 'medium'), times(SHARES, meanRate(v, 0, 'medium')), 'new medium');
  });

  it('a compound the car never ran: the fitted set\'s shares', () => {
    const v = view();
    const out = carOf(model.compute(v), 0);
    for (const c of ['soft', 'hard'] as const) expectCorners(ratesOf(out, c), times(SHARES, meanRate(v, 0, c)), c);
  });
});

describe('tyre-model: laps to the limit on the worst corner (R90; review B8)', () => {
  it('a fresh set\'s laps: the limit over the worst corner\'s rate (mean × its share), fewer than the mean rate gives', () => {
    const view = raceOf([car(0, { age: 4, wearPct: times(SHARES, 4 * GAIN) })], { laps: stintOn(0, 4) });
    const out = carOf(model.compute(view), 0);
    for (const c of ['soft', 'medium', 'hard'] as const) {
      const rate = meanRate(view, 0, c);
      const laps = num(out.compounds[c].lapsToLimit);
      expect(laps, c).toBeCloseTo(out.limitPct / (rate * SHARES.fl), 9);
      expect(laps, c).toBeLessThan(out.limitPct / rate);
    }
  });

  it('the fitted set\'s laps: the fewest of its corners\' (limit − the corner\'s wear now) / its rate', () => {
    const wear = times(SHARES, 4 * GAIN);
    const view = raceOf([car(0, { age: 4, wearPct: wear })], { laps: stintOn(0, 4) });
    const out = carOf(model.compute(view), 0);
    const rate = meanRate(view, 0, 'medium');
    const fewest = Math.min(...CORNERS.map((c) => (out.limitPct - wear[c]) / (rate * SHARES[c])));
    expect(num(out.fittedLapsToLimit)).toBeCloseTo(fewest, 9);
  });

  it('shares 1 (no worn lap yet): the fitted set\'s laps are (limit − its wear now) / the mean rate', () => {
    const view = raceOf([car(0, { wearPct: 12 })]);
    const out = carOf(model.compute(view), 0);
    expect(num(out.fittedLapsToLimit)).toBeCloseTo((out.limitPct - 12) / meanRate(view, 0, 'medium'), 9);
  });

  it('a later set of the fitted compound: the same fresh-set laps (it inherits the shares)', () => {
    const worn = raceOf([car(0, { age: 4, wearPct: times(SHARES, 4 * GAIN) })], { laps: stintOn(0, 4) });
    const later = raceOf([car(0, { age: 0, wearPct: 0 })], { laps: stintOn(0, 4) });
    expect(num(carOf(model.compute(later), 0).compounds.medium.lapsToLimit)).toBeCloseTo(num(carOf(model.compute(worn), 0).compounds.medium.lapsToLimit), 9);
  });
});

describe('tyre-model: the driver role\'s factor (math §2.2; C39, C62c; one model for humans and AI)', () => {
  /** Car 0 an AI, car 1 a human (unassigned: driver defaults), both on mediums; their factors planted apart. */
  const plantedRoles = (ai: number, human: number) => (base: EngineView): Planted[] => {
    const roles = rolesOfModel(base);
    return [
      [roles.cars[0]?.ai as ProfileId, 'wear-factors.driver', ai],
      [roles.cars[1]?.human as ProfileId, 'wear-factors.driver', human],
    ];
  };

  it('an AI and a human car on one compound: each its own role\'s factor, every corner', () => {
    const view = raceOf([car(0), car(1, { driver: 'human' })], { planted: plantedRoles(1.5, 0.75) });
    const out = model.compute(view);
    const ai = ratesOf(carOf(out, 0), 'medium');
    const human = ratesOf(carOf(out, 1), 'medium');
    for (const c of CORNERS) expect(ai[c] / human[c], c).toBeCloseTo(2, 9);
  });

  it('the human role reads driver defaults while it names no person (C62c): planting another value there moves only the human car', () => {
    const a = model.compute(raceOf([car(0), car(1, { driver: 'human' })], { planted: plantedRoles(1, 0.8) }));
    const b = model.compute(raceOf([car(0), car(1, { driver: 'human' })], { planted: plantedRoles(1, 1.2) }));
    expect(num(carOf(b, 1).compounds.medium.wearRatePct.fl) / num(carOf(a, 1).compounds.medium.wearRatePct.fl)).toBeCloseTo(1.5, 9);
    expect(carOf(b, 0).compounds.medium.wearRatePct).toEqual(carOf(a, 0).compounds.medium.wearRatePct);
  });
});

describe('tyre-model: the loss per % is the loss curve\'s slope at the wear now (R80; math §3.2)', () => {
  /** The medium's loss curve at the knots 3, 6, 9, 12, 15, 20, 30 % (ms) and its scale, planted. */
  const CURVE = [90, 200, 350, 560, 800, 1_250, 2_400] as const;
  const KNOTS = [3, 6, 9, 12, 15, 20, 30] as const;
  const SCALE = 1.2;
  const curve = (base: EngineView): Planted[] => {
    const medium = rolesOfModel(base).tyres.medium as ProfileId;
    return [...KNOTS.map((k, i): Planted => [medium, `tyre-pace.lossCurve.${k}`, CURVE[i] as number]), [medium, 'tyre-pace.lossScale', SCALE]];
  };

  for (const [wear, slope] of [
    [2, SCALE * (90 / 3)],
    [7.5, SCALE * ((350 - 200) / 3)],
    [25, SCALE * ((2_400 - 1_250) / 10)],
  ] as const) {
    it(`at ${wear} % wear on every corner: lossScale × the curve's slope there (${slope.toFixed(1)} ms/%)`, () => {
      const view = raceOf([car(0, { wearPct: wear })], { planted: curve });
      expect(num(carOf(model.compute(view), 0).compounds.medium.lossMsPerPct)).toBeCloseTo(slope, 9);
    });
  }

  it('ν = the loss per % × the mean rate', () => {
    const view = raceOf([car(0, { wearPct: 7.5 })], { planted: curve });
    const medium = carOf(model.compute(view), 0).compounds.medium;
    expect(num(medium.nuMsPerLap)).toBeCloseTo(num(medium.lossMsPerPct) * meanRate(view, 0, 'medium'), 9);
  });
});

describe('tyre-model: a fresh set\'s offset = baseMs · freshOffset (math §2.1)', () => {
  it('the soft\'s offset from its planted freshOffset and the car\'s base lap', () => {
    const FRESH = -0.008;
    const view = raceOf([car(0)], { planted: (base) => [[rolesOfModel(base).tyres.soft as ProfileId, 'tyre-pace.freshOffset', FRESH]] });
    const asOf = asOfNow(view);
    const roles = known$(rolesOf(asOf), 'roles');
    const lap = known$(lapValuesFrom(modelValuesOf(known$(pointValuesOf(asOf, roles, 'live'), 'points')), roles, carId(0), 'ai', 'soft'), 'soft lap');
    expect(lap.freshOffset).toBeCloseTo(FRESH, 12);
    expect(num(carOf(model.compute(view), 0).compounds.soft.freshOffsetMs)).toBeCloseTo(lap.baseMs * FRESH, 0);
  });
});

describe('tyre-model: availability (C3; review A8)', () => {
  it('without profiles (no run snapshot): every rate and every laps to the limit unknown, never a default', () => {
    const out = carOf(model.compute(modelView([car(0, { wearPct: 10 })])), 0);
    for (const c of NOISE_COMPOUNDS) {
      for (const corner of CORNERS) expect(out.compounds[c].wearRatePct[corner].value.known, `${c} ${corner}`).toBe(false);
      expect(out.compounds[c].lapsToLimit.known, c).toBe(false);
    }
    expect(out.fittedLapsToLimit.known).toBe(false);
  });

  it('a rival whose sets realism hides: its rates known, our car\'s usable lives standing in (ruling Q3), shares 1', () => {
    const rival: CarId = carId(2);
    const hidden = realismHidden(carState({ id: rival, tyres: { actualCompound: ACTUAL.medium, visualCompound: 'medium', age: 4 } }));
    const base = modelView([car(0), hidden]);
    const roles = rolesOfModel(base);
    const view = withModelValues(base, [
      [roles.cars[0]?.ai as ProfileId, 'wear-factors.driver', 1.1],
      [roles.cars[2]?.ai as ProfileId, 'wear-factors.driver', 1.1],
    ]);
    const out = model.compute(view);
    expectCorners(ratesOf(carOf(out, 2), 'medium'), ratesOf(carOf(out, 0), 'medium'), 'rival');
  });

  it('reads the refined outputs it declares (C41: its guarded view throws on any other)', () => {
    const out = carOf(model.compute(raceOf([car(0)])), 0);
    expect(out.compounds.medium.wearRatePct.fl.value.known).toBe(true);
  });
});
