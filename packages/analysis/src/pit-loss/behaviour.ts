// What `pit-loss` does per situation (contract C14, C43, C44): one row per kind of every sub-machine it reads. The
// machine decided the weekend phase; the calculator and the priors aggregate only look up its row. Spec 4.3 names no
// phase: the rows follow degradation's, `none` (a time trial or an unknown session type) computing as practice. Its
// estimators' live path (race model E2) reads the car-activity-race spans: only a box stop's span is a stop's box
// (L1's `stopClasses`: its double stacks; F7: where the box lies against the timing line).
import { carActivityRaceSpans, type WeekendPhase } from '@pitwall/domain';
import { lapPhaseRowOf, RACE_LAP_PHASE_ROWS } from '../lap-classes/index.ts';
import type { BehaviourTable } from '../shared/behaviour.ts';

/** What a situation says about a session's stops. */
export type PitLossEffect = {
  /** The weekend phase is the race: lap 1 is no reference lap (`lap-classes`). In practice, qualifying and `none` it is. */
  isRace?: boolean;
  /** A car-activity-race kind whose spans are box stops (the estimators' statistic). */
  boxStop?: boolean;
};

const STOP: PitLossEffect = { boxStop: true };
const NONE: PitLossEffect = { boxStop: false };

export const PIT_LOSS_BEHAVIOUR: BehaviourTable<PitLossEffect> = {
  'weekend-phase': RACE_LAP_PHASE_ROWS,
  [carActivityRaceSpans.machine]: {
    racingLap: NONE,
    inLap: NONE,
    boxStop: STOP,
    servingPenalty: NONE,
    outLap: NONE,
    finished: NONE,
    coolDown: NONE,
    notCompeting: NONE,
  },
};

/** The weekend-phase row of `phase`: a pending phase has no span yet and reads as the race (C14, `lapPhaseRowOf`). */
export const phaseRow = (phase: WeekendPhase['kind']): PitLossEffect => lapPhaseRowOf(RACE_LAP_PHASE_ROWS, phase);
