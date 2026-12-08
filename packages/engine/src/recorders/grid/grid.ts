// The grid recorder (contract C10, C11, C26, C29; race model run5 revision §2.1, R82): a step-3 recorder appending one
// `GridRecord` per car of a race to `grid` at lights out, the frame the race's `racing` span opens on from its start
// lights (`race-start.ts`'s `raceStartStep`; not a red flag's standing restart), holding the car's grid slot from the
// live state. Supervisor pre-step: registered in step 3's list (`step/step.ts`), it records nothing yet; FIXRUN5's
// worker writes its body (and its own open state) and its tests.
import type { Recorder } from '../../step/types.ts';

/** The grid recorder's own open state (C10): none yet (FIXRUN5's worker gives it its race-start mark). */
export type GridOwn = null;

export const gridRecorder: Recorder<GridOwn> = {
  id: 'grid',
  init: () => null,
  apply: (_input, own) => own,
};
