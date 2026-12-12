// `race-hazard`'s lobby factor (SP4.3b spec §5.2; simulator switch Task H round 2; C3, C43, C47): the one owner of the
// factor the lobby's safety-car setting puts on every SC and VSC start chance. The unit's as-of form and the race
// model's context both read it here.
import { known, unknown, type Known } from '@pitwall/domain';
import { asOfNow, type AsOfView, type EngineView } from '@pitwall/engine/readers';
import { RACE_HAZARD_CONFIG } from './config.ts';

/**
 * The lobby's factor on the hazard's start chances: the received setting (an as-of view's `fixed.safetyCar`, a live
 * view's session settings) mapped through `RACE_HAZARD_CONFIG.read(view)` (C47): off 0, reduced `reducedFactor`,
 * standard 1, increased `increasedFactor`; a setting not received → `unknown('notReceived')` (C3).
 */
export function lobbyFactorAt(view: AsOfView | EngineView): Known<number> {
  const asOf: AsOfView = 'fixed' in view ? view : asOfNow(view);
  const lobby = asOf.fixed.safetyCar ?? unknown('notReceived');
  if (!lobby.known) return unknown('notReceived');
  const config = RACE_HAZARD_CONFIG.read(view);
  const factor = { off: 0, reduced: config.reducedFactor, standard: 1, increased: config.increasedFactor }[lobby.value];
  return known(factor, lobby.at);
}
