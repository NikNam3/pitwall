// Shared by `pit-stop`'s estimator and refinement tests (race model Plan 2 E1; math §2.4, §3.2, §8.1; R41, R41a, R52,
// R62, R71; C26, C31, C35, C62a): race slices with pit stops (the game's stationary time on the stop record, the box
// from the car-activity-race `boxStop` span, the in-lap's and out-lap's damage), the simulated races `checkEstimator`
// draws, and the resolved values the estimates read (the chain, ruling change 2026-11-24: `stop-noise` reads nothing;
// `stop-time`, `repair` and `release-gap` read its learned σ_stop; `repair` and `release-gap` the learned stop time too).
//
// The race clock runs 1 ms per frame (frame = race-clock ms, C26, C35), so box times are exact to the millisecond. A lap
// is LAP_MS long: lap n completes on frame n × LAP_MS. A stop on in-lap L enters the lane at L × LAP_MS + 10 s, arrives
// in the box at L × LAP_MS + `arriveMs` (unless given 20 s, an odd slot 60 s, so teammates never share the box by
// chance), leaves the box after its stationary time and the lane 10 s
// later (the frame its record describes).
import {
  ALL_ENTRIES,
  sliceOf,
} from '../../src/index.ts';
import {
  carActivityRaceSpans,
  carDriverSpans,
  carId,
  known,
  LEARN_HYPER_DEFAULTS,
  unknown,
  type Association,
  type DamageParts,
  type EntryDeclaration,
  type EntryKey,
  type Known,
  type LapRecord,
  type PitStopRecord,
  type ProfileId,
  type ProfileValue,
  type Span,
  type ValueRef,
} from '@pitwall/domain';
import { createRng, type ChangeTrigger, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import fc from 'fast-check';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';

export const LAP_MS = 300_000;
const ENTRY_MS = 10_000;
const ARRIVE_MS = 20_000;

export const STOP_MS = 'pit-stop.stopMs';
export const NOISE_MS = 'pit-stop.noiseMs';
export const REPAIR_MS = 'pit-stop.repairMs';
export const RELEASE_GAP_MS = 'pit-stop.releaseGapMs';
/** The driver roles' kind-1 entries that stay after the stop mixture (R87): `pit-stop.stopMs` and `.noiseMs` are retired. */
export const KEYS = [REPAIR_MS, RELEASE_GAP_MS] as const;

export const STOP_TIME = 'pit-stop.stop-time';
export const STOP_NOISE = 'pit-stop.stop-noise';
export const REPAIR = 'pit-stop.repair';
export const RELEASE_GAP = 'pit-stop.release-gap';

/** The live tags of every `pit-stop` refined calculator (the estimator table's row). */
export const LIVE: readonly ChangeTrigger[] = ['pitStops', 'spans:car-activity-race'];

/** The estimators' context (an empty config, the pipeline's ν; review H8). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** A value reference. */
export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** A value's number (its `known` value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

// ---------------------------------------------------------------------------------------------------------------------
// Race slices

/** One car slot: the profile its AI or its human role names (its car-driver span over the whole session), its car (team). */
export type Seat = { ai?: ProfileId; human?: ProfileId; car: ProfileId };

/**
 * One stop of slot `slot` on in-lap `lap`: its stationary time (the stop record's and the box span's length), when it
 * arrives in the box after the in-lap's start (`arriveMs`), a served penalty, and the damage its in-lap and out-lap end
 * with: `repair` (front wing 20 % at the in-lap's end, none at the out-lap's), `unclassified` (the in-lap's damage not
 * received), `hidden` (both hidden by realism, R52); none by default.
 */
export type Stop = { slot: number; lap: number; stationaryMs: number; arriveMs?: number; penalty?: boolean; damage?: 'repair' | 'unclassified' | 'hidden' };

const NO_DAMAGE: DamageParts = { frontLeftWingPct: 0, frontRightWingPct: 0, rearWingPct: 0, floorPct: 0, diffuserPct: 0, sidepodPct: 0, gearboxPct: 0, enginePct: 0 };

/** The default arrival of slot `slot`: 20 s into the in-lap, odd slots 40 s later (teammates never share the box unless a test says so). */
const arriveOf = (slot: number): number => ARRIVE_MS + (slot % 2) * 40_000;

/** The box of a stop: frames (= race-clock ms) it arrives and leaves on. */
export const boxOf = (s: Stop): { from: number; to: number } => {
  const from = s.lap * LAP_MS + (s.arriveMs ?? arriveOf(s.slot));
  return { from, to: from + Math.round(s.stationaryMs) };
};

const damageAt = (s: Stop | undefined, end: 'in' | 'out', at: number): Known<DamageParts> | undefined => {
  if (s?.damage === undefined) return undefined;
  if (s.damage === 'hidden') return unknown('realism');
  if (s.damage === 'unclassified') return end === 'in' ? unknown('notReceived') : known(NO_DAMAGE, at);
  return end === 'in' ? known({ ...NO_DAMAGE, frontLeftWingPct: 20 }, at) : known(NO_DAMAGE, at);
};

/**
 * A race slice `ref` (its own round: weekend id `w-<ref>`) of `seats` with `stops`: laps of every slot up to two after
 * its last stop (at least `laps`), the stop records, their boxStop spans, and one closed car-driver span per slot.
 */
export const raceSlice = (o: { ref: string; seats: readonly Seat[]; stops: readonly Stop[]; laps?: number; startedAt?: string; track?: ProfileId; round?: string }): DeepReadonly<SessionSlice> => {
  const nLaps = Math.max(o.laps ?? 4, ...o.stops.map((s) => s.lap + 2));
  const end = (nLaps + 1) * LAP_MS;
  const laps: LapRecord[] = [];
  o.seats.forEach((_, slot) => {
    for (let n = 1; n <= nLaps; n++) {
      const inLap = o.stops.find((s) => s.slot === slot && s.lap === n);
      const outLap = o.stops.find((s) => s.slot === slot && s.lap + 1 === n);
      const damage = damageAt(inLap, 'in', n * LAP_MS) ?? damageAt(outLap, 'out', n * LAP_MS);
      laps.push(
        lap({
          carId: carId(slot),
          lapNumber: n,
          lapTimeMs: LAP_MS,
          completedAt: n * LAP_MS,
          frame: n * LAP_MS,
          inLap: inLap !== undefined,
          outLap: outLap !== undefined,
          ...(damage !== undefined && { damageAtEnd: damage }),
        }),
      );
    }
  });
  const sorted = [...o.stops].sort((a, b) => boxOf(a).to - boxOf(b).to);
  const pitStops: PitStopRecord[] = sorted.map((s) => {
    const box = boxOf(s);
    const entry = s.lap * LAP_MS + ENTRY_MS;
    const exit = box.to + ENTRY_MS;
    return {
      carId: carId(s.slot),
      lap: s.lap,
      pitLaneEntry: entry,
      pitLaneExit: exit,
      pitLaneTimeMs: exit - entry,
      stationaryTimeMs: Math.round(s.stationaryMs),
      flag: 'green',
      penaltyServed: s.penalty ?? false,
      frame: exit,
    } as PitStopRecord;
  });
  const ids = new Map<number, number>();
  const boxes: Span[] = [...o.stops]
    .sort((a, b) => boxOf(a).from - boxOf(b).from)
    .map((s) => {
      const id = ids.get(s.slot) ?? 0;
      ids.set(s.slot, id + 1);
      const box = boxOf(s);
      return { machine: carActivityRaceSpans.machine, id, carId: carId(s.slot), kind: 'boxStop', start: box.from, end: box.to, confirmed: true, detail: null, startFrame: box.from, endFrame: box.to } as Span;
    });
  const drivers: Span[] = o.seats.map(
    (seat, slot) =>
      ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: seat.ai !== undefined ? 'ai' : 'human', start: 0, end, confirmed: true, detail: undefined, startFrame: 0, endFrame: end }) as Span,
  );
  const association: Association = {
    track: o.track ?? 'track:3',
    car: o.seats.map((s) => s.car),
    tyre: {},
    aiDriver: o.seats.map((s) => s.ai ?? null),
    humanDriver: o.seats.map((s) => s.human ?? null),
  };
  return sliceOf({
    ref: { sessionUid: o.ref as never, weekendId: `w-${o.ref}` },
    round: o.round ?? `round:w-${o.ref}`,
    feedCar: carId(0),
    kind: 'race',
    startedAt: o.startedAt ?? '2026-11-20T10:00:00Z',
    projection: history({ laps, pitStops, spans: { [carActivityRaceSpans.machine]: boxes, [carDriverSpans.machine]: drivers } }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(nLaps, 0), raceLength: 'full' },
    track: unknown('notApplicable'),
    association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

/**
 * A double stack on in-lap `lap`: `first` arrives at 20 s and stays `firstMs`; `second` arrives `afterMs` later, while
 * `first` is still in the box, and leaves `gapMs + serviceMs` after `first` leaves (math §2.4: it waits for the release
 * gap, then is served). The second's stationary time is its whole time in the box.
 */
export const doubleStack = (o: { first: number; second: number; lap: number; firstMs: number; afterMs: number; gapMs: number; serviceMs: number }): [Stop, Stop] => {
  const first: Stop = { slot: o.first, lap: o.lap, arriveMs: ARRIVE_MS, stationaryMs: o.firstMs };
  const firstExit = boxOf(first).to;
  const arrive = ARRIVE_MS + o.afterMs;
  const secondExit = firstExit + o.gapMs + o.serviceMs;
  return [first, { slot: o.second, lap: o.lap, arriveMs: arrive, stationaryMs: secondExit - (o.lap * LAP_MS + arrive) }];
};

// ---------------------------------------------------------------------------------------------------------------------
// The simulated races

/** The simulated drivers: five AI drivers, one person; teams car:0 (slots 0, 1), car:1 (2, 3), car:2 (the person, slot 4, and AI 5). */
export const AI = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3', 'driver:ai:4', 'driver:ai:5'] as const;
export const PERSON = 'driver:person:p1';
export const SEATS: readonly Seat[] = [
  { ai: AI[0], car: 'car:0' },
  { ai: AI[1], car: 'car:0' },
  { ai: AI[2], car: 'car:1' },
  { ai: AI[3], car: 'car:1' },
  { human: PERSON, car: 'car:2' },
  { ai: AI[4], car: 'car:2' },
];
const DRIVERS: readonly ProfileId[] = [...AI.slice(0, 4), PERSON, AI[4]];

/**
 * The planted values (R41; the stop mixture R87): AI routine stops at one level 3.32 s, the person's at 2.5 s, each with
 * a 20 ms jitter (`noise`); repair 5.2 s, release gap 1.5 s.
 */
export const TRUTH = { stopAi: 3320, stopHuman: 2500, noise: 20, repair: 5200, gap: 1500, levelSd: 20 } as const;

/** Races per draw (each its own round), routine stops per driver and race. */
const RACES = 6;
const ROUTINE = 12;

/** One simulated race `i`: the slice and the session values θ_s it planted. */
export const simulatedRace = (rng: Rng, i: number, name = `sim-${i}`, o: { personShiftMs?: number } = {}): { slice: DeepReadonly<SessionSlice>; planted: Record<ValueRef, number> } => {
  const planted: Record<ValueRef, number> = {};
  // each driver's session value of its stop time (a session level around its learned value)
  const theta = DRIVERS.map((d) => (d === PERSON ? TRUTH.stopHuman : TRUTH.stopAi) + TRUTH.levelSd * normal(rng));
  DRIVERS.forEach((d, slot) => {
    planted[ref(d, STOP_MS)] = theta[slot] as number;
    planted[ref(d, NOISE_MS)] = TRUTH.noise;
  });
  const service = (slot: number): number => (theta[slot] as number) + TRUTH.noise * normal(rng) + (DRIVERS[slot] === PERSON ? (o.personShiftMs ?? 0) : 0);
  const stops: Stop[] = [];
  for (let k = 0; k < ROUTINE; k++) DRIVERS.forEach((_, slot) => stops.push({ slot, lap: 2 + 2 * k, stationaryMs: service(slot) }));
  // a double stack of team car:0, the first car alternating; the second's gap is its driver's
  const [first, second] = i % 2 === 0 ? [0, 1] : [1, 0];
  stops.push(...doubleStack({ first, second, lap: 2 + 2 * ROUTINE, firstMs: service(first), afterMs: 500, gapMs: TRUTH.gap, serviceMs: service(second) }));
  planted[ref(DRIVERS[second] as ProfileId, RELEASE_GAP_MS)] = TRUTH.gap;
  // a front-wing repair by one AI driver, rotating
  const repairer = [0, 1, 2, 3, 5][i % 5] as number;
  stops.push({ slot: repairer, lap: 4 + 2 * ROUTINE, stationaryMs: service(repairer) + TRUTH.repair, damage: 'repair' });
  planted[ref(DRIVERS[repairer] as ProfileId, REPAIR_MS)] = TRUTH.repair;
  return { slice: raceSlice({ ref: name, seats: SEATS, stops, startedAt: `2026-11-${String(10 + (i % 15)).padStart(2, '0')}T10:00:00Z` }), planted };
};

/** One draw: RACES races, the truths of every profile with data of the entry. */
export const simulate = (rng: Rng, o: { personShiftMs?: number } = {}): Simulated => {
  const races = Array.from({ length: RACES }, (_, i) => simulatedRace(rng, i, `sim-${i}`, o));
  const truth: Simulated['truth'] = {};
  for (const d of DRIVERS) truth[d] = { [STOP_MS]: d === PERSON ? TRUTH.stopHuman : TRUTH.stopAi, [NOISE_MS]: TRUTH.noise };
  for (const slot of [0, 1, 2, 3, 5]) (truth[DRIVERS[slot] as ProfileId] as Record<EntryKey, number>)[REPAIR_MS] = TRUTH.repair;
  for (const slot of [0, 1]) (truth[DRIVERS[slot] as ProfileId] as Record<EntryKey, number>)[RELEASE_GAP_MS] = TRUTH.gap;
  return { truth, sessions: races.map((r) => r.slice), sessionTruth: races.map((r) => r.planted) };
};

/** Arbitrary statistics as `measure` makes them: up to three simulated races, each possibly discounted (an age weight). */
export const statistics = <S>(e: Estimator<S>): fc.Arbitrary<S> =>
  fc
    .array(fc.tuple(fc.integer({ min: 0, max: 2 ** 31 - 1 }), fc.constantFrom(1, 0.5, 0.25)), { maxLength: 3 })
    .map((xs) => xs.reduce((acc, [seed, f]) => e.combine(acc, e.discount(e.measure(simulatedRace(createRng(seed), seed, `gen-${seed}`).slice, CTX), f)), e.empty));

/**
 * A statistic that concerns `profile` and holds no data of it: a race whose one slot names it (a person for its human
 * role, an AI driver for its AI role; a population: a new driver of its kind) and has no stop.
 */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const seat: Seat =
    profile === 'driver:ai-population' ? { ai: 'driver:ai:9999', car: 'car:9' } : profile === 'driver:defaults' ? { human: 'driver:person:check-new', car: 'car:9' } : profile.startsWith('driver:person:') ? { human: profile, car: 'car:9' } : { ai: profile, car: 'car:9' };
  return raceSlice({ ref: `nodata-${profile}`, seats: [seat], stops: [] });
};

// ---------------------------------------------------------------------------------------------------------------------
// The resolved values the estimates read

const POPULATIONS: readonly ProfileId[] = ['driver:ai-population', 'driver:defaults'];

const declaredOf = (d: EntryDeclaration): ProfileValue => {
  if (!('value' in d.declared) || !d.declared.value.known) throw new Error(`${d.key}: no declared number`);
  return pv(d.declared.value.value, d.declared.spread);
};

/**
 * The run snapshot's values of `pit-stop`'s entries in the two driver populations, as declared (F8, P0): the values,
 * their round and session τs, the between spreads and the spreads of log τ between profiles (R61). With `noise` (the
 * estimators that read `stop-noise`: stop-time, repair, release-gap; ruling change 2026-11-24): each simulated driver's
 * learned σ_stop (`TRUTH.noise`, or `noiseOf`'s); with `stopTimes` (repair, release-gap): its learned stop time too.
 */
export const populationValues = (o: { stopTimes?: boolean; noise?: boolean; noiseOf?: Readonly<Partial<Record<ProfileId, number>>> } = {}): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = { 'driver:ai-population': {}, 'driver:defaults': {} };
  for (const d of ALL_ENTRIES) {
    if (d.owner !== 'pit-stop') continue;
    const holders = d.scope === 'each' ? POPULATIONS : (d.holders ?? (d.holder === undefined ? [] : [d.holder]));
    for (const h of holders) if (POPULATIONS.includes(h)) (out[h] as Record<EntryKey, ProfileValue>)[d.key] = declaredOf(d);
  }
  for (const d of DRIVERS) {
    const own: Record<EntryKey, ProfileValue> = {};
    if (o.stopTimes === true) own[STOP_MS] = pv(d === PERSON ? TRUTH.stopHuman : TRUTH.stopAi, 10);
    if (o.noise === true || o.noiseOf?.[d] !== undefined) own[NOISE_MS] = pv(o.noiseOf?.[d] ?? TRUTH.noise, 10);
    if (Object.keys(own).length > 0) out[d] = own;
  }
  return out;
};

/** The estimate's values of `profile` (every key it holds). */
export const valuesOf = (v: Readonly<ProfileValues>, profile: ProfileId): Readonly<Record<EntryKey, ProfileValue>> => v[profile] ?? {};
