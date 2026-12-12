// Simulator switch Task TB (C62c as changed 2026-12-12, C76, C27a, C38, C62a): an actual compound first seen in a session
// after its start association, with no tyre role, is named by the bridge: one association decision `{ tyre: <code> } →
// tyre:<code>`, committed through the session scope (every feed of the session, each into its own decisions sidecar), with
// the frame current then; the store's profile is created where it does not exist yet. Each compound once: one the
// association in force names gets none. A replay places it again from the sidecar and commits nothing of its own; a
// flashback before its frame voids it, and the bridge names the compound again when it shows again.
//
// "Seen": the compounds of the session's cars and of the player's tyre sets in the live state (C62c's rule), as a probe
// unit sees them each frame. The compound shows on frame i; the bridge commits after it, so the decision lands with the
// next frame, i + 1, as every decision committed between frames does (C76). Builder sessions on manual sources; the
// profile store is M4's on a temporary data dir (C84). Seam: `./snapshot-support.ts`.
import { afterEach, describe, expect, it } from 'vitest';
import { feedId, type DecisionRecord, type EntryKey, type FeedId, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { EngineView, QuickCalculator } from '@pitwall/engine';
import { defineFeature, type Feature } from '../../src/features/feature.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { PwrecSource } from '../../src/input/pwrec-source.ts';
import { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { compoundCode } from '../../src/profiles/basis/slots-association.ts';
import { bridge, builder, decisionsOf, log, profileStore, replayOf, slice, snapshotSidecarOf, stopAll, TEAMS, WALL, type Timed } from './snapshot-support.ts';

const A = feedId('udp-20777');
const B = feedId('udp-20778');

type AssociationRecord = Extract<DecisionRecord, { kind: 'association' }>;

/** What the probe saw on one frame. */
type Seen = {
  /** The game codes of the compounds the session's cars run and the player's tyre sets hold, as the live state has them. */
  compounds: number[];
  /** `view.profiles`' tyre roles (`null`: no snapshot yet). */
  tyre: Record<string, string> | null;
  /** The profiles whose values `view.profiles` holds. */
  held: string[];
  /** The snapshot in force. */
  snapshot: string | null;
  decisions: DecisionRecord[];
};

/** A unit that keeps, each frame, the compounds seen, `view.profiles` and the projection's decisions. */
function probe(player: number): { feature: Feature; seen: Seen[]; values: () => Record<ProfileId, Record<EntryKey, ProfileValue>> | null } {
  const seen: Seen[] = [];
  let values: Record<ProfileId, Record<EntryKey, ProfileValue>> | null = null;
  const calc: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.late-compound-probe',
    reads: ['feed', 'decisions', 'tyres'],
    cadence: 'frame',
    compute: (view: EngineView) => {
      const codes = new Set<number>();
      const add = (compound: Parameters<typeof compoundCode>[0]): void => {
        const code = compoundCode(compound);
        if (code !== undefined) codes.add(code);
      };
      view.live.cars.slice(0, TEAMS.length).forEach((car) => add(car.tyres.actualCompound));
      const sets = view.live.cars[player]?.tyres.sets;
      if (sets?.known === true) for (const set of sets.value.sets) add(set.actualCompound);
      const history = view.history as unknown as { decisions: readonly DecisionRecord[] };
      const profiles = view.profiles;
      values = profiles.known ? (structuredClone(profiles.value.values) as Record<ProfileId, Record<EntryKey, ProfileValue>>) : null;
      seen.push({
        compounds: [...codes].sort((a, b) => a - b),
        tyre: profiles.known ? (structuredClone(profiles.value.association.tyre) as Record<string, string>) : null,
        held: profiles.known ? Object.keys(profiles.value.values).sort() : [],
        snapshot: profiles.known ? profiles.value.snapshot : null,
        decisions: structuredClone([...history.decisions]) as DecisionRecord[],
      });
      return seen.length;
    },
  };
  return { feature: defineFeature({ name: 'late-compound-probe', calculators: [calc], topics: [] }), seen, values: () => values };
}

const tyreDecisions = (s: Seen): AssociationRecord[] =>
  s.decisions.filter((d): d is AssociationRecord => d.kind === 'association' && d.role.kind === 'tyre');
const compoundOf = (d: AssociationRecord): number => (d.role.kind === 'tyre' ? d.role.compound : -1);
const last = (seen: readonly Seen[]): Seen => {
  expect(seen.length, 'the probe ran').toBeGreaterThan(0);
  return seen.at(-1)!;
};
/** The first frame whose live state shows `code`. */
const firstShowing = (seen: readonly Seen[], code: number): number => seen.findIndex((s) => s.compounds.includes(code));
/** The first frame whose `view.profiles` names a profile for `code`'s tyre role. */
const firstNamed = (seen: readonly Seen[], code: number): number => seen.findIndex((s) => s.tyre?.[code] !== undefined);

type SidecarEntry = ReturnType<typeof decisionsOf>[number];
/** A decisions sidecar's association entries of tyre roles. */
const tyreEntries = (file: string): SidecarEntry[] =>
  decisionsOf(file).filter((e) => e.decision.kind === 'association' && (e.decision['role'] as { kind: string }).kind === 'tyre');
const namingOf = (code: number) => ({ kind: 'association', role: { kind: 'tyre', compound: code }, profile: `tyre:${code}` });

/** A builder session (4 cars, every car on C3, 18) in which car `slot` fits `code` from frame `from` on. */
const fitting = (player: number, o: { slot: number; code: number; from: number; frames: number; uid?: bigint }): Timed =>
  builder(player, o.uid === undefined ? {} : { uid: o.uid }).frames(o.frames, (f, i) => {
    if (i >= o.from) f.status.carStatusData[o.slot]!.actualTyreCompound = o.code;
  }).packets();

/** Replays a session file alone with its sidecars (as `pitwall replay` builds it): what the probe saw. */
async function replay(file: string, id: FeedId, player: number): Promise<Seen[]> {
  const p = probe(player);
  const pipeline = new FeedPipeline({
    feedId: id,
    source: new PwrecSource({ feedId: id, path: file, mode: 'asFastAsPossible' }),
    hub: new TopicHub({ now: () => 0 }),
    features: [p.feature],
    log,
    wallClock: () => WALL,
    ...replayOf(file),
  });
  pipeline.start();
  await pipeline.done;
  return p.seen;
}

/** What a replay must reproduce of each frame: the tyre roles, the values held, the snapshot, the tyre decisions. */
const shown = (seen: readonly Seen[]) => seen.map((s) => ({ tyre: s.tyre, held: s.held, snapshot: s.snapshot, decisions: tyreDecisions(s) }));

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

describe('a compound first seen after the start association (C62c, C76)', () => {
  it('a car fits a compound no car had run: one decision, with the next frame; the role and its values from it, none before', async () => {
    const { store } = opened();
    const b = bridge(store);
    const p = probe(0);
    const a = b.feed(A, { features: [p.feature] });
    a.push(fitting(0, { slot: 2, code: 17, from: 20, frames: 40 }));
    const file = await a.end();
    const seen = p.seen;

    const shows = firstShowing(seen, 17);
    expect(shows, 'C4 (17) shows after the start').toBeGreaterThan(firstNamed(seen, 18));
    const named = firstNamed(seen, 17);
    expect(named, 'named with the next frame').toBe(shows + 1);
    // before it no role and no values of tyre:17; from it both
    for (const [k, s] of seen.entries()) {
      expect(s.tyre?.[17], `frame ${k}`).toBe(k >= named ? 'tyre:17' : undefined);
      expect(s.held.includes('tyre:17'), `frame ${k}`).toBe(k >= named);
    }
    // the decision is recorded on that frame, once
    expect(tyreDecisions(seen[named - 1]!)).toEqual([]);
    expect(tyreDecisions(seen[named]!)).toEqual([{ ...namingOf(17), frame: expect.any(Number) }]);
    expect(tyreDecisions(last(seen))).toEqual(tyreDecisions(seen[named]!));
    // the start's compound gets none
    expect(seen.every((s) => tyreDecisions(s).every((d) => compoundOf(d) === 17))).toBe(true);
    // the decisions sidecar holds it once, without seat or time (no human role)
    expect(tyreEntries(file)).toEqual([{ recordIndex: expect.any(Number), decision: namingOf(17) }]);
    // profiles.association follows it (C54)
    expect(b.association(A)).toMatchObject({ association: { tyre: { 17: 'tyre:17', 18: 'tyre:18' } } });
  });

  it("the player's tyre sets become known only after the slots: each compound they show that no role names, once", async () => {
    const { store } = opened();
    const b = bridge(store);
    const p = probe(0);
    const a = b.feed(A, { features: [p.feature] });
    const sets = [16, 17, 18, 7, 8];
    a.push(builder(0).frames(30, (f, i) => {
      if (i >= 10) f.add('tyreSets', { carIdx: 0, tyreSetData: sets.map((actualTyreCompound) => ({ actualTyreCompound, visualTyreCompound: actualTyreCompound })) });
    }).packets());
    const file = await a.end();
    const seen = p.seen;

    // the start association names C3 (18) only: every car runs it, no set was known yet
    const start = seen.findIndex((s) => s.tyre !== null);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(Object.keys(seen[start]!.tyre!)).toEqual(['18']);
    const shows = firstShowing(seen, 16);
    expect(shows).toBeGreaterThan(start);
    for (const code of [7, 8, 16, 17]) {
      expect(firstShowing(seen, code), `${code} shows with the sets`).toBe(shows);
      expect(firstNamed(seen, code), `${code} named with the next frame`).toBe(shows + 1);
    }
    const final = tyreDecisions(last(seen));
    expect(final.map(compoundOf).sort((x, y) => x - y)).toEqual([7, 8, 16, 17]);
    expect(final.map(({ frame: _f, ...d }) => d)).toEqual(expect.arrayContaining([7, 8, 16, 17].map(namingOf)));
    expect(tyreEntries(file).map((e) => e.decision)).toHaveLength(4);
    expect(tyreEntries(file).map((e) => e.decision)).toEqual(expect.arrayContaining([7, 8, 16, 17].map(namingOf)));
  });

  it('a compound the start association already names gets no decision, also when another car fits it later', async () => {
    const { store } = opened();
    const b = bridge(store);
    const p = probe(0);
    const a = b.feed(A, { features: [p.feature] });
    // car 2 runs C5 (16) from the start; car 3 fits it at frame 15
    a.push(builder(0).frames(30, (f, i) => {
      f.status.carStatusData[2]!.actualTyreCompound = 16;
      if (i >= 15) f.status.carStatusData[3]!.actualTyreCompound = 16;
    }).packets());
    const file = await a.end();
    const named = p.seen.filter((s) => s.tyre !== null);
    expect(named.length).toBeGreaterThan(15);
    for (const s of named) expect(s.tyre).toEqual({ 16: 'tyre:16', 18: 'tyre:18' });
    for (const s of p.seen) expect(s.decisions.filter((d) => d.kind === 'association')).toEqual([]);
    expect(decisionsOf(file).filter((e) => e.decision.kind === 'association')).toEqual([]);
  });

  it('a compound no profile exists for: the store creates its profile, and its values reach the run with the role (C62a)', async () => {
    const { store } = opened();
    // code 9 (classic dry): an actual compound the store does not create at its start
    expect(store.list().some((profile) => profile.id === 'tyre:9')).toBe(false);
    const b = bridge(store);
    const p = probe(0);
    const a = b.feed(A, { features: [p.feature] });
    a.push(fitting(0, { slot: 2, code: 9, from: 15, frames: 35 }));
    const file = await a.end();
    const seen = p.seen;

    expect(store.list().some((profile) => profile.id === 'tyre:9')).toBe(true);
    const named = firstNamed(seen, 9);
    expect(named).toBe(firstShowing(seen, 9) + 1);
    for (const [k, s] of seen.entries()) expect(s.held.includes('tyre:9'), `frame ${k}`).toBe(k >= named);
    expect(p.values()?.['tyre:9']).toEqual(store.resolvedAll()['tyre:9']);
    expect(tyreDecisions(last(seen)).map(({ frame: _f, ...d }) => d)).toEqual([namingOf(9)]);
    expect(tyreEntries(file).map((e) => e.decision)).toEqual([namingOf(9)]);
    // the snapshot in force from that frame holds it, and the sidecar keeps that snapshot (C59)
    const sidecar = snapshotSidecarOf(file)!;
    const inForce = seen[named]!.snapshot!;
    expect(sidecar.snapshots[inForce]?.values).toHaveProperty(['tyre:9']);

    // a replay reproduces every frame from the sidecars (C38)
    const replayed = await replay(file, A, 0);
    expect(shown(replayed.slice(0, seen.length))).toEqual(shown(seen));
  });
});

describe('the replay (C38, C76)', () => {
  it('places the decision again from the sidecar, at the same frame, and commits none of its own', async () => {
    const { store } = opened();
    const b = bridge(store);
    const p = probe(0);
    const a = b.feed(A, { features: [p.feature] });
    a.push(fitting(0, { slot: 2, code: 17, from: 20, frames: 40 }));
    const file = await a.end();
    const before = decisionsOf(file);
    expect(tyreEntries(file).map((e) => e.decision), 'the live run named it').toEqual([namingOf(17)]);

    const replayed = await replay(file, A, 0);
    expect(replayed.length).toBeGreaterThanOrEqual(p.seen.length);
    expect(shown(replayed.slice(0, p.seen.length))).toEqual(shown(p.seen));
    for (const s of replayed) expect(tyreDecisions(s).length).toBeLessThanOrEqual(1);
    expect(tyreDecisions(last(replayed))).toEqual(tyreDecisions(last(p.seen)));
    // the replay writes nothing beside the recording (C59)
    expect(decisionsOf(file)).toEqual(before);
  });
});

describe('every feed of the session (C76, C1a)', () => {
  it('a second feed of the session gets it, though its own frames never show the compound', async () => {
    const { store } = opened();
    const b = bridge(store);
    const [pa, pb] = [probe(0), probe(1)];
    const a = b.feed(A, { features: [pa.feature] });
    const bb = b.feed(B, { features: [pb.feature] });
    const packetsA = fitting(0, { slot: 2, code: 17, from: 20, frames: 40 });
    const packetsB = builder(1).frames(40, () => {}).packets();
    a.push(slice(packetsA, 0, 10));
    bb.push(slice(packetsB, 0, 10));
    a.push(slice(packetsA, 10, 40));
    bb.push(slice(packetsB, 10, 40));
    const [fileA, fileB] = [await a.end(), await bb.end()];

    expect(pb.seen.every((s) => !s.compounds.includes(17))).toBe(true);
    expect(tyreDecisions(last(pb.seen)).map(({ frame: _f, ...d }) => d)).toEqual([namingOf(17)]);
    expect(last(pb.seen).tyre?.[17]).toBe('tyre:17');
    for (const file of [fileA, fileB]) expect(tyreEntries(file).map((e) => e.decision)).toEqual([namingOf(17)]);
  });

  it('both feeds see the compound: each feed records it once, never twice', async () => {
    const { store } = opened();
    const b = bridge(store);
    const [pa, pb] = [probe(0), probe(1)];
    const a = b.feed(A, { features: [pa.feature] });
    const bb = b.feed(B, { features: [pb.feature] });
    const packetsA = fitting(0, { slot: 2, code: 17, from: 20, frames: 40 });
    const packetsB = fitting(1, { slot: 2, code: 17, from: 20, frames: 40 });
    // in turns of five frames: A reaches frame 20 first, B's frame 20 follows while A's decision still waits for B's next frame
    for (let from = 0; from < 40; from += 5) {
      a.push(slice(packetsA, from, from + 5));
      bb.push(slice(packetsB, from, from + 5));
    }
    const [fileA, fileB] = [await a.end(), await bb.end()];

    for (const seen of [pa.seen, pb.seen]) {
      for (const s of seen) expect(tyreDecisions(s).length).toBeLessThanOrEqual(1);
      expect(tyreDecisions(last(seen)).map(({ frame: _f, ...d }) => d)).toEqual([namingOf(17)]);
    }
    for (const file of [fileA, fileB]) expect(tyreEntries(file).map((e) => e.decision)).toEqual([namingOf(17)]);
  });
});

describe('a flashback before the decision (C27a)', () => {
  /** Frames 0–39 (car 2 fits C4 at frame 20), then the game rewinds to frame 15: frames 16–69 again, the fit at 20 again. */
  const withFlashback = (): Timed => {
    const original = fitting(0, { slot: 2, code: 17, from: 20, frames: 40 });
    const undone = 40 - 16;
    const again = fitting(0, { slot: 2, code: 17, from: 20, frames: 70 })
      .filter(({ packet }) => packet.header.frameIdentifier >= 16)
      .map(({ packet, receivedAtMs }) => ({
        packet: { ...packet, header: { ...packet.header, overallFrameIdentifier: packet.header.frameIdentifier + undone } },
        receivedAtMs: receivedAtMs + undone * 16,
      })) as Timed;
    return [...original, ...again];
  };

  it('voids the decision; the compound shows again and is named again, once', async () => {
    const { store } = opened();
    const b = bridge(store);
    const p = probe(0);
    const a = b.feed(A, { features: [p.feature] });
    a.push(withFlashback());
    const file = await a.end();
    const seen = p.seen;

    const first = seen.findIndex((s) => tyreDecisions(s).length > 0);
    expect(first).toBeGreaterThan(0);
    // after the rewind the decision is voided and the role falls back
    const voided = seen.findIndex((s, k) => k > first && tyreDecisions(s).length === 0);
    expect(voided, 'the rewind voids it').toBeGreaterThan(first);
    expect(seen[voided]!.tyre?.[17]).toBeUndefined();
    // the compound shows again: named again with the next frame
    const showsAgain = seen.findIndex((s, k) => k >= voided && s.compounds.includes(17));
    expect(showsAgain).toBeGreaterThanOrEqual(voided);
    expect(tyreDecisions(seen[showsAgain]!)).toEqual([]);
    expect(seen[showsAgain + 1]!.tyre?.[17]).toBe('tyre:17');
    expect(tyreDecisions(seen[showsAgain + 1]!).map(({ frame: _f, ...d }) => d)).toEqual([namingOf(17)]);
    // never two at once, and one at the end
    for (const s of seen) expect(tyreDecisions(s).length).toBeLessThanOrEqual(1);
    expect(tyreDecisions(last(seen)).map(({ frame: _f, ...d }) => d)).toEqual([namingOf(17)]);
    // the sidecar keeps both commits, in order (a recording keeps every decision it got, C76)
    const entries = tyreEntries(file);
    expect(entries.map((e) => e.decision)).toEqual([namingOf(17), namingOf(17)]);
    expect(entries[1]!.recordIndex).toBeGreaterThan(entries[0]!.recordIndex);

    // the replay goes the same way (C38)
    const replayed = await replay(file, A, 0);
    expect(shown(replayed.slice(0, seen.length))).toEqual(shown(seen));
  });
});
