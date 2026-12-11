// The planning round's replay (C62d, C61; SP4.3e spec §4.3 "PlanningRunner", SP4.3f spec §4.1–4.3): it runs in the rebuild
// service's worker thread (`cli/rebuild-worker.ts`), never on the thread that applies frames. It replays a qualifying's
// recording in its own engine instance to its end, as `pitwall reprocess` runs it (C38: its sidecars), with the practice
// basis given in place of the recording's basis and its `basisChosen` decisions and the round's profile snapshot in place
// of the recording's profiles sidecar (C62c), stores nothing, and builds the planning job's input on the run as of its
// end (`asOfEnded`, `planningInputFrom`) for the race assumptions, their conditions in place of the qualifying's race
// samples (`effectiveForecast`); the round's slots are the main thread's (`runner.ts`), so the input carries none. It
// hands back the race samples the qualifying held at its end (`imported`) and its own temperatures then (`atEnd`), from
// which the main thread shows the round's forecast rows. The basis's sessions are read from the bridge's database, read only.
import { planningInputFrom, type StrategyInput } from '@pitwall/analysis';
import type { Association, CarKey, ForecastSample, RaceAssumptions, RunSnapshots } from '@pitwall/domain';
import { asOfEnded, type AsOfView, type BasisContext, type CalculatorId, type DeepReadonly, type EngineState } from '@pitwall/engine/readers';
import { recordedSnapshotOf } from '../profiles/snapshot/recorded.ts';
import type { FeatureConfig } from '../feature-config.ts';
import type { Feature } from '../features/feature.ts';
import { FEATURES } from '../features/index.generated.ts';
import { PwrecSource } from '../input/pwrec-source.ts';
import type { Logger } from '../log.ts';
import { recordingDecisions } from '../pipeline/decision-sidecars.ts';
import { FeedPipeline } from '../pipeline/feed-pipeline.ts';
import { openDatabase, type Db, type SessionKey } from '../storage/db.ts';
import type { ReplayJob } from '../storage/rebuild-service-types.ts';
import { WeekendRepository } from '../storage/weekend-repository.ts';
import { recordingTrack, TRACKS_DIR } from '../track-files/load.ts';
import { RECORDING_FEED, recordingHub, runToEnd } from '../cli/process-recording.ts';
import { effectiveForecast, type TempsAtEnd } from './round.ts';

/**
 * What the planning replay hands back: the planning job's input for the race assumptions, without the round's slots;
 * the qualifying's race samples at its end (`[]` without any) and its own temperatures then. `input` is `undefined`
 * while the race laps are not known (C3): such a replay reads the forecast only.
 */
export type PlanningReplay = {
  input: StrategyInput | undefined;
  imported: ForecastSample[];
  atEnd: TempsAtEnd;
  /** The outputs of R78's final pass (review N1, O1): the forced calculators that ran; absent without a race to plan. */
  outputs?: ReadonlyMap<CalculatorId, unknown>;
};

/** `features`: the features the replay runs (default `FEATURES`). */
export type PlanningReplayOptions = { dbPath: string | undefined; config: FeatureConfig; rulesVersion: string; log: Logger; features?: readonly Feature[] };

/** The decisions of the recording a planning replay leaves out: the round names its basis, its run snapshot and its association (C62d). */
const ROUND_DECIDES = new Set(['basisChosen', 'snapshotChosen', 'association']);

/**
 * The calculators R78's final pass forces (review P1; C49: only what the job reads): every round and refined calculator,
 * with what they read (`finalPass` adds the read closure). The forecast units themselves run on the pass's outputs in
 * `planningInputFrom` (`runAsOf`).
 */
const finalPassUnit = (id: CalculatorId): boolean => id.startsWith('round:') || id.startsWith('refined:');

/** The job's run snapshot as the replay's snapshots, entering with the slots known; none: declared defaults (C62a). */
const carriedSnapshots = (job: ReplayJob): RunSnapshots | null =>
  job.snapshot == null ? null : { start: job.snapshot.fingerprint, startAt: null, snapshots: { [job.snapshot.fingerprint]: job.snapshot } };

/**
 * The round's start association with its tyre roles covering the allocation (simulator switch Task D; R92; reviews B19,
 * N8; C62c, C62d): the job's start association (the qualifying's final one) where it names a compound, and a tyre profile
 * for each actual compound the session's slots name besides (every compound a car runs and the player car's tyre sets',
 * as the live start association takes them, `fromSlots`), so a compound the qualifying never ran is refined, drawn and
 * offered like the rest. Without a carried snapshot the slots' association as it is (declared defaults).
 */
const coveringAllocation = (job: ReplayJob) => (fromSlots: Association): Association => {
  const start = job.snapshot?.start;
  if (start == null) return fromSlots;
  return { ...structuredClone(start), tyre: { ...fromSlots.tyre, ...start.tyre } };
};

/** `asOf` with the final pass's outputs: the fields stay getters, as `asOfEnded`'s (C41). */
const withOutputs = (asOf: AsOfView, outputs: ReadonlyMap<CalculatorId, unknown>): AsOfView =>
  Object.defineProperties({} as AsOfView, { ...Object.getOwnPropertyDescriptors(asOf), outputs: { value: outputs, enumerable: true } });

/**
 * The ended live state with the race assumptions in place (C62d): the race's laps, its race-length setting and, where
 * the round gives them, its forecast samples. A copy: the runner's state is never changed (C8).
 */
const withRace = (race: RaceAssumptions, nextForecast: readonly ForecastSample[]) => (ended: DeepReadonly<EngineState>): DeepReadonly<EngineState> => ({
  ...ended,
  session: { ...ended.session, totalLaps: race.laps, settings: { ...ended.session.settings, raceLength: race.raceLength }, nextForecast: [...nextForecast] },
});

/** An ISO time past every stored session's start: `weekendContext` then gives every session of a weekend. */
const AFTER_ALL = '￿';

const sameKey = (a: SessionKey, b: SessionKey): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId && a.playerCar === b.playerCar;

/**
 * The practice basis `keys` as the run's `view.basis` (C62): their stored projections, read from `repo`, each loaded by
 * its own row's player seat (a practice of the team may be stored by the teammate's feed); a key not stored (or stale)
 * is missing from it. `player`: the replayed session's player seat. Each session's association is the one the job
 * carries (contract change 9: its final association as of when the round opened); the worker reads no file for it.
 */
function basisOf(repo: WeekendRepository, keys: readonly SessionKey[], player: CarKey, carried: ReplayJob['associations']): BasisContext {
  const sessions = keys.flatMap((key) => {
    const own = repo.sessionOf(key);
    const seat = own?.cars.find((c) => c.carId === own.playerCar)?.carKey;
    if (seat === undefined) return [];
    return repo.weekendContext(key.weekendId, seat, key, { startedAt: AFTER_ALL }).context.sessions.filter((s) => sameKey(key, s));
  }).map((s) => {
    const association = carried?.find((c) => c.session.sessionUid === s.sessionUid && c.session.weekendId === s.weekendId)?.association;
    return association === undefined ? s : { ...s, association: structuredClone(association) };
  });
  return {
    basis: { practice: keys.map(({ sessionUid, weekendId }) => ({ sessionUid, weekendId })), qualifying: null },
    player: { teamId: player.teamId, raceNumber: player.raceNumber },
    sessions,
  };
}

/**
 * Replays `job.pwrecPath` to its end (see the header) and builds the planning job's input on its last session as of its
 * end; `null` when the recording holds no session. `dbPath`: the bridge's database, where the basis is read.
 */
export async function replayForPlanning(job: ReplayJob, o: PlanningReplayOptions): Promise<PlanningReplay | null> {
  const path = job.pwrecPath;
  const { laps } = job;
  const race: RaceAssumptions | undefined = laps === null ? undefined : { laps, raceLength: job.raceLength, sets: job.sets, conditions: job.conditions };
  const stored: Db | undefined = o.dbPath === undefined || job.basisOverride.length === 0 ? undefined : openDatabase(o.dbPath);
  // The run's own storage, in memory: the engine stores nothing of a planning replay.
  const scratch = openDatabase(':memory:');
  try {
    const repo = stored && new WeekendRepository(stored, { rulesVersion: o.rulesVersion, log: o.log });
    const recorded = recordingDecisions(path, o.log);
    let result: PlanningReplay | null = null;
    let pipeline: FeedPipeline | undefined = undefined;
    const hub = recordingHub(() => pipeline);
    pipeline = new FeedPipeline({
      feedId: RECORDING_FEED,
      source: new PwrecSource({ feedId: RECORDING_FEED, path, mode: 'asFastAsPossible' }),
      hub,
      features: o.features ?? FEATURES,
      config: o.config,
      log: o.log,
      tracks: (trackId) => recordingTrack(path, trackId, TRACKS_DIR, o.log),
      // The recording's priors and decisions (C38, C76), but none of its basis, snapshot or association choices: the
      // round names them (C62d); and the round's profile snapshot, not the recording's sidecar (C62c, C62d).
      recorded: { ...recorded, decisions: recorded.decisions.filter((d) => !ROUND_DECIDES.has(d.decision.kind)) },
      recordedProfiles: job.profiles,
      // The round's run snapshot in place of the recording's `.snapshot.json` (C62d): it enters with the slots known, its
      // start association covering the allocation's compounds (R92, review N8)
      recordedSnapshot: { ...recordedSnapshotOf(path, o.log), sidecar: carriedSnapshots(job), association: coveringAllocation(job) },
      storage: { db: scratch, rulesVersion: o.rulesVersion, mode: 'replace', sourcePath: path },
      basisOverride: (player) => (repo === undefined
        ? { basis: { practice: [], qualifying: null }, player: { teamId: player.teamId, raceNumber: player.raceNumber }, sessions: [] }
        : basisOf(repo, job.basisOverride, player, job.associations)),
      onEnded: ({ view, finalPass }) => {
        const { session } = view.live;
        const imported = session.nextForecast.map((s) => ({ ...s }));
        const atEnd: TempsAtEnd = { at: view.live.sessionTime, trackTempC: session.trackTempC, airTempC: session.airTempC };
        if (race === undefined) {
          result = { input: undefined, imported, atEnd };
          return;
        }
        const nextForecast = effectiveForecast(job.conditions, imported, atEnd);
        // R78's final pass (review N1, O1, P1): the refined and round calculators on the race assumptions, before the input
        const outputs = finalPass({ live: withRace(race, nextForecast), select: finalPassUnit });
        const asOf = asOfEnded(view, { laps: race.laps, raceLength: race.raceLength, nextForecast });
        const input = planningInputFrom(withOutputs(asOf, outputs), { laps: race.laps, race, prepared: {} });
        result = { input, imported, atEnd, outputs };
      },
    });
    await runToEnd(pipeline, path, new AbortController().signal);
    return result;
  } finally {
    scratch.close();
    stored?.close();
  }
}
