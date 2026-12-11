// E17's speed targets (race model Plan 2, Global constraints "Speed targets"): each of `race-interaction`'s refined
// calculators ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis
// sessions loaded) and each round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its
// triggers). This session reaches each refined calculator through the held-zones calculator's output (`liveFrom`, E17
// round 2), folded frame by frame before the timer as the scheduler runs it. The track is Zandvoort's file (its braking zones), so the passes are measured as in a real race. Each
// figure is the best of several warm passes, so machine load cannot flake it (docs/testing.md 6). The timer is in this
// test only.
import { known, type OpenSpan, type ProfileValue, type Span } from '@pitwall/domain';
import type { BasisContext, EngineView, Estimator, ProfileValues, Projection, StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { zandvoortTrack } from '../../../../test-support/track.ts';
import { RACE_INTERACTION_ESTIMATORS, RACE_INTERACTION_LIVE } from '../../src/race-interaction/estimators.ts';
import { RACE_INTERACTION_ZONES, raceInteractionZonesCalculator } from '../../src/race-interaction/zones-calculator.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { fromScratch, learned } from '../shared/refine/support.ts';
import { DIFFICULTY_KEY, estimatorOf, PASS_DIFFICULTY, RACECRAFT, RACECRAFT_KEY } from './estimator-support.ts';

const PASSES = 5;
const REFINED_MS = 2;
const ROUND_MS = 150;

const race = longRace();
const track = known(zandvoortTrack(), 0);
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

const entriesOf = (key: string, v: number, total: number, round: number, session: number): Record<string, ProfileValue> => ({
  [key]: learned(v, total),
  [`${key}.tauRound`]: learned(round, 0),
  [`${key}.tauSession`]: learned(session, 0),
});
const driver = (): Record<string, ProfileValue> => entriesOf(RACECRAFT_KEY, 0, 0.2, 0.25, 0.3);
const VALUES: ProfileValues = {
  'track:3': entriesOf(DIFFICULTY_KEY, 2.6, 0.3, 0.3, 0.35),
  'track:population': entriesOf(DIFFICULTY_KEY, 2.6, 0.5, 0.3, 0.35),
  ...Object.fromEntries(assoc.aiDriver.map((d) => [d, driver()])),
  'driver:ai-population': driver(),
  'driver:defaults': driver(),
};

/** The long race's view at `frame` with the track file, the profiles (pooled setting), the three basis sessions and `outputs`. */
const viewAt = (frame: number, outputs: ReadonlyMap<string, unknown> = new Map()): EngineView => {
  const v = race.viewAt(frame, { outputs });
  const session = { ...v.live.session, settings: { ...v.live.session.settings, raceLength: 'unknown' as const } };
  return { ...v, track, live: { ...v.live, session }, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) } as EngineView;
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

/**
 * The held-zones calculator's output at each frame of lap 70 (E17 round 2, ruling Q1 (a)): initialised on the frame
 * before the lap, folding each frame's delta, as the scheduler runs it; computed before the timer (its own cost is a
 * fold of the frame's new entries, C31.1, counted in zones.work.test.ts).
 */
const zonesOfLap70 = ((): Map<number, unknown> => {
  const frames = race.framesOfLap(70);
  const z = raceInteractionZonesCalculator;
  let acc = z.init(viewAt((frames[0] as number) - 1));
  const out = new Map<number, unknown>();
  for (const f of frames) {
    const v = viewAt(f);
    acc = z.update(acc, v.delta, v);
    out.set(f, z.output(acc, v));
  }
  return out;
});
let zonesMemo: Map<number, unknown> | undefined;
const zonesAt = (frame: number): unknown => {
  zonesMemo ??= zonesOfLap70();
  if (!zonesMemo.has(frame)) throw new Error(`no zones output at frame ${frame}`);
  return zonesMemo.get(frame);
};

/**
 * The upstream outputs an estimator's calculators read at `frame` (a frame of lap 70): the held-zones calculator's
 * (`liveFrom`); racecraft also the pass difficulty's round and refined; computed before the timer.
 */
const upstreamAt = (id: string, frame: number): Map<string, unknown> => {
  const outputs = new Map<string, unknown>([[RACE_INTERACTION_ZONES, zonesAt(frame)]]);
  if (id !== RACECRAFT) return outputs;
  const up = estimatorOf(RACE_INTERACTION_ESTIMATORS, PASS_DIFFICULTY);
  outputs.set(roundId(PASS_DIFFICULTY), roundCalculator(up).compute(viewAt(frame, outputs)));
  outputs.set(refinedId(PASS_DIFFICULTY), fromScratch(refinedCalculator(up, RACE_INTERACTION_LIVE[PASS_DIFFICULTY] as Parameters<typeof refinedCalculator>[1]), viewAt(frame, outputs)));
  return outputs;
};

describe('race-interaction budgets', () => {
  for (const id of [PASS_DIFFICULTY, RACECRAFT]) {
    it(`budget: round:${id}, three full basis sessions, at most ${ROUND_MS} ms per run`, () => {
      const e: Estimator<unknown> = estimatorOf(RACE_INTERACTION_ESTIMATORS, id);
      const frame = race.framesOfLap(70)[0] as number;
      const view = viewAt(frame, upstreamAt(id, frame));
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[race-interaction budget] round:${id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 300_000);

    it(`budget: refined:${id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const e: Estimator<unknown> = estimatorOf(RACE_INTERACTION_ESTIMATORS, id);
      const spec = RACE_INTERACTION_LIVE[id] as Parameters<typeof refinedCalculator>[1];
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(e).compute(viewAt(frames[0] as number, upstreamAt(id, frames[0] as number)));
      const views = frames.map((f) => viewAt(f, new Map<string, unknown>([...upstreamAt(id, f), [roundId(id), roundOut]])));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, spec);
      const before = viewAt((frames[0] as number) - 1, new Map<string, unknown>([...upstreamAt(id, frames[0] as number), [roundId(id), roundOut]]));
      const ms = bestPasses(calc, before, views, PASSES) / views.length;
      console.info(`[race-interaction budget] refined:${id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 300_000);
  }
});
