// The run5 retirement's one-time migration (run5 revision §2.5; C62a): the profile validator rejects an undeclared key
// and marks the whole file broken (`validate.ts`), so before the store loads, every profile file drops the retired keys
// (`tyre-pace.lapNoiseMs`, `wear-factors.lapNoise`, `fuel.burnFactor.noise`, `pit-stop.stopMs`, `pit-stop.noiseMs`) and
// every key generated from them (their τs, between spreads, per-setting copies), from its learned values and its
// overrides, keeping the file as it was beside it (`<file>.bak-<date>`, the default-workbooks pattern).
// FIXRUN5 test phase: a stub, implemented in the implement phase.
import type { EntryKey } from '@pitwall/domain';

/** One file the migration rewrote: its path, its backup's path and the keys it dropped. */
export type RetiredKeysMigrated = { path: string; backup: string; dropped: EntryKey[] };

/** Whether `key` is a retired key or a key generated from one (`<key>.…`, `<key>#…`). */
export const isRetiredKey = (_key: EntryKey): boolean => {
  throw new Error('isRetiredKey: not implemented (FIXRUN5 implement phase)');
};

/**
 * Drops every retired key from every profile file under `<dataDir>/profiles/` (values and overrides); a file holding
 * one is kept first as `<file>.bak-<date>`; a file holding none, or no valid JSON, is left as it is. Returns the files
 * rewritten.
 */
export const migrateRetiredKeys = (_dataDir: string, _date: string): RetiredKeysMigrated[] => {
  throw new Error('migrateRetiredKeys: not implemented (FIXRUN5 implement phase)');
};
