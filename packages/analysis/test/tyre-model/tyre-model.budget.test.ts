// `tyre-model`'s budget (SP4.3c spec §7, plan Task 12 row 13; simulator switch Task G, review A13): a quick calculator
// (no accumulator, C31) stays within the feed pipeline's frame budget (2 ms per frame,
// `apps/bridge/test/pipeline/feed-pipeline.budget.test.ts`) on the long-race builder (70 laps, 20 cars) at lap 70, where
// the projection is largest, on a snapshot-sized view: the empty run snapshot of the 20-car race (every role profile,
// every key, `withDeclaredProfiles`) and the refined outputs over it, as the scheduler hands them over. Every car carries
// a full allocation of 13 sets in the live state and in its laps' records, as the game sends them. Per frame the
// scheduler runs `tyre-model` on `tyre-model-fit`'s output (its 1 Hz run, ruling R53), so the fit's output is seeded. The
// supervisor states the measured value, on an idle machine, in the run log.
import type { CarState, LapRecord, TyreSet } from '@pitwall/domain';
import { known } from '@pitwall/domain';
import { asOfNow, type EngineView, type Projection } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { degradationCalculator } from '../../src/degradation/calculator.ts';
import { DEGRADATION } from '../../src/degradation/index.ts';
import { pointValuesOf, rolesOf } from '../../src/shared/model-values/index.ts';
import { trackWetnessCalculator } from '../../src/track-wetness/calculator.ts';
import { TRACK_WETNESS } from '../../src/track-wetness/index.ts';
import { TYRE_MODEL, TYRE_MODEL_FIT, tyreModelCalculator, tyreModelFitCalculator } from '../../src/tyre-model/index.ts';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { declaredModelOf, onModel, tyreSet, type DeclaredModel } from './support.ts';

/** Warm passes per frame; the best of them counts (docs/testing.md 6). */
const PASSES = 25;
/** The feed pipeline's whole frame budget (ms per frame): `tyre-model` runs within it. */
const BUDGET_MS = 2;

/** A full allocation: the fitted set, then 4 soft, 4 medium, 3 hard and an inter (some used). */
const allocation = (fittedSoft: boolean): TyreSet[] => [
  tyreSet(fittedSoft ? 'soft' : 'medium', { fitted: true, wearPct: 30, lapDeltaMs: 0 }),
  ...Array.from({ length: 4 }, (_, i) => tyreSet('soft', { wearPct: i === 0 ? 20 : 0, lapDeltaMs: -600 })),
  ...Array.from({ length: 4 }, (_, i) => tyreSet('medium', { wearPct: i === 0 ? 12 : 0, lapDeltaMs: -900 })),
  ...Array.from({ length: 3 }, () => tyreSet('hard', { usableLifeLaps: 40, lapDeltaMs: -300 })),
  tyreSet('inter', { lapDeltaMs: 4_000 }),
];

/** The long race's view at `frame` with every car's sets and every lap's sets and carcass means. */
function withSets(view: EngineView): EngineView {
  const cars = (view.live.cars as unknown as CarState[]).map((c) => ({ ...c, tyres: { ...c.tyres, sets: known({ sets: allocation(c.tyres.visualCompound === 'soft'), fittedIdx: 0 }, 0) } }));
  const laps = (view.history.laps as unknown as LapRecord[]).map((l) => ({
    ...l,
    tyreSets: known(allocation(l.visualCompound === 'soft'), l.completedAt),
    carcassMeanC: { fl: known(90, l.completedAt), fr: known(91, l.completedAt), rl: known(92, l.completedAt), rr: known(93, l.completedAt) },
  }));
  return { ...view, live: { ...view.live, cars }, history: { ...(view.history as Projection), laps } };
}

describe('tyre-model budget', () => {
  it(`long-race budget on a snapshot-sized view: within ${BUDGET_MS} ms per frame at lap 70 (A13)`, () => {
    const race = longRace();
    let model: DeclaredModel | undefined;
    const views = race.framesOfLap(70).slice(0, 11).map((frame) => {
      const own = withSets(race.viewAt(frame));
      model ??= declaredModelOf(own);
      const view = onModel(own, model);
      const outputs = new Map<string, unknown>(view.outputs);
      outputs.set(DEGRADATION, degradationCalculator.compute({ ...view, outputs }));
      outputs.set(TRACK_WETNESS, trackWetnessCalculator.compute({ ...view, outputs }));
      outputs.set(TYRE_MODEL_FIT, tyreModelFitCalculator.compute({ ...view, outputs }));
      return { ...view, outputs };
    });
    expect(views.length).toBeGreaterThan(5);
    // snapshot-sized: the 20 cars' role profiles and every population profile, every key the race model reads
    const first = asOfNow(views[0] as EngineView);
    const roles = rolesOf(first);
    expect(roles.known && roles.value.cars.filter((c) => c !== null)).toHaveLength(20);
    const points = roles.known ? pointValuesOf(first, roles.value, 'live') : roles;
    expect(points.known && Object.keys(points.value).length).toBeGreaterThan(1000);
    for (const view of views) tyreModelCalculator.compute(view); // warm
    const best = views.map((view) => {
      let ms = Infinity;
      for (let k = 0; k < PASSES; k++) {
        const start = performance.now();
        tyreModelCalculator.compute(view);
        ms = Math.min(ms, performance.now() - start);
      }
      return ms;
    });
    const median = [...best].sort((a, b) => a - b)[best.length >> 1]!;
    console.info(`[tyre-model budget] median best ${median.toFixed(3)} ms per frame (target ≤ ${BUDGET_MS} ms)`);
    expect(median, `${TYRE_MODEL}: median best ms per frame`).toBeLessThanOrEqual(BUDGET_MS);
  });
});
