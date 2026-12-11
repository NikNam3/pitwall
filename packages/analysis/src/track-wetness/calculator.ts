// `track-wetness` (SP4.3a spec 5.1): a quick calculator (C31) that recomputes at every completed lap; its scheduled run
// is its "as of" form at the current frame (spec 6.1).
import { asOfNow, type Dependency, type QuickCalculator } from '@pitwall/engine/readers';
import { modelReads } from '../shared/model-values/index.ts';
import { trackWetnessAsOf } from './asof.ts';
import { TRACK_WETNESS, type TrackWetnessOutput } from './index.ts';

// `miniSectors`: the change tag of the crossings list (the brief's `crossings`); `decisions`: it reads `view.priors`
// (the dry reference's priors entry, C62a) and `view.basis` (the dry reference's weekend sessions, C62)
const OWN_READS: Dependency[] = ['laps', 'stints', 'miniSectors', 'session', 'decisions', 'spans:weekend-phase', 'spans:session-phase-race', { calculator: 'degradation' }];

export const trackWetnessCalculator: QuickCalculator<TrackWetnessOutput> = {
  id: TRACK_WETNESS,
  kind: 'quick',
  // and the race model's point values the slick offsets come from (simulator switch Task W, review B3)
  reads: [...OWN_READS, ...modelReads.filter((r) => typeof r !== 'string' || !OWN_READS.includes(r))],
  cadence: 'lapCompleted',
  compute: (view) => trackWetnessAsOf(asOfNow(view)),
};
