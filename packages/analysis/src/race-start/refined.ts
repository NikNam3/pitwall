// `race-start`'s refinement (race model run5 revision §2.1, R82, R88; C41, C43, C62a "In a run"): per estimator M8's
// round calculator (`round:<id>`, the basis) and refined calculator (`refined:<id>`, this race; each reading E's and the
// driver roles' session values, `refined:session-levels.levels` and `refined:driver-pace.offset`, and the driver
// estimator also this race's `lap1Ms`, `refined:race-start.lap1`), and `race-start-refined`, the one owner of the unit's
// refined values: the union of the three `refined:<id>` outputs; `unknown` without profiles (C3). Kind 1: the track's
// `lap1Ms` and `lap2Ms` and each driver role's `driverMs` move as this race's laps 1–2 are done; the slope (kind 2), τs
// and populations pass through.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { ChangeTrigger, DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { RACE_START_ESTIMATORS, RACE_START_IDS } from './estimators.ts';

/** Per profile, `race-start`'s refined value of each of its entries. */
export type RaceStartRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const RACE_START_REFINED = 'race-start-refined';

/**
 * The live tags each refined calculator reruns on: the laps and the grid facts, and what `measure` reads beyond them
 * (C41): the weather (`dryLaps`) and the car-location (a pit-lane starter, C26) and car-driver spans (the driver roles).
 */
export const RACE_START_LIVE: readonly ChangeTrigger[] = ['laps', 'grid', 'weather', 'spans:car-location', 'spans:car-driver'];

const estimator = (id: string): Estimator<unknown> => {
  const e = RACE_START_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`race-start: no estimator ${id}`);
  return e;
};
const round = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));
const refined = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => refinedCalculator(estimator(id), { live: RACE_START_LIVE });

export const raceStartLap1RoundCalculator = round(RACE_START_IDS.lap1);
export const raceStartLap1RefinedCalculator = refined(RACE_START_IDS.lap1);
export const raceStartLap2RoundCalculator = round(RACE_START_IDS.lap2);
export const raceStartLap2RefinedCalculator = refined(RACE_START_IDS.lap2);
export const raceStartDriverRoundCalculator = round(RACE_START_IDS.driver);
export const raceStartDriverRefinedCalculator = refined(RACE_START_IDS.driver);

/** Every round and refined calculator of the unit, in chain order: what its feature registers. */
export const RACE_START_LEVEL_CALCULATORS: readonly QuickCalculator<unknown>[] = [
  raceStartLap1RoundCalculator,
  raceStartLap1RefinedCalculator,
  raceStartLap2RoundCalculator,
  raceStartLap2RefinedCalculator,
  raceStartDriverRoundCalculator,
  raceStartDriverRefinedCalculator,
];

export const raceStartRefinedCalculator: QuickCalculator<Known<DeepReadonly<RaceStartRefined>>> = unitRefinedCalculator<RaceStartRefined>(RACE_START_REFINED, RACE_START_ESTIMATORS);
