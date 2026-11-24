// The pass curve on the profiles (race model Plan 2, task C5; C39, C43, C62a): a pair's curve from the refined values of
// `race-interaction`'s entries (its `race-interaction-refined` aggregate). The unit does not call it yet; Plan 3 does.
// Test phase: type-only stub, implemented in the implement phase.
import type { CarId, Known, PassCurve } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';

/** The two cars of a pass: the follower attacks the car directly ahead of it, the leader. */
export type PassPair = { follower: CarId; leader: CarId };

/**
 * The pair's pass curve: level = −passDifficulty (the track's) + racecraft (the follower's driver role now); slope, cap,
 * wet and DRS factors from the effective config. Unknown when the refined output is unknown or a role's profile holds no
 * value (C3).
 */
export declare function passCurveFromProfiles(view: EngineView, pair: PassPair): Known<PassCurve>;
