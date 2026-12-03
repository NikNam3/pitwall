// Race model Plan 2 Task M5: a restarted session reuses its run snapshot (C59, C38, C62a; review C10). A live session
// split at a Session packet: the first run writes the snapshot sidecar and stops (a clean bridge stop); the restarted
// run continues the recording, keeps the sidecar's `start` and `startAt` and writes no new start snapshot, even though
// the store resolves other values by then. Seam: `./snapshot-support.ts`; the split as `restart.test.ts` makes it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FeedId } from '@pitwall/domain';
import { PacketId, peekHeader } from '@pitwall/protocol';
import { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { readPwrec } from '../../src/pwrec/reader.ts';
import { SessionFeeds } from '../../src/profiles/association/session-feeds.ts';
import { snapshotSidecarPath } from '../../src/profiles/snapshot/index.ts';
import { openDatabase, type Db } from '../../src/storage/db.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { ArraySource, type PreparedPacket } from '../helpers/array-source.ts';
import { ManualSource } from '../helpers/manual-source.ts';
import type { PacketSource } from '../../src/input/packet-source.ts';
import { fakeRatingsFor, last, listing, log, profileStore, profilesProbe, snapshotSidecarOf, tmp } from './snapshot-support.ts';

const F = 'live' as FeedId;
const SEGMENT = segmentPath('race-zandvoort-pit-exit.pwrec.gz');
const W0 = Date.UTC(2026, 10, 24, 12, 0, 0);
const RESTART_ORIGIN_MS = 7_000_000;

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const isSession = (p: PreparedPacket): boolean => {
  const header = peekHeader(p.bytes);
  return header !== undefined && header.packetId === PacketId.session && header.sessionUid !== 0n;
};

describe('a restarted session (C59; review C10)', { timeout: 180_000 }, () => {
  it('a restarted session reuses start and startAt', async () => {
    const packets: PreparedPacket[] = [];
    for await (const r of readPwrec(SEGMENT)) packets.push({ bytes: r.payload, receivedAtMs: r.t });
    const split = packets.findIndex((p, i) => i >= Math.floor(packets.length / 2) && isSession(p));
    expect(split).toBeGreaterThan(0);
    const originMs = packets.find(isSession)!.receivedAtMs;
    const rest = packets.slice(split).map((p) => ({ ...p, receivedAtMs: p.receivedAtMs - packets[split]!.receivedAtMs + RESTART_ORIGIN_MS }));

    const { store, closeAll } = profileStore();
    closers.push(closeAll);
    const place = { db: openDatabase(join(tmp(), 'live.db')) as Db, recordingsDir: tmp() };
    const pipelineOn = (source: PacketSource, wallMs: number) => {
      const probe = profilesProbe();
      const feeds = new SessionFeeds();
      const pipeline = new FeedPipeline({
        feedId: F, source, hub: new TopicHub({ now: () => 0 }), features: [probe.feature], log, wallClock: () => wallMs,
        storage: { db: place.db, rulesVersion: 'unversioned', recordingsDir: place.recordingsDir },
        runSnapshot: { store, ratingsFor: fakeRatingsFor(), feeds },
      });
      return { pipeline, probe };
    };

    // the first run: its first part, then the bridge stops
    const source = new ManualSource(F);
    const first = pipelineOn(source, W0);
    first.pipeline.start();
    for (const p of packets.slice(0, split)) source.push(p.bytes, p.receivedAtMs);
    await first.pipeline.stop();
    const files = Object.keys(listing(place.recordingsDir)).filter((name) => name.endsWith('.pwrec.gz'));
    expect(files).toHaveLength(1);
    const file = join(place.recordingsDir, files[0]!);
    const before = snapshotSidecarOf(file);
    expect(before).toBeDefined();
    expect(before!.startAt).toEqual(expect.any(Number));
    const text = readFileSync(snapshotSidecarPath(file), 'utf8');

    // meanwhile the store's values change (an override): a new session start would resolve another snapshot
    expect(store.apply({ kind: 'profiles.override.set', profile: 'car:population', key: 'car-pace.offset.tauBetween', value: 0.02, note: 'test' })).toEqual({ ok: true });

    // the restarted process continues the recording
    const again = pipelineOn(new ArraySource(F, rest), W0 + (packets[split]!.receivedAtMs - originMs));
    again.pipeline.start();
    await again.pipeline.done;
    const after = snapshotSidecarOf(file)!;
    expect(after.start).toBe(before!.start);
    expect(after.startAt).toBe(before!.startAt);
    expect(after.snapshots[before!.start]).toEqual(before!.snapshots[before!.start]);
    // the continued run starts on the recorded start snapshot (its replay of the first part included)
    const seen = again.probe.seen.filter((s) => s.slots);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.snapshot).toBe(before!.start);
    // no new start snapshot was written over the first run's: the start entry as the first run wrote it
    expect((JSON.parse(readFileSync(snapshotSidecarPath(file), 'utf8')) as typeof after).snapshots[before!.start]).toEqual((JSON.parse(text) as typeof after).snapshots[before!.start]);
    expect(last(again.probe.seen).snapshot).not.toBeNull();
  });
});
