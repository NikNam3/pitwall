// `fuel`'s speed targets (race model Plan 2, Global constraints "Speed targets"; M8's budgets per estimator): each
// refined calculator ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full
// basis sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions). The long race gets a
// clear weather record (so its laps are dry, R19) and every car an AI driver; each figure is the best of several warm
// passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this test only.
import { carDriverSpans, carId, known, type LapRecord, type Span, type WeatherRecord } from '@pitwall/domain';
import { chainOrder, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { history } from '../../../../test-support/builders/index.ts';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, learned, stored } from '../shared/refine/support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const final = race.viewAt(race.lastFrame);
const finalLaps = final.history.laps as readonly LapRecord[];
const CLEAR: WeatherRecord = { frame: 0, at: 0, weather: known('clear', 0), trackTempC: known(30, 0), airTempC: known(25, 0) };
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 18: 'tyre:18' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };
const aiSpans: Span[] = cars.map((c) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(c), kind: 'ai', start: 0, end: 1e9, confirmed: true, detail: undefined, startFrame: 0, endFrame: race.lastFrame + 1 }));

const BASIS = basisOf(
  ['fp1', 'fp2', 'q1'].map((uid, i) => {
    const b = stored({ uid, kind: i < 2 ? 'practice' : 'qualifying', laps: [], association: assoc });
    return { ...b, projection: history({ laps: [...finalLaps], weather: [CLEAR], spans: { ...final.history.spans, ...b.projection.spans, [carDriverSpans.machine]: aiSpans } }) };
  }),
);
const taus = (key: string) => ({ [`${key}.tauRound`]: learned(0.02, 0), [`${key}.tauSession`]: learned(0.03, 0) });
/** A learned scatter (Q1 A) with its τs. */
const noise = (key: string, sigma: number) => ({ [key]: learned(sigma, sigma / 4), ...taus(key) });
const trackNoise = (sigma: number) => ({ ...noise('fuel.base.noise', sigma), ...noise('fuel.sc.noise', sigma), ...noise('fuel.vsc.noise', sigma), ...noise('fuel.fieldBurnNoise', sigma) });
const VALUES: ProfileValues = {
  'track:3': { 'fuel.base': learned(1.5, 0.05), ...taus('fuel.base'), 'fuel.sc': learned(0.57, 0.05), ...taus('fuel.sc'), 'fuel.vsc': learned(0.62, 0.05), ...taus('fuel.vsc'), ...trackNoise(0.01) },
  'track:population': { 'fuel.base': learned(1.8, 0.2), ...taus('fuel.base'), 'fuel.sc': learned(0.57, 0.1), ...taus('fuel.sc'), 'fuel.vsc': learned(0.62, 0.1), ...taus('fuel.vsc'), ...trackNoise(0.02) },
  // R84: the burn factor's scatter = the track's field burn noise × the driver's factor against it
  ...Object.fromEntries(assoc.aiDriver.map((d) => [d, { 'fuel.burnFactor': learned(1, 0.02), ...taus('fuel.burnFactor'), ...noise('fuel.driverBurnNoiseFactor', 1) }])),
  'driver:ai-population': { 'fuel.burnFactor': learned(1, 0.03), ...taus('fuel.burnFactor'), ...noise('fuel.driverBurnNoiseFactor', 1) },
  'driver:defaults': { 'fuel.burnFactor': learned(1.04, 0.05), ...taus('fuel.burnFactor'), ...noise('fuel.driverBurnNoiseFactor', 1.5) },
};

/** The row's four, the three track scatters (Q1 A) and the burn factor's field scatter and driver factor (R84). */
const IDS = ['fuel.base', 'fuel.sc-burn', 'fuel.vsc-burn', 'fuel.burn-factor', 'fuel.base-noise', 'fuel.sc-noise', 'fuel.vsc-noise', 'fuel.field-burn-noise', 'fuel.driver-burn-noise'];

/** The long race's view at `frame` with the weather, the profiles and the three basis sessions. */
const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  return { ...v, history: { ...v.history, weather: [CLEAR] }, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
};

/** Every round output at `frame`, in the estimators' chain order, as the scheduler hands them over (an estimator's `levelReads` read their round outputs). */
const roundOutputsAt = (frame: number): Map<string, unknown> => {
  const outputs = new Map<string, unknown>();
  for (const e of chainOrder(FUEL_ESTIMATORS as readonly Estimator<unknown>[])) outputs.set(roundId(e.id), roundCalculator(e).compute(viewAt(frame, outputs)));
  return outputs;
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

describe('fuel refinement budgets', () => {
  it('declares its eight estimators', () => {
    expect(FUEL_ESTIMATORS.map((e) => e.id).sort()).toEqual([...IDS].sort());
  });

  for (const id of IDS) {
    const est = (): Estimator<unknown> => {
      const e = FUEL_ESTIMATORS.find((x) => x.id === id);
      if (e === undefined) throw new Error(`no estimator ${id} in FUEL_ESTIMATORS`);
      return e;
    };

    it(`budget: round:${id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const frame = race.framesOfLap(70)[0]!;
      const view = viewAt(frame, roundOutputsAt(frame));
      const calc = roundCalculator(est());
      const ms = best(() => calc.compute(view));
      console.info(`[fuel budget] round:${id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(calc.compute(view).known).toBe(true);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const frames = race.framesOfLap(70);
      const outputs = roundOutputsAt(frames[0]!);
      const views = frames.map((f) => viewAt(f, outputs));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(est(), { live: ['laps'] });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, outputs), views, PASSES) / views.length;
      console.info(`[fuel budget] refined:${id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});
