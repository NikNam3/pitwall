// E2's speed targets (race model Plan 2, Global constraints "Speed targets"): each `pit-loss` estimator's refined
// calculator ≤ 2 ms per pass (the mean over lap 70 of the long-race builder, 70 laps × 20 cars with its 20 stops and
// every car's crossings, three full basis sessions loaded) and its round calculator ≤ 150 ms per run (three full basis
// sessions). Each figure is the best of several warm passes, so machine load cannot flake it (docs/testing.md 6). The
// timer is in this test only.
import { known, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { EngineView, StoredSession } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { refinedCalculator, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { bestPasses } from '../shared/refine/budget-passes.ts';
import { basisOf, learned, stored } from '../shared/refine/support.ts';
import { CONDITIONS, estimatorOf, IN_LAP_SHARE, IN_LAP_SHARE_NOISE, LANE_LOSS, LANE_NOISE, LANE_NOISE_KEY, laneKey, populationValues, SHARE_KEY, SHARE_NOISE_KEY } from './support.ts';

const PASSES = 5;
/** At most 2 ms per pass of a refined calculator (Global constraints). */
const REFINED_MS = 2;
/** At most 150 ms per run of a round calculator (Global constraints). */
const ROUND_MS = 150;

const race = longRace();
const final = race.viewAt(race.lastFrame).history;
const cars = Array.from({ length: 20 }, (_, c) => c);
const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 16: 'tyre:16', 17: 'tyre:17' }, aiDriver: cars.map((c) => `driver:ai:${c + 1}`), humanDriver: cars.map(() => null) };

/** A full basis race: the long race's whole projection as a stored session. */
const fullRace = (uid: string): StoredSession => {
  const s = stored({ uid, kind: 'race', laps: [], association: assoc });
  return { ...s, projection: { ...final, spans: { ...final.spans, ...s.projection.spans } } as StoredSession['projection'] };
};
const BASIS = basisOf([fullRace('r1'), fullRace('r2'), fullRace('r3')]);

const tau = (key: EntryKey, round: number, session: number): Record<EntryKey, ProfileValue> => ({ [`${key}.tauRound`]: learned(round, 0), [`${key}.tauSession`]: learned(session, 0) });
const VALUES: Record<ProfileId, Record<EntryKey, ProfileValue>> = {
  'track:3': {
    ...Object.assign({}, ...CONDITIONS.map((c) => ({ [laneKey(c)]: learned(17_000, 1000), ...tau(laneKey(c), 300, 200) }))),
    [SHARE_KEY]: learned(0.4, 0.05),
    ...tau(SHARE_KEY, 0.03, 0.02),
    [SHARE_NOISE_KEY]: learned(0.03, 0.005),
    ...tau(SHARE_NOISE_KEY, 0.2, 0.1),
    // the lane loss's cutoff and variance read the track's lane noise (run5 revision §2.4; ported from σ_stop, retired)
    [LANE_NOISE_KEY]: learned(300, 60),
    ...tau(LANE_NOISE_KEY, 0.2, 0.1),
  },
  'track:population': {
    ...Object.assign({}, ...CONDITIONS.map((c) => populationValues(LANE_LOSS(c), { value: 17_000, spread: 3000 }))),
    ...populationValues(IN_LAP_SHARE, { value: 0.4, spread: 0.2 }),
    ...populationValues(IN_LAP_SHARE_NOISE),
    ...populationValues(LANE_NOISE),
  },
};

/** The long race's view at `frame` with the profiles and the three basis races. */
const viewAt = (frame: number, outputs?: ReadonlyMap<string, unknown>): EngineView => {
  const v = race.viewAt(frame, outputs === undefined ? {} : { outputs });
  return { ...v, basis: BASIS, profiles: known({ snapshot: 'S', association: assoc, values: VALUES }, 0) };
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

describe('pit-loss refinement budgets', () => {
  for (const id of [...CONDITIONS.map(LANE_LOSS), IN_LAP_SHARE_NOISE, IN_LAP_SHARE]) {
    it(`budget: round:${id}, three full basis races, at most ${ROUND_MS} ms per run`, () => {
      const e = estimatorOf(id);
      const view = viewAt(race.framesOfLap(70)[0]!);
      const calc = roundCalculator(e);
      const ms = best(() => calc.compute(view));
      console.info(`[pit-loss budget] round:${id}: ${ms.toFixed(2)} ms per run (target ${ROUND_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(ROUND_MS);
    }, 120_000);

    it(`budget: refined:${id} over lap 70 of the long race, at most ${REFINED_MS} ms per pass`, () => {
      const e = estimatorOf(id);
      const frames = race.framesOfLap(70);
      const roundOut = roundCalculator(e).compute(viewAt(frames[0]!));
      const views = frames.map((f) => viewAt(f, new Map([[roundId(id), roundOut]])));
      expect(views.length).toBeGreaterThan(0);
      const calc = refinedCalculator(e, { live: ['pitStops', 'miniSectors'] });
      const ms = bestPasses(calc, viewAt(frames[0]! - 1, new Map([[roundId(id), roundOut]])), views, PASSES) / views.length;
      console.info(`[pit-loss budget] refined:${id}: ${ms.toFixed(3)} ms per pass (target ${REFINED_MS} ms)`);
      expect(ms).toBeLessThanOrEqual(REFINED_MS);
    }, 120_000);
  }
});
