// `race-hazard`'s lobby factor (SP4.3b spec §5.2; simulator switch Task H round 2; C3, C43, C47): the one owner of the
// factor the lobby's safety-car setting puts on every SC and VSC start chance. Type-only stub of the test phase: the
// implement phase replaces the declaration below with its body.
import type { Known } from '@pitwall/domain';
import type { AsOfView, EngineView } from '@pitwall/engine/readers';

/**
 * The lobby's factor on the hazard's start chances: the received setting (an as-of view's `fixed.safetyCar`, a live
 * view's session settings) mapped through `RACE_HAZARD_CONFIG.read(view)` (C47): off 0, reduced `reducedFactor`,
 * standard 1, increased `increasedFactor`; a setting not received → `unknown('notReceived')` (C3).
 */
export declare function lobbyFactorAt(view: AsOfView | EngineView): Known<number>;
