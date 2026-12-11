// The refined and round calculators as of a frame (simulator switch Task Q; user B1 a; reviews N3, N4; C31, C33, C39,
// C41, C62, C62a, C62c). Type-only stub of the test phase: the implement phase defines these.
import type { AsOfUnit, CalculatorId, Dependency } from '@pitwall/engine/readers';

/**
 * Every refined, round and aggregate calculator the race model reads and the three `liveFrom` units (`mistakes`,
 * `wear-factors-live`, `race-interaction-zones`), as as-of units (`{ id, reads, asOf }`, as `FORECAST_UNITS`), in
 * dependency order; each as-of form shares its live calculator's computation and equals its output at the frame.
 */
export declare const REFINED_AS_OF: readonly AsOfUnit[];

/** The frame-independent ones of `REFINED_AS_OF`: the round outputs (computed once per run snapshot and basis). */
export declare const ROUND_AS_OF: readonly CalculatorId[];

/** Every list, span machine and output `REFINED_AS_OF`'s units read. */
export declare const refinedAsOfReads: Dependency[];
