// The learning preview (C54, C62a): what learning one profile from the chosen sessions would save, per session its own
// statistic (or why it was skipped), the values it would save and those it would replace; `null` without a preview.
// The bridge's state, published by its learning module (C55; race-model Plan 2 fills it).
import type { EntryKey, ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

export type ProfilesPreview = {
  fingerprint: string;
  profile: ProfileId;
  perSession: { session: SessionRef; own: Record<EntryKey, number | null>; skipped?: 'openRound' | 'excluded' | 'notDriven' | 'equalCars' | 'realism' }[];
  next: Record<EntryKey, ProfileValue>;
  previous: Record<EntryKey, ProfileValue>;
} | null;

export default defineTopic<NoParams, ProfilesPreview>({ owner: 'core', scope: 'global', mode: 'state', maxHz: Infinity });
