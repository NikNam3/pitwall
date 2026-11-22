// Publishing the profiles (C54, C55): `profiles.list` and `profiles.values`, core topics of the bridge's user state,
// published by the module that owns it, typed by their topic files, now and on every change of the store.
import type { ProfilesList, ProfilesValues, TopicName } from '@pitwall/contracts';
import type { ValueFor } from '../hub/topic-hub.ts';
import type { ProfileStore } from './store.ts';

/** `profiles.list`: every profile with how many of its learned values are stale. */
export function profilesList(store: ProfileStore): ProfilesList {
  return { profiles: store.list().map((p) => ({ id: p.id, type: p.type, name: p.name, createdBy: p.createdBy, stale: store.staleCount(p.id) })) };
}

/** `profiles.values`: every profile's resolved values and every declared entry. */
export function profilesValues(store: ProfileStore): ProfilesValues {
  return { byProfile: Object.fromEntries(store.list().map((p) => [p.id, store.resolved(p.id)])), entries: [...store.entries()] };
}

/** Publishes `profiles.list` and `profiles.values` now and on every change of the store (C54, C55); returns the unsubscribe. */
export function publishProfiles(store: ProfileStore, hub: { publishGlobal(topic: TopicName, valueFor: ValueFor): void }): () => void {
  const publish = (): void => {
    const list = profilesList(store);
    const values = profilesValues(store);
    hub.publishGlobal('profiles.list', () => list);
    hub.publishGlobal('profiles.values', () => values);
  };
  publish();
  return store.onChange(publish);
}
