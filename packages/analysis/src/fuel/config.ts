// Defaults of `fuel` (race model Plan 2 E14; C47): the measuring knobs its estimators read through `ctx.config`.
import { defineConfig } from '@pitwall/engine/readers';
import { FIELD_WINDOW_DEFAULT_MS } from '../shared/field-reference/index.ts';

export const FUEL_CONFIG = defineConfig('fuel', {
  /**
   * The race-clock window, in ms, around a driver's lap whose other laps form its field reference (`fieldReference`,
   * R42: "a few minutes"). Source: the shared default (`FIELD_WINDOW_DEFAULT_MS`).
   */
  fieldWindowMs: FIELD_WINDOW_DEFAULT_MS,
});
