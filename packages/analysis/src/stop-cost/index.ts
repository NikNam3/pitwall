// `stop-cost` (race model Plan 2 Task C2; math §2.4; R41, R41b): a pit stop's cost per car and condition, for the car's
// driver role at the frame, from the refined outputs of `pit-loss` and `pit-stop` (C43: every refined value already
// carries its levels, so no level term is added here), read per role through `profileFor` (C39). A calculator: no
// topic, no insights (C42). No unit calls it yet; Plan 3 switches the readers of `PitLosses.lossMs` to it.
//
// What each StopCost field reads (entry keys; math §2.4):
// - laneMs        `pit-loss.laneMs.<condition>` of the track (green, vsc, sc);
// - inLapShare    `pit-loss.inLapShare` of the track;
// - stationary    the stop-level mixture (R87): today a mechanical port, one level `pit-stop.stopMs` of the car's driver
//                 role's profile (an unassigned human: `driver:defaults`, C62c) with jitter `pit-stop.noiseMs`;
//                 FIXRUN5 reads `pit-stop.levelMs.*`, `.levelJitterMs` and the odds instead (`stationaryOf`);
// - releaseGapMs  `pit-stop.releaseGapMs` of that profile.
// `pit-stop.repairMs` enters no stop: none's policy says repair in Plan 2 (R41b).
import { known, unknown, valueAt, type CarId, type EntryKey, type Known, type Ms, type ProfileId, type ProfilesView, type ProfileValue, type StopCost, type StopCosts, type StopTimeMixture } from '@pitwall/domain';
import { driverRoleNow, profileFor, type CalculatorId, type DeepReadonly, type EngineView, type QuickCalculator } from '@pitwall/engine/readers';
import { outLapRemainderMs, type SetValues } from '../lap-model/from-profiles.ts';
import { PIT_LOSS_REFINED } from '../pit-loss/refined.ts';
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
 * The stopping car's stop-level mixture (R87). Supervisor pre-step, a mechanical port of the normal stop time: every
 * level at `pit-stop.stopMs`, all its chance on level 3, jitter `pit-stop.noiseMs` (floored at 0). FIXRUN5's worker
 * replaces it with the track's `pit-stop.levelMs.*` and `.levelJitterMs` and the role's level probabilities.
 */
function stationaryOf(stops: Refined, driver: ProfileId | null): Known<StopTimeMixture> {
  const stopMs = valueOf(stops, driver, 'pit-stop.stopMs');
  if (!stopMs.known) return stopMs;
  const noise = valueOf(stops, driver, 'pit-stop.noiseMs');
  if (!noise.known) return noise;
  const level = stopMs.value as Ms;
  return known({ levelMs: [level, level, level], probabilities: [0, 0, 1], jitterMs: Math.max(0, noise.value) as Ms }, Math.max(stopMs.at, noise.at));
}

/** A mixture's mean stationary time: Σ p_i · level_i. */
const meanStationaryMs = (m: DeepReadonly<StopTimeMixture>): Ms => m.levelMs.reduce((sum, level, i) => sum + (m.probabilities[i] ?? 0) * level, 0) as Ms;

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
    const stationary = stationaryOf(stops, driver);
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
 * rest of it, the stationary time (the mixture's mean: a mechanical port, FIXRUN5's to settle) and the wait (the timing line lies in the pit lane before the box; ruling Q1), and the
 * new set's tyre part outside the pit-exit stretch from C1's lap path only (`outLapRemainderMs`: its lap-1 warm-up whole
 * + `(1 − f) · T · freshOffset`). The old set adds nothing over the stretch (ruling Q3). `stretchEndFraction` is the
 * stretch's end as a fraction of the lap from the timing line, the caller's (ruling Q2); unknown → the out-lap and
 * the total unknown (C3).
 */
export function stopCostOverLaps(
  c: DeepReadonly<StopCost>,
  lap: LapValues,
  _oldSet: SetValues,
  newSet: SetValues,
  wait: Ms,
  stretchEndFraction: Known<number>,
): Known<{ inLapMs: Ms; outLapMs: Ms; totalMs: Ms }> {
  if (!c.laneMs.known) return c.laneMs;
  if (!c.stationary.known) return c.stationary;
  if (!c.inLapShare.known) return c.inLapShare;
  if (!stretchEndFraction.known) return stretchEndFraction;
  const lane = c.laneMs.value;
  const share = c.inLapShare.value;
  const inLapMs = share * lane;
  const outLapMs = (1 - share) * lane + meanStationaryMs(c.stationary.value) + wait + outLapRemainderMs(lap, newSet, stretchEndFraction.value);
  const at = Math.max(c.laneMs.at, c.stationary.at, c.inLapShare.at, stretchEndFraction.at);
  return known({ inLapMs, outLapMs, totalMs: inLapMs + outLapMs }, at);
}
