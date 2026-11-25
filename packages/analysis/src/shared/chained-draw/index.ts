// The two-layer Monte Carlo draw (race model Plan 2 Task C7; math §8.1, §12; R39, R45; C2, C39, C41): per simulated race,
// first the learned values (own spreads, sensitivities, blocks jointly), then each kind-1 level from its posterior given
// those draws. Test-phase stub: types only; the implement phase fills it.
import type { ChainedValue, Known, LevelDraw, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, Rng } from '@pitwall/engine/readers';

/** What one race's draw reads: the learned values in chain order, then the levels (math §12). */
export type ChainedInput = { values: ChainedValue[]; levels: LevelDraw[] };

/**
 * The draw's inputs from the view: the run snapshot's values of the profiles the roles name and every value any of them
 * reads (population values included), at the race's setting (`valueAt`, τs through `tausAt`), in chain order; the levels
 * from each estimator's refined output (`refined:<id>`): `levels` for this session (`'live'`), `nextLevels` for the next
 * one (`'next'`, the planning pass; review P3). A unit calling it declares `refinedId(e)` of each estimator in its reads.
 */
export function chainedInput(_view: DeepReadonly<EngineView>, _estimators: readonly Estimator<unknown>[], _target: 'live' | 'next' = 'live'): Known<ChainedInput> {
  throw new Error('chainedInput: not implemented (C7 test phase)');
}

/** The refs `drawRace`'s array holds, in its order: every value's ref, then every level's ref that names no value. */
export function drawnRefs(_input: ChainedInput): ValueRef[] {
  throw new Error('drawnRefs: not implemented (C7 test phase)');
}

/** One race's values (math §12): per ref of `drawnRefs(input)`, its drawn value, plus its level's draw where it has one. */
export function drawRace(_input: ChainedInput, _rng: Rng): Float64Array {
  throw new Error('drawRace: not implemented (C7 test phase)');
}
