// `imperfection`'s estimator (race model Plan 2 E18; math §2.7, §3.2, §8.1; design §8, §11; R60, R61, R62; C31, C43,
// C62a, C86): `imperfection.distribution`, the block of a driver role's small-mistake scale and shape (kind 1 both,
// levels on the log), from F6's one detector (C43): per lap its ε, the signed sum of its own mini-sector losses against
// the driver's own reference (ruling Q2; a lap with a neutralised, traffic, excluded or contact mini-sector or a big loss
// gives none, Q2, Q4; ε ≤ 0 gives none, Q3; a lap `dryLap` calls wet gives none, round-2 Q4), the lap formula's change
// in state since the reference subtracted (`statePartMs`, Q5), the reference standing for the state at F6's 20 %
// quantile position of its reference laps' states (round-2 Q1 (c)); per session a maximum-likelihood gamma fit (shape k,
// scale θ, Q1; `estimate` with the small-sample bias-corrected shape, round-2 Q1 (c)) with its Fisher covariance as
// a block (Q6), then `perSessionPooled` on the log. It reads the pace chain (review F8). Held to the declarations of
// P0's catalogue and entry-keys §3, to `checkEstimator` on simulated races (gamma ε planted per lap, per driver role,
// on laps whose state changes), and to the row's own rules: live through `liveFrom` `mistakes`, "no negative losses",
// "neutralised and traffic losses never enter", a lap with a big loss gives no ε, AI drivers and persons alike by their
// role frames (R60).
import { known, MINI_SECTORS, type EntryKey, type MistakesOutput, type ParentRef, type ProfileId, type ProfileKind, type ValueRef } from '@pitwall/domain';
import { createRng, type BlockObservation, type DeepReadonly, type EngineView, type Estimator, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { IMPERFECTION_BLOCKS } from '../../src/imperfection/entries.ts';
import { IMPERFECTION_ESTIMATORS, IMPERFECTION_LIVE } from '../../src/imperfection/estimators.ts';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import { liveSlice } from '../../src/shared/refine/index.ts';
import { boundaryAt, chain, endOf, PACE_MS, raceOf, runAt, viewAt, type Delay } from '../mistakes/race.ts';
import {
  AI5,
  AI6,
  associationOf,
  CTX,
  declaredRead,
  DISTRIBUTION,
  DISTRIBUTION_VALUES,
  estimatorOf,
  measuredStats,
  noDataOf,
  observedOf,
  observedRefs,
  PACE_CHAIN,
  PERSON,
  raceSlice,
  readOf,
  ref,
  SCALE_KEY,
  SHAPE_KEY,
  simulateDistribution,
  stateChangeMs,
  stateOver,
  TRACK,
  TYRE,
  dryView,
  LOSS_PER_PCT_MS,
  type SimCar,
  type SimRace,
} from './support.ts';

const est = (): Estimator<unknown> => estimatorOf(IMPERFECTION_ESTIMATORS, DISTRIBUTION);

const measured = (slice: DeepReadonly<SessionSlice>): unknown => est().measure(slice, CTX);
const observe = (slice: DeepReadonly<SessionSlice>): ReturnType<Estimator<unknown>['observe']> => est().observe(est().measure(slice, CTX), declaredRead, CTX);

// ---------------------------------------------------------------------------------------------------------------------
// The declarations (P0's catalogue; entry-keys §3)

/** The keys of the catalogue that name `id` as their estimator, without per-setting copies. */
const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((d) => d.estimator === id && !d.key.includes('#')).map((d) => d.key);

/** Entry-keys §3: a kind-1 driver value and its τs shrink toward the same key of their population; the populations' own keys and every between spread are roots. */
const parentsOf = (key: EntryKey): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const shrinking = (k: EntryKey) => ({ aiDriver: { profile: 'driver:ai-population', key: k }, person: { profile: 'driver:defaults', key: k }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [key]: shrinking(key),
    [`${key}.tauRound`]: shrinking(`${key}.tauRound`),
    [`${key}.tauSession`]: shrinking(`${key}.tauSession`),
    [`${key}.tauRound.tauBetween`]: root,
    [`${key}.tauSession.tauBetween`]: root,
    [`${key}.tauBetween`]: root,
  };
};

describe('the declarations (P0 catalogue; entry-keys §3; design §8)', () => {
  it('the unit holds exactly one estimator, the block imperfection.distribution', () => {
    expect((IMPERFECTION_ESTIMATORS ?? []).map((e) => e.id)).toEqual([DISTRIBUTION]);
  });

  it("its entries are the catalogue's (scale, shape and their τs), its parents entry-keys §3's, version 1, unit imperfection", () => {
    const e = est();
    expect(e.unit).toBe('imperfection');
    expect([...e.entries].sort()).toEqual(catalogueKeys(DISTRIBUTION).sort());
    expect(e.entries).toEqual(expect.arrayContaining([SCALE_KEY, SHAPE_KEY]));
    expect(e.parents).toEqual({ ...parentsOf(SCALE_KEY), ...parentsOf(SHAPE_KEY) });
    expect(e.version).toBe(1);
    expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
  });

  it("it is a block: scale and shape solved together, with the catalogue's reason (C62a)", () => {
    expect(est().blockBecause).toBe(IMPERFECTION_BLOCKS[DISTRIBUTION]);
  });

  it('it keeps the raw losses per session: a quick estimator (design §8, C31.1)', () => {
    expect(est().kind).toBe('quick');
  });

  it("it reads the pace chain: driver-pace.offset and its reads (review F8); no level read", () => {
    expect(est().reads).toEqual(expect.arrayContaining([...PACE_CHAIN]));
    expect(est().levelReads ?? []).toEqual([]);
  });

  it("its refined calculator runs on miniSectors and reads this session through liveFrom mistakes (C43: one detector)", () => {
    const spec = IMPERFECTION_LIVE?.[DISTRIBUTION];
    expect(spec?.live).toEqual(expect.arrayContaining(['miniSectors']));
    expect(spec?.liveFrom?.unit).toBe('mistakes');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The row's own rules: which of F6's losses enter (math §2.7; design §11)

/** Car 0 (AI driver 5) and car 1 (AI driver 6), 10 laps each, 45 s apart; `over` changes car 0, `uid` names the session. */
const twoCars = (
  over: Partial<SimCar> = {},
  o: { sc?: { from: number; to: number }; finishAt?: number; uid?: string; weather?: SimRace['weather'] } = {},
): DeepReadonly<SessionSlice> =>
  raceSlice({
    cars: [{ car: 0, startAt: 1_000, laps: 10, ...over }, { car: 1, startAt: 46_000, laps: 10 }],
    association: associationOf([AI5, AI6]),
    uid: o.uid ?? 'same',
    ...(o.sc !== undefined && { sc: o.sc }),
    ...(o.finishAt !== undefined && { finishAt: o.finishAt }),
    ...(o.weather !== undefined && { weather: o.weather }),
  });

/** Small own losses (under F6's 5 s) of car 0 in laps 7–9. */
const LATE_LOSSES = [
  { lap: 7, segment: 12, ms: 600 },
  { lap: 8, segment: 30, ms: 1_200 },
  { lap: 9, segment: 4, ms: 900 },
];

describe('neutralised and traffic losses never enter (F6 classes only; C43)', () => {
  // an SC from the start of lap 7 to the flag: every later mini-sector of both cars is neutralised (F6)
  const scFrom = 1_000 + 6 * PACE_MS;
  const finishAt = 1_000 + 12 * PACE_MS;
  const sc = { from: scFrom, to: finishAt + 1 };

  it('losses under an SC change nothing of the statistic', () => {
    expect(closeTo(measured(twoCars({ delays: LATE_LOSSES }, { sc, finishAt })), measured(twoCars({}, { sc, finishAt })))).toBe(true);
  });

  it('control: the same losses on a green track do change it', () => {
    expect(closeTo(measured(twoCars({ delays: LATE_LOSSES }, { finishAt })), measured(twoCars({}, { finishAt })))).toBe(false);
  });

  /** Car 1 (AI driver 6) 400 ms behind car 0 (AI driver 5) at every line, or 45 s apart; car 1 loses `delays`. */
  const follower = (gapMs: number, delays: readonly Delay[] = []): DeepReadonly<SessionSlice> =>
    raceSlice({
      cars: [
        { car: 0, startAt: 1_000, laps: 10 },
        { car: 1, startAt: 1_000 + gapMs, laps: 10, delays },
      ],
      association: associationOf([AI5, AI6]),
      uid: 'same',
    });
  // 300 ms in lap 6: the follower is still within F6's 1 s traffic gap afterwards (700 ms)
  const TRAFFIC_LOSS = [{ lap: 6, segment: 20, ms: 300 }];

  it('a loss F6 classifies traffic (within 1 s behind another car) changes nothing of the statistic', () => {
    expect(closeTo(measured(follower(400, TRAFFIC_LOSS)), measured(follower(400)))).toBe(true);
  });

  it('control: the same loss with the cars apart does change it', () => {
    expect(closeTo(measured(follower(45_000, TRAFFIC_LOSS)), measured(follower(45_000)))).toBe(false);
  });
});

/** Small own losses of car 0 in laps 3–9, one per lap in different mini-sectors: every one of these laps gives an ε. */
const BASE_LOSSES: Delay[] = [
  { lap: 3, segment: 21, ms: 500 },
  { lap: 4, segment: 28, ms: 800 },
  { lap: 5, segment: 35, ms: 350 },
  { lap: 6, segment: 42, ms: 950 },
  { lap: 7, segment: 49, ms: 650 },
  { lap: 8, segment: 6, ms: 420 },
  { lap: 9, segment: 13, ms: 1_100 },
];

/** AI driver 5's block (scale and shape) of an observation: the part these tests compare. */
const blockOf = (out: ReturnType<Estimator<unknown>['observe']>, profile: ProfileId): BlockObservation | undefined => out.blocks.find((b) => b.refs.includes(ref(profile, SCALE_KEY)));
const fitOf = (out: ReturnType<Estimator<unknown>['observe']>, profile: ProfileId): { values: number[]; covariance: number[][] } | undefined => {
  const b = blockOf(out, profile);
  return b === undefined ? undefined : { values: b.values, covariance: b.covariance };
};

describe('no negative losses: a lap whose ε ≤ 0 gives no observation, dropped, never clamped (rulings Q2, Q3; math §2.7)', () => {
  // in the last lap, so no later reference rests on its mini-sectors (F6's reference: the last clean laps before it)
  const lastLap = (delays: readonly Delay[], laps = 10): DeepReadonly<SessionSlice> => twoCars({ laps, delays: [...BASE_LOSSES, ...delays] });

  it('a last lap faster than its reference: how much faster changes nothing', () => {
    const a = fitOf(observe(lastLap([{ lap: 10, segment: 20, ms: -300 }])), AI5);
    expect(a).toBeDefined();
    expect(closeTo(a, fitOf(observe(lastLap([{ lap: 10, segment: 20, ms: -900 }])), AI5))).toBe(true);
  });

  it('dropped, never clamped: the observation is as if the car had not driven that lap', () => {
    const a = fitOf(observe(lastLap([{ lap: 10, segment: 20, ms: -300 }])), AI5);
    expect(a).toBeDefined();
    expect(closeTo(a, fitOf(observe(lastLap([], 9)), AI5))).toBe(true);
  });

  it("signed: a lap's ε is the sum of its mini-sectors' losses (+900 and −300 = +600)", () => {
    const split = fitOf(observe(lastLap([{ lap: 10, segment: 10, ms: 900 }, { lap: 10, segment: 20, ms: -300 }])), AI5);
    const one = fitOf(observe(lastLap([{ lap: 10, segment: 10, ms: 600 }])), AI5);
    expect(split).toBeDefined();
    expect(closeTo(split, one, 1e-6)).toBe(true);
  });

  it('control: how much slower does change it', () => {
    expect(closeTo(fitOf(observe(lastLap([{ lap: 10, segment: 20, ms: 300 }])), AI5), fitOf(observe(lastLap([{ lap: 10, segment: 20, ms: 900 }])), AI5))).toBe(false);
  });
});

describe('per lap: a lap with a big loss, or a neutralised mini-sector, gives no ε (rulings Q2, Q4: own only, without big ones)', () => {
  /** Car 0 with the base losses, lap 6's further own loss of `ms` in mini-sector 30 and `extra`. */
  const withLap6 = (ms: number, extra: readonly Delay[] = [], o: { sc?: { from: number; to: number } } = {}): DeepReadonly<SessionSlice> =>
    twoCars({ delays: [...BASE_LOSSES, { lap: 6, segment: 30, ms }, ...extra] }, o);

  // F6's big loss: over 5 s (E16's events)
  const BIG = [{ lap: 6, segment: 5, ms: 9_000 }];

  it("with a big loss in lap 6, the size of lap 6's other own loss changes nothing", () => {
    const a = fitOf(observe(withLap6(300, BIG)), AI5);
    expect(a).toBeDefined();
    expect(closeTo(a, fitOf(observe(withLap6(900, BIG)), AI5))).toBe(true);
  });

  it('control: without the big loss it does change it', () => {
    expect(closeTo(fitOf(observe(withLap6(300)), AI5), fitOf(observe(withLap6(900)), AI5))).toBe(false);
  });

  // an SC over car 0's mini-sectors 36–40 of lap 6 (after the loss in mini-sector 30), racing again afterwards
  const car0 = { car: 0, startAt: 1_000, laps: 10, delays: [...BASE_LOSSES, { lap: 6, segment: 30, ms: 900 }] };
  const sc = { from: boundaryAt(car0, 6, 36), to: boundaryAt(car0, 6, 41) };

  it("with a neutralised mini-sector in lap 6, the size of lap 6's own loss before it changes nothing", () => {
    const a = fitOf(observe(withLap6(300, [], { sc })), AI5);
    expect(a).toBeDefined();
    expect(closeTo(a, fitOf(observe(withLap6(900, [], { sc })), AI5))).toBe(true);
  });
});

describe('a wet lap gives no ε: laps through dryLap only (round-2 ruling Q4; R19, R31; L1)', () => {
  // light rain from car 0's mini-sector 10 of lap 6 on: lap 6 and every later lap of both cars is not dry (`dryLap`)
  const car0 = { car: 0, startAt: 1_000, laps: 10, delays: BASE_LOSSES };
  const rain = [{ at: 0, weather: 'clear' as const }, { at: boundaryAt(car0, 6, 10), weather: 'lightRain' as const }];
  /** Car 0 with the base losses and a further own loss of `ms` in lap 8, mini-sector 30. */
  const withLap8 = (ms: number, weather?: SimRace['weather']): DeepReadonly<SessionSlice> =>
    twoCars({ delays: [...BASE_LOSSES, { lap: 8, segment: 30, ms }] }, weather === undefined ? {} : { weather });

  it("after the first rain, the size of a lap's own loss changes nothing (the dry laps before it still give their ε)", () => {
    const a = fitOf(observe(withLap8(300, rain)), AI5);
    expect(a).toBeDefined();
    expect(closeTo(a, fitOf(observe(withLap8(900, rain)), AI5))).toBe(true);
  });

  it('control: on a dry track it does change it', () => {
    expect(closeTo(fitOf(observe(withLap8(300)), AI5), fitOf(observe(withLap8(900)), AI5))).toBe(false);
  });

  it('a session without any weather record gives no ε (unknown weather is not dry, C3)', () => {
    expect(fitOf(observe(withLap8(900, [])), AI5)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The state (ruling Q5): observe subtracts the lap formula's change in state between the reference laps and the lap

describe("a lap's ε less its change in state since its reference laps (statePartMs; ruling Q5)", () => {
  /** Car 0's laps 1–6 in one state (start = end: no doubt which sample the lap formula reads); lap 7 in `last`, its time changed by `paceMs`. */
  const stateRace = (last: { fuelKg: number; wearPct: number }, paceMs: number): DeepReadonly<SessionSlice> =>
    raceSlice({
      cars: [
        {
          car: 0,
          startAt: 1_000,
          laps: 7,
          delays: BASE_LOSSES.filter((d) => d.lap <= 7),
          paceOf: (lap) => (lap === 7 ? PACE_MS + paceMs : PACE_MS),
          lapOver: (lap) => (lap === 7 ? stateOver({ ...last, setAge: 10 + lap }) : stateOver({ fuelKg: 80, wearPct: 20, setAge: 10 + lap })),
        },
        { car: 1, startAt: 46_000, laps: 7 },
      ],
      association: associationOf([AI5, AI6]),
      uid: 'state',
    });
  // lap 7 with 10 kg less fuel and 4 % more wear: the state part changes by 30 · (−10) + 50 · 4 = −100 ms
  const change = stateChangeMs(-10, 4);
  const same = stateRace({ fuelKg: 80, wearPct: 20 }, 0);
  const moved = stateRace({ fuelKg: 70, wearPct: 24 }, change);
  const without = (values: Record<EntryKey, number>): ReadValue =>
    readOf({ [TRACK]: Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith('track')).map(([k, v]) => [k, pv(v, 0)])), [TYRE]: Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith('tyre')).map(([k, v]) => [k, pv(v, 0)])) });

  it('a lap whose time changed by exactly its state change gives the same observation as a lap in the same state', () => {
    const a = fitOf(observe(same), AI5);
    expect(a).toBeDefined();
    expect(change).toBe(-100);
    expect(closeTo(fitOf(observe(moved), AI5), a, 1e-6)).toBe(true);
  });

  it('control: without the state values to subtract (fuel effect and loss scale at 0) it differs', () => {
    const zero = without({ 'track-evolution.fuelEffect': 0, 'tyre-pace.lossScale': 0 });
    expect(closeTo(fitOf(est().observe(est().measure(moved, CTX), zero, CTX), AI5), fitOf(observe(same), AI5), 1e-6)).toBe(false);
  });

  it('laps in one state: the state values change nothing of the observation', () => {
    const other = without({ 'track-evolution.fuelEffect': 55, 'tyre-pace.lossScale': 1.8 });
    expect(closeTo(fitOf(est().observe(est().measure(same, CTX), other, CTX), AI5), fitOf(observe(same), AI5), 1e-9)).toBe(true);
  });
});

describe("the reference state is at F6's quantile position of its reference laps' states (round-2 ruling Q1 (c))", () => {
  // Car 0's wear grows by 1 % a lap (fuel the same throughout), its time by the state part's change with it (50 ms a
  // lap at STATE_VALUES' loss curve), and from lap 3 on it loses one own loss a lap, each in a mini-sector of its own.
  // F6's reference of a mini-sector is the 20 % quantile of its times over the car's last clean laps (REFERENCE_LAPS),
  // so the reference time stands for the state at that quantile position of those laps' states, not for their mean.
  const LOSSES = [400, 1_300, 650, 2_100, 900, 500, 1_700, 750, 1_100, 350];
  const LAPS = 12;
  const wearOf = (lap: number): number => 10 + (lap - 1);
  const race = raceOf({
    runs: [
      {
        car: 0,
        startAt: 1_000,
        laps: LAPS,
        paceOf: (lap) => PACE_MS + stateChangeMs(0, wearOf(lap) - wearOf(1)),
        lapOver: (lap) => stateOver({ fuelKg: 80, wearPct: wearOf(lap), setAge: 10 + lap }),
        delays: LOSSES.map((ms, i) => ({ lap: 3 + i, segment: ((3 + i) * 7) % 50, ms })),
      },
      { car: 1, startAt: 46_000, laps: LAPS },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }])],
  });
  const view: EngineView = dryView({ ...viewAt(race), profiles: known({ snapshot: 'S', association: associationOf([AI5, AI6]), values: {} }, 0) });

  /** Car 0's laps whose every mini-sector F6 measured `own` and none big: per lap number the signed sum of their losses. */
  const rawByLap = (): Map<number, number> => {
    const byLap = new Map<number, MistakesOutput['byCar'][number]>();
    for (const e of runAt(view).byCar[0] ?? []) byLap.set(e.lap, [...(byLap.get(e.lap) ?? []), e]);
    const out = new Map<number, number>();
    for (const [lap, es] of byLap) if (es.length === MINI_SECTORS && es.every((e) => e.kind === 'own' && !e.big)) out.set(lap, es.reduce((a, e) => a + e.lossMs, 0));
    return out;
  };
  /** F6's quantile rule (sorted ascending, linear between the order statistics) over `xs`. */
  const quantile = (xs: readonly number[], q: number): number => {
    const s = [...xs].sort((a, b) => a - b);
    const pos = (s.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, s.length - 1);
    return (s[lo] as number) + ((s[hi] as number) - (s[lo] as number)) * (pos - lo);
  };
  /** Each lap's ε less its change in wear since the reference state `at` gives of its reference laps' wear (laps 2 .. lap − 1, the last five); ε > 0 only. */
  const epsilonsBy = (at: (wears: readonly number[]) => number): number[] =>
    [...rawByLap()]
      .map(([lap, raw]) => {
        const refs = Array.from({ length: lap - 2 }, (_, i) => lap - 1 - i).slice(0, 5);
        return raw - LOSS_PER_PCT_MS * (wearOf(lap) - at(refs.map(wearOf)));
      })
      .filter((x) => x > 0);

  it("the block is the fit of each lap's ε less its change in state since the state at the reference's 20 % quantile position", () => {
    expect(rawByLap().size).toBeGreaterThan(5);
    const expected = gammaFit(epsilonsBy((ws) => quantile(ws, 0.2)));
    const b = blockOf(est().observe(est().measure(liveSlice(view), CTX), declaredRead, CTX), AI5);
    expect(b).toBeDefined();
    const valueOf = (key: EntryKey): number | undefined => b?.values[b.refs.indexOf(ref(AI5, key) as ValueRef)];
    expect(closeTo(valueOf(SCALE_KEY), expected.scale, 1e-6)).toBe(true);
    expect(closeTo(valueOf(SHAPE_KEY), expected.shape, 1e-6)).toBe(true);
  });

  it("control: against the reference laps' mean state the fit differs (the test tells the two apart)", () => {
    const atQuantile = gammaFit(epsilonsBy((ws) => quantile(ws, 0.2)));
    const atMean = gammaFit(epsilonsBy((ws) => ws.reduce((a, b) => a + b, 0) / ws.length));
    expect(closeTo([atQuantile.scale, atQuantile.shape], [atMean.scale, atMean.shape], 1e-3)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The statistic (rulings Q1, Q6): per session a maximum-likelihood gamma fit, scale and shape with their Fisher covariance

/** ψ (digamma), by recurrence to x ≥ 6, then its asymptotic series. */
const digamma = (x0: number): number => {
  let x = x0;
  let r = 0;
  while (x < 6) {
    r -= 1 / x;
    x += 1;
  }
  const f = 1 / (x * x);
  return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
};
/** ψ' (trigamma), likewise. */
const trigamma = (x0: number): number => {
  let x = x0;
  let r = 0;
  while (x < 6) {
    r += 1 / (x * x);
    x += 1;
  }
  const f = 1 / (x * x);
  return r + 1 / x + f / 2 + (1 / x) * f * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
};

/** The maximum-likelihood gamma fit of `xs` (shape by Newton on log k − ψ(k) = log x̄ − mean log x; scale x̄ / k) and its inverse Fisher information. */
const gammaFit = (xs: readonly number[]): { scale: number; shape: number; cov: { scale: number; shape: number; cross: number } } => {
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const s = Math.log(mean) - xs.reduce((a, x) => a + Math.log(x), 0) / n;
  let k = (3 - s + Math.sqrt((s - 3) ** 2 + 24 * s)) / (12 * s);
  for (let i = 0; i < 100; i++) k -= (Math.log(k) - digamma(k) - s) / (1 / k - trigamma(k));
  const theta = mean / k;
  const d = n * (k * trigamma(k) - 1);
  return { scale: theta, shape: k, cov: { scale: (trigamma(k) * theta * theta) / d, shape: k / d, cross: -theta / d } };
};

/** Car `car`'s ε per lap from F6's output: the signed sum of a lap's losses, a lap with all its mini-sectors `own` and none big only; ε > 0 only. */
const epsilonsOf = (out: MistakesOutput, car: number): number[] => {
  const byLap = new Map<number, MistakesOutput['byCar'][number]>();
  for (const e of out.byCar[car] ?? []) byLap.set(e.lap, [...(byLap.get(e.lap) ?? []), e]);
  return [...byLap.values()]
    .filter((es) => es.length === MINI_SECTORS && es.every((e) => e.kind === 'own' && !e.big))
    .map((es) => es.reduce((a, e) => a + e.lossMs, 0))
    .filter((x) => x > 0);
};

describe("observe: per session the maximum-likelihood gamma fit of the laps' ε, as one block per driver role (rulings Q1, Q6)", () => {
  const race = raceOf({
    runs: [
      { car: 0, startAt: 1_000, laps: 12, delays: [...BASE_LOSSES, { lap: 6, segment: 2, ms: -200 }, { lap: 10, segment: 17, ms: 300 }, { lap: 11, segment: 44, ms: 2_400 }, { lap: 12, segment: 9, ms: 700 }] },
      { car: 1, startAt: 46_000, laps: 12, delays: [4, 5, 6, 7, 8, 9, 10, 11].map((lap) => ({ lap, segment: (lap * 11) % 50, ms: 200 + 90 * lap })) },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }])],
  });
  const view: EngineView = dryView({ ...viewAt(race), profiles: known({ snapshot: 'S', association: associationOf([AI5, AI6]), values: {} }, 0) });
  const out = (): ReturnType<Estimator<unknown>['observe']> => est().observe(est().measure(liveSlice(view), CTX), declaredRead, CTX);

  for (const [car, profile] of [
    [0, AI5],
    [1, AI6],
  ] as const) {
    it(`${profile}: one block of its scale and shape, their values and covariance the fit's`, () => {
      const xs = epsilonsOf(runAt(view), car);
      expect(xs.length).toBeGreaterThan(4);
      const fit = gammaFit(xs);
      const b = blockOf(out(), profile);
      expect(b?.refs).toHaveLength(2);
      const i = b?.refs.indexOf(ref(profile, SCALE_KEY) as ValueRef) ?? -1;
      const j = b?.refs.indexOf(ref(profile, SHAPE_KEY) as ValueRef) ?? -1;
      expect(i).toBeGreaterThanOrEqual(0);
      expect(j).toBeGreaterThanOrEqual(0);
      expect(closeTo(b?.values[i], fit.scale, 1e-6)).toBe(true);
      expect(closeTo(b?.values[j], fit.shape, 1e-6)).toBe(true);
      expect(closeTo(b?.covariance[i]?.[i], fit.cov.scale, 1e-6)).toBe(true);
      expect(closeTo(b?.covariance[j]?.[j], fit.cov.shape, 1e-6)).toBe(true);
      expect(closeTo(b?.covariance[i]?.[j], fit.cov.cross, 1e-6)).toBe(true);
    });
  }

  it('no normal or counts value: scale and shape only as the block', () => {
    expect(Object.keys(out().values)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// checkEstimator (C86; M1, M8) on simulated races: gamma ε per lap, per driver role, on laps whose state changes

describe('checkEstimator (C86; math §4.3, §8.1; R61, R62; rulings Q1–Q6)', () => {
  it('imperfection.distribution holds every property, recovering the planted scales and shapes', () => {
    const e = est();
    expect(() =>
      checkEstimator(e, {
        gen: measuredStats(e),
        simulate: (rng) => simulateDistribution(rng),
        noData: noDataOf(e),
        values: DISTRIBUTION_VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
        draws: 100,
        runs: 30,
      }),
    ).not.toThrow();
  }, 900_000);

  // checkEstimator's observeRecovery reads normal and counts observations only, so the block's is checked here. At 85 %,
  // not observeRecovery's 90 %: a Wald interval of a gamma scale undercovers at these sizes (about 38 laps a race), 89–90 %
  // measured on the planted ε themselves, before F6's reference and the state's change touch them.
  it("each race's block holds its planted session scale and shape within 2 spreads (at least 85 %)", () => {
    const e = est();
    const read = readOf(DISTRIBUTION_VALUES);
    const tally: Record<string, { hit: number; n: number }> = { [SCALE_KEY]: { hit: 0, n: 0 }, [SHAPE_KEY]: { hit: 0, n: 0 } };
    for (let d = 0; d < 40; d++) {
      const sim = simulateDistribution(createRng(4242 + d), `obs-${d}`);
      sim.sessions.forEach((slice, s) => {
        const obs = e.observe(e.measure(slice, CTX), read, CTX);
        for (const [r, truth] of Object.entries(sim.planted[s] ?? {}) as [ValueRef, number][]) {
          const key = r.slice(r.indexOf('|') + 1);
          const t = tally[key] as { hit: number; n: number };
          t.n += 1;
          const b = obs.blocks.find((x) => x.refs.includes(r));
          const i = b?.refs.indexOf(r) ?? -1;
          if (b === undefined || i < 0) continue;
          const sd = Math.sqrt(b.covariance[i]?.[i] ?? Number.NaN);
          if (Math.abs((b.values[i] as number) - truth) <= 2 * sd) t.hit += 1;
        }
      });
    }
    for (const [key, { hit, n }] of Object.entries(tally)) expect(hit, `${key}: ${hit} of ${n}`).toBeGreaterThanOrEqual(0.85 * n);
  }, 600_000);
});

describe('AI drivers and persons alike by their role frames (R60; C39)', () => {
  /** Car 0: AI driver 5 to lap 4, then the person; `delays` its losses. */
  const handover = (delays: readonly Delay[]): DeepReadonly<SessionSlice> =>
    raceSlice({
      cars: [
        { car: 0, startAt: 1_000, laps: 10, delays, roles: [{ role: 'ai', fromLap: 1 }, { role: 'human', fromLap: 5 }] },
        { car: 1, startAt: 46_000, laps: 10 },
      ],
      association: associationOf([AI5, AI6], [PERSON, null]),
      uid: 'same',
    });

  it("losses while the person drives are the person's: the AI driver's observation is as without them", () => {
    const withLosses = observe(handover(LATE_LOSSES));
    const without = observe(handover([]));
    expect(observedRefs(withLosses)).toEqual(expect.arrayContaining([ref(PERSON, SCALE_KEY)]));
    expect(closeTo(observedOf(withLosses, AI5), observedOf(without, AI5))).toBe(true);
    expect(closeTo(observedOf(withLosses, PERSON), observedOf(without, PERSON))).toBe(false);
  });

  it("another car's losses never move a driver's observation", () => {
    const base = observe(twoCars());
    const otherLoses = observe(
      raceSlice({
        cars: [{ car: 0, startAt: 1_000, laps: 10 }, { car: 1, startAt: 46_000, laps: 10, delays: LATE_LOSSES }],
        association: associationOf([AI5, AI6]),
        uid: 'same',
      }),
    );
    expect(closeTo(observedOf(otherLoses, AI5), observedOf(base, AI5))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// One detector (C43; M8 `liveFrom`): the live statistic from F6's output = measure of the live slice

describe("measure = F6's losses over the slice; live through liveFrom mistakes (C43; M8)", () => {
  const race = raceOf({
    runs: [
      { car: 0, startAt: 1_000, laps: 8, delays: [{ lap: 4, segment: 10, ms: 700 }, { lap: 5, segment: 22, ms: 9_000 }, { lap: 6, segment: 33, ms: 1_500 }] },
      { car: 1, startAt: 46_000, laps: 8, delays: [{ lap: 6, segment: 5, ms: 400 }, { lap: 7, segment: 40, ms: -300 }] },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }, { kind: 'human', at: 46_000 + 4 * PACE_MS }])],
  });
  const association = associationOf([AI5, AI6], [null, PERSON]);
  const liveView = (t: number): EngineView => dryView({ ...viewAt(race, t), profiles: known({ snapshot: 'S', association, values: {} }, 0) });
  const times = [...new Set(race.crossings.map((c) => c.at))].filter((_, i) => i % 3 === 0).concat(endOf(race));

  it('statistic(mistakes\' output, the live slice) equals measure(the live slice) at every third crossing of a race', () => {
    const e = est();
    const statistic = IMPERFECTION_LIVE?.[DISTRIBUTION]?.liveFrom?.statistic;
    expect(statistic).toBeTypeOf('function');
    for (const t of times) {
      const view = liveView(t);
      const slice = liveSlice(view);
      const live = statistic?.(runAt(view), slice);
      const m = e.measure(slice, { ...CTX, config: view.config });
      if (!closeTo(live, m)) throw new Error(`at ${t}: the live statistic ${JSON.stringify(live)} differs from measure ${JSON.stringify(m)}`);
    }
  }, 120_000);

  it("the race's observation names AI driver 5 and the person who drove car 1 then, by role frames", () => {
    const refs = observedRefs(est().observe(est().measure(liveSlice(liveView(endOf(race))), CTX), declaredRead, CTX));
    expect(refs).toEqual(expect.arrayContaining([ref(AI5, SCALE_KEY), ref(PERSON, SCALE_KEY)]));
  });
});
