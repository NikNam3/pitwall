// D11 (run5 revision §6; R88; `diag.md` §1): racecraft reads the race's own pass difficulty. `race-interaction.racecraft`
// declares the pass difficulty a `levelReads`, but read it without the session (`numberOf(read, e.track, …)`), so every
// race's racecraft was measured at the track's value, and its race-to-race shift (≈ the track's difficulty − the race's
// own, slope about 1) landed in racecraft. Now `estimate` reads the difficulty per session (`read(e.track, key, e.ref)`)
// and `observe` observes each session on its own, at its own session value. Tested with planted per-race difficulty
// shifts; the planted racecraft comes back as if the races had none.
import type { ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { RACE_INTERACTION_ESTIMATORS } from '../../src/race-interaction/estimators.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import {
  associationOf,
  CTX,
  DIFFICULTY_KEY,
  DIFFICULTY_VALUES,
  estimatorOf,
  everyNth,
  mergeValues,
  passChanceOf,
  passSlice,
  RACECRAFT,
  RACECRAFT_KEY,
  RACECRAFT_VALUES,
  ref,
  type Pair,
} from './estimator-support.ts';

const est = (): Estimator<unknown> => estimatorOf(RACE_INTERACTION_ESTIMATORS, RACECRAFT);

const TRACK: ProfileId = 'track:3';
/** The track's learned pass difficulty: what a read without a session gives. */
const TRACK_DIFFICULTY = 2.0;
const AI: readonly ProfileId[] = ['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21', 'driver:ai:12', 'driver:ai:22', 'driver:ai:13', 'driver:ai:23'];
const FOLLOWERS: readonly ProfileId[] = [AI[1], AI[3], AI[5], AI[7]] as ProfileId[];
/** Every follower's planted racecraft (no levels: one value in every race). */
const RACECRAFT_TRUE = 0.4;
const ADVANTAGE_MS = 1_500;

/** A read giving the track `difficulty(session)` (the track's value without a session), the populations' values, every driver's racecraft 0. */
const readWith =
  (difficulty: (session: DeepReadonly<SessionRef> | undefined) => number, seen?: (DeepReadonly<SessionRef> | undefined)[]): ReadValue =>
  (profile, key, session) => {
    if (key === DIFFICULTY_KEY && profile === TRACK) {
      seen?.push(session);
      return pv(difficulty(session), 0.05);
    }
    const values: ProfileValues = mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES);
    const v: ProfileValue | undefined = values[profile]?.[key];
    if (v !== undefined) return v;
    if (key === RACECRAFT_KEY && profile.startsWith('driver:')) return pv(0, 0.05);
    return undefined;
  };

/** Race `uid` at pass difficulty `difficulty`: four following pairs, every follower at `RACECRAFT_TRUE`, passes drawn with the planted chance. */
const race = (uid: string, difficulty: number, seed: number): DeepReadonly<SessionSlice> => {
  const rng = createRng(seed);
  const p = passChanceOf(difficulty, RACECRAFT_TRUE, ADVANTAGE_MS);
  const pairs: Pair[] = [0, 1, 2, 3].map(() => ({ advantageMs: ADVANTAGE_MS, pass: () => rng.next() < p }));
  return passSlice({ pairs, association: associationOf([...AI]), laps: 80, uid }).slice;
};

const uidOf = (s: DeepReadonly<SessionRef> | undefined): string | undefined => (s === undefined ? undefined : String(s.sessionUid));

const estimateOver = (slices: readonly DeepReadonly<SessionSlice>[], read: ReadValue): ProfileValues => {
  const e = est();
  const s = slices.reduce((acc, x) => e.combine(acc, e.measure(x, CTX)), e.empty);
  return e.estimate(s, read, read, CTX);
};

const meanRacecraft = (out: ProfileValues): number => {
  const xs = FOLLOWERS.map((d) => {
    const v = out[d]?.[RACECRAFT_KEY];
    if (v === undefined || !v.value.known) throw new Error(`${d}: no racecraft`);
    return v.value.value;
  });
  return xs.reduce((a, x) => a + x, 0) / xs.length;
};

const normalOf = (o: Observation | undefined): number => {
  if (o?.kind !== 'normal') throw new Error(`not a normal observation: ${JSON.stringify(o)}`);
  return o.value;
};

describe('D11: racecraft reads the race’s own pass difficulty (estimate)', () => {
  const SHIFTS = { a: 0.5, b: 1.0, c: 1.5 } as const;
  const shifted = (['a', 'b', 'c'] as const).map((k, i) => race(`shift-${k}`, TRACK_DIFFICULTY + SHIFTS[k], 31 + i));
  const sessionDifficulty = (s: DeepReadonly<SessionRef> | undefined): number => {
    const k = uidOf(s)?.replace('shift-', '') as keyof typeof SHIFTS | undefined;
    return k !== undefined && k in SHIFTS ? TRACK_DIFFICULTY + SHIFTS[k] : TRACK_DIFFICULTY;
  };

  // IM3 ruling Q2 a: the stored value also reads the track's learned value without a session, as its §8.1 secant's point
  // (its own spread the step); the fits read each race's own value, so the learned one never moves the racecraft
  it("every race's fit reads the pass difficulty at that race; the read without a session (the secant's point) never moves the value", () => {
    const seen: (DeepReadonly<SessionRef> | undefined)[] = [];
    const atLearned = (learned: number) => (s: DeepReadonly<SessionRef> | undefined): number => (s === undefined ? learned : sessionDifficulty(s));
    const out = estimateOver(shifted, readWith(atLearned(TRACK_DIFFICULTY), seen));
    expect([...new Set(seen.flatMap((s) => (s === undefined ? [] : [uidOf(s)])))].sort()).toEqual(['shift-a', 'shift-b', 'shift-c']);
    const moved = estimateOver(shifted, readWith(atLearned(TRACK_DIFFICULTY + 0.3)));
    expect(meanRacecraft(out)).toBeGreaterThan(0);
    for (const d of FOLLOWERS) expect(moved[d]?.[RACECRAFT_KEY]?.value).toEqual(out[d]?.[RACECRAFT_KEY]?.value);
  });

  it('planted per-race difficulty shifts: racecraft comes back as from races without them; read at the track value it would drop by about the shift', () => {
    const control = meanRacecraft(estimateOver([0, 1, 2].map((i) => race(`flat-${i}`, TRACK_DIFFICULTY, 31 + i)), readWith(() => TRACK_DIFFICULTY)));
    const perRace = meanRacecraft(estimateOver(shifted, readWith(sessionDifficulty)));
    const atTrack = meanRacecraft(estimateOver(shifted, readWith(() => TRACK_DIFFICULTY)));
    expect(Math.abs(perRace - control)).toBeLessThan(0.25);
    expect(atTrack).toBeLessThan(perRace - 0.5);
  });
});

describe('D11: observe observes each session on its own, at its own pass difficulty', () => {
  const A = race('obs-a', 3.0, 41);
  // race b: the followers of pairs 0 and 1 only (driver:ai:20, driver:ai:21 never drive in it)
  const B = passSlice({
    pairs: [0, 1].map((): Pair => ({ advantageMs: ADVANTAGE_MS, pass: everyNth(5) })),
    association: associationOf(['driver:ai:10', 'driver:ai:22', 'driver:ai:11', 'driver:ai:23']),
    laps: 40,
    uid: 'obs-b',
  }).slice;
  const difficulty = (s: DeepReadonly<SessionRef> | undefined): number => (uidOf(s) === 'obs-a' ? 3.0 : uidOf(s) === 'obs-b' ? 1.0 : TRACK_DIFFICULTY);

  it("one race's observation reads the pass difficulty at that race: its value moves by the race's own shift", () => {
    const e = est();
    const seen: (DeepReadonly<SessionRef> | undefined)[] = [];
    const at = e.observe(e.measure(A, CTX), readWith(difficulty, seen), CTX).values;
    const flat = e.observe(e.measure(A, CTX), readWith(() => TRACK_DIFFICULTY), CTX).values;
    expect(seen.map(uidOf)).toContain('obs-a');
    expect(seen.every((s) => uidOf(s) === 'obs-a')).toBe(true);
    expect(normalOf(at[ref('driver:ai:20', RACECRAFT_KEY)]) - normalOf(flat[ref('driver:ai:20', RACECRAFT_KEY)])).toBeCloseTo(1.0, 6);
  });

  it("a driver of race a only: its observation from the statistic of races a and b is race a's alone (race b's difficulty never enters)", () => {
    const e = est();
    const read = readWith(difficulty);
    const both = e.observe(e.combine(e.measure(A, CTX), e.measure(B, CTX)), read, CTX).values;
    const alone = e.observe(e.measure(A, CTX), read, CTX).values;
    expect(normalOf(both[ref('driver:ai:20', RACECRAFT_KEY)])).toBeCloseTo(normalOf(alone[ref('driver:ai:20', RACECRAFT_KEY)]), 9);
  });
});
