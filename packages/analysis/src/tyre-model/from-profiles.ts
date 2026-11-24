// `tyre-model`'s path on the race model's profiles (race model Plan 2 C3; math §2.2; R31): a car's wear rate on an actual
// compound from the refined values of `wear-factors` and `wear-terms` (their unit aggregates, C43), per role through
// `profileFor` (C39). The unit does not call it yet; Plan 3 switches it. Test phase: a type-only stub (C82).
import type { CarId, Known } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';

/**
 * The wear rate of `car` on actual compound `compound` (game id: 16–22, 7, 8) in % per lap, in the mean of the four
 * corners: 70 / usableLife × tyre factor × the track's correction of the compound × the driver role's factor ×
 * neutralised term, formed in logs; `sd` its spread in % per lap from the chain covariance of those values.
 */
export declare function wearRateFromProfiles(view: EngineView, car: CarId, compound: number): Known<{ ratePct: number; sd: number }>;
