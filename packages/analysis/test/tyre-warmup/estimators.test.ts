// `tyre-warmup`'s estimators (race model Plan 2 E10; math §3.2, §7.1; design §4, §8; entry keys §1, §3; R31, R38, R40,
// R44, R57, R60, R61, R63; C8, C26, C31, C62a, C86): `tyre-warmup.lap-1` → `tyre-warmup.lap1` and `tyre-warmup.lap-2`
// → `tyre-warmup.lap2`, kind 1, the field's level per compound: a set's first two laps against the field's level E
// (its session value, `levelReads`: `session-levels.levels`), every learned value of the lap formula subtracted (R44);
// after a stop only the out-lap from the first mini-sector boundary after pit exit (design §8). Through
// `checkEstimator` (its observe properties included), then the row's own tests. The held-out checks by role (handoff
// §7a: AI and human laps apart) are the supervisor's batched data checks, not these tests.
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
import { createRng, defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, TYRE_WARMUP_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import {
  ALLOCATION,
  BASE,
  CODE,
  CTX,
  docParents,
  EXIT_SEGMENT,
  genSession,
  IDS,
  INTER,
  KEYS,
  LAPS,
  LEVELS_ID,
  merged,
  noDataSlice,
  num,
  OPTIONAL_READS,
  personOf,
  pick,
  pitLapOf,
  REQUIRED_READS,
  ref,
  SLICKS,
  simulateWarm,
  statistics,
  tyreOf,
  WARM,
  warmSession,
  warmValues,
  WET,
  type Code,
  type Lap,
  type SessionOptions,
} from './support.ts';

const SLOW = 300_000;

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = (): AnyEstimator[] => [...(TYRE_WARMUP_ESTIMATORS as readonly AnyEstimator[])];
const E = (lap: Lap): AnyEstimator => pick(ESTIMATORS(), IDS[lap]);

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const VALUES = warmValues();

/** The estimate of `lap`'s estimator over `slices` (measured, combined in order), reading `values` as prior and read values. */
const estimateOf = (lap: Lap, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES): ProfileValues => {
  const e = E(lap);
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

/** `lap`'s observation of one session, reading `values` (in a run: the snapshot's learned values and E's session value). */
const observeOf = (lap: Lap, slice: DeepReadonly<SessionSlice>, values: ProfileValues = VALUES) => {
  const e = E(lap);
  return e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
};

/** A compound's value of `lap` in an estimate. */
const valueIn = (out: ProfileValues, code: Code, lap: Lap): number => num(out[tyreOf(code)]?.[KEYS[lap]]);

/** A value's number and spreads (what learning moves). */
const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value.known ? v.value.value : null, total: v.total, own: v.own });

/**
 * Every value of `a` equals `b`'s, for every profile either holds (the compounds, the inter and wet, the population):
 * numbers to `ms` absolute, spreads to `rel` relative (whole-ms lap times allow rounding only).
 */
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

/** A set's age on lap `l` of car `car` (0: the set's first lap, the out-lap after the stop). */
const ageOf = (car: number, l: number): number => (l <= pitLapOf(car) ? l - 1 : l - pitLapOf(car) - 1);

/** Two practices and a race of round r1 on track 3 (T 90 s, E at 0), seed `seed`, each with `o`. */
const sessions = (seed: number, o: Partial<SessionOptions> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  return [
    warmSession({ ref: `p1-${seed}`, round: 'r1', kind: 'practice', rng, ...o }),
    warmSession({ ref: `p2-${seed}`, round: 'r1', kind: 'practice', rng, ...o }),
    warmSession({ ref: `r-${seed}`, round: 'r1', kind: 'race', rng, ...o }),
  ];
};

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: the declaration (P0 catalogue; entry keys §1, §3; design §8)', () => {
  it('holds exactly tyre-warmup.lap-1 and tyre-warmup.lap-2: unit tyre-warmup, version bumped past 1 (run5 D16: race lap 2 no longer teaches), isolatedBy stated, entries the catalogue’s', () => {
    expect(ESTIMATORS().map((e) => e.id).sort()).toEqual([IDS.lap1, IDS.lap2].sort());
    for (const lap of LAPS) {
      const e = E(lap);
      expect(e.unit).toBe('tyre-warmup');
      expect(e.version).toBeGreaterThan(1);
      expect(e.isolatedBy.trim()).not.toBe('');
      expect(e.entries).toContain(KEYS[lap]);
      const catalogue = ALL_ENTRIES.filter((d) => d.estimator === IDS[lap] && !d.key.includes('#')).map((d) => d.key);
      expect([...e.entries].sort(), lap).toEqual([...catalogue].sort());
      expect(() => defineEstimator('tyre-warmup', e)).not.toThrow();
    }
  });

  it('parents exactly entry-keys §3: each slick toward the tyre population’s same key, the inter, the wet and the population roots', () => {
    for (const lap of LAPS) {
      const e = E(lap);
      expect(e.parents[KEYS[lap]]).toEqual({ slick: { profile: 'tyre:population', key: KEYS[lap] }, inter: null, wet: null, tyrePopulation: null });
      const doc = docParents(IDS[lap]);
      for (const k of e.entries) expect(e.parents[k], k).toEqual(doc[k]);
    }
  });

  it('reads every pace estimator above it and driver-pace.race-mode; levelReads session-levels.levels (E’s session value, R40)', () => {
    for (const lap of LAPS) {
      const e = E(lap);
      for (const id of REQUIRED_READS) expect(e.reads, `${lap} reads ${id}`).toContain(id);
      for (const id of e.reads) expect([...REQUIRED_READS, ...OPTIONAL_READS], `${lap}: ${id} is no pace estimator above it`).toContain(id);
      expect(e.reads).not.toContain(IDS.lap1 === e.id ? IDS.lap2 : IDS.lap1);
      expect(e.levelReads ?? []).toEqual([LEVELS_ID]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: checkEstimator (C86; M8 observe properties)', () => {
  for (const lap of LAPS) {
    it(
      `${IDS[lap]} passes checkEstimator, recovering each slick's planted ${KEYS[lap]} and each session's own value (θ_s)`,
      () => {
        const e = E(lap);
        checkEstimator(e, {
          gen: statistics(e, genSession),
          simulate: simulateWarm(lap),
          noData: (profile: ProfileId) => e.measure(noDataSlice(profile), CTX),
          values: VALUES,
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

describe('tyre-warmup estimators: kind 1, observed against E (R38, R40; math §3.2)', () => {
  const practice = (tMs: number, seed = 5) => warmSession({ ref: `obs-${tMs}`, kind: 'practice', tMs, rng: createRng(seed) });

  it('observe gives each slick’s own value of its entry in a practice and in a race, in ms, near what the session planted', () => {
    for (const kind of ['practice', 'race'] as const) {
      const slice = warmSession({ ref: `obs-${kind}`, kind, rng: createRng(6) });
      for (const lap of LAPS) {
        const obs = observeOf(lap, slice);
        for (const code of SLICKS) {
          const o = obs[ref(tyreOf(code), KEYS[lap])];
          expect(o, `${kind} ${lap} ${code}`).toBeDefined();
          if (o === undefined || o.kind !== 'normal') throw new Error(`${kind} ${lap} ${code}: no normal observation`);
          const sd = Math.sqrt(o.variance);
          expect(sd, `${kind} ${lap} ${code}: sd ${sd}`).toBeLessThan(400);
          expect(Math.abs(o.value - (WARM[code]?.[lap === 'lap1' ? 0 : 1] ?? 0)), `${kind} ${lap} ${code}: ${o.value}`).toBeLessThanOrEqual(3 * sd);
        }
      }
    }
  });

  it('laps 1–2 read E’s session value: the field 0.5 % slow (T’s session value 90.45 s) is no warm-up; read at T 90 s instead, every observation rises by about 450 ms', () => {
    const tS = 90_000 * 1.005;
    const slice = practice(tS);
    const atSession = merged(VALUES, { 'track:3': { ...VALUES['track:3'], [BASE]: { ...(VALUES['track:3']?.[BASE] as ProfileValue), value: { known: true, value: tS, at: 0 } } } });
    for (const lap of LAPS) {
      const right = observeOf(lap, slice, atSession);
      const learnedOnly = observeOf(lap, slice, VALUES);
      for (const code of SLICKS) {
        const r = right[ref(tyreOf(code), KEYS[lap])];
        const w = learnedOnly[ref(tyreOf(code), KEYS[lap])];
        if (r?.kind !== 'normal' || w?.kind !== 'normal') throw new Error(`${lap} ${code}: no normal observation`);
        expect(Math.abs(r.value - (WARM[code]?.[lap === 'lap1' ? 0 : 1] ?? 0)), `${lap} ${code} at E's session value: ${r.value}`).toBeLessThanOrEqual(3 * Math.sqrt(r.variance));
        const rise = w.value - r.value;
        expect(rise, `${lap} ${code}: rise ${rise}`).toBeGreaterThan(0.8 * 450);
        expect(rise, `${lap} ${code}: rise ${rise}`).toBeLessThan(1.15 * 450);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: which laps teach (design §8; the warm-up window)', () => {
  const base = sessions(21);

  it('the out-lap part inside the stretch never enters: up to 50 s more in the pit lane before the first boundary after pit exit moves no value', () => {
    const slowLane = sessions(21, { laneExtraMs: (car) => 5_000 * (car + 1) });
    for (const lap of LAPS) sameValues(estimateOf(lap, slowLane), estimateOf(lap, base), 1, 1e-3);
  });

  it('the out-lap part outside the stretch enters lap 1: 1.5 s more there raises every slick’s lap 1, not its lap 2', () => {
    const slowOut = sessions(21, { extraMs: (car, l) => (l === pitLapOf(car) + 1 ? 1_500 : 0) });
    for (const code of SLICKS) {
      expect(valueIn(estimateOf('lap1', slowOut), code, 'lap1') - valueIn(estimateOf('lap1', base), code, 'lap1'), `${code}`).toBeGreaterThan(450);
      expect(Math.abs(valueIn(estimateOf('lap2', slowOut), code, 'lap2') - valueIn(estimateOf('lap2', base), code, 'lap2')), `${code}`).toBeLessThan(1);
    }
  });

  it('a set’s second lap is the lap after its first: 1 s more on every set’s second lap raises lap 2, not lap 1', () => {
    const slowSecond = sessions(21, { extraMs: (car, l) => (ageOf(car, l) === 1 ? 1_000 : 0) });
    for (const code of SLICKS) {
      expect(valueIn(estimateOf('lap2', slowSecond), code, 'lap2') - valueIn(estimateOf('lap2', base), code, 'lap2'), `${code}`).toBeGreaterThan(500);
      expect(Math.abs(valueIn(estimateOf('lap1', slowSecond), code, 'lap1') - valueIn(estimateOf('lap1', base), code, 'lap1')), `${code}`).toBeLessThan(1);
    }
  });

  it('the in-lap never enters: 3 s more on every in-lap moves no value', () => {
    const slowIn = sessions(21, { extraMs: (car, l) => (l === pitLapOf(car) ? 3_000 : 0) });
    for (const lap of LAPS) sameValues(estimateOf(lap, slowIn), estimateOf(lap, base), 1, 1e-3);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: which sessions teach (R31, R57; design §4; the catalogue’s teaches)', () => {
  const base = sessions(31);
  const wild = { warm: (c: Code): readonly [number, number] => [-5 * (WARM[c]?.[0] ?? 0), 3_000] };

  it('only dry laps (R31) and the inter and wet never move (R57): a rained-on practice, cars on inters and wets, leaves every value as it was', () => {
    const wet = warmSession({ ref: 'wet', round: 'r1', kind: 'practice', rng: createRng(32), rain: true, code: (car, stint) => (stint === 0 ? CODE.inter : car % 2 === 0 ? CODE.wet : CODE.inter), ...wild });
    for (const lap of LAPS) {
      const out = estimateOf(lap, [...base, wet]);
      sameValues(out, estimateOf(lap, base));
      for (const p of [INTER, WET]) {
        const v = out[p]?.[KEYS[lap]];
        if (v !== undefined) expect(num(v), `${p} ${lap}`).toBe(0);
      }
    }
  });

  it('qualifying teaches no warm-up (teaches: practice, race): a qualifying added leaves every value as it was', () => {
    const q = warmSession({ ref: 'q', round: 'r1', kind: 'qualifying', rng: createRng(33), ...wild });
    for (const lap of LAPS) sameValues(estimateOf(lap, [...base, q]), estimateOf(lap, base));
  });

  it('equal-car sessions teach driver values only (design §4): an equal-car practice added leaves every value as it was', () => {
    const equal = warmSession({ ref: 'equal', round: 'r1', kind: 'practice', rng: createRng(34), equalCars: true, ...wild });
    for (const lap of LAPS) sameValues(estimateOf(lap, [...base, equal]), estimateOf(lap, base));
  });

  it('a person’s laps move no warm-up value (the cut: human laps never move a shared value, R60): 3 s more on their sets’ first two laps changes nothing', () => {
    const human = [2, 5];
    const values = warmValues({ persons: human.map(personOf) });
    const slow = sessions(35, { human, extraMs: (car, l) => (human.includes(car) && ageOf(car, l) < 2 ? 3_000 : 0) });
    const usual = sessions(35, { human });
    for (const lap of LAPS) sameValues(estimateOf(lap, slow, values), estimateOf(lap, usual, values));
  });

  it('a practice alone and a race alone each teach: each slick moves from its prior 0 toward what it planted', () => {
    for (const kind of ['practice', 'race'] as const) {
      const out = { lap1: estimateOf('lap1', [warmSession({ ref: `alone-${kind}`, kind, rng: createRng(36) })]), lap2: estimateOf('lap2', [warmSession({ ref: `alone-${kind}`, kind, rng: createRng(36) })]) };
      expect(valueIn(out.lap1, CODE.C3, 'lap1'), kind).toBeGreaterThan(450);
      expect(valueIn(out.lap1, CODE.C5, 'lap1'), kind).toBeLessThan(valueIn(out.lap1, CODE.C3, 'lap1'));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: the race start and the garage (rulings Q3 b, Q5 a; design §8; C26)', () => {
  /** Two practices and a race of round r1 (seed `seed`), the race's laps with `raceExtra` added. */
  const withRace = (seed: number, raceExtra?: SessionOptions['extraMs']): DeepReadonly<SessionSlice>[] => {
    const rng = createRng(seed);
    return [
      warmSession({ ref: `p1-${seed}`, round: 'r1', kind: 'practice', rng }),
      warmSession({ ref: `p2-${seed}`, round: 'r1', kind: 'practice', rng }),
      warmSession({ ref: `r-${seed}`, round: 'r1', kind: 'race', rng, ...(raceExtra !== undefined && { extraMs: raceExtra }) }),
    ];
  };

  it('a race’s lap 1 teaches nothing (a standing start, not a tyre effect): a start loss of 2–4.7 s on every car’s lap 1 moves no value and no observation', () => {
    const start = withRace(51, (car, l) => (l === 1 ? 2_000 + 300 * car : 0));
    const usual = withRace(51);
    for (const lap of LAPS) {
      sameValues(estimateOf(lap, start), estimateOf(lap, usual), 1, 1e-3);
      const a = observeOf(lap, start[2]!);
      const b = observeOf(lap, usual[2]!);
      expect(Object.keys(a).sort(), lap).toEqual(Object.keys(b).sort());
      for (const [r, o] of Object.entries(a)) {
        const p = b[r as keyof typeof b];
        if (o.kind !== 'normal' || p?.kind !== 'normal') throw new Error(`${lap} ${r}: no normal observation`);
        expect(Math.abs(o.value - p.value), `${lap} ${r}`).toBeLessThanOrEqual(1);
      }
    }
  });

  // run5 revision §2.1 (R82): race laps 1 and 2 carry the standing start's term, never warm-up; lap 2 is dropped as lap 1
  it('a race’s lap 2 teaches nothing either (the standing start’s lap 2, R82): a start loss of 1–3.7 s on every car’s lap 2 moves no value and no observation', () => {
    const start = withRace(52, (car, l) => (l === 2 ? 1_000 + 300 * car : 0));
    const usual = withRace(52);
    for (const lap of LAPS) {
      sameValues(estimateOf(lap, start), estimateOf(lap, usual), 1, 1e-3);
      const a = observeOf(lap, start[2]!);
      const b = observeOf(lap, usual[2]!);
      expect(Object.keys(a).sort(), lap).toEqual(Object.keys(b).sort());
      for (const [r, o] of Object.entries(a)) {
        const p = b[r as keyof typeof b];
        if (o.kind !== 'normal' || p?.kind !== 'normal') throw new Error(`${lap} ${r}: no normal observation`);
        expect(Math.abs(o.value - p.value), `${lap} ${r}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('a race still teaches lap 2 from its later sets: 1 s more on the second lap after every stop raises each slick’s lap 2 in the race’s observation', () => {
    const after = withRace(53, (car, l) => (l === pitLapOf(car) + 2 ? 1_000 : 0));
    const usual = withRace(53);
    const a = observeOf('lap2', after[2]!);
    const b = observeOf('lap2', usual[2]!);
    for (const code of SLICKS) {
      const r = ref(tyreOf(code), KEYS.lap2);
      const x = a[r];
      const y = b[r];
      if (x?.kind !== 'normal' || y?.kind !== 'normal') throw new Error(`${code}: no normal observation of lap 2 in the race`);
      expect(x.value - y.value, `${code}`).toBeGreaterThan(700);
    }
  });

  it('a practice’s lap 2 still teaches (only a race’s standing start drops it): 1 s more on lap 2 of every car raises lap 2 in the practice’s observation', () => {
    const rng = createRng(54);
    const more = warmSession({ ref: 'p-more', kind: 'practice', rng, extraMs: (_car, l) => (l === 2 ? 1_000 : 0) });
    const usual = warmSession({ ref: 'p-usual', kind: 'practice', rng: createRng(54) });
    const a = observeOf('lap2', more);
    const b = observeOf('lap2', usual);
    let moved = 0;
    for (const code of SLICKS) {
      const x = a[ref(tyreOf(code), KEYS.lap2)];
      const y = b[ref(tyreOf(code), KEYS.lap2)];
      if (x?.kind === 'normal' && y?.kind === 'normal' && x.value - y.value > 300) moved++;
    }
    expect(moved).toBeGreaterThan(0);
  });

  /** On a garage out-lap (lap 1 of a practice) the first boundary after pit exit differs by car: segment 2 to 5. */
  const exitSegment = (car: number, l: number): number => (l === 1 ? 2 + (car % 4) : EXIT_SEGMENT);

  it('a garage out-lap in practice teaches only from the first boundary after pit exit: up to 40 s more out of the garage before it (the boundary by car) moves no value', () => {
    const slow = sessions(52, { exitSegment, garageExtraMs: (car) => 4_000 * (car + 1) });
    const usual = sessions(52, { exitSegment });
    for (const lap of LAPS) sameValues(estimateOf(lap, slow), estimateOf(lap, usual), 1, 1e-3);
  });

  it('a garage out-lap’s part from that boundary enters lap 1: 1.5 s more there raises every slick’s lap 1, not its lap 2', () => {
    // the race's lap 1 gets it too and teaches nothing: only the practices' garage out-laps carry it
    const slowOut = sessions(53, { exitSegment, extraMs: (_car, l) => (l === 1 ? 1_500 : 0) });
    const usual = sessions(53, { exitSegment });
    for (const code of SLICKS) {
      expect(valueIn(estimateOf('lap1', slowOut), code, 'lap1') - valueIn(estimateOf('lap1', usual), code, 'lap1'), `${code}`).toBeGreaterThan(300);
      expect(Math.abs(valueIn(estimateOf('lap2', slowOut), code, 'lap2') - valueIn(estimateOf('lap2', usual), code, 'lap2')), `${code}`).toBeLessThan(1);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: estimate reads each session’s E (ruling Q2 c; R38, R40; C62a)', () => {
  /** A read that may name a session (the requested `ReadValue` change): in learning, a `levelReads` value's session value for that session. */
  type SessionReadValue = (profile: ProfileId, key: string, session?: DeepReadonly<SessionRef>) => ProfileValue | undefined;
  const isBase = (k: string): boolean => k === BASE || (k.startsWith(`${BASE}#`) && !k.includes('.tau'));

  it('two practices on track 3 with the field at 0 and 1 % slow (T 90 s and 90.9 s), the learned T 90 s: warm-up comes back with each session’s session value of T, not with the learned value alone', () => {
    const tOf: Readonly<Record<string, number>> = { 'e-lo': 90_000, 'e-hi': 90_900 };
    const slices = [
      warmSession({ ref: 'e-lo', round: 'r1', kind: 'practice', tMs: 90_000, rng: createRng(54) }),
      warmSession({ ref: 'e-hi', round: 'r2', kind: 'practice', tMs: 90_900, rng: createRng(55) }),
    ];
    const learned = lookup(VALUES);
    const bySession: SessionReadValue = (profile, key, session) => {
      const v = VALUES[profile]?.[key];
      const t = session === undefined ? undefined : tOf[session.sessionUid];
      if (v === undefined || t === undefined || profile !== 'track:3' || !isBase(key)) return v;
      return { ...v, value: { known: true, value: t, at: 0 } };
    };
    for (const lap of LAPS) {
      const e = E(lap);
      const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
      const right = e.estimate(s, learned, bySession, CTX);
      const learnedOnly = e.estimate(s, learned, learned, CTX);
      for (const code of SLICKS) {
        const planted = WARM[code]?.[lap === 'lap1' ? 0 : 1] ?? 0;
        const v = right[tyreOf(code)]?.[KEYS[lap]] as ProfileValue;
        expect(Math.abs(num(v) - planted), `${lap} ${code} with the session values: ${num(v)} ± ${v.total}`).toBeLessThanOrEqual(2 * v.total);
        // the learned value alone takes the slow field of e-hi for warm-up
        expect(Math.abs(valueIn(learnedOnly, code, lap) - planted), `${lap} ${code} with the learned value: ${valueIn(learnedOnly, code, lap)}`).toBeGreaterThan(200);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('tyre-warmup estimators: net of every learned value (R44)', () => {
  it('the cars’ offsets, the drivers’ push pace and race mode, held as learned values, are subtracted: the same warm-up as a field at 0', () => {
    const carOffset = (car: ProfileId): number => 0.002 * (Number(car.slice('car:'.length)) - 2);
    const pace = (slot: number): number => 0.0015 * ((slot % 4) - 1.5);
    const mode = (slot: number): number => 0.003 + 0.0005 * (slot % 3);
    const values = warmValues({ carOffset, driverPace: (d) => pace(Number(d.slice('driver:ai:'.length)) - 1), raceMode: (d) => mode(Number(d.slice('driver:ai:'.length)) - 1) });
    const planted = sessions(41, { carOffset, driverPace: pace, raceMode: mode });
    const flat = sessions(41);
    for (const lap of LAPS) {
      const a = estimateOf(lap, planted, values);
      const b = estimateOf(lap, flat);
      for (const code of SLICKS) expect(Math.abs(valueIn(a, code, lap) - valueIn(b, code, lap)), `${lap} ${code}`).toBeLessThanOrEqual(5);
    }
  });

  it('each compound’s fresh offset and stated loss are subtracted: the planted warm-up of C3, C4 and C5 comes back from two practices and a race (within 2 spreads)', () => {
    for (const lap of LAPS) {
      const out = estimateOf(lap, sessions(42));
      for (const code of ALLOCATION) {
        const v = out[tyreOf(code)]?.[KEYS[lap]] as ProfileValue;
        expect(Math.abs(num(v) - (WARM[code]?.[lap === 'lap1' ? 0 : 1] ?? 0)), `${lap} ${code}: ${num(v)} ± ${v.total}`).toBeLessThanOrEqual(2 * v.total);
      }
    }
  });
});
