// Toy estimators for the tests of `checkEstimator` (race-model M1; math §4.3, §6, §8.1): a normal mean per profile that
// shrinks toward its declared parent (an AI driver population's value, a rating, a zero point), a car block that keeps
// the mean over a reference set at 0, a block across a track, the track population and the AI driver population, and
// their broken variants. Each comes with its declarations, values and simulation, as Plan 2's estimators will.
import fc from 'fast-check';
import {
  carId,
  profileKindOf,
  unknown,
  type Association,
  type EntryDeclaration,
  type EntryKey,
  type FrameNumber,
  type ParentRef,
  type ProfileId,
  type ProfileKind,
  type ProfileType,
  type ProfileValue,
  type ValueRef,
  type ZeroPoint,
} from '@pitwall/domain';
import type { Estimator, ProfileValues, ReadValue, SessionSlice } from '../../src/calc/estimator-types.ts';
import type { Projection } from '../../src/log/types.ts';
import type { DeepReadonly } from '../../src/util/deep-readonly.ts';
import type { Rng } from '../../src/util/rng.ts';
import { tauBetweenOf, type EstimatorCheck, type RatingParent, type Simulated } from './estimator-properties.ts';
import { pv } from './profile-values.ts';

/** A standard normal draw (Box–Muller). */
export const normal = (rng: Rng): number => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());

/** One car's samples in a toy session: the profile its AI or its human role names, and the values (carried as lap times). */
export type ToyCar = { ai?: ProfileId; human?: ProfileId; car?: ProfileId; samples: readonly number[] };

/** A toy session: each car's samples as laps of the projection, the association naming each car's profiles. */
export const toySlice = (cars: readonly ToyCar[], i = 0): DeepReadonly<SessionSlice> => {
  const association: Association = { track: 'track:3', car: cars.map((c) => c.car ?? null), tyre: {}, aiDriver: cars.map((c) => c.ai ?? null), humanDriver: cars.map((c) => c.human ?? null) };
  const laps = cars.flatMap((c, slot) => c.samples.map((ms, n) => ({ carId: carId(slot), lapNumber: n + 1, lapTimeMs: ms })));
  return {
    ref: { sessionUid: `toy-${i}` as never, weekendId: 'toy' },
    feedCar: carId(0),
    kind: 'race',
    startedAt: '2026-11-22T00:00:00Z',
    projection: { laps } as unknown as Projection,
    settings: { aiDifficulty: unknown('notApplicable'), equalCars: unknown('notApplicable'), totalLaps: unknown('notApplicable'), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
    round: 'round:toy',
    roleFrames: cars.map((c, slot) => ({ car: carId(slot), ai: c.ai === undefined ? [] : [{ from: 0 as FrameNumber }], human: c.human === undefined ? [] : [{ from: 0 as FrameNumber }] })),
  };
};

/** The samples of a toy session by the profile its role names (human first, then AI, then car). */
const samplesOf = (slice: DeepReadonly<SessionSlice>): [ProfileId, number][] =>
  slice.projection.laps.flatMap((lap) => {
    const slot = lap.carId as number;
    const profile = slice.association.humanDriver[slot] ?? slice.association.aiDriver[slot] ?? slice.association.car[slot] ?? null;
    return profile === null ? [] : [[profile, lap.lapTimeMs as number] as [ProfileId, number]];
  });

// ---------------------------------------------------------------------------------------------------------------------
// Declarations

/** A toy entry declaration: each-entry of `type` unless `holder` is given; driver entries get `frames: 'both'`. */
export const decl = (key: EntryKey, type: ProfileType, o: { holder?: ProfileId; file?: boolean; value?: number; spread?: number } = {}): EntryDeclaration => ({
  key,
  type,
  owner: 'toy',
  estimator: 'toy.estimator',
  unit: 'factor',
  range: [-1e6, 1e6],
  scope: o.holder === undefined ? 'each' : 'population',
  ...(o.holder !== undefined && { holder: o.holder }),
  ...(type === 'driver' && { frames: 'both' as const }),
  declared: o.file
    ? { file: 'ratings', field: 'pace', spread: 0, from: { kind: 'file', note: 'toy' } }
    : { value: { known: true, value: o.value ?? 0, at: 0 }, spread: o.spread ?? 1, from: { kind: 'neutral', note: 'toy' } },
  kind: o.holder === undefined ? 1 : 3,
  between: o.holder === undefined,
  teaches: ['race'],
  conditions: [],
});

/** A driver entry `key` (each) with its between spread, held by the AI driver population and by driver defaults (R61). */
const driverDecls = (key: EntryKey): EntryDeclaration[] => [
  decl(key, 'driver'),
  { ...decl(`${key}.tauBetween`, 'driver', { holder: 'driver:ai-population' }), holders: ['driver:ai-population', 'driver:defaults'] },
];

/** The toys observe nothing until `checkEstimator` has an observe property (contract change 5; Plan 2). */
const observeNothing = (): ReturnType<Estimator<unknown>['observe']> => ({ values: {}, blocks: [] });

// ---------------------------------------------------------------------------------------------------------------------
// The normal mean per profile

/** Per profile: the number of samples and their sum (noise known). */
export type NormalStat = Readonly<Record<ProfileId, { n: number; sum: number }>>;

const combineNormal = (a: NormalStat, b: NormalStat): NormalStat => {
  const out: Record<ProfileId, { n: number; sum: number }> = { ...a };
  for (const [p, s] of Object.entries(b)) out[p] = { n: (out[p]?.n ?? 0) + s.n, sum: (out[p]?.sum ?? 0) + s.sum };
  return out;
};

/** `a` less `b`, per profile; a profile left without samples is dropped. */
const subtractNormal = (a: NormalStat, b: NormalStat): NormalStat => {
  const profiles = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return Object.fromEntries(
    profiles.flatMap((p) => {
      const n = (a[p]?.n ?? 0) - (b[p]?.n ?? 0);
      return n <= 0 ? [] : [[p, { n, sum: (a[p]?.sum ?? 0) - (b[p]?.sum ?? 0) }]];
    }),
  );
};

const measureNormal = (slice: DeepReadonly<SessionSlice>): NormalStat => {
  const out: Record<ProfileId, { n: number; sum: number }> = {};
  for (const [p, x] of samplesOf(slice)) out[p] = { n: (out[p]?.n ?? 0) + 1, sum: (out[p]?.sum ?? 0) + x };
  return out;
};

/** Arbitrary normal statistics over a few profiles (n ≥ 1). */
export const normalStats = (profiles: readonly ProfileId[]): fc.Arbitrary<NormalStat> =>
  fc.dictionary(fc.constantFrom(...profiles), fc.record({ n: fc.integer({ min: 1, max: 30 }), sum: fc.double({ min: -1000, max: 1000, noNaN: true }) }), { maxKeys: profiles.length });

/** A value read as a number, 0 when absent or unknown. */
const num = (v: DeepReadonly<ProfileValue> | undefined): number => (v !== undefined && v.value.known ? v.value.value : 0);

/** A posterior value: the prior `μ ± √V` (sensitivities `dmu` of μ), τ the between spread, then `n` samples summing `sum` with noise σ. */
const posterior = (mu: number, V: number, tau: number, dmu: Record<ValueRef, number>, n: number, sum: number, sigma: number): ProfileValue => {
  const data = n / sigma ** 2;
  const precision = data + 1 / V;
  const w = 1 / V / precision;
  return pv((sum / sigma ** 2 + mu / V) / precision, 1 / Math.sqrt(precision), 1 / Math.sqrt(data + 1 / tau ** 2), {
    sensitivities: Object.fromEntries(Object.entries(dmu).map(([k, d]) => [k, d * w])),
  });
};

/** How a toy normal estimator goes wrong: toward 0 instead of its parent, or a combine that averages. */
export type NormalBreak = 'wrongParent' | 'nonAssociative';

/**
 * A toy driver estimator of one entry `key`: per profile a normal mean with known noise `sigma`, shrunk toward the parent
 * its `parents` declare for the profile's kind (math §4.3), with the kind's between spread.
 */
export const toyDriver = (key: EntryKey, parents: Partial<Record<ProfileKind, ParentRef>>, o: { sigma?: number; zeroPoints?: readonly ZeroPoint[]; rating?: RatingParent; breaks?: NormalBreak } = {}): Estimator<NormalStat> => {
  const sigma = o.sigma ?? 0.3;
  const prior = (p: ProfileId, read: ReadValue): { mu: number; V: number; tau: number; dmu: Record<ValueRef, number> } => {
    const kind = profileKindOf(p);
    const tau = tauBetweenOf(key, kind);
    const tb = num(read(tau.holder, tau.key));
    const ref = parents[kind] ?? null;
    if (o.breaks === 'wrongParent') return { mu: 0, V: tb ** 2, tau: tb, dmu: {} };
    if (ref === null) return { mu: 0, V: 1, tau: 1, dmu: {} };
    if ('zeroPoint' in ref) return { mu: o.zeroPoints?.find((z) => z.id === ref.zeroPoint)?.value ?? Number.NaN, V: tb ** 2, tau: tb, dmu: {} };
    if ('rating' in ref) {
      const { ref: rRef, sd, slope } = o.rating!;
      const beta = read('driver:ai-population', slope);
      const r = read(p, 'ratings.pace');
      if (r !== undefined && r.value.known) {
        const d = r.value.value - rRef;
        return { mu: num(beta) * d, V: tb ** 2 + (d * (beta?.total ?? 0)) ** 2, tau: tb, dmu: { [`driver:ai-population|${slope}`]: d } };
      }
      const pop = read('driver:ai-population', key);
      return { mu: num(pop), V: tb ** 2 + (sd * num(beta)) ** 2 + (pop?.total ?? 0) ** 2, tau: tb, dmu: {} };
    }
    if ('file' in ref) throw new Error('the toy estimators have no file parent');
    const holder = ref.profile === 'self' ? p : ref.profile;
    const parent = read(holder, ref.key);
    return { mu: num(parent), V: tb ** 2 + (parent?.total ?? 0) ** 2, tau: tb, dmu: { [`${holder}|${ref.key}`]: 1 } };
  };
  return {
    id: `toy.${key}`,
    unit: 'toy',
    entries: [key],
    isolatedBy: 'the profile\'s own samples',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: { [key]: parents },
    measure: measureNormal,
    empty: {},
    combine:
      o.breaks === 'nonAssociative'
        ? (a, b) => Object.fromEntries(Object.entries(combineNormal(a, b)).map(([p, s]) => [p, { n: s.n, sum: (s.sum + (b[p]?.sum ?? 0)) / 2 }]))
        : combineNormal,
    subtract: subtractNormal,
    discount: (s, f) => Object.fromEntries(Object.entries(s).map(([p, x]) => [p, { n: x.n * f, sum: x.sum * f }])),
    estimate: (s, prior_) =>
      Object.fromEntries(
        Object.entries(s).map(([p, { n, sum }]) => {
          const { mu, V, tau, dmu } = prior(p, prior_);
          return [p, { [key]: posterior(mu, V, tau, dmu, n, sum, sigma) }];
        }),
      ),
    fromValue: () => ({}),
    observe: observeNothing,
  };
};

/** The AI drivers and the person of the toy driver simulations, with their cars' ratings. */
export const TOY_AI = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3', 'driver:ai:4'] as const;
export const TOY_PERSON = 'driver:person:p1';
const RATINGS: Readonly<Record<string, number>> = { 'driver:ai:1': 78, 'driver:ai:2': 83, 'driver:ai:3': 88, 'driver:ai:4': 92, 'driver:ai:9999': 90 };

/** The rating parent of the toys: r_ref 85, the ratings' spread 4, the rating guess β_guess (R60). */
export const TOY_RATING: RatingParent = { ref: 85, sd: 4, slope: 'toy.ratingGuess' };

/** Everything `checkEstimator` needs for a toy driver estimator of `key` whose parents are `parents` (AI driver population at `aiPop`, driver defaults at `defaults`). */
export const toyDriverCheck = (
  key: EntryKey,
  parents: Partial<Record<ProfileKind, ParentRef>>,
  o: { aiPop?: number; defaults?: number; tauAi?: number; tauHuman?: number; zeroPoints?: readonly ZeroPoint[] } = {},
): EstimatorCheck<NormalStat> => {
  const { aiPop = 3.0, defaults = 2.5, tauAi = 0.15, tauHuman = 0.4, zeroPoints = [] } = o;
  const values: ProfileValues = {
    'driver:ai-population': { [key]: pv(aiPop, 0.2), [`${key}.tauBetween`]: pv(tauAi, 0), [TOY_RATING.slope]: pv(0.04, 0.01) },
    'driver:defaults': { [key]: pv(defaults, 0.3), [`${key}.tauBetween`]: pv(tauHuman, 0) },
    ...Object.fromEntries(Object.entries(RATINGS).map(([p, r]) => [p, { 'ratings.pace': pv(r, 0) }])),
  };
  /** A truth near the parent each profile's kind declares (as the toy shrinks toward it). */
  const centre = (p: ProfileId): number => {
    const ref = parents[profileKindOf(p)] ?? null;
    if (ref === null) return 0;
    if ('zeroPoint' in ref) return zeroPoints.find((z) => z.id === ref.zeroPoint)?.value ?? 0;
    if ('rating' in ref) return 0.04 * ((RATINGS[p] ?? TOY_RATING.ref) - TOY_RATING.ref);
    if ('file' in ref) throw new Error('the toy estimators have no file parent');
    return ref.profile === 'driver:defaults' ? defaults : aiPop;
  };
  const simulate = (rng: Rng): Simulated => {
    const profiles = [...TOY_AI, TOY_PERSON];
    const truth = Object.fromEntries(profiles.map((p) => [p, { [key]: centre(p) + (p === TOY_PERSON ? tauHuman : tauAi) * normal(rng) }]));
    const sessions = [0, 1, 2].map((i) =>
      toySlice(
        profiles.map((p) => ({ ...(p === TOY_PERSON ? { human: p } : { ai: p }), samples: Array.from({ length: 4 }, () => truth[p]![key]! + 0.3 * normal(rng)) })),
        i,
      ),
    );
    return { truth, sessions };
  };
  return {
    gen: normalStats([...TOY_AI, TOY_PERSON, 'driver:ai:9999']),
    simulate,
    noData: (p) => ({ [p]: { n: 0, sum: 0 } }),
    values,
    entries: [...driverDecls(key), decl('ratings.pace', 'driver', { file: true }), decl(TOY_RATING.slope, 'driver', { holder: 'driver:ai-population' })],
    zeroPoints,
    rating: TOY_RATING,
    newProfiles: { aiDriver: ['driver:ai:9999', 'driver:ai:9998'] },
    draws: 200,
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// The car block: the mean over a reference set stays at its zero point

/** The toy reference set: three teams (`car:0` … `car:2`); My Team (`car:104`) is outside it. */
export const TOY_TEAMS = ['car:0', 'car:1', 'car:2'] as const;
export const MY_TEAM = 'car:104';
export const TOY_CAR_SUM: ZeroPoint = { id: 'toy-car-sum-0', key: 'toy.carOffset', value: 0, on: { meanOver: { kind: 'car', version: 'toy-teams', members: TOY_TEAMS } }, note: 'Σ C_c = 0 over the toy teams' };

/**
 * A toy car block of `toy.carOffset`: each car's mean shrunk toward 0 with the car population's between spread, then the
 * reference set's members recentred so their mean is exactly 0 (a member without data at its shrunk 0); a car outside
 * the set is measured in the set's frame and never moves it. `breaks`: no recentring.
 */
export const toyCarBlock = (o: { breaks?: 'noRecentring' } = {}): Estimator<NormalStat> => {
  const key = 'toy.carOffset';
  const sigma = 0.3;
  return {
    id: 'toy.car-block',
    unit: 'toy',
    entries: [key],
    isolatedBy: 'each car against the field in one session',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: { [key]: { car: { zeroPoint: TOY_CAR_SUM.id } } },
    measure: measureNormal,
    empty: {},
    combine: combineNormal,
    subtract: subtractNormal,
    discount: (s, f) => Object.fromEntries(Object.entries(s).map(([p, x]) => [p, { n: x.n * f, sum: x.sum * f }])),
    estimate: (s, prior) => {
      const tau = num(prior('car:population', `${key}.tauBetween`));
      const raw = (p: ProfileId) => posterior(0, tau ** 2, tau, {}, s[p]?.n ?? 0, s[p]?.sum ?? 0, sigma);
      const cars = [...new Set([...TOY_TEAMS, ...Object.keys(s)])];
      const values = Object.fromEntries(cars.map((p) => [p, raw(p)]));
      const mean = TOY_TEAMS.reduce((m, p) => m + num(values[p]), 0) / TOY_TEAMS.length;
      return Object.fromEntries(
        cars.map((p) => {
          const v = values[p]!;
          const inSet = (TOY_TEAMS as readonly string[]).includes(p);
          return [p, { [key]: inSet && o.breaks !== 'noRecentring' ? { ...v, value: { known: true, value: num(v) - mean, at: 0 } } : v }];
        }),
      );
    },
    fromValue: () => ({}),
    observe: observeNothing,
  };
};

/** Everything `checkEstimator` needs for the toy car block; `myTeam`: the draws include My Team's car. */
export const toyCarCheck = (o: { myTeam?: boolean } = {}): EstimatorCheck<NormalStat> => {
  const tau = 0.5;
  const simulate = (rng: Rng): Simulated => {
    const raw = TOY_TEAMS.map(() => tau * normal(rng));
    const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
    const truth: Record<ProfileId, Record<EntryKey, number>> = Object.fromEntries(TOY_TEAMS.map((p, i) => [p, { 'toy.carOffset': raw[i]! - mean }]));
    if (o.myTeam) truth[MY_TEAM] = { 'toy.carOffset': tau * normal(rng) };
    const cars = Object.keys(truth);
    const sessions = [0, 1].map((i) => toySlice(cars.map((p) => ({ car: p, samples: Array.from({ length: 5 }, () => truth[p]!['toy.carOffset']! + 0.3 * normal(rng)) })), i));
    return { truth, sessions };
  };
  return {
    gen: normalStats([...TOY_TEAMS, MY_TEAM]),
    simulate,
    noData: (p) => ({ [p]: { n: 0, sum: 0 } }),
    values: { 'car:population': { 'toy.carOffset.tauBetween': pv(tau, 0) } },
    entries: [decl('toy.carOffset', 'car'), decl('toy.carOffset.tauBetween', 'car', { holder: 'car:population' })],
    zeroPoints: [TOY_CAR_SUM],
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// A block across three profile types

/** The block's entries and where each lives: a track's base, the track population's τ_W, the AI driver population's difficulty slope. */
export const TOY_BLOCK_VALUES = [
  ['track:3', 'toy.trackBase'],
  ['track:population', 'toy.tauW'],
  ['driver:ai-population', 'toy.difficultySlope'],
] as const;

/** Per entry of the block: the number of samples and their sum. */
export type BlockStat = Readonly<Record<EntryKey, { n: number; sum: number }>>;

/**
 * A toy block (math §5.4: `T`, τ_W and δ_diff are one block): its three entries live in a track profile, the track
 * population and the AI driver population, and one `estimate` solves all three. Its samples come as three cars, one per
 * entry (each car's `car` names the entry's profile).
 */
export const toyBlock = (): Estimator<BlockStat> => {
  const sigma = 0.3;
  const keyOf = (profile: ProfileId): EntryKey | undefined => TOY_BLOCK_VALUES.find(([p]) => p === profile)?.[1];
  return {
    id: 'toy.levels-block',
    unit: 'toy',
    entries: TOY_BLOCK_VALUES.map(([, key]) => key),
    blockBecause: 'the weekends\' field levels differ by track, τ_W and difficulty at once',
    isolatedBy: 'the weekends\' field levels across difficulties',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: {},
    measure: (slice) => {
      const out: Record<EntryKey, { n: number; sum: number }> = {};
      for (const [p, x] of samplesOf(slice)) {
        const key = keyOf(p);
        if (key !== undefined) out[key] = { n: (out[key]?.n ?? 0) + 1, sum: (out[key]?.sum ?? 0) + x };
      }
      return out;
    },
    empty: {},
    combine: combineNormal,
    subtract: subtractNormal,
    discount: (s, f) => Object.fromEntries(Object.entries(s).map(([k, x]) => [k, { n: x.n * f, sum: x.sum * f }])),
    estimate: (s) => {
      const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
      for (const [profile, key] of TOY_BLOCK_VALUES) {
        const x = s[key];
        if (x !== undefined && x.n > 0) out[profile] = { [key]: pv(x.sum / x.n, sigma / Math.sqrt(x.n), sigma / Math.sqrt(x.n), { block: { id: 'toy.levels-block', covariance: {} } }) };
      }
      return out;
    },
    fromValue: () => ({}),
    observe: observeNothing,
  };
};

/** Everything `checkEstimator` needs for the toy block: three sessions of the three entries' samples. */
export const toyBlockCheck = (): EstimatorCheck<BlockStat> => ({
  gen: fc.dictionary(fc.constantFrom(...TOY_BLOCK_VALUES.map(([, k]) => k)), fc.record({ n: fc.integer({ min: 1, max: 30 }), sum: fc.double({ min: -1000, max: 1000, noNaN: true }) })),
  simulate: (rng) => {
    const truth = Object.fromEntries(TOY_BLOCK_VALUES.map(([p, k]) => [p, { [k]: 2 * normal(rng) }]));
    const sessions = [0, 1, 2].map((i) => toySlice(TOY_BLOCK_VALUES.map(([p, k]) => ({ car: p, samples: Array.from({ length: 3 }, () => truth[p]![k]! + 0.3 * normal(rng)) })), i));
    return { truth, sessions };
  },
  noData: () => ({}),
  values: {},
  entries: [decl('toy.trackBase', 'track'), decl('toy.tauW', 'track', { holder: 'track:population' }), decl('toy.difficultySlope', 'driver', { holder: 'driver:ai-population' })],
  zeroPoints: [],
});
