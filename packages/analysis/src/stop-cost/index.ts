// `stop-cost` (race model Plan 2 Task C2; math §2.4; R41, R41b): a pit stop's cost per car and condition, for the car's
// driver role at the frame, from the refined values of `pit-loss` and `pit-stop` (C43: every refined value already
// carries its levels, so no level term is added here), over a source of values and the session's roles (`stopCostFrom`;
// simulator switch Task B); the calculator is its wrapper on the view's point values. A calculator: no topic, no
// insights (C42). The one owner of a stop's laps (`stopLapsMs`), its mixture's mean and draw, and the loss to pit exit.
//
// What each StopCost field reads (entry keys; math §2.4):
// - laneMs        `pit-loss.laneMs.<condition>` of the track (green, vsc, sc);
// - inLapShare    `pit-loss.inLapShare` of the track;
// - stationary    the stop-level mixture (R87): the track's `pit-stop.levelMs.<i>` and `.levelJitterMs`, the level
//                 probabilities the softmax of the track's `pit-stop.levelOdds.<i>` + the car's driver role's
//                 `pit-stop.driverLevelOdds.<i>` against level 3 (an unassigned human: `driver:defaults`, C62c);
// - releaseGapMs  `pit-stop.releaseGapMs` of that profile.
// `pit-stop.repairMs` enters no stop: none's policy says repair in Plan 2 (R41b).
import { known, unknown, type CarId, type EntryKey, type Known, type ModelRoles, type Ms, type PerStopLevel, type ProfileId, type StopCost, type StopCosts, type StopTimeMixture, type StopValues } from '@pitwall/domain';
import { asOfNow, type DeepReadonly, type EngineView, type QuickCalculator } from '@pitwall/engine/readers';
import { outLapRemainderMs, type SetValues } from '../lap-model/from-profiles.ts';
import { DRIVER_LEVEL_ODDS, LEVEL_JITTER_MS, LEVEL_MS, LEVEL_ODDS } from '../pit-stop/entries.ts';
import { probabilities } from '../pit-stop/mixture.ts';
import type { LapValues } from '../shared/lap-formula/index.ts';
import { PIT_LOSS_ESTIMATORS } from '../pit-loss/estimators.ts';
import { PIT_STOP_ESTIMATORS } from '../pit-stop/estimators.ts';
import { modelReads, modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { refinedId } from '../shared/refine/index.ts';
import { driverProfileOf } from '../shared/race-model/roles.ts';

export { STOP_COST_BEHAVIOUR, type StopCostEffect } from './behaviour.ts';

/** The calculator id. */
export const STOP_COST = 'stop-cost';

/** The calculator's output: per car and condition, the stop's cost terms; `unknown` without profiles (C3). */
export type StopCostOutput = Known<DeepReadonly<StopCosts>>;

/** The conditions a stop is costed in. */
type Condition = 'green' | 'vsc' | 'sc';

/** A value no source holds (C3). */
const NONE = unknown('notApplicable');

/** The estimators of every value a stop cost reads (the lane loss and in-lap share: pit-loss's; the stop mixture and release gap: pit-stop's), the only refined outputs it reads (C41). */
const STOP_ESTIMATORS = [...PIT_LOSS_ESTIMATORS, ...PIT_STOP_ESTIMATORS];

/**
 * The stopping car's stop-level mixture (R87): the track's `pit-stop.levelMs.<i>` and `.levelJitterMs` (floored at 0),
 * the level probabilities `probabilities` of the track's `pit-stop.levelOdds.<i>` + the driver role's
 * `pit-stop.driverLevelOdds.<i>` (the track's refined odds hold the race's shift); unknown when any of them is (C3).
 */
function stationaryFrom(read: (profile: ProfileId | null, key: EntryKey) => Known<number>, track: ProfileId, driver: ProfileId | null): Known<StopTimeMixture> {
  const levelMs: Ms[] = [];
  for (const k of LEVEL_MS) {
    const r = read(track, k);
    if (!r.known) return r;
    levelMs.push(r.value);
  }
  const jitter = read(track, LEVEL_JITTER_MS);
  if (!jitter.known) return jitter;
  const odds: number[] = [];
  for (const k of LEVEL_ODDS) {
    const r = read(track, k);
    if (!r.known) return r;
    odds.push(r.value);
  }
  for (let j = 0; j < DRIVER_LEVEL_ODDS.length; j++) {
    const r = read(driver, DRIVER_LEVEL_ODDS[j] as EntryKey);
    if (!r.known) return r;
    odds[j] = (odds[j] as number) + r.value;
  }
  const p = probabilities(odds);
  return known({ levelMs: levelMs as unknown as PerStopLevel<Ms>, probabilities: p as unknown as PerStopLevel<number>, jitterMs: Math.max(0, jitter.value) as Ms }, 0);
}

/** A mixture's mean stationary time: Σ p_i · level_i (the one owner, R87; owners guard `MIXTURE_MEAN`). */
export const meanStationaryMs = (m: DeepReadonly<StopTimeMixture>): Ms => m.levelMs.reduce((sum, level, i) => sum + (m.probabilities[i] ?? 0) * level, 0) as Ms;

/**
 * One drawn stationary time (R87; simulator switch Task B): the level whose cumulative probability first exceeds `u`
 * (u in [0, 1); the last level past rounding), plus `z · jitterMs` (z a standard normal draw).
 */
export function drawStationaryMs(m: DeepReadonly<StopTimeMixture>, u: number, z: number): Ms {
  let cumulative = 0;
  let level = m.levelMs[m.levelMs.length - 1] as number;
  for (let i = 0; i < m.levelMs.length; i++) {
    cumulative += m.probabilities[i] ?? 0;
    if (u < cumulative) {
      level = m.levelMs[i] as number;
      break;
    }
  }
  return (level + z * m.jitterMs) as Ms;
}

/** The loss to pit exit (reviews A15, B14): the lane loss + the mixture's mean stationary time; no remainder, no wait. */
export function rejoinLossMs(stop: DeepReadonly<StopValues>): Ms {
  return (stop.laneMs + meanStationaryMs(stop.stationary)) as Ms;
}

/**
 * Car `car`'s stop cost in `condition` for the role `roles` names now (C39, C62c; R87), from a source of values (the
 * calculator's body, moved; simulator switch Task B): the track's lane loss in `condition` and in-lap share, the stop
 * mixture of the track's levels and the role's odds, the role's release gap. A value the source does not give is unknown
 * on its own (C3): without a car role or a driver profile, the mixture and the release gap.
 */
export function stopCostFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId, condition: Condition): Known<StopCost> {
  return known(stopCostsFrom(m, roles, car)[condition], 0);
}

/** The lane loss's key per condition. */
const LANE_KEY = { green: 'pit-loss.laneMs.green', vsc: 'pit-loss.laneMs.vsc', sc: 'pit-loss.laneMs.sc' } as const satisfies Record<Condition, EntryKey>;

/** Car `car`'s stop cost in every condition (`stopCostFrom`'s, the mixture, release gap and in-lap share read once). */
export function stopCostsFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Record<Condition, StopCost> {
  const rl = roles.raceLength;
  const read = (profile: ProfileId | null, key: EntryKey): Known<number> => (profile === null ? NONE : m.read(profile, key, rl));
  const driver = driverProfileOf(roles, car);
  const stationary = stationaryFrom(read, roles.track, driver);
  const releaseGapMs = read(driver, 'pit-stop.releaseGapMs');
  const inLapShare = read(roles.track, 'pit-loss.inLapShare');
  const of = (c: Condition): StopCost => ({ laneMs: read(roles.track, LANE_KEY[c]), stationary, releaseGapMs, inLapShare });
  return { green: of('green'), vsc: of('vsc'), sc: of('sc') };
}

/**
 * A stop cost's values, plain (the closure and the race model unwrap `StopCost`'s `Known`s here, C50, C51); `null` when
 * any is unknown (C3).
 */
export function stopValuesOf(cost: DeepReadonly<StopCost>): StopValues | null {
  const { laneMs, inLapShare, stationary, releaseGapMs } = cost;
  if (!laneMs.known || !inLapShare.known || !stationary.known || !releaseGapMs.known) return null;
  const s = stationary.value;
  return {
    laneMs: laneMs.value,
    inLapShare: inLapShare.value,
    stationary: { levelMs: [...s.levelMs] as unknown as PerStopLevel<Ms>, probabilities: [...s.probabilities] as unknown as PerStopLevel<number>, jitterMs: s.jitterMs },
    releaseGapMs: releaseGapMs.value,
  };
}

/** A stop's parts (math §2.4; R87): the lane loss's in-lap and out-lap parts, stationary + wait, the out-lap's remainder. */
export type StopParts = { inLapLaneMs: Ms; outLapLaneMs: Ms; stationaryMs: Ms; remainderMs: Ms };

/**
 * A stop's parts, the one sum `stopLapsMs` adds (and `stopCostOverLaps`, and the closure's row detail): the lane loss's
 * in-lap share and the rest of it, `stationaryMs` + `waitMs`, the new set's tyre part outside the pit-exit stretch.
 */
export function stopPartsMs(
  stop: DeepReadonly<Pick<StopValues, 'laneMs' | 'inLapShare'>>,
  lap: Pick<LapValues, 'baseMs'>,
  newSet: SetValues,
  stationaryMs: number,
  waitMs: number,
  stretchEndFraction: number,
): StopParts {
  return {
    inLapLaneMs: stop.inLapShare * stop.laneMs,
    outLapLaneMs: (1 - stop.inLapShare) * stop.laneMs,
    stationaryMs: stationaryMs + waitMs,
    remainderMs: outLapRemainderMs(lap, newSet, stretchEndFraction),
  };
}

/**
 * One stop's in-lap and out-lap (reviews A1, B4; simulator switch Task B), the one owner the closure, the simulator and
 * the DP call: the caller gives each base lap (the green formula without warm-up and fresh offset, or the neutralised or
 * mixed lap under SC or VSC); the in-lap adds the lane loss's in-lap share, the out-lap the rest of it, `stationaryMs`,
 * `waitMs` and the new set's tyre part outside the pit-exit stretch (`outLapRemainderMs`) on its green share
 * `outGreenShare` only (no tyre term acts on a neutralised lap, R83).
 */
export function stopLapsMs(
  stop: DeepReadonly<StopValues>,
  baseInMs: Ms,
  baseOutMs: Ms,
  outGreenShare: number,
  lap: Pick<LapValues, 'baseMs'>,
  newSet: SetValues,
  stationaryMs: Ms,
  waitMs: Ms,
  stretchEndFraction: number,
): { inLapMs: Ms; outLapMs: Ms } {
  const p = stopPartsMs(stop, lap, newSet, stationaryMs, waitMs, stretchEndFraction);
  return { inLapMs: (baseInMs + p.inLapLaneMs) as Ms, outLapMs: (baseOutMs + p.outLapLaneMs + p.stationaryMs + outGreenShare * p.remainderMs) as Ms };
}

/**
 * Every car's stop costs (the calculator): per car and condition `stopCostFrom` on the view's point values
 * (`pointValuesOf` at the roles `rolesOf` names now; C43, R55); unknown without profiles (C3).
 */
function compute(view: DeepReadonly<EngineView>): StopCostOutput {
  const asOf = asOfNow(view as EngineView);
  const roles = rolesOf(asOf);
  if (!roles.known) return roles;
  // only the stop's estimators' values (C41): building every model value at every frame cost ~7 ms a frame
  const points = pointValuesOf(asOf, roles.value, 'live', STOP_ESTIMATORS);
  if (!points.known) return points;
  const m = modelValuesOf(points.value);
  const out: StopCosts = {};
  for (const car of view.live.cars.map((c) => c.id)) {
    out[car] = stopCostsFrom(m, roles.value, car);
  }
  return known(out, (view.profiles as { at: number }).at);
}

export const stopCostCalculator: QuickCalculator<StopCostOutput> = {
  id: STOP_COST,
  kind: 'quick',
  reads: ['identity', ...STOP_ESTIMATORS.map((e) => ({ calculator: refinedId(e.id) })), ...modelReads.filter((d) => typeof d !== 'object')],
  cadence: 'frame',
  compute,
};

/**
 * The double-stack wait (math §2.4, R41): `max(0, first car's box exit + releaseGap − this car's box arrival)` when the
 * team's other car is in the box at this car's arrival (`otherBoxExitMs`), else 0 (`null`: a lone stop).
 */
export function doubleStackWaitMs(c: DeepReadonly<StopCost>, arrivalMs: Ms, otherBoxExitMs: Ms | null): Known<Ms> {
  if (otherBoxExitMs === null) return known(0, 0);
  if (!c.releaseGapMs.known) return c.releaseGapMs;
  return known(Math.max(0, otherBoxExitMs + c.releaseGapMs.value - arrivalMs), c.releaseGapMs.at);
}

/**
 * A stop's cost over its in-lap and out-lap (math §2.4). The in-lap holds the lane loss's in-lap share; the out-lap the
 * rest of it, the stationary time (the mixture's mean Σ p_i · level_i, R87) and the wait (the timing line lies in the pit lane before the box; ruling Q1), and the
 * new set's tyre part outside the pit-exit stretch from C1's lap path only (`outLapRemainderMs`: its lap-1 warm-up whole
 * + `(1 − f) · T · freshOffset`). The old set adds nothing over the stretch (ruling Q3). `stretchEndFraction` is the
 * stretch's end as a fraction of the lap from the timing line, the caller's (ruling Q2); unknown → the out-lap and
 * the total unknown (C3). Beside the totals it returns the parts it sums (R87; C43: no reader recomputes them): the
 * in-lap's lane part (`inLapLaneMs`, the whole in-lap), the out-lap's lane part (`outLapLaneMs`), the stationary part
 * (`stationaryMs`: the mixture's mean plus the wait) and the out-lap's remainder (`remainderMs`); the out-lap is
 * `outLapLaneMs + stationaryMs + remainderMs`.
 */
export function stopCostOverLaps(
  c: DeepReadonly<StopCost>,
  lap: LapValues,
  _oldSet: SetValues,
  newSet: SetValues,
  wait: Ms,
  stretchEndFraction: Known<number>,
): Known<StopCostOverLaps> {
  if (!c.laneMs.known) return c.laneMs;
  if (!c.stationary.known) return c.stationary;
  if (!c.inLapShare.known) return c.inLapShare;
  if (!stretchEndFraction.known) return stretchEndFraction;
  const { inLapLaneMs, outLapLaneMs, stationaryMs, remainderMs } = stopPartsMs({ laneMs: c.laneMs.value, inLapShare: c.inLapShare.value }, lap, newSet, meanStationaryMs(c.stationary.value), wait, stretchEndFraction.value);
  const inLapMs = inLapLaneMs;
  const outLapMs = outLapLaneMs + stationaryMs + remainderMs;
  const at = Math.max(c.laneMs.at, c.stationary.at, c.inLapShare.at, stretchEndFraction.at);
  return known({ inLapMs, outLapMs, totalMs: inLapMs + outLapMs, inLapLaneMs, outLapLaneMs, stationaryMs, remainderMs }, at);
}

/** A stop's cost over its in-lap and out-lap (`stopCostOverLaps`): the totals and the parts they sum. */
export type StopCostOverLaps = {
  inLapMs: Ms;
  outLapMs: Ms;
  totalMs: Ms;
  inLapLaneMs: Ms;
  outLapLaneMs: Ms;
  stationaryMs: Ms;
  remainderMs: Ms;
};
