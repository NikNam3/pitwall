// E16's speed targets (race model Plan 2, Global constraints "Speed targets"): each of `incident-rates`' refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its
// triggers). Each figure is the best of several warm passes, so machine load cannot flake it (docs/testing.md 6). The
// timer is in this test only.
import { known, type OpenSpan, type ProfileValue, type Span } from '@pitwall/domain';
import type { BasisContext, EngineView, Estimator, ProfileValues, Projection, StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { INCIDENT_RATES_ESTIMATORS, INCIDENT_RATES_LIVE } from '../../src/incident-rates/estimators.ts';
import { mistakesCalculator } from '../../src/mistakes/calculator.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { learned } from '../shared/refine/support.ts';
import { BIG_MISTAKE, BIG_MISTAKE_KEY, BIG_MISTAKE_SIZE, estimatorOf, RETIREMENT, RETIREMENT_KEY, SIGMA_KEY, SIZE_KEY, SIZE_SPREAD } from './support.ts';

const PASSES = 5;
const REFINED_MS = 2;
const ROUND_MS = 150;

const race = longRace();
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 16: 'tyre:16' }, aiDriver: cars.map((c) => `driver:ai:${c}`), humanDriver: cars.map(() => null) };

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
      projection: PROJECTION,
      association: assoc,
      startedAt: '2026-11-20T10:00:00Z',
      settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(70, 0) },
    }),
  ),
};

const driverEntries = (): Record<string, ProfileValue> => ({
  [RETIREMENT_KEY]: learned(0.003, 0.001),
  [`${RETIREMENT_KEY}.tauRound`]: learned(0.3, 0),
  [`${RETIREMENT_KEY}.tauSession`]: learned(0.4, 0),
  [BIG_MISTAKE_KEY]: learned(0.004, 0.0015),
  [`${BIG_MISTAKE_KEY}.tauRound`]: learned(0.3, 0),
  [`${BIG_MISTAKE_KEY}.tauSession`]: learned(0.4, 0),
  [SIZE_KEY]: learned(12_000, 2_000),
  [`${SIZE_KEY}.tauRound`]: learned(1_500, 0),
  [`${SIZE_KEY}.tauSession`]: learned(2_500, 0),
  [SIGMA_KEY]: learned(0.3, 0.05),
  [`${SIGMA_KEY}.tauRound`]: learned(0.15, 0),
  [`${SIGMA_KEY}.tauSession`]: learned(0.2, 0),
});
const VALUES: ProfileValues = { ...Object.fromEntries(assoc.aiDriver.map((d) => [d, driverEntries()])), 'driver:ai-population': driverEntries(), 'driver:defaults': driverEntries() };

/** The long race's view at `frame` with the profiles (pooled setting), the three basis sessions and `outputs`. */
const viewAt = (frame: number, outputs: ReadonlyMap<string, unknown> = new Map()): EngineView => {
  const v = race.viewAt(frame, { outputs });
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

describe('incident-rates budgets', () => {
  for (const id of [RETIREMENT, BIG_MISTAKE, BIG_MISTAKE_SIZE, SIZE_SPREAD]) {
    it(`budget: round:${id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const e: Estimator<unknown> = estimatorOf(INCIDENT_RATES_ESTIMATORS, id);
      const view = viewAt(race.framesOfLap(70)[0] as number);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[incident-rates budget] round:${id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 300_000);

    it(`budget: refined:${id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const e: Estimator<unknown> = estimatorOf(INCIDENT_RATES_ESTIMATORS, id);
      const spec = INCIDENT_RATES_LIVE[id] as Parameters<typeof refinedCalculator>[1];
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(e).compute(viewAt(frames[0] as number));
      // F6's output at each frame, computed before the timer (the scheduler hands it on)
      const views = frames.map((f) => {
        const plain = viewAt(f);
        const mistakes = mistakesCalculator.output(mistakesCalculator.init(plain), plain);
        return viewAt(f, new Map<string, unknown>([[roundId(id), roundOut], ['mistakes', mistakes]]));
      });
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, spec);
      const ms = bestPasses(calc, viewAt((frames[0] as number) - 1, new Map([[roundId(id), roundOut]])), views, PASSES) / views.length;
      console.info(`[incident-rates budget] refined:${id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 300_000);
  }
});
