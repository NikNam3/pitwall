// A whole stop against the green laps (simulator switch Task F; ruling Q1 b; reviews A1, A15; C43), the one rule
// crossover's payback and strategy-overview's loss read: `stop-cost`'s `stopLapsMs` (the one owner of a stop's laps) on
// base laps 0 with the out-lap wholly green, so its in-lap + out-lap are the stop minus two green laps on the same state;
// the stationary time the stop mixture's mean (`meanStationaryMs`), no wait. That is the lane loss, the mean stationary
// time and the out-lap's remainder (the new set's lap-1 warm-up whole and its fresh offset after the pit-exit stretch).
// Ruling Q1 b names `stop-cost` its owner (`wholeStopMs`): this module waits there until the supervisor moves it (the
// worker's scope holds no `stop-cost`; see Task F's report).
//
// The pit-exit stretch's end (`stretchEndFractionOf`, R94): the track's entry `pit-loss.stretchEnd`, its refined live
// value (`pit-loss-refined`): the run snapshot's, moved by the pit exits this session showed, so known at lights out;
// unknown only when the run snapshot holds it unknown (C3).
import {
  known,
  NOISE_COMPOUNDS,
  unknown,
  type CarId,
  type EntryKey,
  type Known,
  type ModelRoles,
  type Ms,
  type NoiseCompound,
  type ProfileId,
  type StopCost,
  type StopValues,
} from '@pitwall/domain';
import { asOfNow, profileFor, type DeepReadonly, type Dependency, type EngineView } from '@pitwall/engine/readers';
import { lapValuesFrom, type SetValues } from '../lap-model/from-profiles.ts';
import type { LapValues } from '../shared/lap-formula/index.ts';
import { modelReads, modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { meanStationaryMs, STOP_COST, stopLapsMs, stopValuesOf, type StopCostOutput } from '../stop-cost/index.ts';
import { PIT_LOSS_REFINED, type PitLossRefined } from './refined.ts';

/** A whole stop against the green laps (ruling Q1 b): `stopLapsMs`'s in-lap + out-lap on base laps 0, the stationary time the mixture's mean. */
export function wholeStopMs(stop: DeepReadonly<StopValues>, lap: Pick<LapValues, 'baseMs'>, newSet: SetValues, stretchEndFraction: number): Ms {
  const { inLapMs, outLapMs } = stopLapsMs(stop, 0 as Ms, 0 as Ms, 1, lap, newSet, meanStationaryMs(stop.stationary), 0 as Ms, stretchEndFraction);
  return (inLapMs + outLapMs) as Ms;
}

/** A visual compound's noise compound (`soft` … `wet` map to themselves); none for any other. */
export const noiseCompound = (c: string): NoiseCompound | undefined => ((NOISE_COMPOUNDS as readonly string[]).includes(c) ? (c as NoiseCompound) : undefined);

/** What `stretchEndFractionOf` reads (C41): the unit's refined values, the run snapshot (`profiles`, with `decisions`). */
export const stretchEndReads: Dependency[] = [{ calculator: PIT_LOSS_REFINED }, 'decisions'];

/** What `wholeStopsOf` and `stretchEndFractionOf` read (C41): `stop-cost`'s output, the race model's values and roles, the refined stretch end. */
export const wholeStopReads: Dependency[] = [{ calculator: STOP_COST }, ...modelReads, ...stretchEndReads];

/** The entry of the pit-exit stretch's end (R94). */
const STRETCH_END_KEY: EntryKey = 'pit-loss.stretchEnd';

/** The first unknown of a stop cost's values (`stopValuesOf` gave none), with its reason (C3). */
function firstUnknown(cost: DeepReadonly<StopCost>): Known<never> {
  for (const v of [cost.laneMs, cost.stationary, cost.inLapShare, cost.releaseGapMs]) if (!v.known) return v;
  return unknown('insufficientData');
}

/**
 * The pit-exit stretch's end as a share of the out-lap (R94): the track's refined live value of `pit-loss.stretchEnd`
 * (`pit-loss-refined`, C43: its one owner); unknown with its reason without a run snapshot, a track role or a refined
 * value, or when the value is unknown (C3).
 */
export function stretchEndFractionOf(view: DeepReadonly<EngineView>): Known<number> {
  const profiles = view.profiles;
  if (!profiles.known) return profiles;
  const track: ProfileId | null = profileFor(profiles.value, { kind: 'track' });
  if (track === null) return unknown('notApplicable');
  const refined = view.outputs.get(PIT_LOSS_REFINED) as Known<DeepReadonly<PitLossRefined>> | undefined;
  if (refined === undefined) return unknown('insufficientData');
  if (!refined.known) return refined;
  const v = refined.value.byProfile[track]?.[STRETCH_END_KEY];
  if (v === undefined) return unknown('notApplicable');
  return v.value.known ? known(v.value.value, refined.at) : v.value;
}

/**
 * Per car and compound its whole green stop onto a fresh set of that compound (`wholeStopMs`) on the view: the car's
 * green stop values from `stop-cost`'s output (its driver role's, C62c), its lap values and the compound's set values
 * from the view's point values (`lapValuesFrom` at the roles `rolesOf` names now; an inter or wet the medium's, R92), the
 * roles and point values read once. Unknown with its reason when any of them is (C3).
 */
export function wholeStopsOf(view: DeepReadonly<EngineView>): (car: CarId, compound: NoiseCompound, stretchEndFraction: Known<number>) => Known<Ms> {
  const costs = view.outputs.get(STOP_COST) as StopCostOutput | undefined;
  let model: Known<{ m: ModelValues; roles: DeepReadonly<ModelRoles> }> | undefined;
  const modelOf = (): Known<{ m: ModelValues; roles: DeepReadonly<ModelRoles> }> => {
    if (model !== undefined) return model;
    const asOf = asOfNow(view as EngineView);
    const roles = rolesOf(asOf);
    if (!roles.known) return (model = roles);
    const points = pointValuesOf(asOf, roles.value, 'live');
    return (model = points.known ? known({ m: modelValuesOf(points.value), roles: roles.value }, 0) : points);
  };
  return (car, compound, stretchEndFraction) => {
    if (costs === undefined) return unknown('insufficientData');
    if (!costs.known) return costs;
    const cost = costs.value[car]?.green;
    if (cost === undefined) return unknown('notApplicable');
    const stop = stopValuesOf(cost);
    if (stop === null) return firstUnknown(cost);
    if (!stretchEndFraction.known) return stretchEndFraction;
    const mr = modelOf();
    if (!mr.known) return mr;
    const role = mr.value.roles.cars[car]?.role;
    if (role === undefined) return unknown('notApplicable');
    const lap = lapValuesFrom(mr.value.m, mr.value.roles, car, role, compound);
    if (!lap.known) return lap;
    const newSet: SetValues = { freshOffset: lap.value.freshOffset, warmupMs: lap.value.warmupMs };
    return known(wholeStopMs(stop, lap.value, newSet, stretchEndFraction.value), Math.max(costs.at, stretchEndFraction.at));
  };
}
