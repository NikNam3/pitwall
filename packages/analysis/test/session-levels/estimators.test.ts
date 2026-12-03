// `session-levels`' estimators (race model Plan 2 E5; design §6, §8 (the τ_S row); math §3 "Learning τ_S and τ_W",
// §3.2, §4.3; entry keys §1–§3; R44, R60, R61, R64; C8, C29, C31, C62a, C86): `session-levels.tau-session` learns τ_S
// (`session-levels.base.tauSession`, kind 3), the spread of the field's level between the push sessions (practice,
// qualifying) of one round: one track, one difficulty, one round level, so `T`, `δ_diff` and `W` cancel. Each track's
// τ_S is its own, pulled toward the global value on `track:population` on the log scale, and the spread of log τ_S
// between tracks (`session-levels.base.tauSession.tauBetween`) is learned with them (R61; supervisor ruling Q1 A). Data
// rule: driven sessions only (no minimum of laps or drivers, R64), one session per kind per round (the one with most
// laps that count: dry, clean, outside warm-up windows; ruling Q3 B), pairs whose difficulties differ skipped. The
// field's level of a session is observed outside warm-up windows, each lap against its car's full learned prediction
// (R44: every learned value the lap formula holds subtracted; it reads γ and evolution, E4's block). Kind 3: no session
// level, so `observe` gives none and a run never moves it (R24a, R30).
//
// E8 (`session-levels.levels`, the same unit) follows: the registry is one list, `SESSION_LEVELS_ESTIMATORS`.
import { describe, expect, it } from 'vitest';
import { type ProfileId, type ProfileValue } from '@pitwall/domain';
import { defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { brokenProperty, checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { createRng } from '../../../engine/src/util/rng.ts';
import { SESSION_LEVELS_ESTIMATORS } from '../../src/session-levels/estimators.ts';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import {
  AI_FIELD,
  CAR_OFFSET,
  CTX,
  docParents,
  DRIVER_OFFSET,
  EVOLUTION,
  FRESH_OFFSET,
  FUEL_EFFECT,
  FUEL_EVOLUTION_ID,
  BASE,
  fieldValues,
  measuredGen,
  mergeValues,
  noDataOf,
  num,
  person,
  plantedRounds,
  pushRound,
  pushSlice,
  simulateTauSession,
  TAU_S,
  TAU_S_BETWEEN,
  TAU_SESSION_ID,
  TRACK_POPULATION,
  type PushCar,
  type PushSession,
} from './support.ts';

const SLOW = 300_000;

const tauSession = (): Estimator<unknown> => {
  const e = (SESSION_LEVELS_ESTIMATORS ?? []).find((x) => x.id === TAU_SESSION_ID);
  if (e === undefined) throw new Error(`no estimator ${TAU_SESSION_ID} in SESSION_LEVELS_ESTIMATORS`);
  return e as Estimator<unknown>;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The estimate over `sessions` (measured, combined in order) reading `values` as prior and read values. */
const estimateOf = (sessions: readonly PushSession[], values: ProfileValues = fieldValues()): ProfileValues => {
  const e = tauSession();
  const s = sessions.map(pushSlice).reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

/** The learned τ_S of `track` (default track 3, where the tests' rounds run). */
const tauOf = (out: ProfileValues, track: ProfileId = 'track:3'): DeepReadonly<ProfileValue> | undefined => out[track]?.[TAU_S];
/** The learned global τ_S (the track population's) and the spread of log τ_S between tracks. */
const globalOf = (out: ProfileValues): DeepReadonly<ProfileValue> | undefined => out[TRACK_POPULATION]?.[TAU_S];
const betweenOf = (out: ProfileValues): DeepReadonly<ProfileValue> | undefined => out[TRACK_POPULATION]?.[TAU_S_BETWEEN];

/** A value's number and spreads (what learning moves; provenance and sensitivities left out). */
const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value, total: v.total, own: v.own });

/** Every value of an estimate by its number and spreads. */
const coreOf = (out: ProfileValues) => Object.fromEntries(Object.entries(out).map(([p, byKey]) => [p, Object.fromEntries(Object.entries(byKey).map(([k, v]) => [k, core(v)]))]));

/**
 * Two estimates that learned the same: every value (track 3's τ_S, the global τ_S, their between spread, any other
 * track's), number and spreads, to `tol` relative; both must hold track 3's τ_S.
 */
const sameTau = (a: ProfileValues, b: ProfileValues, tol = 1e-9): boolean => tauOf(a) !== undefined && tauOf(b) !== undefined && closeTo(coreOf(a), coreOf(b), tol);

/** Within `k` of its total spreads of `truth`. */
const within = (v: DeepReadonly<ProfileValue> | undefined, truth: number, k = 2): boolean => v !== undefined && Math.abs(num(v) - truth) <= k * v.total;

/**
 * Twelve rounds on track 3 whose practice and qualifying levels differ by a planted, fixed pattern (± 0.6 % around
 * round levels of ± 0.3 %): data enough that τ_S moves well away from its declared default.
 */
const ROUNDS: readonly PushSession[] = Array.from({ length: 12 }, (_, r) => {
  const w = (r % 3 === 0 ? 1 : r % 3 === 1 ? -1 : 0) * 0.003;
  const e = (r % 2 === 0 ? 1 : -1) * 0.003;
  return pushRound({ round: `r${r}`, practice: w + e, qualifying: w - e });
}).flat();

// ---------------------------------------------------------------------------------------------------------------------

describe('the declarations (C62a; entry keys §1, §3; the plan row E5; R61)', () => {
  it('one estimator, session-levels.tau-session, learning each track\'s τ_S and the spread of log τ_S between tracks as one block (its reason stated); the unit keeps its registry a list for E8', () => {
    expect(Array.isArray(SESSION_LEVELS_ESTIMATORS)).toBe(true);
    const e = tauSession();
    expect(e.unit).toBe('session-levels');
    expect([...e.entries].sort()).toEqual([TAU_S, TAU_S_BETWEEN].sort());
    // an entry and its own `.tauBetween` learned together are a block, declared with `blockBecause` (supervisor ruling, round 2 Req 1; as car-pace, E7 Q3 a)
    expect(typeof e.blockBecause).toBe('string');
    expect((e.blockBecause ?? '').trim()).not.toBe('');
    expect(e.version).toBe(1);
    expect(e.isolatedBy.trim()).not.toBe('');
    expect(() => defineEstimator('session-levels', e)).not.toThrow();
  });

  it('the catalogue names it as the estimator of session-levels.base.tauSession and of its between spread', () => {
    expect(ALL_ENTRIES.find((d) => d.key === TAU_S)?.estimator).toBe(TAU_SESSION_ID);
    expect(ALL_ENTRIES.find((d) => d.key === TAU_S_BETWEEN)?.estimator).toBe(TAU_SESSION_ID);
  });

  it("reads γ and evolution (track-evolution.fuel-evolution, E4's block), nothing else; no level reads", () => {
    const e = tauSession();
    expect([...e.reads]).toEqual([FUEL_EVOLUTION_ID]);
    expect(e.levelReads ?? []).toEqual([]);
  });

  it('a quick unit (raw laps, design §8), not per race-length setting (no estimateGroup)', () => {
    const e = tauSession();
    expect(e.kind).toBe('quick');
    expect(e.estimateGroup).toBeUndefined();
  });

  it('parents exactly as entry keys §3: a track\'s τ_S its population\'s, the global τ_S and the between spread roots', () => {
    const parents = tauSession().parents;
    expect(parents).toEqual(docParents(TAU_SESSION_ID));
    expect(parents[TAU_S]?.track).toEqual({ profile: TRACK_POPULATION, key: TAU_S });
    expect(parents[TAU_S]?.trackPopulation).toBeNull();
    expect(parents[TAU_S_BETWEEN]?.trackPopulation).toBeNull();
  });

  it('its observation subtracts every learned value the lap formula holds beyond its reads (R44): T, the car offset, the push pace, the fresh offset', () => {
    const subtracts = tauSession().subtracts ?? [];
    for (const key of [BASE, CAR_OFFSET, DRIVER_OFFSET, FRESH_OFFSET]) expect(subtracts, key).toContain(key);
    // what it reads is no subtraction beyond its reads
    expect(subtracts).not.toContain(EVOLUTION);
    expect(subtracts).not.toContain(FUEL_EFFECT);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('checkEstimator (C86; M8 observe properties)', () => {
  it(
    "recovers each track's planted τ_S, the global one and their between spread from rounds of a practice and a qualifying (T, W and δ_diff cancel); no data → its parent ± its between spread (a track) or its declared default (the population)",
    () => {
      const e = tauSession();
      expect(
        brokenProperty(() =>
          checkEstimator(e, { gen: measuredGen(e), simulate: simulateTauSession, noData: noDataOf(e), values: fieldValues(), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }),
        ),
      ).toBeUndefined();
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe("session-levels.tau-session: each track's τ_S, toward the global one (R61)", () => {
  it(
    'two tracks with planted τ_S 0.3 % and 0.6 % come back, each within its reported spread; a track with one round sits near the global value',
    () => {
      const rng = createRng(11);
      const calm = plantedRounds('track:10', 0.003, 40, rng);
      const lively = plantedRounds('track:11', 0.006, 40, rng);
      // one round on track 12, its sessions ± 0.6 % apart: on its own a τ_S of 1.2 % / √2 ≈ 0.85 %
      const lone = pushRound({ round: 'track:12-r0', track: 'track:12', practice: 0.006, qualifying: -0.006 });
      const out = estimateOf([...calm, ...lively, ...lone]);
      const a = tauOf(out, 'track:10');
      const b = tauOf(out, 'track:11');
      expect(within(a, 0.003), `track 10: ${JSON.stringify(core(a))}`).toBe(true);
      expect(within(b, 0.006), `track 11: ${JSON.stringify(core(b))}`).toBe(true);
      expect(num(a)).toBeLessThan(num(b));
      // the lone track: pulled more than half way (on the log scale) from its own pair's 0.85 % toward the global τ_S
      const g = num(globalOf(out));
      const c = num(tauOf(out, 'track:12'));
      const raw = 0.012 / Math.SQRT2;
      expect(Math.abs(Math.log(c) - Math.log(g))).toBeLessThan(0.5 * Math.abs(Math.log(raw) - Math.log(g)));
      // and less sure than the tracks with a season of rounds
      expect(tauOf(out, 'track:12')!.total).toBeGreaterThan(Math.max(a!.total, b!.total));
    },
    SLOW,
  );

  it(
    'the spread of log τ_S between tracks is recovered from many tracks: 0.2 and 0.8 come back, each within its reported spread',
    () => {
      const tracks = Array.from({ length: 12 }, (_, k) => `track:${10 + k}`);
      const learned = (spread: number, seed: number) => {
        const rng = createRng(seed);
        // each track's log τ_S planted at log 0.44 % + spread · u_k, u standardised (its sample spread exactly `spread`)
        const u = Array.from({ length: tracks.length }, (_, k) => (k - (tracks.length - 1) / 2) / Math.sqrt((tracks.length ** 2 - 1) / 12));
        const sessions = tracks.flatMap((t, k) => plantedRounds(t, 0.0044 * Math.exp(spread * (u[k] as number)), 20, rng));
        return betweenOf(estimateOf(sessions));
      };
      const narrow = learned(0.2, 21);
      const wide = learned(0.8, 22);
      expect(within(narrow, 0.2), `narrow: ${JSON.stringify(core(narrow))}`).toBe(true);
      expect(within(wide, 0.8), `wide: ${JSON.stringify(core(wide))}`).toBe(true);
      expect(num(narrow)).toBeLessThan(num(wide));
    },
    SLOW,
  );

  it("each draw's learned τ_S lies on each track of the draw and on the track population, the between spread on the population only, nothing on a car, driver or tyre (entry keys §1)", () => {
    const sim = simulateTauSession(createRng(5));
    const e = tauSession();
    const s = sim.sessions.reduce((acc, slice) => e.combine(acc, e.measure(slice as DeepReadonly<SessionSlice>, CTX)), e.empty);
    const out = e.estimate(s, lookup(fieldValues()), lookup(fieldValues()), CTX);
    const tracks = Object.keys(sim.truth).filter((p) => p !== TRACK_POPULATION);
    expect(tracks.length).toBeGreaterThan(1);
    for (const t of [...tracks, TRACK_POPULATION]) expect(num(out[t]?.[TAU_S]), t).toBeGreaterThan(0);
    expect(num(betweenOf(out))).toBeGreaterThan(0);
    for (const [p, byKey] of Object.entries(out) as [ProfileId, Record<string, unknown>][]) {
      if (!p.startsWith('track:')) expect(Object.keys(byKey), p).toEqual([]);
      if (p !== TRACK_POPULATION) expect(byKey[TAU_S_BETWEEN], p).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('session-levels.tau-session: the field level between push sessions of one round', () => {
  it('rounds whose sessions differ learn a τ_S away from its declared default; a larger planted difference gives a larger τ_S', () => {
    const out = estimateOf(ROUNDS);
    const tau = num(tauOf(out));
    expect(tau).toBeGreaterThan(0);
    expect(tauOf(out)!.total).toBeGreaterThan(0);
    const wider = estimateOf(
      Array.from({ length: 12 }, (_, r) => {
        const e = (r % 2 === 0 ? 1 : -1) * 0.009;
        return pushRound({ round: `r${r}`, practice: e, qualifying: -e });
      }).flat(),
    );
    expect(num(tauOf(wider))).toBeGreaterThan(tau);
  });

  it('identical levels in every round give a τ_S below the declared default (0.44 %)', () => {
    const flat = Array.from({ length: 12 }, (_, r) => pushRound({ round: `r${r}`, practice: 0.002, qualifying: 0.002 })).flat();
    expect(num(tauOf(estimateOf(flat)))).toBeLessThan(0.0044);
  });

  it('T and W cancel: shifting every session of a round by the same level (its round level) moves nothing', () => {
    const shifted = ROUNDS.map((s, i) => ({ ...s, level: s.level + (Math.floor(i / 2) % 2 === 0 ? 0.01 : -0.007) }));
    expect(sameTau(estimateOf(shifted), estimateOf(ROUNDS), 1e-6)).toBe(true);
  });

  it("a round with one push session gives no pair and teaches nothing; a round's race teaches nothing (push sessions only, R44)", () => {
    const base = estimateOf(ROUNDS);
    const lone = pushRound({ round: 'lone', practice: 0.02, qualifying: 0 })[0] as PushSession;
    expect(sameTau(estimateOf([...ROUNDS, lone]), base)).toBe(true);
    const race: PushSession = { ...(ROUNDS[0] as PushSession), uid: 'r0-race', kind: 'race', level: 0.03 };
    expect(sameTau(estimateOf([...ROUNDS, race]), base)).toBe(true);
  });

  it('two sessions of one kind: only the one with most laps', () => {
    // round x: a 12-lap practice at level 0, a 5-lap practice at +2 % (a restart minutes later), a qualifying at 0
    const [practice, qualifying] = pushRound({ round: 'x', practice: 0, qualifying: 0, practiceLaps: 12 }) as [PushSession, PushSession];
    const restart: PushSession = { ...practice, uid: 'x-p-short', laps: 5, level: 0.02 };
    const withRestart = estimateOf([...ROUNDS, restart, practice, qualifying]);
    const without = estimateOf([...ROUNDS, practice, qualifying]);
    expect(sameTau(withRestart, without)).toBe(true);
    // and the other way round: the longer one at +2 % is the one that counts
    const longWild: PushSession = { ...practice, uid: 'x-p-long', laps: 14, level: 0.02 };
    const shortCalm: PushSession = { ...practice, uid: 'x-p-short', laps: 5, level: 0 };
    expect(sameTau(estimateOf([...ROUNDS, shortCalm, longWild, qualifying]), estimateOf([...ROUNDS, longWild, qualifying]))).toBe(true);
    expect(sameTau(estimateOf([...ROUNDS, longWild, qualifying]), without)).toBe(false);
  });

  it('"most laps" counts the laps that count (ruling Q3 B: dry, clean, outside warm-up windows), not the laps driven', () => {
    // round y: practice A drives 12 laps a car, but laps 3 … 10 are in-laps: 2 that count (11, 12); practice B drives 8
    // clean laps a car: 6 that count (3 … 8). Driven laps pick A, laps that count pick B.
    const [b, qualifying] = pushRound({ round: 'y', practice: 0, qualifying: 0, practiceLaps: 8 }) as [PushSession, PushSession];
    const a: PushSession = { ...b, uid: 'y-p-a', laps: 12, inLaps: [3, 4, 5, 6, 7, 8, 9, 10], level: 0.02 };
    const both = estimateOf([...ROUNDS, a, b, qualifying]);
    expect(sameTau(both, estimateOf([...ROUNDS, b, qualifying]))).toBe(true);
    expect(sameTau(both, estimateOf([...ROUNDS, a, qualifying]))).toBe(false);
    // the same with laps 1 and 2 (the set's warm-up window): a 3-lap practice counts 1 lap a car, a 2-lap one none
    const short: PushSession = { ...b, uid: 'y-p-short', laps: 3, level: 0 };
    const warmOnly: PushSession = { ...b, uid: 'y-p-warm', laps: 2, level: 0.02, warmupExtra: 0.02 };
    expect(sameTau(estimateOf([...ROUNDS, warmOnly, short, qualifying]), estimateOf([...ROUNDS, short, qualifying]))).toBe(true);
  });

  it('different difficulties: skipped (a practice at 90 and a qualifying at 70 teach nothing, however far apart their levels)', () => {
    const [p, q] = pushRound({ round: 'd', practice: 0.015, qualifying: -0.015 }) as [PushSession, PushSession];
    const skipped = estimateOf([...ROUNDS, { ...p, difficulty: 90 }, { ...q, difficulty: 70 }]);
    expect(sameTau(skipped, estimateOf(ROUNDS))).toBe(true);
    // at one difficulty the same pair counts
    expect(sameTau(estimateOf([...ROUNDS, { ...p, difficulty: 70 }, { ...q, difficulty: 70 }]), estimateOf(ROUNDS))).toBe(false);
  });

  it('no minimum of drivers (R64): a round of one AI car still teaches', () => {
    const one = pushRound({ round: 'solo', practice: 0.012, qualifying: -0.012, cars: AI_FIELD.slice(0, 1) });
    expect(sameTau(estimateOf([...ROUNDS, ...one]), estimateOf(ROUNDS))).toBe(false);
  });

  it('equal-car sessions teach nothing (design §4: no car, T or level entry learns from them)', () => {
    const [p, q] = pushRound({ round: 'eq', practice: 0.015, qualifying: -0.015 }) as [PushSession, PushSession];
    expect(sameTau(estimateOf([...ROUNDS, { ...p, equalCars: true }, { ...q, equalCars: true }]), estimateOf(ROUNDS))).toBe(true);
  });

  it('wet sessions teach nothing (dryLaps, R19, R31): a round whose qualifying runs in rain gives no pair', () => {
    const [p, q] = pushRound({ round: 'wet', practice: 0.015, qualifying: -0.015 }) as [PushSession, PushSession];
    expect(sameTau(estimateOf([...ROUNDS, p, { ...q, rain: true }]), estimateOf(ROUNDS))).toBe(true);
  });

  it("the field level is observed outside warm-up windows (math §3.2): a set's laps 1 and 2 never count", () => {
    const slowWarmup = ROUNDS.map((s) => ({ ...s, warmupExtra: 0.03 * (s.kind === 'practice' ? 1 : 2) }));
    expect(sameTau(estimateOf(slowWarmup), estimateOf(ROUNDS), 1e-6)).toBe(true);
  });

  it('in-laps and invalid laps never count (cleanLap): how far off they run moves nothing', () => {
    // the practice's laps 5 and 6 in-laps, the qualifying's laps 3 and 4 invalid: their planted error at full size and at none
    const dirty = (scale: number) => ROUNDS.map((s) => ({ ...s, inLaps: s.kind === 'practice' ? [5, 6] : [], invalidLaps: s.kind === 'qualifying' ? [3, 4] : [], dirtyScale: scale }));
    expect(sameTau(estimateOf(dirty(1)), estimateOf(dirty(0)), 1e-6)).toBe(true);
  });

  it("the cut (R44, R60): a person's laps never move τ_S", () => {
    const wildSam = person(0.002, (n) => (n % 2 === 0 ? 1 : -1) * 2_000 * n);
    const withPerson = ROUNDS.map((s, i) => ({ ...s, cars: [...AI_FIELD, i % 2 === 0 ? wildSam : person(0.01)] as PushCar[] }));
    const values = fieldValues([...AI_FIELD, person()]);
    expect(sameTau(estimateOf(withPerson, values), estimateOf(ROUNDS, values))).toBe(true);
  });

  it('R44: each lap against its car\'s full learned prediction: the fresh offset, fuel, evolution, car and push pace are subtracted, so a round whose practice and qualifying differ only in state and field gives the same τ_S as one where they do not', () => {
    // the same rounds with both sessions on C3 at 50 kg and no evolution; the field levels as ROUNDS'
    const plain = ROUNDS.map((s) => ({ ...s, code: 18 as const, fuelKg: 50, evolution: 0 }));
    const plainValues = fieldValues(AI_FIELD, { evolution: 0 });
    expect(sameTau(estimateOf(ROUNDS), estimateOf(plain, plainValues), 1e-6)).toBe(true);
  });

  it("R44: the learned values come from `read`: a session's laps planted at a fuel effect the learned one does not hold give another τ_S", () => {
    const off = fieldValues(AI_FIELD, { fuelEffect: 0 });
    expect(sameTau(estimateOf(ROUNDS, off), estimateOf(ROUNDS))).toBe(false);
  });

  it('a car whose qualifying field differs from its practice field (one car only in practice) gives the same τ_S: its offsets are subtracted', () => {
    const withExtra = ROUNDS.map((s) => (s.kind === 'practice' ? { ...s, cars: [...AI_FIELD, { driver: 'driver:ai:9', role: 'ai' as const, car: 'car:5', carOffset: 0.02, driverOffset: 0.005 }] } : s));
    const values = mergeValues(fieldValues(), fieldValues([{ driver: 'driver:ai:9', role: 'ai', car: 'car:5', carOffset: 0.02, driverOffset: 0.005 }]));
    expect(sameTau(estimateOf(withExtra, values), estimateOf(ROUNDS, values), 1e-6)).toBe(true);
  });

  it('kind 3: observe gives no session value (no level; a run never moves it, R24a, R30)', () => {
    const e = tauSession();
    for (const slice of ROUNDS.slice(0, 4).map(pushSlice)) {
      const out = e.observe(e.measure(slice, CTX), lookup(fieldValues()), CTX);
      expect(out.values).toEqual({});
      expect(out.blocks).toEqual([]);
    }
  });

  it('measure uses no read value (C31): the statistic is plain data, the same whatever the learned values', () => {
    const e = tauSession();
    const slice = pushSlice(ROUNDS[0] as PushSession);
    expect(closeTo(e.measure(slice, CTX), e.measure(slice, CTX))).toBe(true);
    expect(JSON.parse(JSON.stringify(e.measure(slice, CTX)))).toEqual(e.measure(slice, CTX));
  });
});
