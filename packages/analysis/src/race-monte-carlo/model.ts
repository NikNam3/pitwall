// One drawn race model per scenario (simulator switch Task C; math §12; reviews A13, A24; C2, C43, C50): the scenario's
// two-layer draw of the learned values (`drawRace` over `start.profileDraws`, from the `PURPOSE.profiles` sub-stream of
// race index `scenario` under base seed `base`), built into a `RaceModel` by the one builder (`raceModelOf` over
// `drawnModelValues(start.points, …)`, `start.roles`, `start.context`), common to every candidate policy of the
// scenario; `start.model` with `drawn: false` when `start.profileDraws` is absent or the drawn model is unknown.
// Type-only stub of the test phase: the implement phase replaces the declaration below with its body.
import type { RaceModel, StartingPoint } from '@pitwall/domain';

/** Scenario `scenario`'s race model under base seed `base`, and whether it is a drawn one (false: the point model). */
export declare function scenarioModel(start: StartingPoint, base: number, scenario: number): { model: RaceModel; drawn: boolean };
