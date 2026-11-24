// Race model Plan 2 Task M6FIX, finding 1 (C62c, C59, C38): the start association takes only the namings made before
// the session started. A naming committed after the session's start time (a correction made while the session ran, a
// decision of the session itself in its own decisions sidecar) never enters its start association; a continued
// recording's replay after a bridge restart starts on the first run's start time, so it publishes the same start
// association as the original run, whatever was named since. Namings are read as `serve` reads them (`seatNamings` over
// the data dir and the recordings dir the feeds write their sidecars to). Builder sessions on manual sources; temp dirs
// only (C84).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TopicValue } from '@pitwall/contracts';
import { carId, feedId, type CarKey, type ProfileRole } from '@pitwall/domain';
import { PacketId } from '@pitwall/protocol';
import { ScenarioBuilder, packetBytes } from '../../../../../packages/engine/test/builders/index.ts';
import { TopicHub } from '../../../src/hub/topic-hub.ts';
import { createLogger } from '../../../src/log.ts';
import { FeedPipeline } from '../../../src/pipeline/feed-pipeline.ts';
import { TeamFeeds } from '../../../src/pipeline/team-feeds.ts';
import { writeCorrection } from '../../../src/profiles/association/corrections.ts';
import { seatNamings } from '../../../src/profiles/association/namings.ts';
import { AssociationRouting } from '../../../src/profiles/association/routing.ts';
import { SessionFeeds } from '../../../src/profiles/association/session-feeds.ts';
import { openDatabase, type Db } from '../../../src/storage/db.ts';
import { ManualSource } from '../../helpers/manual-source.ts';

type Timed = ReturnType<ScenarioBuilder['packets']>;
type Published = TopicValue<'profiles.association'>;

const A = feedId('udp-20777');
/** Slots 0 and 1 drive for team 3 (race numbers 1, 2), slots 2 and 3 for team 4 (3, 4). The player (slot 0) is human. */
const TEAMS = [3, 3, 4, 4] as const;
/** The player's seat. */
const SEAT: CarKey = { teamId: 3, raceNumber: 1 };
/** The wall clock at the session's start. */
const W0 = Date.parse('2026-11-23T19:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const MINUTE = 60_000;
const log = createLogger({ level: 'silent' });
const tmp = (): string => mkdtempSync(join(tmpdir(), 'm6fix-cutoff-'));
const human = (car: number): ProfileRole => ({ kind: 'humanDriver', car: carId(car) });

/** A correction of another stored session (uid `uid`) naming `profile` for SEAT at `at`: a naming by seat (C62c). */
const correctSeat = (dataDir: string, uid: string, profile: string, at: number): void =>
  writeCorrection(dataDir, { session: { sessionUid: uid, weekendId: '1' }, roles: [{ role: human(0), profile, seat: SEAT, committedAt: iso(at) }] });

/** The packets of `packets` from frame `from` (by the header's frame id) to before `to`. */
const slice = (packets: Timed, from: number, to: number): Timed =>
  packets.filter(({ packet }) => packet.header.frameIdentifier >= from && packet.header.frameIdentifier < to);

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/**
 * One bridge process as `serve` holds it: a hub, `SessionFeeds`, `AssociationRouting` and the namings by seat over
 * `dataDir` and `recordingsDir`; its wall clock `wall.ms` (settable). `db` and `recordingsDir` outlive a restart.
 */
function bridge(place: { dataDir: string; recordingsDir: string; db: Db }, wall: { ms: number }) {
  const hub = new TopicHub({ now: () => 0 });
  const published = vi.spyOn(hub, 'publishState');
  const sessionFeeds = new SessionFeeds();
  const source = new ManualSource(A);
  const pipeline = new FeedPipeline({
    feedId: A,
    source,
    hub,
    features: [],
    log,
    teams: new TeamFeeds(),
    wallClock: () => wall.ms,
    storage: { rulesVersion: 'unversioned', db: place.db, recordingsDir: place.recordingsDir },
    association: { feeds: sessionFeeds, namings: () => seatNamings(place.dataDir, place.recordingsDir) },
  });
  const routing = new AssociationRouting({
    feeds: sessionFeeds,
    sessionOf: (feed) => (feed === A ? pipeline.runningSession()?.sessionUid : undefined),
    dataDir: place.dataDir,
    seatOf: () => null,
    now: () => iso(wall.ms),
    markStale: () => 0,
    stored: () => false,
    running: () => false,
  });
  pipeline.start();
  const stop = async (): Promise<void> => {
    await source.stop();
    await pipeline.done;
  };
  stops.push(stop);
  /** Every `profiles.association` value the pipeline published with an association, in order, repeats dropped. */
  const associations = (): Published[] => {
    const values = published.mock.calls
      .filter(([f, topic]) => f === A && topic === 'profiles.association')
      .map(([, , value]) => value({}) as Published)
      .filter((v) => v.association !== null);
    return values.filter((v, i) => i === 0 || JSON.stringify(v) !== JSON.stringify(values[i - 1]));
  };
  return {
    push: (packets: Timed) => {
      for (const { packet, receivedAtMs } of packets) source.push(packetBytes(packet), receivedAtMs);
    },
    routing,
    associations,
    /** The bridge stops, not the session (C59): its row stays incomplete, for a restart to continue. */
    halt: () => pipeline.stop(),
    end: stop,
  };
}

const newPlace = () => ({ dataDir: tmp(), recordingsDir: tmp(), db: openDatabase(join(tmp(), 'live.db')) });

describe('the start association takes only namings made before the session started (C62c)', () => {
  it('a naming committed after the session started does not enter its start association', async () => {
    const place = newPlace();
    // named before the session: it starts the seat
    correctSeat(place.dataDir, '89', 'driver:person:early', W0 - 24 * 60 * MINUTE);
    const wall = { ms: W0 };
    const b = bridge(place, wall);
    // the session starts at W0 without Participants (the builder's leading one dropped); they arrive with its frame 5
    const packets = new ScenarioBuilder({ sessionUid: 7n, cars: TEAMS.length, player: 0 })
      .participants({ participants: TEAMS.map((teamId) => ({ teamId })) })
      .frames(5, () => {})
      .participants({ participants: TEAMS.map((teamId) => ({ teamId })) })
      .frames(10, () => {})
      .packets();
    const firstParticipants = packets.findIndex(({ packet }) => packet.packetId === PacketId.participants);
    const secondParticipants = packets.findIndex(({ packet }, i) => i > firstParticipants && packet.packetId === PacketId.participants);
    b.push(packets.slice(0, secondParticipants).filter((_, i) => i !== firstParticipants));
    expect(b.associations()).toEqual([]);
    // while the session runs, another session's correction names the seat; the slots become known after it
    wall.ms = W0 + 2 * MINUTE;
    correctSeat(place.dataDir, '90', 'driver:person:after', W0 + MINUTE);
    b.push(packets.slice(secondParticipants));
    const [first] = b.associations();
    expect(first?.association?.humanDriver[0]).toBe('driver:person:early');
    await b.end();
  });

  it("a continued recording's replay after a restart publishes the same start association as the original run, its own sidecar's naming included", async () => {
    const place = newPlace();
    correctSeat(place.dataDir, '89', 'driver:person:early', W0 - 24 * 60 * MINUTE);
    // the game repeats its Session and Participants at frame 15, where the restarted bridge picks the session up
    const builder = new ScenarioBuilder({ sessionUid: 7n, cars: TEAMS.length, player: 0 }).participants({ participants: TEAMS.map((teamId) => ({ teamId })) });
    const packets = builder
      .frames(15, () => {})
      .session({})
      .participants({ participants: TEAMS.map((teamId) => ({ teamId })) })
      .frames(10, () => {})
      .packets();

    // the original run: started at W0 on `early`; half a minute in another session's correction names the seat `late`; a
    // minute in, the player's human role is set to `dr`, the newest naming of the seat, in this session's own sidecar
    const wall = { ms: W0 };
    const original = bridge(place, wall);
    original.push(slice(packets, 0, 6));
    wall.ms = W0 + MINUTE / 2;
    correctSeat(place.dataDir, '90', 'driver:person:late', wall.ms);
    wall.ms = W0 + MINUTE;
    expect(original.routing.apply({ kind: 'profiles.association.set', feedId: A, role: human(0), profile: 'driver:person:dr' })).toEqual({ ok: true });
    original.push(slice(packets, 6, 15));
    const before = original.associations();
    expect(before.map((v) => v.association?.humanDriver[0])).toEqual(['driver:person:early', 'driver:person:dr']);
    await original.halt();

    // the bridge restarts ten minutes in: every naming since W0 (`late`, and `dr` in the session's own sidecar) is older
    const restarted = bridge(place, { ms: W0 + 10 * MINUTE });
    restarted.push(slice(packets, 15, 25));
    await restarted.end();
    // the continued recording replays to the same start (`early`), then the replayed decision (`dr`)
    expect(restarted.associations().slice(0, before.length)).toEqual(before);
  });
});
