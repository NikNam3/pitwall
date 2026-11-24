// Every stored session as learning and the association read it (C54, C62a, C62c): the bridge's state, published by
// the bridge (race-model Plan 2 follow-up M9p); read by the garage panel's learn and stored tabs. Newest first.
// `open`: still running, or its round's race not stored complete (never learned from); `association`: its final
// association; `corrections`: the roles a correction names; `stale`: learned values resting on it that are stale now.
import type { Association, CarId, ProfileId, ProfileRole, SessionKind, SessionRef, TeamId, TrackId } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export type ProfilesSession = {
  ref: SessionRef;
  kind: SessionKind;
  trackId: TrackId;
  startedAt: string;
  open: boolean;
  association: Association;
  corrections: ProfileRole[];
  unassigned: number;
  slots: { carId: CarId; teamId: TeamId; raceNumber: number; humanLaps: number; aiLaps: number }[];
  stale: { profile: ProfileId; count: number }[];
};
export type ProfilesSessions = { sessions: ProfilesSession[] };

export default defineTopic<NoParams, ProfilesSessions>({ owner: 'core', scope: 'global', mode: 'state', maxHz: Infinity });
