// Every profile (C54, C62a): the bridge's user state, published by its profile store (C55, race-model Task M4). `stale`:
// how many of its learned values are flagged stale (what they rest on changed, by fingerprint).
import type { ProfileId, ProfileType } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export type ProfilesList = { profiles: { id: ProfileId; type: ProfileType; name: string; createdBy: 'pitwall' | 'user'; stale: number }[] };

export default defineTopic<NoParams, ProfilesList>({ owner: 'core', scope: 'global', mode: 'state', maxHz: Infinity });
