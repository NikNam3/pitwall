// `pit-loss`'s estimators (race model Plan 2 Task E2; C62a, C86; design §8, math §2.4; R35, R41, R41a, R52, R61, R62,
// R65, R71): the lane loss per condition (`pit-loss.lane-loss-green|vsc|sc`: F7's stretch against the field over routine
// stops only, robust per session with the stopping driver's σ_stop setting the cutoff, then `perSessionPooled`) and the
// in-lap share (`pit-loss.in-lap-share`: the stretch's share before the timing line, robust per session with the
// track's learned share noise setting the cutoff and the spread, then `perSessionPooled`) and the share noise
// (`pit-loss.in-lap-share-noise`, round 2 ruling Q1 A: one stop's scatter of its share around its session's share,
// reading the lane losses; a session with one stop gives no observation). Each is held to `checkEstimator` (its observe
// properties included) on planted races, and to the row's own tests. The held-out checks by role and today's `pit-loss` as-of numbers are the supervisor's batched data
// checks (How this plan runs, point 6), not these tests.
import fc from 'fast-check';
import { LEARN_HYPER_DEFAULTS, unknown, type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ValueRef } from '@pitwall/domain';
import { chainOrder, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { checkEstimator, type EstimatorCheck, type Simulated } from '../../../engine/test/support/estimator-properties.ts';
import type { Rng } from '../../../engine/src/util/rng.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { PIT_LOSS_ESTIMATORS } from '../../src/pit-loss/estimators.ts';
import { PIT_STOP_ESTIMATORS } from '../../src/pit-stop/estimators.ts';
import { ALL_ENTRIES, entryOf, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import {
  CARS,
  CONDITIONS,
  damaged,
  estimatorOf,
  gauss,
  IN_LAP_SHARE,
  IN_LAP_SHARE_NOISE,
  keysOf,
  LANE_LOSS,
  LANE_NOISE,
  laneKey,
  laneNoiseValues,
  merged,
  populationValues,
  raceSlice,
  routineStops,
  SHARE_KEY,
  SHARE_NOISE_KEY,
  type Condition,
  type PlantedStop,
} from './support.ts';
import { STRETCH_END } from './stretch-support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];
/** The simulated world (research 26 §7b's orders of magnitude): lane loss 17 s ± 1.5 s between tracks, round level 300 ms, session level 200 ms, σ_stop 300 ms. */
const WORLD = { lane: 17_000, between: 1500, tauRound: 300, tauSession: 200, noise: 300, share: 0.4, shareBetween: 0.12, shareRound: 0.03, shareSession: 0.02, shareNoise: 0.03, shareNoiseLogBetween: 0.3 };
const NEUTRAL_MS = 6000;

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];
const neutralOf = (c: Condition): PlantedStop['neutral'] => (c === 'green' ? undefined : { kind: c, inLapMs: NEUTRAL_MS, outLapMs: NEUTRAL_MS });
const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const normalObs = (out: ReturnType<Estimator<unknown>['observe']>, r: ValueRef): Extract<Observation, { kind: 'normal' }> => {
  const o = out.values[r];
  if (o === undefined || o.kind !== 'normal') throw new Error(`no normal observation of ${r}`);
  return o;
};

/** Arbitrary statistics as `measure` makes them: a race on one of the tracks with up to five stops of any condition, some penalty-served. */
const statsOf = (e: Estimator<unknown>): fc.Arbitrary<unknown> =>
  fc
    .record({
      track: fc.constantFrom(...TRACKS),
      uid: fc.integer({ min: 0, max: 1_000_000 }),
      stops: fc.array(
        fc.record({ condition: fc.constantFrom(...CONDITIONS), lane: fc.integer({ min: 12_000, max: 26_000 }), share: fc.double({ min: 0.1, max: 0.9, noNaN: true }), penalty: fc.boolean() }),
        { maxLength: 5 },
      ),
    })
    .map((o) =>
      e.measure(
        raceSlice({
          uid: `g${o.uid}`,
          weekend: `gw${o.uid % 7}`,
          track: o.track,
          stops: o.stops.map((s, i): PlantedStop => ({ car: 5 + i, lap: 3 + i, laneMs: s.lane, share: s.share, penaltyServed: s.penalty, neutral: neutralOf(s.condition) })),
        }),
        CTX,
      ),
    );

/**
 * The no-data statistic of `profile`: a race on its track with only a stop-go (no routine stop), so its estimate holds the
 * profile and no data of it; the population's: the empty statistic (it learns only from the tracks below it).
 */
const noDataOf =
  (e: Estimator<unknown>) =>
  (profile: ProfileId): unknown =>
    profile === 'track:population' ? e.empty : e.measure(raceSlice({ uid: `nodata-${profile}`, track: profile, stops: [{ car: 4, lap: 5, laneMs: 20_000, penaltyServed: true }] }), CTX);

/**
 * The parents entry-keys §3 lists for every key of E2's estimators: a track's the same key on the track population, a
 * file-defaulted entry's its file value (R85, `{ file: true }`; ported, FIXRUN5 CHAIN); the population's a root.
 */
const expectedParents = (id: string): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> =>
  Object.fromEntries(
    keysOf(id).map((key) => {
      const d = entryOf(key);
      if (d?.scope === 'population') return [key, { trackPopulation: null }];
      if (d !== undefined && 'file' in d.declared) return [key, { track: { file: true }, trackPopulation: null }];
      return [key, { track: { profile: 'track:population', key }, trackPopulation: null }];
    }),
  );

// ---------------------------------------------------------------------------------------------------------------------
// The lane loss per condition

/**
 * `checkEstimator`'s options for `lane-loss-<c>`: four tracks, three races each (each its own round); per race the
 * session value θ_s = v + u_W + u_S, five routine stops of condition `c` at θ_s ± σ_stop, and three stops that must not
 * enter: a stop-go 15 s slower, a stop of another condition 4 s off, a front-wing repair 5 s slower.
 */
const laneCheck = (c: Condition): EstimatorCheck<unknown> => {
  const e = estimatorOf(LANE_LOSS(c));
  const other: Condition = c === 'green' ? 'sc' : 'green';
  const simulate = (rng: Rng): Simulated => {
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const sessions: ReturnType<typeof raceSlice>[] = [];
    const sessionTruth: Record<ValueRef, number>[] = [];
    for (const track of TRACKS) {
      const v = WORLD.lane + WORLD.between * gauss(rng);
      truth[track] = { [laneKey(c)]: v };
      for (let k = 0; k < 3; k++) {
        const theta = v + WORLD.tauRound * gauss(rng) + WORLD.tauSession * gauss(rng);
        const routine = routineStops(theta, { jitter: () => WORLD.noise * gauss(rng), neutral: neutralOf(c) });
        const distractors: PlantedStop[] = [
          { car: 4, lap: 5, laneMs: theta + 15_000, penaltyServed: true },
          { car: 10, lap: 8, laneMs: theta + 4000, neutral: neutralOf(other) },
          { car: 3, lap: 2, laneMs: theta + 5000, inLapDamage: damaged({ frontLeftWingPct: 30 }), outLapDamage: damaged({}) },
        ];
        sessions.push(raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, track, stops: [...routine, ...distractors] }));
        sessionTruth.push({ [ref(track, laneKey(c))]: theta });
      }
    }
    return { truth, sessions, sessionTruth };
  };
  return {
    gen: statsOf(e),
    simulate,
    noData: noDataOf(e),
    // ported (FIXRUN5 CHAIN): the cutoff reads each track's lane noise, no longer the stopping driver's σ_stop
    values: merged({ 'track:population': populationValues(LANE_LOSS(c), { value: WORLD.lane, spread: 3000 }) }, laneNoiseValues(WORLD.noise)),
    // R85 (delegated, FIXRUN5 CHAIN): every planted track and the no-data check's new track filed at the world's lane loss
    fileValues: Object.fromEntries([...TRACKS, 'track:9999'].map((t) => [t, { [laneKey(c)]: WORLD.lane }])),
    entries: ALL_ENTRIES,
    zeroPoints: ZERO_POINTS,
    draws: 100,
    runs: 50,
  };
};

describe.each(CONDITIONS)('pit-loss.lane-loss-%s (design §8, math §2.4)', (c) => {
  it('declares its entries, measurement, reads and parents (P0 catalogue, entry-keys §3; run5 revision §2.4, R85)', () => {
    const e = estimatorOf(LANE_LOSS(c));
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(LANE_LOSS(c)).sort());
    expect(e.entries).toContain(laneKey(c));
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    // the track's lane noise only (run5 revision §2.4; ported from R71's σ_stop): the stop time is never read (round 2
    // ruling Q3 b); no level of another estimator (no levelReads)
    expect([...e.reads]).toEqual([LANE_NOISE]);
    expect(e.levelReads ?? []).toEqual([]);
    expect(e.kind).toBe('quick');
    // D16: the observation's input changed
    expect(e.version).toBeGreaterThan(1);
    expect(e.parents).toEqual(expectedParents(LANE_LOSS(c)));
  });

  it('checkEstimator: algebra, fold, no data → parent and the population\'s τs, recovery, observe sensitivities and recovery (C86; R61)', () => {
    checkEstimator(estimatorOf(LANE_LOSS(c)), laneCheck(c));
  }, 600_000);
});

describe('the lane loss: which stops enter (R41, R41a, R52; M3 stopCondition; review I7)', () => {
  const green = () => estimatorOf(LANE_LOSS('green'));
  const values = merged({ 'track:population': populationValues(LANE_LOSS('green'), { value: WORLD.lane, spread: 3000 }) }, laneNoiseValues());
  const observeOf = (e: Estimator<unknown>, stops: readonly PlantedStop[], extra: Partial<Parameters<typeof raceSlice>[0]> = {}) =>
    e.observe(e.measure(raceSlice({ uid: 's1', track: 'track:3', stops, ...extra }), CTX), lookup(values), CTX);
  const BASE = routineStops(17_000, { jitter: (i) => [0, 200, -200, 100, -100][i] ?? 0 });

  it('2.1 s SC on the in-lap counts as SC: its loss enters laneMs.sc, not laneMs.green', () => {
    const sc: PlantedStop = { car: 10, lap: 8, laneMs: 15_000, neutral: { kind: 'sc', inLapMs: 2100 } };
    const sco = observeOf(estimatorOf(LANE_LOSS('sc')), [...BASE, sc]);
    expect(Math.abs(normalObs(sco, ref('track:3', laneKey('sc'))).value - 15_000)).toBeLessThan(1);
    const withSc = normalObs(observeOf(green(), [...BASE, sc]), ref('track:3', laneKey('green')));
    const without = normalObs(observeOf(green(), BASE), ref('track:3', laneKey('green')));
    expect(withSc.value).toBeCloseTo(without.value, 6);
    expect(withSc.variance).toBeCloseTo(without.variance, 6);
  });

  it('1.9 s SC on the in-lap is green: the stop enters laneMs.green', () => {
    const almost: PlantedStop = { car: 10, lap: 8, laneMs: 15_000, neutral: { kind: 'sc', inLapMs: 1900 } };
    const withIt = normalObs(observeOf(green(), [...BASE, almost]), ref('track:3', laneKey('green')));
    const without = normalObs(observeOf(green(), BASE), ref('track:3', laneKey('green')));
    expect(withIt.value).toBeLessThan(without.value - 50);
    expect(observeOf(estimatorOf(LANE_LOSS('sc')), [...BASE, almost]).values[ref('track:3', laneKey('sc'))]).toBeUndefined();
  });

  it('drive-throughs and stop-gos never enter (R41a): the estimate and the observation equal those without them', () => {
    const e = green();
    const plain = e.measure(raceSlice({ uid: 's1', track: 'track:3', stops: BASE }), CTX);
    const withPenalties = e.measure(
      raceSlice({ uid: 's1', track: 'track:3', stops: [...BASE, { car: 4, lap: 8, laneMs: 40_000, penaltyServed: true }], driveThroughs: [{ car: 3, lap: 2, ms: 20_000 }] }),
      CTX,
    );
    const read = lookup(values);
    expect(e.estimate(withPenalties, read, read, CTX)).toEqual(e.estimate(plain, read, read, CTX));
    expect(e.observe(withPenalties, read, CTX)).toEqual(e.observe(plain, read, CTX));
  });

  it('a front-wing repair, a double stack\'s second car and a stop of unknown damage never enter; a double stack\'s first car does (R41; review I7)', () => {
    const e = green();
    const read = lookup(values);
    // slots 9 and 10 share team 9 (car:9): both box in lap 9, the person arriving while driver 10 is still in the box
    // (teams through the association's car profiles)
    const cars = CARS.map((car, slot) => (slot === 10 ? { ...car, car: 'car:9' } : car));
    const routine = routineStops(17_000).filter((s) => s.car !== 9);
    const first: PlantedStop = { car: 9, lap: 9, laneMs: 17_500, box: [900 + 20, 900 + 30] };
    const second: PlantedStop = { car: 10, lap: 9, laneMs: 26_000, box: [900 + 25, 900 + 36] };
    const repair: PlantedStop = { car: 3, lap: 2, laneMs: 22_000, inLapDamage: damaged({ frontRightWingPct: 40 }), outLapDamage: damaged({}) };
    const unclassified: PlantedStop = { car: 4, lap: 8, laneMs: 24_000, inLapDamage: unknown('notReceived') };
    const obsOf = (stops: readonly PlantedStop[]) => normalObs(e.observe(e.measure(raceSlice({ uid: 's2', track: 'track:3', cars, stops, laps: 11 }), CTX), read, CTX), ref('track:3', laneKey('green')));
    const kept = obsOf([...routine, first]);
    const all = obsOf([...routine, first, second, repair, unclassified]);
    expect(all.value).toBeCloseTo(kept.value, 6);
    expect(all.variance).toBeCloseTo(kept.variance, 6);
    expect(kept.value).toBeGreaterThan(obsOf(routine).value);
  });

  it('a stop whose damage realism hides is routine and enters (R52)', () => {
    const e = green();
    const hidden: PlantedStop = { car: 10, lap: 8, laneMs: 19_000, inLapDamage: unknown('realism'), outLapDamage: unknown('realism') };
    const withIt = normalObs(observeOf(e, [...BASE, hidden]), ref('track:3', laneKey('green')));
    const without = normalObs(observeOf(e, BASE), ref('track:3', laneKey('green')));
    expect(withIt.value).toBeGreaterThan(without.value + 50);
  });

  // R71's "the stopping driver's σ_stop sets the cutoff" is superseded by the track's lane noise (run5 revision §2.4):
  // ported to `lane-noise.test.ts` ("a 4 s outlier counts fully under a wide lane noise, little under a narrow one")

  it("a person's stop is measured as an AI driver's (R60): the same observation (the cutoff is the track's, run5 revision §2.4)", () => {
    const e = green();
    const asPerson: PlantedStop = { car: 10, lap: 8, laneMs: 17_300 };
    const asAi: PlantedStop = { car: 2, lap: 8, laneMs: 17_300 };
    const r = ref('track:3', laneKey('green'));
    const p = normalObs(e.observe(e.measure(raceSlice({ uid: 's4', track: 'track:3', stops: [...BASE, asPerson] }), CTX), lookup(values), CTX), r);
    const a = normalObs(e.observe(e.measure(raceSlice({ uid: 's4', track: 'track:3', stops: [...BASE, asAi] }), CTX), lookup(values), CTX), r);
    expect(p.value).toBeCloseTo(a.value, 3);
    expect(p.variance).toBeCloseTo(a.variance, 3);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The in-lap share

/** The track population's values the share and its noise read and pull toward (catalogue defaults; the green lane loss file-declared), and the drivers'. */
const SHARE_BASE: ProfileValues = merged(
  {
    'track:population': {
      ...populationValues(IN_LAP_SHARE, { value: WORLD.share, spread: 0.2 }),
      ...populationValues(IN_LAP_SHARE_NOISE),
      ...populationValues(LANE_LOSS('green'), { value: WORLD.lane, spread: 3000 }),
    },
  },
  laneNoiseValues(),
);

/** Track 3's learned green lane loss (17 s) and share noise `noise` on top of `SHARE_BASE`. */
const shareValues = (noise = WORLD.shareNoise): ProfileValues => merged(SHARE_BASE, { 'track:3': { [laneKey('green')]: pv(17_000, 300), [SHARE_NOISE_KEY]: pv(noise, noise / 10) } });

/**
 * One draw of the share's world: four tracks with their own lane loss, share and share noise σ_t (log-normal between
 * tracks), three races each; per race the session share θ_s = v + u_W + u_S and `stops` routine green stops (slots 4…)
 * whose lane loss is the track's learned one and whose share is θ_s + σ_t · z; plus a stop-go with share 0.9 that must
 * not enter. Its values hold each track's learned green lane loss and share noise (the share reads both).
 */
const shareWorld = (rng: Rng, stops: number): { tracks: { track: ProfileId; share: number; noise: number }[]; sessions: ReturnType<typeof raceSlice>[]; thetas: number[]; values: ProfileValues } => {
  const tracks: { track: ProfileId; share: number; noise: number }[] = [];
  const learnedValues: ProfileValues = {};
  const sessions: ReturnType<typeof raceSlice>[] = [];
  const thetas: number[] = [];
  for (const track of TRACKS) {
    const share = Math.min(0.65, Math.max(0.25, WORLD.share + WORLD.shareBetween * gauss(rng)));
    const noise = WORLD.shareNoise * Math.exp(WORLD.shareNoiseLogBetween * gauss(rng));
    const lane = Math.round(WORLD.lane + WORLD.between * gauss(rng));
    tracks.push({ track, share, noise });
    learnedValues[track] = { [laneKey('green')]: pv(lane, 300), [SHARE_NOISE_KEY]: pv(noise, noise / 10) };
    for (let k = 0; k < 3; k++) {
      const theta = share + WORLD.shareRound * gauss(rng) + WORLD.shareSession * gauss(rng);
      const planted = Array.from({ length: stops }, (_, i): PlantedStop => ({ car: 4 + i, lap: 3 + i, laneMs: lane, share: theta + noise * gauss(rng) }));
      const stopGo: PlantedStop = { car: 3, lap: 2, laneMs: lane + 15_000, share: 0.9, penaltyServed: true };
      sessions.push(raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, track, stops: [...planted, stopGo] }));
      thetas.push(theta);
    }
  }
  return { tracks, sessions, thetas, values: merged(SHARE_BASE, learnedValues) };
};

/**
 * `checkEstimator`'s options for `in-lap-share`: `shareWorld` with five stops per race; the session values θ_s planted.
 * Each draw's values hold the tracks' learned green lane losses and share noises (its reads).
 */
const shareCheck = (): EstimatorCheck<unknown> => {
  const e = estimatorOf(IN_LAP_SHARE);
  const simulate = (rng: Rng): Simulated => {
    const w = shareWorld(rng, 5);
    const truth = Object.fromEntries(w.tracks.map((t) => [t.track, { [SHARE_KEY]: t.share }]));
    const sessionTruth = w.sessions.map((s, i) => ({ [ref(s.association.track, SHARE_KEY)]: w.thetas[i] as number }));
    return { truth, sessions: w.sessions, sessionTruth, values: w.values };
  };
  return {
    gen: statsOf(e),
    simulate,
    noData: noDataOf(e),
    values: shareValues(),
    // R85 (FIXRUN5 CHAIN): tracks 3–5 filed at the world's share, the no-data check's new track 9999 at 0.35 (the log-odds
    // file path, apart from the population's value); track 6 and the new track 9998 unfiled (the population path)
    fileValues: { ...Object.fromEntries(['track:3', 'track:4', 'track:5'].map((t) => [t, { [SHARE_KEY]: WORLD.share }])), 'track:9999': { [SHARE_KEY]: 0.35 } },
    newProfiles: { track: ['track:9999', 'track:9998'] },
    entries: ALL_ENTRIES,
    zeroPoints: ZERO_POINTS,
    draws: 100,
    runs: 50,
  };
};

/**
 * `checkEstimator`'s options for `in-lap-share-noise`: `shareWorld` with six stops per race; the planted per-stop
 * scatter σ_t is each track's truth and each of its sessions' planted value (the draw plants no level of it).
 */
const shareNoiseCheck = (): EstimatorCheck<unknown> => {
  const e = estimatorOf(IN_LAP_SHARE_NOISE);
  const simulate = (rng: Rng): Simulated => {
    const w = shareWorld(rng, 6);
    const noiseOf = new Map(w.tracks.map((t) => [t.track, t.noise]));
    const truth = Object.fromEntries(w.tracks.map((t) => [t.track, { [SHARE_NOISE_KEY]: t.noise }]));
    const sessionTruth = w.sessions.map((s) => ({ [ref(s.association.track, SHARE_NOISE_KEY)]: noiseOf.get(s.association.track) as number }));
    return { truth, sessions: w.sessions, sessionTruth, values: w.values };
  };
  return { gen: statsOf(e), simulate, noData: noDataOf(e), values: shareValues(), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 50 };
};

describe('pit-loss.in-lap-share (design §8, math §2.4; R62)', () => {
  it('declares its entries, measurement, reads and parents (P0 catalogue, entry-keys §3)', () => {
    const e = estimatorOf(IN_LAP_SHARE);
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(IN_LAP_SHARE).sort());
    expect(e.entries).toContain(SHARE_KEY);
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    // the lane losses its per-stop share divides by, and the share noise its cutoff and spread come from (round 2 ruling Q1 A)
    expect([...e.reads].sort()).toEqual([...CONDITIONS.map(LANE_LOSS), IN_LAP_SHARE_NOISE].sort());
    expect(e.levelReads ?? []).toEqual([]);
    expect(e.kind).toBe('quick');
    expect(e.version).toBe(1);
    expect(e.parents).toEqual(expectedParents(IN_LAP_SHARE));
  });

  it('checkEstimator: algebra, fold, no data → parent and the population\'s τs, recovery, observe sensitivities and recovery (C86; R61)', () => {
    checkEstimator(estimatorOf(IN_LAP_SHARE), shareCheck());
  }, 600_000);

  it("a session's share is the stretch's part before the timing line over its lane loss", () => {
    const e = estimatorOf(IN_LAP_SHARE);
    const out = e.observe(e.measure(raceSlice({ uid: 's5', track: 'track:3', stops: routineStops(17_000, { share: 0.3 }) }), CTX), lookup(shareValues()), CTX);
    expect(Math.abs(normalObs(out, ref('track:3', SHARE_KEY)).value - 0.3)).toBeLessThan(0.005);
  });

  it('only routine stops enter (R41, R41a): a stop-go with another split leaves the share as it is', () => {
    const e = estimatorOf(IN_LAP_SHARE);
    const read = lookup(shareValues());
    const stops = routineStops(17_000, { share: 0.3 });
    const plain = e.observe(e.measure(raceSlice({ uid: 's6', track: 'track:3', stops }), CTX), read, CTX);
    const withPenalty = e.observe(e.measure(raceSlice({ uid: 's6', track: 'track:3', stops: [...stops, { car: 4, lap: 8, laneMs: 30_000, share: 0.9, penaltyServed: true }] }), CTX), read, CTX);
    expect(withPenalty).toEqual(plain);
  });
});

describe("the in-lap share reads its learned noise: the observation's spread σ_share² / n and its cutoff from σ_share (round 2 ruling Q1 A; no per-session spread)", () => {
  const e = () => estimatorOf(IN_LAP_SHARE);
  const r = ref('track:3', SHARE_KEY);
  const at = (stops: readonly PlantedStop[], noise: number) => normalObs(e().observe(e().measure(raceSlice({ uid: 's7', track: 'track:3', stops }), CTX), lookup(shareValues(noise)), CTX), r);

  it('five stops of one share (their own scatter none): the variance is σ_share² / 5 from the read value, following it', () => {
    const stops = routineStops(17_000, { share: 0.3 });
    for (const noise of [0.02, 0.05]) expect(at(stops, noise).variance / (noise ** 2 / 5), String(noise)).toBeCloseTo(1, 6);
  });

  it('a stop at share 0.6 among five at 0.3 counts fully under a wide σ_share, little under a narrow one', () => {
    const stops = [...routineStops(17_000, { share: 0.3 }), { car: 10, lap: 8, laneMs: 17_000, share: 0.6 }];
    // six stops: the plain mean is 0.35
    const wide = at(stops, 0.5);
    expect(Math.abs(wide.value - 0.35)).toBeLessThan(1e-3);
    const narrow = at(stops, 0.01);
    expect(narrow.value).toBeLessThan(0.31);
    expect(narrow.value).toBeGreaterThan(0.3);
    // a σ_share between them gives a centre between them: the cutoff moves with the read value
    const middle = at(stops, 0.05);
    expect(middle.value).toBeGreaterThan(narrow.value + 1e-3);
    expect(middle.value).toBeLessThan(wide.value - 1e-3);
    // the outlier beyond its cutoff: the observation moves with σ_share (its sensitivity); inside it, it does not
    expect(Math.abs(narrow.sensitivities[ref('track:3', SHARE_NOISE_KEY)] ?? 0)).toBeGreaterThan(0);
    expect(Math.abs(wide.sensitivities[ref('track:3', SHARE_NOISE_KEY)] ?? 0)).toBeLessThan(1e-12);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The in-lap share's noise (round 2 ruling Q1 A)

describe('pit-loss.in-lap-share-noise (round 2 ruling Q1 A; R62)', () => {
  it('declares its entries, measurement, reads and parents (P0 catalogue, entry-keys §3)', () => {
    const e = estimatorOf(IN_LAP_SHARE_NOISE);
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(IN_LAP_SHARE_NOISE).sort());
    expect(e.entries).toContain(SHARE_NOISE_KEY);
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    // what the share's per-stop statistic needs: the lane loss per condition
    expect([...e.reads].sort()).toEqual(CONDITIONS.map(LANE_LOSS).sort());
    expect(e.levelReads ?? []).toEqual([]);
    expect(e.kind).toBe('quick');
    expect(e.version).toBe(1);
    expect(e.parents).toEqual(expectedParents(IN_LAP_SHARE_NOISE));
  });

  it('chain order: the lane noise, then the lane losses, then the share noise, then the share (the stretch end, reading nothing, anywhere: R94)', () => {
    const own = new Set(PIT_LOSS_ESTIMATORS.map((x) => x.id));
    const all = chainOrder([...PIT_STOP_ESTIMATORS, ...PIT_LOSS_ESTIMATORS]).map((x) => x.id).filter((id) => own.has(id));
    expect([...all].sort()).toEqual([LANE_NOISE, ...CONDITIONS.map(LANE_LOSS), IN_LAP_SHARE, IN_LAP_SHARE_NOISE, STRETCH_END].sort());
    const order = all.filter((id) => id !== STRETCH_END);
    expect(order[0]).toBe(LANE_NOISE);
    for (const c of CONDITIONS) expect(order.indexOf(LANE_LOSS(c))).toBeLessThan(order.indexOf(IN_LAP_SHARE_NOISE));
    expect(order.indexOf(IN_LAP_SHARE_NOISE)).toBeLessThan(order.indexOf(IN_LAP_SHARE));
  });

  it('checkEstimator: the planted per-stop scatter recovered; no data → its parent ± spread and the population\'s τs; observe sensitivities and recovery (C86; R61)', () => {
    checkEstimator(estimatorOf(IN_LAP_SHARE_NOISE), shareNoiseCheck());
  }, 600_000);

  it('a session with one stop gives no observation of it', () => {
    const e = estimatorOf(IN_LAP_SHARE_NOISE);
    const one: PlantedStop = { car: 6, lap: 4, laneMs: 17_000, share: 0.35 };
    expect(e.observe(e.measure(raceSlice({ uid: 's8', track: 'track:3', stops: [one] }), CTX), lookup(shareValues()), CTX).values).toEqual({});
  });

  it("a session's observation is its stops' scatter of their shares around its own share, not their scatter around another session's", () => {
    const e = estimatorOf(IN_LAP_SHARE_NOISE);
    const shares = [0.3, 0.32, 0.28, 0.31, 0.29];
    const stopsAt = (shift: number): PlantedStop[] => shares.map((s, i) => ({ car: 5 + i, lap: 3 + i, laneMs: 17_000, share: s + shift }));
    const obs = (shift: number) => normalObs(e.observe(e.measure(raceSlice({ uid: 's9', track: 'track:3', stops: stopsAt(shift) }), CTX), lookup(shareValues()), CTX), ref('track:3', SHARE_NOISE_KEY));
    const base = obs(0);
    // a positive scatter of the order of the planted one (the sample sd is 0.0158)
    expect(base.value).toBeGreaterThan(0.008);
    expect(base.value).toBeLessThan(0.03);
    // the same scatter around a session share 0.2 higher: the same observation
    expect(obs(0.2).value).toBeCloseTo(base.value, 4);
  });

  it('only routine stops enter (R41, R41a): a stop-go with share 0.9 leaves the observation as it is', () => {
    const e = estimatorOf(IN_LAP_SHARE_NOISE);
    const read = lookup(shareValues());
    const stops: PlantedStop[] = [0.3, 0.32, 0.28, 0.31, 0.29].map((s, i) => ({ car: 5 + i, lap: 3 + i, laneMs: 17_000, share: s }));
    const plain = e.observe(e.measure(raceSlice({ uid: 's10', track: 'track:3', stops }), CTX), read, CTX);
    const withPenalty = e.observe(e.measure(raceSlice({ uid: 's10', track: 'track:3', stops: [...stops, { car: 4, lap: 8, laneMs: 30_000, share: 0.9, penaltyServed: true }] }), CTX), read, CTX);
    expect(withPenalty).toEqual(plain);
  });
});
