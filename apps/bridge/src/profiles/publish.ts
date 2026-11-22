// Type-only stub (race-model Task M4, test phase): the implement phase writes the publisher here.
import type { TopicName } from '@pitwall/contracts';
import type { ValueFor } from '../hub/topic-hub.ts';
import type { ProfileStore } from './store.ts';

/** Publishes `profiles.list` and `profiles.values` now and on every change of the store (C54, C55); returns the unsubscribe. */
export declare function publishProfiles(store: ProfileStore, hub: { publishGlobal(topic: TopicName, valueFor: ValueFor): void }): () => void;
