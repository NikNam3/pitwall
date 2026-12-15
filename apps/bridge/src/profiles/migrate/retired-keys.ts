// The run5 retirement's one-time migration (run5 revision §2.5; C62a): the profile validator rejects an undeclared key
// and marks the whole file broken (`validate.ts`), so before the store loads, every profile file drops the retired keys
// (`tyre-pace.lapNoiseMs`, `wear-factors.lapNoise`, `fuel.burnFactor.noise`, `pit-stop.stopMs`, `pit-stop.noiseMs`;
// the simulator switch's `tyre-pace.lossPerPct`) and
// every key generated from them (their τs, between spreads, per-setting copies), from its learned values and its
// overrides, keeping the file as it was beside it (`<file>.bak-<date>`, the default-workbooks pattern). Called once at
// bridge start, before `ProfileStore.open` (serve, drivers); a file holding no retired key is never touched, so a second
// run does nothing.
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import type { EntryKey } from '@pitwall/domain';
import { findProfileFiles } from '../files.ts';

/** One file the migration rewrote: its path, its backup's path and the keys it dropped. */
export type RetiredKeysMigrated = { path: string; backup: string; dropped: EntryKey[] };

/** The retired keys (run5 revision §2.5; `tyre-pace.lossPerPct`: simulator switch Task G, the loss per % is the loss curve's slope, R80). */
const RETIRED: readonly EntryKey[] = ['tyre-pace.lapNoiseMs', 'wear-factors.lapNoise', 'fuel.burnFactor.noise', 'pit-stop.stopMs', 'pit-stop.noiseMs', 'tyre-pace.lossPerPct'];

/** Whether `key` is a retired key or a key generated from one (`<key>.…`, `<key>#…`). */
export const isRetiredKey = (key: EntryKey): boolean => RETIRED.some((r) => key === r || key.startsWith(`${r}.`) || key.startsWith(`${r}#`));

/** The first free backup path of `path` for `date`: `<path>.bak-<date>`, else `-2`, `-3`, … (an older backup is never overwritten). */
const backupPath = (path: string, date: string): string => {
  const base = `${path}.bak-${date}`;
  if (!existsSync(base)) return base;
  for (let n = 2; ; n++) if (!existsSync(`${base}-${n}`)) return `${base}-${n}`;
};

type Keyed = Record<EntryKey, unknown>;

const isObject = (x: unknown): x is Keyed => typeof x === 'object' && x !== null && !Array.isArray(x);

/** `record` without its retired keys, and the keys it dropped. */
const withoutRetired = (record: unknown): { kept: unknown; dropped: EntryKey[] } => {
  if (!isObject(record)) return { kept: record, dropped: [] };
  const dropped = Object.keys(record).filter(isRetiredKey);
  if (dropped.length === 0) return { kept: record, dropped };
  return { kept: Object.fromEntries(Object.entries(record).filter(([k]) => !isRetiredKey(k))), dropped };
};

/**
 * Drops every retired key from every profile file under `<dataDir>/profiles/` (values and overrides); a file holding
 * one is kept first as `<file>.bak-<date>`; a file holding none, or no valid JSON, is left as it is. Returns the files
 * rewritten.
 */
export const migrateRetiredKeys = (dataDir: string, date: string): RetiredKeysMigrated[] => {
  const out: RetiredKeysMigrated[] = [];
  for (const file of findProfileFiles(dataDir)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.text);
    } catch {
      // the store reports it broken as before
      continue;
    }
    if (!isObject(parsed)) continue;
    const values = withoutRetired(parsed['values']);
    const overrides = withoutRetired(parsed['overrides']);
    const dropped = [...new Set([...values.dropped, ...overrides.dropped])];
    if (dropped.length === 0) continue;
    const backup = backupPath(file.path, date);
    writeFileSync(backup, file.text);
    const next = { ...parsed, ...('values' in parsed && { values: values.kept }), ...('overrides' in parsed && { overrides: overrides.kept }) };
    const temporary = `${file.path}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(temporary, file.path);
    out.push({ path: file.path, backup, dropped });
  }
  return out;
};
