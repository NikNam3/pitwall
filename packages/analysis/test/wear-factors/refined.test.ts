// `wear-factors`' refined values (race model Plan 2 E12 on M8; math §3, §3.2; design §10; R24a, R30, R35, R45, R57;
// C31, C39, C43, C62a): per estimator the round and refined calculators (live tag `laps`), and the unit's
// `wear-factors-refined`, the union of their live values, the one owner consumers read (C43). Only kind-1 levels move:
// the track's correction per slick compound (the field's wear level) and the driver's factor (a driver role's level).
// This session reaches every refined calculator through the unit's incremental live-statistic calculator
// (`wear-factors-live`, M8's `liveFrom`; E12 round 4): every run here supplies its output, as the scheduler hands it on.
import { describe, expect, it } from 'vitest';
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import { chainOrder, type DeepReadonly, type EngineView, type ProfileValues } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { WEAR_FACTORS_ESTIMATORS, WEAR_FACTORS_REFINED, WEAR_FACTORS_REFINED_SPEC, wearFactorsRefinedCalculator, type WearFactorsRefined } from '../../src/wear-factors/index.ts';
import { WEAR_FACTORS_LIVE_ID, wearFactorsLiveCalculator } from '../../src/wear-factors/live.ts';
import { history } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, refineView } from '../shared/refine/support.ts';
import { aiCars, associationOf, DRIVER_TAU, FIELD_TAU, K, merged, NOISE, NOISE_TAU, noiseValues, num, populationValues, projectionOf, SLICKS, tausOf, type SessionCar } from './support.ts';

/** The tyre factor per compound of the snapshot. */
const F: Readonly<Record<number, number>> = { 16: 0.62, 17: 0.63, 18: 0.66, 19: 0.68, 20: 0.7, 21: 0.72, 22: 0.6, 7: 0.64, 8: 0.64 };
const CARS = aiCars(6, () => 16);
const ASSOC = associationOf(3, CARS.map((c) => ({ ...c, ratios: [] })));

/** The run snapshot's values: the populations, the tyre factors, track 3's corrections (1.05 per compound) with their τs, each AI driver at 1 with its τs. */
const SNAPSHOT: ProfileValues = merged(
  populationValues(),
  Object.fromEntries([...SLICKS, 7, 8].map((c) => [`tyre:${c}`, { [K.tyre]: learned(F[c] ?? 0.64, 0.02) }])),
  {
    'track:3': {
      [K.overall]: learned(1, 0.03),
      ...Object.fromEntries([...SLICKS, 7, 8].map((c) => [K.compound(c), learned(1.05, 0.04)])),
      ...[...SLICKS, 7, 8].reduce<Record<EntryKey, ProfileValue>>((acc, c) => ({ ...acc, ...tausOf(K.compound(c), FIELD_TAU.round, FIELD_TAU.session) }), {}),
      // R84: the field's lap noise is kind 1 with the field's levels
      ...tausOf(K.fieldLapNoise, NOISE_TAU.round, NOISE_TAU.session),
    },
  },
  Object.fromEntries(
    CARS.map((c) => [c.driver, { [K.driver]: learned(1, 0.02), ...tausOf(K.driver, DRIVER_TAU.round, DRIVER_TAU.session), ...tausOf(K.driverLapNoise, NOISE_TAU.round / NOISE.ai, NOISE_TAU.session / NOISE.ai) }]),
  ),
  noiseValues(
    CARS.map((c) => c.driver),
    0.03,
  ),
);

/** This session's view: a practice on track 3 (setting unknown: the pooled values), `cars`' wear laps, no basis unless given. */
const viewOf = (cars: readonly SessionCar[], o: { delta?: EngineView['delta'] } = {}): EngineView => {
  const v = refineView({ kind: 'practice', assoc: ASSOC, values: SNAPSHOT, ...(o.delta !== undefined && { delta: o.delta }) });
  return { ...v, history: history(projectionOf(cars)) };
};

/** `wear-factors-live`'s output on `view` from scratch (`init`, then `output`), as on a fresh run. */
const liveOf = (view: EngineView): unknown => wearFactorsLiveCalculator.output(wearFactorsLiveCalculator.init(view), view);

/** Every round and refined calculator of the unit on `view` in chain order, `wear-factors-live`'s output from `liveView` (default `view`). */
const runLevels = (view: EngineView, liveView: EngineView = view): Map<string, unknown> => {
  let outputs = new Map<string, unknown>([...view.outputs, [WEAR_FACTORS_LIVE_ID, liveOf(liveView)]]);
  for (const e of chainOrder(WEAR_FACTORS_ESTIMATORS)) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs = new Map(outputs);
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, WEAR_FACTORS_REFINED_SPEC), { ...view, outputs }));
  }
  return outputs;
};

/** `wear-factors-live`, every estimator's round and refined calculator in chain order, then the unit's: the scheduler's hand-on (C39). */
const runUnit = (view: EngineView, liveView: EngineView = view): DeepReadonly<WearFactorsRefined> => {
  if (WEAR_FACTORS_ESTIMATORS.length === 0) throw new Error('wear-factors defines no estimators (E12)');
  const outputs = runLevels(view, liveView);
  const out =wearFactorsRefinedCalculator.compute({ ...view, outputs }) as Known<DeepReadonly<WearFactorsRefined>>;
  if (!out.known) throw new Error(`wear-factors-refined is unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<WearFactorsRefined>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[profile]?.[key];
  if (v === undefined) throw new Error(`wear-factors-refined holds no ${profile}|${key}`);
  return v;
};
const snap = (profile: ProfileId, key: EntryKey): ProfileValue => {
  const v = SNAPSHOT[profile]?.[key];
  if (v === undefined) throw new Error(`the snapshot holds no ${profile}|${key}`);
  return v;
};

/** Each car's laps at `ratio(car, lap)` × the game's rate. */
const carsAt = (n: number, ratio: (slot: number, lap: number) => number): SessionCar[] => CARS.map((c) => ({ ...c, ratios: Array.from({ length: n }, (_, i) => ratio(c.slot, i)) }));

describe('wear-factors-refined (C43; M8 unitRefinedCalculator)', () => {
  it("is the unit's calculator over every estimator's refined output", () => {
    expect(wearFactorsRefinedCalculator.id).toBe(WEAR_FACTORS_REFINED);
    // field-swing (D8), the field lap noise and the driver factor (R84), the tyre factor, the overall, 7 slick corrections, the driver
    expect(WEAR_FACTORS_ESTIMATORS.length).toBe(13);
    for (const e of WEAR_FACTORS_ESTIMATORS) expect(wearFactorsRefinedCalculator.reads, e.id).toEqual(expect.arrayContaining([{ calculator: refinedId(e.id) }]));
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1) or unchanged (kinds 2, 3)', () => {
    const out = runUnit(viewOf([]));
    // kind 2: the tyre factor, the track's overall correction; kind 3: the τs; populations: unchanged (R24a, R30)
    expect(at(out, 'tyre:16', K.tyre)).toEqual(snap('tyre:16', K.tyre));
    expect(at(out, 'track:3', K.overall)).toEqual(snap('track:3', K.overall));
    expect(at(out, 'track:3', `${K.compound(16)}.tauRound`)).toEqual(snap('track:3', `${K.compound(16)}.tauRound`));
    expect(at(out, 'track:population', K.compound(16))).toEqual(snap('track:population', K.compound(16)));
    expect(at(out, 'driver:ai-population', K.driver)).toEqual(snap('driver:ai-population', K.driver));
    // kind 1: the value stays, its spread widens by the round and session levels (in logs: × the value)
    const tc = at(out, 'track:3', K.compound(16));
    expect(num(tc)).toBeCloseTo(1.05, 9);
    expect(tc.total).toBeGreaterThan(snap('track:3', K.compound(16)).total);
    expect(tc.total).toBeGreaterThanOrEqual(0.99 * 1.05 * Math.hypot(FIELD_TAU.round, FIELD_TAU.session));
    const d = at(out, 'driver:ai:100', K.driver);
    expect(num(d)).toBeCloseTo(1, 9);
    expect(d.total).toBeGreaterThan(snap('driver:ai:100', K.driver).total);
    expect(d.total).toBeGreaterThanOrEqual(0.99 * Math.hypot(DRIVER_TAU.round, DRIVER_TAU.session));
    // the lap noise (kind 1, E12 Q1 (a); R84): the driver's factor and the track's field each stay, each spread widens by its levels
    const n = at(out, 'driver:ai:100', K.driverLapNoise);
    expect(num(n)).toBeCloseTo(1, 9);
    expect(n.total).toBeGreaterThan(snap('driver:ai:100', K.driverLapNoise).total);
    const fn = at(out, 'track:3', K.fieldLapNoise);
    expect(num(fn)).toBeCloseTo(0.03, 9);
    expect(fn.total).toBeGreaterThan(snap('track:3', K.fieldLapNoise).total);
    expect(at(out, 'driver:ai-population', K.driverLapNoise)).toEqual(snap('driver:ai-population', K.driverLapNoise));
    expect(at(out, 'track:population', K.fieldLapNoise)).toEqual(snap('track:population', K.fieldLapNoise));
  });

  it('a deferred value never moves (R57): the track\'s inter and wet corrections stay as the snapshot holds them', () => {
    const out = runUnit(viewOf(carsAt(6, () => 1.3 * (F[16] ?? 1))));
    for (const c of [7, 8]) {
      const v = out.byProfile['track:3']?.[K.compound(c)];
      if (v !== undefined) expect(v, String(c)).toEqual(snap('track:3', K.compound(c)));
    }
  });

  it("a session's field-wide wear swing goes to the compound's field level, not to every driver's", () => {
    // the whole field wears 1.10 × its learned prediction (0.62 × 1.05 × the game rate), each car within ±0.4 %
    const out = runUnit(viewOf(carsAt(6, (s, i) => (F[16] ?? 1) * 1.05 * 1.1 * (1 + 0.004 * (((s + i) % 3) - 1)))));
    expect(num(at(out, 'track:3', K.compound(16)))).toBeGreaterThan(1.05 * 1.06);
    for (const c of CARS) expect(Math.abs(num(at(out, c.driver, K.driver)) - 1), c.driver).toBeLessThan(0.01);
    // the other compounds' levels saw no lap
    expect(num(at(out, 'track:3', K.compound(18)))).toBeCloseTo(1.05, 9);
  });

  it('refined = from scratch after a rewind', () => {
    const all = carsAt(6, (s, i) => (F[16] ?? 1) * 1.05 * (1 + 0.01 * (((s + 2 * i) % 5) - 2)));
    const kept = all.map((c) => ({ ...c, ratios: c.ratios.slice(0, 3) }));
    const lapsOf = (cars: readonly SessionCar[]) => cars.reduce((n, c) => n + c.ratios.length, 0);
    const delta = { before: { laps: lapsOf(all) }, after: { laps: lapsOf(kept) }, rewound: { frameId: 350, at: 350_000 } } as unknown as EngineView['delta'];
    expect(runUnit(viewOf(kept, { delta }))).toEqual(runUnit(viewOf(kept)));
  });

  it('no profiles: the unit passes the unknown through (C3)', () => {
    const view = { ...viewOf([]), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(WEAR_FACTORS_ESTIMATORS.length).toBe(13);
    const outputs = runLevels(view);
    expect(wearFactorsRefinedCalculator.compute({ ...view, outputs }).known).toBe(false);
  });

  it("the refined values read this session through wear-factors-live's output (liveFrom), not the projection: an empty session's output gives the no-data values", () => {
    const busy = viewOf(carsAt(6, (s, i) => (F[16] ?? 1) * 1.05 * 1.1 * (1 + 0.004 * (((s + i) % 3) - 1))));
    expect(runUnit(busy, viewOf([]))).toEqual(runUnit(viewOf([])));
    expect(runUnit(busy)).not.toEqual(runUnit(viewOf([])));
  });
});

describe('each refined calculator reads only what it declares (C41; batch 5 lesson 2: the guarded view run WITH profiles)', () => {
  const IDS = ['wear-factors.field-lap-noise', 'wear-factors.driver-lap-noise', 'wear-factors.tyre', 'wear-factors.track-correction', ...SLICKS.map((c) => `wear-factors.track-correction-${c}`), 'wear-factors.driver'];

  for (const id of IDS) {
    it(`${id}: round and refined over wear laps, wear-factors-live's output among the reads, through the guarded view, do not throw and are known`, () => {
      const e = WEAR_FACTORS_ESTIMATORS.find((x) => x.id === id);
      if (e === undefined) throw new Error(`wear-factors defines no estimator ${id} (E12)`);
      const view = viewOf(carsAt(4, (s, i) => (F[16] ?? 1) * 1.05 * (1 + 0.01 * (((s + i) % 3) - 1))));
      expect(view.profiles.known).toBe(true);
      const outputs = runLevels(view);
      const calc = refinedCalculator(e, WEAR_FACTORS_REFINED_SPEC);
      expect(calc.reads).toContainEqual({ calculator: WEAR_FACTORS_LIVE_ID });
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      expect(fromScratch(calc, guarded).known).toBe(true);
    });
  }
});
