// `session-levels`' estimators (race model Plan 2 E5; design §6, §8 (the τ_S row); math §3 "Learning τ_S and τ_W",
// §3.2; entry keys §1–§3; R44, R60, R61, R64; C8, C29, C31, C62a, C86): `session-levels.tau-session` learns τ_S
// (`session-levels.base.tauSession`, kind 3), the spread of the field's level between the push sessions (practice,
// qualifying) of one round: one track, one difficulty, one round level, so `T`, `δ_diff` and `W` cancel. Data rule:
// driven sessions only (no minimum of laps or drivers, R64), one session per kind per round (the one with most laps),
// pairs whose difficulties differ skipped. The field's level of a session is observed outside warm-up windows, each lap
// against its car's full learned prediction (R44: every learned value the lap formula holds subtracted; it reads γ and
// evolution, E4's block). Kind 3: no session level, so `observe` gives none and a run never moves it (R24a, R30).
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
  pushRound,
  pushSlice,
  simulateTauSession,
  TAU_S,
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

/** The learned τ_S (the track population's). */
const tauOf = (out: ProfileValues): DeepReadonly<ProfileValue> | undefined => out[TRACK_POPULATION]?.[TAU_S];

/** A value's number and spreads (what learning moves; provenance and sensitivities left out). */
const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value, total: v.total, own: v.own });

/** Two estimates with the same τ_S, number and spreads (to `tol` relative); both must hold one. */
const sameTau = (a: ProfileValues, b: ProfileValues, tol = 1e-9): boolean => tauOf(a) !== undefined && tauOf(b) !== undefined && closeTo(core(tauOf(a)), core(tauOf(b)), tol);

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

describe('the declarations (C62a; entry keys §1, §3; the plan row E5)', () => {
  it('one estimator, session-levels.tau-session, learning session-levels.base.tauSession alone (no block); the unit keeps its registry a list for E8', () => {
    expect(Array.isArray(SESSION_LEVELS_ESTIMATORS)).toBe(true);
    const e = tauSession();
    expect(e.unit).toBe('session-levels');
    expect(e.entries).toEqual([TAU_S]);
    expect(e.blockBecause).toBeUndefined();
    expect(e.version).toBe(1);
    expect(e.isolatedBy.trim()).not.toBe('');
    expect(() => defineEstimator('session-levels', e)).not.toThrow();
  });

  it('the catalogue names it as the estimator of session-levels.base.tauSession', () => {
    expect(ALL_ENTRIES.find((d) => d.key === TAU_S)?.estimator).toBe(TAU_SESSION_ID);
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

  it('parents exactly as entry keys §3', () => {
    expect(tauSession().parents).toEqual(docParents(TAU_SESSION_ID));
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
    'recovers the planted τ_S from rounds of a practice and a qualifying (T, W and δ_diff cancel); no data → its declared default',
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

  it("each draw's learned τ_S lies on the track population and nowhere else (kind 3, one global value; entry keys §1)", () => {
    const sim = simulateTauSession(createRng(5));
    const e = tauSession();
    const s = sim.sessions.reduce((acc, slice) => e.combine(acc, e.measure(slice as DeepReadonly<SessionSlice>, CTX)), e.empty);
    const out = e.estimate(s, lookup(fieldValues()), lookup(fieldValues()), CTX);
    expect(num(out[TRACK_POPULATION]?.[TAU_S])).toBeGreaterThan(0);
    for (const [p, byKey] of Object.entries(out) as [ProfileId, Record<string, unknown>][]) if (p !== TRACK_POPULATION) expect(byKey[TAU_S], p).toBeUndefined();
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
