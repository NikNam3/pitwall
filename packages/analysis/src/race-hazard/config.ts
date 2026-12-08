// Defaults of `race-hazard` (SP4.3b spec §5.2, §11.1).
import { defineConfig } from '@pitwall/engine/readers';

export const RACE_HAZARD_CONFIG = defineConfig('race-hazard', {
  /** The lobby's "Reduced" SC setting multiplies every start chance by this. Source: pitwall estimate (spec §5.2). */
  reducedFactor: 0.5,
  /** The lobby's "Increased" SC setting multiplies every start chance by this. Source: pitwall estimate (spec §5.2). */
  increasedFactor: 1.5,
  /**
   * R83's queue lap (run5 revision §2.2; C47, a measuring knob, never the estimate): a fully SC lap is a queue lap when
   * the car's gap to the car ahead is at most this at both ends of the lap (and changed by at most
   * `scQueueMaxGapChangeMs` over it); a lap with no car ahead (the queue's leader) is one. 3000 ms is the top of
   * `race-hazard.scQueueGapMs`'s range, so the knob never cuts a queue gap the entry admits. Source: pitwall estimate
   * (neutral).
   */
  scQueueMaxGapMs: 3000,
  /**
   * R83's queue lap: the most the car's gap to the car ahead may change over a fully SC lap that is a queue lap. A car
   * closing up at the delta pace closes seconds per lap; a queued car's gap drifts by a few hundred ms. Source: pitwall
   * estimate (neutral).
   */
  scQueueMaxGapChangeMs: 500,
});
