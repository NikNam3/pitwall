// `incident-rates`' estimators (race model Plan 2 E16; math §2.6, §2.7, §3.2, §8.1; design §8, §11; R43, R60, R61, R68;
// C31, C43, C62a, C86): `incident-rates.retirement` and `incident-rates.big-mistake` (counts over laps, the rate family
// with its levels on the log-rate through `rateLevel`), `incident-rates.big-mistake-size` (robust per session, pooled
// through `perSessionPooled`), its robust noise scale the driver's learned log spread `incident-rates.bigMistakeSize.sigmaLog`
// (Q2 A, user 2026-11-24: no per-session MAD, no fallback), which `incident-rates.big-mistake-size-spread` learns. Held
// to `checkEstimator` (M1, M8's observe properties) on simulated races, and to the row's own rules: F6's one detector
// (C43), "a retired span opening after the finish is no retirement", AI drivers and persons alike by their role frames (R60).
import { known, type EntryKey, type MistakesOutput, type ParentRef, type ProfileKind, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, Observation, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { INCIDENT_RATES_ESTIMATORS, INCIDENT_RATES_LIVE } from '../../src/incident-rates/estimators.ts';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import { liveSlice } from '../../src/shared/refine/index.ts';
import { chain, PACE_MS, raceOf, SEGMENT_MS, viewAt, runAt, endOf } from '../mistakes/race.ts';
import {
  associationOf,
  BIG_MISTAKE,
  BIG_MISTAKE_KEY,
  BIG_MISTAKE_VALUES,
  CTX,
  estimatorOf,
  measuredStats,
  noDataOf,
  raceSlice,
  ref,
  RETIREMENT,
  RETIREMENT_KEY,
  RETIREMENT_VALUES,
  simulateBigMistakes,
  simulateRetirements,
  SIGMA_KEY,
  mergeValues,
  SIGMA_VALUES,
  sigmaRead,
  SIZE_KEY,
  SIZE_SPREAD,
  SIZE_VALUES,
  BIG_MISTAKE_SIZE,
  type SimCar,
} from './support.ts';

const est = (id: string): Estimator<unknown> => estimatorOf(INCIDENT_RATES_ESTIMATORS, id);

/** One session's observations of `e`; `read` gives every profile a log spread of 0.3 (the size's noise scale, Q2 A), nothing else (these entries subtract no value). */
const observed = (e: Estimator<unknown>, slice: DeepReadonly<SessionSlice>, read: ReadValue = sigmaRead(0.3)): Record<ValueRef, Observation> => e.observe(e.measure(slice, CTX), read, CTX).values;

const normalOf = (o: Observation | undefined): { value: number; variance: number } => {
  if (o === undefined || o.kind !== 'normal') throw new Error(`not a normal observation: ${JSON.stringify(o)}`);
  return { value: o.value, variance: o.variance };
};

const countsOf = (o: Observation | undefined): { events: number; exposure: number } => {
  if (o === undefined || o.kind !== 'counts') throw new Error(`not a counts observation: ${JSON.stringify(o)}`);
  return { events: o.events, exposure: o.exposure };
};

const AI5 = 'driver:ai:5';
const AI6 = 'driver:ai:6';
const PERSON = 'driver:person:alex';

// ---------------------------------------------------------------------------------------------------------------------
// The declarations (P0's catalogue; entry-keys §3)

/** The keys of the catalogue that name `id` as their estimator, without the per-setting copies (M7a learns those, R68). */
const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((d) => d.estimator === id && !d.key.includes('#')).map((d) => d.key);

/** Entry-keys §3: a kind-1 driver value and its τs shrink toward the same key of their population; the populations' own keys and every between spread are roots. */
const parentsOf = (key: EntryKey, rate: boolean): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const shrinking = (k: EntryKey) => ({ aiDriver: { profile: 'driver:ai-population', key: k }, person: { profile: 'driver:defaults', key: k }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [key]: shrinking(key),
    [`${key}.tauRound`]: shrinking(`${key}.tauRound`),
    [`${key}.tauSession`]: shrinking(`${key}.tauSession`),
    [`${key}.tauRound.tauBetween`]: root,
    [`${key}.tauSession.tauBetween`]: root,
    [`${key}.tauBetween`]: root,
    ...(rate && { [`${key}.raceLengthBetween`]: root }),
  };
};

describe('the declarations (P0 catalogue; entry-keys §3; design §8)', () => {
  const ROWS = [
    { id: RETIREMENT, key: RETIREMENT_KEY, rate: true },
    { id: BIG_MISTAKE, key: BIG_MISTAKE_KEY, rate: true },
    { id: BIG_MISTAKE_SIZE, key: SIZE_KEY, rate: false },
    { id: SIZE_SPREAD, key: SIGMA_KEY, rate: false },
  ] as const;

  it('the unit holds exactly its four estimators (Q2 A: the size spread its own)', () => {
    expect(INCIDENT_RATES_ESTIMATORS.map((e) => e.id).sort()).toEqual([BIG_MISTAKE, BIG_MISTAKE_SIZE, RETIREMENT, SIZE_SPREAD].sort());
  });

  for (const { id, key, rate } of ROWS) {
    it(`${id}: its entries are the catalogue's, its parents entry-keys §3's, its version (D16 bumps: masked.test.ts)`, () => {
      const e = est(id);
      expect(e.unit).toBe('incident-rates');
      expect([...e.entries].sort()).toEqual(catalogueKeys(id).sort());
      expect(e.parents).toEqual(parentsOf(key, rate));
      expect(e.version).toBeGreaterThanOrEqual(1);
      expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
      expect(e.blockBecause).toBeUndefined();
    });
  }

  it('the rates and the size spread read nothing (–); the size reads the size spread, its noise scale (Q2 A)', () => {
    for (const id of [RETIREMENT, BIG_MISTAKE, SIZE_SPREAD]) {
      expect(est(id).reads, id).toEqual([]);
      expect(est(id).levelReads ?? [], id).toEqual([]);
    }
    expect(est(BIG_MISTAKE_SIZE).reads).toEqual([SIZE_SPREAD]);
  });

  it('the rates are fixed-size counts (incremental); the size and its spread keep their raw losses (quick; design §8)', () => {
    expect(est(RETIREMENT).kind).toBe('incremental');
    expect(est(BIG_MISTAKE).kind).toBe('incremental');
    expect(est(BIG_MISTAKE_SIZE).kind).toBe('quick');
    expect(est(SIZE_SPREAD).kind).toBe('quick');
  });

  it('the rates, per race-length setting (R68), give their one-setting group estimate: per session its counts (estimateGroup)', () => {
    for (const id of [RETIREMENT, BIG_MISTAKE]) expect(typeof est(id).estimateGroup).toBe('function');
  });

  it("the refined calculators' specs: every one runs on laps; F6's two read this session through liveFrom mistakes (C43: one detector)", () => {
    for (const id of [RETIREMENT, BIG_MISTAKE, BIG_MISTAKE_SIZE, SIZE_SPREAD]) expect(INCIDENT_RATES_LIVE[id]?.live, id).toEqual(expect.arrayContaining(['laps']));
    for (const id of [BIG_MISTAKE, BIG_MISTAKE_SIZE, SIZE_SPREAD]) expect(INCIDENT_RATES_LIVE[id]?.liveFrom?.unit, id).toBe('mistakes');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// checkEstimator (C86; M1, M8)

describe('checkEstimator (C86; math §4.3, §8.1; R43, R61)', () => {
  it('incident-rates.retirement holds every property, recovering the planted rates and each race\'s θ_s', () => {
    const e = est(RETIREMENT);
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e, (rng, uid) => simulateRetirements(rng, uid)),
        simulate: (rng) => simulateRetirements(rng),
        noData: noDataOf(e),
        values: RETIREMENT_VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
        runs: 50,
      }),
    ).not.toThrow();
  }, 600_000);

  it('incident-rates.big-mistake holds every property, recovering the planted chances and each race\'s θ_s', () => {
    const e = est(BIG_MISTAKE);
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e, (rng, uid) => simulateBigMistakes(rng, 'rate', uid, { races: 1, laps: 8 })),
        simulate: (rng) => simulateBigMistakes(rng, 'rate'),
        noData: noDataOf(e),
        values: BIG_MISTAKE_VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
        draws: 100,
        runs: 50,
      }),
    ).not.toThrow();
  }, 600_000);

  it('incident-rates.big-mistake-size-spread holds every property, recovering the planted log spreads and each race\'s θ_s (Q2 A)', () => {
    const e = est(SIZE_SPREAD);
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e, (rng, uid) => simulateBigMistakes(rng, 'spread', uid, { races: 1, laps: 8 })),
        simulate: (rng) => simulateBigMistakes(rng, 'spread'),
        noData: noDataOf(e),
        values: SIGMA_VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
        draws: 100,
        runs: 50,
      }),
    ).not.toThrow();
  }, 600_000);

  it('incident-rates.big-mistake-size holds every property, recovering the planted sizes and each race\'s θ_s, its noise scale each driver\'s read log spread (Q2 A)', () => {
    const e = est(BIG_MISTAKE_SIZE);
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e, (rng, uid) => simulateBigMistakes(rng, 'size', uid, { races: 1, laps: 8 })),
        simulate: (rng) => simulateBigMistakes(rng, 'size'),
        noData: noDataOf(e),
        values: mergeValues(SIZE_VALUES, SIGMA_VALUES),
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
// Retirements (math §2.6; design §11)

/** Two cars of 20 laps: car 0 driven by AI driver 5, car 1 by AI driver 6; `over` changes car 0. */
const twoCars = (over: Partial<SimCar>, o: { human?: boolean; finishAt?: number } = {}): DeepReadonly<SessionSlice> =>
  raceSlice({
    cars: [{ car: 0, laps: 20, ...over }, { car: 1, laps: 20 }],
    association: associationOf([AI5, AI6], [o.human ? PERSON : null, null]),
    noCrossings: true,
    ...(o.finishAt !== undefined && { finishAt: o.finishAt }),
  });

describe('retirements over laps driven (math §2.6; design §11)', () => {
  it('a retirement during the race is one event of the driver role driving then, over the laps it drove', () => {
    const obs = observed(est(RETIREMENT), twoCars({ laps: 12, retireAfterLap: 12 }));
    const own = countsOf(obs[ref(AI5, RETIREMENT_KEY)]);
    expect(own.events).toBe(1);
    expect(own.exposure).toBeGreaterThanOrEqual(12);
    expect(own.exposure).toBeLessThanOrEqual(13);
    const other = countsOf(obs[ref(AI6, RETIREMENT_KEY)]);
    expect(other.events).toBe(0);
    expect(other.exposure).toBeGreaterThanOrEqual(20);
    expect(other.exposure).toBeLessThanOrEqual(21);
  });

  it('a retired span opening after the finish is no retirement', () => {
    const finishAt = 1_000 + 20 * PACE_MS + PACE_MS;
    const obs = observed(est(RETIREMENT), twoCars({ retireAt: finishAt + 90_000 }, { finishAt }));
    expect(countsOf(obs[ref(AI5, RETIREMENT_KEY)]).events).toBe(0);
  });

  it('AI drivers and persons alike (R60): a retirement while the human drives is the person\'s, never the AI driver\'s; each role over its own laps', () => {
    const slice = twoCars({ laps: 16, retireAfterLap: 16, roles: [{ role: 'ai', fromLap: 1 }, { role: 'human', fromLap: 9 }] }, { human: true });
    const obs = observed(est(RETIREMENT), slice);
    const person = countsOf(obs[ref(PERSON, RETIREMENT_KEY)]);
    const ai = countsOf(obs[ref(AI5, RETIREMENT_KEY)]);
    expect(person.events).toBe(1);
    expect(ai.events).toBe(0);
    expect(ai.exposure).toBeGreaterThanOrEqual(7);
    expect(ai.exposure).toBeLessThanOrEqual(9);
    expect(person.exposure).toBeGreaterThanOrEqual(7);
    expect(person.exposure).toBeLessThanOrEqual(9);
  });

  it('estimateGroup: one setting group\'s rates are each session\'s counts (R68, R74; review M1)', () => {
    const e = est(RETIREMENT);
    const a = e.measure(twoCars({ laps: 12, retireAfterLap: 12 }), CTX);
    const b = e.measure(raceSlice({ cars: [{ car: 0, laps: 20 }], association: associationOf([AI5]), noCrossings: true, uid: 'second' }), CTX);
    const group = e.estimateGroup?.(e.combine(a, b), () => undefined, { [ref(AI5, RETIREMENT_KEY)]: { round: 0.25, session: 0.3 } }, CTX);
    const rates = group?.rates[ref(AI5, RETIREMENT_KEY)] ?? [];
    expect(rates).toHaveLength(2);
    expect(rates.reduce((s, r) => s + r.events, 0)).toBe(1);
    expect(rates.reduce((s, r) => s + r.exposure, 0)).toBeGreaterThanOrEqual(32);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Big mistakes (math §2.7; design §11): F6's losses over 5 s

/** Two cars of 10 laps, AI drivers 5 and 6; car 0 loses `ms` in mini-sector 20 of lap 5. */
const bigLoss = (ms: number, o: { sc?: { from: number; to: number } } = {}): DeepReadonly<SessionSlice> =>
  raceSlice({ cars: [{ car: 0, laps: 10, delays: [{ lap: 5, segment: 20, ms }] }, { car: 1, laps: 10 }], association: associationOf([AI5, AI6]), ...(o.sc !== undefined && { sc: o.sc }) });

describe("big mistakes: F6's losses over 5 s (math §2.7; design §11)", () => {
  it('an own loss over 5 s is one big mistake of the driver role driving then; its size is the loss', () => {
    const slice = bigLoss(9_000);
    expect(countsOf(observed(est(BIG_MISTAKE), slice)[ref(AI5, BIG_MISTAKE_KEY)]).events).toBe(1);
    expect(countsOf(observed(est(BIG_MISTAKE), slice)[ref(AI6, BIG_MISTAKE_KEY)]).events).toBe(0);
    const size = observed(est(BIG_MISTAKE_SIZE), slice)[ref(AI5, SIZE_KEY)];
    expect(size?.kind).toBe('normal');
    expect(size?.kind === 'normal' ? size.value : Number.NaN).toBeCloseTo(9_000, 0);
    expect(observed(est(BIG_MISTAKE_SIZE), slice)[ref(AI6, SIZE_KEY)]).toBeUndefined();
  });

  it('a loss of 5 s or less is no big mistake', () => {
    expect(countsOf(observed(est(BIG_MISTAKE), bigLoss(4_000))[ref(AI5, BIG_MISTAKE_KEY)]).events).toBe(0);
  });

  it("a big loss F6 classifies neutralised (under an SC) is no big mistake (neutralisation only through F6's classes)", () => {
    const at = 1_000 + 4 * PACE_MS + 20 * SEGMENT_MS;
    const slice = bigLoss(9_000, { sc: { from: at - 10 * SEGMENT_MS, to: at + 30_000 } });
    expect(countsOf(observed(est(BIG_MISTAKE), slice)[ref(AI5, BIG_MISTAKE_KEY)]).events).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The size's noise scale: the driver's learned log spread (Q2 A, user 2026-11-24: no per-session MAD, no fallback)

/** Two cars of 12 laps, AI drivers 5 and 6; car 0 loses `own` (ms), one per lap from lap 4, car 1 `other`, one per lap from lap 5. */
const losses = (own: readonly number[], other: readonly number[] = []): DeepReadonly<SessionSlice> =>
  raceSlice({
    cars: [
      { car: 0, laps: 12, delays: own.map((ms, i) => ({ lap: 4 + 2 * i, segment: 20, ms })) },
      { car: 1, laps: 12, delays: other.map((ms, i) => ({ lap: 5 + 2 * i, segment: 30, ms })) },
    ],
    association: associationOf([AI5, AI6]),
  });

describe("the size's noise scale is the driver's read log spread (Q2 A; R62)", () => {
  it('a session with one big mistake weighs it with the read sigmaLog, no fallback: its spread scales with the read log spread', () => {
    const slice = losses([9_000]);
    const at3 = normalOf(observed(est(BIG_MISTAKE_SIZE), slice, sigmaRead(0.3))[ref(AI5, SIZE_KEY)]);
    const at6 = normalOf(observed(est(BIG_MISTAKE_SIZE), slice, sigmaRead(0.6))[ref(AI5, SIZE_KEY)]);
    expect(at3.value).toBeCloseTo(9_000, 0);
    expect(at6.value).toBeCloseTo(9_000, 0);
    expect(at3.variance).toBeGreaterThan(0);
    expect(Math.sqrt(at6.variance / at3.variance)).toBeCloseTo(2, 6);
  });

  it("another driver's sizes in the session do not move a driver's observation (no session MAD)", () => {
    const alone = normalOf(observed(est(BIG_MISTAKE_SIZE), losses([9_000]))[ref(AI5, SIZE_KEY)]);
    const withOther = normalOf(observed(est(BIG_MISTAKE_SIZE), losses([9_000], [7_000, 25_000]))[ref(AI5, SIZE_KEY)]);
    expect(withOther.value).toBeCloseTo(alone.value, 6);
    expect(withOther.variance / alone.variance).toBeCloseTo(1, 9);
  });

  // ported (simulator switch, task K; C3, C62a): a run snapshot holds unknown where no source holds a declared default,
  // and a key missing from it reads its declared default; observe (a run's refinement) then observes nothing of the
  // driver, no fallback; learning keeps its check (the chain order guarantees the read values there)
  it.each([
    ['unknown (a declared default no source holds)', pv(null, 0)],
    ['missing from the snapshot', undefined],
  ] as const)("with a driver's log spread %s observe gives no observation of that driver, never a fallback or a throw; the other driver still observes", (_, sigma) => {
    const slice = losses([9_000], [7_000]);
    const read: ReadValue = (profile, key) => (profile === AI5 && key === SIGMA_KEY ? sigma : sigmaRead(0.3)(profile, key));
    expect(() => observed(est(BIG_MISTAKE_SIZE), slice, read)).not.toThrow();
    const obs = observed(est(BIG_MISTAKE_SIZE), slice, read);
    expect(obs[ref(AI5, SIZE_KEY)]).toBeUndefined();
    expect(obs[ref(AI6, SIZE_KEY)]).toBeDefined();
    expect(obs[ref(AI6, SIZE_KEY)]).toEqual(observed(est(BIG_MISTAKE_SIZE), slice)[ref(AI6, SIZE_KEY)]);
  });

  it('learning without a read log spread has nothing it could fall back on: it throws (no declared fallback)', () => {
    const e = est(BIG_MISTAKE_SIZE);
    const s = e.measure(losses([9_000]), CTX);
    expect(() => e.estimate(s, () => undefined, () => undefined, CTX)).toThrow();
  });
});

describe("the size spread: a driver's log spread of big-mistake sizes within a session (Q2 A)", () => {
  it('a session with one big mistake gives no observation of it', () => {
    expect(observed(est(SIZE_SPREAD), losses([9_000]))[ref(AI5, SIGMA_KEY)]).toBeUndefined();
  });

  it('two or more give one: positive, wider for wider sizes, the same for sizes scaled alike (a log spread)', () => {
    const narrow = normalOf(observed(est(SIZE_SPREAD), losses([9_000, 11_000, 10_000]))[ref(AI5, SIGMA_KEY)]);
    const wide = normalOf(observed(est(SIZE_SPREAD), losses([9_000, 18_000, 12_000]))[ref(AI5, SIGMA_KEY)]);
    const scaled = normalOf(observed(est(SIZE_SPREAD), losses([13_500, 27_000, 18_000]))[ref(AI5, SIGMA_KEY)]);
    expect(narrow.value).toBeGreaterThan(0);
    expect(wide.value).toBeGreaterThan(narrow.value);
    expect(scaled.value).toBeCloseTo(wide.value, 2);
    expect(observed(est(SIZE_SPREAD), losses([9_000, 18_000, 12_000]))[ref(AI6, SIGMA_KEY)]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// One detector (C43; M8 `liveFrom`): the live statistic from F6's output = measure of the live slice

describe("measure = the summary of F6's fold over the slice; live through liveFrom mistakes (C43; M8)", () => {
  const race = raceOf({
    runs: [
      { car: 0, startAt: 1_000, laps: 8, delays: [{ lap: 4, segment: 10, ms: 7_000 }, { lap: 6, segment: 33, ms: 2_000 }] },
      { car: 1, startAt: 46_000, laps: 8, delays: [{ lap: 7, segment: 5, ms: 12_000 }] },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }, { kind: 'human', at: 46_000 + 4 * PACE_MS }])],
  });
  const association = associationOf([AI5, AI6], [null, PERSON]);
  const liveView = (t: number): EngineView => ({ ...viewAt(race, t), profiles: known({ snapshot: 'S', association, values: {} }, 0) });
  const times = [...new Set(race.crossings.map((c) => c.at))].filter((_, i) => i % 3 === 0).concat(endOf(race));

  for (const id of [BIG_MISTAKE, BIG_MISTAKE_SIZE, SIZE_SPREAD]) {
    it(`${id}: statistic(mistakes' output, the live slice) equals measure(the live slice) at every third crossing of a race`, () => {
      const e = est(id);
      const statistic = INCIDENT_RATES_LIVE[id]?.liveFrom?.statistic;
      expect(statistic).toBeTypeOf('function');
      for (const t of times) {
        const view = liveView(t);
        const output: MistakesOutput = runAt(view);
        const slice = liveSlice(view);
        const live = statistic?.(output, slice);
        const measured = e.measure(slice, { ...CTX, config: view.config });
        if (!closeTo(live, measured)) throw new Error(`at ${t}: the live statistic ${JSON.stringify(live)} differs from measure ${JSON.stringify(measured)}`);
      }
    }, 120_000);
  }

  it("the race's statistic counts car 0's 7 s loss for AI driver 5 and car 1's 12 s loss for the person who drove it then", () => {
    const view = liveView(endOf(race));
    const obs = observed(est(BIG_MISTAKE), liveSlice(view));
    expect(countsOf(obs[ref(AI5, BIG_MISTAKE_KEY)]).events).toBe(1);
    expect(countsOf(obs[ref(PERSON, BIG_MISTAKE_KEY)]).events).toBe(1);
    expect(countsOf(obs[ref(AI6, BIG_MISTAKE_KEY)]).events).toBe(0);
  });
});
