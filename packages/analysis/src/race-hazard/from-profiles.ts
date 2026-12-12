// `race-hazard` on profiles (race model, Plan 2 task C4; C39, C43, C62a, C62b): the remaining race's SC and VSC chances
// per lap from `race-hazard-refined`'s refined rates, the track file's lap-1 and by-fraction shape normalised to them,
// and the durations from the refined `scLaps` / `vscLaps`. The unit's calculator publishes it (simulator switch Task H).
//
// The rule over the table is the unit's own (`raceHazardWith`: the lobby factor on top, no start under or the lap after
// a neutralisation, the laps left of one out now); only the table differs (supervisor rulings Q1–Q3):
// - each condition's chances are the file's scaled by one factor, so that their mean over laps 1..totalLaps of this race
//   equals the refined rate (the rate's exposure is every race lap, lap 1 included);
// - each duration pmf keeps the file's shape, its support shifted so its mean equals the refined mean duration (a
//   fractional shift splits a lap's mass linearly between the two whole laps around it; mass below 1 lap moves to 1).
import { known, unknown, type EntryKey, type Known, type ModelContext, type ModelRoles, type RaceHazard, type RaceHazardTable, type TrackHazard } from '@pitwall/domain';
import { profileFor, type AsOfView, type CalculatorId, type DeepReadonly } from '@pitwall/engine/readers';
import { modelValuesOf, pointValuesOf, type ModelValues } from '../shared/model-values/index.ts';
import { refinedId } from '../shared/refine/index.ts';
import { chancesOn, raceHazardWith } from './asof.ts';
import { RACE_HAZARD_ESTIMATORS } from './estimators.ts';

type Refined = { sc: number; vsc: number; scLaps: number; vscLaps: number };

const KEYS = { sc: 'race-hazard.sc', vsc: 'race-hazard.vsc', scLaps: 'race-hazard.scLaps', vscLaps: 'race-hazard.vscLaps' } as const;

/** The track role's refined rates and mean durations from a source of values, at the race's setting where the entry has one (R68). */
function refinedFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>): Known<Refined> {
  const read = (key: EntryKey): Known<number> => m.read(roles.track, key, roles.raceLength);
  const sc = read(KEYS.sc);
  const vsc = read(KEYS.vsc);
  const scLaps = read(KEYS.scLaps);
  const vscLaps = read(KEYS.vscLaps);
  if (!sc.known) return sc;
  if (!vsc.known) return vsc;
  if (!scLaps.known) return scLaps;
  if (!vscLaps.known) return vscLaps;
  return known({ sc: sc.value, vsc: vsc.value, scLaps: scLaps.value, vscLaps: vscLaps.value }, 0);
}

/** The pmf's mean in laps (index 0 = 1 lap). */
const meanLaps = (pmf: readonly number[]): number => pmf.reduce((s, p, i) => s + p * (i + 1), 0);

/** `pmf` (normalised) with its support shifted by `d` laps: a fractional position split between its two whole laps, below 1 lap at 1. */
function shifted(pmf: readonly number[], d: number): number[] {
  const out: number[] = [];
  const add = (lap: number, p: number) => {
    const i = Math.max(1, lap) - 1;
    while (out.length <= i) out.push(0);
    out[i] = (out[i] ?? 0) + p;
  };
  pmf.forEach((p, i) => {
    const at = i + 1 + d;
    const lower = Math.floor(at);
    const frac = at - lower;
    add(lower, p * (1 - frac));
    if (frac > 0) add(lower + 1, p * frac);
  });
  // trailing zeros carry nothing
  while (out.length > 1 && out.at(-1) === 0) out.pop();
  return out;
}

/** `meanLaps(shifted(pmf, d))` without building the pmf: each mass at its two whole laps, below 1 lap at 1. */
function shiftedMean(pmf: readonly number[], d: number): number {
  let mean = 0;
  for (let i = 0; i < pmf.length; i++) {
    const p = pmf[i] as number;
    const at = i + 1 + d;
    const lower = Math.floor(at);
    const frac = at - lower;
    mean += Math.max(1, lower) * p * (1 - frac);
    if (frac > 0) mean += Math.max(1, lower + 1) * p * frac;
  }
  return mean;
}

/**
 * The file's duration pmf shifted so its mean is `target` laps: by `target − file mean`; where mass below 1 lap moved to
 * 1 raises the mean, the shift that gives `target` (the mean grows with the shift; a target below 1 lap gives 1 lap).
 */
function durationWith(file: readonly number[], target: number): number[] {
  const total = file.reduce((s, p) => s + p, 0);
  const pmf = total > 0 ? file.map((p) => p / total) : [1];
  const direct = shifted(pmf, target - meanLaps(pmf));
  if (Math.abs(meanLaps(direct) - target) <= 1e-12) return direct;
  // the clamp at 1 lap raised the mean: bisect the shift between all mass at 1 lap and the direct shift
  let lo = 1 - pmf.length;
  let hi = target - meanLaps(pmf);
  if (shiftedMean(pmf, lo) >= target) return shifted(pmf, lo);
  for (let n = 0; n < 100 && hi - lo > 1e-12; n++) {
    const mid = (lo + hi) / 2;
    if (shiftedMean(pmf, mid) < target) lo = mid;
    else hi = mid;
  }
  return shifted(pmf, (lo + hi) / 2);
}

/** The file's table with its chances scaled to the refined rates over laps 1..`total` and its durations shifted to the refined means. */
function tableOn(file: DeepReadonly<TrackHazard>, total: number, r: Refined): Known<DeepReadonly<TrackHazard>> {
  let sumSc = 0;
  let sumVsc = 0;
  for (let lap = 1; lap <= total; lap++) {
    const c = chancesOn(file, lap, total);
    sumSc += c.sc;
    sumVsc += c.vsc;
  }
  // a file whose shape is 0 on every lap places no rate (C3)
  if ((sumSc <= 0 && r.sc > 0) || (sumVsc <= 0 && r.vsc > 0)) return unknown('insufficientData');
  const kSc = sumSc > 0 ? (r.sc * total) / sumSc : 0;
  const kVsc = sumVsc > 0 ? (r.vsc * total) / sumVsc : 0;
  return known(
    {
      races: file.races,
      lapOne: { sc: kSc * file.lapOne.sc, vsc: kVsc * file.lapOne.vsc },
      byFraction: file.byFraction.map((b) => ({ upTo: b.upTo, sc: kSc * b.sc, vsc: kVsc * b.vsc })),
      durationLaps: { sc: durationWith(file.durationLaps.sc, r.scLaps), vsc: durationWith(file.durationLaps.vsc, r.vscLaps) },
    },
    0,
  );
}

/**
 * The race's hazard table from a source of values (simulator switch Task B): today's table (`tableOn`, the track file's
 * shape at the track role's refined rates and mean durations) over `ctx.hazardFile` for a race of `ctx.lapsTotal` laps,
 * per lap 1…lapsTotal its SC and VSC chance × the context's lobby factor (`lobbyFactorAt`'s, Task H round 2), the
 * durations' pmfs. Unknown without a hazard file, a race length or a lobby factor (absent or `null`: the setting not
 * received), or when a refined value is unknown (C3).
 */
export function hazardTableFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, ctx: DeepReadonly<ModelContext>): Known<RaceHazardTable> {
  const refined = refinedFrom(m, roles);
  if (!refined.known) return refined;
  if (ctx.hazardFile === null) return unknown('notApplicable');
  const total = ctx.lapsTotal;
  if (!(total > 0)) return unknown('insufficientData');
  const lobbyFactor = ctx.lobbyFactor;
  if (lobbyFactor === undefined || lobbyFactor === null) return unknown('notReceived');
  const table = tableOn(ctx.hazardFile, total, refined.value);
  if (!table.known) return table;
  const byLap: RaceHazardTable['byLap'] = [];
  for (let lap = 1; lap <= total; lap++) {
    const c = chancesOn(table.value, lap, total);
    byLap.push({ lap, sc: lobbyFactor * c.sc, vsc: lobbyFactor * c.vsc });
  }
  return known({ byLap, durationLaps: { sc: [...table.value.durationLaps.sc], vsc: [...table.value.durationLaps.vsc] }, lobbyFactor }, 0);
}

/** The refined outputs the hazard's values come from: its own estimators' (`refined:<id>`), the only ones it reads (C41). */
export const HAZARD_REFINED_READS: readonly CalculatorId[] = RACE_HAZARD_ESTIMATORS.map((e) => refinedId(e.id));

/**
 * `view` whose outputs are only the hazard's own refined outputs (`HAZARD_REFINED_READS`): the point values the one source
 * (`pointValuesOf`) takes from them hold every value the hazard reads, and no other unit's output is read (C41).
 */
function withOwnOutputs(view: AsOfView): AsOfView {
  const outputs = new Map<CalculatorId, unknown>();
  for (const id of HAZARD_REFINED_READS) if (view.outputs.has(id)) outputs.set(id, view.outputs.get(id));
  // the rest of the view read through `view` itself (its getters stay lazy, C41)
  return Object.create(view, { outputs: { value: outputs, enumerable: true } }) as AsOfView;
}

const NO_TYRES: ModelRoles['tyres'] = { soft: null, medium: null, hard: null, inter: null, wet: null };

/**
 * The roles the hazard reads (C62c): the track's profile (`profileFor`, the one resolver of a role) and the session's
 * setting; no car or tyre role (their values never enter the hazard). Unknown without profiles (C3).
 */
function trackRolesOf(view: AsOfView): Known<ModelRoles> {
  if (!view.profiles.known) return view.profiles;
  const track = profileFor(view.profiles.value, { kind: 'track' });
  if (track === null) return unknown('notApplicable');
  return known({ track, cars: [], tyres: NO_TYRES, raceLength: view.fixed.raceLength }, 0);
}

/**
 * The remaining race's hazard as of `view`'s frame, on the refined values of the track role's profile: `raceHazardWith`
 * over the table `hazardTableFrom` builds, its values the view's point values (`pointValuesOf`, C43) of `target`: the
 * refined outputs' `live` values, or planning's `'next'` (R92). Every caller names its target.
 */
export function raceHazardFromProfiles(view: AsOfView, target: 'live' | 'next'): RaceHazard {
  const roles = trackRolesOf(view);
  if (!roles.known) return roles;
  const points = pointValuesOf(withOwnOutputs(view), roles.value, target);
  if (!points.known) return points;
  const refined = refinedFrom(modelValuesOf(points.value), roles.value);
  if (!refined.known) return refined;
  return raceHazardWith(view, (file, total) => tableOn(file, total, refined.value));
}
