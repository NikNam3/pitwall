// `wear-factors`' speed targets (race model Plan 2, Global constraints "Speed targets"): each refined calculator ≤ 2 ms
// per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions loaded)
// and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers). The long race's
// laps gain the fitted set's usable life and a clear weather record, so every lap is a dry wear lap the estimators
// read. This session reaches each refined calculator through `wear-factors-live`'s output (`liveFrom`, E12 round 4),
// folded frame by frame before the timer as the scheduler runs it (its own cost is a fold of the frame's new entries,
// C31.1, counted in live.work.test.ts). Each figure is the best of several warm passes, so machine load cannot flake it
// (docs/testing.md 6). The timer is in this test only.
import { describe, expect, it } from 'vitest';
import { known, type EntryKey, type FrameNumber, type LapRecord, type ProfileValue } from '@pitwall/domain';
import type { EngineView, Projection, StoredSession } from '@pitwall/engine/readers';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { WEAR_FACTORS_ESTIMATORS, WEAR_FACTORS_REFINED_SPEC } from '../../src/wear-factors/index.ts';
import { WEAR_FACTORS_LIVE_ID, wearFactorsLiveCalculator } from '../../src/wear-factors/live.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, driverSpan, learned, stored } from '../shared/refine/support.ts';
import { DRIVER_TAU, FIELD_TAU, K, merged, NOISE, NOISE_TAU, populationValues, SLICKS, tausOf, USABLE_LIFE, weatherOf } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const CODE: Readonly<Record<string, number>> = { C3: 18, C2: 19 };

/** A long-race lap with its fitted set's usable life (C3 and C2 as compounds 18 and 19). */
const withSet = (l: LapRecord): LapRecord => {
  const code = CODE[l.actualCompound] ?? 18;
  const life = USABLE_LIFE[code] ?? 30;
  return {
    ...l,
    tyreSets: known(
      [{ actualCompound: l.actualCompound, visualCompound: l.visualCompound, wearPct: 0, available: true, fitted: true, recommendedSession: 0, lifeSpanLaps: life + 6, usableLifeLaps: life, lapDeltaMs: 0 }],
      l.completedAt,
    ),
  };
};
const enriched = new WeakMap<object, LapRecord>();
const lapOf = (l: LapRecord): LapRecord => {
  let e = enriched.get(l);
  if (e === undefined) {
    e = withSet(l);
    enriched.set(l, e);
  }
  return e;
};
const projected = (p: Projection): Projection => ({ ...p, laps: (p.laps as readonly LapRecord[]).map(lapOf), weather: weatherOf(false) }) as Projection;

const finalLaps = (race.viewAt(race.lastFrame).history.laps as readonly LapRecord[]).map(lapOf);
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 18: 'tyre:18', 19: 'tyre:19' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };
const spans = cars.map((c) => driverSpan(c, 'ai', 0 as FrameNumber, 1_000_000 as FrameNumber));
const BASIS = basisOf(
  ['fp1', 'fp2', 'fp3'].map((uid): StoredSession => {
    const s = stored({ uid, kind: 'practice', laps: [...finalLaps], spans, association: assoc });
    return { ...s, projection: { ...s.projection, weather: weatherOf(false) } as Projection };
  }),
);

const VALUES = merged(
  populationValues(),
  Object.fromEntries(SLICKS.map((c) => [`tyre:${c}`, { [K.tyre]: learned(0.64, 0.02) }])),
  {
    'track:3': {
      [K.overall]: learned(1, 0.03),
      ...Object.fromEntries(SLICKS.map((c) => [K.compound(c), learned(1, 0.04)])),
      ...SLICKS.reduce<Record<EntryKey, ProfileValue>>((acc, c) => ({ ...acc, ...tausOf(K.compound(c), FIELD_TAU.round, FIELD_TAU.session) }), {}),
      // R84: the field's lap noise with its levels
      [K.fieldLapNoise]: learned(NOISE.ai, 0.001),
      ...tausOf(K.fieldLapNoise, NOISE_TAU.round, NOISE_TAU.session),
    },
  },
  Object.fromEntries(
    assoc.aiDriver.map((d) => [
      d,
      { [K.driver]: learned(1, 0.02), ...tausOf(K.driver, DRIVER_TAU.round, DRIVER_TAU.session), [K.driverLapNoise]: learned(1, 0.03), ...tausOf(K.driverLapNoise, NOISE_TAU.round / NOISE.ai, NOISE_TAU.session / NOISE.ai) },
    ]),
  ),
);

/** The long race's view at `frame` with the profiles, the three basis sessions and its laps as wear laps. */
const viewAt = (frame: FrameNumber, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  return { ...v, history: projected(v.history), basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
};

/**
 * `wear-factors-live`'s output at each frame of lap 70: initialised on the frame before the lap, folding each frame's
 * delta, as the scheduler runs it; computed before the timer.
 */
const liveOfLap70 = (): Map<number, unknown> => {
  const frames = race.framesOfLap(70);
  const z = wearFactorsLiveCalculator;
  let acc = z.init(viewAt(((frames[0] as number) - 1) as FrameNumber));
  const out = new Map<number, unknown>();
  for (const f of frames) {
    const v = viewAt(f);
    acc = z.update(acc, v.delta, v);
    out.set(f, z.output(acc, v));
  }
  return out;
};
let liveMemo: Map<number, unknown> | undefined;
const liveAt = (frame: number): unknown => {
  liveMemo ??= liveOfLap70();
  if (!liveMemo.has(frame)) throw new Error(`no wear-factors-live output at frame ${frame}`);
  return liveMemo.get(frame);
};

const best = (run: () => void): number => {
  run(); // warm
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
};

describe('wear-factors refinement budgets', () => {
  it('the unit defines its estimators', () => {
    expect(WEAR_FACTORS_ESTIMATORS.length).toBe(13);
  });

  for (const e of WEAR_FACTORS_ESTIMATORS) {
    it(`budget: round:${e.id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const view = viewAt(race.framesOfLap(70)[0] as FrameNumber);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[wear-factors budget] round:${e.id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${e.id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(e).compute(viewAt(frames[0] as FrameNumber));
      const views = frames.map((f) =>
        viewAt(
          f,
          new Map([
            [roundId(e.id), roundOut],
            [WEAR_FACTORS_LIVE_ID, liveAt(f)],
          ]),
        ),
      );
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, WEAR_FACTORS_REFINED_SPEC);
      const before = viewAt(
        ((frames[0] as number) - 1) as FrameNumber,
        new Map([
          [roundId(e.id), roundOut],
          [WEAR_FACTORS_LIVE_ID, liveAt(frames[0] as number)],
        ]),
      );
      const ms = bestPasses(calc, before, views, PASSES) / views.length;
      console.info(`[wear-factors budget] refined:${e.id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});
