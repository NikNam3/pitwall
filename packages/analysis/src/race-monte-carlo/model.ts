// One drawn race model per scenario (simulator switch Task C; math §12; reviews A13, A24; C2, C43, C50): the scenario's
// two-layer draw of the learned values (`drawRace` over `start.profileDraws`, from the `PURPOSE.profiles` sub-stream of
// race index `scenario` under base seed `base`), built into a `RaceModel` by the one builder (`raceModelOf` over
// `drawnModelValues(start.points, …)`, `start.roles`, `start.context`), common to every candidate policy of the
// scenario; `start.model` with `drawn: false` when `start.profileDraws` is absent, the drawn model is unknown, or it lacks
// a car the point model holds (a drawn value unknown, C3; simulator switch IMX Q-A a: as the point path, where a running
// car without a model leaves the starting point unknown).
import type { RaceModel, StartingPoint } from '@pitwall/domain';
import { profileRng } from '../race-forecast/draws.ts';
import { drawnRefs, drawRace } from '../shared/chained-draw/index.ts';
import { drawnModelValues } from '../shared/model-values/index.ts';
import { raceModelOf } from '../shared/race-model/index.ts';

/** Scenario `scenario`'s race model under base seed `base`, and whether it is a drawn one (false: the point model). */
export function scenarioModel(start: StartingPoint, base: number, scenario: number): { model: RaceModel; drawn: boolean } {
  const point = start.model;
  if (point === undefined) throw new Error('scenarioModel: a starting point without a race model');
  const { profileDraws, points, roles, context } = start;
  if (profileDraws === undefined || points === undefined || roles === undefined || context === undefined) return { model: point, drawn: false };
  const draw = drawRace(profileDraws, profileRng(base, scenario));
  const model = raceModelOf(drawnModelValues(points, drawnRefs(profileDraws), draw), roles, context);
  if (!model.known) return { model: point, drawn: false };
  const complete = point.cars.every((car, k) => car === null || model.value.cars[k] !== null);
  return complete ? { model: model.value, drawn: true } : { model: point, drawn: false };
}
