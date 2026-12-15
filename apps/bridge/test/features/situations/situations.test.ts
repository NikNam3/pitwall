// The situation topics (C20, C53–C55, C57, C33, C49): one core topic per sub-machine, `situation.<camelMachineId>`,
// bound with `bindSituation(topic, machine)` in the one feature `situations`. Its value is the machine's open spans as
// they are (`MachineSpans`, `view.situation.byMachine[machine]`), each with the frame it opened on (C26), and no signal
// (C13, C54); closed spans are not resent at the topic's rate (contracts 0f4caa8). A state topic, recomputed after a flashback,
// so a client then holds what a run that never received the undone frames gives it (C33). Published only while
// subscribed; a new subscriber gets the current open spans at once (ruling 3, C49).
//
// What the open spans are is the engine's, read here by a probe unit with an `insights` hook (so it always runs) that
// reads every `spans:<machine>` tag and keeps a copy of each machine's open spans whenever any machine's spans changed.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOPICS, type MachineSpans, type ServerMessage, type TopicName } from '@pitwall/contracts';
import { SPAN_DECLARATIONS, type FeedId, type MachineId } from '@pitwall/domain';
import type { QuickCalculator } from '@pitwall/engine';
import { ScenarioBuilder, packetBytes } from '../../../../../packages/engine/test/builders/index.ts';
import { defineFeature, type Feature } from '../../../src/features/feature.ts';
import { FEATURES } from '../../../src/features/index.generated.ts';
import { TopicHub } from '../../../src/hub/topic-hub.ts';
import type { PacketSource } from '../../../src/input/packet-source.ts';
import { PwrecSource } from '../../../src/input/pwrec-source.ts';
import { createLogger } from '../../../src/log.ts';
import { FeedPipeline } from '../../../src/pipeline/feed-pipeline.ts';
import { openDatabase } from '../../../src/storage/db.ts';
import { WeekendRepository } from '../../../src/storage/weekend-repository.ts';
import { segmentPath } from '../../fixtures/replay.ts';
import { ArraySource, type PreparedPacket } from '../../helpers/array-source.ts';
import { ManualSource } from '../../helpers/manual-source.ts';

const F = 'situations' as FeedId;
const silent = createLogger({ level: 'silent' });

const MACHINES: readonly MachineId[] = SPAN_DECLARATIONS.map((d) => d.machine);
/** The topic of a machine's spans: `situation.` and the machine id in camelCase (C53, C56: a core topic, no owner prefix). */
const topicOf = (machine: MachineId): TopicName => `situation.${machine.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}` as TopicName;
const SITUATION_TOPICS = MACHINES.map(topicOf);

/**
 * Every signal of C12, by its game name and by the name the engine's signals module gives it: none may appear as a key
 * anywhere in a situation topic's value (C13, C54).
 */
const SIGNAL_FIELDS = new Set([
  'pitStatus', 'driverStatus', 'pitLaneTimerActive', 'resultStatus', 'numPitStops', 'pitStopShouldServePen',
  'numUnservedDriveThroughPens', 'numUnservedStopGoPens', 'penalties', 'totalWarnings', 'cornerCuttingWarnings',
  'currentLapInvalid', 'vehicleFIAFlags', 'vehicleFiaFlags', 'drsAllowed', 'networkPaused', 'safetyCarStatus', 'marshalZones',
  'numSafetyCarPeriods', 'numVirtualSafetyCarPeriods', 'numRedFlagPeriods', 'sessionType', 'weekendStructure',
  'numSessionsInWeekend', 'ruleSet', 'gamePaused', 'isSpectating', 'spectatorCarIndex', 'numActiveCars', 'aiControlled',
  'shouldServePenalty', 'unservedDriveThroughs', 'unservedStopGos', 'timePenaltyMs', 'fiaFlag', 'periods', 'signals',
]);

/** Every key of `value`, at any depth. */
function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, into);
  else if (value !== null && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      keysOf(inner, into);
    }
  }
  return into;
}

/** The situations feature, as the generated feature index collects it (C63). */
const situationsFeature = (): Feature => {
  const feature = FEATURES.find((f) => f.name === 'situations');
  if (feature === undefined) throw new Error('no feature "situations" in the generated feature index');
  return feature;
};

/**
 * Each machine's open spans on every frame the probe runs (every frame's timing changes, so every frame): what the engine's
 * view holds then, copied. It reads `timing` as well as the spans: after a rewind the restored bookkeeping already holds
 * its output as of the target and a stateless reader does nothing on the rewind itself (C30, simulator switch RW), so with
 * the spans alone its last entry would be one an undone frame pushed (this array is the test's, no rewind takes it back).
 */
function spansProbe() {
  const seen: Array<Record<MachineId, MachineSpans>> = [];
  const probe: QuickCalculator<number> = {
    kind: 'quick',
    id: 'probe.spans',
    reads: ['timing', ...MACHINES.map((machine) => `spans:${machine}`)] as never,
    cadence: 'frame',
    compute: ({ situation }) => {
      seen.push(Object.fromEntries(MACHINES.map((machine) => [machine, structuredClone({
        open: [...(situation.byMachine[machine] ?? [])],
      }) as MachineSpans])));
      return seen.length;
    },
    insights: () => [],
  };
  return { feature: defineFeature({ name: 'probe-spans', calculators: [probe], topics: [] }), seen };
}

/** One hub, one client; `inbox` keeps each message as sent and a deep copy taken when it was sent. */
function client(now: () => number, onDemandChange?: () => void) {
  const hub = new TopicHub({ now, ...(onDemandChange && { onDemandChange }) });
  const inbox: Array<{ message: ServerMessage; asSent: ServerMessage }> = [];
  hub.addClient('c', { send: (message) => inbox.push({ message, asSent: structuredClone(message) }), bufferedAmount: () => 0 });
  const subscribe = (topic: TopicName) => hub.subscribe({ clientId: 'c', id: topic, topic, params: {}, feedId: F });
  /** The values received on subscription `id` (the topic's name), from snapshots and updates, in order. */
  const values = (id: string): MachineSpans[] =>
    inbox.flatMap(({ message: m }) => ((m.type === 'snapshot' || m.type === 'update') && m.id === id && 'value' in m ? [m.value as MachineSpans] : []));
  return { hub, inbox, subscribe, values };
}

/**
 * Runs `source` through a pipeline with the situations feature and the probe, every situation topic subscribed. With
 * `stored`, the session is also stored (a temporary database, C84), and `closed()` reads its projection's spans.
 */
async function run(source: PacketSource, o: { stored?: boolean } = {}) {
  let now = 0;
  const c = client(() => (now += 1000)); // every publish is due: nothing is throttled away
  for (const topic of SITUATION_TOPICS) c.subscribe(topic);
  const probe = spansProbe();
  const db = o.stored === true ? openDatabase(join(mkdtempSync(join(tmpdir(), 'situations-')), 's.db')) : undefined;
  const pipeline = new FeedPipeline({ feedId: F, source, hub: c.hub, features: [situationsFeature(), probe.feature], log: silent,
    ...(db && { storage: { db, rulesVersion: 'unversioned' } }) });
  pipeline.start();
  await pipeline.done;
  /** The stored session's projection's spans: every span the session end closed is there (C28). */
  const closed = async () => {
    if (db === undefined) throw new Error('run without storage');
    const weekendId = db.prepare('SELECT weekend_id FROM sessions').pluck().get() as string;
    const [row] = new WeekendRepository(db).sessionsOf(weekendId);
    const projection = await new WeekendRepository(db).projectionOf({ sessionUid: row!.sessionUid, weekendId, playerCar: row!.playerCar });
    return projection!.spans;
  };
  return { ...c, seen: probe.seen, closed };
}

/** `span` as a closed span matches it: the same machine, id, kind, car and zone (Task 27, rule 4). */
const closedAs = (span: MachineSpans['open'][number]) => expect.objectContaining({ machine: span.machine, id: span.id, kind: span.kind,
  startFrame: span.startFrame, endFrame: expect.any(Number), ...(span.carId !== undefined && { carId: span.carId }), ...(span.zone !== undefined && { zone: span.zone }) });

/**
 * Runs `packets` through a live-like pipeline (a `ManualSource`) like `run`, and notes each situation topic's last value
 * while the input lasts, before the source stops and the session ends.
 */
async function runBeforeEnd(packets: PreparedPacket[]) {
  let now = 0;
  const c = client(() => (now += 1000));
  for (const topic of SITUATION_TOPICS) c.subscribe(topic);
  const probe = spansProbe();
  const source = new ManualSource(F);
  const pipeline = new FeedPipeline({ feedId: F, source, hub: c.hub, features: [situationsFeature(), probe.feature], log: silent });
  pipeline.start();
  for (const p of packets) source.push(p.bytes, p.receivedAtMs);
  const lastBeforeEnd = Object.fromEntries(SITUATION_TOPICS.map((topic) => [topic, structuredClone(c.values(topic).at(-1))])) as Record<TopicName, MachineSpans | undefined>;
  await pipeline.stop();
  return { ...c, seen: probe.seen, lastBeforeEnd };
}

type Timed = ReturnType<ScenarioBuilder['packets']>;
const toPrepared = (packets: Timed): PreparedPacket[] => packets.map(({ packet, receivedAtMs }) => ({ bytes: packetBytes(packet), receivedAtMs }));

/** `vehicleFiaFlags` 3: yellow (0: none). */
const YELLOW = 3;
/** Two cars; car 0 is shown yellow on the frames in `[yellow.from, yellow.to)`, so car-flags opens a yellow span there and a new one after. */
const scenario = (frames: number, yellow?: { from: number; to: number }) =>
  new ScenarioBuilder({ sessionUid: 77n, cars: 2 }).session().participants().frames(frames, (d, i) => {
    d.status.carStatusData[0]!.vehicleFiaFlags = yellow !== undefined && i >= yellow.from && i < yellow.to ? YELLOW : 0;
  });

/**
 * Frames 0..59 with car 0 yellow on 40..49, then the game rewinds to frame 30 and plays 31..79 without a yellow
 * (`overallFrameIdentifier` keeps rising). The yellow spans were recorded only by undone frames.
 */
const withFlashback = (): PreparedPacket[] => {
  const continuation = scenario(80).packets().filter((p) => p.packet.header.frameIdentifier > 30 && p.packet.header.frameIdentifier < 80);
  const rewound = continuation.map(({ packet, receivedAtMs }) => ({
    packet: { ...packet, header: { ...packet.header, overallFrameIdentifier: packet.header.frameIdentifier + 29 } },
    receivedAtMs: receivedAtMs + 29 * 16,
  }));
  return [...toPrepared(scenario(60, { from: 40, to: 50 }).packets()), ...toPrepared(rewound)];
};

/** The race segment's run, shared by the rows that read it. */
let segment: ReturnType<typeof run> | undefined;
const segmentRun = () => (segment ??= run(new PwrecSource({ feedId: F, path: segmentPath('race-drive-through-served.pwrec.gz'), mode: 'asFastAsPossible' }), { stored: true }));

const hasYellow = (value: MachineSpans | undefined): boolean =>
  value !== undefined && value.open.some((span) => span.kind === 'yellow');

describe('the situations feature (C53, C55, C63)', () => {
  it('binds one topic per sub-machine, situation.<camelMachineId>, each with bindSituation(topic, machine), and runs no calculator', () => {
    const feature = situationsFeature();
    expect(feature.calculators).toEqual([]);
    const byTopic = (a: { topic: string }, b: { topic: string }) => (a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0);
    expect([...feature.topics].sort(byTopic)).toEqual(MACHINES.map((machine) => ({ topic: topicOf(machine), fromSituation: machine })).sort(byTopic));
  });

  it('every situation topic of the contracts package is one of these, and each is a core state topic of the feed', () => {
    const declared = Object.keys(TOPICS).filter((name) => name.startsWith('situation.')).sort();
    expect(declared).toEqual([...SITUATION_TOPICS].sort());
    for (const topic of SITUATION_TOPICS) expect(TOPICS[topic], topic).toMatchObject({ owner: 'core', scope: 'feed', mode: 'state' });
  });
});

describe('each situation topic carries the open spans of its machine and no signal field (C20, C54, C13)', () => {
  // Task 27 (rule 4, C54): until the session ends a topic's value is its machine's open spans as the engine holds them;
  // the session end (finish()) closes every span, so the last value has no open span and the closed spans are in the
  // projection
  it('on a race segment (a drive-through served): before the session end every topic carries its machine\'s open spans; after it none, and they are in the projection', async () => {
    const r = await segmentRun();
    const expected = r.seen.at(-1)!;
    expect(expected).toBeDefined();
    const withSpans = MACHINES.filter((machine) => expected[machine]!.open.length > 0);
    // the segment is a race: the shared and race sub-machines have open spans
    expect(withSpans).toEqual(expect.arrayContaining(['clock', 'car-location', 'car-status', 'car-flags', 'car-activity-race', 'penalties', 'session-phase-race']));
    const closed = await r.closed();
    for (const machine of MACHINES) {
      const topic = topicOf(machine);
      const values = r.values(topic);
      if (withSpans.includes(machine)) {
        // the value of the last frame, then the session end's
        expect(values.at(-2), topic).toEqual(expected[machine]);
        expect(values.at(-1), topic).toEqual({ open: [] });
        for (const span of expected[machine]!.open) expect(closed[machine], topic).toContainEqual(closedAs(span));
      } else {
        // a machine that does not run in this phase has no spans: its topic carries none, or nothing at all
        expect(values.at(-1) ?? { open: [] }, topic).toEqual({ open: [] });
      }
    }
  });

  it('every value is a MachineSpans of its own machine, never changes after it was sent, and has no signal field anywhere', async () => {
    const r = await segmentRun();
    let sent = 0;
    for (const machine of MACHINES) {
      for (const value of r.values(topicOf(machine))) {
        sent++;
        expect(Object.keys(value), topicOf(machine)).toEqual(['open']);
        for (const span of value.open) expect(span.machine, topicOf(machine)).toBe(machine);
        for (const span of value.open) expect(span, topicOf(machine)).not.toHaveProperty('endFrame');
        for (const span of value.open) expect(span, topicOf(machine)).not.toHaveProperty('end');
        expect([...keysOf(value)].filter((key) => SIGNAL_FIELDS.has(key)), topicOf(machine)).toEqual([]);
      }
    }
    expect(sent).toBeGreaterThan(0);
    for (const { message, asSent } of r.inbox) expect(message).toEqual(asSent);
  });
});

describe('bindSituation publishes (C55; the rows moved over from Task 18)', () => {
  it('publishes a machine\'s open spans: car 0\'s yellow opens a car-flags span and its end opens the next, and the topic follows them', async () => {
    const r = await run(new ArraySource(F, toPrepared(scenario(30, { from: 10, to: 20 }).packets())), { stored: true });
    const values = r.values(topicOf('car-flags'));
    expect(values.some((value) => value.open.some((span) => span.carId === 0 && span.kind === 'yellow'))).toBe(true);
    // the last frame's value is the engine's open spans; the session end then closes them all (Task 27, rule 4)
    const last = values.at(-2)!;
    expect(last).toEqual(r.seen.at(-1)!['car-flags']);
    expect(values.at(-1)).toEqual({ open: [] });
    const closed = await r.closed();
    for (const span of last.open) expect(closed['car-flags']).toContainEqual(closedAs(span));
    expect(closed['car-flags']).toContainEqual(expect.objectContaining({ carId: 0, kind: 'yellow' }));
    // car 0's yellow has ended by then, and every car slot has one open span (car-flags covers every slot)
    const openCars = last.open.map((span) => span.carId);
    expect(new Set(openCars).size).toBe(openCars.length);
    expect(openCars).toEqual(expect.arrayContaining([0, 1]));
    expect(last.open.find((span) => span.carId === 0)?.kind).not.toBe('yellow');
  });

  it('after a flashback every situation topic\'s open spans equal a run that never received the undone frames (C33): the undone yellow is gone', async () => {
    // Task 27 round 2b: the values compared are those the topics carried before the session end (which closes every
    // span, rule 4): read while the input lasts, before the source stops
    const rewound = await runBeforeEnd(withFlashback());
    const straight = await runBeforeEnd(toPrepared(scenario(80).packets()));
    // the engine agrees on both runs (C33), and the undone frames' yellow reached the topic before the flashback
    expect(rewound.seen.at(-1)).toEqual(straight.seen.at(-1));
    expect(rewound.values(topicOf('car-flags')).some(hasYellow)).toBe(true);
    // car-flags has open spans on both runs then: the comparison is of real values, not of the end's empty ones
    expect(straight.lastBeforeEnd[topicOf('car-flags')]?.open.length).toBeGreaterThan(0);
    for (const topic of SITUATION_TOPICS) expect(rewound.lastBeforeEnd[topic], topic).toEqual(straight.lastBeforeEnd[topic]);
    expect(hasYellow(rewound.lastBeforeEnd[topicOf('car-flags')])).toBe(false);
  });
});

describe('published only while subscribed (ruling 3, C49)', () => {
  it('a topic subscribed in the middle of a session gets its machine\'s current open spans at once', async () => {
    let now = 0;
    const box: { pipeline?: FeedPipeline } = {};
    const c = client(() => (now += 1000), () => box.pipeline?.demandChanged());
    const probe = spansProbe();
    const source = new ManualSource(F);
    box.pipeline = new FeedPipeline({ feedId: F, source, hub: c.hub, features: [situationsFeature(), probe.feature], log: silent });
    box.pipeline.start();
    const packets = toPrepared(scenario(30, { from: 10, to: 40 }).packets());
    for (const p of packets.slice(0, Math.floor(packets.length / 2))) source.push(p.bytes, p.receivedAtMs);
    const topic = topicOf('car-flags');
    c.subscribe(topic);
    expect(c.inbox.map(({ message }) => message).filter((m) => 'id' in m && m.id === topic)).toEqual([
      { type: 'snapshot', id: topic, value: probe.seen.at(-1)!['car-flags'] },
    ]);
    expect(hasYellow(c.values(topic)[0])).toBe(true);
    await box.pipeline.stop();
  });
});
