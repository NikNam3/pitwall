// Type-only stub of the F6 test phase: the implement phase replaces it with `defineConfig('mistakes', ...)`.
import type { ConfigKey } from '@pitwall/engine/readers';

/** `trafficGapMs`: behind another car within this at a segment's start is traffic (1000); `bigLossMs`: a loss over this is big (5000). */
export declare const MISTAKES_CONFIG: ConfigKey<{ trafficGapMs: number; bigLossMs: number }>;
