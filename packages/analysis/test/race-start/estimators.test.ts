// `race-start`'s entries and estimators (race model run5 revision §2.1, R82, R88; math §2.1, §3.1, §3.2, §4.2, §6.1;
// entry keys "Added by the run5 revision"; C31, C42, C62a, C86): `race-start.lap1` (block `race-start.lap1Ms` +
// `race-start.gridSlopeMs`: lap 1's extra time at slot 1 and per slot behind it, one regression), `race-start.lap2`
// (`race-start.lap2Ms`) and `race-start.driver` (`race-start.driverMs`: a driver role's own start against the field's
// lap 1 at its slot, lap 1 only). Laps 1 and 2 of a race's grid-slot starters, green, dry, no in- or out-lap, measured
// against the car's full learned prediction plus the race's own E and the driver role's race-day level at their session
// values (`levelReads`, R88); `lap1`/`lap2` learn on AI frames only; races only. Through `checkEstimator` (C86: the
// algebra, incremental = from scratch, the zero point, no data → the parent ± its spread, recovery of planted values),
// then the row's own tests. The planted numbers are the support's own; no research number is a correct output here.
import { describe, expect, it } from 'vitest';
import type { EntryKey, ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
import { createRng, defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { ALL_ENTRIES, RACE_START, RACE_START_ENTRIES, RACE_START_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import {
  AI_DRIVERS,
  aiDriverOf,
  BASE,
  CTX,
  DRIVER_DEFAULTS,
  DRIVER_PACE,
  DRIVER_PACE_ID,
  genSession,
  IDS,
  KEYS,
  LEVELS_ID,
  merged,
  noDataSlice,
  num,
  personOf,
  pick,
  ref,
  slotOf,
  START,
  startRace,
  startValues,
  statistics,
  simulateStart,
  TRACK_POPULATION,
  trackStartValues,
  UNIT,
  type RaceOptions,
} from './support.ts';

const SLOW = 300_000;

type AnyEstimator = Estimator<unknown>;
type Id = keyof typeof IDS;
const ALL_IDS: readonly Id[] = ['lap1', 'lap2', 'driver'];

const ESTIMATORS = (): AnyEstimator[] => [...(RACE_START_ESTIMATORS as readonly AnyEstimator[])];
const E = (id: Id): AnyEstimator => pick(ESTIMATORS(), IDS[id]);

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** A read that gives, for a session it names, that session's values first (`bySession`), else `values`. */
const sessionRead =
  (values: ProfileValues, bySession: Readonly<Record<string, ProfileValues>>): ReadValue =>
  (profile, key, session?: DeepReadonly<SessionRef>) =>
    (session !== undefined ? bySession[session.sessionUid]?.[profile]?.[key] : undefined) ?? values[profile]?.[key];

/** The values every test reads unless it says otherwise: the full prediction's values, `race-start`'s declared ones, the tracks' start at the planted truth. */
const VALUES = merged(startValues(), trackStartValues(['track:3']));

/** The estimate of `id`'s estimator over `slices` (measured, combined in order), reading `values` (or `read`) as prior and read values. */
const estimateOf = (id: Id, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES, read: ReadValue = lookup(values)): ProfileValues => {
  const e = E(id);
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), read, CTX);
};

/** `id`'s observation of one race, reading `values` (in a run: the snapshot's learned values and the levels' session values). */
const observeOf = (id: Id, slice: DeepReadonly<SessionSlice>, values: ProfileValues = VALUES) => {
  const e = E(id);
  return e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
};

/** A normal observation's value and sd, or `undefined`. */
const normalObs = (obs: ReturnType<typeof observeOf>, r: string): { value: number; sd: number } | undefined => {
  const o = obs[r as keyof typeof obs];
  if (o === undefined) return undefined;
  if (o.kind !== 'normal') throw new Error(`${r}: not a normal observation`);
  return { value: o.value, sd: Math.sqrt(o.variance) };
};
const must = (obs: ReturnType<typeof observeOf>, r: string): { value: number; sd: number } => {
  const o = normalObs(obs, r);
  if (o === undefined) throw new Error(`${r}: no observation`);
  return o;
};

/** A value's number and spreads (what learning moves). */
const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value.known ? v.value.value : null, total: v.total, own: v.own });

/** Every value of `a` equals `b`'s, for every profile either holds: numbers to `ms` absolute, spreads to `rel` relative. */
const sameValues = (a: ProfileValues, b: ProfileValues, ms = 1e-6, rel = 1e-9): void => {
  const profiles = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  expect(profiles.length).toBeGreaterThan(0);
  for (const p of profiles) {
    const keys = [...new Set([...Object.keys(a[p] ?? {}), ...Object.keys(b[p] ?? {})])];
    for (const k of keys) {
      const x = core(a[p]?.[k]);
      const y = core(b[p]?.[k]);
      expect(x === undefined, `${p} ${k}: present in one estimate only`).toBe(y === undefined);
      if (x === undefined || y === undefined) continue;
      if (x.value === null || y.value === null) expect(x.value, `${p} ${k}`).toBe(y.value);
      else expect(Math.abs(x.value - y.value), `${p} ${k}: ${x.value} vs ${y.value}`).toBeLessThanOrEqual(ms);
      expect(Math.abs(x.total - y.total), `${p} ${k} total: ${x.total} vs ${y.total}`).toBeLessThanOrEqual(rel * Math.max(1, x.total, y.total) + ms * 1e-3);
    }
  }
};

/** Three races of three rounds on track 3 (T 90 s, E at 0), seed `seed`, each with `o`. */
const races = (seed: number, o: Partial<RaceOptions> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  return [1, 2, 3].map((i) => startRace({ ref: `r${i}-${seed}`, round: `round-${i}`, rng, ...o }));
};

/** Each estimator's estimate over `a` and over `b` are the same (the disturbance in one of them teaches nothing). */
const teachesNothing = (a: readonly DeepReadonly<SessionSlice>[], b: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES): void => {
  expect(ESTIMATORS().length).toBe(3);
  for (const id of ALL_IDS) sameValues(estimateOf(id, a, values), estimateOf(id, b, values), 1, 1e-3);
};

// ---------------------------------------------------------------------------------------------------------------------

describe('race-start entries: the catalogue (run5 revision §2.1; entry keys "Added by the run5 revision")', () => {
  const entry = (key: EntryKey) => {
    const e = ALL_ENTRIES.find((x) => x.key === key);
    expect(e, key).toBeDefined();
    expect(RACE_START_ENTRIES.find((x) => x.key === key), `${key} in RACE_START_ENTRIES`).toBeDefined();
    return e!;
  };
  const declared = (key: EntryKey) => {
    const d = entry(key).declared;
    if (!('value' in d) || !d.value.known) throw new Error(`${key}: no declared value`);
    return { value: d.value.value, spread: d.spread };
  };

  it('the unit id is race-start and every entry is its own, teaching races', () => {
    expect(RACE_START).toBe(UNIT);
    for (const key of Object.values(KEYS)) {
      const e = entry(key);
      expect(e.owner, key).toBe(UNIT);
      expect(e.teaches, key).toEqual(['race']);
    }
  });

  it('race-start.lap1Ms: each track, ms, [−3000, 15000], kind 1, 1500 ± 3000, estimator race-start.lap1', () => {
    const e = entry(KEYS.lap1);
    expect([e.type, e.scope, e.unit, e.range, e.kind, e.estimator, e.between]).toEqual(['track', 'each', 'ms', [-3000, 15000], 1, IDS.lap1, true]);
    expect(declared(KEYS.lap1)).toEqual({ value: 1500, spread: 3000 });
  });

  it('race-start.gridSlopeMs: the track population’s, msPerSlot, [0, 1500], kind 2 in lap1Ms’s term, 384 ± 200, estimator race-start.lap1', () => {
    const e = entry(KEYS.slope);
    expect([e.type, e.scope, e.holder, e.unit, e.range, e.kind, e.in, e.estimator]).toEqual(['track', 'population', TRACK_POPULATION, 'msPerSlot', [0, 1500], 2, KEYS.lap1, IDS.lap1]);
    expect(declared(KEYS.slope)).toEqual({ value: 384, spread: 200 });
  });

  it('race-start.lap2Ms: each track, ms, [−3000, 10000], kind 1, 1500 ± 3000, estimator race-start.lap2', () => {
    const e = entry(KEYS.lap2);
    expect([e.type, e.scope, e.unit, e.range, e.kind, e.estimator, e.between]).toEqual(['track', 'each', 'ms', [-3000, 10000], 1, IDS.lap2, true]);
    expect(declared(KEYS.lap2)).toEqual({ value: 1500, spread: 3000 });
  });

  it('race-start.driverMs: each driver, both frames, ms, [−5000, 5000], kind 1, 0 ± 2500 (neutral: the range / 4), estimator race-start.driver', () => {
    const e = entry(KEYS.driver);
    expect([e.type, e.scope, e.frames, e.unit, e.range, e.kind, e.estimator, e.between]).toEqual(['driver', 'each', 'both', 'ms', [-5000, 5000], 1, IDS.driver, true]);
    expect(declared(KEYS.driver)).toEqual({ value: 0, spread: 2500 });
  });

  it('the kind-1 entries carry their generated level spreads; the slope (kind 2) none', () => {
    for (const key of [KEYS.lap1, KEYS.lap2, KEYS.driver]) {
      for (const g of [`${key}.tauRound`, `${key}.tauSession`, `${key}.tauBetween`]) expect(ALL_ENTRIES.some((x) => x.key === g), g).toBe(true);
    }
    expect(ALL_ENTRIES.some((x) => x.key === `${KEYS.slope}.tauRound`)).toBe(false);
  });

  it('the zero point ai-start-0 names race-start.driverMs (now declared)', () => {
    const z = ZERO_POINTS.find((x) => x.id === 'ai-start-0');
    expect(z?.key).toBe(KEYS.driver);
    entry(KEYS.driver);
  });
});

describe('race-start estimators: the declaration (R82; chain order §2.1; R88)', () => {
  it('exactly race-start.lap1, .lap2, .driver in chain order: unit race-start, isolatedBy stated, entries the catalogue’s', () => {
    expect(ESTIMATORS().map((e) => e.id)).toEqual([IDS.lap1, IDS.lap2, IDS.driver]);
    for (const id of ALL_IDS) {
      const e = E(id);
      expect(e.unit).toBe(UNIT);
      expect(e.version).toBeGreaterThanOrEqual(1);
      expect(e.isolatedBy.trim()).not.toBe('');
      const catalogue = ALL_ENTRIES.filter((d) => d.estimator === IDS[id] && !d.key.includes('#')).map((d) => d.key);
      expect([...e.entries].sort(), id).toEqual([...catalogue].sort());
      expect(() => defineEstimator(UNIT, e)).not.toThrow();
    }
  });

  it('race-start.lap1 is a block of lap1Ms and gridSlopeMs (one regression on the same laps), its reason stated', () => {
    const e = E('lap1');
    expect(e.entries).toEqual(expect.arrayContaining([KEYS.lap1, KEYS.slope]));
    expect((e.blockBecause ?? '').trim()).not.toBe('');
    expect(E('lap2').entries).toContain(KEYS.lap2);
    expect(E('driver').entries).toContain(KEYS.driver);
  });

  it('parents: each track toward the track population’s same key, the population a root; the slope a root on the track population; an AI driver toward ai-start-0, a person toward driver defaults’', () => {
    expect(E('lap1').parents[KEYS.lap1]).toEqual({ track: { profile: TRACK_POPULATION, key: KEYS.lap1 }, trackPopulation: null });
    expect(E('lap1').parents[KEYS.slope]).toEqual({ trackPopulation: null });
    expect(E('lap2').parents[KEYS.lap2]).toEqual({ track: { profile: TRACK_POPULATION, key: KEYS.lap2 }, trackPopulation: null });
    const d = E('driver').parents[KEYS.driver];
    expect(d?.aiDriver).toEqual({ zeroPoint: 'ai-start-0' });
    expect(d?.person).toEqual({ profile: DRIVER_DEFAULTS, key: KEYS.driver });
    expect(d?.aiPopulation ?? null).toBeNull();
    expect(d?.driverDefaults ?? null).toBeNull();
  });

  it('after every estimator the full prediction holds (R46), measured against the race’s own E and the driver role’s race-day level (levelReads, R88)', () => {
    const required = ['session-levels.levels', 'car-pace.offset', 'driver-pace.offset', 'driver-pace.race-mode', 'driver-pace.difficulty-slope', 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.loss-scale', 'tyre-warmup.lap-1', 'tyre-warmup.lap-2', 'track-evolution.fuel-evolution'];
    const upstream = ['session-levels.', 'car-pace.', 'driver-pace.', 'tyre-pace.', 'tyre-warmup.', 'track-evolution.', 'fuel.', 'race-start.'];
    for (const id of ALL_IDS) {
      const e = E(id);
      for (const r of required) expect(e.reads, `${id} reads ${r}`).toContain(r);
      for (const r of e.reads) expect(upstream.some((u) => r.startsWith(u)), `${id}: ${r} is no estimator the prediction holds`).toBe(true);
      expect(e.levelReads ?? [], id).toEqual(expect.arrayContaining([LEVELS_ID, DRIVER_PACE_ID]));
      expect(e.levelsAt, id).toBeUndefined();
    }
    // lap 2 after lap 1; the driver after both, reading the race's lap-1 value
    expect(E('lap1').reads).not.toContain(IDS.lap2);
    expect(E('lap1').reads).not.toContain(IDS.driver);
    expect(E('lap2').reads).not.toContain(IDS.driver);
    expect(E('driver').reads).toEqual(expect.arrayContaining([IDS.lap1]));
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('race-start estimators: checkEstimator (C86)', () => {
  for (const id of ALL_IDS) {
    it(
      `${IDS[id]} passes checkEstimator, recovering its planted values and each race's own value (θ_s)`,
      () => {
        const e = E(id);
        checkEstimator(e, {
          gen: statistics(e, genSession(id)),
          simulate: simulateStart(id),
          noData: (profile: ProfileId) => e.measure(noDataSlice(profile), CTX),
          values: merged(startValues(), trackStartValues([])),
          entries: ALL_ENTRIES,
          zeroPoints: ZERO_POINTS,
          draws: 60,
          runs: 30,
        });
      },
      SLOW,
    );
  }
});

// ---------------------------------------------------------------------------------------------------------------------

describe('race-start estimators: what a race shows (R82)', () => {
  it('observe gives the track’s lap 1 at slot 1 and its lap 2 near what the race planted; the slope comes back from the races', () => {
    const slice = startRace({ ref: 'obs', rng: createRng(5) });
    const l1 = must(observeOf('lap1', slice), ref('track:3', KEYS.lap1));
    const l2 = must(observeOf('lap2', slice), ref('track:3', KEYS.lap2));
    expect(l1.sd).toBeLessThan(400);
    expect(Math.abs(l1.value - START.lap1Ms), `lap 1 ${l1.value}`).toBeLessThanOrEqual(3 * l1.sd);
    expect(Math.abs(l2.value - START.lap2Ms), `lap 2 ${l2.value}`).toBeLessThanOrEqual(3 * l2.sd);
    const out = estimateOf('lap1', races(6));
    const slope = out[TRACK_POPULATION]?.[KEYS.slope];
    expect(Math.abs(num(slope) - START.gridSlopeMs), `slope ${num(slope)}`).toBeLessThanOrEqual(2 * (slope?.total ?? 0));
    expect(slope!.total).toBeLessThan(150);
  });

  it('the slope is the extra time per slot: a slope of 600 ms planted gives a larger slope and the same lap 1 at slot 1', () => {
    const usual = estimateOf('lap1', races(7));
    const steep = estimateOf('lap1', races(7, { start: { ...START, gridSlopeMs: 600 } }));
    expect(num(steep[TRACK_POPULATION]?.[KEYS.slope]) - num(usual[TRACK_POPULATION]?.[KEYS.slope])).toBeGreaterThan(200);
    expect(Math.abs(num(steep['track:3']?.[KEYS.lap1]) - num(usual['track:3']?.[KEYS.lap1]))).toBeLessThan(300);
  });

  it('each car’s own start comes back on lap 1: driver i planted at 400 · (i − 4.5) ms, its observation within 3 sd', () => {
    const own = (c: number) => 400 * (c - 4.5);
    const obs = observeOf('driver', startRace({ ref: 'own', rng: createRng(8), driverMs: own }));
    for (let c = 0; c < 10; c++) {
      const o = must(obs, ref(aiDriverOf(c), KEYS.driver));
      expect(Math.abs(o.value - own(c)), `car ${c} (slot ${slotOf(c)}): ${o.value}`).toBeLessThanOrEqual(3 * o.sd + 50);
    }
  });

  it('driverMs acts on lap 1 only: 2 s more on car 6’s lap 2 leaves its own start as it was', () => {
    const usual = must(observeOf('driver', startRace({ ref: 'l2', rng: createRng(9) })), ref(aiDriverOf(6), KEYS.driver));
    const lap2 = must(observeOf('driver', startRace({ ref: 'l2', rng: createRng(9), extraMs: (c, l) => (c === 6 && l === 2 ? 2_000 : 0) })), ref(aiDriverOf(6), KEYS.driver));
    expect(Math.abs(lap2.value - usual.value)).toBeLessThanOrEqual(1);
  });

  it('a start incident is no mistake to filter (none detectable on laps 1–2): 8 s more on car 3’s lap 1 stays in its own start', () => {
    const usual = must(observeOf('driver', startRace({ ref: 'inc', rng: createRng(10) })), ref(aiDriverOf(3), KEYS.driver));
    const incident = must(observeOf('driver', startRace({ ref: 'inc', rng: createRng(10), extraMs: (c, l) => (c === 3 && l === 1 ? 8_000 : 0) })), ref(aiDriverOf(3), KEYS.driver));
    expect(incident.value - usual.value).toBeGreaterThan(6_000);
  });
});

describe('race-start estimators: measured against the race’s own levels (R88)', () => {
  it('the field 0.5 % slow in the race (T’s session value 90.45 s) is no start; read at T 90 s instead, lap 1 and lap 2 rise by about 450 ms', () => {
    const tS = 90_000 * 1.005;
    const slice = startRace({ ref: 'e', rng: createRng(11), tMs: tS });
    const right = merged(startValues({ tracks: [{ track: 'track:3', tMs: tS }] }), trackStartValues(['track:3']));
    for (const [id, key, planted] of [['lap1', KEYS.lap1, START.lap1Ms], ['lap2', KEYS.lap2, START.lap2Ms]] as const) {
      const r = must(observeOf(id, slice, right), ref('track:3', key));
      const s = must(observeOf(id, slice, VALUES), ref('track:3', key));
      expect(Math.abs(r.value - planted), `${id} at E's session value: ${r.value}`).toBeLessThanOrEqual(3 * r.sd);
      expect(s.value - r.value, `${id}: ${s.value} vs ${r.value}`).toBeGreaterThan(300);
    }
  });

  it('estimate reads each race’s own E: two races at T 90 s and 90.9 s, the learned T 90 s; lap 1 comes back with the races’ session values, not with the learned value alone', () => {
    const rng = createRng(12);
    const a = startRace({ ref: 'ea', round: 'ra', rng, tMs: 90_000 });
    const b = startRace({ ref: 'eb', round: 'rb', rng, tMs: 90_900 });
    const bySession = { eb: { 'track:3': { [BASE]: pv(90_900, 50) } } };
    const right = estimateOf('lap1', [a, b], VALUES, sessionRead(VALUES, bySession));
    const blind = estimateOf('lap1', [a, b], VALUES);
    const r = right['track:3']?.[KEYS.lap1];
    expect(Math.abs(num(r) - START.lap1Ms), `lap 1 ${num(r)}`).toBeLessThanOrEqual(2 * (r?.total ?? 0));
    expect(num(blind['track:3']?.[KEYS.lap1]) - num(r)).toBeGreaterThan(150);
  });

  it('a driver role’s race day is no start: car 4 0.5 % slow on every lap, read at its race-day session value, keeps its own start at 0; read at its learned pace, its start rises', () => {
    const day = (c: number) => (c === 4 ? 0.005 : 0);
    const slice = startRace({ ref: 'day', rng: createRng(13), dayPct: day });
    const atDay = merged(VALUES, { [aiDriverOf(4)]: { [DRIVER_PACE]: pv(0.005, 0.0005) } });
    const right = must(observeOf('driver', slice, atDay), ref(aiDriverOf(4), KEYS.driver));
    const stale = must(observeOf('driver', slice, VALUES), ref(aiDriverOf(4), KEYS.driver));
    expect(Math.abs(right.value), `at the race-day value: ${right.value}`).toBeLessThanOrEqual(3 * right.sd + 50);
    expect(stale.value - right.value).toBeGreaterThan(300);
    // the track's lap 1 measured against every car's race-day level: car 4's day moves it little
    const l1Right = must(observeOf('lap1', slice, atDay), ref('track:3', KEYS.lap1));
    expect(Math.abs(l1Right.value - START.lap1Ms)).toBeLessThanOrEqual(3 * l1Right.sd);
  });

  it('every learned value of the full prediction is subtracted (R46): the cars’ offsets, the drivers’ push pace and race mode, held as learned values, give the same start as a field at 0', () => {
    const carOffset = (c: ProfileId) => 0.001 * Number(c.slice('car:'.length));
    const pace = (c: number) => 0.0006 * (c - 4.5);
    const mode = (c: number) => 0.02 + 0.001 * (c % 3);
    const slice = startRace({ ref: 'net', rng: createRng(14), carOffset, driverPace: pace, raceMode: mode });
    const values = merged(
      startValues({ carOffset, driverPace: (d) => pace(Number(d.slice('driver:ai:'.length)) - 1), raceMode: (d) => mode(Number(d.slice('driver:ai:'.length)) - 1) }),
      trackStartValues(['track:3']),
    );
    const l1 = must(observeOf('lap1', slice, values), ref('track:3', KEYS.lap1));
    const l2 = must(observeOf('lap2', slice, values), ref('track:3', KEYS.lap2));
    expect(Math.abs(l1.value - START.lap1Ms)).toBeLessThanOrEqual(3 * l1.sd);
    expect(Math.abs(l2.value - START.lap2Ms)).toBeLessThanOrEqual(3 * l2.sd);
    for (let c = 0; c < 10; c++) {
      const d = must(observeOf('driver', slice, values), ref(aiDriverOf(c), KEYS.driver));
      expect(Math.abs(d.value), `car ${c}: ${d.value}`).toBeLessThanOrEqual(3 * d.sd + 50);
    }
  });
});

describe('race-start estimators: which laps teach (R82: grid-slot starters, laps 1–2, green, dry, no in- or out-lap)', () => {
  it('a lap after lap 2 never enters: 3 s more on every lap 3 to 5 moves no value', () => {
    teachesNothing(races(20, { extraMs: (_c, l) => (l >= 3 ? 3_000 : 0) }), races(20));
  });

  it('a pit-lane starter teaches neither the slope nor its own start (nor laps 1–2): 25 s more on its lap 1, 3 s on its lap 2 move no value; it has no driverMs observation', () => {
    const pitLane = [2];
    teachesNothing(races(21, { pitLane, extraMs: (c, l) => (c === 2 ? (l === 1 ? 25_000 : l === 2 ? 3_000 : 0) : 0) }), races(21, { pitLane }));
    const obs = observeOf('driver', startRace({ ref: 'pl', rng: createRng(22), pitLane }));
    expect(normalObs(obs, ref(aiDriverOf(2), KEYS.driver))).toBeUndefined();
    expect(normalObs(obs, ref(aiDriverOf(3), KEYS.driver))).toBeDefined();
  });

  it('a neutralised lap 1 or 2 never enters: the SC on laps 1–2, 10 s more on them, moves no value', () => {
    teachesNothing(races(23, { scLaps: [1, 2], extraMs: (_c, l) => (l <= 2 ? 10_000 : 0) }), races(23, { scLaps: [1, 2] }));
  });

  it('a wet race teaches nothing (R31: wet pace deferred): rain from the start, 4 s more on laps 1–2, moves no value', () => {
    teachesNothing(races(24, { rain: true, extraMs: (_c, l) => (l <= 2 ? 4_000 : 0) }), races(24, { rain: true }));
  });

  it('an in-lap or an out-lap never enters: stops after lap 1 (lap 1 the in-lap, lap 2 the out-lap) and after lap 2 (lap 2 the in-lap), 20 s more on those laps, move no value', () => {
    const pitAfter = (c: number) => (c === 1 ? 1 : c === 7 ? 2 : undefined);
    const extra = (c: number, l: number) => ((c === 1 && l <= 2) || (c === 7 && l === 2) ? 20_000 : 0);
    teachesNothing(races(25, { pitAfter, extraMs: extra }), races(25, { pitAfter }));
  });

  it('races only: a practice’s laps 1–2 (no grid facts) teach nothing', () => {
    const base = races(26);
    const p = (extra: number) => startRace({ ref: 'prac', kind: 'practice', rng: createRng(27), extraMs: (_c, l) => (l <= 2 ? extra : 0) });
    teachesNothing([...base, p(5_000)], [...base, p(0)]);
  });

  it('lap 1 and lap 2 learn on AI frames only: a person’s 3 s more on laps 1–2 moves neither track value nor the slope', () => {
    const human = [5];
    const values = merged(startValues({ persons: [personOf(5)] }), trackStartValues(['track:3']));
    const a = races(28, { human, extraMs: (c, l) => (c === 5 && l <= 2 ? 3_000 : 0) });
    const b = races(28, { human });
    for (const id of ['lap1', 'lap2'] as const) sameValues(estimateOf(id, a, values), estimateOf(id, b, values), 1, 1e-3);
  });

  it('a person’s own start is measured as an AI driver’s: 3 s more on their lap 1 shows in their driverMs observation', () => {
    const human = [5];
    const values = merged(startValues({ persons: [personOf(5)] }), trackStartValues(['track:3']));
    const obs = observeOf('driver', startRace({ ref: 'p', rng: createRng(29), human, driverMs: (c) => (c === 5 ? 3_000 : 0) }), values);
    const o = must(obs, ref(personOf(5), KEYS.driver));
    expect(Math.abs(o.value - 3_000), `${o.value}`).toBeLessThanOrEqual(3 * o.sd + 50);
  });

  it('a race of persons only teaches the track nothing; each person’s start is read against the track’s lap 1 at its slot (its value for the race)', () => {
    const human = Array.from({ length: 10 }, (_, c) => c);
    const persons = human.map(personOf);
    const values = merged(startValues({ persons }), trackStartValues(['track:3']));
    const own = (c: number) => 300 * (c - 4.5);
    const all = (extra: number) => races(30, { human, driverMs: own, extraMs: (_c, l) => (l <= 2 ? extra : 0) });
    for (const id of ['lap1', 'lap2'] as const) sameValues(estimateOf(id, all(2_000), values), estimateOf(id, all(0), values), 1, 1e-3);
    const obs = observeOf('driver', all(0)[0]!, values);
    for (const c of human) {
      const o = must(obs, ref(personOf(c), KEYS.driver));
      expect(Math.abs(o.value - own(c)), `person ${c}: ${o.value}`).toBeLessThanOrEqual(3 * o.sd + 50);
    }
    expect(AI_DRIVERS.every((d) => normalObs(obs, ref(d, KEYS.driver)) === undefined)).toBe(true);
  });
});
