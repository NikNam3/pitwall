// `car-pace`'s estimator (race model Plan 2 E7; math §2.1, §5.2, §6.1, §6.2; design §4, §8; entry keys §3; R24a, R30,
// R42, R46, R49, R58, R60, R63; C62a, C86): `car-pace.offset`, kind 2, the car block over every car profile: each team's
// AI laps in push sessions only (practice, qualifying; R58) against the field reference (the other cars' laps in a
// race-clock window, each against its full learned prediction, the other teams' cars at their prior: R42, R46, R49),
// minus each of its AI drivers' rating term `β · (rating.pace − r_ref)` at the learned β it reads (R89); Σ C_c = 0
// over the ten teams exactly (`car-sum-0`), My Team's car outside the set; each residual a fraction of the read T
// (`session-levels.base`, ruling E11 Q2 b: TRULE), never of the session's median lap. Through `checkEstimator` (its
// observe properties included), then the row's own tests.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue } from '@pitwall/domain';
import { createRng, defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, CAR_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import {
  AI_DRIVERS,
  BETA,
  CAR_POPULATION,
  carValues,
  CTX,
  docParents,
  FUEL_EVOLUTION_ID,
  genSession,
  ID,
  KEY,
  merged,
  MY_TEAM,
  noDataSlice,
  num,
  plantedOffsets,
  pushSession,
  R_REF,
  ratingOf,
  simulateCars,
  statistics,
  TAU_BETWEEN,
  TEAMS,
  TYRE_PACE_IDS,
  defaultCode,
  defaultFuel,
  EVOLUTION,
  FUEL_EFFECT,
} from './support.ts';
import { CODE, lapNoiseValues } from '../tyre-pace/support.ts';

const BASE_KEY = 'session-levels.base';

const SLOW = 300_000;

type AnyEstimator = Estimator<unknown>;

const E = (): AnyEstimator => {
  const e = (CAR_PACE_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === ID);
  if (e === undefined) throw new Error(`no estimator ${ID} in CAR_PACE_ESTIMATORS`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const VALUES = carValues();

/** The estimate over `slices` (measured, combined in order), reading `values` as prior and read values. */
const estimateOf = (slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES): ProfileValues => {
  const e = E();
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

const offsetIn = (out: ProfileValues, car: ProfileId): number => num(out[car]?.[KEY]);
const meanOverTeams = (out: ProfileValues): number => TEAMS.reduce((m, t) => m + offsetIn(out, t), 0) / TEAMS.length;

/** A value's number and spreads (what learning moves). */
const core = (v: DeepReadonly<ProfileValue> | undefined, total = true) =>
  v === undefined ? undefined : total ? { value: v.value, total: v.total, own: v.own } : { value: v.value, own: v.own };

/**
 * Every car's value and spreads in `a` equal `b`'s (to `tol` relative, numbers near 0 absolute), both holding the same
 * cars; with `total: false` the value and own spread only (a total carries β's share through the drivers' ratings,
 * math §8.1).
 */
const sameCars = (a: ProfileValues, b: ProfileValues, tol = 1e-9, o: { total?: boolean } = {}): void => {
  const cars = [...TEAMS, MY_TEAM].filter((c) => a[c]?.[KEY] !== undefined || b[c]?.[KEY] !== undefined);
  expect(cars.length).toBeGreaterThan(0);
  const t = o.total ?? true;
  for (const c of cars) expect(closeTo(core(a[c]?.[KEY], t), core(b[c]?.[KEY], t), tol), `${c}: ${JSON.stringify(core(a[c]?.[KEY], t))} vs ${JSON.stringify(core(b[c]?.[KEY], t))}`).toBe(true);
};

/** Every car's value in `a` within `tol` (pctLap) of `b`'s. */
const nearCars = (a: ProfileValues, b: ProfileValues, tol: number): void => {
  for (const c of TEAMS) expect(Math.abs(offsetIn(a, c) - offsetIn(b, c)), c).toBeLessThanOrEqual(tol);
};

/** Two practices and a qualifying of two rounds at `offsets` (seed `seed`): a draw's push sessions with fixed offsets. */
const pushes = (seed: number, offsets: Readonly<Record<ProfileId, number>>, o: Partial<Parameters<typeof pushSession>[0]> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  return [
    pushSession({ ref: `p1-${seed}`, round: 'r1', kind: 'practice', index: 0, rng, offsets, level: 0.002, ...o }),
    pushSession({ ref: `p2-${seed}`, round: 'r1', kind: 'practice', index: 1, rng, offsets, level: -0.001, ...o }),
    pushSession({ ref: `q-${seed}`, round: 'r1', kind: 'qualifying', index: 2, rng, offsets, level: 0.003, ...o }),
  ];
};

/** The entries the AI drivers' rating term rests on (R70, R89): β, r_ref and the driver's pace rating. */
const RATING_INPUTS = ['driver-pace.ratingGuess', 'ratings.paceRef', 'ratings.pace'] as const;
/** The game-stated ones among them (spread 0): r_ref and the pace rating. */
const GAME_STATED_INPUTS = ['ratings.paceRef', 'ratings.pace'] as const;
/** β's estimator (R89) and β as a sensitivity names it. */
const RATING_GUESS_ID = 'driver-pace.rating-guess';
const BETA_REF = 'driver:ai-population|driver-pace.ratingGuess';

/** A copy of the rating default's formula: something times a difference against a reference (`β * (r - rRef)`). */
const RATING_FORMULA = /\*\s*\(\s*[\w.]+\s*-\s*[\w.]*[Rr]ef\b/;

/** The code (comments left out) of car-pace's source files, joined. */
const CAR_PACE_CODE = (): string => {
  const dir = fileURLToPath(new URL('../../src/car-pace/', import.meta.url));
  return readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1'))
    .join('\n');
};

/** Team 0 at +0.6 %, team 1 at −0.6 %, the others 0 (mean 0). */
const SPLIT: Record<ProfileId, number> = Object.fromEntries(TEAMS.map((t, i) => [t, i === 0 ? 0.006 : i === 1 ? -0.006 : 0]));

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: the declaration (P0 catalogue; entry keys §1, §3; design §8)', () => {
  it('holds exactly one estimator, car-pace.offset: unit car-pace, version 1, isolatedBy stated, entries the catalogue’s (car-pace.offset among them)', () => {
    expect((CAR_PACE_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id)).toEqual([ID]);
    const e = E();
    expect(e.unit).toBe('car-pace');
    expect(e.version).toBe(1);
    expect(e.isolatedBy.trim()).not.toBe('');
    expect(e.entries).toContain(KEY);
    const catalogue = ALL_ENTRIES.filter((d) => d.estimator === ID).map((d) => d.key);
    for (const k of e.entries) expect(catalogue, k).toContain(k);
    expect(ALL_ENTRIES.find((d) => d.key === KEY)?.estimator).toBe(ID);
    expect(() => defineEstimator('car-pace', e)).not.toThrow();
  });

  it('parents exactly entry-keys §3: a car toward the zero point car-sum-0, the car population a root', () => {
    const e = E();
    expect(e.parents[KEY]).toEqual({ car: { zeroPoint: 'car-sum-0' }, carPopulation: null });
    const doc = docParents(ID);
    for (const k of e.entries) expect(e.parents[k], k).toEqual(doc[k]);
  });

  it('reads tyre-pace.*, track-evolution.fuel-evolution (the row) and the learned β, driver-pace.rating-guess (R89: chain order before car-pace); no levelReads (kind 2: no level)', () => {
    const e = E();
    expect([...e.reads].sort()).toEqual([...TYRE_PACE_IDS, FUEL_EVOLUTION_ID, RATING_GUESS_ID].sort());
    expect(e.levelReads ?? []).toEqual([]);
  });

  it('kind 2, no level: observe gives no session value and no block, in a practice, a qualifying or a race (R24a, R30)', () => {
    const e = E();
    const rng = createRng(5);
    const offsets = plantedOffsets(rng, { myTeam: true });
    for (const kind of ['practice', 'qualifying', 'race'] as const) {
      const slice = pushSession({ ref: `obs-${kind}`, kind, rng, offsets, myTeam: true });
      const out = e.observe(e.measure(slice, CTX), lookup(VALUES), CTX);
      expect(out.values, kind).toEqual({});
      expect(out.blocks, kind).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: checkEstimator (C86; M8 observe properties)', () => {
  it(
    'passes checkEstimator, recovering the planted offsets of the ten teams and My Team’s car; the mean over car:0…9 stays 0 (car-sum-0)',
    () => {
      const e = E();
      checkEstimator(e, {
        gen: statistics(e, genSession),
        simulate: simulateCars,
        noData: (profile) => e.measure(noDataSlice(profile), CTX),
        values: VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        draws: 100,
        runs: 30,
      });
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: the zero point and My Team (car-sum-0; Review focus 3)', () => {
  const offsets: Record<ProfileId, number> = { ...plantedOffsets(createRng(11)), [MY_TEAM]: -0.01 };
  const sessions = pushes(12, offsets, { myTeam: true });

  it('mean over car:0…9 stays 0 exactly, after one session and after all, with My Team’s car (41) 1 % faster', () => {
    expect(Math.abs(meanOverTeams(estimateOf(sessions.slice(0, 1))))).toBeLessThan(1e-12);
    expect(Math.abs(meanOverTeams(estimateOf(sessions)))).toBeLessThan(1e-12);
  });

  it('My Team (41) learns from its own laps without moving that mean: within 2 spreads of its planted −1 %, far from its parent 0', () => {
    const out = estimateOf(sessions);
    const v = out[MY_TEAM]?.[KEY];
    expect(v).toBeDefined();
    expect(Math.abs(num(v) - -0.01)).toBeLessThanOrEqual(2 * (v as ProfileValue).total);
    expect(num(v)).toBeLessThan(-0.005);
    expect(Math.abs(meanOverTeams(out))).toBeLessThan(1e-12);
  });

  it('My Team’s car with no laps of its own sits at its parent: the zero point’s 0 ± the car population’s between spread (R63; C86)', () => {
    const out = estimateOf([...pushes(13, plantedOffsets(createRng(14))), noDataSlice(MY_TEAM)]);
    const v = out[MY_TEAM]?.[KEY];
    expect(v).toBeDefined();
    expect(num(v)).toBe(0);
    const tb = num(out[CAR_POPULATION]?.[TAU_BETWEEN] ?? VALUES[CAR_POPULATION]?.[TAU_BETWEEN]);
    expect((v as ProfileValue).total).toBeCloseTo(tb, 12);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: which sessions teach (R58; design §4)', () => {
  const offsets = plantedOffsets(createRng(21));
  const base = pushes(22, offsets);
  /** The ten teams' offsets reversed and five times larger: what a session that taught anything would pull toward. */
  const wild: Record<ProfileId, number> = Object.fromEntries(TEAMS.map((t) => [t, -5 * (offsets[t] as number)]));

  it('a practice alone and a qualifying alone each teach the car offsets (push sessions)', () => {
    for (const kind of ['practice', 'qualifying'] as const) {
      const out = estimateOf([pushSession({ ref: `alone-${kind}`, kind, rng: createRng(23), offsets: SPLIT })]);
      expect(offsetIn(out, 'car:0'), kind).toBeGreaterThan(0.003);
      expect(offsetIn(out, 'car:1'), kind).toBeLessThan(-0.003);
    }
  });

  it('races never teach the car offset (R58): a race added leaves every car’s value as it was', () => {
    const race = pushSession({ ref: 'race', kind: 'race', rng: createRng(24), offsets: wild });
    sameCars(estimateOf([...base, race]), estimateOf(base));
  });

  it('equal-car sessions contribute nothing (design §4): an equal-car practice added leaves every car’s value as it was', () => {
    const equal = pushSession({ ref: 'equal', kind: 'practice', rng: createRng(25), offsets: wild, equalCars: true });
    sameCars(estimateOf([...base, equal]), estimateOf(base));
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: the AI drivers’ rating terms at the learned β (R89; R60, R70)', () => {
  const offsets = plantedOffsets(createRng(31));

  it('the estimate holds car values only: no driver profile, no rating, no β, no driver-pace value is learned', () => {
    const out = estimateOf(pushes(32, offsets, { myTeam: true }));
    for (const [profile, byKey] of Object.entries(out)) {
      expect(profile.startsWith('car:'), profile).toBe(true);
      for (const k of Object.keys(byKey)) expect(k.startsWith('car-pace.'), `${profile} ${k}`).toBe(true);
    }
  });

  it('the rating terms are subtracted at the read β: team 3’s drivers rated 10 above r_ref (laps faster by β · 10) give their car the value drivers at r_ref give', () => {
    const team3 = new Set([AI_DRIVERS[6], AI_DRIVERS[7]]);
    const rated = (d: ProfileId): number => (team3.has(d) ? R_REF + 10 : ratingOf(d));
    const atRef = (d: ProfileId): number => (team3.has(d) ? R_REF : ratingOf(d));
    const high = estimateOf(pushes(33, offsets, { rating: rated }), carValues({ rating: rated }));
    const ref = estimateOf(pushes(33, offsets, { rating: atRef }), carValues({ rating: atRef }));
    // 1e-5: laps are whole ms (E7 Q2 a); a learned default would move it far more. Value and own spread only: each
    // total carries β's share by the drivers' ratings (math §8.1), which differ between the two setups
    sameCars(high, ref, 1e-5, { total: false });
  });

  it('the subtracted term is the rating term, never the learned push pace: snapshot values of team 3’s driver-pace.offset far from their defaults move no car', () => {
    const sessions = pushes(34, offsets);
    const learnedFar = merged(VALUES, Object.fromEntries([AI_DRIVERS[6]!, AI_DRIVERS[7]!].map((d) => [d, { 'driver-pace.offset': pv(0.004, 0.0005) }])));
    sameCars(estimateOf(sessions, learnedFar), estimateOf(sessions));
  });

  it('declares what the rating term rests on (C62a; B11FIX; R89): β through its estimator in reads (an ordering edge), ratings.paceRef and ratings.pace under subtracts besides the lap formula\'s T and difficulty slope (R44)', () => {
    const e = E();
    expect([...(e.subtracts ?? [])].sort()).toEqual(['driver-pace.difficultySlope', 'ratings.pace', 'ratings.paceRef', 'session-levels.base'].sort());
    expect(e.reads).toContain(RATING_GUESS_ID);
    for (const k of RATING_INPUTS) expect(e.reads, k).not.toContain(k);
  });

  it('a car value names its sensitivity to the learned β (C62a, math §8.1): the central finite difference of the car estimate in β; none to the game-stated r_ref or pace ratings', () => {
    const sessions = pushes(36, offsets, { myTeam: true });
    const out = estimateOf(sessions);
    const beta = VALUES['driver:ai-population']?.['driver-pace.ratingGuess'] as ProfileValue;
    const h = 1e-3 * Math.abs(num(beta));
    const at = (b: number): ProfileValues => estimateOf(sessions, merged(VALUES, { 'driver:ai-population': { 'driver-pace.ratingGuess': { ...beta, value: { known: true, value: b, at: 0 } } } }));
    const up = at(num(beta) + h);
    const down = at(num(beta) - h);
    let moved = 0;
    for (const c of TEAMS) {
      const fd = (offsetIn(up, c) - offsetIn(down, c)) / (2 * h);
      const s = out[c]?.[KEY]?.sensitivities?.[BETA_REF] ?? 0;
      expect(Math.abs(s - fd), `${c}: sensitivity ${s}, finite difference ${fd}`).toBeLessThanOrEqual(0.02 * Math.abs(fd) + 1e-6);
      if (Math.abs(fd) > 1e-3) moved += 1;
    }
    // the teams' drivers are rated apart, so β moves some car
    expect(moved).toBeGreaterThan(0);
    for (const [profile, byKey] of Object.entries(out)) {
      for (const [k, v] of Object.entries(byKey)) {
        const named = Object.entries(v.sensitivities ?? {}).filter(([ref, s]) => GAME_STATED_INPUTS.some((r) => ref.endsWith(`|${r}`)) && s !== 0);
        expect(named, `${profile} ${k}`).toEqual([]);
      }
    }
  });

  it('the subtracted term is the one owner\'s (C43; B11FIX): car-pace calls shared/rating-default\'s aiRatingDefault and holds no copy of β · (pace − r_ref)', () => {
    const code = CAR_PACE_CODE();
    expect(code).toMatch(/from\s+'\.\.\/shared\/rating-default\.ts'/);
    expect(code).toMatch(/\baiRatingDefault\s*\(/);
    expect(code, 'a product with a difference against a reference').not.toMatch(RATING_FORMULA);
  });

  it('β is read (the learned value, R89), never fitted by car-pace: a β twice the declared one, in the laps and the snapshot alike, gives the same car values', () => {
    const declared = estimateOf(pushes(35, offsets));
    const doubled = estimateOf(pushes(35, offsets, { beta: 2 * BETA }), carValues({ beta: 2 * BETA }));
    // 1e-5: laps are whole ms (E7 Q2 a)
    sameCars(doubled, declared, 1e-5);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: against the field reference, net of every learned value (R42, R44, R46, R49)', () => {
  const offsets = plantedOffsets(createRng(41));

  it('a field level common to every car (E) moves no car value', () => {
    const rng = (seed: number) => createRng(seed);
    const flat = estimateOf([pushSession({ ref: 'e0', rng: rng(42), offsets, level: 0 })]);
    const high = estimateOf([pushSession({ ref: 'e1', rng: rng(42), offsets, level: 0.01 })]);
    for (const c of TEAMS) expect(Math.abs(offsetIn(high, c) - offsetIn(flat, c)), c).toBeLessThanOrEqual(0.02 * Math.abs(offsetIn(flat, c)) + 1e-6);
  });

  it('a team on a softer compound is not read as a faster car: its fresh offset and loss curve are subtracted (reads tyre-pace.*)', () => {
    const soft = estimateOf(pushes(43, offsets, { code: (team) => (team === 4 ? CODE.C5 : defaultCode(team, 0)) }));
    const same = estimateOf(pushes(43, offsets, { code: (team) => (team === 4 ? CODE.C3 : defaultCode(team, 0)) }));
    nearCars(soft, same, 1e-6);
  });

  it('a team carrying 20 kg more fuel is not read as a slower car: γ × fuel is subtracted (reads track-evolution.fuel-evolution)', () => {
    const heavy = estimateOf(pushes(44, offsets, { fuel: (slot) => defaultFuel(slot) + (Math.floor(slot / 2) === 5 ? 20 : 0) }));
    const light = estimateOf(pushes(44, offsets));
    nearCars(heavy, light, 1e-6);
  });

  it('a person’s laps teach no car value and enter no other car’s reference (each team’s AI laps only; the AI stage)', () => {
    const slow = estimateOf(pushes(45, offsets, { human: [6], extraMs: (slot) => (slot === 6 ? 3000 : 0) }));
    const usual = estimateOf(pushes(45, offsets, { human: [6] }));
    sameCars(slow, usual);
  });

  it('the planted offsets come back from three push sessions (each within 2 spreads, ≥ 9 of 10 teams)', () => {
    const out = estimateOf(pushes(46, offsets));
    const hits = TEAMS.filter((c) => Math.abs(offsetIn(out, c) - (offsets[c] as number)) <= 2 * (out[c]?.[KEY] as ProfileValue).total).length;
    expect(hits).toBeGreaterThanOrEqual(9);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace estimator: the residual as a fraction of the read T, session-levels.base (TRULE; ruling E11 Q2 b; C3, C43, C62a)', () => {
  /** `values` with track 3's base (pooled and every race-length setting's copy) at `x(T)`, or removed (`x` gives null). */
  const withBase = (values: ProfileValues, x: (t: number) => number | null): ProfileValues => {
    const next: Record<string, ProfileValue> = {};
    for (const [k, v] of Object.entries(values['track:3'] ?? {})) {
      if (k !== BASE_KEY && !k.startsWith(`${BASE_KEY}#`)) {
        next[k] = v;
        continue;
      }
      const y = x(num(v));
      if (y !== null) next[k] = pv(y, v.total);
    }
    return { ...values, 'track:3': next };
  };
  /** The planted offsets as every car's prior (and read value), so the other cars' full residuals carry no car term; a small learned lap noise (no shrinkage to speak of). */
  const plantedAsPrior = (values: ProfileValues, offsets: Readonly<Record<ProfileId, number>>): ProfileValues =>
    merged(values, Object.fromEntries(Object.entries(offsets).map(([c, x]) => [c, { [KEY]: pv(x, 0.0005) }])), lapNoiseValues(15, undefined, AI_DRIVERS));
  /** Three push sessions at `SPLIT` without lap noise (whole ms only), each at the field level `level`. */
  const exactPushes = (seed: number, level: number, o: Partial<Parameters<typeof pushSession>[0]> = {}): DeepReadonly<SessionSlice>[] =>
    pushes(seed, SPLIT, { noiseMs: 0, ...o, level });

  it('the planted offsets come back where each session’s median clean lap sits ≈ 5 % above T (a field level of +5 %): within 1e-5 of ±0.6 %, well below the T / median effect (≈ 3e-4)', () => {
    const values = plantedAsPrior(VALUES, SPLIT);
    for (const level of [0, 0.05]) {
      const out = estimateOf(exactPushes(61, level), values);
      for (const c of TEAMS) expect(Math.abs(offsetIn(out, c) - (SPLIT[c] as number)), `level ${level} ${c}: ${offsetIn(out, c)}`).toBeLessThanOrEqual(1e-5);
    }
  });

  it('a field level common to every car scales nothing: +5 % leaves every car’s value within 1e-6 of the level-0 one', () => {
    const values = plantedAsPrior(VALUES, SPLIT);
    nearCars(estimateOf(exactPushes(62, 0.05), values), estimateOf(exactPushes(62, 0), values), 1e-6);
  });

  it('a session whose track has no session-levels.base teaches nothing (C3; never a fallback to the median): every car at its parent 0, no session', () => {
    const out = estimateOf(pushes(63, SPLIT), withBase(VALUES, () => null));
    for (const c of TEAMS) {
      const v = out[c]?.[KEY];
      expect(v, c).toBeDefined();
      expect(num(v), c).toBe(0);
      const src = (v as ProfileValue).source;
      expect(src.kind === 'learned' ? src.sessions.length : 0, c).toBe(0);
    }
  });

  it('a session without a base added to sessions with one changes no car value', () => {
    const base = pushes(64, SPLIT);
    const other = pushSession({ ref: 'no-base', track: 'track:77', tMs: 80_000, rng: createRng(65), offsets: plantedOffsets(createRng(66)) });
    const values = merged(VALUES, { 'track:77': { 'track-evolution.evolution': pv(EVOLUTION, 1e-6), 'track-evolution.fuelEffect': pv(FUEL_EFFECT, 1) } });
    sameCars(estimateOf([...base, other], values), estimateOf(base, values));
  });

  it('the read T appears in each learned car value’s sensitivities: where every lap-formula fraction but the car’s is 0 (all on C3, drivers at r_ref), ∂ value / ∂ T = −value / T (value = residual ÷ T)', () => {
    const atRef = (): number => R_REF;
    const values = plantedAsPrior(carValues({ rating: atRef }), SPLIT);
    const out = estimateOf(exactPushes(67, 0.03, { rating: atRef, code: () => CODE.C3 }), values);
    for (const c of ['car:0', 'car:1'] as const) {
      const v = out[c]?.[KEY] as ProfileValue;
      const s = v.sensitivities[`track:3|${BASE_KEY}`];
      expect(s, `${c}: no sensitivity to track:3|${BASE_KEY}`).toBeDefined();
      expect(Math.abs((s as number) - -num(v) / 90_000), `${c}: ${s} vs ${-num(v) / 90_000}`).toBeLessThanOrEqual(0.1 * Math.abs(num(v) / 90_000));
    }
  });

  it('its sensitivity to the read T matches the estimate’s finite difference in T (the laps fixed, the snapshot’s T moved ± 20 ms)', () => {
    const values = plantedAsPrior(VALUES, SPLIT);
    const sessions = pushes(68, SPLIT, { level: 0.03 });
    const out = estimateOf(sessions, values);
    const up = estimateOf(sessions, withBase(values, (t) => t + 20));
    const down = estimateOf(sessions, withBase(values, (t) => t - 20));
    for (const c of ['car:0', 'car:1', 'car:5'] as const) {
      const fd = (offsetIn(up, c) - offsetIn(down, c)) / 40;
      const s = (out[c]?.[KEY] as ProfileValue).sensitivities[`track:3|${BASE_KEY}`] ?? 0;
      // + 2e-9: the solve's fixed penalty weights leave a ~1e-9 gap (TRULE ruling Q1 a), which dominates for a car at 0
      expect(Math.abs(s - fd), `${c}: ${s} vs ${fd}`).toBeLessThanOrEqual(0.05 * Math.abs(fd) + 2e-9);
    }
  });

  it('how it isolates the value names the read T (session-levels.base), never the median lap', () => {
    const e = E();
    expect(e.isolatedBy).toMatch(/session-levels\.base/);
    expect(e.isolatedBy).not.toMatch(/median/);
  });
});
