// A snapshot-sized starting point (simulator switch Task C; review A13; math §12; C84): the field's geometry built by
// hand (`start.ts`) and its race model from a 20-car race on the empty run snapshot (`withDeclaredProfiles`: every key
// its declared default, R92), as `forecast-field` fills them (Task D): the point values of every role profile and key
// (`pointValuesOf`), the roles, the build context, the point model (`raceModelOf` over the points) and the two-layer
// draw's inputs (`chainedInput` over every model estimator). Task B's builder support (`../shared/race-model/support.ts`)
// gives the race; no profile file, no data dir.
import { NOISE_COMPOUNDS, type NoiseCompound, type StartingPoint } from '@pitwall/domain';
import { chainedInput } from '../../src/shared/chained-draw/index.ts';
import { MODEL_ESTIMATORS, modelValuesOf } from '../../src/shared/model-values/index.ts';
import { raceModelOf } from '../../src/shared/race-model/index.ts';
import { CARS, contextOf, declaredRace, known$ } from '../shared/race-model/support.ts';
import { PACE_MS, startingPoint, type CarSpec } from './start.ts';

/** The dry compounds the geometry's cars run (the model holds every compound). */
const DRY: readonly NoiseCompound[] = ['soft', 'medium', 'hard'];

/**
 * A 20-car field from lap `lap` to `lapsTotal` (`cars`: per slot its geometry, by default 1.5 s apart on its dry
 * compound), with the snapshot-sized race model and the draw's inputs.
 */
export function snapshotStart(o: { lap?: number; lapsTotal?: number; cars?: (slot: number) => CarSpec; ours?: number[] } = {}): StartingPoint {
  const lapsTotal = o.lapsTotal ?? 50;
  const { view, asOf, roles, points } = declaredRace();
  const context = contextOf(view, { lapsTotal });
  const model = known$(raceModelOf(modelValuesOf(points), roles, context), 'the point model');
  const profileDraws = known$(chainedInput(asOf, MODEL_ESTIMATORS, 'live'), 'the draw\'s inputs');
  const geometry = startingPoint({
    lap: o.lap ?? 1,
    lapsTotal,
    cars: Array.from({ length: CARS }, (_, slot) => ({ gapMs: 1_500 * slot, paceMs: PACE_MS, compound: DRY[slot % DRY.length] as NoiseCompound, ...o.cars?.(slot) })),
    ours: o.ours ?? [0, 1],
  });
  return { ...geometry, model, points, roles, context, profileDraws };
}

/** Every compound of `NOISE_COMPOUNDS` (re-exported for the tests' loops). */
export const COMPOUNDS = NOISE_COMPOUNDS;
