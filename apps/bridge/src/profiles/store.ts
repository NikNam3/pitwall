// Type-only stub (race-model Task M4, test phase): the implement phase writes the profile store here.
import type { ProfileAction } from '@pitwall/contracts';
import type { EntryDeclaration, EntryKey, Profile, ProfileId, ProfileValue, RatingsFile, ZeroPoint } from '@pitwall/domain';
import type { Logger } from '../log.ts';
import type { TrackFiles } from './defaults.ts';
import type { StatsCache } from './stats-cache.ts';

/** A resolved value (C62a): override, else learned, else declared default, per value and spread; with what it came from. */
export type ResolvedValue = ProfileValue & { resolvedFrom: 'override' | 'learned' | 'declared' };

export type ProfileStoreDeps = {
  entries: readonly EntryDeclaration[];
  tracks: TrackFiles;
  ratings: RatingsFile;
  /** Every track, team and AI driver id the stored sessions name (the weekend repository's `cars` and `sessions` rows). */
  stored: () => { trackIds: number[]; teamIds: number[]; aiDriverIds: number[] };
  /** The zero points in force (F8's `ZERO_POINTS`): a learned value whose `against` names another one, or another reference-set version, is stale. */
  zeroPoints?: readonly ZeroPoint[];
  /** Where a broken profile file is reported, once. */
  log?: Logger;
};

export declare class ProfileStore {
  static open(dataDir: string, deps: ProfileStoreDeps): ProfileStore;
  readonly stats: StatsCache;
  list(): Profile[];
  resolved(id: ProfileId): Record<EntryKey, ResolvedValue>;
  resolvedAll(): Record<ProfileId, Record<EntryKey, ProfileValue>>;
  apply(action: ProfileAction): { ok: true } | { ok: false; reason: string };
  saveLearned(id: ProfileId, values: Record<EntryKey, ProfileValue>): void;
  markStale(changedFingerprints: ReadonlySet<string>): number;
  ensureFor(session: { trackId: number; teamIds: readonly number[]; aiDriverIds: readonly number[]; compounds: readonly number[] }): ProfileId[];
  onChange(listener: (ids: ProfileId[]) => void): () => void;
  close(): void;
}
