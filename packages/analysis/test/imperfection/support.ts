// Shared by E18's tests (race model Plan 2 E18; math §2.7, §3.2; design §8, §11; R60, R61, R62; C26, C39, C43, C62a):
// stored race slices built on F6's test races (`../mistakes/race.ts`: mini-sector crossings, lap records, closed spans),
// with each car's start, its losses (F6's delays), its driver roles, an SC, the finish; a read of every catalogue value at
// its declared default; the observations' value references.
import fc from 'fast-check';
import {
  carDriverSpans,
  type Weather,
  type WeatherRecord,
  carId,
  known,
  unknown,
  weekendPhaseSpans,
  type Association,
  type Corners,
  type EntryKey,
  type Known,
  type LapRecord,
  type MachineId,
  type ProfileId,
  type ProfileValue,
  type Span,
  type ValueRef,
} from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import { history } from '../../../../test-support/builders/index.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import { LOSS_CURVE_KNOTS_PCT } from '../../src/shared/lap-formula/index.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { boundaryAt, chain, raceOf, scDetail, type CarRun, type Delay } from '../mistakes/race.ts';

export const DISTRIBUTION = 'imperfection.distribution';
export const SCALE_KEY = 'imperfection.scale';
export const SHAPE_KEY = 'imperfection.shape';

/**
 * The pace chain E18 reads (plan row E18, design §8 "pace", review F8): `driver-pace.offset` and its reads (row E11:
 * `car-pace.offset`, `tyre-pace.*` (every tyre-pace estimator: E3's two and R80's loss curve and loss scale, which the
 * lap formula's state part now reads), `track-evolution.fuel-evolution`).
 */
export const PACE_CHAIN = [
  'driver-pace.offset',
  'car-pace.offset',
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-per-pct',
  'tyre-pace.loss-curve',
  'tyre-pace.loss-scale',
  'track-evolution.fuel-evolution',
] as const;

export const AI5 = 'driver:ai:5';
export const AI6 = 'driver:ai:6';
export const PERSON = 'driver:person:alex';

/** The estimator `id` among `es`; a missing one fails the test that needs it, not the file. */
export const estimatorOf = (es: readonly Estimator<unknown>[] | undefined, id: string): Estimator<unknown> => {
  const e = (es ?? []).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in IMPERFECTION_ESTIMATORS`);
  return e;
};

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** The context `measure` and `observe` run under in these tests: no config overrides, the pipeline's ν (review H8). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** Who drives a car from lap `fromLap` on (its first lap: 1). */
export type RoleStep = { role: 'ai' | 'human'; fromLap: number };

/**
 * One car of a test race: its slot, when it crosses (1, 0), its laps, its losses (F6's delays), its roles (default: AI
 * throughout), each lap's time without its losses (`paceOf`, default 90 s) and fields of its lap records (`lapOver`:
 * its state: fuel, wear, set age).
 */
export type SimCar = {
  car: number;
  startAt: number;
  laps: number;
  delays?: readonly Delay[];
  roles?: readonly RoleStep[];
  paceOf?: (lap: number) => number;
  lapOver?: (lap: number) => Partial<LapRecord>;
};

export type SimRace = {
  cars: readonly SimCar[];
  /** The weather list (W1; `dryLap` reads it, R19): records by time (`frame = at`); default one `clear` record at 0. */
  weather?: readonly { at: number; weather: Weather }[];
  association: Association;
  uid?: string;
  /** A safety car (the session phase `neutralised`) over these times. */
  sc?: { from: number; to: number };
  /** The chequered flag (the session phase `finished`); default: after the last crossing. */
  finishAt?: number;
};

/** A weather record at `at` (`frame = at`, as these races number frames). */
export const weatherAt = (at: number, weather: Weather): WeatherRecord => ({ frame: at as never, at, weather: known(weather, at), trackTempC: known(30, at), airTempC: known(25, at) });

/** One `clear` record at the session's start: every lap dry (`dryLap`, R19), what a test race without rain holds. */
export const DRY: readonly WeatherRecord[] = [weatherAt(0, 'clear')];

/** `view` with the dry weather list (`DRY`) in its history: F6's test races hold no weather of their own. */
export const dryView = <V extends { history: object }>(view: V): V => ({ ...view, history: { ...view.history, weather: DRY } });

/** The car as F6's race helper runs it. */
const runOf = (c: SimCar): CarRun => ({
  car: c.car,
  startAt: c.startAt,
  laps: c.laps,
  delays: c.delays ?? [],
  ...(c.paceOf !== undefined && { paceOf: c.paceOf }),
  ...(c.lapOver !== undefined && { lapOver: c.lapOver }),
});

/** The start of a car's lap `lap` with its delays before it. */
const lapStartOf = (c: SimCar, lap: number): number => boundaryAt(runOf(c), lap, 0);

/**
 * A stored race (every span closed, C28): F6's crossings and lap records of each car, its car-location (track) and
 * car-driver spans (by its roles), the session phase (racing, an SC if given, finished, postSession) and the weekend
 * phase; frames numbered by their times (`frame = at`, C26), as F6's race helper does.
 */
export function raceSlice(race: SimRace): DeepReadonly<SessionSlice> {
  const runs: CarRun[] = race.cars.map(runOf);
  const built = raceOf({ runs });
  const lastCrossing = Math.max(1, ...built.crossings.map((c) => c.at));
  const finishAt = race.finishAt ?? lastCrossing + 1;
  const end = Math.max(finishAt, lastCrossing) + 120_000;
  const spans: Span[] = [];
  const closed = (machine: MachineId, owner: { car?: number }, steps: { kind: string; at: number; detail?: unknown }[]): void => {
    for (const s of chain(machine, owner, steps, end)) spans.push(s as Span);
  };
  closed(weekendPhaseSpans.machine, {}, [{ kind: 'race', at: 0, detail: { format: 'grandPrix' } }]);
  closed('session-phase-race', {}, [
    { kind: 'racing', at: 0 },
    ...(race.sc === undefined ? [] : [{ kind: 'neutralised', at: race.sc.from, detail: scDetail(race.sc.from) }, ...(race.sc.to < finishAt ? [{ kind: 'racing', at: race.sc.to }] : [])]),
    { kind: 'finished', at: finishAt },
    { kind: 'postSession', at: finishAt + 60_000 },
  ]);
  for (const c of race.cars) {
    closed('car-location', { car: c.car }, [{ kind: 'track', at: 0 }]);
    closed('car-status', { car: c.car }, [{ kind: 'competing', at: 0 }]);
    const roles = c.roles ?? [{ role: 'ai' as const, fromLap: 1 }];
    closed(
      carDriverSpans.machine,
      { car: c.car },
      roles.map((r) => ({ kind: r.role, at: r.fromLap <= 1 ? 0 : lapStartOf(c, r.fromLap) })),
    );
  }
  const byMachine: Record<MachineId, Span[]> = {};
  for (const s of spans) (byMachine[s.machine] ??= []).push(s);
  for (const list of Object.values(byMachine)) list.sort((a, b) => a.endFrame - b.endFrame);
  const weather = race.weather === undefined ? [...DRY] : race.weather.map((w) => weatherAt(w.at, w.weather));
  const projection = history({ crossings: built.crossings, laps: built.laps, events: built.events, spans: byMachine, weather });
  const laps = Math.max(1, ...race.cars.map((c) => c.laps));
  return sliceOf({
    ref: { sessionUid: (race.uid ?? 'sim') as never, weekendId: `w-${race.uid ?? 'sim'}` },
    round: `w-${race.uid ?? 'sim'}`,
    feedCar: carId(0),
    kind: 'race',
    startedAt: '2026-11-20T18:00:00Z',
    projection,
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(laps, 0), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: race.association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
}

/** An association of car slots: cars by slot, AI drivers and persons as given (null: none). */
export const associationOf = (ai: readonly (ProfileId | null)[], human: readonly (ProfileId | null)[] = ai.map(() => null)): Association => ({
  track: 'track:3',
  car: ai.map((_, slot) => `car:${slot}`),
  tyre: { [C3_CODE]: TYRE },
  aiDriver: [...ai],
  humanDriver: [...human],
});

/** The game's code of C3, the compound of every lap of F6's test races: the tyre role's key (C62c). */
export const C3_CODE = 18;
export const TYRE = 'tyre:18';
export const TRACK = 'track:3';

/**
 * The fuel effect, the loss per % of wear and T the state part of these tests' laps reads (`statePartMs`; ruling Q5):
 * the loss per % as R80's loss curve, linear through 0 (each knot `LOSS_PER_PCT_MS` × its wear), at loss scale 1.
 */
export const FUEL_EFFECT_MS_PER_KG = 30;
export const LOSS_PER_PCT_MS = 50;
export const BASE_MS = 90_000;

/**
 * The values the lap formula's state part reads (L1 `statePartMs`; ruling Q5; R80): T, evolution and the fuel effect of
 * the track, the compound's fresh offset, loss curve, loss scale and warm-up. Explicit, so a lap's change in state since
 * its reference laps is known to the test.
 */
export const STATE_VALUES: ProfileValues = {
  [TRACK]: {
    'session-levels.base': pv(BASE_MS, 300),
    'track-evolution.evolution': pv(0, 0.0005),
    'track-evolution.fuelEffect': pv(FUEL_EFFECT_MS_PER_KG, 5),
  },
  [TYRE]: {
    'tyre-pace.freshOffset': pv(0, 0.01),
    ...Object.fromEntries(LOSS_CURVE_KNOTS_PCT.map((knot) => [`tyre-pace.lossCurve.${knot}`, pv(LOSS_PER_PCT_MS * knot, 10 * knot)])),
    'tyre-pace.lossScale': pv(1, 0.1),
    'tyre-warmup.lap1': pv(0, 200),
    'tyre-warmup.lap2': pv(0, 200),
  },
};

/**
 * Every catalogue value (no per-setting copy) at its declared default, in any profile, with the state values
 * (`STATE_VALUES`) in their profiles: what `observe` and `estimate` may read.
 */
export const declaredRead: ReadValue = (profile, key) => {
  const state = STATE_VALUES[profile]?.[key];
  if (state !== undefined) return state;
  const d = ALL_ENTRIES.find((x) => x.key === key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) return undefined;
  return pv(d.declared.value.value, d.declared.spread);
};

/** The value references an observation names: its normal and counts values and every block's refs. */
export const observedRefs = (out: { values: Readonly<Record<ValueRef, Observation>>; blocks: readonly { refs: readonly ValueRef[] }[] }): ValueRef[] => [
  ...(Object.keys(out.values) as ValueRef[]),
  ...out.blocks.flatMap((b) => b.refs),
];

/** The part of an observation about `profile`: its values and block values whose ref names it (for equality checks). */
export const observedOf = (out: ReturnType<Estimator<unknown>['observe']>, profile: ProfileId): unknown => ({
  values: Object.fromEntries(Object.entries(out.values).filter(([r]) => r.startsWith(`${profile}|`))),
  blocks: out.blocks.filter((b) => b.refs.some((r) => r.startsWith(`${profile}|`))),
});

/**
 * Per profile and type the pace chain's catalogue values (declared defaults) a run snapshot would hold, with the state
 * values (`STATE_VALUES`) of the listed profiles: what a refined pass may read.
 */
export function paceChainValues(profiles: readonly ProfileId[]): ProfileValues {
  const typeOf = (p: ProfileId): string => p.split(':')[0] as string;
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const p of profiles) {
    for (const d of ALL_ENTRIES) {
      if (d.key.includes('#') || !(PACE_CHAIN as readonly string[]).includes(d.estimator) || d.type !== typeOf(p)) continue;
      if (!('value' in d.declared) || !d.declared.value.known) continue;
      (out[p] ??= {})[d.key] = pv(d.declared.value.value, d.declared.spread);
    }
    const state = STATE_VALUES[p];
    if (state !== undefined) out[p] = { ...(out[p] ?? {}), ...state };
  }
  return out;
}

/** `a` and `b` merged by profile (`b`'s entries win). */
export const mergeValues = (a: ProfileValues, b: ProfileValues): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = Object.fromEntries(Object.entries(a).map(([p, v]) => [p, { ...v }]));
  for (const [p, v] of Object.entries(b)) out[p] = { ...(out[p] ?? {}), ...v };
  return out;
};

/** A read of `values`, then `declaredRead`. */
export const readOf =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key] ?? declaredRead(profile, key);

// ---------------------------------------------------------------------------------------------------------------------
// Lap states (ruling Q5): fuel and wear by lap, the same at a lap's start and its end where a test wants no doubt about
// which sample the lap formula reads

const corners = (pct: number): Corners<Known<number>> => ({ fl: known(pct, 0), fr: known(pct, 0), rl: known(pct, 0), rr: known(pct, 0) });

/** A lap record's state: its fuel and its wear at the start (and, with `perLap`, at its end after burning and wearing that much), its set's age. */
export const stateOver = (s: { fuelKg: number; wearPct: number; setAge: number; perLap?: { fuelKg: number; wearPct: number } }): Partial<LapRecord> => ({
  fuelAtStartKg: known(s.fuelKg, 0),
  fuelAtEndKg: known(s.fuelKg - (s.perLap?.fuelKg ?? 0), 0),
  wearAtStartPct: corners(s.wearPct),
  wearAtEndPct: corners(s.wearPct + (s.perLap?.wearPct ?? 0)),
  tyreAgeAtStart: s.setAge,
  actualCompound: 'C3',
});

/** The state part's change (`statePartMs`, at `STATE_VALUES`) of `dFuelKg` more fuel and `dWearPct` more wear: what the lap's time changes by. */
export const stateChangeMs = (dFuelKg: number, dWearPct: number): number => FUEL_EFFECT_MS_PER_KG * dFuelKg + LOSS_PER_PCT_MS * dWearPct;

// ---------------------------------------------------------------------------------------------------------------------
// The simulated draws (rulings Q1–Q6; math §3.2, §8.1; R61, R62): four AI drivers and one person, three races each a
// round of its own; each lap's ε a gamma draw of the race's scale and shape, on laps whose state changes.

export const SIM_AI = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3', 'driver:ai:4'] as const;
export const SIM_PERSON = 'driver:person:p1';
export const SIM_DRIVERS: readonly ProfileId[] = [...SIM_AI, SIM_PERSON];
/** Slots 0–3 driven by their AI drivers, slot 4 by the person (its AI role names no profile). */
export const SIM_ASSOCIATION: Association = associationOf([...SIM_AI, null], [null, null, null, null, SIM_PERSON]);
const SIM_ROLES: readonly (readonly RoleStep[])[] = [...[0, 1, 2, 3].map((): RoleStep[] => [{ role: 'ai', fromLap: 1 }]), [{ role: 'human', fromLap: 1 }]];

type Pop = { value: number; total: number; tauBetween: number };
/** The scale (ms) and the shape: populations, their between spreads (R61). */
const SCALE_POP: { ai: Pop; human: Pop } = { ai: { value: 250, total: 20, tauBetween: 70 }, human: { value: 400, total: 40, tauBetween: 110 } };
const SHAPE_POP: { ai: Pop; human: Pop } = { ai: { value: 1.6, total: 0.15, tauBetween: 0.35 }, human: { value: 1.3, total: 0.15, tauBetween: 0.3 } };
/** The levels the draws plant, on the log (the entries' `levelUnit` dimensionless; ruling Q6): τ_W, τ_S. */
const LOG_TAUS = { round: 0.08, session: 0.12 };

/** The populations' values of `key` with its generated spreads (R61): what a run snapshot or the stage before resolves. */
function populationValues(key: EntryKey, pop: { ai: Pop; human: Pop }): ProfileValues {
  const of = (p: Pop): Record<EntryKey, ProfileValue> => ({
    [key]: pv(p.value, p.total),
    [`${key}.tauBetween`]: pv(p.tauBetween, 0),
    [`${key}.tauRound`]: pv(LOG_TAUS.round, 0.1 * LOG_TAUS.round),
    [`${key}.tauSession`]: pv(LOG_TAUS.session, 0.1 * LOG_TAUS.session),
    [`${key}.tauRound.tauBetween`]: pv(0.5, 0),
    [`${key}.tauSession.tauBetween`]: pv(0.5, 0),
  });
  return { 'driver:ai-population': of(pop.ai), 'driver:defaults': of(pop.human) };
}

/** Every profile a simulated race's association names (and the populations above them). */
const SIM_PROFILES: readonly ProfileId[] = [...SIM_DRIVERS, 'driver:ai-population', 'driver:defaults', 'car:0', 'car:1', 'car:2', 'car:3', 'car:4', 'car:population', TYRE, 'tyre:population', TRACK, 'track:population'];

/** The resolved values `estimate` and `observe` read in the draws: the two entries' populations, the pace chain and the state values. */
export const DISTRIBUTION_VALUES: ProfileValues = mergeValues(mergeValues(populationValues(SCALE_KEY, SCALE_POP), populationValues(SHAPE_KEY, SHAPE_POP)), paceChainValues(SIM_PROFILES));

/** A gamma draw of shape `k` and scale `theta` (Marsaglia–Tsang; below shape 1 by the boost `U^(1/k)`). */
export function gammaDraw(rng: Rng, k: number, theta: number): number {
  if (k < 1) return gammaDraw(rng, k + 1, theta) * Math.pow(1 - rng.next(), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(rng);
    const w = 1 + c * x;
    if (w <= 0) continue;
    const v = w * w * w;
    const u = 1 - rng.next();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v * theta;
  }
}

const isPerson = (p: ProfileId): boolean => p.startsWith('driver:person:');

/** A positive truth near the population: `centre + spread · z`, drawn again below `floor`. */
const positive = (rng: Rng, centre: number, spread: number, floor: number): number => {
  for (;;) {
    const x = centre + spread * normal(rng);
    if (x >= floor) return x;
  }
};

/** A race's log level (its round's and its session's; every race a round of its own). */
const logLevel = (rng: Rng): number => Math.hypot(LOG_TAUS.round, LOG_TAUS.session) * normal(rng);

export const SIM_LAPS = 40;
const SIM_RACES = 3;
/** Cars 18 s apart: no car comes within F6's traffic gap of another over a race. */
const SIM_SPACING_MS = 18_000;
/** Per lap the fuel burnt and the wear added: the state part grows by 25 − 15 = +10 ms a lap. */
export const SIM_FUEL_PER_LAP = 0.5;
export const SIM_WEAR_PER_LAP = 0.5;
const simState = (lap: number): Partial<LapRecord> =>
  stateOver({ fuelKg: 100 - SIM_FUEL_PER_LAP * (lap - 1), wearPct: 10 + SIM_WEAR_PER_LAP * (lap - 1), setAge: 10 + lap, perLap: { fuelKg: SIM_FUEL_PER_LAP, wearPct: SIM_WEAR_PER_LAP } });
/** Each lap's time without its ε: 90 s plus the state part's change since lap 1. */
const simPace = (lap: number): number => 90_000 + (lap - 1) * stateChangeMs(-SIM_FUEL_PER_LAP, SIM_WEAR_PER_LAP);

/** One draw, with each session's planted session values of the block (scale, shape) by value: what its block observation must hold. */
export type DistributionDraw = Simulated & { planted: readonly Readonly<Record<ValueRef, number>>[] };

/**
 * One draw: per driver a true scale and shape (its population's value ± its between spread), per race their session
 * values (each × e^its log level); from lap 3 on (lap 2 is the first with F6's reference) each lap's ε a gamma draw of
 * the race's shape and scale, lost in one random mini-sector; every lap's state changes (`simState`) and its time with
 * it by the state part (`simPace`), so ε comes back only with the state's change subtracted (ruling Q5). Truth: the
 * scales and shapes; `planted`: each race's session values.
 */
export function simulateDistribution(rng: Rng, uid = 'd', o: { races?: number; laps?: number } = {}): DistributionDraw {
  const races = o.races ?? SIM_RACES;
  const laps = o.laps ?? SIM_LAPS;
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  for (const p of SIM_DRIVERS) {
    const sp = isPerson(p) ? SCALE_POP.human : SCALE_POP.ai;
    const kp = isPerson(p) ? SHAPE_POP.human : SHAPE_POP.ai;
    truth[p] = { [SCALE_KEY]: positive(rng, sp.value, sp.tauBetween, 80), [SHAPE_KEY]: positive(rng, kp.value, kp.tauBetween, 0.6) };
  }
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const planted: Record<ValueRef, number>[] = [];
  for (let r = 0; r < races; r++) {
    const session: Record<ValueRef, number> = {};
    const cars: SimCar[] = SIM_DRIVERS.map((p, slot) => {
      const scale = (truth[p]?.[SCALE_KEY] as number) * Math.exp(logLevel(rng));
      const shape = (truth[p]?.[SHAPE_KEY] as number) * Math.exp(logLevel(rng));
      session[ref(p, SCALE_KEY)] = scale;
      session[ref(p, SHAPE_KEY)] = shape;
      const delays: Delay[] = [];
      for (let lap = 3; lap <= laps; lap++) delays.push({ lap, segment: Math.floor(rng.next() * 50), ms: gammaDraw(rng, shape, scale) });
      return { car: slot, startAt: 1_000 + slot * SIM_SPACING_MS, laps, roles: SIM_ROLES[slot] as RoleStep[], delays, paceOf: simPace, lapOver: simState };
    });
    sessions.push(raceSlice({ cars, association: SIM_ASSOCIATION, uid: `${uid}-${r}` }));
    planted.push(session);
  }
  return { truth, sessions, planted };
}

let generated = 0;

/** Arbitrary statistics as `measure` makes them: each the measure of one small simulated race of its own session. */
export const measuredStats = (e: Estimator<unknown>): fc.Arbitrary<unknown> =>
  fc.integer({ min: 0, max: 1_000_000 }).map((seed) => {
    generated += 1;
    const sim = simulateDistribution(createRng(seed), `gen-${generated}`, { races: 1, laps: 8 });
    return e.measure(sim.sessions[0] as DeepReadonly<SessionSlice>, CTX);
  });

/** A statistic that concerns `profile` and holds no data of it: a race whose association names it for a role it drove no frames in. */
export const noDataOf =
  (e: Estimator<unknown>) =>
  (profile: ProfileId): unknown => {
    const person = profile.startsWith('driver:person:') || profile === 'driver:defaults';
    const association = associationOf([person ? null : profile], [person ? profile : null]);
    return e.measure(raceSlice({ cars: [], association, uid: `nodata-${profile}` }), CTX);
  };
