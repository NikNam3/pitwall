// Defaults of `car-pace` (race model Plan 2 E7; C47): the measuring knobs its estimator reads through `ctx.config`.
import { defineConfig } from '@pitwall/engine/readers';
import { FIELD_WINDOW_DEFAULT_MS } from '../shared/field-reference/index.ts';

export const CAR_PACE_CONFIG = defineConfig('car-pace', {
  /**
   * The race-clock window, in ms, around a team's lap whose other laps form its field reference (`fieldReference`,
   * R42: "a few minutes"). Source: the shared default (`FIELD_WINDOW_DEFAULT_MS`).
   */
  fieldWindowMs: FIELD_WINDOW_DEFAULT_MS,
});
