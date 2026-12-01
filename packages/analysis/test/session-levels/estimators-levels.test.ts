// `session-levels`' second estimator (race model Plan 2 E8; design §4, §8 (the levels block); math §3, §3.2, §5.4,
// §8.1, §9.6; entry keys §1–§3; R44, R51, R53, R54, R61, R63; review F6, I6, J7, K8; C31, C62a, C86):
// `session-levels.levels` learns the block of each track's base lap T (`session-levels.base`, kind 1, the field's term),
// each track's τ_W (`session-levels.base.tauRound`, kind 3, toward the global one on `track:population`, with the spread
// of log τ_W between tracks), the global AI difficulty slope δ_diff (`session-levels.difficultySlope`, kind 2, on
// `driver:ai-population`) and the spread of T between tracks (`session-levels.base.tauBetween`). τ_S is E5's, read and
// fixed (review F6). Two steps (R51, R53): step 1 learns δ_diff and τ_W together from one track's rounds at different
// lobby difficulties (T cancels, W integrated out with that τ_W), age-weighted (its sums go through `discount`), AI laps
// only (R54); step 2 fits T per track, unweighted, with both fixed, carrying secant sensitivities to them (math §8.1),
// the block holding no T–δ_diff covariance (review I6). Push sessions only (R44), laps outside warm-up windows, every
// learned offset fixed (R40, R44); equal-car sessions teach nothing (design §4).
//
// Every planted number here is the test's own; research numbers appear only as declared defaults.
import { describe, expect, it } from 'vitest';
import { type ChainedValue, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { brokenProperty, checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { SESSION_LEVELS_ESTIMATORS } from '../../src/session-levels/estimators.ts';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import { chainCovariance } from '../../src/shared/estimation/index.ts';
import {
  AI_FIELD,
  AI_POPULATION,
  BASE,
  BASE_BETWEEN,
  CTX,
  DELTA,
  docParents,
  levelRounds,
  levelsValues,
  LEVELS_ID,
  LEVELS_READS,
  measuredGen,
  mergeValues,
  noDataOf,
  num,
  patternRounds,
  person,
  pushSlice,
  RACE_MODE,
  DIFFICULTY_SLOPE,
  simulateLevels,
  TAU_SESSION_ID,
  TAU_W,
  TAU_W_BETWEEN,
  TRACK_POPULATION,
  TRACK_T,
  type PushCar,
  type PushSession,
} from './support.ts';

const SLOW = 300_000;

const levels = (): Estimator<unknown> => {
  const e = (SESSION_LEVELS_ESTIMATORS ?? []).find((x) => x.id === LEVELS_ID);
  if (e === undefined) throw new Error(`no estimator ${LEVELS_ID} in SESSION_LEVELS_ESTIMATORS`);
  return e as Estimator<unknown>;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** Each session measured, discounted by `weight(session)` (the runner's age weight, R26; default 1: none), combined in order. */
const statOf = (sessions: readonly PushSession[], weight: (s: PushSession) => number = () => 1): unknown => {
  const e = levels();
  return sessions.reduce((acc, s) => {
    const m = e.measure(pushSlice(s), CTX);
    const w = weight(s);
    return e.combine(acc, w === 1 ? m : e.discount(m, w));
  }, e.empty);
};

/** The estimate over `sessions` reading `values` as prior and read values. */
const estimateOf = (sessions: readonly PushSession[], values: ProfileValues = levelsValues(), weight?: (s: PushSession) => number): ProfileValues =>
  levels().estimate(statOf(sessions, weight), lookup(values), lookup(values), CTX);

const at = (out: ProfileValues, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out[profile]?.[key];
  if (v === undefined) throw new Error(`the estimate holds no ${profile}|${key}`);
  return v;
};
const deltaOf = (out: ProfileValues) => at(out, AI_POPULATION, DELTA);

/** A value's number and spreads. */
const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value, total: v.total, own: v.own });
const coreOf = (out: ProfileValues) => Object.fromEntries(Object.entries(out).map(([p, byKey]) => [p, Object.fromEntries(Object.entries(byKey).map(([k, v]) => [k, core(v)]))]));
/** Two estimates that learned the same (every value's number and spreads, to `tol` relative). */
const same = (a: ProfileValues, b: ProfileValues, tol = 1e-9): boolean => Object.keys(a).length > 0 && closeTo(coreOf(a), coreOf(b), tol);
const sameValue = (a: DeepReadonly<ProfileValue>, b: DeepReadonly<ProfileValue>, tol = 1e-9): boolean => closeTo(core(a), core(b), tol);

/** Within `k` of its total spreads of `truth`. */
const within = (v: DeepReadonly<ProfileValue> | undefined, truth: number, k = 2): boolean => v !== undefined && Math.abs(num(v) - truth) <= k * v.total;

/**
 * Track 3's rounds at four lobby difficulties (70 … 100, mean 85: T's link to δ_diff is not 0) and track 5's at the
 * reverse cycle, every AI driver's slope planted at `slope`: the data δ_diff learns from.
 */
const SPREAD_ROUNDS = (slope: number, o: { t3?: number; t5?: number } = {}): PushSession[] => [
  ...levelRounds('track:3', patternRounds('track:3', 12, [70, 80, 90, 100]), { slope, ...(o.t3 !== undefined && { tMs: o.t3 }) }),
  ...levelRounds('track:5', patternRounds('track:5', 12, [100, 90, 80, 70]), { slope, ...(o.t5 !== undefined && { tMs: o.t5 }) }),
];

/** Track 3's nine rounds at 70, 80 and 90 only (mean 80), their round levels ± 0.2 % by threes (uncorrelated with the difficulty). */
const LOW_ROUNDS = (slope: number): PushSession[] =>
  levelRounds(
    'track:3',
    Array.from({ length: 9 }, (_, r) => ({ round: `track:3-low-r${r}`, w: [0.002, -0.002, 0][Math.floor(r / 3)] as number, difficulty: [70, 80, 90][r % 3] as number })),
    { slope },
  );

// ---------------------------------------------------------------------------------------------------------------------

describe('the declarations (C62a; entry keys §1, §3; the plan row E8)', () => {
  it('one estimator, session-levels.levels, after tau-session in the unit\'s list, learning T, τ_W, their between spreads and δ_diff as one block (its reason stated)', () => {
    const ids = SESSION_LEVELS_ESTIMATORS.map((x) => x.id);
    expect(ids).toContain(TAU_SESSION_ID);
    expect(ids.indexOf(LEVELS_ID)).toBeGreaterThan(ids.indexOf(TAU_SESSION_ID));
    const e = levels();
    expect(e.unit).toBe('session-levels');
    expect([...e.entries].sort()).toEqual([BASE, BASE_BETWEEN, TAU_W, TAU_W_BETWEEN, DELTA].sort());
    expect((e.blockBecause ?? '').trim()).not.toBe('');
    expect(e.version).toBe(1);
    expect(e.isolatedBy.trim()).not.toBe('');
    expect(e.kind).toBe('quick');
    expect(() => defineEstimator('session-levels', e)).not.toThrow();
  });

  it('the catalogue names it as the estimator of each of its entries', () => {
    for (const key of [BASE, BASE_BETWEEN, TAU_W, TAU_W_BETWEEN, DELTA]) expect(ALL_ENTRIES.find((d) => d.key === key)?.estimator, key).toBe(LEVELS_ID);
  });

  it("reads E5's τ_S, the car offsets, the push pace, tyre-pace's estimators and γ with evolution; no level reads (R40: E reads no level)", () => {
    const e = levels();
    expect([...e.reads].sort()).toEqual([...LEVELS_READS].sort());
    expect(e.levelReads ?? []).toEqual([]);
  });

  it('parents exactly as entry keys §3: a track\'s T and τ_W their population\'s; the global T, τ_W, both between spreads and δ_diff roots', () => {
    const parents = levels().parents;
    expect(parents).toEqual(docParents(LEVELS_ID));
    expect(parents[BASE]?.track).toEqual({ profile: TRACK_POPULATION, key: BASE });
    expect(parents[TAU_W]?.track).toEqual({ profile: TRACK_POPULATION, key: TAU_W });
    expect(parents[DELTA]?.aiPopulation).toBeNull();
  });

  it('its observation subtracts every learned value the lap formula holds beyond its reads (R44): race mode and the difficulty terms', () => {
    const subtracts = levels().subtracts ?? [];
    for (const key of [RACE_MODE, DIFFICULTY_SLOPE]) expect(subtracts, key).toContain(key);
  });

  it('levels declares every key it reads (warm-up included; C41, C62a, R44): each read key is its own, of an estimator in its reads, or under subtracts', () => {
    const e = levels();
    const values = levelsValues();
    const read = new Set<string>();
    const spy: ReadValue = (profile, key, ...rest) => {
      read.add(key);
      return lookup(values)(profile, key, ...rest);
    };
    const sessions = SPREAD_ROUNDS(-0.0008);
    const stat = statOf(sessions);
    e.estimate(stat, spy, spy, CTX);
    const one = sessions[0] as PushSession;
    const out = e.observe(e.measure(pushSlice(one), CTX), spy, CTX);
    // the sensitivities name read values too
    for (const obs of Object.values(out.values)) for (const ref of Object.keys((obs as { sensitivities?: Record<string, number> }).sensitivities ?? {})) read.add(ref.split('|')[1] as string);
    const own = new Set(ALL_ENTRIES.filter((d) => d.estimator === LEVELS_ID).map((d) => d.key as string));
    const readIds = new Set<string>(e.reads as readonly string[]);
    const subtracts = new Set<string>((e.subtracts ?? []) as readonly string[]);
    const undeclared = [...read].filter((key) => {
      const root = key.split('#')[0] as string;
      if (own.has(root) || subtracts.has(root)) return false;
      const by = ALL_ENTRIES.find((d) => d.key === root)?.estimator;
      return by === undefined || !readIds.has(by);
    });
    expect(read.size).toBeGreaterThan(0);
    expect(undeclared).toEqual([]);
    expect(e.subtracts ?? []).toEqual(expect.arrayContaining(['tyre-warmup.lap1', 'tyre-warmup.lap2']));
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('checkEstimator (C86; M8 observe properties)', () => {
  it(
    "recovers each track's T and τ_W, the global τ_W, their between spread and δ_diff from rounds at several difficulties; each session's own T from its laps; no data → its parent ± its between spread (a track) or its declared default (a population)",
    () => {
      const e = levels();
      expect(
        brokenProperty(() =>
          checkEstimator(e, { gen: measuredGen(e, simulateLevels), simulate: simulateLevels, noData: noDataOf(e), values: levelsValues(), entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 30 }),
        ),
      ).toBeUndefined();
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('δ_diff (math §5.4; R51, R54, R63)', () => {
  it('recovers a planted slope of −0.0008 per point, and a planted −0.0014: the data, not the declared default, gives it', () => {
    for (const slope of [-0.0008, -0.0014]) {
      const d = deltaOf(estimateOf(SPREAD_ROUNDS(slope)));
      expect(within(d, slope), `planted ${slope}: ${JSON.stringify(core(d))}`).toBe(true);
      // the data narrows it well below its declared spread (0.0004)
      expect(d.total).toBeLessThan(0.0002);
    }
    expect(num(deltaOf(estimateOf(SPREAD_ROUNDS(-0.0014))))).toBeLessThan(num(deltaOf(estimateOf(SPREAD_ROUNDS(-0.0008)))));
  });

  it('one difficulty only: difficultySlope is its parent (the declared default) ± its spread, flagged noData (R63)', () => {
    const flat = [...levelRounds('track:3', patternRounds('track:3', 8, [90])), ...levelRounds('track:5', patternRounds('track:5', 8, [80]))];
    const d = deltaOf(estimateOf(flat));
    const declared = ALL_ENTRIES.find((x) => x.key === DELTA)?.declared as { value: { value: number }; spread: number };
    expect(num(d)).toBeCloseTo(declared.value.value, 12);
    expect(d.total).toBeCloseTo(declared.spread, 12);
    expect(d.source.kind === 'learned' && d.source.noData === true, JSON.stringify(d.source)).toBe(true);
  });

  it('a track whose rounds share one difficulty adds nothing to δ_diff, however far its field sits; its rounds still feed its τ_W (R51, R53; review K8)', () => {
    const base = estimateOf(SPREAD_ROUNDS(-0.0008));
    // track 10's eight rounds all at difficulty 80, the whole field 2 % slow, round levels ± 0.6 %
    const oneDifficulty = levelRounds('track:10', patternRounds('track:10', 8, [80], 0.006).map((r) => ({ ...r, w: r.w + 0.02 })));
    const out = estimateOf([...SPREAD_ROUNDS(-0.0008), ...oneDifficulty]);
    const before = deltaOf(base);
    const after = deltaOf(out);
    expect(Math.abs(num(after) - num(before)), `δ_diff ${num(before)} → ${num(after)}`).toBeLessThan(0.05 * before.total);
    // its τ_W learns from its own rounds: not its no-data value (the global τ_W, as a track with no rounds holds it)
    const lone = estimateOf([...SPREAD_ROUNDS(-0.0008), ...levelRounds('track:10', [{ round: 'track:10-r0', w: 0, difficulty: 80 }])]);
    expect(num(at(out, 'track:10', TAU_W))).not.toBeCloseTo(num(at(lone, 'track:10', TAU_W)), 6);
    expect(at(out, 'track:10', TAU_W).total).not.toBeCloseTo(at(lone, 'track:10', TAU_W).total, 6);
  });

  it('a track with a single round adds nothing to δ_diff or to any τ_W (no within-track contrast; review K8); its τ_W is the global one', () => {
    const base = estimateOf(SPREAD_ROUNDS(-0.0008));
    const single = levelRounds('track:10', [{ round: 'track:10-r0', w: 0.03, ep: 0.01, eq: -0.01, difficulty: 70 }]);
    const out = estimateOf([...SPREAD_ROUNDS(-0.0008), ...single]);
    expect(sameValue(deltaOf(out), deltaOf(base))).toBe(true);
    for (const [p, k] of [
      ['track:3', TAU_W],
      ['track:5', TAU_W],
      [TRACK_POPULATION, TAU_W],
      [TRACK_POPULATION, TAU_W_BETWEEN],
    ] as const) {
      expect(sameValue(at(out, p, k), at(base, p, k)), `${p} ${k}`).toBe(true);
    }
    expect(num(at(out, 'track:10', TAU_W))).toBeCloseTo(num(at(out, TRACK_POPULATION, TAU_W)), 9);
  });

  it("human laps never move δ_diff, nor any other value of the block (R54: the cut; R44, R60)", () => {
    // a person in slot 8 whose pace swings by lobby (2 % slower in every round at 70): read as a difficulty trend, it would move δ_diff
    const withPerson = SPREAD_ROUNDS(-0.0008).map((s) => ({ ...s, cars: [...AI_FIELD, person((s.difficulty ?? 90) === 70 ? 0.022 : 0.002)] as PushCar[] }));
    const values = levelsValues([...AI_FIELD, person()]);
    const out = estimateOf(withPerson, values);
    expect(same(out, estimateOf(SPREAD_ROUNDS(-0.0008), values))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('T per track (step 2; math §3, §8.1; R44, R51, review I6)', () => {
  it("each track's T is learned from its rounds, not copied from the values it starts from: planted 1 % away from the learned T, it comes back within its spread", () => {
    const t3 = (TRACK_T['track:3'] as number) * 1.01;
    const t5 = (TRACK_T['track:5'] as number) * 0.99;
    const out = estimateOf(SPREAD_ROUNDS(-0.0008, { t3, t5 }));
    expect(within(at(out, 'track:3', BASE), t3), JSON.stringify(core(at(out, 'track:3', BASE)))).toBe(true);
    expect(within(at(out, 'track:5', BASE), t5), JSON.stringify(core(at(out, 'track:5', BASE)))).toBe(true);
    // a season of rounds pins it far tighter than its learned prior's distance (900 ms)
    expect(at(out, 'track:3', BASE).total).toBeLessThan(300);
  });

  it("T is the base lap at difficulty 90: rounds at 70 … 90 with a planted slope give the same T as at 90 alone (δ_diff's term subtracted, R44)", () => {
    const out = estimateOf([...LOW_ROUNDS(-0.0008), ...levelRounds('track:5', patternRounds('track:5', 12, [100, 90, 80, 70]), { slope: -0.0008 })]);
    expect(within(at(out, 'track:3', BASE), TRACK_T['track:3'] as number), JSON.stringify(core(at(out, 'track:3', BASE)))).toBe(true);
  });

  it("T's total counts δ_diff's spread once (review I6): it carries a sensitivity to δ_diff, the block holds no T–δ_diff covariance, and its total is its chain covariance's diagonal", () => {
    const values = levelsValues();
    const out = estimateOf([...LOW_ROUNDS(-0.0008), ...levelRounds('track:5', patternRounds('track:5', 12, [100, 90, 80, 70]), { slope: -0.0008 })], values);
    const t = at(out, 'track:3', BASE);
    const deltaRef: ValueRef = `${AI_POPULATION}|${DELTA}`;
    const tRef: ValueRef = `track:3|${BASE}`;
    // track 3's rounds average difficulty 80: T moves with δ_diff
    expect(Math.abs(t.sensitivities[deltaRef] ?? 0)).toBeGreaterThan(0);
    expect(t.block?.covariance[deltaRef] ?? 0).toBe(0);
    // the chain: every value of the estimate, and every value it is sensitive to from the values it read (own = their total)
    const chained = new Map<ValueRef, ChainedValue>();
    for (const [p, byKey] of Object.entries(out)) {
      for (const [k, v] of Object.entries(byKey)) {
        if (!v.value.known) continue;
        const r: ValueRef = `${p}|${k}`;
        chained.set(r, { ref: r, value: v.value.value, own: v.own, df: v.df, sensitivities: { ...v.sensitivities }, ...(v.block !== undefined && { block: { id: v.block.id, covariance: { ...v.block.covariance } } }) });
      }
    }
    for (const v of [...chained.values()]) {
      for (const r of Object.keys(v.sensitivities) as ValueRef[]) {
        if (chained.has(r)) continue;
        const [p, k] = [r.slice(0, r.indexOf('|')), r.slice(r.indexOf('|') + 1)];
        const read = values[p]?.[k];
        if (read !== undefined && read.value.known) chained.set(r, { ref: r, value: read.value.value, own: read.total, df: read.df, sensitivities: {} });
      }
    }
    const refs = [...chained.keys()];
    const cov = chainCovariance([...chained.values()], [], refs);
    const i = refs.indexOf(tRef);
    const diagonal = Math.sqrt((cov[i] as number[])[i] as number);
    expect(Math.abs(t.total / diagonal - 1), `total ${t.total}, chain ${diagonal}`).toBeLessThan(0.01);
    // and δ_diff's spread is in it: T's total exceeds its own spread
    expect(t.total).toBeGreaterThan(t.own);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('the two weightings (R51, R53; review J7; math §9.6)', () => {
  it('discount by 1 changes nothing', () => {
    const e = levels();
    const s = e.measure(pushSlice(SPREAD_ROUNDS(-0.0008)[0] as PushSession), CTX);
    expect(closeTo(e.discount(s, 1), s)).toBe(true);
  });

  it("δ_diff and τ_W are age-weighted: an old lobby's sessions pull δ_diff less", () => {
    // track 3's rounds planted at −0.0014, track 5's at −0.0004: the global slope lies between; weighting track 3 down moves it toward track 5's
    const mixed = [
      ...levelRounds('track:3', patternRounds('track:3', 12, [70, 80, 90, 100]), { slope: -0.0014 }),
      ...levelRounds('track:5', patternRounds('track:5', 12, [100, 90, 80, 70]), { slope: -0.0004 }),
    ];
    const even = num(deltaOf(estimateOf(mixed)));
    const old = num(deltaOf(estimateOf(mixed, levelsValues(), (s) => (s.track === 'track:3' ? 0.1 : 1))));
    expect(Math.abs(old - -0.0004), `even ${even}, track 3 weighted 0.1: ${old}`).toBeLessThan(Math.abs(even - -0.0004));
    // and track 3's τ_W rests on fewer effective rounds: it is less sure
    const tauEven = at(estimateOf(mixed), 'track:3', TAU_W);
    const tauOld = at(estimateOf(mixed, levelsValues(), (s) => (s.track === 'track:3' ? 0.1 : 1)), 'track:3', TAU_W);
    expect(tauOld.total).toBeGreaterThan(tauEven.total);
  });

  it("T is unweighted (R16, R51): a track whose rounds all run at difficulty 90 keeps its T when its sessions are weighted down; step 1's sums carry the weight, step 2's do not", () => {
    // track 10's rounds at 90 only (δ_diff's term 0, so T cannot move through δ_diff), round levels ± 0.4 %, T planted 0.5 % above its learned value
    const t10 = (TRACK_T['track:10'] as number) * 1.005;
    const at90 = levelRounds('track:10', patternRounds('track:10', 8, [90], 0.004), { tMs: t10 });
    const sessions = [...SPREAD_ROUNDS(-0.0008), ...at90];
    const even = at(estimateOf(sessions), 'track:10', BASE);
    const old = at(estimateOf(sessions, levelsValues(), (s) => (s.track === 'track:10' ? 0.1 : 1)), 'track:10', BASE);
    expect(Math.abs(num(old) - num(even)), `T ${num(even)} → ${num(old)}`).toBeLessThan(0.01 * even.total);
    // a weighted fit would also pull T toward its parent (the global T, 100 s ± 30 s): the planted T is still recovered
    expect(within(old, t10)).toBe(true);
  });

  it(
    "step 1 weights each round by its own age weight, not the track's mean (AGEW; R26, R51, math §9.6): one old round far off among fresh ones close together moves neither the track's τ_W nor δ_diff",
    () => {
      // track 3's twelve fresh rounds (70 … 100, round levels ± 0.2 %) and track 5's, every slope planted at −0.0008;
      // one old round on track 3 at difficulty 100, its field 3 % slow (against −0.8 % the slope plants there)
      const planted = -0.0008;
      const fresh = SPREAD_ROUNDS(planted);
      const oldRound = levelRounds('track:3', [{ round: 'track:3-old', w: 0.03, difficulty: 100 }], { slope: planted });
      const isOld = (s: PushSession): boolean => oldRound.some((o) => o.uid === s.uid);
      const sessions = [...fresh, ...oldRound];
      const freshOnly = estimateOf(fresh);
      // the old round counted as fresh: it is far off (the test's power: it moves both τ_W and δ_diff)
      const even = estimateOf(sessions);
      // the old round at age weight 0.001, the fresh ones at 1
      const weighted = estimateOf(sessions, levelsValues(), (s) => (isOld(s) ? 0.001 : 1));
      const tauFresh = num(at(freshOnly, 'track:3', TAU_W));
      const tauEven = num(at(even, 'track:3', TAU_W));
      const tauWeighted = num(at(weighted, 'track:3', TAU_W));
      expect(Math.abs(Math.log(tauEven / tauFresh)), `τ_W fresh ${tauFresh}, old round at weight 1 ${tauEven}`).toBeGreaterThan(0.3);
      // weighted 0.001, the old round counts for (almost) nothing: τ_W follows the fresh rounds
      expect(Math.abs(Math.log(tauWeighted / tauFresh)), `τ_W fresh ${tauFresh}, old round at weight 0.001 ${tauWeighted}`).toBeLessThan(0.1);
      const dFresh = deltaOf(freshOnly);
      const dEven = deltaOf(even);
      const dWeighted = deltaOf(weighted);
      expect(Math.abs(num(dEven) - num(dFresh)), `δ_diff fresh ${num(dFresh)}, old round at weight 1 ${num(dEven)}`).toBeGreaterThan(0.2 * dFresh.total);
      expect(Math.abs(num(dWeighted) - num(dFresh)), `δ_diff fresh ${num(dFresh)}, old round at weight 0.001 ${num(dWeighted)}`).toBeLessThan(0.1 * dFresh.total);
      // the planted slope comes back
      expect(within(dWeighted, planted), JSON.stringify(core(dWeighted))).toBe(true);
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('which laps teach (R40, R44; design §4)', () => {
  it('E is observed from laps outside warm-up windows: a set\'s slow laps 1 and 2 move neither the estimate nor a session\'s observation', () => {
    const plain = SPREAD_ROUNDS(-0.0008);
    const slowWarmup = plain.map((s) => ({ ...s, warmupExtra: 0.03 }));
    expect(same(estimateOf(slowWarmup), estimateOf(plain), 1e-6)).toBe(true);
    const e = levels();
    const values = levelsValues();
    const a = e.observe(e.measure(pushSlice(plain[0] as PushSession), CTX), lookup(values), CTX);
    const b = e.observe(e.measure(pushSlice(slowWarmup[0] as PushSession), CTX), lookup(values), CTX);
    expect(closeTo(a, b, 1e-9)).toBe(true);
  });

  it("a session's observation holds only its track's T (kind 1; τ_W, δ_diff and the between spreads have no level), with every car's learned values fixed (R40): a car's learned offset 0.2 % higher lowers the session's T by its share", () => {
    const e = levels();
    const values = levelsValues();
    const s = levelRounds('track:3', [{ round: 'obs', w: 0.004, difficulty: 90 }])[0] as PushSession;
    const stat = e.measure(pushSlice(s), CTX);
    const out = e.observe(stat, lookup(values), CTX);
    const refs = Object.keys(out.values);
    expect(refs).toEqual([`track:3|${BASE}`]);
    expect(out.blocks).toEqual([]);
    const theta = out.values[`track:3|${BASE}` as ValueRef];
    expect(theta?.kind).toBe('normal');
    const tMs = TRACK_T['track:3'] as number;
    expect(Math.abs(((theta as { value: number }).value - tMs * 1.004) / tMs)).toBeLessThan(0.0005);
    // car:0 (two of the eight AI cars) 0.2 % faster in the learned values than on track: the session's own T rises by about 2/8 of it
    const car0 = values['car:0']?.['car-pace.offset'] as ProfileValue;
    const moved = mergeValues(values, { 'car:0': { 'car-pace.offset': { ...car0, value: { known: true, value: (car0.value as { value: number }).value + 0.002, at: 0 } } } });
    const shifted = e.observe(stat, lookup(moved), CTX).values[`track:3|${BASE}` as ValueRef] as { value: number };
    const change = (shifted.value - (theta as { value: number }).value) / tMs;
    expect(change).toBeLessThan(0);
    expect(Math.abs(change / (-0.002 * (2 / 8)) - 1), `change ${change}`).toBeLessThan(0.1);
  });

  it('push sessions only (R44): a race, however far its field sits, teaches nothing', () => {
    const base = SPREAD_ROUNDS(-0.0008);
    const race: PushSession = { ...(base[0] as PushSession), uid: 'race', kind: 'race', level: 0.04, difficulty: 70 };
    expect(same(estimateOf([...base, race]), estimateOf(base))).toBe(true);
  });

  it('equal-car sessions teach nothing (design §4: no car, T or level entry learns from them)', () => {
    const base = SPREAD_ROUNDS(-0.0008);
    const equal = levelRounds('track:3', [{ round: 'eq', w: 0.03, difficulty: 70 }]).map((s) => ({ ...s, equalCars: true }));
    expect(same(estimateOf([...base, ...equal]), estimateOf(base))).toBe(true);
  });

  it('wet laps teach nothing (dryLaps, R19, R31)', () => {
    const base = SPREAD_ROUNDS(-0.0008);
    const wet = levelRounds('track:3', [{ round: 'wet', w: 0.03, difficulty: 70 }]).map((s) => ({ ...s, rain: true }));
    expect(same(estimateOf([...base, ...wet]), estimateOf(base))).toBe(true);
  });

  it('measure uses no read value (C31): the statistic is plain data', () => {
    const e = levels();
    const slice = pushSlice(SPREAD_ROUNDS(-0.0008)[0] as PushSession);
    expect(closeTo(e.measure(slice, CTX), e.measure(slice, CTX))).toBe(true);
    expect(closeTo(JSON.parse(JSON.stringify(e.measure(slice, CTX))), e.measure(slice, CTX))).toBe(true);
  });
});
