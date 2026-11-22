// Defaults of `mistakes` (F6, C47): its measuring knobs.
import { defineConfig } from '@pitwall/engine/readers';

export const MISTAKES_CONFIG = defineConfig('mistakes', {
  /** Behind another car within this at a mini-sector's start (its gap at that boundary), the segment is traffic. Source: race-model plan F6. */
  trafficGapMs: 1000,
  /** A loss over this is big. Source: race-model plan F6. */
  bigLossMs: 5000,
});
