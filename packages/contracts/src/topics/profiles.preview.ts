// The learning preview (C54, C62a; R33, R37): one fit-everything run over the chosen sessions under the pipeline's
// hyperparameters, what it would save: the run's summary per profile and every profile's drill-down (per session its
// own values, or why it was skipped; the values it would save and those it would replace); `preview: null` without one.
// `TopicValue` is `NonNullable`, so the value wraps the run (review B6). The bridge's state, published by its learning
// module (C55; race-model Plan 2 fills it).
import type { EntryKey, LearnHyper, ProfileId, ProfileType, ProfileValue, SessionRef } from '@pitwall/domain';
import { defineTopic, type NoParams } from '../topic-def.ts';

/** Why a chosen session taught a profile nothing. */
export type PreviewSkip = 'openRound' | 'excluded' | 'notDriven' | 'equalCars' | 'realism' | 'notDry';

export type ProfilesPreviewRun = {
  fingerprint: string;
  hyper: LearnHyper;
  ranAt: string;
  durationMs: number;
  sessions: { used: SessionRef[]; chosen: number; fresh: SessionRef[] };
  /** While the run is computing (stale chosen sessions are rebuilt first, review B4). */
  progress?: { rebuilt: number; toRebuild: number; measured: number; toMeasure: number; estimated: number; toEstimate: number };
  /** Per profile: how many values moved and the largest move, `dSigma` = |next − previous| / previous.total (R37). */
  summary: { profile: ProfileId; type: ProfileType; moved: number; largest: { key: EntryKey; previous: ProfileValue; next: ProfileValue; dSigma: number }; fresh: boolean; stale: boolean }[];
  profiles: Record<
    ProfileId,
    {
      perSession: { session: SessionRef; own: Record<EntryKey, number | null>; skipped?: PreviewSkip }[];
      next: Record<EntryKey, ProfileValue>;
      previous: Record<EntryKey, ProfileValue>;
    }
  >;
};

export type ProfilesPreview = { preview: ProfilesPreviewRun | null };

export default defineTopic<NoParams, ProfilesPreview>({ owner: 'core', scope: 'global', mode: 'state', maxHz: Infinity });
