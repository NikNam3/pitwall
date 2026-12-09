// The chain's input of the diagnostic CLIs (`profiles check --all`, `profiles learn`, `profiles closure`; race model
// Plan 2 Task M7a, M7, X1; C47, C62a, C86), and what a fold thread of `check --all --threads` builds it from (task
// CHECKSPEED): every registered estimator, its priors every value's declared default (`fromNeutral`: each entry's
// neutral start, a game-stated one kept), its config and exclusions the data dir's (its `config.json`, its profile
// files' excluded sessions).
import { ALL_ENTRIES, entryOf, neutralOf } from '@pitwall/analysis';
import { known, LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileId, type SessionRef } from '@pitwall/domain';
import { loadFeatureConfig, type FeatureConfig } from '../../feature-config.ts';
import { FEATURES } from '../../features/index.generated.ts';
import { ratingsFor } from '../../ratings-files/load.ts';
import { loadTrackFile, TRACKS_DIR } from '../../track-files/load.ts';
import { committedTrackFiles, declaredValue, holds } from '../defaults.ts';
import type { ChainInput } from '../learn/chain.ts';
import type { Expected } from './report.ts';
import { readProfiles } from './resolved.ts';

/** What the chain is built from: the data dir, the rules version the sessions were read under, from neutral or not. */
export type RegistryChainArgs = { dataDir: string; rulesVersion: string; fromNeutral: boolean };

/** The registry's chain input over the data dir, its feature config, and each entry's expected value; `warn` gets each profile file it could not read. */
export function registryChain(o: RegistryChainArgs & { warn: (text: string) => void }): {
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  config: FeatureConfig;
  expectedOf: (key: EntryKey) => Expected | undefined;
} {
  const config = loadFeatureConfig(o.dataDir, FEATURES);
  const sources = { tracks: committedTrackFiles(TRACKS_DIR, (trackId, dir) => loadTrackFile(trackId, dir)), ratings: ratingsFor(null).file };
  const byKey = new Map(ALL_ENTRIES.map((e) => [e.key, e]));
  // every value's declared default; with fromNeutral its neutral start (a game-stated one kept)
  const declared = (profile: ProfileId, key: EntryKey) => {
    const e = byKey.get(key);
    if (e === undefined || !holds(e, profile)) return undefined;
    const value = declaredValue(e, profile, sources);
    const neutral = o.fromNeutral ? neutralOf(key) : undefined;
    // FIXRUN5 stub: a file-stated entry (R85, run5 revision §3) keeps its declared default until lane CHECK's implement phase
    if (neutral === undefined || !('value' in neutral)) return value;
    return { ...value, value: known(neutral.value, 0), total: neutral.spread, own: neutral.spread, source: { kind: 'declared' as const, from: `neutral: ${neutral.note}` } };
  };
  // each profile's excluded sessions, as its profile file lists them (C62a)
  const profiles = readProfiles(o.dataDir, ALL_ENTRIES, o.warn);
  const excluded = (profile: ProfileId, ref: SessionRef): boolean =>
    (profiles.get(profile)?.excluded ?? []).some((x) => x.sessionUid === ref.sessionUid && x.weekendId === ref.weekendId);
  return {
    chain: {
      estimators: FEATURES.flatMap((f) => f.estimators ?? []),
      hyper: LEARN_HYPER_DEFAULTS,
      excluded,
      declared,
      ctx: { config, hyper: LEARN_HYPER_DEFAULTS },
      entries: ALL_ENTRIES,
      rulesVersion: o.rulesVersion,
    },
    config,
    expectedOf: (key) => entryOf(key)?.expected,
  };
}

/** A fold thread's chain (`FoldWork.moduleHref`'s export): the same input, its warnings already given by the main thread. */
export function chainWork(args: RegistryChainArgs): Omit<ChainInput, 'sessions' | 'stats'> {
  return registryChain({ ...args, warn: () => {} }).chain;
}
