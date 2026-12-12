// A replay of a recording without a snapshot sidecar (simulator switch Task T; R92; C38, C49, C59, C62a, C62c; review A14;
// Review focus 5): every recording made before race model Plan 2's M5 and every committed fixture segment has none. Its
// replay enters the empty snapshot at the record where its slots become known (every key its declared default, the start
// association from its slots), built in memory, so the race model has values and the forecasts publish.
//
//  - the forecasts: the committed segment `race-zandvoort-full-lap` (no sidecar beside it; 79 s of a 20-car race in its
//    lap 10, C84's full-lap segment) replayed as `pitwall reprocess` and `pitwall strategy` build it. Car 1, the player,
//    crosses the line twice in it (1.4 s in, then after its whole lap 10, a trigger of both jobs each time); every other
//    running car completes a lap in it before the second, so at the second trigger every running car has laps in its
//    history, as in a live or restarted run, which replays the session's history (a segment that starts with no laps is
//    a fixture artifact). Built so (`recordingPipeline`: the recording's sidecars, none here), every shipped feature, with
//    `strategy.plans`,
//    `strategy.car` (the plan board's race data) and `scCall.car` (the SC card) subscribed for the player car. The
//    recording is held back while a job's run is under way, so the session's end never cancels it (as `pitwall strategy`
//    holds it, `cli/job-gate.ts`). The newest result of each is published for the player car. Ported in Task TU (the
//    user's ruling 2026-12-12, answer (a); C3): the player holds medium and hard sets whose tyre types the race model
//    holds no values for in this segment (no tyre role names them), so the best plan might use a set it cannot value:
//    the strategy rows, the plan board's table and every SC-card option are `unknown('notReceived')`, with that reason,
//    never a plan without those sets.
//  - the entry: the committed segment `race-zandvoort-uid-reuse-start` (no context packets in front: frames run before
//    Participants names the slots) replayed twice through the same wiring with a probe that keeps `view.profiles` per
//    frame. The snapshot is in force from the first frame with the slots known on, never before; its association is the
//    one of the slots (`withDeclaredProfiles`, the empty snapshot as a test builds it); every value is a declared default;
//    both replays agree frame by frame (C38).
//
// Small caps through the effective config (C47), as `cli/strategy.test.ts`, so a job run takes milliseconds. Reads only
// committed files; writes nothing (C84).
import type { Computed, ServerMessage, TopicName } from '@pitwall/contracts';
import { carId, unknown, type Association, type CarId, type ProfileValue, type ScCallBlocks, type StrategyCar, type StrategyOutput } from '@pitwall/domain';
import type { EngineView, Job, QuickCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { withDeclaredProfiles } from '../../../../test-support/builders/declared-profiles.ts';
import { RECORDING_FEED, recordingHub, recordingPipeline } from '../../src/cli/process-recording.ts';
import { effectiveConfig } from '../../src/feature-config.ts';
import { defineFeature, type Feature } from '../../src/features/feature.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import type { PacketSource, RawPacket } from '../../src/input/packet-source.ts';
import { PwrecSource } from '../../src/input/pwrec-source.ts';
import { createLogger } from '../../src/log.ts';
import type { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { recordingSnapshot } from '../../src/profiles/snapshot/index.ts';
import { segmentPath } from '../fixtures/replay.ts';

const log = createLogger({ level: 'silent' });

/** Car 1 (the player) crosses the line twice in it; at the second every running car has laps in its history. */
const FULL_LAP = segmentPath('race-zandvoort-full-lap.pwrec.gz');
const PLAYER = carId(1);
/** No context packets in front: the first frames run before Participants names the slots. */
const START = segmentPath('race-zandvoort-uid-reuse-start.pwrec.gz');

/** The small caps of `cli/strategy.test.ts` (C47): enough for the real jobs to rank, in milliseconds. */
const SMALL_CAPS = {
  strategy: { maxScenarioPolicies: 200, n0: 10, dpPlansMax: 2, rescoreTop: 2 },
  'sc-call': { maxScenarioPolicies: 100 },
  undercut: { maxScenarioPolicies: 100 },
  'pit-sweep': { maxScenarioPolicies: 100 },
};

// ---------------------------------------------------------------------------------------------------------------------
// The forecasts

/** Per job id, whether a run is under way: from its `prepare` to the next message on the job's gating subscription. */
class Runs {
  readonly #under = new Set<string>();
  #waiting: Array<() => void> = [];

  started(job: string): void {
    this.#under.add(job);
  }

  delivered(job: string): void {
    this.#under.delete(job);
    if (this.#under.size === 0) for (const resolve of this.#waiting.splice(0)) resolve();
  }

  /** Resolves once no run is under way, or once `signal` aborts. */
  idle(signal: AbortSignal): Promise<void> {
    if (this.#under.size === 0 || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      this.#waiting.push(resolve);
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  }
}

/** The recording as fast as possible, each record and the end of the input held back while a run is under way. */
class HeldSource implements PacketSource {
  readonly feedId = RECORDING_FEED;
  readonly done: Promise<void>;
  readonly #inner: PwrecSource;
  readonly #stopping = new AbortController();

  constructor(path: string, runs: Runs) {
    this.#inner = new PwrecSource({ feedId: RECORDING_FEED, path, pacer: { wait: (_gapMs, signal) => runs.idle(signal) } });
    this.done = this.#inner.done.then(() => runs.idle(this.#stopping.signal));
    this.done.catch(() => {});
  }

  start(onPacket: (packet: RawPacket) => void): void {
    this.#inner.start(onPacket);
  }

  async stop(): Promise<void> {
    this.#stopping.abort();
    await this.#inner.stop();
    await this.done.catch(() => {});
  }
}

/** The shipped features, the jobs `held` telling `runs` when a run starts (after their `prepare`). */
function heldFeatures(held: ReadonlySet<string>, runs: Runs): Feature[] {
  const wrap = (job: Job<unknown, unknown>): Job<unknown, unknown> =>
    !held.has(job.id)
      ? job
      : {
          ...job,
          prepare: (view) => {
            const input = job.prepare(view);
            runs.started(job.id);
            return input;
          },
        };
  return FEATURES.map((feature) => (feature.jobs === undefined ? feature : { ...feature, jobs: feature.jobs.map(wrap) }));
}

/** One subscription: its topic, its params and the job whose run a message on it ends (none: it ends no run). */
type Watched = { topic: TopicName; params: object; job?: string };

/**
 * Replays `path` with `watched` subscribed, each job a watched topic names held (see the header); returns per topic the
 * values it got, in order.
 */
async function replayWatching(path: string, watched: readonly Watched[]): Promise<Map<TopicName, unknown[]>> {
  const runs = new Runs();
  const held = new Set(watched.flatMap((w) => (w.job === undefined ? [] : [w.job])));
  let pipeline: FeedPipeline | undefined = undefined;
  // every call an hour after the one before: the hub never throttles the one client, each result goes out at once
  let clock = 0;
  const hub = recordingHub(() => pipeline, () => (clock += 3_600_000));
  const features = heldFeatures(held, runs);
  pipeline = recordingPipeline({ path, hub, log, config: effectiveConfig(features, SMALL_CAPS), features, source: new HeldSource(path, runs) });
  const values = new Map<TopicName, unknown[]>();
  hub.addClient('no-snapshot', {
    send: (message: ServerMessage) => {
      const w = 'id' in message ? watched.find((x) => x.topic === message.id) : undefined;
      if (w === undefined) return;
      if (message.type === 'update' || message.type === 'snapshot') values.set(w.topic, [...(values.get(w.topic) ?? []), message.value]);
      if (w.job !== undefined) runs.delivered(w.job);
    },
    bufferedAmount: () => 0,
  });
  for (const w of watched) hub.subscribe({ clientId: 'no-snapshot', id: w.topic, topic: w.topic, params: w.params, feedId: RECORDING_FEED });
  pipeline.start();
  await pipeline.done;
  return values;
}

/** The newest value a topic got (a job's `Computed`), unwrapped. */
function newest<T>(values: Map<TopicName, unknown[]>, topic: TopicName): T {
  const got = values.get(topic) ?? [];
  expect(got.length, `${topic}: a result`).toBeGreaterThan(0);
  return (got.at(-1) as Computed<T>).value;
}

// ---------------------------------------------------------------------------------------------------------------------
// The entry

/** What the probe saw on one frame. */
type Seen = { at: number; slots: boolean; snapshot: string | null; association: Association | null; fromSlots: Association | null; sources: string[] };

/** A unit that keeps per frame `view.profiles` and, while one is in force, the association the slots give (`withDeclaredProfiles`). */
function probe(): { feature: Feature; seen: Seen[] } {
  const seen: Seen[] = [];
  const calc: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.no-snapshot-probe',
    reads: ['feed', 'decisions'],
    cadence: 'frame',
    compute: (view: EngineView) => {
      const profiles = view.profiles;
      const fromSlots = profiles.known ? withDeclaredProfiles(view).profiles : undefined;
      const values = profiles.known ? (Object.values(profiles.value.values) as Record<string, ProfileValue>[]) : [];
      seen.push({
        at: view.live.sessionTime,
        slots: view.live.cars[0]?.updatedAt.participants !== undefined,
        snapshot: profiles.known ? profiles.value.snapshot : null,
        association: profiles.known ? (structuredClone(profiles.value.association) as Association) : null,
        fromSlots: fromSlots?.known === true ? (structuredClone(fromSlots.value.association) as Association) : null,
        sources: [...new Set(values.flatMap((byKey) => Object.values(byKey).map((v) => v.source.kind)))].sort(),
      });
      return seen.length;
    },
  };
  return { feature: defineFeature({ name: 'no-snapshot-probe', calculators: [calc], topics: [] }), seen };
}

/** One replay of `path` through the replay's wiring (`recordingPipeline`) with the probe alone. */
async function replayProbed(path: string): Promise<Seen[]> {
  const p = probe();
  let pipeline: FeedPipeline | undefined = undefined;
  const hub = recordingHub(() => pipeline);
  pipeline = recordingPipeline({ path, hub, log, config: effectiveConfig([p.feature]), features: [p.feature] });
  pipeline.start();
  await pipeline.done;
  return p.seen;
}

describe('a recording without a snapshot sidecar (R92; C62a, C62c)', { timeout: 300_000 }, () => {
  it("a fixture segment without a snapshot sidecar: strategy, SC card and plan board publish unknown('notReceived') while the player's sets' types have no values", async () => {
    expect(recordingSnapshot(FULL_LAP, log)).toBeNull();
    const car = { carId: PLAYER };
    const values = await replayWatching(FULL_LAP, [
      { topic: 'strategy.plans', params: {}, job: 'strategy' },
      { topic: 'strategy.car', params: car },
      { topic: 'scCall.car', params: car, job: 'sc-call' },
    ]);
    const notReceived = unknown('notReceived');

    // strategy: the player car's rows unknown, with the reason
    const plans = newest<StrategyOutput>(values, 'strategy.plans')[PLAYER];
    expect(plans).toEqual(notReceived);
    // the plan board's race data: the same car's table
    const board = newest<StrategyCar>(values, 'strategy.car');
    expect(board).toEqual(notReceived);
    // the SC card: every option of every block it shows unknown, with the reason
    const call = newest<ScCallBlocks>(values, 'scCall.car');
    expect(call.carId).toBe(PLAYER as CarId);
    expect(call.blocks.length).toBeGreaterThan(0);
    for (const block of call.blocks) {
      for (const option of block.options) {
        const { answer, ...knowns } = option;
        for (const [field, value] of Object.entries(knowns)) expect(value, `${block.condition}: ${answer}.${field}`).toEqual(notReceived);
      }
    }
  });

  it('the empty snapshot enters at the slots\' record, the same in two replays (C38)', async () => {
    expect(recordingSnapshot(START, log)).toBeNull();
    const first = await replayProbed(START);
    const second = await replayProbed(START);

    // frames before the slots are known, then frames with them
    expect(first.some((s) => !s.slots), 'a frame before Participants').toBe(true);
    expect(first.some((s) => s.slots), 'a frame with the slots').toBe(true);
    // in force from the first frame with the slots known on, never before
    for (const s of first) expect(s.snapshot !== null, `at ${s.at}`).toBe(s.slots);
    const entered = first.find((s) => s.snapshot !== null)!;
    // the empty snapshot: the association its slots give, every value a declared default (C62a, C62c)
    expect(entered.association).toEqual(entered.fromSlots);
    expect(entered.sources).toEqual(['declared']);
    // one snapshot for the session (no decision names another)
    expect(new Set(first.flatMap((s) => (s.snapshot === null ? [] : [s.snapshot]))).size).toBe(1);
    // the same in a second replay, frame by frame (C38)
    const perFrame = (seen: readonly Seen[]) => seen.map((s) => [s.at, s.snapshot, JSON.stringify(s.association)]);
    expect(perFrame(second)).toEqual(perFrame(first));
  });
});
