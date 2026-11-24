// `incident-rates`' refined values (race model Plan 2 E16 on M8; C43, C62a): per estimator M8's round calculator (the
// basis, `round:<id>`) and refined calculator (this session, `refined:<id>`, with its spec from `INCIDENT_RATES_LIVE`),
// and `incident-rates-refined`, the one owner of the unit's refined values: M8's unit calculator over the four
// estimators' refined outputs; `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { BIG_MISTAKE, BIG_MISTAKE_SIZE, BIG_MISTAKE_SIZE_SPREAD, INCIDENT_RATES_ESTIMATORS, INCIDENT_RATES_LIVE, RETIREMENT } from './estimators.ts';

/** Per profile, `incident-rates`'s refined value of each of its entries. */
export type IncidentRatesRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const INCIDENT_RATES_REFINED = 'incident-rates-refined';

const estimator = (id: string): Estimator<unknown> => {
  const e = INCIDENT_RATES_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`incident-rates: no estimator ${id}`);
  return e;
};

const roundOf = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));

const refinedOf = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => {
  const spec = INCIDENT_RATES_LIVE[id];
  if (spec === undefined) throw new Error(`incident-rates: no refined spec for ${id}`);
  return refinedCalculator(estimator(id), spec);
};

export const incidentRatesRetirementRound = roundOf(RETIREMENT);
export const incidentRatesRetirementRefined = refinedOf(RETIREMENT);
export const incidentRatesBigMistakeRound = roundOf(BIG_MISTAKE);
export const incidentRatesBigMistakeRefined = refinedOf(BIG_MISTAKE);
export const incidentRatesBigMistakeSizeRound = roundOf(BIG_MISTAKE_SIZE);
export const incidentRatesBigMistakeSizeRefined = refinedOf(BIG_MISTAKE_SIZE);
export const incidentRatesBigMistakeSizeSpreadRound = roundOf(BIG_MISTAKE_SIZE_SPREAD);
export const incidentRatesBigMistakeSizeSpreadRefined = refinedOf(BIG_MISTAKE_SIZE_SPREAD);

/** Every round and refined calculator of the unit's estimators, as the feature registers them. */
export const INCIDENT_RATES_LEVEL_CALCULATORS = [
  incidentRatesRetirementRound,
  incidentRatesRetirementRefined,
  incidentRatesBigMistakeRound,
  incidentRatesBigMistakeRefined,
  incidentRatesBigMistakeSizeRound,
  incidentRatesBigMistakeSizeRefined,
  incidentRatesBigMistakeSizeSpreadRound,
  incidentRatesBigMistakeSizeSpreadRefined,
] as const;

export const incidentRatesRefinedCalculator: QuickCalculator<Known<DeepReadonly<IncidentRatesRefined>>> = unitRefinedCalculator<IncidentRatesRefined>(INCIDENT_RATES_REFINED, INCIDENT_RATES_ESTIMATORS);
