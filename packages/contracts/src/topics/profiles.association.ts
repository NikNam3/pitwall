// The feed's association (C54, C62c): which profile each profile role names now (`null` before the session's slots are
// known) and how many human roles are unassigned (they read `driver:defaults`). Published by the feed's pipeline (C55;
// race-model Plan 2).
import type { Association } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export type ProfilesAssociation = { association: Association | null; unassigned: number };

export default defineTopic<NoParams, ProfilesAssociation>({ owner: 'core', scope: 'feed', mode: 'state', maxHz: Infinity });
