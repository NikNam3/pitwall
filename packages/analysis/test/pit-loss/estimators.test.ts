// `pit-loss`'s estimators (race model Plan 2 Task E2; C62a, C86; design §8, math §2.4; R35, R41, R41a, R52, R61, R62,
// R65, R71): the lane loss per condition (`pit-loss.lane-loss-green|vsc|sc`: F7's stretch against the field over routine
// stops only, robust per session with the stopping driver's σ_stop setting the cutoff, then `perSessionPooled`) and the
// in-lap share (`pit-loss.in-lap-share`: the stretch's share before the timing line, normal per session, then
// `perSessionPooled`). Each is held to `checkEstimator` (its observe properties included) on planted races, and to the
// row's own tests. The held-out checks by role and today's `pit-loss` as-of numbers are the supervisor's batched data
// checks (How this plan runs, point 6), not these tests.
import fc from 'fast-check';
import { LEARN_HYPER_DEFAULTS, unknown, type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ValueRef } from '@pitwall/domain';
import type { Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { checkEstimator, type EstimatorCheck, type Simulated } from '../../../engine/test/support/estimator-properties.ts';
import type { Rng } from '../../../engine/src/util/rng.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { ALL_ENTRIES, entryOf, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import {
  CARS,
  CONDITIONS,
  damaged,
  driverOf,
  driverValues,
  estimatorOf,
  gauss,
  IN_LAP_SHARE,
  keysOf,
  LANE_LOSS,
  laneKey,
  merged,
  PERSON,
  populationValues,
  raceSlice,
  routineStops,
  SHARE_KEY,
  type Condition,
  type PlantedStop,
} from './support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];
/** The simulated world (research 26 §7b's orders of magnitude): lane loss 17 s ± 1.5 s between tracks, round level 300 ms, session level 200 ms, σ_stop 300 ms. */
const WORLD = { lane: 17_000, between: 1500, tauRound: 300, tauSession: 200, noise: 300, share: 0.4, shareBetween: 0.12, shareRound: 0.03, shareSession: 0.02 };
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

/** The parents entry-keys §3 lists for every key of E2's estimators: a track's the same key on the track population; the population's a root. */
const expectedParents = (id: string): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> =>
  Object.fromEntries(
    keysOf(id).map((key) => [key, entryOf(key)?.scope === 'population' ? { trackPopulation: null } : { track: { profile: 'track:population', key }, trackPopulation: null }]),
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
    values: merged({ 'track:population': populationValues(LANE_LOSS(c), { value: WORLD.lane, spread: 3000 }) }, driverValues()),
    entries: ALL_ENTRIES,
    zeroPoints: ZERO_POINTS,
    draws: 100,
    runs: 50,
  };
};

describe.each(CONDITIONS)('pit-loss.lane-loss-%s (design §8, math §2.4)', (c) => {
  it('declares its entries, measurement, reads and parents (P0 catalogue, entry-keys §3; R71)', () => {
    const e = estimatorOf(LANE_LOSS(c));
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(LANE_LOSS(c)).sort());
    expect(e.entries).toContain(laneKey(c));
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    // σ_stop (R71) and the stop time it is measured around; no level of another estimator (no levelReads)
    expect([...e.reads].sort()).toEqual(['pit-stop.stop-noise', 'pit-stop.stop-time']);
    expect(e.levelReads ?? []).toEqual([]);
    expect(e.kind).toBe('quick');
    expect(e.version).toBe(1);
    expect(e.parents).toEqual(expectedParents(LANE_LOSS(c)));
  });

  it('checkEstimator: algebra, fold, no data → parent and the population\'s τs, recovery, observe sensitivities and recovery (C86; R61)', () => {
    checkEstimator(estimatorOf(LANE_LOSS(c)), laneCheck(c));
  }, 600_000);
});

describe('the lane loss: which stops enter (R41, R41a, R52; M3 stopCondition; review I7)', () => {
  const green = () => estimatorOf(LANE_LOSS('green'));
  const values = merged({ 'track:population': populationValues(LANE_LOSS('green'), { value: WORLD.lane, spread: 3000 }) }, driverValues());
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

  it("the stopping driver's σ_stop sets the cutoff (R71): a 4 s outlier counts fully under a wide σ_stop, little under a narrow one", () => {
    const e = green();
    const outlier: PlantedStop = { car: 10, lap: 8, laneMs: 21_000 };
    const stat = e.measure(raceSlice({ uid: 's3', track: 'track:3', stops: [...routineStops(17_000), outlier] }), CTX);
    const narrow = merged(values, { [PERSON]: { 'pit-stop.noiseMs': pv(300, 60) } });
    const wide = merged(values, { [PERSON]: { 'pit-stop.noiseMs': pv(8000, 60) } });
    const r = ref('track:3', laneKey('green'));
    const atNarrow = normalObs(e.observe(stat, lookup(narrow), CTX), r);
    const atWide = normalObs(e.observe(stat, lookup(wide), CTX), r);
    // six stops: the plain mean is 17 667 ms
    expect(atWide.value).toBeGreaterThan(17_500);
    expect(atNarrow.value).toBeLessThan(17_400);
    // the observation's sensitivity to the outlier's driver's σ_stop (a secant through the cutoff), none to a driver who did not stop
    expect(atNarrow.sensitivities[ref(PERSON, 'pit-stop.noiseMs')] ?? 0).not.toBe(0);
    expect(atNarrow.sensitivities[ref(driverOf(1), 'pit-stop.noiseMs')] ?? 0).toBe(0);
  });

  it("a person's stop is measured as an AI driver's (R60): only whose σ_stop sets its cutoff differs", () => {
    const e = green();
    const asPerson: PlantedStop = { car: 10, lap: 8, laneMs: 17_300 };
    const asAi: PlantedStop = { car: 2, lap: 8, laneMs: 17_300 };
    const same = merged(values, { [PERSON]: { 'pit-stop.noiseMs': pv(300, 60) } });
    const r = ref('track:3', laneKey('green'));
    const p = normalObs(e.observe(e.measure(raceSlice({ uid: 's4', track: 'track:3', stops: [...BASE, asPerson] }), CTX), lookup(same), CTX), r);
    const a = normalObs(e.observe(e.measure(raceSlice({ uid: 's4', track: 'track:3', stops: [...BASE, asAi] }), CTX), lookup(same), CTX), r);
    expect(p.value).toBeCloseTo(a.value, 3);
    expect(p.variance).toBeCloseTo(a.variance, 3);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The in-lap share

/**
 * `checkEstimator`'s options for `in-lap-share`: four tracks with their own lane loss and share, three races each; per
 * race the session share θ_s = v + u_W + u_S, five routine green stops whose part before the line is θ_s × their lane
 * loss ± 150 ms. Each draw's values hold the tracks' learned green lane losses (`lane-loss-*` are its reads).
 */
const shareCheck = (): EstimatorCheck<unknown> => {
  const e = estimatorOf(IN_LAP_SHARE);
  const base = merged(
    { 'track:population': { ...populationValues(IN_LAP_SHARE, { value: WORLD.share, spread: 0.2 }), ...populationValues(LANE_LOSS('green'), { value: WORLD.lane, spread: 3000 }) } },
    driverValues(),
  );
  const simulate = (rng: Rng): Simulated => {
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const lanes: ProfileValues = {};
    const sessions: ReturnType<typeof raceSlice>[] = [];
    const sessionTruth: Record<ValueRef, number>[] = [];
    for (const track of TRACKS) {
      const share = Math.min(0.8, Math.max(0.1, WORLD.share + WORLD.shareBetween * gauss(rng)));
      const lane = WORLD.lane + WORLD.between * gauss(rng);
      truth[track] = { [SHARE_KEY]: share };
      lanes[track] = { [laneKey('green')]: pv(lane, 300) };
      for (let k = 0; k < 3; k++) {
        const theta = share + WORLD.shareRound * gauss(rng) + WORLD.shareSession * gauss(rng);
        const stops = [5, 6, 7, 8, 9].map((car, i): PlantedStop => {
          const laneMs = Math.round(lane + 300 * gauss(rng));
          return { car, lap: 3 + i, laneMs, share: (theta * laneMs + 150 * gauss(rng)) / laneMs };
        });
        sessions.push(raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, track, stops }));
        sessionTruth.push({ [ref(track, SHARE_KEY)]: theta });
      }
    }
    return { truth, sessions, sessionTruth, values: merged(base, lanes) };
  };
  return { gen: statsOf(e), simulate, noData: noDataOf(e), values: base, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 50 };
};

describe('pit-loss.in-lap-share (design §8, math §2.4; R62)', () => {
  it('declares its entries, measurement, reads and parents (P0 catalogue, entry-keys §3)', () => {
    const e = estimatorOf(IN_LAP_SHARE);
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(IN_LAP_SHARE).sort());
    expect(e.entries).toContain(SHARE_KEY);
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    expect([...e.reads].sort()).toEqual(CONDITIONS.map(LANE_LOSS).sort());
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
    const values = merged(shareCheck().values, { 'track:3': { [laneKey('green')]: pv(17_000, 300) } });
    const out = e.observe(e.measure(raceSlice({ uid: 's5', track: 'track:3', stops: routineStops(17_000, { share: 0.3 }) }), CTX), lookup(values), CTX);
    expect(Math.abs(normalObs(out, ref('track:3', SHARE_KEY)).value - 0.3)).toBeLessThan(0.005);
  });

  it('only routine stops enter (R41, R41a): a stop-go with another split leaves the share as it is', () => {
    const e = estimatorOf(IN_LAP_SHARE);
    const values = merged(shareCheck().values, { 'track:3': { [laneKey('green')]: pv(17_000, 300) } });
    const read = lookup(values);
    const stops = routineStops(17_000, { share: 0.3 });
    const plain = e.observe(e.measure(raceSlice({ uid: 's6', track: 'track:3', stops }), CTX), read, CTX);
    const withPenalty = e.observe(e.measure(raceSlice({ uid: 's6', track: 'track:3', stops: [...stops, { car: 4, lap: 8, laneMs: 30_000, share: 0.9, penaltyServed: true }] }), CTX), read, CTX);
    expect(withPenalty).toEqual(plain);
  });
});
