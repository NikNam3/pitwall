// Shared setup of the run-snapshot pipeline tests (race model Plan 2 Task M5; C38, C59, C62a as changed by contract
// changes 5 and 7, C76; Review focus 4). Builder sessions on manual sources and committed segments (C84); every data
// dir, database and recordings dir is a temporary one the test made; the profile store is M4's on a temporary data dir
// with the synthetic entries of `test/profiles/support.ts` (never the user's data dir).
//
// The seam M5 adds (`src/profiles/snapshot/index.ts`, `FeedPipelineOptions.runSnapshot` and `.recordedSnapshot`):
//  - live, `runSnapshot: { store, ratingsFor, feeds }`: once the session's slots are known the pipeline calls
//    `store.ensureFor` (track, teams, AI driver ids only, compounds), `ratingsFor(gameVersion)`, builds the start
//    association (M6) and the start snapshot of `store.resolvedAll()`, writes `<file>.snapshot.json` (`RunSnapshots`,
//    `startAt` the record index of the next record) and hands it to the scheduler (`view.profiles`) from that record on;
//    `profiles.active` publishes the snapshot in force. A store change whose resolved values' fingerprint (stale flags
//    normalised out) differs from the snapshot in force appends a snapshot to the sidecar and commits `snapshotChosen` on
//    every feed of the session through `feeds` (C76), once each;
//  - a replay, `recordedSnapshot: { sidecar: recordingSnapshot(file), entries, declared }`: the start snapshot enters at
//    `startAt`; without a sidecar the declared defaults enter at the record the slots are known, built in memory.
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import type { ServerMessage, TopicName, TopicValue } from '@pitwall/contracts';
import { TOPICS } from '@pitwall/contracts';
import { type Association, type DecisionRecord, type EntryKey, type FeedId, type ProfileId, type ProfileValue, type RunSnapshots } from '@pitwall/domain';
import type { EngineView, QuickCalculator } from '@pitwall/engine';
import { ScenarioBuilder, packetBytes } from '../../../../packages/engine/test/builders/index.ts';
import { defineFeature, type Feature } from '../../src/features/feature.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import type { PacketSource } from '../../src/input/packet-source.ts';
import { PwrecSource } from '../../src/input/pwrec-source.ts';
import { createLogger, type Logger } from '../../src/log.ts';
import { recordingDecisions } from '../../src/pipeline/decision-sidecars.ts';
import { FeedPipeline, type FeedPipelineOptions } from '../../src/pipeline/feed-pipeline.ts';
import { StreamHash } from '../../src/pipeline/stream-hash.ts';
import { TeamFeeds } from '../../src/pipeline/team-feeds.ts';
import { SessionFeeds } from '../../src/profiles/association/session-feeds.ts';
import { declaredDefaults, recordingSnapshot, snapshotSidecarPath, type LiveSnapshot, type RecordedSnapshot } from '../../src/profiles/snapshot/index.ts';
import type { ProfileStore } from '../../src/profiles/store.ts';
import { openDatabase, type Db } from '../../src/storage/db.ts';
import { ENTRIES, opener, RATINGS, tempDataDir, trackFiles } from '../profiles/support.ts';
import { HookedSource } from '../helpers/hooked-source.ts';
import { ManualSource } from '../helpers/manual-source.ts';

export type Timed = ReturnType<ScenarioBuilder['packets']>;
export const log = createLogger({ level: 'silent' });
export const tmp = (): string => mkdtempSync(join(tmpdir(), 'm5-snapshot-'));

/** Slots 0 and 1 drive for team 3 (race numbers 1, 2), slots 2 and 3 for team 4 (3, 4); the player is human, the rest AI (driver ids 1, 2, 3 by slot; builder). */
export const TEAMS = [3, 3, 4, 4] as const;
/** The feeds' wall clock. */
export const WALL = Date.parse('2026-11-24T19:30:00.000Z');

/** A builder session of uid `uid` with player car `player`; Participants name every slot's team. `compounds`: per slot its actual compound (default 18). */
export const builder = (player: number, o: { uid?: bigint; compounds?: readonly number[] } = {}): ScenarioBuilder => {
  const b = new ScenarioBuilder({ sessionUid: o.uid ?? 7n, cars: TEAMS.length, player }).participants({ participants: TEAMS.map((teamId) => ({ teamId })) });
  if (o.compounds === undefined) return b;
  const compounds = o.compounds;
  return b.frame((f) => {
    compounds.forEach((actual, slot) => {
      const car = f.status.carStatusData[slot];
      if (car !== undefined) car.actualTyreCompound = actual;
    });
  });
};

/** The packets of `packets` from frame `from` (by the header's frame id) to before `to`. */
export const slice = (packets: Timed, from: number, to: number): Timed =>
  packets.filter(({ packet }) => packet.header.frameIdentifier >= from && packet.header.frameIdentifier < to);

/** What the probe saw on one frame: its race-clock time, whether the slots are known, the snapshot in force (`null`: none), its association and the decisions. */
export type Seen = { at: number; slots: boolean; snapshot: string | null; association: Association | null; decisions: DecisionRecord[] };

/**
 * A unit that keeps `view.profiles` (its fingerprint and association) and the decisions of every frame, and the newest
 * view's profile values; it reads `feed`, which changes on every frame, so it runs on every frame.
 */
export function profilesProbe(): { feature: Feature; seen: Seen[]; values: () => Record<ProfileId, Record<EntryKey, ProfileValue>> | null } {
  const seen: Seen[] = [];
  let values: Record<ProfileId, Record<EntryKey, ProfileValue>> | null = null;
  const calc: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.snapshot-probe',
    reads: ['feed', 'decisions'],
    cadence: 'frame',
    compute: (view: EngineView) => {
      const history = view.history as unknown as { decisions: readonly DecisionRecord[] };
      const profiles = view.profiles;
      values = profiles.known ? (structuredClone(profiles.value.values) as Record<ProfileId, Record<EntryKey, ProfileValue>>) : null;
      seen.push({
        at: view.live.sessionTime,
        slots: view.live.cars[0]?.updatedAt.participants !== undefined,
        snapshot: profiles.known ? profiles.value.snapshot : null,
        association: profiles.known ? (structuredClone(profiles.value.association) as Association) : null,
        decisions: structuredClone([...history.decisions]) as DecisionRecord[],
      });
      return seen.length;
    },
  };
  return { feature: defineFeature({ name: 'snapshot-probe', calculators: [calc], topics: [] }), seen, values: () => values };
}

/** The `snapshotChosen` decisions of a frame. */
export const chosen = (s: Seen): DecisionRecord[] => s.decisions.filter((d) => d.kind === 'snapshotChosen');
export const last = (seen: readonly Seen[]): Seen => {
  expect(seen.length, 'the probe ran').toBeGreaterThan(0);
  return seen.at(-1)!;
};

/** A recording's snapshot sidecar as written; none: `undefined`. */
export const snapshotSidecarOf = (file: string): RunSnapshots | undefined =>
  existsSync(snapshotSidecarPath(file)) ? (JSON.parse(readFileSync(snapshotSidecarPath(file), 'utf8')) as RunSnapshots) : undefined;

type SidecarEntry = { recordIndex: number; decision: { kind: string } & Record<string, unknown> };
/** A recording's decisions sidecar; none: `[]`. */
export const decisionsOf = (file: string): SidecarEntry[] =>
  existsSync(`${file}.decisions.json`) ? (JSON.parse(readFileSync(`${file}.decisions.json`, 'utf8')) as SidecarEntry[]) : [];

/** Every file of `dir` with its size and modification time: what a run that writes nothing leaves as it was. */
export const listing = (dir: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dir).sort().map((name) => {
    const s = statSync(join(dir, name));
    return [name, `${s.size}@${s.mtimeMs}`];
  }));

/** The race-model profile store on a temporary data dir (`test/profiles/support.ts`), closed by `closeAll`. */
export function profileStore(): { store: ProfileStore; dataDir: string; closeAll: () => void } {
  const stores = opener();
  const dataDir = tempDataDir();
  return { store: stores.open(dataDir), dataDir, closeAll: stores.closeAll };
}

/** A `ratingsFor` that answers the synthetic ratings file, as the newest for any version (`newest`). */
export const fakeRatingsFor = (newest = false) => vi.fn((_gameVersion: string | null) => ({ file: RATINGS, newest }));

/** The replay options of the recording `file`'s snapshot sidecar (`recordingSnapshot`), decoded against the synthetic entries. */
export const recordedSnapshotOf = (file: string): RecordedSnapshot => ({
  sidecar: recordingSnapshot(file, log),
  entries: ENTRIES,
  declared: declaredDefaults({ tracks: trackFiles(), ratings: RATINGS }, ENTRIES),
});

const stops: Array<() => Promise<void>> = [];
/** Every test file's `afterEach`: stops the feeds still running. */
export async function stopAll(): Promise<void> {
  for (const stop of stops.splice(0)) await stop();
}

export type Feed = { push: (packets: Timed) => void; seen: Seen[]; values: () => Record<ProfileId, Record<EntryKey, ProfileValue>> | null; pipeline: FeedPipeline; dir: string; file: () => string; end: () => Promise<string> };

/**
 * One hub, `TeamFeeds` and `SessionFeeds` over live pipelines on manual sources, each with its own recordings dir, the
 * store as `runSnapshot.store`, as `serve` holds them.
 */
export function bridge(store: LiveSnapshot['store'], o: { ratingsFor?: LiveSnapshot['ratingsFor']; log?: Logger } = {}) {
  const hub = new TopicHub({ now: () => 0 });
  const published = vi.spyOn(hub, 'publishState');
  const teams = new TeamFeeds();
  const sessionFeeds = new SessionFeeds();
  const db: Db = openDatabase(join(tmp(), 'live.db'));
  const ratingsFor = o.ratingsFor ?? fakeRatingsFor();
  /** A live feed; `snapshot: false` runs it without `runSnapshot` (as before M5). */
  const feed = (id: FeedId, extra: Partial<FeedPipelineOptions> = {}, opts: { snapshot?: boolean } = {}): Feed => {
    const probe = profilesProbe();
    const source = new ManualSource(id);
    const dir = tmp();
    const pipeline = new FeedPipeline({
      feedId: id,
      source,
      hub,
      features: [probe.feature],
      log: o.log ?? log,
      teams,
      wallClock: () => WALL,
      storage: { rulesVersion: 'unversioned', db, recordingsDir: dir },
      association: { feeds: sessionFeeds, namings: () => [] },
      ...(opts.snapshot !== false && { runSnapshot: { store, ratingsFor, feeds: sessionFeeds } }),
      ...extra,
    });
    pipeline.start();
    const stop = async (): Promise<void> => {
      await source.stop();
      await pipeline.done;
    };
    stops.push(stop);
    const file = (): string => {
      const files = readdirSync(dir).filter((name) => name.endsWith('.pwrec.gz'));
      expect(files, `feed ${id}: one session file`).toHaveLength(1);
      return join(dir, files[0]!);
    };
    return {
      push: (packets) => {
        for (const { packet, receivedAtMs } of packets) source.push(packetBytes(packet), receivedAtMs);
      },
      seen: probe.seen,
      values: probe.values,
      pipeline,
      dir,
      file,
      end: async () => {
        await stop();
        return file();
      },
    };
  };
  /** Every `profiles.active` value the pipeline of `id` published, in order. */
  const active = (id: FeedId): Array<TopicValue<'profiles.active'>> =>
    published.mock.calls.filter(([f, topic]) => f === id && topic === 'profiles.active').map((call) => call[2]({}) as TopicValue<'profiles.active'>);
  /** The newest `profiles.association` value the pipeline of `id` published. */
  const association = (id: FeedId): TopicValue<'profiles.association'> | undefined =>
    published.mock.calls.filter(([f, topic]) => f === id && topic === 'profiles.association').at(-1)?.[2]({}) as TopicValue<'profiles.association'> | undefined;
  return { feed, active, association, sessionFeeds, db, ratingsFor };
}

/** The params of the one subscription per feed topic (no feature here has a `select`). */
const HASH_PARAMS = { carId: 0, referenceCarId: 0, reference: { kind: 'leaderAverage' } };

export type Run = { seen: Seen[]; values: Record<ProfileId, Record<EntryKey, ProfileValue>> | null; hash: string; file: string | undefined; messages: Map<TopicName, unknown[]> };

/**
 * Runs `path` through a pipeline of the probe, with one client subscribed to every feed topic once, the hub's clock on
 * the record times and a tick after every record; the client's messages are hashed (`StreamHash`) and kept per topic.
 * `record`: a live run with a recordings dir (and a database), so it writes a session file with its sidecars;
 * `after(index)` runs after each record; `extra` adds options (`runSnapshot`, a replay's sidecars).
 */
export async function run(path: string, o: { record?: boolean; after?: (index: number) => void; extra?: Partial<FeedPipelineOptions>; feedId?: FeedId; source?: PacketSource } = {}): Promise<Run> {
  const F = o.feedId ?? ('snapshot' as FeedId);
  const probe = profilesProbe();
  let nowMs = 0;
  const hub = new TopicHub({ now: () => nowMs });
  const hash = new StreamHash(new Set());
  const messages = new Map<TopicName, unknown[]>();
  hub.addClient('hash', {
    send: (message: ServerMessage) => {
      const topic = 'id' in message ? (message.id as TopicName | undefined) : undefined;
      if (topic === undefined) throw new Error(`a message of no subscription: ${JSON.stringify(message)}`);
      hash.add(topic, message);
      messages.set(topic, [...(messages.get(topic) ?? []), message]);
    },
    bufferedAmount: () => 0,
  });
  for (const topic of Object.keys(TOPICS) as TopicName[]) {
    if (TOPICS[topic].scope === 'feed') hub.subscribe({ clientId: 'hash', id: topic, topic, params: HASH_PARAMS, feedId: F });
  }
  const dir = o.record === true ? tmp() : undefined;
  const source = new HookedSource(o.source ?? new PwrecSource({ feedId: F, path, mode: 'asFastAsPossible' }), {
    before: (packet) => {
      nowMs = packet.receivedAtMs;
    },
    after: (index) => {
      hub.tick();
      o.after?.(index);
    },
  });
  const pipeline = new FeedPipeline({
    feedId: F, source, hub, features: [probe.feature], log, wallClock: () => WALL,
    ...(dir !== undefined && { storage: { db: openDatabase(join(tmp(), 'live.db')), rulesVersion: 'unversioned', recordingsDir: dir } }),
    ...o.extra,
  });
  pipeline.start();
  await pipeline.done;
  hub.tick();
  const files = dir === undefined ? [] : readdirSync(dir).filter((name) => name.endsWith('.pwrec.gz'));
  if (dir !== undefined) expect(files).toHaveLength(1);
  return { seen: probe.seen, values: probe.values(), hash: hash.digest(), file: dir === undefined ? undefined : join(dir, files[0]!), messages };
}

/** The options of a pipeline built from the recording `file`, as a replay builds them: its decisions and snapshot sidecars. */
export const replayOf = (file: string): Partial<FeedPipelineOptions> => ({
  recorded: recordingDecisions(file, log),
  recordedSnapshot: recordedSnapshotOf(file),
});
