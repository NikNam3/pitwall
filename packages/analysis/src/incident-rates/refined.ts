// `incident-rates-refined` (race model, Plan 1 F8; C43, C62a): the one owner of `incident-rates`'s entries' refined values. A skeleton
// until Plan 2's estimators: per profile the values the run snapshot holds for its own entries, unrefined (no basis,
// no live layer); `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { refinedSkeleton } from '../shared/entries/refined.ts';
import { INCIDENT_RATES_ENTRIES } from './entries.ts';

/** Per profile, `incident-rates`'s refined value of each of its entries. */
export type IncidentRatesRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const INCIDENT_RATES_REFINED = 'incident-rates-refined';

export const incidentRatesRefinedCalculator: QuickCalculator<Known<DeepReadonly<IncidentRatesRefined>>> = refinedSkeleton<IncidentRatesRefined>(INCIDENT_RATES_REFINED, INCIDENT_RATES_ENTRIES);
