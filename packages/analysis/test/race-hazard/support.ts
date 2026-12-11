// Shared pieces of the `race-hazard` tests (SP4.3b spec §5.2, plan 4.3b1 Task 16): a hazard table, the track holding
// it, the expected per-lap chance by the ruling's rule (R22: lap 1 from `lapOne`, lap n ≥ 2 from the first `byFraction`
// bin with `upTo` ≥ (n − 0.5) / totalLaps), the conditioned duration pmf, and the unit computed both ways: its
// scheduled run (`compute`) and its as-of form, each through the guarded view of what the calculator declares (C41).
//
// Simulator switch Task H: the calculator publishes `raceHazardFromProfiles` (the refined rates of the track role's
// profile over the file's shape, durations shifted to the refined means). Every view here carries a run snapshot naming
// `track:3` for the track role and `race-hazard-refined`'s output (with each estimator's `refined:<id>` beside it, as the
// scheduler holds both); unless a test plants other values, the refined rates are the file's own over the race's laps
// and the refined durations the file's means, so the table the rule runs over is the file's (`fileRefined`).
import {
  known,
  RACE_LENGTHS,
  type Association,
  type EntryKey,
  type Known,
  type ProfileId,
  type ProfileValue,
  type RunSnapshots,
  type TrackData,
  type TrackDefault,
  type TrackHazard,
} from '@pitwall/domain';
import { asOfNow, type AsOfView, type Calculator, type DeepReadonly, type Dependency, type EngineView, type SchedulerInput } from '@pitwall/engine/readers';
import { expect } from 'vitest';
import { NO_DRIVERS, NO_PRIORS } from '../../../../test-support/builders/index.ts';
import { zandvoortTrack } from '../../../../test-support/track.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { raceHazardFromProfiles } from '../../src/race-hazard/from-profiles.ts';
import { RACE_HAZARD, RACE_HAZARD_REFINED, type RaceHazardOutput } from '../../src/race-hazard/index.ts';
import { CALCULATORS } from '../units.ts';
import { GAPS } from '../../src/gaps/index.ts';
import { withGaps } from '../gaps/output.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';

/**
 * What the unit reads besides the refined outputs (the brief's interfaces, C41): the session (totalLaps, the lobby
 * setting, the race-length setting), the race's session phase, the weekend phase, the laps, `gaps` (SP4.3c Task 6, O10:
 * the leader's progress is `gaps`'), and `decisions` with the profiles (C39). Which refined outputs it declares is the
 * curve's owner's (`raceHazardFromProfiles`); every test runs through the guarded view of the calculator's own reads.
 */
export const READS: readonly Dependency[] = ['session', 'spans:session-phase-race', 'spans:weekend-phase', 'laps', { calculator: GAPS }, 'decisions'];

/** The refined values the hazard reads: the SC and VSC rates per race lap and the mean durations in laps. */
export type Refined = { sc: number; vsc: number; scLaps: number; vscLaps: number };

/** The track role's profile in these views. */
export const TRACK_PROFILE: ProfileId = 'track:3';
const ASSOCIATION: Association = { track: TRACK_PROFILE, car: [], tyre: {}, aiDriver: [], humanDriver: [] };

/** The pmf's mean in laps (index 0 = 1 lap). */
export const meanLaps = (pmf: readonly number[]): number => {
  const total = pmf.reduce((s, p) => s + p, 0);
  return pmf.reduce((s, p, i) => s + (p / total) * (i + 1), 0);
};

/** The file's own rates over laps 1..`total` and its mean durations: the refined values that give back the file's table. */
export function fileRefined(hazard: DeepReadonly<TrackHazard>, total: number): Refined {
  let sc = 0;
  let vsc = 0;
  for (let lap = 1; lap <= total; lap++) {
    sc += chanceOn(hazard, lap, total, 'sc');
    vsc += chanceOn(hazard, lap, total, 'vsc');
  }
  return { sc: sc / total, vsc: vsc / total, scLaps: meanLaps(hazard.durationLaps.sc), vscLaps: meanLaps(hazard.durationLaps.vsc) };
}

/** One profile's refined values of the hazard's entries: every key, pooled and at every race-length setting, `r`'s. */
function hazardValues(r: Refined): Record<EntryKey, ProfileValue> {
  const values: Record<EntryKey, ProfileValue> = {};
  for (const [key, value] of [['race-hazard.sc', r.sc], ['race-hazard.vsc', r.vsc], ['race-hazard.scLaps', r.scLaps], ['race-hazard.vscLaps', r.vscLaps]] as const) {
    values[key] = pv(value, 0.005);
    for (const s of RACE_LENGTHS) values[`${key}#${s}`] = pv(value, 0.005);
  }
  return values;
}

/** The run snapshot of these views (C62a): the track role names `TRACK_PROFILE`, holding `r` unrefined. */
export const runSnapshotsOf = (r: Refined): RunSnapshots => ({
  start: 'H',
  startAt: null,
  snapshots: { H: { fingerprint: 'H', start: ASSOCIATION, values: { [TRACK_PROFILE]: hazardValues(r) } } },
});

/** `race-hazard-refined`'s output with `r` for the track role's profile, and each estimator's `refined:<id>` beside it. */
export const refinedOutputs = (r: Refined): Map<string, unknown> =>
  withEstimatorOutputs(new Map([[RACE_HAZARD_REFINED, known({ byProfile: { [TRACK_PROFILE]: hazardValues(r) } }, 0)]]));

/** The refined values the view's own file gives back (`fileRefined`); a view without a file or race laps any. */
function ownRefined(view: EngineView, total = view.live.session.totalLaps): Refined {
  const track = view.track;
  const hazard = track.known && track.value.defaults.hazard.known ? track.value.defaults.hazard.value.value : HAZARD;
  return fileRefined(hazard, total > 0 ? total : 1);
}

/**
 * `view` with the run snapshot in force and the refined outputs: `refined`, else the file's own (`ownRefined`, over
 * `total` laps, default the session's). A view already holding profiles keeps them; its outputs are kept beside.
 */
export function withHazardProfiles(view: EngineView, refined?: Refined, total?: number): EngineView {
  const r = refined ?? ownRefined(view, total);
  const outputs = new Map<string, unknown>(refinedOutputs(r));
  for (const [id, out] of view.outputs) outputs.set(id, out);
  const snapshot = runSnapshotsOf(r).snapshots['H']!;
  const profiles: EngineView['profiles'] = view.profiles.known ? view.profiles : known({ snapshot: 'H', association: snapshot.start, values: snapshot.values }, 0);
  return { ...view, profiles, outputs };
}

/** The unit's as-of form, the one the calculator publishes (`raceHazardFromProfiles` on the refined outputs' `live`). */
export const hazardAsOf = (view: AsOfView): RaceHazardOutput => raceHazardFromProfiles(view, 'live');

/** A hazard table whose bins and pmfs are easy to tell apart. */
export const HAZARD: TrackHazard = {
  races: 10,
  lapOne: { sc: 0.2, vsc: 0.03 },
  byFraction: [
    { upTo: 0.25, sc: 0.016, vsc: 0.006 },
    { upTo: 0.5, sc: 0.011, vsc: 0.008 },
    { upTo: 0.75, sc: 0.013, vsc: 0.007 },
    { upTo: 1, sc: 0.01, vsc: 0.005 },
  ],
  durationLaps: { sc: [0.1, 0.2, 0.4, 0.3], vsc: [0.5, 0.4, 0.1] },
};

/** A track (Zandvoort's file) whose hazard default is `hazard`. */
export const trackWith = (hazard: Known<TrackDefault<TrackHazard>>): EngineView['track'] => {
  const track: TrackData = zandvoortTrack();
  return known({ ...track, defaults: { ...track.defaults, hazard } }, 0);
};

/** The track of the tests: `HAZARD` as its default. */
export const TRACK: EngineView['track'] = trackWith(known({ value: HAZARD, source: 'test' }, 0));

/** The table's start chance of `kind` on lap `lap` of a `total`-lap race, by ruling R22, times `factor`. */
export function chanceOn(hazard: DeepReadonly<TrackHazard>, lap: number, total: number, kind: 'sc' | 'vsc', factor = 1): number {
  if (lap === 1) return factor * hazard.lapOne[kind];
  const fraction = (lap - 0.5) / total;
  const bin = hazard.byFraction.find((b) => b.upTo >= fraction);
  if (bin === undefined) throw new Error(`chanceOn: no bin for fraction ${fraction}`);
  return factor * bin[kind];
}

/** The duration pmf `pmf` (index 0 = 1 lap) conditioned on `run` laps run: the pmf of the laps left (index 0 = it ends this lap). */
export function conditioned(pmf: readonly number[], run: number): number[] {
  const rest = pmf.slice(run);
  const total = rest.reduce((s, p) => s + p, 0);
  return rest.map((p) => p / total);
}

/** `actual` is the pmf `expected`, entry by entry within 1e-9, of the same length. */
export function expectPmf(actual: readonly number[] | undefined, expected: readonly number[], label = ''): void {
  expect(actual, label).toBeDefined();
  expect(actual!.length, `${label} length`).toBe(expected.length);
  expected.forEach((p, i) => expect(actual![i], `${label}[${i}]`).toBeCloseTo(p, 9));
}

/** The registered calculator (the package exports it for the feature to register, `src/index.ts`). */
export function raceHazardCalculator(): Calculator & { kind: 'quick'; compute(view: EngineView): unknown } {
  const calc = CALCULATORS.find((c) => c.id === RACE_HAZARD);
  if (calc === undefined) throw new Error('race-hazard: the package exports no calculator race-hazard (src/index.ts)');
  if (calc.kind !== 'quick') throw new Error('race-hazard: not a quick calculator');
  return calc;
}

/**
 * The unit's output on `view`: its as-of form over the current view (`asOfNow`) and its scheduled run (`compute`), both
 * through the guarded view of what the calculator declares (C41), and both the same. A view without `gaps`' output gets
 * the calculator's own over its crossings (`withGaps`), as the scheduler runs `gaps` before it; a view without profiles
 * gets the run snapshot and the refined outputs (`withHazardProfiles`: `refined`, else the file's own).
 */
export function hazardOf(given: EngineView, refined?: Refined): RaceHazardOutput {
  const view = withHazardProfiles(given.outputs.has(GAPS) ? given : withGaps(given), refined);
  const calc = raceHazardCalculator();
  const asOf = hazardAsOf(asOfNow(guardedView(view, calc.reads, { unit: RACE_HAZARD })));
  const scheduled = calc.compute(guardedView(view, calc.reads, { unit: RACE_HAZARD })) as RaceHazardOutput;
  expect(scheduled).toEqual(asOf);
  return scheduled;
}

/**
 * The scheduler input of a view (C39): no priors; the run snapshot of `refined` (else the file's own rates over the
 * view's race, `fileRefined`), as the bridge hands it over.
 */
export const inputOfView = (view: EngineView, refined?: Refined): SchedulerInput => {
  const { outputs: _outputs, priors: _priors, drivers: _drivers, profiles: _profiles, ...rest } = view;
  return { ...rest, priors: NO_PRIORS, drivers: NO_DRIVERS, profiles: runSnapshotsOf(refined ?? ownRefined(view)) };
};

/**
 * Stand-ins for the refined calculators the hazard reads (every `{ calculator }` it declares besides `gaps`), each
 * publishing its output for refined values `r`, so a scheduler holds what the hazard reads without the estimators' own
 * chains.
 */
export function refinedStandIns(r: Refined): Calculator[] {
  const outputs = refinedOutputs(r);
  return raceHazardCalculator()
    .reads.flatMap((d) => (typeof d === 'object' && d.calculator !== GAPS ? [d.calculator] : []))
    .map((id) => ({ id, kind: 'quick', reads: [], cadence: 'frame', compute: () => outputs.get(id) ?? known(null, 0) }));
}

/** The duration pmfs of an output are `expected`'s (entry by entry within 1e-9). */
export function expectDurations(actual: { sc: readonly number[]; vsc: readonly number[] }, expected: TrackHazard['durationLaps'], label = ''): void {
  expectPmf(actual.sc, expected.sc, `${label} sc durations`);
  expectPmf(actual.vsc, expected.vsc, `${label} vsc durations`);
}

/** `view` with the lobby's SC setting `level` and `track`. */
export const withLobby = (view: EngineView, level: 'off' | 'reduced' | 'standard' | 'increased', track: EngineView['track'] = TRACK): EngineView => ({
  ...view,
  live: { ...view.live, session: { ...view.live.session, settings: { ...view.live.session.settings, safetyCar: level } } },
  track,
});
