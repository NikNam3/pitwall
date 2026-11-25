// The chain runner (race model Plan 2 Task M7a; design §9, math §8.1, §9; R16, R26, R29, R33, R37, R44, R46, R49, R51,
// R53, R54, R61, R63, R64, R68, R69, R74, R75, R77; C32, C62a, C86): one run over the chosen stored sessions fits every
// profile, the AI stage in chain order on AI-driven frames, then the whole human stage with every AI-stage value fixed.
// Test phase: types and signatures only; the bodies are the implement phase's.
import type { EntryDeclaration, LearnHyper, ProfileId, SessionRef, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';

/**
 * One stored session as the chain reads it: M12's `StoredSlice` (`readStoredSlices`, one feed per session, R29), declared
 * here by shape so the held-out check can run the chain without a module cycle.
 */
export type ChainSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean; gameVersion: string | null };

/**
 * The per-session statistics cache the chain reads and fills (C32): one statistic per estimator id, estimator version,
 * `SessionRef`, feed car, rules version, stage and the fingerprint of the session's final association (a correction
 * re-cuts the slices; review C7). A cache, rebuilt freely.
 */
export type StatsCache = { get(key: string): unknown | undefined; set(key: string, stat: unknown): void };

/**
 * One chain run's input. `declared` gives every value's declared default (the parents' roots: every `estimate`'s
 * prior, C86); `entries` the entry declarations the run reads (teaches, kind, conditions, frames, holders; the real run
 * passes `ALL_ENTRIES`); `rulesVersion` the rules version the sessions were read under (a part of the cache key, C61).
 */
export type ChainInput = {
  estimators: readonly Estimator<unknown>[];
  sessions: readonly ChainSession[];
  hyper: LearnHyper;
  excluded: (profile: ProfileId, ref: SessionRef) => boolean;
  declared: ReadValue;
  ctx: EstimatorCtx;
  stats: StatsCache;
  entries: readonly EntryDeclaration[];
  rulesVersion: string;
};

/**
 * One chain run's result: every learned value by profile and entry (with its provenance); each session's own values
 * after each estimator (`sessionValue`, by `heldName`); each statistic's fingerprint by `<estimatorId>/<heldName>`; the
 * values saved as their parent ± spread for want of data of their own (R63); the run's newest session (the age
 * reference, R26) and its game version.
 */
export type ChainResult = {
  values: ProfileValues;
  bySession: Record<string, ProfileValues>;
  statsFingerprints: Record<string, string>;
  noData: ValueRef[];
  newestSession: SessionRef;
  gameVersion: string | null;
};

const NOT_YET = 'M7a: the chain runner is the implement phase\'s';

/** One chain run over `i.sessions`, every profile (R33). */
export function runChain(i: ChainInput): ChainResult {
  void i;
  throw new Error(NOT_YET);
}

/** A cache in memory: every CLI command (check, closure, learn, score) uses it, so a diagnostic stores nothing (C47; review I11). */
export function memoryStatsCache(): StatsCache {
  throw new Error(NOT_YET);
}

/** The bridge's learning only (M7): the per-session statistics cache in the data dir (C32). */
export function diskStatsCache(dataDir: string): StatsCache {
  void dataDir;
  throw new Error(NOT_YET);
}
