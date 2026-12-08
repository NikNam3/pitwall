// E4 (race model Plan 2; design §8, math §2.1, §3.2; R36, R44, R48, R57, R60, R61, R68, R80; review F5; C3, C8, C31,
// C62a, C86): `track-evolution`'s one estimator, `fuel-evolution` → `track-evolution.fuelEffect` (γ, kind 2, inside the
// evolution term) and `track-evolution.evolution` (kind 1, the field's level), a block (R36: in a race fuel and
// evolution both run with the lap number). Its measurement: a session's dry clean laps outside warm-up windows
// (`warmupWindow`) against session progress (R48) and fuel, as within-car contrasts (each car's laps against its own
// session mean, so car and driver offsets cancel; never `fieldReference`, review F5), the tyre part of `statePartMs`
// subtracted (fresh offset, `lossScale × lossCurveAtMs`, R80). It passes `checkEstimator`; the row's own tests pin what
// the measurement takes, the block's covariance and the one level on the evolution term.
import { describe, expect, it } from 'vitest';
import type { Ms, ProfileId } from '@pitwall/domain';
import { progressLapsAt } from '../../src/shared/lap-formula/index.ts';
import { chainOrder, createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, TRACK_EVOLUTION_ESTIMATORS, TYRE_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import {
  aiSeats,
  catalogueKeys,
  CTX,
  docParents,
  evoSession,
  EVOLUTION,
  FUEL_EFFECT,
  genSession,
  ID,
  merged,
  noDataSlice,
  noTyreValues,
  normal,
  num,
  pick,
  PLANTED,
  ref,
  roundOf,
  simulate,
  statistics,
  TYRE_PACE_IDS,
  valuesFor,
  type PlantedTrack,
  type Seat,
  type SessionOptions,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;

const E = (): AnyEstimator => pick(TRACK_EVOLUTION_ESTIMATORS as readonly AnyEstimator[] | undefined, ID);

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const statOf = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[]): unknown => slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);

/** The estimate over `slices` with `values` (default `valuesFor()`) read as prior and read values. */
const estimateOver = (slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues> = valuesFor()): ProfileValues => {
  const e = E();
  const read = lookup(values);
  return e.estimate(statOf(e, slices), read, read, CTX);
};

/** The planted track 1 (T 85 s, γ 24 ms/kg, evolution −0.012 % of lap per lap). */
const T1: PlantedTrack = PLANTED[0]!;
const TRACK = T1.track;

/** `n` rounds of two practices and a race on track 1, seeded `seed`, with `o` for every session. */
const rounds = (seed: number, n: number, o: Partial<SessionOptions> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  return Array.from({ length: n }, (_, i) => roundOf(T1, rng, i, o)).flat();
};

/** `n` sessions of `kind` on track 1, each its own round, seeded `seed`. */
const sessions = (seed: number, n: number, kind: 'practice' | 'qualifying' | 'race', o: Partial<SessionOptions> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  return Array.from({ length: n }, (_, i) => evoSession({ ref: `${kind}-${seed}-${i}`, kind, track: TRACK, tMs: T1.tMs, rng, evolution: T1.evolution, gamma: T1.gamma, ...o }));
};

/** Both values of track 1 the same in `a` and `b` (to `tol`, relative). */
const same = (a: ProfileValues, b: ProfileValues, tol = 1e-9): void => {
  for (const key of [FUEL_EFFECT, EVOLUTION]) expect(closeTo(b[TRACK]?.[key], a[TRACK]?.[key], tol), key).toBe(true);
};

/** Both values of track 1 the same within `share` of their total spread. */
const near = (a: ProfileValues, b: ProfileValues, share: number): void => {
  for (const key of [FUEL_EFFECT, EVOLUTION]) {
    const x = a[TRACK]?.[key];
    expect(Math.abs(num(b[TRACK]?.[key]) - num(x)), key).toBeLessThanOrEqual(share * (x?.total ?? 0));
  }
};

/** The block covariance of track 1's γ and evolution: each one's variance and their covariance, from their `block`. */
const blockOf = (out: ProfileValues, track: ProfileId = TRACK): { vGamma: number; vEvo: number; c: number; cBack: number; ids: (string | undefined)[] } => {
  const g = out[track]?.[FUEL_EFFECT];
  const v = out[track]?.[EVOLUTION];
  const rg = ref(track, FUEL_EFFECT);
  const rv = ref(track, EVOLUTION);
  return {
    vGamma: g?.block?.covariance[rg] ?? Number.NaN,
    vEvo: v?.block?.covariance[rv] ?? Number.NaN,
    c: g?.block?.covariance[rv] ?? Number.NaN,
    cBack: v?.block?.covariance[rg] ?? Number.NaN,
    ids: [g?.block?.id, v?.block?.id],
  };
};
const correlation = (b: ReturnType<typeof blockOf>): number => b.c / Math.sqrt(b.vGamma * b.vEvo);

describe("the simulation's session progress is L1's (R48; a check of this file's support, no estimator)", () => {
  it("every push lap's evolution part is T · evolution · progressLapsAt(laps, its start), in practice and in a race", () => {
    for (const kind of ['practice', 'race'] as const) {
      const s = evoSession({ ref: `check-${kind}`, kind, track: TRACK, tMs: 100_000, rng: createRng(1), evolution: 0.001, gamma: 0, noiseMs: 0, carOffsetMs: () => 0, scale: 0, freshOffsets: false, warmupMs: [0, 0] });
      const laps = s.projection.laps;
      for (const l of laps.filter((x) => !x.inLap && !x.outLap)) {
        const progress = progressLapsAt(laps, (l.completedAt - l.lapTimeMs) as Ms);
        expect(Math.abs(l.lapTimeMs - 100_000 * (1 + 0.001 * progress)), `${kind} car ${l.carId} lap ${l.lapNumber}`).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe('fuel-evolution: the declaration (P0 catalogue; entry-keys §1, §3; design §8; R36)', () => {
  it('holds exactly the one estimator of the row: track-evolution.fuel-evolution', () => {
    expect([...((TRACK_EVOLUTION_ESTIMATORS as readonly AnyEstimator[] | undefined) ?? [])].map((e) => e.id)).toEqual([ID]);
  });

  it('entries as the catalogue’s (fuelEffect, evolution and their generated spreads), quick, version bumped (D16), unit track-evolution, a block with its reason, no levelReads', () => {
    const e = E();
    const catalogue = catalogueKeys(ID);
    expect(e.unit).toBe('track-evolution');
    expect(e.kind).toBe('quick');
    // ported (FIXRUN5 CHAIN): D16, the block's sessions changed (D4)
    expect(e.version).toBeGreaterThan(1);
    expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
    expect((e.blockBecause ?? '').trim().length).toBeGreaterThan(0);
    expect(e.entries).toEqual(expect.arrayContaining([FUEL_EFFECT, EVOLUTION]));
    for (const k of e.entries) expect(catalogue).toContain(k);
    for (const k of catalogue.filter((c) => !c.includes('#'))) expect(e.entries).toContain(k);
    expect(e.levelReads ?? []).toEqual([]);
  });

  it('parents exactly entry-keys §3', () => {
    expect(E().parents).toEqual(docParents(ID));
  });

  it('reads tyre-pace.* (the row): the fresh offset, the loss curve and the loss scale it subtracts, nothing outside tyre-pace', () => {
    const reads = [...E().reads];
    expect(reads).toEqual(expect.arrayContaining([TYRE_PACE_IDS.freshOffset, TYRE_PACE_IDS.lossCurve, TYRE_PACE_IDS.lossScale]));
    for (const r of reads) expect(Object.values(TYRE_PACE_IDS) as string[]).toContain(r);
  });

  it('chain order: every tyre-pace estimator it reads comes before it', () => {
    const order = chainOrder([...(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[]), E()]).map((e) => e.id);
    for (const r of E().reads) expect(order.indexOf(r), r).toBeLessThan(order.indexOf(ID));
  });

  it('both entries are per race-length setting (R68): estimateGroup is defined', () => {
    expect(typeof E().estimateGroup).toBe('function');
  });
});

describe('fuel-evolution: checkEstimator (C86; M8 observe properties)', () => {
  it("passes checkEstimator, recovering each planted track's γ (24, 36 ms/kg) and evolution (−0.012 %, −0.004 % of lap per lap)", () => {
    const e = E();
    checkEstimator(e, {
      gen: statistics(e, genSession),
      simulate,
      noData: (profile) => {
        const slice = noDataSlice(profile);
        return slice === null ? e.empty : e.measure(slice, CTX);
      },
      values: valuesFor(),
      entries: ALL_ENTRIES,
      zeroPoints: ZERO_POINTS,
      ctx: CTX,
    });
  }, 900_000);
});

describe('fuel-evolution: what the block learns (R36, R48; design §8)', () => {
  it('practice programmes at three fuel loads and a race give the planted γ and evolution back: within 2 ms/kg and 0.001 % of lap per lap', () => {
    const out = estimateOver(rounds(11, 3, { noiseMs: 60 }));
    expect(Math.abs(num(out[TRACK]?.[FUEL_EFFECT]) - T1.gamma)).toBeLessThan(2);
    expect(Math.abs(num(out[TRACK]?.[EVOLUTION]) - T1.evolution)).toBeLessThan(0.00001);
  });

  it('fuel and evolution with their covariance: both values carry one block, its covariance symmetric and not 0', () => {
    const b = blockOf(estimateOver(rounds(13, 2)));
    expect(b.ids[0]).toBeDefined();
    expect(b.ids[0]).toBe(b.ids[1]);
    expect(b.vGamma).toBeGreaterThan(0);
    expect(b.vEvo).toBeGreaterThan(0);
    expect(b.c).not.toBe(0);
    expect(b.cBack).toBeCloseTo(b.c, 12);
  });

  it('fuel and evolution with their covariance: races alone (fuel falls with the lap number) tie them strongly (|ρ| > 0.5); practice programmes at three fuel loads untie them and narrow γ', () => {
    const races = sessions(15, 3, 'race');
    const racesOnly = estimateOver(races);
    const withPractice = estimateOver([...races, ...sessions(16, 4, 'practice')]);
    const tied = Math.abs(correlation(blockOf(racesOnly)));
    const untied = Math.abs(correlation(blockOf(withPractice)));
    expect(tied).toBeGreaterThan(0.5);
    expect(untied).toBeLessThan(tied);
    expect(withPractice[TRACK]?.[FUEL_EFFECT]?.total ?? Infinity).toBeLessThan(0.5 * (racesOnly[TRACK]?.[FUEL_EFFECT]?.total ?? 0));
  });

  it('a field-wide gain is learned (never against fieldReference, review F5): every car 0.03 % of lap faster per lap of progress gives evolution near −0.0003', () => {
    const out = estimateOver(rounds(17, 2, { evolution: -0.0003, noiseMs: 60 }));
    expect(Math.abs(num(out[TRACK]?.[EVOLUTION]) + 0.0003)).toBeLessThan(0.00002);
  });

  it('within-car contrasts: car and driver offsets cancel (each car against its own session mean): car offsets of 0 or ±2 s move neither value beyond 0.1 of its spread', () => {
    const flat = estimateOver(rounds(19, 2, { carOffsetMs: () => 0 }));
    const spread = estimateOver(rounds(19, 2, { carOffsetMs: (c) => 450 * (c - 4.5) }));
    near(flat, spread, 0.1);
  });
});

describe('fuel-evolution: which laps it takes (cleanLap, warmupWindow, dryLap, the cut, C8)', () => {
  it("the tyre part is statePartMs's, subtracted (R80): laps carrying the fresh offsets and lossScale × curve with those learned give the values of the same laps without any tyre part", () => {
    const withTyres = estimateOver(rounds(31, 2, { warmupMs: [0, 0] }));
    const without = estimateOver(rounds(31, 2, { warmupMs: [0, 0], scale: 0, freshOffsets: false }), merged(valuesFor(), noTyreValues()));
    near(withTyres, without, 0.05);
  });

  it('reads the learned loss scale (tyre-pace.lossScale at the session’s setting): the same laps with the scale read as 0.5 instead of 1.3 give another evolution', () => {
    const slices = rounds(33, 2);
    const right = estimateOver(slices);
    const wrong = estimateOver(slices, valuesFor({ scale: 0.5 }));
    expect(Math.abs(num(wrong[TRACK]?.[EVOLUTION]) - num(right[TRACK]?.[EVOLUTION]))).toBeGreaterThan(right[TRACK]?.[EVOLUTION]?.total ?? Infinity);
  });

  it('warm-up windows, in-laps and out-laps teach nothing (warmupWindow, cleanLap): 5 s more on them moves no value', () => {
    // a practice run is out-lap, five push laps, in-lap (seven laps, a new set): its out-lap and first push lap are the
    // set's first two laps; a race's set begins on lap 1 and on the out-lap after its in-lap 8 + c % 6
    const practice = (_: number, l: number): number => ([0, 1, 6].includes((l - 1) % 7) ? 5000 : 0);
    same(estimateOver(sessions(35, 3, 'practice')), estimateOver(sessions(35, 3, 'practice', { extra: practice })));
    const race = (car: number, l: number): number => (l <= 2 || (l >= 8 + (car % 6) && l <= 10 + (car % 6)) ? 5000 : 0);
    same(estimateOver(sessions(36, 3, 'race')), estimateOver(sessions(36, 3, 'race', { extra: race })));
  });

  it('neutralised laps teach nothing (shared/neutralised.ts via cleanLap): race laps 12–14 under SC, 20 s slower, move no value', () => {
    const scShare = (_: number, l: number): number => (l >= 12 && l <= 14 ? 1 : 0);
    const a = estimateOver(sessions(37, 3, 'race', { scShare }));
    const b = estimateOver(sessions(37, 3, 'race', { scShare, extra: (_, l) => (l >= 12 && l <= 14 ? 20_000 : 0) }));
    same(a, b);
  });

  it('invalid laps teach nothing (cleanLap)', () => {
    const invalid = (car: number, l: number): boolean => car === 3 && l > 15;
    const a = estimateOver(sessions(39, 3, 'race', { invalid }));
    const b = estimateOver(sessions(39, 3, 'race', { invalid, extra: (car, l) => (car === 3 && l > 15 ? 4000 : 0) }));
    same(a, b);
  });

  it('a wet session teaches nothing (dryLap): a race in rain, 0.1 % of lap slower per lap, changes no value', () => {
    const base = rounds(41, 1);
    const wet = sessions(42, 1, 'race', { rain: true, evolution: 0.001 });
    same(estimateOver(base), estimateOver([...base, ...wet]));
  });

  it("AI-driven laps only (the cut, R44, R60: a person's laps never move a shared value): a person's laps 0.1 s slower per lap move neither value", () => {
    const seats: Seat[] = [...aiSeats(9), { human: 'driver:person:p1', car: 'car:4' }];
    const values = valuesFor({ drivers: ['driver:ai:1', 'driver:ai:2', 'driver:ai:3', 'driver:ai:4', 'driver:ai:5', 'driver:ai:6', 'driver:ai:7', 'driver:ai:8', 'driver:ai:9', 'driver:person:p1'] });
    const a = estimateOver(rounds(43, 2, { seats }), values);
    const b = estimateOver(rounds(43, 2, { seats, extra: (car, l) => (car === 9 ? 100 * l : 0) }), values);
    same(a, b);
    for (const k of Object.keys(a['track:population'] ?? {})) expect(closeTo(b['track:population']?.[k], a['track:population']?.[k]), k).toBe(true);
  });

  it('wear realism hides is skipped, never read around (C8): a car whose wear is hidden, its laps 0.1 s slower per lap, moves no value', () => {
    const hideWear = (car: number): boolean => car === 5;
    const a = estimateOver(rounds(45, 2, { hideWear }));
    const b = estimateOver(rounds(45, 2, { hideWear, extra: (car, l) => (car === 5 ? 100 * l : 0) }));
    same(a, b);
  });

  it('fuel realism hides is skipped, never read around (C8): a car whose fuel is hidden, its laps 0.1 s slower per lap, moves no value', () => {
    const hideFuel = (car: number): boolean => car === 6;
    const a = estimateOver(rounds(47, 2, { hideFuel }));
    const b = estimateOver(rounds(47, 2, { hideFuel, extra: (car, l) => (car === 6 ? 100 * l : 0) }));
    same(a, b);
  });

  it('practice, qualifying and race teach evolution (teaches): qualifying alone at constant fuel per run moves evolution toward the planted −0.012 %', () => {
    const prior = num(valuesFor()[TRACK]?.[EVOLUTION]);
    for (const kind of ['practice', 'qualifying', 'race'] as const) {
      const out = estimateOver(sessions(49, 6, kind, { noiseMs: 40 }));
      const v = out[TRACK]?.[EVOLUTION];
      if (kind === 'race') {
        // races alone barely separate γ from evolution (fuel and lap run together, R36): they move it toward the planted
        // value and recover it within 2 reported spreads, never a fixed shift (E4 round 2 Q1 a)
        expect(num(v) - prior, kind).toBeLessThan(0);
        expect(Math.abs(num(v) - -0.00012), kind).toBeLessThanOrEqual(2 * (v?.total ?? 0));
      } else expect(num(v) - prior, kind).toBeLessThan(-0.00006);
    }
  });
});

describe('fuel-evolution: one level on the evolution term (R36; math §3.2: kind 1 evolution, kind 2 γ)', () => {
  it("kind 1 on evolution only (R61): each track with sessions gets its own evolution round and session τ; γ has no τ of its own", () => {
    const out = estimateOver([...rounds(51, 2), ...PLANTED.slice(1).flatMap((t) => roundOf(t, createRng(52), 0))]);
    for (const t of PLANTED) {
      expect(num(out[t.track]?.[`${EVOLUTION}.tauRound`]), t.track).toBeGreaterThan(0);
      expect(num(out[t.track]?.[`${EVOLUTION}.tauSession`]), t.track).toBeGreaterThan(0);
    }
    for (const byKey of Object.values(out)) for (const k of Object.keys(byKey)) expect(k.startsWith(`${FUEL_EFFECT}.tau`) && !k.endsWith('.tauBetween'), k).toBe(false);
  });

  it("observe reports this session's evolution (θ_s, the term's level): a race with evolution −0.03 % against a learned −0.012 % observes about −0.03 %", () => {
    const [race] = sessions(53, 1, 'race', { evolution: -0.0003, noiseMs: 60 });
    const obs = E().observe(E().measure(race!, CTX), lookup(valuesFor()), CTX);
    const target = ref(TRACK, EVOLUTION);
    const direct = obs.values[target];
    const inBlock = obs.blocks.find((b) => b.refs.includes(target));
    const value = direct?.kind === 'normal' ? direct.value : inBlock === undefined ? undefined : inBlock.values[inBlock.refs.indexOf(target)];
    const variance = direct?.kind === 'normal' ? direct.variance : inBlock === undefined ? undefined : inBlock.covariance[inBlock.refs.indexOf(target)]?.[inBlock.refs.indexOf(target)];
    expect(value).toBeDefined();
    expect(Math.abs((value as number) + 0.0003)).toBeLessThan(3 * Math.sqrt(variance as number) + 0.00001);
  });

  it("a planted race-to-race spread of the evolution comes back as its session τ: 0.02 % against 0.002 % of lap per lap, 14 sprint weekends of two races", () => {
    const tauOf = (tau: number): number => {
      const rng = createRng(5455);
      const slices = Array.from({ length: 14 }, (_, w) =>
        (['sprint', 'race'] as const).map((r) =>
          evoSession({ ref: `w${w}-${r}`, weekend: `w${w}`, kind: 'race', track: TRACK, tMs: T1.tMs, rng, gamma: T1.gamma, evolution: T1.evolution + tau * normal(rng), noiseMs: 40 }),
        ),
      ).flat();
      return num(estimateOver(slices, valuesFor({ noiseMs: 40 }))[TRACK]?.[`${EVOLUTION}.tauSession`]);
    };
    const wide = tauOf(0.0002);
    const narrow = tauOf(0.00002);
    expect(Math.abs(wide / 0.0002 - 1)).toBeLessThan(0.4);
    expect(wide).toBeGreaterThan(2 * narrow);
  }, 300_000);

  it('a track with no laps is its parent (R61, R63): the track population’s γ and evolution', () => {
    const values = valuesFor();
    const out = estimateOver([...rounds(57, 1), noDataSlice('track:77')!], values);
    for (const key of [FUEL_EFFECT, EVOLUTION]) {
      const pop = out['track:population']?.[key] ?? values['track:population']?.[key];
      expect(num(out['track:77']?.[key]), key).toBeCloseTo(num(pop), 9);
    }
  });
});

describe('fuel-evolution: per race-length setting (R68; M7a pools the settings)', () => {
  it("estimateGroup gives one setting group's data-only block of γ and evolution near the planted values (flat prior, no parent)", () => {
    const e = E();
    if (e.estimateGroup === undefined) throw new Error('no estimateGroup');
    const g = e.estimateGroup(statOf(e, rounds(59, 3, { noiseMs: 60 })), lookup(valuesFor()), {}, CTX);
    const rg = ref(TRACK, FUEL_EFFECT);
    const rv = ref(TRACK, EVOLUTION);
    const block = g.blocks.find((b) => b.refs.includes(rg) && b.refs.includes(rv));
    expect(block).toBeDefined();
    const at = (r: string): { value: number; se: number } => {
      const i = block!.refs.indexOf(r as never);
      return { value: block!.value[i] as number, se: Math.sqrt(block!.cov[i]?.[i] as number) };
    };
    expect(Math.abs(at(rg).value - T1.gamma)).toBeLessThan(3 * at(rg).se + 0.5);
    expect(Math.abs(at(rv).value - T1.evolution)).toBeLessThan(3 * at(rv).se + 0.000002);
  });
});
