// SESSIONSPLIT (C5, C21, C60; glossary "session": session uid + weekend id). The 25 Nov online race was stored with
// one of its runs under weekend 0 and track 0: the run ends with a zeroed frame just before its SEND (a Session packet
// with the session's uid but weekend id 0, track 0, session type 0, networkGame 0, header player index 0, session
// time 0, and the zeroed rest of that frame), and the stored row followed it. A session is its uid and its weekend
// id: the run is stored once, under the weekend id and track its Session packets gave, and nothing under weekend 0.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { carId, sessionUidString, type FeedId } from '@pitwall/domain';
import type { Packet, PacketName, PacketOf } from '@pitwall/protocol';
import { ScenarioBuilder, buildPacket, packetBytes, type DeepPartial } from '../../../../packages/engine/test/builders/index.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { createLogger } from '../../src/log.ts';
import { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { openDatabase } from '../../src/storage/db.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { ArraySource } from '../helpers/array-source.ts';

const F = 'test' as FeedId;
const UID = 16_090_094_037_966_881_883n;
const WEEKEND = 4_292_635_894;
const TRACK = 11;
const PLAYER = 3;
const FRAMES = 40;
const STEP_MS = 16;

/** A packet of the zeroed frame: the session's uid, frame `FRAMES`, session time 0, player index 0, the body zeroed. */
const zeroedPacket = <N extends PacketName>(name: N): Packet =>
  buildPacket(name, {
    header: { sessionUid: UID, frameIdentifier: FRAMES, overallFrameIdentifier: FRAMES, sessionTime: 0, playerCarIndex: 0 },
  } as DeepPartial<PacketOf<N>>);

/** The run's packets: the race of weekend `WEEKEND` on track `TRACK`, then the zeroed frame, then the game's SEND. */
function runPackets(): Array<{ bytes: Uint8Array; receivedAtMs: number }> {
  const run = new ScenarioBuilder({ sessionUid: UID, cars: 20, player: PLAYER, stepMs: STEP_MS })
    .session({ weekendLinkIdentifier: WEEKEND, seasonLinkIdentifier: WEEKEND, sessionLinkIdentifier: WEEKEND, trackId: TRACK, networkGame: 1, gameMode: 7 })
    .frames(FRAMES, () => {})
    .packets();
  const at = FRAMES * STEP_MS;
  const zeroed: Packet[] = [
    zeroedPacket('session'),
    zeroedPacket('participants'),
    zeroedPacket('carSetups'),
    zeroedPacket('carDamage'),
    zeroedPacket('tyreSets'),
    zeroedPacket('lapPositions'),
    zeroedPacket('lapData'),
    zeroedPacket('motion'),
    zeroedPacket('motionEx'),
    zeroedPacket('carTelemetry'),
    zeroedPacket('carStatus'),
  ];
  const send = buildPacket('event', { header: { sessionUid: UID, frameIdentifier: 0, overallFrameIdentifier: 0, sessionTime: 0, playerCarIndex: 0 }, details: { code: 'SEND' } });
  return [
    ...run.map(({ packet, receivedAtMs }) => ({ bytes: packetBytes(packet), receivedAtMs })),
    ...[...zeroed, send].map((packet) => ({ bytes: packetBytes(packet), receivedAtMs: at })),
  ];
}

/** Runs the packets through a live pipeline with storage and returns every stored row of every weekend. */
async function storedRows() {
  const db = openDatabase(join(mkdtempSync(join(tmpdir(), 'session-split-')), 'live.db'));
  const pipeline = new FeedPipeline({
    feedId: F,
    source: new ArraySource(F, runPackets()),
    hub: new TopicHub({ now: () => 0 }),
    features: [],
    log: createLogger({ level: 'silent' }),
    storage: { db, rulesVersion: 'unversioned' },
  });
  pipeline.start();
  await pipeline.done;
  const repo = new WeekendRepository(db);
  return { repo, rows: repo.weekendIds().flatMap((weekend) => repo.sessionsOf(weekend)) };
}

describe('FeedPipeline: a run ending with a zeroed frame is stored once, under its own weekend id (SESSIONSPLIT)', () => {
  it('one stored session: the uid, the weekend id and track of its Session packets, the player car, complete', async () => {
    const { rows } = await storedRows();
    expect(rows).toEqual([
      expect.objectContaining({ sessionUid: String(UID), weekendId: String(WEEKEND), playerCar: PLAYER, trackId: TRACK, complete: true }),
    ]);
  });

  it('nothing is stored under weekend 0; the log is stored under the session key', async () => {
    const { repo } = await storedRows();
    const uid = sessionUidString(UID);
    expect(repo.sessionOf({ sessionUid: uid, weekendId: '0', playerCar: carId(PLAYER) })).toBeUndefined();
    expect(repo.sessionOf({ sessionUid: uid, weekendId: '0', playerCar: carId(0) })).toBeUndefined();
    const projection = await repo.projectionOf({ sessionUid: uid, weekendId: String(WEEKEND), playerCar: carId(PLAYER) });
    expect(projection).toBeDefined();
  });
});
