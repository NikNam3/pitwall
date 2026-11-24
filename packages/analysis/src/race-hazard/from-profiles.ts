// `race-hazard` on profiles (race model, Plan 2 task C4; C39, C43, C62a): the remaining race's SC and VSC chances per lap
// from `race-hazard-refined`'s refined rates, the track file's lap-1 and by-fraction shape normalised to them, and the
// durations from the refined `scLaps` / `vscLaps`. The unit does not call it yet (Plan 3 switches it).
//
// Test phase: a type-only stub so the test file typechecks; the implement phase replaces it.
import type { RaceHazard } from '@pitwall/domain';
import type { AsOfView } from '@pitwall/engine/readers';

/** The remaining race's hazard as of `view`'s frame, on the refined values of the track role's profile. */
export declare function raceHazardFromProfiles(view: AsOfView): RaceHazard;
