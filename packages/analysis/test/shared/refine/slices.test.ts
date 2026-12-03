// The sessions refinement reads (race model Plan 2 M8; R47, R72; contract change 8; C2, C39, C62, C62c; review H8, I14,
// L1, M5): `basisRoleFrames` (a basis session's frames for a driver role: by seat and by the profile that session's own
// final association names), `liveSlice` (this session) and `basisSlices` (the basis's sessions, with this run's
// race-length setting).
import { describe, expect, it } from 'vitest';
import { carId } from '@pitwall/domain';
import { basisRoleFrames, basisSlices, liveSlice } from '../../../src/shared/refine/index.ts';
import { association, driverSpan, fieldValues, laps, openDriverSpan, refineView, seatOf, stored } from './support.ts';

/**
 * A practice of seat {1, 11} (slot 1): its AI (`driver:ai:9`, another driver than this session's) drove frames
 * [0, 100), a person (`sam`) [100, 300); seat {0, 10} (slot 0) was AI 5's all day.
 */
const PRACTICE_SPEC = {
  uid: 'fp1',
  laps: [...laps(0, 4, 1, 10), ...laps(1, 3, 2, 20), ...laps(1, 3, 3, 150)],
  spans: [driverSpan(0, 'ai', 0, 300), driverSpan(1, 'ai', 0, 100, 1), driverSpan(1, 'human', 100, 300, 2)],
  association: association({ aiDriver: ['driver:ai:5', 'driver:ai:9'], humanDriver: [null, 'driver:person:sam'] }),
};
const PRACTICE = stored(PRACTICE_SPEC);

describe('basisRoleFrames (R47)', () => {
  it("another driver's practice day on this seat never enters this role's frames", () => {
    expect(basisRoleFrames(PRACTICE, seatOf(1), 'ai', 'driver:ai:6')).toEqual([]);
    expect(basisRoleFrames(PRACTICE, seatOf(1), 'ai', 'driver:ai:9')).toEqual([{ from: 0, to: 100 }]);
  });

  it('an AI-then-human seat splits: each role keeps its own frames', () => {
    expect(basisRoleFrames(PRACTICE, seatOf(1), 'human', 'driver:person:sam')).toEqual([{ from: 100, to: 300 }]);
    expect(basisRoleFrames(PRACTICE, seatOf(1), 'human', 'driver:person:alex')).toEqual([]);
  });

  it("a driver's frames on another seat are not this seat's; a seat the session lacks has none", () => {
    expect(basisRoleFrames(PRACTICE, seatOf(1), 'ai', 'driver:ai:5')).toEqual([]);
    expect(basisRoleFrames(PRACTICE, seatOf(0), 'ai', 'driver:ai:5')).toEqual([{ from: 0, to: 300 }]);
    expect(basisRoleFrames(PRACTICE, { teamId: 9, raceNumber: 99 }, 'ai', 'driver:ai:5')).toEqual([]);
  });

  it('the seat is matched by team and race number, not by slot', () => {
    const swapped = stored({ uid: 'fp2', laps: [], spans: [driverSpan(0, 'ai', 0, 300)], association: association({ aiDriver: ['driver:ai:5'] }), seats: [seatOf(1)] });
    expect(basisRoleFrames(swapped, seatOf(1), 'ai', 'driver:ai:5')).toEqual([{ from: 0, to: 300 }]);
    expect(basisRoleFrames(swapped, seatOf(0), 'ai', 'driver:ai:5')).toEqual([]);
  });
});

describe('liveSlice (review H8, I14)', () => {
  const view = refineView({
    laps: [...laps(0, 3, 1, 10), ...laps(1, 3, 2, 10)],
    spans: [driverSpan(1, 'ai', 0, 50)],
    open: [openDriverSpan(0, 'ai', 0), openDriverSpan(1, 'human', 50, 1)],
    raceLength: 'short',
    weekend: 12,
    values: fieldValues(),
  });

  it("this session: weekend id String(session.link.weekend), the live session uid, no game version, no start time (C2), the view's association", () => {
    const s = liveSlice(view);
    expect(s.ref).toEqual({ sessionUid: view.live.sessionUid, weekendId: '12' });
    expect(s.gameVersion).toBeNull();
    expect(s.startedAt).toBe('');
    expect(s.kind).toBe('race');
    expect(s.feedCar).toBe(view.live.playerCar);
    expect(s.association).toEqual(association());
    expect(s.projection).toBe(view.history);
    expect(s.settings.raceLength).toBe('short');
  });

  it('a handover splits the live slice by role: closed spans from the projection, open ones from the situation', () => {
    const s = liveSlice(view);
    expect(s.roleFrames.find((r) => r.car === carId(1))).toEqual({ car: carId(1), ai: [{ from: 0, to: 50 }], human: [{ from: 50 }] });
    expect(s.roleFrames.find((r) => r.car === carId(0))).toEqual({ car: carId(0), ai: [{ from: 0 }], human: [] });
  });
});

describe('basisSlices (R72; contract change 8)', () => {
  it("live and reprocess give a basis practice the race's setting (R72; review L1); its recorded association, settings and start time", () => {
    const view = refineView({ raceLength: 'full', values: fieldValues(), basis: [stored({ ...PRACTICE_SPEC, difficulty: 95 })] });
    const [b, ...rest] = basisSlices(view);
    expect(rest).toEqual([]);
    expect(b?.settings.raceLength).toBe('full');
    expect(b?.settings.aiDifficulty).toEqual({ known: true, value: 95, at: 0 });
    expect(b?.settings.totalLaps).toEqual(PRACTICE.settings.totalLaps);
    expect(b?.kind).toBe('practice');
    expect(b?.ref).toEqual({ sessionUid: 'fp1', weekendId: 'w1' });
    expect(b?.feedCar).toBe(PRACTICE.playerCar);
    expect(b?.startedAt).toBe(PRACTICE.startedAt);
    expect(b?.gameVersion).toBeNull();
    expect(b?.association).toEqual(PRACTICE.association);
    // the same view (a reprocess replays the same live state) gives the same slices
    expect(basisSlices(view)).toEqual(basisSlices(view));
  });

  it("a practice or qualifying run reads the basis pooled: 'unknown' (R68)", () => {
    const view = refineView({ kind: 'qualifying', raceLength: 'unknown', values: fieldValues(), basis: [PRACTICE] });
    expect(basisSlices(view).map((s) => s.settings.raceLength)).toEqual(['unknown']);
  });

  it('no basis: none', () => {
    expect(basisSlices(refineView({ values: fieldValues() }))).toEqual([]);
  });
});

describe("the live and basis slices' round (B6FIX, C62 'Rounds': the round the session's basis defines, never a weekend id)", () => {
  // this session of weekend 12 builds on a practice of weekend w1 and one of weekend w7: one round across three weekend ids
  const view = refineView({
    raceLength: 'full',
    weekend: 12,
    values: fieldValues(),
    basis: [stored(PRACTICE_SPEC), stored({ ...PRACTICE_SPEC, uid: 'fp2', weekendId: 'w7' })],
  });

  it('the live slice and every basis slice carry one round id', () => {
    const live = liveSlice(view);
    const basis = basisSlices(view);
    expect(basis).toHaveLength(2);
    expect(typeof live.round).toBe('string');
    expect(live.round).not.toBe('');
    for (const b of basis) expect(b.round, `${b.ref.sessionUid}@${b.ref.weekendId}`).toBe(live.round);
  });

  it('that round is no weekend id', () => {
    const round = liveSlice(view).round;
    for (const weekendId of ['12', 'w1', 'w7']) expect(round).not.toBe(weekendId);
  });

  it('without a basis the session is a round of its own, still with its id', () => {
    const alone = liveSlice(refineView({ weekend: 12, values: fieldValues() }));
    expect(typeof alone.round).toBe('string');
    expect(alone.round).not.toBe('');
    expect(alone.round).not.toBe('12');
  });
});
