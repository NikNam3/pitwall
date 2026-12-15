// Shared by the as-of refinement tests (simulator switch Task Q; user B1 a; reviews N3, N4; C31, C33, C39, C41, C62a,
// C84): the live calculators the analysis package exports (each per-estimator round and refined calculator, each unit
// aggregate and every calculator they read), "the live calculators' pass" on one view, and the views they run on: the
// long race with the declared run snapshot (`withDeclaredProfiles`) and a basis, and a committed segment replayed by the
// engine frame by frame, sampled at chosen frames.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { feedId, known, trackDataOf, unknown, validateTrackFile, type Association, type CarKey, type EntryKey, type FrameNumber, type LapRecord, type ProfileId, type ProfileValue, type SessionTime, type ValueRef } from '@pitwall/domain';
import { SessionRunner, SessionTracker, situationOf, type StepResult } from '@pitwall/engine';
import {
  CalculatorRegistry,
  type BasisContext,
  type Calculator,
  type CalculatorId,
  type Dependency,
  type EngineView,
  type Estimator,
  type ProfileValues,
} from '@pitwall/engine/readers';
import { IDLE_FEED } from '../../../../../test-support/builders/index.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { longRace } from '../../../../../test-support/builders/long-race.ts';
import { ACTUAL as RACE_ACTUAL } from '../../../../../test-support/race-generator/record.ts';
import { segmentPackets } from '../../../../../test-support/segments.ts';
import * as analysis from '../../../src/index.ts';
import { withGameSets } from '../../tyre-model/support.ts';
import { basisOf, stored } from './support.ts';

const ROOT = join(import.meta.dirname, '../../../../..');

// ---------------------------------------------------------------------------------------------------------------------
// The live calculators

const isCalculator = (value: unknown): value is Calculator =>
  typeof value === 'object' && value !== null && 'id' in value && 'kind' in value && (value.kind === 'quick' || value.kind === 'incremental');

const isEstimator = (value: unknown): value is Estimator<unknown> =>
  typeof value === 'object' && value !== null && 'observe' in value && 'entries' in value && 'measure' in value && 'reads' in value;

/** Every exported value, each exported list's members included (the units export their level calculators as lists). */
const EXPORTED: readonly unknown[] = (Object.values(analysis) as unknown[]).flatMap((v) => (Array.isArray(v) ? (v as unknown[]) : [v]));

/** Every live calculator the analysis package exports, by id (the ones the bridge's features register). */
export const LIVE: ReadonlyMap<CalculatorId, Calculator> = new Map(EXPORTED.filter(isCalculator).map((c) => [c.id, c]));

/** Every estimator the units export, by id. */
export const ESTIMATORS: readonly Estimator<unknown>[] = [...new Map(EXPORTED.filter(isEstimator).map((e) => [e.id, e])).values()];

/** The calculator ids a unit reads (its `{ calculator }` dependencies). */
export const calculatorReads = (reads: readonly Dependency[]): CalculatorId[] => reads.flatMap((r) => (typeof r === 'object' ? [r.calculator] : []));

/** A unit aggregate (`<unit>-refined`, M8's `unitRefinedCalculator`): it reads per-estimator refined outputs. */
export const isAggregate = (c: Calculator): boolean => c.id.endsWith('-refined') && calculatorReads(c.reads).some((id) => id.startsWith('refined:'));

/**
 * The live calculators the as-of set must cover: every `round:` and `refined:` calculator, every unit aggregate, and
 * every calculator they read, transitively (the `liveFrom` units among them).
 */
export const COVERED: ReadonlySet<CalculatorId> = (() => {
  const out = new Set<CalculatorId>();
  const queue = [...LIVE.values()].filter((c) => c.id.startsWith('round:') || c.id.startsWith('refined:') || isAggregate(c)).map((c) => c.id);
  while (queue.length > 0) {
    const id = queue.pop() as CalculatorId;
    if (out.has(id)) continue;
    out.add(id);
    const calc = LIVE.get(id);
    if (calc !== undefined) queue.push(...calculatorReads(calc.reads));
  }
  return out;
})();

/** The live calculators of `ids`, in the registry's dependency order. */
export const liveOrder = (ids: Iterable<CalculatorId>): Calculator[] =>
  [...CalculatorRegistry.build([...ids].map((id) => {
    const calc = LIVE.get(id);
    if (calc === undefined) throw new Error(`no live calculator ${id}`);
    return calc;
  })).order];

/** A live calculator's output on `view`: a quick one's `compute`, an incremental one's accumulator from scratch (`init`, then `output`; equal to its run's, C31.3). */
export const liveOutputOf = (calc: Calculator, view: EngineView): unknown => (calc.kind === 'quick' ? calc.compute(view) : calc.output(calc.init(view), view));

/** The live calculators' pass on `view`: each of `order` on the view with the outputs of the ones before it. */
export function livePass(order: readonly Calculator[], view: EngineView): Map<CalculatorId, unknown> {
  const outputs = new Map<CalculatorId, unknown>(view.outputs);
  for (const calc of order) outputs.set(calc.id, liveOutputOf(calc, { ...view, outputs }));
  return outputs;
}

// ---------------------------------------------------------------------------------------------------------------------
// The long race with the declared snapshot and a basis

const race = longRace();
export { race };

/** The long race's live seats (team and race number per slot, C62). */
const seatsOf = (view: EngineView): CarKey[] => view.live.cars.map((c) => ({ teamId: c.identity.teamId, raceNumber: c.identity.raceNumber }));

/** The association the declared snapshot names (C62c). */
export const associationIn = (view: EngineView): Association => {
  if (!view.profiles.known) throw new Error('no profiles in the view');
  return view.profiles.value.association as Association;
};

/** Two stored practice sessions of the long race's final laps with the view's association and seats: the basis every refined value reads (C62). */
const basisFor = (view: EngineView): BasisContext => {
  const laps = [...race.viewAt(race.lastFrame).history.laps] as LapRecord[];
  const assoc = associationIn(view);
  return basisOf(['fp1', 'fp2'].map((uid, i) => stored({ uid, kind: 'practice', laps, association: assoc, seats: seatsOf(view), startedAt: `2026-11-2${i}T10:00:00Z` })));
};

/** The track the long race runs on: one whose committed file states every per-track default (its lane losses included, C62b). */
export const LONG_RACE_TRACK = 26;

/**
 * `view` with the game's sets on every lap and live car (`withGameSets`), each set's actual compound the one the long
 * race's laps run on its visual compound (soft C3, medium C2, as the race generator's): a real session's sets and laps
 * agree, so the start association names every compound the race model reads (C62c).
 */
function withRaceSets(view: EngineView): EngineView {
  const sets = withGameSets(view);
  const remap = <S extends { visualCompound: string; actualCompound: unknown }>(s: S): S =>
    s.visualCompound in RACE_ACTUAL ? { ...s, actualCompound: RACE_ACTUAL[s.visualCompound as keyof typeof RACE_ACTUAL] } : s;
  const laps = sets.history.laps.map((l) => (l.tyreSets.known ? { ...l, tyreSets: { ...l.tyreSets, value: l.tyreSets.value.map(remap) } } : l));
  const cars = sets.live.cars.map((c) => (c.tyres.sets.known ? { ...c, tyres: { ...c.tyres, sets: { ...c.tyres.sets, value: { ...c.tyres.sets.value, sets: c.tyres.sets.value.sets.map(remap) } } } } : c));
  return { ...sets, history: { ...sets.history, laps } as EngineView['history'], live: { ...sets.live, cars } as EngineView['live'] };
}

/**
 * The long race's view after `frame` on `LONG_RACE_TRACK` (its committed track file in `view.track`), with the declared
 * run snapshot (`withDeclaredProfiles`) and two basis sessions. `gameSets`: the cars' sets as a live race's view carries
 * them (`withRaceSets`), written before the snapshot is declared, so its association names their compounds.
 */
export function longRaceView(frame: FrameNumber, o: { from?: FrameNumber; outputs?: ReadonlyMap<CalculatorId, unknown>; gameSets?: boolean } = {}): EngineView {
  const v = race.viewAt(frame, { ...(o.from !== undefined && { from: o.from }), ...(o.outputs !== undefined && { outputs: o.outputs }) });
  const onTrack: EngineView = { ...v, live: { ...v.live, session: { ...v.live.session, trackId: LONG_RACE_TRACK } }, track: committedTrack(LONG_RACE_TRACK) };
  const declared = withDeclaredProfiles(o.gameSets === true ? withRaceSets(onTrack) : onTrack);
  return { ...declared, basis: basisFor(declared) };
}

/**
 * The declared snapshot made snapshot-sized (review A13: every key of every role profile, with their sensitivities):
 * each value of a profile reads each value of the same profile whose key an estimator its own estimator reads declares
 * (sensitivity 0.01), and the same key of the population profile above it (0.1), as a learned value reads its reads and
 * its parent. The estimators' reads form a chain (no cycle), so the values do too.
 */
export function withSensitivities(view: EngineView): EngineView {
  if (!view.profiles.known) throw new Error('no profiles in the view');
  const byEntry = new Map<EntryKey, Estimator<unknown>>();
  for (const e of ESTIMATORS) for (const key of e.entries) byEntry.set(key, e);
  const byId = new Map(ESTIMATORS.map((e) => [e.id, e]));
  const values = view.profiles.value.values as ProfileValues;
  const root = (key: EntryKey): EntryKey => key.split('#')[0] as EntryKey;
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const [profile, byKey] of Object.entries(values)) {
    const above = analysisProfileAbove(profile);
    out[profile] = Object.fromEntries(
      Object.entries(byKey).map(([key, v]) => {
        const reads = (byEntry.get(root(key))?.reads ?? []).flatMap((id) => byId.get(id)?.entries ?? []);
        const sensitivities: Record<ValueRef, number> = {};
        for (const k of Object.keys(byKey)) if (reads.includes(root(k))) sensitivities[`${profile}|${k}`] = 0.01;
        if (above !== null && values[above]?.[key] !== undefined) sensitivities[`${above}|${key}`] = 0.1;
        return [key, { ...v, sensitivities }];
      }),
    );
  }
  return { ...view, profiles: known({ ...view.profiles.value, values: out }, 0) };
}

/** The population profile above a profile (its parent's holder), none for a population itself. */
const analysisProfileAbove = (profile: ProfileId): ProfileId | null => {
  if (profile.startsWith('track:') && profile !== 'track:population') return 'track:population';
  if (profile.startsWith('car:') && profile !== 'car:population') return 'car:population';
  if (profile.startsWith('tyre:') && profile !== 'tyre:population') return 'tyre:population';
  if (profile.startsWith('driver:ai:')) return 'driver:ai-population';
  return null;
};

// ---------------------------------------------------------------------------------------------------------------------
// A committed segment replayed by the engine

/** The committed track file of `trackId` as `view.track` holds it (C62b); `notApplicable` without one. */
export function committedTrack(trackId: number): EngineView['track'] {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(join(ROOT, `data/tracks/${trackId}.json`), 'utf8'));
  } catch {
    return unknown('notApplicable');
  }
  const v = validateTrackFile(json);
  return v.ok ? known(trackDataOf(v.file), 0) : unknown('notApplicable');
}

/** The engine's view after a step, with the declared run snapshot (`withDeclaredProfiles`; R92: a recording without a snapshot sidecar) and the committed track file. */
export function viewOfStep({ state, changed, delta }: StepResult, track: EngineView['track']): EngineView {
  return withDeclaredProfiles({
    live: state,
    situation: situationOf(state),
    history: state.history,
    changed,
    delta,
    basis: state.basis,
    feed: IDLE_FEED,
    config: {},
    priors: unknown('notApplicable'),
    drivers: state.cars.map(() => unknown('notApplicable')),
    profiles: unknown('notApplicable'),
    track,
    outputs: new Map(),
  } as EngineView);
}

/**
 * What a replay had at one frame: its number, its race-clock time, the run snapshot in force, the live calculators'
 * outputs, and how many flashbacks the runner had applied by then.
 */
export type Sample = { frame: FrameNumber; at: SessionTime; profiles: EngineView['profiles']; outputs: ReadonlyMap<CalculatorId, unknown>; rewinds: number };

/** A segment replayed: the view after its last frame, every frame's sample `sample` chose, the frame each rewind restored to (its void fact's target, C27), the frames applied. */
export type Replay = { final: EngineView; samples: Sample[]; rewoundTo: FrameNumber[]; frames: number };

/**
 * Replays the committed segment `file` frame by frame (`SessionTracker`, `SessionRunner`): after each applied frame
 * (index `i` of `n`) where `sample` says so, the live calculators' pass (`order`) on its view, copied at once (the runner
 * changes its state in place).
 */
export async function replaySegment(file: string, order: readonly Calculator[], sample: (i: number, n: number) => boolean): Promise<Replay> {
  const tracker = new SessionTracker({ feedId: feedId(file) });
  const events = (await segmentPackets(file)).flatMap(({ packet, receivedAtMs }) => tracker.push(packet, receivedAtMs));
  const all = [...events, ...tracker.end()].flatMap((e) => (e.type === 'frame' ? [e.frame] : []));
  const first = all.find((f) => f.session !== undefined);
  if (first?.session === undefined) throw new Error(`${file}: no frame carried a session`);
  const frames = all.slice(all.indexOf(first));
  const runner = new SessionRunner({ feedId: feedId(file), sessionUid: first.sessionUid, session: first.session });
  const samples: Sample[] = [];
  const rewoundTo: FrameNumber[] = [];
  let last: StepResult | undefined;
  let i = 0;
  const track = committedTrack(first.session.trackId);
  for (const f of frames) {
    runner.apply(f, (r) => {
      last = r;
      if (r.delta.rewound !== undefined) rewoundTo.push(r.delta.rewound.frameId);
      if (!sample(i, frames.length)) return;
      const view = viewOfStep(r, track);
      samples.push(structuredClone({ frame: r.state.frameNumber, at: r.state.sessionTime, profiles: view.profiles, outputs: livePass(order, view), rewinds: rewoundTo.length }));
    });
    i++;
  }
  if (last === undefined) throw new Error(`${file}: no frame applied`);
  return { final: viewOfStep(last, track), samples, rewoundTo, frames: frames.length };
}
