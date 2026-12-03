// Race model Plan 2 Task M6, the association in the feeds (C62c, C76, C38, C54; R27; review I9). Feeds A and B run one
// session (uid 7, player cars 0 and 1 of team 3), C another (uid 8). Each pipeline, given `association: { feeds,
// namings }`, joins `SessionFeeds` at its session's first frame with its slots known, builds the start association from
// the namings and publishes `profiles.association` (`unassigned`: human slots with no person). A
// `profiles.association.set` on A (through `AssociationRouting`) commits an `association` decision on A and B, each at its
// engine's next frame and into its own decisions sidecar, a human role's entry with the role's seat (team + race number)
// and the time it was committed (the pipeline's wall clock); C never gets it. A feed whose slots become known after the
// commit gets the newest per role then. `recordingDecisions` decodes the sidecar the pipeline wrote, and an old entry
// without seat; a replay of the recording places the decision again (C38). Builder sessions on manual sources; temp
// dirs only (C84).
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TopicValue } from '@pitwall/contracts';
import { carId, feedId, type DecisionRecord, type FeedId, type ProfileRole } from '@pitwall/domain';
import type { QuickCalculator } from '@pitwall/engine';
import { PacketId } from '@pitwall/protocol';
import { ScenarioBuilder, packetBytes } from '../../../../../packages/engine/test/builders/index.ts';
import { defineFeature, type Feature } from '../../../src/features/feature.ts';
import { TopicHub } from '../../../src/hub/topic-hub.ts';
import { PwrecSource } from '../../../src/input/pwrec-source.ts';
import { createLogger } from '../../../src/log.ts';
import { recordingDecisions } from '../../../src/pipeline/decision-sidecars.ts';
import { FeedPipeline } from '../../../src/pipeline/feed-pipeline.ts';
import { TeamFeeds } from '../../../src/pipeline/team-feeds.ts';
import type { SeatNaming } from '../../../src/profiles/association/association.ts';
import { AssociationRouting } from '../../../src/profiles/association/routing.ts';
import { SessionFeeds } from '../../../src/profiles/association/session-feeds.ts';
import { openDatabase } from '../../../src/storage/db.ts';
import { ManualSource } from '../../helpers/manual-source.ts';

type Timed = ReturnType<ScenarioBuilder['packets']>;
type Published = TopicValue<'profiles.association'>;

const A = feedId('udp-20777');
const B = feedId('udp-20778');
const C = feedId('udp-20779');
/** Slots 0 and 1 drive for team 3 (race numbers 1, 2), slots 2 and 3 for team 4 (3, 4). The player is human, the rest AI. */
const TEAMS = [3, 3, 4, 4] as const;
/** The feeds' wall clock: when a decision is committed. */
const WALL = Date.parse('2026-11-23T19:30:00.000Z');
const COMMITTED_AT = new Date(WALL).toISOString();
const log = createLogger({ level: 'silent' });
const tmp = (): string => mkdtempSync(join(tmpdir(), 'm6-pipeline-'));
const human = (car: number): ProfileRole => ({ kind: 'humanDriver', car: carId(car) });
type SidecarEntry = { recordIndex: number; decision: { kind: string } & Record<string, unknown>; seat?: unknown; committedAt?: unknown };
const sidecarPath = (file: string): string => `${file}.decisions.json`;
const sidecarOf = (file: string): SidecarEntry[] => (existsSync(sidecarPath(file)) ? (JSON.parse(readFileSync(sidecarPath(file), 'utf8')) as SidecarEntry[]) : []);

/** What the probe saw on one frame: the projection's decisions. */
type Seen = { decisions: DecisionRecord[] };

/** A unit that keeps the decisions it sees each frame; it reads `feed`, which changes on every frame. */
function probe(): { feature: Feature; seen: Seen[] } {
  const seen: Seen[] = [];
  const calc: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.association-probe',
    reads: ['feed', 'decisions'],
    cadence: 'frame',
    compute: (view) => {
      const history = view.history as unknown as { decisions: readonly DecisionRecord[] };
      seen.push({ decisions: structuredClone([...history.decisions]) });
      return seen.length;
    },
  };
  return { feature: defineFeature({ name: 'association-probe', calculators: [calc], topics: [] }), seen };
}

/** A builder session of uid `uid` with player car `player`; Participants name every slot's team. */
const builder = (player: number, uid = 7n): ScenarioBuilder =>
  new ScenarioBuilder({ sessionUid: uid, cars: TEAMS.length, player }).participants({ participants: TEAMS.map((teamId) => ({ teamId })) });

/** The packets of `packets` from frame `from` (by the header's frame id) to before `to`. */
const slice = (packets: Timed, from: number, to: number): Timed =>
  packets.filter(({ packet }) => packet.header.frameIdentifier >= from && packet.header.frameIdentifier < to);

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

type Feed = { push: (packets: Timed) => void; seen: Seen[]; end: () => Promise<string> };

/** One hub, `TeamFeeds`, `SessionFeeds` and `AssociationRouting` over the map of pipelines, as `serve` holds them. */
function bridge(namings: readonly SeatNaming[] = []) {
  const hub = new TopicHub({ now: () => 0 });
  const published = vi.spyOn(hub, 'publishState');
  const teams = new TeamFeeds();
  const sessionFeeds = new SessionFeeds();
  const pipelines = new Map<FeedId, FeedPipeline>();
  const routing = new AssociationRouting({
    feeds: sessionFeeds,
    sessionOf: (feed) => pipelines.get(feed)?.runningSession()?.sessionUid,
    dataDir: tmp(),
    seatOf: () => null,
    now: () => COMMITTED_AT,
    markStale: () => 0,
    stored: () => false,
    running: (ref) => [...pipelines.values()].some((p) => p.runningSession()?.sessionUid === ref.sessionUid),
  });
  const feed = (id: FeedId): Feed => {
    const p = probe();
    const source = new ManualSource(id);
    const dir = tmp();
    const pipeline = new FeedPipeline({
      feedId: id,
      source,
      hub,
      features: [p.feature],
      log,
      teams,
      wallClock: () => WALL,
      storage: { rulesVersion: 'unversioned', db: openDatabase(join(tmp(), 'live.db')), recordingsDir: dir },
      association: { feeds: sessionFeeds, namings: () => namings },
    });
    pipelines.set(id, pipeline);
    pipeline.start();
    const stop = async (): Promise<void> => {
      await source.stop();
      await pipeline.done;
    };
    stops.push(stop);
    return {
      push: (packets) => {
        for (const { packet, receivedAtMs } of packets) source.push(packetBytes(packet), receivedAtMs);
      },
      seen: p.seen,
      end: async () => {
        await stop();
        const files = readdirSync(dir).filter((name) => name.endsWith('.pwrec.gz'));
        expect(files).toHaveLength(1);
        return join(dir, files[0]!);
      },
    };
  };
  /** The newest `profiles.association` value the pipeline of `id` published; none yet: `undefined`. */
  const association = (id: FeedId): Published | undefined => {
    const calls = published.mock.calls.filter(([f, topic]) => f === id && topic === 'profiles.association');
    return calls.at(-1)?.[2]({}) as Published | undefined;
  };
  return { feed, routing, association };
}

/** Replays a session file alone, with its sidecars: what the probe saw. */
async function replay(file: string, id: FeedId): Promise<Seen[]> {
  const p = probe();
  const pipeline = new FeedPipeline({
    feedId: id,
    source: new PwrecSource({ feedId: id, path: file, mode: 'asFastAsPossible' }),
    hub: new TopicHub({ now: () => 0 }),
    features: [p.feature],
    log,
    teams: new TeamFeeds(),
    recorded: recordingDecisions(file),
  });
  pipeline.start();
  await pipeline.done;
  return p.seen;
}

const last = (seen: readonly Seen[]): Seen => seen.at(-1)!;

/** A and B of session 7 and C of session 8 run a few frames; A sets car 0's human role; all run on. */
async function setOnA() {
  const b = bridge();
  const [a, bb, c] = [b.feed(A), b.feed(B), b.feed(C)];
  const packets = [builder(0).frames(20, () => {}).packets(), builder(1).frames(20, () => {}).packets(), builder(2, 8n).frames(20, () => {}).packets()];
  a.push(slice(packets[0]!, 0, 8));
  bb.push(slice(packets[1]!, 0, 5));
  c.push(slice(packets[2]!, 0, 6));
  const answer = b.routing.apply({ kind: 'profiles.association.set', feedId: A, role: human(0), profile: 'driver:person:dr' });
  a.push(slice(packets[0]!, 8, 14));
  bb.push(slice(packets[1]!, 5, 11));
  c.push(slice(packets[2]!, 6, 12));
  return { b, answer, a, bb, c, fileA: await a.end(), fileB: await bb.end(), fileC: await c.end() };
}

describe('association decisions across the feeds of a session (C62c, C76)', () => {
  it('set on one feed commits on both, a late feed gets it', async () => {
    const { answer, a, bb, c, fileA, fileB, fileC } = await setOnA();
    expect(answer).toEqual({ ok: true });
    const decision = { kind: 'association', role: { kind: 'humanDriver', car: 0 }, profile: 'driver:person:dr', frame: expect.any(Number) };
    expect(last(a.seen).decisions).toEqual([decision]);
    expect(last(bb.seen).decisions).toEqual([decision]);
    // each at its own engine's next frame: A had applied 3 frames more than B
    expect(last(a.seen).decisions[0]!.frame - last(bb.seen).decisions[0]!.frame).toBe(3);
    expect(c.seen.length).toBeGreaterThan(0);
    for (const s of c.seen) expect(s.decisions).toEqual([]);
    // each sidecar holds it with the role's seat (team 3, race number 1) and the time it was committed
    for (const file of [fileA, fileB]) {
      expect(sidecarOf(file)).toEqual([{
        recordIndex: expect.any(Number),
        decision: { kind: 'association', role: { kind: 'humanDriver', car: 0 }, profile: 'driver:person:dr' },
        seat: { teamId: 3, raceNumber: 1 },
        committedAt: COMMITTED_AT,
      }]);
    }
    expect(sidecarOf(fileC)).toEqual([]);
  });

  it('a feed whose slots become known after the commits gets the newest per role at that frame', async () => {
    const b = bridge();
    const a = b.feed(A);
    const packetsA = builder(0).frames(30, () => {}).packets();
    a.push(slice(packetsA, 0, 6));
    expect(b.routing.apply({ kind: 'profiles.association.set', feedId: A, role: human(0), profile: 'driver:person:a' })).toEqual({ ok: true });
    a.push(slice(packetsA, 6, 8));
    expect(b.routing.apply({ kind: 'profiles.association.set', feedId: A, role: human(0), profile: 'driver:person:b' })).toEqual({ ok: true });
    a.push(slice(packetsA, 8, 10));
    expect(b.routing.apply({ kind: 'profiles.association.set', feedId: A, role: { kind: 'car', car: carId(1) }, profile: 'car:7' })).toEqual({ ok: true });
    a.push(slice(packetsA, 10, 12));
    expect(last(a.seen).decisions.map((d) => d.kind === 'association' && d.profile)).toEqual(['driver:person:a', 'driver:person:b', 'car:7']);

    // B's session starts without Participants (the builder's leading one is dropped); they arrive with its frame 5
    const bb = b.feed(B);
    const later = builder(1).frames(5, () => {}).participants({ participants: TEAMS.map((teamId) => ({ teamId })) }).frames(5, () => {}).packets();
    const firstParticipants = later.findIndex(({ packet }) => packet.packetId === PacketId.participants);
    const secondParticipants = later.findIndex(({ packet }, i) => i > firstParticipants && packet.packetId === PacketId.participants);
    bb.push(later.slice(0, secondParticipants).filter((_, i) => i !== firstParticipants));
    expect(bb.seen.every((s) => s.decisions.length === 0)).toBe(true);
    bb.push(later.slice(secondParticipants));
    const got = last(bb.seen).decisions.map(({ frame: _f, ...d }) => d);
    expect(got).toHaveLength(2);
    expect(got).toEqual(expect.arrayContaining([
      { kind: 'association', role: { kind: 'humanDriver', car: 0 }, profile: 'driver:person:b' },
      { kind: 'association', role: { kind: 'car', car: 1 }, profile: 'car:7' },
    ]));
    const fileB = await bb.end();
    const entries = sidecarOf(fileB);
    expect(entries.map((e) => e.decision)).toEqual(expect.arrayContaining(got));
    // the human role's entry carries its seat; the car role's none
    expect(entries.find((e) => (e.decision['role'] as ProfileRole).kind === 'humanDriver')).toMatchObject({ seat: { teamId: 3, raceNumber: 1 }, committedAt: expect.any(String) });
    expect(entries.find((e) => (e.decision['role'] as ProfileRole).kind === 'car')).not.toHaveProperty('seat');
  });

  it('track null rejected: no feed gets a decision', async () => {
    const b = bridge();
    const a = b.feed(A);
    const packets = builder(0).frames(12, () => {}).packets();
    a.push(slice(packets, 0, 6));
    expect(b.routing.apply({ kind: 'profiles.association.set', feedId: A, role: { kind: 'track' }, profile: null }).ok).toBe(false);
    a.push(slice(packets, 6, 12));
    const file = await a.end();
    for (const s of a.seen) expect(s.decisions).toEqual([]);
    expect(sidecarOf(file)).toEqual([]);
  });
});

describe('profiles.association (C54, C62c)', () => {
  it('no naming: null, unassigned 1; a naming for the seat starts it; a set changes it', async () => {
    const naming: SeatNaming = { seat: { teamId: 3, raceNumber: 1 }, profile: 'driver:person:dr', committedAt: '2026-11-20T18:00:00.000Z', from: 'correction' };
    const b = bridge([naming]);
    const [a, bb] = [b.feed(A), b.feed(B)];
    const packets = [builder(0).frames(20, () => {}).packets(), builder(1).frames(20, () => {}).packets()];
    a.push(slice(packets[0]!, 0, 6));
    bb.push(slice(packets[1]!, 0, 6));
    // A's player (seat 3 #1) is named; B's player (seat 3 #2) is not: unassigned 1
    expect(b.association(A)).toMatchObject({ association: { track: expect.stringMatching(/^track:/), humanDriver: ['driver:person:dr', null, null, null] }, unassigned: 0 });
    expect(b.association(B)).toMatchObject({ association: { humanDriver: ['driver:person:dr', null, null, null] }, unassigned: 1 });
    expect(b.routing.apply({ kind: 'profiles.association.set', feedId: B, role: human(1), profile: 'driver:person:asym' })).toEqual({ ok: true });
    a.push(slice(packets[0]!, 6, 12));
    bb.push(slice(packets[1]!, 6, 12));
    expect(b.association(B)).toMatchObject({ association: { humanDriver: ['driver:person:dr', 'driver:person:asym', null, null] }, unassigned: 0 });
    expect(b.association(A)).toMatchObject({ association: { humanDriver: ['driver:person:dr', 'driver:person:asym', null, null] }, unassigned: 0 });
  });
});

describe('the decisions sidecar the pipeline writes decodes (C38, C76; P1 pins the decoder itself)', () => {
  it('decodeGivenDecision decodes association; old sidecar entries without seat decode', async () => {
    const { a, fileA } = await setOnA();
    expect(recordingDecisions(fileA, log).decisions).toEqual([{
      recordIndex: expect.any(Number),
      decision: { kind: 'association', role: { kind: 'humanDriver', car: 0 }, profile: 'driver:person:dr' },
      seat: { teamId: 3, raceNumber: 1 },
      committedAt: COMMITTED_AT,
    }]);
    // the recording replayed alone places it again
    expect(last(await replay(fileA, A)).decisions).toEqual(last(a.seen).decisions);

    // the same entry as an old sidecar holds it, without seat and time
    const dir = tmp();
    const old = join(dir, basename(fileA));
    copyFileSync(fileA, old);
    const [entry] = sidecarOf(fileA);
    writeFileSync(sidecarPath(old), `${JSON.stringify([{ recordIndex: entry!.recordIndex, decision: entry!.decision }], null, 2)}\n`);
    const decoded = recordingDecisions(old, log).decisions;
    expect(decoded).toEqual([{ recordIndex: entry!.recordIndex, decision: entry!.decision }]);
    expect(decoded[0]).not.toHaveProperty('seat');
    expect(last(await replay(old, A)).decisions).toEqual(last(a.seen).decisions);
  });
});
