// SessionRunner beyond the brief's cases: bounded snapshots and frames, the weekend context, and one flashback that
// the game reports twice or in a frame with an unexpected id.
import { carId, toSessionTime, type SessionUid } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { SessionRunner, type Frame, type BasisContext } from '../../src/index.ts';
import { ScenarioBuilder } from '../builders/index.ts';
import { initFor } from '../support/run.ts';
import { after, applyOne, flashbacks, runAll, shown, STEP, timeline } from '../support/runner.ts';
import { storedBasisFields } from '../../../../test-support/builders/index.ts';

// an FLBK event packet with target frame 200 (t = 3200 ms), as the decoder yields it
const flbk200 = (() => {
  const b = new ScenarioBuilder({ cars: 2, stepMs: STEP }).session({ trackLength: 4000 }).frames(201, () => {});
  return b.event({ code: 'FLBK', flashbackFrameIdentifier: 200, flashbackSessionTime: 3.2 }).frames(1, () => {}).build()[201]!.events;
})();

describe('SessionRunner retention', () => {
  // A long session from frames that differ only in id and time: frame 0 opens it, then one frame per `stepMs`.
  const session = (n: number, stepMs: number) => {
    const [first, next] = timeline(2, []);
    return [first!, ...Array.from({ length: n }, (_, k) => ({ ...next!, frameId: k + 1, overallFrameId: k + 1, sessionTime: (k + 1) * stepMs }))];
  };

  it('keeps every snapshot inside the window and one per 30 s slot before it', () => {
    const frames = session(900, 1000);                                                 // 15 minutes, a snapshot every second
    const r = new SessionRunner(initFor(frames));
    runAll(r, frames);
    // the first, the window (30 s → 31 snapshots) and 29 slots before it
    expect(r.retained.snapshots).toBeGreaterThanOrEqual(1 + 31 + 28);
    expect(r.retained.snapshots).toBeLessThanOrEqual(1 + 31 + 30);
  });

  it('a target older than the window restores the nearest retained snapshot; one inside it, the exact frame', () => {
    const frames = session(900, 1000);
    const back = (target: number) => {
      const r = new SessionRunner(initFor(frames));
      runAll(r, frames);
      return applyOne(r, { ...frames[target + 1]!, overallFrameId: 901 }).flashback?.targetSessionTime;   // frameId drop, no FLBK
    };
    expect(back(605)).toBe(600_000);                                                   // the first snapshot of the 600–630 s slot
    expect(back(895)).toBe(895_000);
    expect(back(875)).toBe(875_000);                                                   // 25 s back: inside the 30 s window
  });

  it('bounds the kept frames and snapshots while session time stands still', () => {
    const frames = session(5000, 0);
    const r = new SessionRunner(initFor(frames));
    runAll(r, frames);
    expect(r.retained.frames).toBeLessThanOrEqual(3600 + 2 * 120);
    expect(r.retained.snapshots).toBeLessThanOrEqual(35);
  });

  it('carries the read-only session-start basis over a rewind by reference', () => {
    const original = timeline(300, [100, 250]);
    const player = { teamId: 0, raceNumber: 1 };
    const projection = { laps: [], stints: [], pitStops: [], crossings: [], events: [], penalties: [], decisions: [], clock: [], weather: [], grid: [], spans: {}, appendedAt: {} };
    const weekend: BasisContext = { basis: { practice: [], qualifying: null }, player, sessions: [{ sessionUid: '1' as SessionUid, weekendId: 'w', playerCar: carId(0), cars: [{ carId: carId(0), carKey: player }], projection, ...storedBasisFields() }] };
    const r = new SessionRunner(initFor(original), { basis: { start: () => weekend, registered: () => undefined } });
    runAll(r, original);
    expect(applyOne(r, { ...original[201]!, overallFrameId: 300 }).delta.rewound).toBeDefined();
    expect(r.state.basis).toBe(weekend);
  });
});

describe('SessionRunner: one flashback, reported in more than one way', () => {
  // original: frames 0..299, laps begin at 100 and 250; the game goes back to frame 200
  const original = timeline(300, [100, 250]);
  const fork = timeline(400, [100, 330]);                                             // equals the original up to frame 249
  const reference = () => {
    const b = new SessionRunner(initFor(original));
    runAll(b, fork);
    return shown(b.state);
  };

  it('FLBK in a frame that still carries the old high frameId: one rewind', () => {
    const { feedId, sessionUid, playerCarIndex } = fork[201]!;
    const stale: Frame = { feedId, sessionUid, playerCarIndex, frameId: 300, overallFrameId: 300, sessionTime: 3_200, receivedAtMs: 3_200, sessionHistory: [], tyreSets: [], events: flbk200, flashback: { targetFrameId: 200, targetSessionTime: toSessionTime(3.2) } };
    const a = new SessionRunner(initFor(original));
    runAll(a, original);
    const results = runAll(a, [stale, ...after(fork, 201, 301)]);
    expect(flashbacks(results)).toBe(1);
    expect(shown(a.state)).toEqual(reference());
  });

  it('frameId drop at T+1, then FLBK at T+2: one rewind, frame T+1 kept', () => {
    const continuation = after(fork, 201, 300);
    continuation[1] = { ...continuation[1]!, events: [...continuation[1]!.events, ...flbk200] };
    const a = new SessionRunner(initFor(original));
    runAll(a, original);
    const results = runAll(a, continuation);
    expect([flashbacks(results), results[0]!.flashback?.targetFrameId]).toEqual([1, 200]);
    expect(shown(a.state)).toEqual(reference());
  });

  it('FLBK in a frame whose own id is at or below the target: one rewind, replayed only up to that frame', () => {
    const early = timeline(400, [100, 185]);                                           // equals the original up to frame 184
    const continuation = after(early, 185, 300);
    continuation[0] = { ...continuation[0]!, events: [...continuation[0]!.events, ...flbk200] };
    const a = new SessionRunner(initFor(original));
    runAll(a, original);
    const results = runAll(a, continuation);
    expect(flashbacks(results)).toBe(1);
    const b = new SessionRunner(initFor(original));
    runAll(b, early);
    expect(shown(a.state)).toEqual(shown(b.state));
  });
});
