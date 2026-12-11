// `stop-cost` (race model Plan 2 Task C2; math §2.4; R41, R41b): a pit stop's cost per car and condition, for the car's
// driver role at the frame, from the refined outputs of `pit-loss` and `pit-stop` (C43: every refined value already
// carries its levels, so no level term is added here), read per role through `profileFor` (C39). A calculator: no
// topic, no insights (C42). No unit calls it yet; Plan 3 switches the readers of `PitLosses.lossMs` to it.
//
// What each StopCost field reads (entry keys; math §2.4):
// - laneMs        `pit-loss.laneMs.<condition>` of the track (green, vsc, sc);
// - inLapShare    `pit-loss.inLapShare` of the track;
// - stationary    the stop-level mixture (R87): the track's `pit-stop.levelMs.<i>` and `.levelJitterMs`, the level
//                 probabilities the softmax of the track's `pit-stop.levelOdds.<i>` + the car's driver role's
//                 `pit-stop.driverLevelOdds.<i>` against level 3 (an unassigned human: `driver:defaults`, C62c);
// - releaseGapMs  `pit-stop.releaseGapMs` of that profile.
// `pit-stop.repairMs` enters no stop: none's policy says repair in Plan 2 (R41b).
import {
  known,
  unknown,
  valueAt,
  type CarId,
  type EntryKey,
  type Known,
  type ModelRoles,
  type Ms,
  type PerStopLevel,
  type ProfileId,
  type ProfilesView,
  type ProfileValue,
  type StopCost,
  type StopCosts,
  type StopTimeMixture,
  type StopValues,
} from '@pitwall/domain';
import type { ModelValues } from '../shared/model-values/index.ts';
import { driverRoleNow, profileFor, type CalculatorId, type DeepReadonly, type EngineView, type QuickCalculator } from '@pitwall/engine/readers';
import { outLapRemainderMs, type SetValues } from '../lap-model/from-profiles.ts';
import { PIT_LOSS_REFINED } from '../pit-loss/refined.ts';
import { DRIVER_LEVEL_ODDS, LEVEL_JITTER_MS, LEVEL_MS, LEVEL_ODDS } from '../pit-stop/entries.ts';
import { probabilities } from '../pit-stop/mixture.ts';
import { PIT_STOP_REFINED } from '../pit-stop/refined.ts';
import type { RefinedValues } from '../shared/entries/refined.ts';
import type { LapValues } from '../shared/lap-formula/index.ts';
import { STOP_COST_BEHAVIOUR, type StopCostEffect } from './behaviour.ts';

export { STOP_COST_BEHAVIOUR, type StopCostEffect } from './behaviour.ts';

/** The calculator id. */
export const STOP_COST = 'stop-cost';

/** The calculator's output: per car and condition, the stop's cost terms; `unknown` without profiles (C3). */
export type StopCostOutput = Known<DeepReadonly<StopCosts>>;

const CONDITIONS = ['green', 'vsc', 'sc'] as const;

/** The profile an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

type Refined = Known<DeepReadonly<RefinedValues>['byProfile']>;

/** A refined output's values by profile; `unknown` when the output is absent or unknown (C3). */
function refinedOf(view: DeepReadonly<EngineView>, id: CalculatorId): Refined {
  const out = view.outputs.get(id) as Known<DeepReadonly<RefinedValues>> | undefined;
  if (out === undefined) return unknown('notApplicable');
  if (!out.known) return out;
  return known(out.value.byProfile, out.at);
}

/** Profile `profile`'s refined value of `key` (pooled: no `pit-loss` or `pit-stop` entry holds a value per setting). */
function valueOf(refined: Refined, profile: ProfileId | null, key: EntryKey): Known<number> {
  if (!refined.known) return refined;
  if (profile === null || !Object.hasOwn(refined.value, profile)) return unknown('notApplicable');
  const values = refined.value[profile] as Readonly<Record<EntryKey, ProfileValue>>;
  if (!Object.hasOwn(values, key)) return unknown('notApplicable');
  return valueAt(values, key, 'unknown').value;
}

/**
 * The driver role of `car` at the frame: the engine's one reader (`driverRoleNow`, C39), mapped by the behaviour table
 * (C44); `undefined` without an open car-driver span.
 */
function roleAt(view: DeepReadonly<EngineView>, car: CarId): StopCostEffect['role'] | undefined {
  const role = driverRoleNow(view as EngineView, car);
  return role === null ? undefined : (STOP_COST_BEHAVIOUR['car-driver']?.[role] as StopCostEffect).role;
}

/** The profile the role names (an unassigned human: `driver:defaults`, C62c); `null` without a role or a profile. */
function driverProfile(profiles: DeepReadonly<ProfilesView>, car: CarId, role: StopCostEffect['role'] | undefined): ProfileId | null {
  if (role === undefined) return null;
  const p = profileFor(profiles, { kind: role, car });
  return p ?? (role === 'humanDriver' ? DRIVER_DEFAULTS : null);
}

/**
 * The stopping car's stop-level mixture (R87): the track's `pit-stop.levelMs.<i>` and `.levelJitterMs` (floored at 0),
 * the level probabilities `probabilities` of the track's `pit-stop.levelOdds.<i>` + the driver role's
 * `pit-stop.driverLevelOdds.<i>` (the track's refined odds hold the race's shift); unknown when any of them is (C3).
 */
function stationaryOf(stops: Refined, track: ProfileId | null, driver: ProfileId | null): Known<StopTimeMixture> {
  const reads = [
    ...LEVEL_MS.map((k) => valueOf(stops, track, k)),
    valueOf(stops, track, LEVEL_JITTER_MS),
    ...LEVEL_ODDS.map((k) => valueOf(stops, track, k)),
    ...DRIVER_LEVEL_ODDS.map((k) => valueOf(stops, driver, k)),
  ];
  for (const r of reads) if (!r.known) return r;
  const x = reads.map((r) => (r as { value: number }).value);
  const n = LEVEL_MS.length;
  const levelMs = x.slice(0, n) as Ms[];
  const jitterMs = Math.max(0, x[n] as number) as Ms;
  const trackOdds = x.slice(n + 1, n + 1 + LEVEL_ODDS.length);
  const roleOdds = x.slice(n + 1 + LEVEL_ODDS.length);
  const at = Math.max(...reads.map((r) => (r as { at: number }).at));
  const p = probabilities(trackOdds.map((t, j) => t + (roleOdds[j] as number)));
  return known({ levelMs: levelMs as unknown as PerStopLevel<Ms>, probabilities: p as unknown as PerStopLevel<number>, jitterMs }, at);
}

/** A mixture's mean stationary time: Σ p_i · level_i (the one owner, R87; owners guard `MIXTURE_MEAN`). */
export const meanStationaryMs = (m: DeepReadonly<StopTimeMixture>): Ms => m.levelMs.reduce((sum, level, i) => sum + (m.probabilities[i] ?? 0) * level, 0) as Ms;

/**
 * One drawn stationary time (R87; simulator switch Task B): the level whose cumulative probability first exceeds `u`
 * (u in [0, 1)), plus `z · jitterMs`. Type-only stub of the test phase.
 */
export declare function drawStationaryMs(m: DeepReadonly<StopTimeMixture>, u: number, z: number): Ms;

/** The loss to pit exit (review A15, B14): the lane loss + the mixture's mean stationary time. Type-only stub of the test phase. */
export declare function rejoinLossMs(stop: DeepReadonly<StopValues>): Ms;

/**
 * Car `car`'s stop cost in `condition` for the role `roles` names now, from a source of values (simulator switch Task B;
 * the calculator's body, moved). Type-only stub of the test phase.
 */
export declare function stopCostFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId, condition: 'green' | 'vsc' | 'sc'): Known<StopCost>;

/**
 * One stop's in-lap and out-lap (reviews A1, B4; simulator switch Task B), the one owner the closure, the simulator and
 * the DP call: the caller gives each base lap (the green formula without warm-up and fresh offset, or the neutralised or
 * mixed lap under SC or VSC); the in-lap adds the lane loss's in-lap share, the out-lap the rest of it, `stationaryMs`,
 * `waitMs` and the new set's tyre part outside the pit-exit stretch (`outLapRemainderMs`) on its green share
 * `outGreenShare` only. Type-only stub of the test phase.
 */
export declare function stopLapsMs(
  stop: DeepReadonly<StopValues>,
  baseInMs: Ms,
  baseOutMs: Ms,
  outGreenShare: number,
  lap: Pick<LapValues, 'baseMs'>,
  newSet: SetValues,
  stationaryMs: Ms,
  waitMs: Ms,
  stretchEndFraction: number,
): { inLapMs: Ms; outLapMs: Ms };

function compute(view: DeepReadonly<EngineView>): StopCostOutput {
  const profiles = view.profiles;
  if (!profiles.known) return profiles;
  const lanes = refinedOf(view, PIT_LOSS_REFINED);
  const stops = refinedOf(view, PIT_STOP_REFINED);
  const track = profileFor(profiles.value, { kind: 'track' });
  const inLapShare = valueOf(lanes, track, 'pit-loss.inLapShare');
  const laneMs = Object.fromEntries(CONDITIONS.map((c) => [c, valueOf(lanes, track, `pit-loss.laneMs.${c}`)])) as Record<(typeof CONDITIONS)[number], Known<Ms>>;

  const out: StopCosts = {};
  for (const car of view.live.cars.map((c) => c.id)) {
    const driver = driverProfile(profiles.value, car, roleAt(view, car));
    const stationary = stationaryOf(stops, track, driver);
    const releaseGapMs = valueOf(stops, driver, 'pit-stop.releaseGapMs');
    out[car] = Object.fromEntries(CONDITIONS.map((c) => [c, { laneMs: laneMs[c], stationary, releaseGapMs, inLapShare }])) as StopCosts[CarId];
  }
  return known(out, profiles.at);
}

export const stopCostCalculator: QuickCalculator<StopCostOutput> = {
  id: STOP_COST,
  kind: 'quick',
  reads: ['identity', 'decisions','spans:car-driver', { calculator: PIT_LOSS_REFINED }, { calculator: PIT_STOP_REFINED }],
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
  const lane = c.laneMs.value;
  const share = c.inLapShare.value;
  const inLapLaneMs = share * lane;
  const outLapLaneMs = (1 - share) * lane;
  const stationaryMs = meanStationaryMs(c.stationary.value) + wait;
  const remainderMs = outLapRemainderMs(lap, newSet, stretchEndFraction.value);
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
