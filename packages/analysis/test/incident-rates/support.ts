// Shared by E16's tests (race model Plan 2 E16; math §2.6, §2.7, §3.2; R43, R60, R61; C26, C39, C62a): stored race
// slices built on F6's test races (`../mistakes/race.ts`: mini-sector crossings, lap records, closed spans), with each
// car's driver roles, retirements and big losses; the simulated draws `checkEstimator` recovers values from; the
// resolved values of the incident-rates entries.
import fc from 'fast-check';
import {
  carDriverSpans,
  carId,
  carStatusSpans,
  known,
  LEARN_HYPER_DEFAULTS,
  unknown,
  weekendPhaseSpans,
  type Association,
  type EntryKey,
  type MachineId,
  type ProfileId,
  type ProfileValue,
  type Span,
  type ValueRef,
} from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type Projection, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { history } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { chain, PACE_MS, raceOf, scDetail, SEGMENT_MS, type CarRun, type Delay } from '../mistakes/race.ts';

export const RETIREMENT = 'incident-rates.retirement';
export const BIG_MISTAKE = 'incident-rates.big-mistake';
export const BIG_MISTAKE_SIZE = 'incident-rates.big-mistake-size';
/** Q2 A (user, 2026-11-24): a driver's log spread of big-mistake sizes, learned by its own estimator, read by the size's. */
export const SIZE_SPREAD = 'incident-rates.big-mistake-size-spread';

export const RETIREMENT_KEY = 'incident-rates.retirement';
export const BIG_MISTAKE_KEY = 'incident-rates.bigMistake';
export const SIZE_KEY = 'incident-rates.bigMistakeSize';
export const SIGMA_KEY = 'incident-rates.bigMistakeSize.sigmaLog';

/** The estimator `id` among `es`; a missing one fails the test that needs it, not the file. */
export const estimatorOf = (es: readonly Estimator<unknown>[], id: string): Estimator<unknown> => {
  const e = es.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in INCIDENT_RATES_ESTIMATORS`);
  return e;
};

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

// ---------------------------------------------------------------------------------------------------------------------
// Race slices

/** Who drives a car from lap `fromLap` on (its first lap: 1). */
export type RoleStep = { role: 'ai' | 'human'; fromLap: number };

/**
 * One car of a simulated race: its slot, the laps it completes, its driver roles (default: AI throughout), its big
 * losses (F6's delays: each moves every later boundary of the car by `ms`), and when it retires: `retireAfterLap` (its
 * retired span opens half a lap after that lap's end); `retireAt` gives the retired span's start time instead.
 */
export type SimCar = { car: number; laps: number; roles?: readonly RoleStep[]; delays?: readonly Delay[]; retireAfterLap?: number; retireAt?: number };

export type SimRace = {
  cars: readonly SimCar[];
  association: Association;
  kind?: 'race' | 'practice' | 'qualifying';
  uid?: string;
  /** Its weekend id (default `w-<uid>`) and its round (C62; default `round:<weekend id>`, a round of its own). */
  weekend?: string;
  round?: string;
  /** Leave the mini-sector crossings out (the retirement draws do not need them). */
  noCrossings?: boolean;
  /** The race is finished (the session phase `finished`, then `postSession`) at this time; default: after the last crossing. */
  finishAt?: number;
  /** A safety car (the session phase `neutralised`) over these times. */
  sc?: { from: number; to: number };
};

/** Cars this far apart at the line: no car is within F6's traffic gap (1 s) of another unless losses bring it there. */
const spacing = (cars: number): number => Math.floor(PACE_MS / Math.max(1, cars) / SEGMENT_MS) * SEGMENT_MS;

/** The start time of a car's lap `lap` (1-based) without its delays. */
const lapStart = (run: CarRun, lap: number): number => run.startAt + (lap - 1) * PACE_MS;

/** A car's runs as F6's race helper takes them. */
const runsOf = (race: SimRace): CarRun[] => race.cars.map((c) => ({ car: c.car, startAt: 1_000 + c.car * spacing(race.cars.length), laps: c.laps, delays: c.delays ?? [] }));

/** The delays before boundary (lap, 0) of a car: when its lap `lap` really starts. */
const startWithDelays = (run: CarRun, lap: number): number => lapStart(run, lap) + (run.delays ?? []).filter((d) => d.lap < lap).reduce((s, d) => s + d.ms, 0);

/**
 * A stored race (every span closed, C28): F6's crossings and lap records of each car, its car-location (track), car-status
 * (competing, then retired with a cause) and car-driver spans (by its roles), the session phase (racing, finished,
 * postSession) and the weekend phase; frames numbered by their times (`frame = at`, C26), as F6's race helper does.
 */
export function raceProjection(race: SimRace): { projection: Projection; end: number; finishAt: number } {
  const runs = runsOf(race);
  const built = raceOf({ runs });
  const lastCrossing = Math.max(1, ...built.crossings.map((c) => c.at));
  const finishAt = race.finishAt ?? lastCrossing + 1;
  const end = Math.max(finishAt, lastCrossing) + 120_000;
  const spans: Span[] = [];
  const closed = (machine: MachineId, owner: { car?: number }, steps: { kind: string; at: number; detail?: unknown }[]): void => {
    for (const s of chain(machine, owner, steps, end)) spans.push(s as Span);
  };
  closed(weekendPhaseSpans.machine, {}, [{ kind: race.kind ?? 'race', at: 0, detail: race.kind === 'practice' ? { format: 'p1', segment: undefined } : race.kind === 'qualifying' ? { format: 'oneShot', segment: undefined } : { format: 'grandPrix' } }]);
  closed('session-phase-race', {}, [
    { kind: 'racing', at: 0 },
    ...(race.sc === undefined
      ? []
      : [
          { kind: 'neutralised', at: race.sc.from, detail: scDetail(race.sc.from) },
          { kind: 'racing', at: race.sc.to },
        ]),
    { kind: 'finished', at: finishAt },
    { kind: 'postSession', at: finishAt + 60_000 },
  ]);
  race.cars.forEach((c, i) => {
    const run = runs[i] as CarRun;
    closed('car-location', { car: c.car }, [{ kind: 'track', at: 0 }]);
    const retireAt = c.retireAt ?? (c.retireAfterLap === undefined ? undefined : startWithDelays(run, c.retireAfterLap + 1) + PACE_MS / 2);
    closed(carStatusSpans.machine, { car: c.car }, [{ kind: 'competing', at: 0 }, ...(retireAt === undefined ? [] : [{ kind: 'retired', at: retireAt, detail: { cause: known('mechanical' as const, retireAt) } }])]);
    const roles = c.roles ?? [{ role: 'ai' as const, fromLap: 1 }];
    closed(
      carDriverSpans.machine,
      { car: c.car },
      roles.map((r) => ({ kind: r.role, at: r.fromLap <= 1 ? 0 : startWithDelays(run, r.fromLap) })),
    );
  });
  const byMachine: Record<MachineId, Span[]> = {};
  for (const s of spans) (byMachine[s.machine] ??= []).push(s);
  for (const list of Object.values(byMachine)) list.sort((a, b) => a.endFrame - b.endFrame);
  const projection = history({ crossings: race.noCrossings ? [] : built.crossings, laps: built.laps, events: built.events, spans: byMachine });
  return { projection, end, finishAt };
}

/** The stored slice of a simulated race: its projection, the association, its settings, its role frames (`sliceOf`, C39). */
export function raceSlice(race: SimRace): DeepReadonly<SessionSlice> {
  const { projection } = raceProjection(race);
  const laps = Math.max(1, ...race.cars.map((c) => c.laps));
  const weekendId = race.weekend ?? `w-${race.uid ?? 'sim'}`;
  return sliceOf({
    ref: { sessionUid: (race.uid ?? 'sim') as never, weekendId },
    feedCar: carId(0),
    kind: race.kind ?? 'race',
    startedAt: '2026-11-20T18:00:00Z',
    projection,
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(laps, 0), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: race.association,
    gameVersion: null,
    round: race.round ?? `round:${weekendId}`,
  }) as DeepReadonly<SessionSlice>;
}

/** An association of `slots` car slots: cars by slot, AI drivers and persons as given (null: none). */
export const associationOf = (ai: readonly (ProfileId | null)[], human: readonly (ProfileId | null)[] = ai.map(() => null)): Association => ({
  track: 'track:3',
  car: ai.map((_, slot) => `car:${slot}`),
  tyre: { 16: 'tyre:16' },
  aiDriver: [...ai],
  humanDriver: [...human],
});

/** The context `measure` and `observe` run under in these tests: no config overrides, the pipeline's ν (review H8). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

// ---------------------------------------------------------------------------------------------------------------------
// The simulated draws (math §3.2, §8.1, R43): four AI drivers and one person, three races each a round of its own.

export const SIM_AI = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3', 'driver:ai:4'] as const;
export const SIM_PERSON = 'driver:person:p1';
export const SIM_DRIVERS: readonly ProfileId[] = [...SIM_AI, SIM_PERSON];
/** Slots 0–3 driven by their AI drivers, slot 4 by the person (its AI role names no profile). */
export const SIM_ASSOCIATION: Association = associationOf([...SIM_AI, null], [null, null, null, null, SIM_PERSON]);
const SIM_ROLES: readonly (readonly RoleStep[])[] = [...[0, 1, 2, 3].map((): RoleStep[] => [{ role: 'ai', fromLap: 1 }]), [{ role: 'human', fromLap: 1 }]];

/** The resolved values of each rate entry (`key`) as a run snapshot holds them: the populations, their between spreads and τs. */
const RATE_POP = { ai: { value: 0.02, total: 0.002, tauBetween: 0.006 }, human: { value: 0.03, total: 0.004, tauBetween: 0.01 } };
/** The log-rate levels the draws plant (τ_W, τ_S). */
const RATE_TAUS = { round: 0.25, session: 0.3 };
/** The size entry: populations, between spreads, τs (ms) and one loss's noise around its session value. */
const SIZE_POP = { ai: { value: 12_000, total: 800, tauBetween: 2_500 }, human: { value: 14_000, total: 1_500, tauBetween: 4_000 } };
const SIZE_TAUS = { round: 1_000, session: 1_500 };
/** The log spread of sizes within a session (Q2 A): populations, between spreads, τs (its levels on the log, `levelScale`'s dimensionless scale). */
const SIGMA_POP = { ai: { value: 0.3, total: 0.03, tauBetween: 0.06 }, human: { value: 0.35, total: 0.05, tauBetween: 0.08 } };
const SIGMA_TAUS = { round: 0.15, session: 0.2 };

/** The populations' values of `key` with its generated spreads (R61): what a run snapshot or the stage before resolves. */
export function populationValues(key: EntryKey, pop: { ai: { value: number; total: number; tauBetween: number }; human: { value: number; total: number; tauBetween: number } }, taus: { round: number; session: number }, rate: boolean): ProfileValues {
  const of = (p: { value: number; total: number; tauBetween: number }): Record<EntryKey, ProfileValue> => ({
    [key]: pv(p.value, p.total),
    [`${key}.tauBetween`]: pv(p.tauBetween, 0),
    [`${key}.tauRound`]: pv(taus.round, 0.1 * taus.round),
    [`${key}.tauSession`]: pv(taus.session, 0.1 * taus.session),
    [`${key}.tauRound.tauBetween`]: pv(0.5, 0),
    [`${key}.tauSession.tauBetween`]: pv(0.5, 0),
    ...(rate && { [`${key}.raceLengthBetween`]: pv(0.5 * p.tauBetween, 0) }),
  });
  return { 'driver:ai-population': of(pop.ai), 'driver:defaults': of(pop.human) };
}

export const RETIREMENT_VALUES = populationValues(RETIREMENT_KEY, RATE_POP, RATE_TAUS, true);
export const BIG_MISTAKE_VALUES = populationValues(BIG_MISTAKE_KEY, RATE_POP, RATE_TAUS, true);
export const SIZE_VALUES = populationValues(SIZE_KEY, SIZE_POP, SIZE_TAUS, false);
export const SIGMA_VALUES = populationValues(SIGMA_KEY, SIGMA_POP, SIGMA_TAUS, false);

/** `a` and `b` merged by profile (`b`'s entries win). */
export const mergeValues = (a: ProfileValues, b: ProfileValues): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = Object.fromEntries(Object.entries(a).map(([p, v]) => [p, { ...v }]));
  for (const [p, v] of Object.entries(b)) out[p] = { ...(out[p] ?? {}), ...v };
  return out;
};

/** A read giving every profile the log spread `sigmaLog` (the size estimator's noise scale, Q2 A) and nothing else. */
export const sigmaRead =
  (sigmaLog: number) =>
  (_profile: ProfileId, key: EntryKey): ProfileValue | undefined =>
    key === SIGMA_KEY ? pv(sigmaLog, 0.01 * sigmaLog) : undefined;

const isPerson = (p: ProfileId): boolean => p.startsWith('driver:person:');

/** A positive truth near the population: `centre + spread · z`, drawn again below `floor`. */
const positive = (rng: Rng, centre: number, spread: number, floor: number): number => {
  for (;;) {
    const x = centre + spread * normal(rng);
    if (x >= floor) return x;
  }
};

/** Each race's level of a log-rate (its round and its session level; every race a round of its own). */
const rateLevelDraw = (rng: Rng): number => Math.sqrt(RATE_TAUS.round ** 2 + RATE_TAUS.session ** 2) * normal(rng);
const sizeLevelDraw = (rng: Rng): number => Math.sqrt(SIZE_TAUS.round ** 2 + SIZE_TAUS.session ** 2) * normal(rng);
const sigmaLevelDraw = (rng: Rng): number => Math.sqrt(SIGMA_TAUS.round ** 2 + SIGMA_TAUS.session ** 2) * normal(rng);

export const SIM_LAPS = 24;
const SIM_RACES = 3;

/**
 * One draw of retirements: per driver a true rate (its population's value ± its between spread), per race its session
 * value θ_s (the rate × e^level); each lap the car retires with chance θ_s, its retired span opening during the next
 * lap. Truth: the rates; session truth: each race's θ_s where the car finished. A car retires at most once, so a retired
 * car's count is no Poisson count and no Poisson interval judges it (round 1 Q1 (a)); a finished car's zero events over
 * its full laps is one, its interval holding every plausible θ_s.
 */
export function simulateRetirements(rng: Rng, uid = 'r'): Simulated {
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  for (const p of SIM_DRIVERS) {
    const pop = isPerson(p) ? RATE_POP.human : RATE_POP.ai;
    truth[p] = { [RETIREMENT_KEY]: positive(rng, pop.value, pop.tauBetween, 0.004) };
  }
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (let r = 0; r < SIM_RACES; r++) {
    const planted: Record<ValueRef, number> = {};
    const cars: SimCar[] = SIM_DRIVERS.map((p, slot) => {
      const theta = (truth[p]?.[RETIREMENT_KEY] as number) * Math.exp(rateLevelDraw(rng));
      let laps = SIM_LAPS;
      let retired: number | undefined;
      for (let lap = 1; lap <= SIM_LAPS; lap++) {
        if (rng.next() < theta) {
          laps = lap - 1;
          retired = lap - 1;
          break;
        }
      }
      if (retired === undefined) planted[ref(p, RETIREMENT_KEY)] = theta;
      return { car: slot, laps: Math.max(0, laps), roles: SIM_ROLES[slot] as RoleStep[], ...(retired !== undefined && { retireAfterLap: retired }) };
    });
    sessions.push(raceSlice({ cars, association: SIM_ASSOCIATION, uid: `${uid}-${r}`, noCrossings: true, finishAt: 1_000 + SIM_LAPS * PACE_MS + PACE_MS }));
    sessionTruth.push(planted);
  }
  return { truth, sessions, sessionTruth };
}

/** The spread draws' chance of a big mistake per lap and their sizes' centre: enough big mistakes per race to see a spread. */
export const SPREAD_CHANCE = 0.25;
export const SPREAD_SIZE_MS = 15_000;

/**
 * One draw of big mistakes: per driver a true chance per lap, a true size and a true log spread of sizes (Q2 A), per race
 * their session values; from lap 3 on (F6 has a reference from the clean lap 2) each lap holds a big own loss with
 * chance θ_s, in a random mini-sector, its size log-normal around the race's size θ_s (its median) with the race's log
 * spread, drawn again below 6 s. `of` picks which entry the draw's truths are of:
 * - `rate`: the chances (session truth: each race's chance);
 * - `size`: the sizes, each race's log spread the driver's own (no level of it), the draw's values holding each
 *   driver's true log spread where the size estimator reads it (session truth: each race's size where the driver made a
 *   big mistake);
 * - `spread`: the log spreads, a big mistake on each lap with chance `SPREAD_CHANCE` around `SPREAD_SIZE_MS` (session
 *   truth: each race's log spread where the driver made at least two big mistakes; one gives no observation of it).
 */
export function simulateBigMistakes(rng: Rng, of: 'rate' | 'size' | 'spread', uid = 'm', o: { races?: number; laps?: number } = {}): Simulated {
  const races = o.races ?? SIM_RACES;
  const lapsPerRace = o.laps ?? SIM_LAPS;
  const rate: Record<ProfileId, number> = {};
  const size: Record<ProfileId, number> = {};
  const sigma: Record<ProfileId, number> = {};
  for (const p of SIM_DRIVERS) {
    const rp = isPerson(p) ? RATE_POP.human : RATE_POP.ai;
    const sp = isPerson(p) ? SIZE_POP.human : SIZE_POP.ai;
    const gp = isPerson(p) ? SIGMA_POP.human : SIGMA_POP.ai;
    rate[p] = positive(rng, rp.value, rp.tauBetween, 0.004);
    size[p] = positive(rng, sp.value, sp.tauBetween, 8_000);
    sigma[p] = positive(rng, gp.value, gp.tauBetween, 0.1);
  }
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (let r = 0; r < races; r++) {
    const planted: Record<ValueRef, number> = {};
    const cars: SimCar[] = SIM_DRIVERS.map((p, slot) => {
      const thetaRate = of === 'spread' ? SPREAD_CHANCE : (rate[p] as number) * Math.exp(rateLevelDraw(rng));
      const thetaSize = of === 'spread' ? SPREAD_SIZE_MS : (size[p] as number) + sizeLevelDraw(rng);
      const thetaSigma = of === 'spread' ? (sigma[p] as number) * Math.exp(sigmaLevelDraw(rng)) : (sigma[p] as number);
      const delays: Delay[] = [];
      for (let lap = 3; lap <= lapsPerRace; lap++) {
        if (rng.next() >= thetaRate) continue;
        let ms = 0;
        while (ms < 6_000) ms = thetaSize * Math.exp(thetaSigma * normal(rng));
        delays.push({ lap, segment: Math.floor(rng.next() * 50), ms: Math.round(ms) });
      }
      if (of === 'rate') planted[ref(p, BIG_MISTAKE_KEY)] = thetaRate;
      else if (of === 'size' && delays.length > 0) planted[ref(p, SIZE_KEY)] = thetaSize;
      else if (of === 'spread' && delays.length > 1) planted[ref(p, SIGMA_KEY)] = thetaSigma;
      return { car: slot, laps: lapsPerRace, roles: SIM_ROLES[slot] as RoleStep[], delays };
    });
    sessions.push(raceSlice({ cars, association: SIM_ASSOCIATION, uid: `${uid}-${r}` }));
    sessionTruth.push(planted);
  }
  const truthOf = (p: ProfileId): Record<EntryKey, number> =>
    of === 'rate' ? { [BIG_MISTAKE_KEY]: rate[p] as number } : of === 'size' ? { [SIZE_KEY]: size[p] as number } : { [SIGMA_KEY]: sigma[p] as number };
  const truth = Object.fromEntries(SIM_DRIVERS.map((p) => [p, truthOf(p)]));
  if (of !== 'size') return { truth, sessions, sessionTruth };
  // the size estimator reads each driver's log spread (Q2 A): the draw's true one, as the stage before or a run snapshot holds it
  const read = Object.fromEntries(SIM_DRIVERS.map((p) => [p, { [SIGMA_KEY]: pv(sigma[p] as number, 0.02) }]));
  return { truth, sessions, sessionTruth, values: mergeValues(mergeValues(SIZE_VALUES, SIGMA_VALUES), read) };
}

let generated = 0;

/** Arbitrary statistics as `measure` makes them: each the measure of one small simulated race of its own session. */
export const measuredStats = (e: Estimator<unknown>, draw: (rng: Rng, uid: string) => Simulated): fc.Arbitrary<unknown> =>
  fc.integer({ min: 0, max: 1_000_000 }).map((seed) => {
    generated += 1;
    const sim = draw(createRng(seed), `gen-${generated}`);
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
