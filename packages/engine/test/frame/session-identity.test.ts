// SESSIONSPLIT (C5, glossary "session": session uid + weekend id). Frame assembly's session tracker splits sessions by
// both: a Session packet of the open session's uid that names another weekend id is no packet of that session.
//
// The data (the 25 Nov online race, session 16090094037966881883): the lobby restarts the race nine times; the game
// keeps the session uid and sends a new weekend id after each SEND, so each run is a session of its own. One run ends
// with a zeroed frame just before its SEND: a Session packet with the session's uid but weekend id 0 (track 0, session
// type 0, networkGame 0, gameMode 0, header player index 0, session time 0) and, with the same overall frame
// identifier, zeroed Participants, Car Setups, Car Damage, Tyre Sets, Lap Positions, Lap Data, Motion, Motion Ex, Car
// Telemetry and Car Status. While the session is open, that frame belongs to no session: it is dropped, starts nothing
// and ends nothing; the session goes on to its SEND.
import { describe, expect, it } from 'vitest';
import type { FeedId } from '@pitwall/domain';
import type { Packet } from '@pitwall/protocol';
import { SessionTracker, type TrackerEvent } from '../../src/index.ts';
import { menuGroup, stub } from './stub-packet.ts';

type FrameEvent = Extract<TrackerEvent, { type: 'frame' }>;
type Started = Extract<TrackerEvent, { type: 'sessionStarted' }>;
const feedId = 'test' as FeedId;
const A = 0xaaaan;
const WEEKEND = 4_292_635_894;
const NEXT_WEEKEND = 1_429_427_267;
const PLAYER = 19;

const feed = (t: SessionTracker, ps: Packet[], at: number) => ps.flatMap((p) => t.push(p, at));
const framesOf = (es: TrackerEvent[]) => es.filter((e): e is FrameEvent => e.type === 'frame').map((e) => e.frame);
const startsOf = (es: TrackerEvent[]) => es.filter((e): e is Started => e.type === 'sessionStarted');
const kinds = (es: TrackerEvent[]) => es.map((e) => (e.type === 'sessionEnded' ? `ended:${e.reason}` : e.type));

/** Session A of weekend `WEEKEND`, the player 19, frames 1 to 3 (session times 1.0 to 3.0 s), received at 100 ms steps. */
const running = (t: SessionTracker): TrackerEvent[] => [
  ...feed(t, [stub('session', 1, 1, { uid: A, weekend: WEEKEND, player: PLAYER }), ...menuGroup(1, 1, { uid: A, player: PLAYER })], 100),
  ...feed(t, menuGroup(2, 2, { uid: A, player: PLAYER }), 200),
  ...feed(t, menuGroup(3, 3, { uid: A, player: PLAYER }), 300),
];

/** The zeroed frame: weekend 0, session time 0, player index 0, frame (and overall frame) 4, every packet of it. */
const zeroed = (frameId: number): Packet[] => [
  stub('session', frameId, 0, { uid: A, weekend: 0, player: 0 }),
  stub('participants', frameId, 0, { uid: A, player: 0 }),
  stub('carSetups', frameId, 0, { uid: A, player: 0 }),
  stub('carDamage', frameId, 0, { uid: A, player: 0 }),
  stub('tyreSets', frameId, 0, { uid: A, player: 0 }),
  stub('lapPositions', frameId, 0, { uid: A, player: 0 }),
  ...menuGroup(frameId, 0, { uid: A, player: 0 }),
];

describe('SessionTracker: a session is its uid and its weekend id (SESSIONSPLIT)', () => {
  it("a Session packet of the open session's uid naming another weekend id, and the rest of its frame, belong to no session", () => {
    const t = new SessionTracker({ feedId });
    const es = [
      ...running(t),
      ...feed(t, zeroed(4), 400),
      // the game's SEND of the run (frame 0), right after the zeroed frame
      ...feed(t, [stub('event', 0, 0, { uid: A, code: 'SEND' })], 400),
      ...t.end(),
    ];
    // one session, started once, ended by its SEND, not replaced
    expect(kinds(es).filter((k) => k !== 'frame')).toEqual(['sessionStarted', 'ended:SEND']);
    expect(startsOf(es).map((e) => e.session.weekendLinkIdentifier)).toEqual([WEEKEND]);
    // the zeroed frame reaches no reader: the session's frames are 1 to 3, every one of the player 19
    const frames = framesOf(es);
    expect(frames.map((f) => f.frameId)).toEqual([1, 2, 3]);
    expect(frames.map((f) => f.playerCarIndex)).toEqual([PLAYER, PLAYER, PLAYER]);
    // no frame carries the zeroed packets: the only Session packet is the session's own, no Participants arrived
    expect(frames.flatMap((f) => (f.session ? [f.session.weekendLinkIdentifier] : []))).toEqual([WEEKEND]);
    expect(frames.some((f) => f.participants !== undefined || f.setups !== undefined || f.damage !== undefined)).toBe(false);
    expect(frames.some((f) => f.lapPositions !== undefined || f.tyreSets.length > 0)).toBe(false);
    // SEND joins the newest frame of the session, as at any session end
    expect(frames.at(-1)?.events.map((e) => e.details.code)).toEqual(['SEND']);
  });

  it("a late packet of the session's previous frame inside the dropped frame does not end the drop (the 25 Nov order)", () => {
    // the recording's order: the zeroed Session packet leads frame 4; a late Lap Positions packet of frame 3 arrives
    // among the zeroed packets; then the rest of the zeroed frame (Lap Data, Motion, Telemetry, Car Status)
    const t = new SessionTracker({ feedId });
    const [session, participants, setups, damage, tyreSets, lapPositions, ...rest] = zeroed(4);
    const es = [
      ...running(t),
      ...feed(t, [session!, participants!, setups!, damage!, tyreSets!, lapPositions!], 400),
      ...feed(t, [stub('lapPositions', 3, 3, { uid: A, player: PLAYER })], 400),
      ...feed(t, rest, 400),
      ...feed(t, [stub('event', 0, 0, { uid: A, code: 'SEND' })], 400),
      ...t.end(),
    ];
    expect(kinds(es).filter((k) => k !== 'frame')).toEqual(['sessionStarted', 'ended:SEND']);
    const frames = framesOf(es);
    expect(frames.map((f) => f.frameId)).toEqual([1, 2, 3]);
    expect(frames.every((f) => f.playerCarIndex === PLAYER)).toBe(true);
  });

  it('the dropped frame neither ends nor replaces the session: its later frames go on, then SEND ends it', () => {
    const t = new SessionTracker({ feedId });
    const es = [
      ...running(t),
      ...feed(t, zeroed(4), 400),
      ...feed(t, menuGroup(5, 4, { uid: A, player: PLAYER }), 500),
      ...feed(t, menuGroup(6, 5, { uid: A, player: PLAYER }), 600),
      ...feed(t, [stub('event', 0, 5, { uid: A, code: 'SEND' })], 600),
      ...t.end(),
    ];
    expect(kinds(es).filter((k) => k !== 'frame')).toEqual(['sessionStarted', 'ended:SEND']);
    const frames = framesOf(es);
    expect(frames.map((f) => f.frameId)).toEqual([1, 2, 3, 5, 6]);
    expect(frames.every((f) => f.sessionUid === A && f.playerCarIndex === PLAYER)).toBe(true);
  });

  it("a Session packet of the session's own weekend id stays the session's (the game sends one about twice a second)", () => {
    const t = new SessionTracker({ feedId });
    const es = [
      ...running(t),
      ...feed(t, [stub('session', 4, 4, { uid: A, weekend: WEEKEND, player: PLAYER }), ...menuGroup(4, 4, { uid: A, player: PLAYER })], 400),
      ...t.end(),
    ];
    expect(kinds(es).filter((k) => k !== 'frame')).toEqual(['sessionStarted', 'ended:streamEnd']);
    expect(framesOf(es).map((f) => f.frameId)).toEqual([1, 2, 3, 4]);
    expect(framesOf(es).at(-1)?.session?.weekendLinkIdentifier).toBe(WEEKEND);
  });

  it('a restart: after the SEND grace window, the same uid with a new weekend id starts a new session', () => {
    const t = new SessionTracker({ feedId });
    const es = [
      ...running(t),
      ...feed(t, [stub('event', 0, 3, { uid: A, code: 'SEND' })], 300),
      // the lobby's restart, a minute later: session time and frame ids from 0 again
      ...feed(t, [stub('session', 0, 0, { uid: A, weekend: NEXT_WEEKEND, player: PLAYER }), ...menuGroup(0, 0, { uid: A, player: PLAYER })], 60_300),
      ...t.end(),
    ];
    expect(kinds(es).filter((k) => k !== 'frame')).toEqual(['sessionStarted', 'ended:SEND', 'sessionStarted', 'ended:streamEnd']);
    expect(startsOf(es).map((e) => [e.sessionUid, e.session.weekendLinkIdentifier])).toEqual([
      [A, WEEKEND],
      [A, NEXT_WEEKEND],
    ]);
  });

  it('a restart inside the SEND grace window: the same uid with a new weekend id ends the old session with SEND and starts the new one', () => {
    const t = new SessionTracker({ feedId });
    const es = [
      ...running(t),
      ...feed(t, [stub('event', 0, 3, { uid: A, code: 'SEND' })], 300),
      ...feed(t, [stub('session', 0, 0, { uid: A, weekend: NEXT_WEEKEND, player: PLAYER }), ...menuGroup(0, 0, { uid: A, player: PLAYER })], 2_300),
      ...t.end(),
    ];
    expect(kinds(es).filter((k) => k !== 'frame')).toEqual(['sessionStarted', 'ended:SEND', 'sessionStarted', 'ended:streamEnd']);
    expect(startsOf(es).map((e) => e.session.weekendLinkIdentifier)).toEqual([WEEKEND, NEXT_WEEKEND]);
    // the old session's frames are its own; the new session's frame 0 holds the new Session packet
    const second = es.findIndex((e, i) => e.type === 'sessionStarted' && i > 0);
    expect(framesOf(es.slice(0, second)).map((f) => f.frameId)).toEqual([1, 2, 3]);
    expect(framesOf(es.slice(second)).map((f) => f.session?.weekendLinkIdentifier)).toEqual([NEXT_WEEKEND]);
  });
});
