// E18's speed targets (race model Plan 2, Global constraints "Speed targets"): `imperfection.distribution`'s refined
// calculator ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and its round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers).
// Each figure is the best of several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in
// this test only.
import { known, type OpenSpan, type ProfileValue, type Span } from '@pitwall/domain';
import type { BasisContext, EngineView, Estimator, ProfileValues, Projection, StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { IMPERFECTION_ESTIMATORS, IMPERFECTION_LIVE } from '../../src/imperfection/estimators.ts';
import { mistakesCalculator } from '../../src/mistakes/calculator.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { learned } from '../shared/refine/support.ts';
import { C3_CODE, DISTRIBUTION, DRY, dryView, estimatorOf, paceChainValues, SCALE_KEY, SHAPE_KEY, TYRE } from './support.ts';

const PASSES = 5;
const REFINED_MS = 2;
const ROUND_MS = 150;

const race = longRace();
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { [C3_CODE]: TYRE, 19: 'tyre:19' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };

/** The long race's final projection as a stored session holds it: every span closed (C28), the open ones at the last frame. */
const storedProjection = (): Projection => {
  const final = race.viewAt(race.lastFrame);
  const spans: Record<string, Span[]> = Object.fromEntries(Object.entries(final.history.spans).map(([m, list]) => [m, [...(list as Span[])]]));
  for (const [m, open] of Object.entries(final.situation.byMachine)) {
    for (const s of open as OpenSpan[]) (spans[m] ??= []).push({ ...s, end: final.live.sessionTime + 1, endFrame: race.lastFrame + 1 } as Span);
  }
  return { ...(final.history as Projection), spans };
};
const PROJECTION = storedProjection();
const BASIS: BasisContext = {
  basis: { practice: [], qualifying: null },
  player: { teamId: 0, raceNumber: 10 },
  sessions: ['fp1', 'fp2', 'q1'].map(
    (uid): StoredSession => ({
      sessionUid: uid as never,
      weekendId: 'w1',
      playerCar: 0 as never,
      cars: cars.map((c) => ({ carId: c as never, carKey: { teamId: c, raceNumber: 10 + c } })),
      projection: { ...PROJECTION, weather: [...DRY] },
      association: assoc,
      startedAt: '2026-11-20T10:00:00Z',
      settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(70, 0) },
    }),
  ),
};

const driverEntries = (): Record<string, ProfileValue> => ({
  [SCALE_KEY]: learned(250, 60),
  [`${SCALE_KEY}.tauRound`]: learned(0.2, 0),
  [`${SCALE_KEY}.tauSession`]: learned(0.3, 0),
  [SHAPE_KEY]: learned(1.2, 0.3),
  [`${SHAPE_KEY}.tauRound`]: learned(0.15, 0),
  [`${SHAPE_KEY}.tauSession`]: learned(0.25, 0),
});
const DRIVERS = [...assoc.aiDriver, 'driver:ai-population', 'driver:defaults'];
const VALUES: ProfileValues = (() => {
  const pace = paceChainValues([...DRIVERS, ...assoc.car, 'car:population', TYRE, 'tyre:19', 'tyre:population', 'track:3', 'track:population']);
  const out: Record<string, Record<string, ProfileValue>> = Object.fromEntries(Object.entries(pace).map(([p, v]) => [p, { ...v }]));
  for (const d of DRIVERS) out[d] = { ...(out[d] ?? {}), ...driverEntries() };
  return out;
})();

/** The long race's view at `frame` with a dry weather list (every lap counts, `dryLap`), the profiles (pooled setting), the three basis sessions and `outputs`. */
const viewAt = (frame: number, outputs: ReadonlyMap<string, unknown> = new Map()): EngineView => {
  const v = dryView(race.viewAt(frame, { outputs }));
  const session = { ...v.live.session, settings: { ...v.live.session.settings, raceLength: 'unknown' as const } };
  return { ...v, live: { ...v.live, session }, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) } as EngineView;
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

describe('imperfection budgets', () => {
  it(`budget: round:${DISTRIBUTION}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
    const e: Estimator<unknown> = estimatorOf(IMPERFECTION_ESTIMATORS, DISTRIBUTION);
    const view = viewAt(race.framesOfLap(70)[0] as number);
    const calc = roundCalculator(e);
    const ms = best(() => calc.compute(view));
    console.info(`[imperfection budget] round:${DISTRIBUTION}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
    expect(ms).toBeLessThanOrEqual(ROUND_MS);
  }, 300_000);

  it(`budget: refined:${DISTRIBUTION} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
    const e: Estimator<unknown> = estimatorOf(IMPERFECTION_ESTIMATORS, DISTRIBUTION);
    const spec = IMPERFECTION_LIVE?.[DISTRIBUTION] as Parameters<typeof refinedCalculator>[1];
    const frames = race.framesOfLap(70);
    const roundOut = roundCalculator(e).compute(viewAt(frames[0] as number));
    // F6's output at each frame, computed before the timer (the scheduler hands it on)
    const views = frames.map((f) => {
      const plain = viewAt(f);
      const mistakes = mistakesCalculator.output(mistakesCalculator.init(plain), plain);
      return viewAt(f, new Map<string, unknown>([[roundId(DISTRIBUTION), roundOut], ['mistakes', mistakes]]));
    });
    expect(views.length).toBeGreaterThan(0);
    const calc = refinedCalculator(e, spec);
    const ms = bestPasses(calc, viewAt((frames[0] as number) - 1, new Map([[roundId(DISTRIBUTION), roundOut]])), views, PASSES) / views.length;
    console.info(`[imperfection budget] refined:${DISTRIBUTION}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
    expect(ms).toBeLessThanOrEqual(REFINED_MS);
  }, 300_000);
});
