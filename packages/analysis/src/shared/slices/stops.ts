// The classes of a session's pit stops (race model R41, R41a, R52; math §2.4; review I7): stop time and lane loss learn
// from routine stops only; repairs teach `pit-stop.repairMs`, double stacks `pit-stop.releaseGapMs`; unclassified stops
// teach nothing.
import type { CarId, Ms, PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource } from '@pitwall/engine/readers';

/** Two cars of one team in the box at once: `second` = the later arrival; box times from the `boxStop` spans (race clock, C35). */
export type DoubleStack = { first: DeepReadonly<PitStopRecord>; second: DeepReadonly<PitStopRecord>; firstBoxExit: Ms; secondBoxArrival: Ms; secondBoxExit: Ms };

/** A session's stops by class. */
export type StopClasses = {
  routine: PitStopRecord[];
  penalty: PitStopRecord[];
  repair: PitStopRecord[];
  doubleStacks: DoubleStack[];
  /** Teaches nothing (math §2.4, R52; review I7). */
  unclassified: PitStopRecord[];
};

/**
 * penalty: `penaltyServed`; repair: front-wing damage at the in-lap's end, none at the out-lap's end
 * (`LapRecord.damageAtEnd`); a stop whose damage is `unknown('realism')` (a rival's hidden bodywork): the hidden value is
 * skipped (C8) and the stop counts as routine (R52); a stop with damage unknown for any other reason: `unclassified`,
 * never `repair`; a double stack: two cars of one team whose `boxStop` spans (car-activity-race) overlap, the second =
 * the later arrival; routine = every other stop. Box times from the spans (race clock, C35).
 */
export function stopClasses(_source: MembershipSource, _teamOf: (car: CarId) => number | null): StopClasses {
  throw new Error('L1');
}
