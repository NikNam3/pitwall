// Type-only stub of the test phase (race-model M1): the implement phase replaces it with `view.profiles` (C39, C62a,
// C62c): the run snapshot in force, the association at the frame, the values a unit may see.
import type { DecisionRecord, EntryKey, Known, ProfileId, ProfilesView, ProfileValue, RunSnapshots } from '@pitwall/domain';
import type { DeepReadonly } from '../util/deep-readonly.ts';

/**
 * `view.profiles`: the snapshot the projection's newest `snapshotChosen` names, else `run.start`'s (`notApplicable` when
 * the fingerprint is not among `run.snapshots`); its start association with the projection's newest `association`
 * decision per role applied; the values of every profile that association names and of every population profile; `at` 0.
 */
export declare function profilesOf(decisions: readonly DeepReadonly<DecisionRecord>[], run: DeepReadonly<RunSnapshots>): Known<DeepReadonly<ProfilesView>>;

/** The value of `key` in `profile`, when the view holds it. */
export declare function valueOf(view: DeepReadonly<ProfilesView>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> | undefined;
