// `race-interaction`'s refined values (race model Plan 2 E17 on M8; C43, C62a): per estimator M8's round calculator (the
// basis, `round:<id>`) and refined calculator (this session, `refined:<id>`, with its spec from `RACE_INTERACTION_LIVE`),
// and `race-interaction-refined`, the one owner of the unit's refined values: M8's unit calculator over the two
// estimators' refined outputs; `unknown` without profiles (C3).
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, Estimator, QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, unitRefinedCalculator, type LiveOutput, type RoundOutput } from '../shared/refine/index.ts';
import { PASS_DIFFICULTY, RACE_INTERACTION_ESTIMATORS, RACE_INTERACTION_LIVE, RACECRAFT } from './estimators.ts';

/** Per profile, `race-interaction`'s refined value of each of its entries. */
export type RaceInteractionRefined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };

/** The calculator id. */
export const RACE_INTERACTION_REFINED = 'race-interaction-refined';

const estimator = (id: string): Estimator<unknown> => {
  const e = RACE_INTERACTION_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`race-interaction: no estimator ${id}`);
  return e;
};

const roundOf = (id: string): QuickCalculator<Known<DeepReadonly<RoundOutput>>> => roundCalculator(estimator(id));

const refinedOf = (id: string): QuickCalculator<Known<DeepReadonly<LiveOutput>>> => {
  const spec = RACE_INTERACTION_LIVE[id];
  if (spec === undefined) throw new Error(`race-interaction: no refined spec for ${id}`);
  return refinedCalculator(estimator(id), spec);
};

export const raceInteractionPassDifficultyRound = roundOf(PASS_DIFFICULTY);
export const raceInteractionPassDifficultyRefined = refinedOf(PASS_DIFFICULTY);
export const raceInteractionRacecraftRound = roundOf(RACECRAFT);
export const raceInteractionRacecraftRefined = refinedOf(RACECRAFT);

/** Every round and refined calculator of the unit's estimators, as the feature registers them. */
export const RACE_INTERACTION_LEVEL_CALCULATORS = [raceInteractionPassDifficultyRound, raceInteractionPassDifficultyRefined, raceInteractionRacecraftRound, raceInteractionRacecraftRefined] as const;

export const raceInteractionRefinedCalculator: QuickCalculator<Known<DeepReadonly<RaceInteractionRefined>>> = unitRefinedCalculator<RaceInteractionRefined>(RACE_INTERACTION_REFINED, RACE_INTERACTION_ESTIMATORS);
