// `driver-noise`'s path on the race model's profiles (race model Plan 2 C6; math §2.7): a car's imperfection (its
// small-mistake distribution's scale and shape, its big-mistake rate and size, its retirement rate per lap) from the
// refined values of `imperfection` and `incident-rates` (their unit aggregates, C43), for the car's driver role through
// `profileFor` (C39). The unit does not call it yet; Plan 3 switches it. Test phase: a type-only stub (C82).
import type { CarId, CarImperfection, Known } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';

/**
 * Car `car`'s imperfection for its driver role now, from `imperfection-refined` and `incident-rates-refined`, the rates at
 * this session's race-length setting (`valueAt`; 'unknown' reads the pooled keys, R68). Every refined value already
 * carries its levels: nothing is added, nothing shrunk.
 */
export declare function imperfectionFromProfiles(view: EngineView, car: CarId): Known<CarImperfection>;
