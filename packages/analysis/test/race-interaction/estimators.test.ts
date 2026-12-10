// `race-interaction`'s estimators (race model Plan 2 E17; math §2.8, §3.2, §4.3, §8.1; design §6, §8; R31, R44, R57,
// R60, R61, R65; C26, C31, C39, C43, C62a, C86): `race-interaction.pass-difficulty` (the field's passes per braking
// zone against the pace advantage: per session a logistic fit, pooled with its round and session levels through
// `perSessionPooled`) and `race-interaction.racecraft` (a driver role's passes against the field's difficulty in that
// session, `levelReads` the pass difficulty; pooled, Student-t). The curve is C5's (`passCurveFromProfiles`): cap ·
// σ(−passDifficulty + racecraft(follower) + slope · advantage), the cap and slope the effective config's (ruling Q2 (a)),
// the leader's racecraft never entering (ruling Q1 (b)). Held to `checkEstimator` (M1, M8's observe properties) on
// simulated races and to the row's own rules; the zones come from the unit's one episode rule (`episodesOf`, C43).
import type { EntryKey, ParentRef, ProfileKind, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, Observation, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import { configOf } from '../../src/race-interaction/bands.ts';
import { episodesOf } from '../../src/race-interaction/episodes.ts';
import { RACE_INTERACTION_ESTIMATORS, RACE_INTERACTION_LIVE } from '../../src/race-interaction/estimators.ts';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import {
  associationOf,
  CTX,
  DIFFICULTY_KEY,
  DIFFICULTY_VALUES,
  estimatorOf,
  everyNth,
  levelOfShare,
  measuredStats,
  mergeValues,
  noDataOf,
  PASS_DIFFICULTY,
  PASS_TRACK,
  passSlice,
  RACECRAFT,
  RACECRAFT_KEY,
  RACECRAFT_POP,
  RACECRAFT_VALUES,
  readOf,
  ref,
  shareOf,
  simulateDifficulty,
  simulateRacecraft,
  type Pair,
  type PassRace,
} from './estimator-support.ts';

const est = (id: string): Estimator<unknown> => estimatorOf(RACE_INTERACTION_ESTIMATORS, id);

/** One session's observations of `e` under `read` (default: track 3's difficulty 2.0, every driver's racecraft 0). */
const observed = (e: Estimator<unknown>, slice: DeepReadonly<SessionSlice>, read: ReadValue = readOf()): Record<ValueRef, Observation> => e.observe(e.measure(slice, CTX), read, CTX).values;

const normalOf = (o: Observation | undefined): { value: number; variance: number; sensitivities: Record<ValueRef, number> } => {
  if (o === undefined || o.kind !== 'normal') throw new Error(`not a normal observation: ${JSON.stringify(o)}`);
  return { value: o.value, variance: o.variance, sensitivities: o.sensitivities };
};

const TRACK = 'track:3';
const AI = ['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21', 'driver:ai:12', 'driver:ai:22', 'driver:ai:13', 'driver:ai:23'] as const;
const FOLLOWERS = [AI[1], AI[3], AI[5], AI[7]] as const;
const PERSON = 'driver:person:alex';

/** Four pairs of AI cars (leaders `driver:ai:1k`, followers `driver:ai:2k`), every follower `advantageMs` faster, passing as `pass` says (default every 6th held zone). */
const field = (o: { advantageMs?: number; pass?: () => (t: { lap: number; zone: number }) => boolean; laps?: number; over?: Partial<PassRace>; pairs?: (k: number) => Partial<Pair> } = {}) =>
  passSlice({
    pairs: [0, 1, 2, 3].map((k): Pair => ({ advantageMs: o.advantageMs ?? 600, pass: (o.pass ?? (() => everyNth(6)))(), ...o.pairs?.(k) })),
    association: associationOf([...AI]),
    laps: o.laps ?? 40,
    ...o.over,
  });

// ---------------------------------------------------------------------------------------------------------------------
// The builder (a check of the tests' own race: the unit's episode rule finds exactly the planted trials)

describe('the test races: episodesOf finds exactly the planted held zones and passes (C43)', () => {
  it('every planted trial is one zone of its pair, at the planted advantage, passed where planted', () => {
    const { slice, planted } = field({ laps: 12 });
    const episodes = episodesOf({ history: slice.projection as never }, PASS_TRACK, configOf({}), 1_000);
    for (let k = 0; k < 4; k++) {
      const zones = episodes.filter((e) => e.follower === 2 * k + 1 && e.leader === 2 * k).flatMap((e) => e.zones);
      expect(zones.length, `pair ${k}`).toBe(planted[k]?.trials.length);
      expect(zones.filter((z) => z.passed).length, `pair ${k}`).toBe(planted[k]?.passes.length);
      expect(new Set(zones.map((z) => z.advantageMs))).toEqual(new Set([600]));
      expect(zones.every((z) => !z.drs && !z.wet)).toBe(true);
    }
    expect(episodes.every((e) => e.follower % 2 === 1)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The declarations (P0's catalogue; entry-keys §3; design §8)

/** The keys of the catalogue that name `id` as their estimator, without per-setting copies (M7a learns those, R68). */
const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((d) => d.estimator === id && !d.key.includes('#')).map((d) => d.key);

/** Entry-keys §3, `race-interaction.passDifficulty`: a track's value and τs pull toward the track population's same key; the population's own keys and every between spread are roots. */
const difficultyParents = (): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = DIFFICULTY_KEY;
  const shrinking = (x: EntryKey) => ({ track: { profile: 'track:population', key: x }, trackPopulation: null });
  const root = { trackPopulation: null };
  return {
    [k]: shrinking(k),
    [`${k}.tauRound`]: shrinking(`${k}.tauRound`),
    [`${k}.tauSession`]: shrinking(`${k}.tauSession`),
    [`${k}.tauRound.tauBetween`]: root,
    [`${k}.tauSession.tauBetween`]: root,
    [`${k}.tauBetween`]: root,
  };
};

/** Entry-keys §3, `race-interaction.racecraft`: an AI driver's value the zero point ai-racecraft-0, a person's driver defaults'; each profile's τs toward its population's; the populations' keys and every between spread roots. */
const racecraftParents = (): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = RACECRAFT_KEY;
  const shrinking = (x: EntryKey) => ({ aiDriver: { profile: 'driver:ai-population', key: x }, person: { profile: 'driver:defaults', key: x }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [k]: { aiDriver: { zeroPoint: 'ai-racecraft-0' }, person: { profile: 'driver:defaults', key: k }, aiPopulation: null, driverDefaults: null },
    [`${k}.tauRound`]: shrinking(`${k}.tauRound`),
    [`${k}.tauSession`]: shrinking(`${k}.tauSession`),
    [`${k}.tauRound.tauBetween`]: root,
    [`${k}.tauSession.tauBetween`]: root,
    [`${k}.tauBetween`]: root,
  };
};

describe('the declarations (P0 catalogue; entry-keys §3; design §8)', () => {
  it('the unit holds exactly its two estimators', () => {
    expect(RACE_INTERACTION_ESTIMATORS.map((e) => e.id).sort()).toEqual([PASS_DIFFICULTY, RACECRAFT].sort());
  });

  for (const [id, parents] of [
    [PASS_DIFFICULTY, difficultyParents],
    [RACECRAFT, racecraftParents],
  ] as const) {
    it(`${id}: its entries are the catalogue's, its parents entry-keys §3's, its version (racecraft's bumped by D11, D16), raw zone events (quick, C31.1)`, () => {
      const e = est(id);
      expect(e.unit).toBe('race-interaction');
      expect([...e.entries].sort()).toEqual(catalogueKeys(id).sort());
      expect(e.parents).toEqual(parents());
      expect(e.version).toBeGreaterThanOrEqual(id === RACECRAFT ? 2 : 1);
      expect(e.kind).toBe('quick');
      expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
      expect(e.blockBecause).toBeUndefined();
    });
  }

  it("AI racecraft parent ai-racecraft-0 (math §6.1: the AI field's racecraft is 0)", () => {
    expect(est(RACECRAFT).parents[RACECRAFT_KEY]?.aiDriver).toEqual({ zeroPoint: 'ai-racecraft-0' });
    expect(ZERO_POINTS.find((z) => z.id === 'ai-racecraft-0')).toMatchObject({ key: RACECRAFT_KEY, value: 0, on: { asParentOf: 'aiDriver' } });
    // an AI driver with no data of its own is the zero point ± the AI between spread; a person driver defaults' value ± theirs
    const e = est(RACECRAFT);
    const values = mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES);
    const read: ReadValue = (p, k) => values[p]?.[k];
    const ai = e.estimate(noDataOf(e)('driver:ai:77'), read, read, CTX)['driver:ai:77']?.[RACECRAFT_KEY];
    expect(ai?.value).toEqual({ known: true, value: 0, at: 0 });
    expect(ai?.total).toBeCloseTo(RACECRAFT_POP.ai.tauBetween, 9);
    const person = e.estimate(noDataOf(e)(PERSON), read, read, CTX)[PERSON]?.[RACECRAFT_KEY];
    expect(person?.value.known === true ? person.value.value : Number.NaN).toBeCloseTo(RACECRAFT_POP.human.value, 9);
  });

  it('the pass difficulty reads nothing (–); racecraft reads the pass difficulty, its session value (levelReads, R40)', () => {
    expect(est(PASS_DIFFICULTY).reads).toEqual([]);
    expect(est(PASS_DIFFICULTY).levelReads ?? []).toEqual([]);
    expect(est(RACECRAFT).reads).toEqual([PASS_DIFFICULTY]);
    expect(est(RACECRAFT).levelReads).toEqual([PASS_DIFFICULTY]);
  });

  it("the pass difficulty's observation subtracts each AI follower's learned racecraft, learned later in the chain (R44: subtracts)", () => {
    expect(est(PASS_DIFFICULTY).subtracts).toEqual([RACECRAFT_KEY]);
  });

  it("the refined calculators' specs: each runs on laps (the row's live tag)", () => {
    for (const id of [PASS_DIFFICULTY, RACECRAFT]) expect(RACE_INTERACTION_LIVE[id]?.live, id).toEqual(expect.arrayContaining(['laps']));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// checkEstimator (C86; M1, M8)

describe('checkEstimator (C86; math §4.3, §8.1; R61, R65)', () => {
  it("race-interaction.pass-difficulty holds every property, recovering the planted difficulties and each race's θ_s", () => {
    const e = est(PASS_DIFFICULTY);
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e, (rng, uid) => simulateDifficulty(rng, uid, { races: 1 })),
        simulate: (rng) => simulateDifficulty(rng),
        noData: noDataOf(e),
        values: mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES),
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
        draws: 100,
        runs: 50,
      }),
    ).not.toThrow();
  }, 600_000);

  it("race-interaction.racecraft holds every property, recovering the planted racecraft (AI drivers and a person) and each race's θ_s", () => {
    const e = est(RACECRAFT);
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e, (rng, uid) => simulateRacecraft(rng, uid, { races: 1 })),
        simulate: (rng) => simulateRacecraft(rng),
        noData: noDataOf(e),
        values: mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES),
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
        draws: 100,
        runs: 50,
      }),
    ).not.toThrow();
  }, 600_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// The pass difficulty: the field's passes per braking zone against the pace advantage (math §2.8)

describe("the pass difficulty: the field's passes per held braking zone, C5's curve", () => {
  it("one session's observation is the curve's level: at one advantage, slope · advantage − logit(pass share / cap)", () => {
    const { slice, planted } = field({ advantageMs: 600 });
    const o = normalOf(observed(est(PASS_DIFFICULTY), slice)[ref(TRACK, DIFFICULTY_KEY)]);
    expect(o.value).toBeCloseTo(levelOfShare(shareOf(planted), 600), 1);
    expect(o.variance).toBeGreaterThan(0);
  });

  it('more passes at the same advantage read as an easier track; the same share at a larger advantage as a harder one', () => {
    const often = normalOf(observed(est(PASS_DIFFICULTY), field({ pass: () => everyNth(4) }).slice)[ref(TRACK, DIFFICULTY_KEY)]);
    const rarely = normalOf(observed(est(PASS_DIFFICULTY), field({ pass: () => everyNth(12) }).slice)[ref(TRACK, DIFFICULTY_KEY)]);
    expect(often.value).toBeLessThan(rarely.value);
    const faster = normalOf(observed(est(PASS_DIFFICULTY), field({ advantageMs: 1_400 }).slice)[ref(TRACK, DIFFICULTY_KEY)]);
    const slower = normalOf(observed(est(PASS_DIFFICULTY), field({ advantageMs: 400 }).slice)[ref(TRACK, DIFFICULTY_KEY)]);
    expect(faster.value - slower.value).toBeCloseTo(levelOfShare(1 / 6, 1_400) - levelOfShare(1 / 6, 400), 1);
  });

  it("it subtracts each AI follower's learned racecraft (R44): followers at racecraft +0.5 read a difficulty 0.5 higher, its sensitivities to them summing to 1", () => {
    const { slice } = field();
    const at0 = normalOf(observed(est(PASS_DIFFICULTY), slice)[ref(TRACK, DIFFICULTY_KEY)]);
    const plus = Object.fromEntries(FOLLOWERS.map((d) => [d, 0.5]));
    const at5 = normalOf(observed(est(PASS_DIFFICULTY), slice, readOf({ racecraft: plus }))[ref(TRACK, DIFFICULTY_KEY)]);
    expect(at5.value - at0.value).toBeCloseTo(0.5, 2);
    const sum = FOLLOWERS.reduce((s, d) => s + (at5.sensitivities[ref(d, RACECRAFT_KEY)] ?? 0), 0);
    expect(sum).toBeCloseTo(1, 3);
    // a leader is never the one attempting the pass: no sensitivity to its racecraft (ruling Q1 (b))
    expect(at5.sensitivities[ref(AI[0], RACECRAFT_KEY)] ?? 0).toBe(0);
  });

  it('a wet session (every car on inters in rain) teaches nothing: wet values are deferred (R31, R57)', () => {
    const obs = observed(est(PASS_DIFFICULTY), field({ over: { wet: true } }).slice);
    expect(obs[ref(TRACK, DIFFICULTY_KEY)]).toBeUndefined();
  });

  it('a practice or a qualifying teaches nothing (the entries teach races only)', () => {
    for (const kind of ['practice', 'qualifying'] as const) {
      expect(observed(est(PASS_DIFFICULTY), field({ over: { kind } }).slice)[ref(TRACK, DIFFICULTY_KEY)], kind).toBeUndefined();
      expect(observed(est(RACECRAFT), field({ over: { kind } }).slice)[ref(FOLLOWERS[0], RACECRAFT_KEY)], kind).toBeUndefined();
    }
  });

  it("a human-driven follower's zones never move the track's difficulty (the cut, R60): they observe the person's racecraft only", () => {
    const withHuman = passSlice({
      pairs: [0, 1, 2, 3].map((k): Pair => ({ advantageMs: 600, pass: k === 3 ? () => true : everyNth(6), ...(k === 3 && { roles: [{ role: 'human', fromLap: 1 }] }) })),
      association: associationOf([...AI.slice(0, 7), null], [null, null, null, null, null, null, null, PERSON]),
      laps: 30,
    });
    const aiOnly = passSlice({
      pairs: [0, 1, 2].map((): Pair => ({ advantageMs: 600, pass: everyNth(6) })),
      association: associationOf([...AI.slice(0, 6)]),
      laps: 30,
    });
    const human = normalOf(observed(est(PASS_DIFFICULTY), withHuman.slice)[ref(TRACK, DIFFICULTY_KEY)]);
    const three = normalOf(observed(est(PASS_DIFFICULTY), aiOnly.slice)[ref(TRACK, DIFFICULTY_KEY)]);
    expect(human.value).toBeCloseTo(three.value, 9);
    expect(human.variance).toBeCloseTo(three.variance, 9);
    expect(observed(est(RACECRAFT), withHuman.slice)[ref(PERSON, RACECRAFT_KEY)]?.kind).toBe('normal');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Racecraft: the driver against the field (math §2.8)

describe("racecraft: a driver role's passes against the session's pass difficulty", () => {
  it("one session's observation is the follower's offset on the curve: difficulty − (slope · advantage − logit(its pass share / cap)), its sensitivity to the read difficulty 1", () => {
    const { slice, planted } = field({ pairs: (k) => (k === 0 ? { pass: everyNth(3) } : {}) });
    const o = normalOf(observed(est(RACECRAFT), slice, readOf({ difficulty: 2.0 }))[ref(FOLLOWERS[0], RACECRAFT_KEY)]);
    expect(o.value).toBeCloseTo(2.0 - levelOfShare(shareOf(planted, [0]), 600), 1);
    expect(o.sensitivities[ref(TRACK, DIFFICULTY_KEY)]).toBeCloseTo(1, 6);
    // a harder track at the same passes: a better racecraft
    const harder = normalOf(observed(est(RACECRAFT), slice, readOf({ difficulty: 3.0 }))[ref(FOLLOWERS[0], RACECRAFT_KEY)]);
    expect(harder.value - o.value).toBeCloseTo(1, 6);
  });

  it('a follower passing more often than the field has the higher racecraft', () => {
    const { slice } = field({ pairs: (k) => (k === 0 ? { pass: everyNth(3) } : {}) });
    const obs = observed(est(RACECRAFT), slice);
    expect(normalOf(obs[ref(FOLLOWERS[0], RACECRAFT_KEY)]).value).toBeGreaterThan(normalOf(obs[ref(FOLLOWERS[1], RACECRAFT_KEY)]).value);
  });

  it("the leader's driver role does not enter (ruling Q1 (b)): a car never held behind a slower one observes no racecraft", () => {
    const obs = observed(est(RACECRAFT), field().slice);
    for (const leader of [AI[0], AI[2], AI[4], AI[6]]) expect(obs[ref(leader, RACECRAFT_KEY)], leader).toBeUndefined();
  });

  it('AI drivers and persons alike (R60): a follower handed from its AI to the person on lap 16 gives each role its own zones, the same way', () => {
    const handed = passSlice({
      pairs: [{ advantageMs: 600, pass: everyNth(5), roles: [{ role: 'ai', fromLap: 1 }, { role: 'human', fromLap: 16 }] }],
      association: associationOf([AI[0], AI[1]], [null, PERSON]),
      laps: 30,
    });
    const obs = observed(est(RACECRAFT), handed.slice);
    const ai = normalOf(obs[ref(AI[1], RACECRAFT_KEY)]);
    const person = normalOf(obs[ref(PERSON, RACECRAFT_KEY)]);
    // the AI role's laps 2–15 and the person's laps 16–30: about as many zones each, so about the same spread
    expect(person.variance / ai.variance).toBeGreaterThan(0.6);
    expect(person.variance / ai.variance).toBeLessThan(1.7);
    // an AI driver throughout gives the role all its zones: a smaller spread than either half
    const whole = passSlice({ pairs: [{ advantageMs: 600, pass: everyNth(5) }], association: associationOf([AI[0], AI[1]]), laps: 30 });
    expect(normalOf(observed(est(RACECRAFT), whole.slice)[ref(AI[1], RACECRAFT_KEY)]).variance).toBeLessThan(ai.variance);
  });

  it('a wet session teaches no racecraft (R31, R57)', () => {
    expect(observed(est(RACECRAFT), field({ over: { wet: true } }).slice)[ref(FOLLOWERS[0], RACECRAFT_KEY)]).toBeUndefined();
  });
});
