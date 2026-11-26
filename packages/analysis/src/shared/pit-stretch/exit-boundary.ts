// A stop's pit-exit boundary (race model Plan 2 Task X1, round 2 ruling Q1 b; design §8; C3, C25, C26): the out-lap's
// first mini-sector boundary after pit exit, as a fraction of the lap from the timing line (segment k's boundary lies at
// k / MINI_SECTORS of the lap, domain `MiniSectorCrossing`). Of the out-lap's current crossings (C25) in time order, the
// first after one the car's pit-lane or garage span covers (`pitAwayCoverage`, the projection's coverage, C26); unknown
// when no crossing of the out-lap lies in the lane, or none after it (C3: never a stand-in).
//
// TEST PHASE: type-only declarations; the implement phase writes the body.
import type { Known, PitStopRecord } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource } from '@pitwall/engine/readers';

/**
 * The out-lap's (`stop.lap + 1`) first mini-sector boundary after pit exit, as a fraction of the lap from the timing
 * line; unknown when no crossing locates it.
 */
export declare function pitExitBoundaryOf(source: MembershipSource, stop: DeepReadonly<Pick<PitStopRecord, 'carId' | 'lap'>>): Known<number>;
