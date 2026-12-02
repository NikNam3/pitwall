// An AI car's fuel in a networked session, on a committed segment (contract C3, C8, C10, C84; MEASUREQ round 2, cause A;
// facts in fixtures/index.json): race-online-ai-fuel, cut from the 25 Nov online race (session 16090094037966881883) at
// 446.5-453.5 s, the lap 5 to 6 crossings of the session's seventh run (a later run's packets of the same window follow
// in the file; frame assembly drops them, their frame ids restart lower). In it some AI cars' Car Status fuel stays at
// one reading while their remaining laps change (not their tank), and a human car and several AI cars cross the line.
// In a networked session step 1 writes an AI-driven car's fuel as received while its readings behave and as
// unknown('notReceived') from its first bad reading on (AIFUEL, user decision 2026-12-02, option a); a human-driven car's
// fuel stays as received. Which cars the AI drives is read from the segment's own Participants
// packets, never a fact of the recording. One replay, from the first frame that carries a Session packet.
import { beforeAll, describe, expect, it } from 'vitest';
import { feedId, type LapRecord } from '@pitwall/domain';
import { SessionRunner, SessionTracker, type Frame } from '../../src/index.ts';
import type { DeepReadonly } from '../../src/util/deep-readonly.ts';
import { segmentPackets } from '../../../../test-support/segments.ts';

const FILE = 'race-online-ai-fuel.pwrec.gz';

type Replay = {
  frames: Frame[];
  /** Per applied frame, each car's fuel as step 1 left it: `known` and the reason when unknown. */
  fuel: Array<Array<{ known: boolean; reason?: string }>>;
  laps: ReadonlyArray<DeepReadonly<LapRecord>>;
  ai: Set<number>;
  humans: Set<number>;
};

async function replay(): Promise<Replay> {
  const tracker = new SessionTracker({ feedId: feedId(FILE) });
  const events = (await segmentPackets(FILE)).flatMap(({ packet, receivedAtMs }) => tracker.push(packet, receivedAtMs));
  const all = [...events, ...tracker.end()].flatMap((e) => (e.type === 'frame' ? [e.frame] : []));
  const frames = all.slice(all.findIndex((f) => f.session !== undefined));
  const first = frames[0]!;
  const runner = new SessionRunner({ feedId: feedId(FILE), sessionUid: first.sessionUid, session: first.session! });
  const fuel: Replay['fuel'] = [];
  for (const f of frames) {
    runner.apply(f, (r) => {
      fuel.push(r.state.cars.map((c) => (c.energy.fuel.known ? { known: true } : { known: false, reason: c.energy.fuel.reason })));
    });
  }
  runner.finish();
  const participants = frames.flatMap((f) => (f.participants ? [f.participants] : []));
  const p = participants[0]!;
  const slots = [...Array(p.numActiveCars).keys()];
  return {
    frames,
    fuel,
    laps: runner.state.history.laps,
    ai: new Set(slots.filter((i) => p.participants[i]!.aiControlled === 1)),
    humans: new Set(slots.filter((i) => p.participants[i]!.aiControlled === 0)),
  };
}

describe('race-online-ai-fuel: an AI car\'s fuel in a networked race', () => {
  let run: Replay;
  beforeAll(async () => {
    run = await replay();
  });

  describe('the scenario', () => {
    it('is one run: the session time never falls', () => {
      const falls = run.frames.filter((f, i) => i > 0 && f.sessionTime < run.frames[i - 1]!.sessionTime);
      expect(falls).toEqual([]);
    });

    it('is networked (every Session packet of the run says networkGame 1) with AI and human cars, the same in every Participants packet', () => {
      const sessions = run.frames.flatMap((f) => (f.session ? [f.session.networkGame] : []));
      expect(sessions.length).toBeGreaterThan(0);
      expect(new Set(sessions)).toEqual(new Set([1]));
      expect(run.ai.size).toBeGreaterThan(0);
      expect(run.humans.size).toBeGreaterThan(0);
      for (const f of run.frames) {
        if (!f.participants) continue;
        for (const car of run.ai) expect([car, f.participants.participants[car]!.aiControlled]).toEqual([car, 1]);
        for (const car of run.humans) expect([car, f.participants.participants[car]!.aiControlled]).toEqual([car, 0]);
      }
    });

    it('some AI car\'s Car Status fuel rises between two Car Status packets on track: not its tank (a tank refills only in the box)', () => {
      const frames = run.frames.filter((f) => f.status !== undefined && f.lapData !== undefined);
      const rising = [...run.ai].filter((car) => frames.some((f, i) => {
        if (i === 0) return false;
        const onTrack = f.lapData!.lapData[car]!.pitStatus === 0 && frames[i - 1]!.lapData!.lapData[car]!.pitStatus === 0;
        return onTrack && f.status!.carStatusData[car]!.fuelInTank > frames[i - 1]!.status!.carStatusData[car]!.fuelInTank + 0.005;
      }));
      expect(rising.length).toBeGreaterThan(0);
    });

    it('AI cars and a human car cross the line in the run: each has a lap record', () => {
      const cars = new Set(run.laps.map((l) => l.carId as number));
      expect([...run.ai].some((car) => cars.has(car))).toBe(true);
      expect([...run.humans].some((car) => cars.has(car))).toBe(true);
    });
  });

  // AIFUEL: an AI car's fuel is known while its readings behave and unknown(notReceived) from its first bad one on. Cars
  // 9-17 fall steadily (at most 0.016 kg per packet, no rise): known on every frame, so are their lap records' fuel.
  // Which of cars 0-8 turn unknown in this window waits on the supervisor's answer to the thresholds question (AIFUEL
  // test report: car 1 holds 110.00, car 4's rises lie inside a clean feed's noise).
  const STEADY_AI = [9, 10, 11, 12, 13, 14, 15, 16, 17] as const;

  it('cars 9-17 are AI cars of the run', () => {
    for (const car of STEADY_AI) expect([car, run.ai.has(car)]).toEqual([car, true]);
  });

  it('on every frame the fuel of every AI car whose readings fall steadily (cars 9-17) is known', () => {
    for (const [k, cars] of run.fuel.entries()) {
      for (const car of STEADY_AI) expect([k, car, cars[car]]).toEqual([k, car, { known: true }]);
    }
  });

  it('every lap record of cars 9-17 the run records has its fuel at end known', () => {
    for (const l of run.laps.filter((x) => (STEADY_AI as readonly number[]).includes(x.carId))) {
      expect([l.carId, l.lapNumber, l.status, l.fuelAtEndKg.known]).toEqual([l.carId, l.lapNumber, l.status, true]);
    }
  });

  it.todo('cars 0-8 (readings not their tank): unknown(notReceived) from their first bad reading in the window (waits on the thresholds question)');

  it('on every frame every human car\'s fuel is known (the player\'s and the other human\'s)', () => {
    for (const [k, cars] of run.fuel.entries()) {
      for (const car of run.humans) expect([k, car, cars[car]]).toEqual([k, car, { known: true }]);
    }
  });

  it('every lap record of a human car has its fuel at end known', () => {
    const laps = run.laps.filter((l) => run.humans.has(l.carId));
    expect(laps.length).toBeGreaterThan(0);
    for (const l of laps) expect([l.carId, l.lapNumber, l.status, l.fuelAtEndKg.known]).toEqual([l.carId, l.lapNumber, l.status, true]);
  });
});
