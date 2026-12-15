// `view.profiles` (C39, C62a, C62c): the run snapshot in force, the association the projection's decisions give, the
// values a unit may see. The engine never builds a snapshot itself: the bridge hands the run its snapshots (C62a).
import {
  known,
  profileKindOf,
  unknown,
  type Association,
  type DecisionRecord,
  type EntryKey,
  type Known,
  type ProfileId,
  type ProfileKind,
  type ProfileRole,
  type ProfilesView,
  type ProfileValue,
  type RunSnapshots,
} from '@pitwall/domain';
import type { DeepReadonly } from '../util/deep-readonly.ts';

/** Profile values are not on the race clock (C62a): `at` is always 0. */
const PROFILES_AT = 0;

/** The kinds of the population profiles: every run reads them, whatever the association (C62a, C62c). */
const POPULATION_KINDS: ReadonlySet<ProfileKind> = new Set(['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults']);

type MutableAssociation = { track: ProfileId; car: (ProfileId | null)[]; tyre: Record<number, ProfileId>; aiDriver: (ProfileId | null)[]; humanDriver: (ProfileId | null)[] };

const copyOf = (a: DeepReadonly<Association>): MutableAssociation => ({
  track: a.track,
  car: [...a.car],
  tyre: { ...a.tyre },
  aiDriver: [...a.aiDriver],
  humanDriver: [...a.humanDriver],
});

/** A slot's entry set to `profile`; slots before it that the start association has not filled name no profile. */
const setSlot = (slots: (ProfileId | null)[], car: number, profile: ProfileId | null): void => {
  while (slots.length < car) slots.push(null);
  slots[car] = profile;
};

/** `association` with one decision applied: the role names `profile` (or none) from then on (C62c). */
const apply = (a: MutableAssociation, role: DeepReadonly<ProfileRole>, profile: ProfileId | null): void => {
  switch (role.kind) {
    case 'track':
      // The association always names a track profile (one per track id, C62a): "none" cannot name it, so it is not applied.
      if (profile !== null) a.track = profile;
      return;
    case 'car':
      return setSlot(a.car, role.car, profile);
    case 'tyre':
      a.tyre = Object.fromEntries(Object.entries(a.tyre).filter(([compound]) => Number(compound) !== role.compound));
      if (profile !== null) a.tyre[role.compound] = profile;
      return;
    case 'aiDriver':
      return setSlot(a.aiDriver, role.car, profile);
    case 'humanDriver':
      return setSlot(a.humanDriver, role.car, profile);
  }
};

/** Every profile the association names for a role. */
const namedBy = (a: MutableAssociation): Set<ProfileId> => {
  const named = new Set<ProfileId>([a.track, ...Object.values(a.tyre)]);
  for (const id of [...a.car, ...a.aiDriver, ...a.humanDriver]) if (id !== null) named.add(id);
  return named;
};

/**
 * `view.profiles`: the snapshot the projection's newest `snapshotChosen` names, else `run.start`'s (`notApplicable` when
 * the fingerprint is not among `run.snapshots`); its start association with the projection's `association` decisions
 * applied in order (the newest per role wins); the values of every profile that association names and of every
 * population profile; `at` 0. The projection at a pass holds only the decisions up to it, so each takes effect from its
 * frame on, and a voided one falls back (C27a).
 */
export function profilesOf(decisions: readonly DeepReadonly<DecisionRecord>[], run: DeepReadonly<RunSnapshots>): Known<DeepReadonly<ProfilesView>> {
  const chosen = decisions.findLast((d) => d.kind === 'snapshotChosen');
  const fingerprint = chosen === undefined ? run.start : chosen.snapshot;
  const snapshot = Object.hasOwn(run.snapshots, fingerprint) ? run.snapshots[fingerprint] : undefined;
  if (snapshot === undefined) return unknown('notApplicable');

  const association = copyOf(snapshot.start);
  for (const d of decisions) if (d.kind === 'association') apply(association, d.role, d.profile);

  // the same snapshot and association as the last pass: the same view (a pure function of the two), so the units that
  // keep what a snapshot gives find it again
  const last = LAST.get(run);
  if (last !== undefined && last.fingerprint === fingerprint && sameAssociation(last.association, association)) return last.view;
  const named = namedBy(association);
  const values: Record<ProfileId, DeepReadonly<Record<EntryKey, ProfileValue>>> = {};
  for (const [id, entries] of Object.entries(snapshot.values)) {
    if (named.has(id) || POPULATION_KINDS.has(profileKindOf(id))) values[id] = entries;
  }
  const view: Known<DeepReadonly<ProfilesView>> = known({ snapshot: fingerprint, association, values }, PROFILES_AT);
  LAST.set(run, { fingerprint, association, view });
  return view;
}

/** Per run's snapshots, the last view `profilesOf` made (a cache: the view is a function of fingerprint and association). */
const LAST = new WeakMap<object, { fingerprint: string; association: MutableAssociation; view: Known<DeepReadonly<ProfilesView>> }>();

const sameIds = (a: readonly (ProfileId | null)[], b: readonly (ProfileId | null)[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The same association, by content. */
const sameAssociation = (a: MutableAssociation, b: MutableAssociation): boolean => {
  if (a.track !== b.track || !sameIds(a.car, b.car) || !sameIds(a.aiDriver, b.aiDriver) || !sameIds(a.humanDriver, b.humanDriver)) return false;
  const ka = Object.keys(a.tyre);
  return ka.length === Object.keys(b.tyre).length && ka.every((k) => Object.hasOwn(b.tyre, k) && (a.tyre as Record<string, unknown>)[k] === (b.tyre as Record<string, unknown>)[k]);
};

/** The value of `key` in `profile`, when the view holds it. */
export function valueOf(view: DeepReadonly<ProfilesView>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> | undefined {
  const entries = Object.hasOwn(view.values, profile) ? view.values[profile] : undefined;
  return entries !== undefined && Object.hasOwn(entries, key) ? entries[key] : undefined;
}
