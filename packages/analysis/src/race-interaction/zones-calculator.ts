// `race-interaction-zones` (race model Plan 2 E17 round 2; ruling Q1 (a); C31, C41, C43): an incremental calculator of
// the unit's held braking zones, an accumulator folding the projection's crossings and laps into held-zone rows
// (`init` = from scratch, rebuilt on `rewound`), fed to both refined calculators through M8's `liveFrom`. A stub of the
// test phase: no fold yet (the implement phase builds it).
import type { CalculatorId, IncrementalCalculator } from '@pitwall/engine/readers';

/** The calculator id. */
export const RACE_INTERACTION_ZONES: CalculatorId = 'race-interaction-zones';

const notYet = (): never => {
  throw new Error('race-interaction-zones: not implemented (E17 round 2, test phase)');
};

/** The held-zones calculator (stub). */
export const raceInteractionZonesCalculator: IncrementalCalculator<unknown, unknown> = {
  id: RACE_INTERACTION_ZONES,
  kind: 'incremental',
  reads: [],
  cadence: 'frame',
  init: notYet,
  update: notYet,
  output: notYet,
};
