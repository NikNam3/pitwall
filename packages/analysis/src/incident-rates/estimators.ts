// `incident-rates`' estimators (race model Plan 2 E16; math §2.6, §2.7, §3.2, §8.1; design §8, §11; R43, R60, R61,
// R68; C31, C43, C62a, C86): a driver role's retirement and big-mistake chances per lap (counts over laps driven, the
// rate family, levels on the log-rate through `rateLevel`'s likelihood), the big mistake's size (robust per session on
// the log sizes, pooled through `perSessionPooled`) and its log spread (Q2 A, user 2026-11-24), the size's noise scale:
// the size reads the spread, the rest read nothing (–); the parents are entry-keys §3's. The three big-mistake
// estimators read F6's one detector (C43): `measure` folds F6 over the slice, a run's refined calculator takes
// `mistakes`' output (`liveFrom`), both summarised by `summariseMistakes`.
import type { EntryKey, MistakesOutput, ParentRef, ProfileKind } from '@pitwall/domain';
import type { CalculatorId, ChangeTrigger, DeepReadonly, Estimator, EstimatorId, SessionSlice } from '@pitwall/engine/readers';
import { MISTAKES } from '../mistakes/index.ts';
import { measureRetirements, mistakesOf, summariseMistakes } from './counts.ts';
import { AI_POPULATION, DRIVER_DEFAULTS, keysOf } from './pooling.ts';
import { rateEstimator } from './rate.ts';
import { sizeEstimator, sizeSpreadEstimator } from './size.ts';

/** How an estimator's refined calculator reads this session (M8's `refinedCalculator` spec): its live triggers and, for F6's statistics, `liveFrom` `mistakes` (the statistic of its output over this session's slice). */
export type IncidentRatesLive = {
  live: readonly ChangeTrigger[];
  liveFrom?: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown };
};

export const RETIREMENT = 'incident-rates.retirement';
export const BIG_MISTAKE = 'incident-rates.big-mistake';
export const BIG_MISTAKE_SIZE = 'incident-rates.big-mistake-size';
export const BIG_MISTAKE_SIZE_SPREAD = 'incident-rates.big-mistake-size-spread';

/**
 * Entry-keys §3: the value and each profile's τs pull toward the same key of their population (an AI driver's the AI
 * driver population, a person's driver defaults); the populations' own and every between spread are roots.
 */
const parentsOf = (key: EntryKey, raceLength: boolean): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(key);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ aiDriver: { profile: AI_POPULATION, key: x }, person: { profile: DRIVER_DEFAULTS, key: x }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [key]: shrinking(key),
    [k.tauRound]: shrinking(k.tauRound),
    [k.tauSession]: shrinking(k.tauSession),
    [k.tauRoundBetween]: root,
    [k.tauSessionBetween]: root,
    [k.tauBetween]: root,
    ...(raceLength && { [k.raceLengthBetween]: root }),
  };
};

const retirement = rateEstimator({
  id: RETIREMENT,
  key: 'incident-rates.retirement',
  isolatedBy: 'the driver role\'s retirements (a confirmed retired span opening before the chequered flag) over the laps it drove in a race',
  parents: parentsOf('incident-rates.retirement', true),
  measure: (slice) => measureRetirements(slice),
});

const bigMistake = rateEstimator({
  id: BIG_MISTAKE,
  key: 'incident-rates.bigMistake',
  isolatedBy: 'the driver role\'s big mistakes in a race (F6: a run of own or contact mini-sector losses over 5 s in one lap) over its measured mini-sectors in laps',
  parents: parentsOf('incident-rates.bigMistake', true),
  measure: (slice, ctx) => summariseMistakes(mistakesOf(slice, ctx), slice).counts,
  // D15 changed F6's classes, so this statistic (D16)
  version: 2,
});

const SIZE_SPREAD_KEY = 'incident-rates.bigMistakeSize.sigmaLog';

const bigMistakeSizeSpread = sizeSpreadEstimator({
  id: BIG_MISTAKE_SIZE_SPREAD,
  key: SIZE_SPREAD_KEY,
  isolatedBy: 'the spread of the logs of the driver role\'s big-mistake sizes within a race (two or more big mistakes; F6 as the size)',
  parents: parentsOf(SIZE_SPREAD_KEY, false),
  measure: (slice, ctx) => summariseMistakes(mistakesOf(slice, ctx), slice).sizes,
  version: 2,
});

const bigMistakeSize = sizeEstimator(
  {
    id: BIG_MISTAKE_SIZE,
    key: 'incident-rates.bigMistakeSize',
    isolatedBy: 'the sizes of the driver role\'s big mistakes in a race (F6: the summed loss of a run of big own or contact mini-sectors in one lap), their log centre at the role\'s learned log spread',
    parents: parentsOf('incident-rates.bigMistakeSize', false),
    measure: (slice, ctx) => summariseMistakes(mistakesOf(slice, ctx), slice).sizes,
    version: 2,
  },
  { id: BIG_MISTAKE_SIZE_SPREAD, key: SIZE_SPREAD_KEY },
);

/** The unit's estimators: `incident-rates.retirement`, `.big-mistake`, `.big-mistake-size-spread`, `.big-mistake-size` (which reads the spread, Q2 A). */
export const INCIDENT_RATES_ESTIMATORS: readonly Estimator<unknown>[] = [retirement, bigMistake, bigMistakeSizeSpread, bigMistakeSize] as readonly Estimator<unknown>[];

/** Per estimator, its refined calculator's spec: retirements from the slice's laps and car-status spans; big mistakes from `mistakes`' output (C43). */
export const INCIDENT_RATES_LIVE: Readonly<Record<EstimatorId, IncidentRatesLive>> = {
  [RETIREMENT]: { live: ['laps', 'spans:car-status', 'spans:session-phase-race'] },
  [BIG_MISTAKE]: { live: ['laps'], liveFrom: { unit: MISTAKES, statistic: (output, slice) => [summariseMistakes(output as DeepReadonly<MistakesOutput>, slice).counts] } },
  [BIG_MISTAKE_SIZE]: { live: ['laps'], liveFrom: { unit: MISTAKES, statistic: (output, slice) => [summariseMistakes(output as DeepReadonly<MistakesOutput>, slice).sizes] } },
  [BIG_MISTAKE_SIZE_SPREAD]: { live: ['laps'], liveFrom: { unit: MISTAKES, statistic: (output, slice) => [summariseMistakes(output as DeepReadonly<MistakesOutput>, slice).sizes] } },
};
