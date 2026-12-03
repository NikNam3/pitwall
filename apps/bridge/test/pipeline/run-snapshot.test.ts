// Race model Plan 2 Task M5, the run snapshot of a live session (C62a as changed by contract changes 5 and 7, C76, C59;
// design §14; Review focus 4; review C1, C10, G3, I4). Feeds A and B run one session (uid 7, player cars 0 and 1 of team
// 3), C another (uid 8). Seam and probe: `./snapshot-support.ts`. Builder sessions on manual sources; the profile store
// is M4's on a temporary data dir (C84).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedId, type DecisionRecord } from '@pitwall/domain';
import { PacketId } from '@pitwall/protocol';
import { createLogger } from '../../src/log.ts';
import { learned, STOP } from '../profiles/support.ts';
import { Writable } from 'node:stream';
import { bridge, builder, chosen, decisionsOf, fakeRatingsFor, last, profileStore, slice, snapshotSidecarOf, stopAll, type Seen } from './snapshot-support.ts';

const A = feedId('udp-20777');
const B = feedId('udp-20778');
const C = feedId('udp-20779');

const closers: Array<() => void> = [];
afterEach(async () => {
  await stopAll();
  for (const close of closers.splice(0)) close();
});

const opened = () => {
  const s = profileStore();
  closers.push(s.closeAll);
  return s;
};

const snapshotsChosen = (seen: readonly Seen[]): DecisionRecord[] => chosen(last(seen));

describe('the start snapshot (C62a, contract changes 5 and 7; Review focus 4)', () => {
  it('the start snapshot enters once the slots are known, at the recorded record index, while frames flow; nothing waits', async () => {
    const { store } = opened();
    const b = bridge(store);
    const a = b.feed(A);
    const bare = b.feed(C, {}, { snapshot: false });
    // the session starts without Participants (the builder's leading one dropped); they arrive with its frame 5
    const packets = builder(0).frames(5, () => {}).participants({ participants: [3, 3, 4, 4].map((teamId) => ({ teamId })) }).frames(10, () => {}).packets();
    const first = packets.findIndex(({ packet }) => packet.packetId === PacketId.participants);
    const withoutFirst = packets.filter((_, i) => i !== first);
    a.push(withoutFirst);
    bare.push(withoutFirst.map((p) => ({ ...p, packet: { ...p.packet, header: { ...p.packet.header, sessionUid: 8n } } })));
    const file = await a.end();
    await bare.end();

    // frames flow as without a snapshot: nothing is held for it
    expect(a.seen.map((s) => s.at)).toEqual(bare.seen.map((s) => s.at));
    expect(a.seen.length).toBeGreaterThan(5);
    // view.profiles is the snapshot exactly on the frames whose slots are known, and none before (notApplicable)
    for (const s of a.seen) expect(s.snapshot !== null, `at ${s.at}`).toBe(s.slots);
    expect(a.seen.some((s) => !s.slots)).toBe(true);

    // the sidecar: the start snapshot, at the record index after the record that made the slots known
    const sidecar = snapshotSidecarOf(file);
    expect(sidecar).toBeDefined();
    expect(sidecar!.startAt).toEqual(expect.any(Number));
    expect(sidecar!.startAt).toBeGreaterThan(0);
    expect(Object.keys(sidecar!.snapshots)).toEqual([sidecar!.start]);
    expect(last(a.seen).snapshot).toBe(sidecar!.start);
    // published as the feed's run input (C54): the start snapshot, named by no decision
    expect(b.active(A).at(-1)).toEqual({ snapshot: sidecar!.start, changedAtFrame: null });
  });

  it('the snapshot holds values exactly as resolved, the start association with the session\'s compounds (C62c; M6 review a)', async () => {
    const { store } = opened();
    const b = bridge(store);
    const a = b.feed(A);
    // slot 1 runs C5 (16), the rest C3 (18)
    a.push(builder(0, { compounds: [18, 16, 18, 18] }).frames(12, () => {}).packets());
    const file = await a.end();
    const sidecar = snapshotSidecarOf(file)!;
    const start = sidecar.snapshots[sidecar.start]!;
    expect(start.fingerprint).toBe(sidecar.start);
    // every profile as the store resolves it, no widening (R15); the profiles ensureFor made included
    expect(start.values).toEqual(store.resolvedAll());
    expect(start.values).toHaveProperty(['track:0']);
    // the start association: the track's, each slot's team's, each compound's, each AI driver's profile; the human none
    expect(start.start).toEqual({
      track: 'track:0',
      car: ['car:3', 'car:3', 'car:4', 'car:4'],
      tyre: { 16: 'tyre:16', 18: 'tyre:18' },
      aiDriver: [null, 'driver:ai:1', 'driver:ai:2', 'driver:ai:3'],
      humanDriver: [null, null, null, null],
    });
    // the published association names the compounds too (C62c; review of M6, finding a)
    expect(b.association(A)).toMatchObject({ association: { tyre: { 16: 'tyre:16', 18: 'tyre:18' } } });
  });

  it('ensureFor gets AI driver ids only; ratingsFor gets the session\'s game version', async () => {
    const { store } = opened();
    const ensureFor = vi.spyOn(store, 'ensureFor');
    const ratingsFor = fakeRatingsFor();
    const b = bridge(store, { ratingsFor });
    const a = b.feed(A);
    a.push(builder(0, { compounds: [18, 16, 18, 18] }).frames(12, () => {}).packets());
    await a.end();
    expect(ensureFor).toHaveBeenCalledOnce();
    const [asked] = ensureFor.mock.calls[0]!;
    expect(asked.trackId).toBe(0);
    expect(new Set(asked.teamIds)).toEqual(new Set([3, 4]));
    // the player's slot is human (driver id 255 in Participants): no AI driver profile for it (M4 review note 2)
    expect([...asked.aiDriverIds].sort()).toEqual([1, 2, 3]);
    expect([...asked.compounds].sort()).toEqual([16, 18]);
    // the builder's header is game version 1.0
    expect(ratingsFor).toHaveBeenCalledWith('1.0');
  });

  it('an unknown game version uses the newest ratings file and says so', async () => {
    const { store } = opened();
    const lines: string[] = [];
    const log = createLogger({ level: 'info', destination: new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } }) });
    const b = bridge(store, { ratingsFor: fakeRatingsFor(true), log });
    const a = b.feed(A);
    a.push(builder(0).frames(10, () => {}).packets());
    await a.end();
    // one line names the game version and the ratings file used in its place (the newest)
    const said = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['gameVersion'] === '1.0' && JSON.stringify(l).includes('newest'));
    expect(said.length).toBeGreaterThanOrEqual(1);
    expect(said[0]).toMatchObject({ ratings: 'test-ratings' });
  });
});

describe('a snapshot mid-session (C62a, C76; design §14; review G3, I4)', () => {
  it('a profile edit mid-session appends a snapshot and commits snapshotChosen on both feeds', async () => {
    const { store } = opened();
    const b = bridge(store);
    const [a, bb, c] = [b.feed(A), b.feed(B), b.feed(C)];
    const packets = [builder(0).frames(20, () => {}).packets(), builder(1).frames(20, () => {}).packets(), builder(2, { uid: 8n }).frames(20, () => {}).packets()];
    a.push(slice(packets[0]!, 0, 8));
    bb.push(slice(packets[1]!, 0, 5));
    c.push(slice(packets[2]!, 0, 6));
    const start = last(a.seen).snapshot;
    expect(start).not.toBeNull();
    expect(last(bb.seen).snapshot).toBe(start);

    expect(store.apply({ kind: 'profiles.override.set', profile: 'car:3', key: 'car-pace.offset', value: 0.004, note: 'test' })).toEqual({ ok: true });
    a.push(slice(packets[0]!, 8, 14));
    bb.push(slice(packets[1]!, 5, 11));
    c.push(slice(packets[2]!, 6, 12));
    const [fileA, fileB, fileC] = [await a.end(), await bb.end(), await c.end()];

    for (const [feed, file] of [[a, fileA], [bb, fileB]] as const) {
      // once on each feed of the session, each at its own engine's next frame
      const decisions = snapshotsChosen(feed.seen);
      expect(decisions).toHaveLength(1);
      const next = (decisions[0] as Extract<DecisionRecord, { kind: 'snapshotChosen' }>).snapshot;
      expect(next).not.toBe(start);
      expect(last(feed.seen).snapshot).toBe(next);
      expect(feed.values()?.['car:3']?.['car-pace.offset']?.value).toEqual({ known: true, value: 0.004, at: 0 });
      // the sidecar: the start kept, the new snapshot appended, holding the values as resolved now
      const sidecar = snapshotSidecarOf(file)!;
      expect(sidecar.start).toBe(start);
      expect(Object.keys(sidecar.snapshots).sort()).toEqual([start, next].sort());
      expect(sidecar.snapshots[next]!.values).toEqual(store.resolvedAll());
      // and the decisions sidecar names it (C76: the recording replays alone)
      expect(decisionsOf(file).filter((d) => d.decision.kind === 'snapshotChosen')).toEqual([{ recordIndex: expect.any(Number), decision: { kind: 'snapshotChosen', snapshot: next } }]);
    }
    // the other session's feed gets no decision, though its own snapshot follows the store at its next change
    expect(snapshotsChosen(c.seen)).toHaveLength(1);
    expect(decisionsOf(fileC).filter((d) => d.decision.kind === 'snapshotChosen')).toHaveLength(1);
  });

  it('a population value\'s change and a new profile made by another session\'s ensureFor make a snapshot; markStale makes none (review I4)', async () => {
    const { store } = opened();
    // a learned value resting on fingerprint `fp-x`, learned before the session
    store.saveLearned('driver:ai:3', { 'pit-stop.stopMs': learned(3100, 300, { used: { 'track:0|pit-loss.laneMs.green': 'fp-x' } }) });
    expect(STOP.key).toBe('pit-stop.stopMs');
    const b = bridge(store);
    const a = b.feed(A);
    const packets = builder(0).frames(40, () => {}).packets();
    a.push(slice(packets, 0, 6));
    const start = last(a.seen).snapshot!;

    // markStale: only stale flags change, which the fingerprint leaves out
    expect(store.markStale(new Set(['fp-x']))).toBe(1);
    a.push(slice(packets, 6, 12));
    expect(snapshotsChosen(a.seen)).toEqual([]);
    expect(last(a.seen).snapshot).toBe(start);

    // a population value
    expect(store.apply({ kind: 'profiles.override.set', profile: 'car:population', key: 'car-pace.offset.tauBetween', value: 0.02, note: 'test' })).toEqual({ ok: true });
    a.push(slice(packets, 12, 20));
    expect(snapshotsChosen(a.seen)).toHaveLength(1);

    // a profile another session's ensureFor created
    expect(store.ensureFor({ trackId: 0, teamIds: [], aiDriverIds: [77], compounds: [] })).toEqual(['driver:ai:77']);
    a.push(slice(packets, 20, 28));
    const file = await a.end();
    const decisions = snapshotsChosen(a.seen) as Extract<DecisionRecord, { kind: 'snapshotChosen' }>[];
    expect(decisions).toHaveLength(2);
    const sidecar = snapshotSidecarOf(file)!;
    expect(Object.keys(sidecar.snapshots)).toHaveLength(3);
    expect(sidecar.snapshots[decisions[1]!.snapshot]!.values).toHaveProperty(['driver:ai:77']);
  });

  it('a late feed gets the newest snapshot (C76)', async () => {
    const { store } = opened();
    const b = bridge(store);
    const a = b.feed(A);
    const packetsA = builder(0).frames(30, () => {}).packets();
    a.push(slice(packetsA, 0, 6));
    expect(store.apply({ kind: 'profiles.override.set', profile: 'car:3', key: 'car-pace.offset', value: 0.004, note: 'test' })).toEqual({ ok: true });
    a.push(slice(packetsA, 6, 12));
    const newest = (snapshotsChosen(a.seen)[0] as Extract<DecisionRecord, { kind: 'snapshotChosen' }> | undefined)?.snapshot;
    expect(newest).toBeDefined();

    // B's session's slots become known only now
    const bb = b.feed(B);
    bb.push(builder(1).frames(12, () => {}).packets());
    const fileB = await bb.end();
    expect(last(bb.seen).snapshot).toBe(newest);
    expect(snapshotsChosen(bb.seen).map((d) => (d as Extract<DecisionRecord, { kind: 'snapshotChosen' }>).snapshot)).toEqual([newest]);
    // its sidecar holds the snapshot the decision names, so its recording replays alone (C59)
    expect(snapshotSidecarOf(fileB)!.snapshots).toHaveProperty([newest!]);
    await a.end();
  });
});
