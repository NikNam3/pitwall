// The feed's run snapshot in force (C54, C62a): its fingerprint (`null` without one) and the frame of the
// `snapshotChosen` decision that named it (`null`: the session-start one). One of the feed's run inputs, published by
// the feed's pipeline (C55; race-model Plan 2).
import type { FrameNumber } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export type ProfilesActive = { snapshot: string | null; changedAtFrame: FrameNumber | null };

export default defineTopic<NoParams, ProfilesActive>({ owner: 'core', scope: 'feed', mode: 'state', maxHz: Infinity });
