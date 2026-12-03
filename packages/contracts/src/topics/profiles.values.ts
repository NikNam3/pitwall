// Every profile's resolved values and every declared entry (C54, C62a): override, else learned, else declared default,
// each with what it was resolved from. The bridge's user state, published by its profile store (C55, race-model Task M4).
import type { EntryDeclaration, EntryKey, ProfileId, ProfileValue } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export type ProfilesValues = {
  byProfile: Record<ProfileId, Record<EntryKey, ProfileValue & { resolvedFrom: 'override' | 'learned' | 'declared' }>>;
  entries: EntryDeclaration[];
};

export default defineTopic<NoParams, ProfilesValues>({ owner: 'core', scope: 'global', mode: 'state', maxHz: Infinity });
