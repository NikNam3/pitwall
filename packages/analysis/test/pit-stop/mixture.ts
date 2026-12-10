// Shared by `pit-stop`'s stop-mixture tests (R87; run5 revision §2.4; math §2.4, §8.2; C62a, C86): races whose routine
// stops are drawn from three discrete stop levels with a small jitter, the level by the track's log-odds against level 3,
// the race's shift (a once-per-race draw, the odds' session level) and the stopping driver role's odds; the keys and
// estimator ids of the mixture; the resolved values the estimates read.
//
// The planted values are this file's own (never research numbers, user 2026-11-24): levels 2450 / 2880 / 3360 ms,
// jitter 25 ms, track odds −1.2 / −0.9, each race's shift ± 0.3, each AI driver's odds ± 0.3 around 0 (the zero points
// ai-stop-odds-<i>-0), the person's odds +3 / +0.5 (its stops mostly at level 1).
import { ALL_ENTRIES } from '../../src/index.ts';
import type { EntryDeclaration, EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import fc from 'fast-check';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { AI, CTX, PERSON, raceSlice, ref, SEATS, type Seat, type Stop } from './support.ts';

export const LEVEL_MS = ['pit-stop.levelMs.1', 'pit-stop.levelMs.2', 'pit-stop.levelMs.3'] as const;
export const JITTER_MS = 'pit-stop.levelJitterMs';
export const LEVEL_ODDS = ['pit-stop.levelOdds.1', 'pit-stop.levelOdds.2'] as const;
export const DRIVER_ODDS = ['pit-stop.driverLevelOdds.1', 'pit-stop.driverLevelOdds.2'] as const;
export const MIXTURE_KEYS: readonly EntryKey[] = [...LEVEL_MS, JITTER_MS, ...LEVEL_ODDS, ...DRIVER_ODDS];
/** The retired keys (run5 revision §2.5). */
export const RETIRED = ['pit-stop.stopMs', 'pit-stop.noiseMs'] as const;

export const STOP_LEVELS = 'pit-stop.stop-levels';
export const STOP_ODDS = 'pit-stop.stop-odds';
export const DRIVER_STOP_ODDS = 'pit-stop.driver-stop-odds';

export const TRACK: ProfileId = 'track:3';
export const TRACK_POPULATION: ProfileId = 'track:population';

/** The drivers of `SEATS` by slot: five AI drivers and the person (slot 4). */
export const DRIVERS: readonly ProfileId[] = SEATS.map((s) => (s.ai ?? s.human) as ProfileId);

/** The planted mixture of the simulations (this file's own numbers). */
export const PLANTED = { levelMs: [2450, 2880, 3360], jitterMs: 25, odds: [-1.2, -0.9], shiftSd: 0.3, aiOddsSd: 0.3, personOdds: [3, 0.5] } as const;

/** Level probabilities from log-odds against the last level (the reference): softmax of `[...logOdds, 0]`. */
export const probabilitiesOf = (logOdds: readonly number[]): number[] => {
  const z = [...logOdds, 0];
  const m = Math.max(...z);
  const e = z.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};

/** A stop's posterior of each level under a flat prior over the levels: its normal likelihood at each level, normalised. */
export const flatPosterior = (x: number, levelMs: readonly number[], jitterMs: number): number[] => {
  const ll = levelMs.map((l) => -0.5 * ((x - l) / jitterMs) ** 2);
  const m = Math.max(...ll);
  const e = ll.map((v) => Math.exp(v - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / s);
};

/** One draw of a level from `p` (a uniform against the cumulative). */
const drawLevel = (rng: Rng, p: readonly number[]): number => {
  const u = rng.next();
  let c = 0;
  for (let i = 0; i < p.length; i++) {
    c += p[i] as number;
    if (u < c) return i;
  }
  return p.length - 1;
};

/** Routine stops per driver and race; races per draw (each its own round). */
const ROUTINE = 12;
const RACES = 6;

export type MixtureRace = { slice: DeepReadonly<SessionSlice>; levels: { slot: number; level: number; stationaryMs: number }[]; shift: number[] };

/**
 * One race on `track`: every driver of `seats` stops `routine` times (laps 2, 4, …), each stop's level drawn by the
 * track's odds + the race's shift + the driver's odds (`oddsOf`), its stationary time the level's time + jitter.
 */
export const mixtureRace = (
  rng: Rng,
  name: string,
  o: { track?: ProfileId; seats?: readonly Seat[]; oddsOf: (slot: number) => readonly number[]; levelMs?: readonly number[]; jitterMs?: number; trackOdds?: readonly number[]; shiftSd?: number; routine?: number; extra?: readonly Stop[] },
): MixtureRace => {
  const seats = o.seats ?? SEATS;
  const levelMs = o.levelMs ?? PLANTED.levelMs;
  const jitter = o.jitterMs ?? PLANTED.jitterMs;
  const trackOdds = o.trackOdds ?? PLANTED.odds;
  const shift = trackOdds.map(() => (o.shiftSd ?? PLANTED.shiftSd) * normal(rng));
  const stops: Stop[] = [];
  const levels: MixtureRace['levels'] = [];
  for (let k = 0; k < (o.routine ?? ROUTINE); k++) {
    seats.forEach((_, slot) => {
      const driver = o.oddsOf(slot);
      const p = probabilitiesOf(trackOdds.map((t, j) => t + (shift[j] as number) + (driver[j] ?? 0)));
      const level = drawLevel(rng, p);
      const stationaryMs = (levelMs[level] as number) + jitter * normal(rng);
      stops.push({ slot, lap: 2 + 2 * k, stationaryMs });
      levels.push({ slot, level, stationaryMs });
    });
  }
  return { slice: raceSlice({ ref: name, seats, stops: [...stops, ...(o.extra ?? [])], track: o.track ?? TRACK }), levels, shift };
};

/** Each AI driver's planted odds in one draw (± `aiOddsSd` around the zero point 0), the person's `personOdds`. */
const driverOddsOf = (rng: Rng): Record<ProfileId, readonly number[]> =>
  Object.fromEntries(DRIVERS.map((d) => [d, d === PERSON ? PLANTED.personOdds : [PLANTED.aiOddsSd * normal(rng), PLANTED.aiOddsSd * normal(rng)]]));

/** The declared value of `d` (a number ± its spread). */
const declaredOf = (d: EntryDeclaration): ProfileValue | undefined => ('value' in d.declared && d.declared.value.known ? pv(d.declared.value.value, d.declared.spread) : undefined);

/** Every `pit-stop` entry as declared on the populations that hold it (the run snapshot's values without data). */
export const declaredPopulations = (): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const d of ALL_ENTRIES) {
    if (d.owner !== 'pit-stop') continue;
    const v = declaredOf(d);
    if (v === undefined) continue;
    const holders =
      d.scope === 'each' ? (d.type === 'track' ? [TRACK_POPULATION] : ['driver:ai-population', 'driver:defaults']) : (d.holders ?? (d.holder === undefined ? [] : [d.holder]));
    for (const h of holders) (out[h] ??= {})[d.key] = v;
  }
  return out;
};

/** Values merged, later sets winning per profile and key. */
export const merged = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

/** Track `track`'s learned levels and jitter at the planted values (small spreads): what the odds estimators read. */
export const levelValues = (track: ProfileId = TRACK, levelMs: readonly number[] = PLANTED.levelMs, jitterMs: number = PLANTED.jitterMs): ProfileValues => ({
  [track]: { ...Object.fromEntries(LEVEL_MS.map((k, i) => [k, pv(levelMs[i] as number, 5)])), [JITTER_MS]: pv(jitterMs, 3) },
});

/** Track `track`'s learned odds (what the driver odds read as the track's session value). */
export const trackOddsValues = (odds: readonly number[] = PLANTED.odds, track: ProfileId = TRACK): ProfileValues => ({ [track]: Object.fromEntries(LEVEL_ODDS.map((k, i) => [k, pv(odds[i] as number, 0.1)])) });

/** Each driver's learned odds (what the track odds subtract, R44). */
export const driverOddsValues = (odds: Readonly<Record<ProfileId, readonly number[]>>): ProfileValues =>
  Object.fromEntries(Object.entries(odds).map(([d, o]) => [d, Object.fromEntries(DRIVER_ODDS.map((k, i) => [k, pv(o[i] as number, 0.2)]))]));

/** What each estimator reads: stop-levels nothing; stop-odds the levels and the drivers' odds; driver-stop-odds the levels and the track's odds. */
export const mixtureValuesFor = (id: string, drivers: Readonly<Record<ProfileId, readonly number[]>> = Object.fromEntries(DRIVERS.map((d) => [d, [0, 0]]))): ProfileValues => {
  if (id === STOP_LEVELS) return declaredPopulations();
  if (id === STOP_ODDS) return merged(declaredPopulations(), levelValues(), driverOddsValues(drivers));
  return merged(declaredPopulations(), levelValues(), trackOddsValues());
};

/**
 * What repair and release-gap may read of the mixture (whichever stop-time reference they subtract, open question
 * FIXRUN5-NOISE Q1): track 3's levels with level 3 at the AI's 3320 ms, a 20 ms jitter, the track's odds at −6 (every AI
 * stop at level 3 beyond doubt), every AI driver's odds 0, the person's +6 / −6.
 */
export const repairValues = (): ProfileValues =>
  merged(
    declaredPopulations(),
    levelValues(TRACK, [2500, 2900, 3320], 20),
    trackOddsValues([-6, -6]),
    driverOddsValues(Object.fromEntries(DRIVERS.map((d) => [d, d === PERSON ? [6, -6] : [0, 0]]))),
  );

/**
 * One draw for estimator `id`: `RACES` races on track 3, each its own round, the planted levels and track odds, each AI
 * driver's odds drawn around 0, the person's +3 / +0.5. Truth per estimator: stop-levels the levels and the jitter;
 * stop-odds the track's odds; driver-stop-odds every driver's odds. The draw's values hold what the estimator reads.
 */
export const simulateMixture =
  (id: string) =>
  (rng: Rng): Simulated => {
    const odds = driverOddsOf(rng);
    const races = Array.from({ length: RACES }, (_, i) => mixtureRace(rng, `mix-${i}`, { oddsOf: (slot) => odds[DRIVERS[slot] as ProfileId] as readonly number[] }));
    const truth: Simulated['truth'] = {};
    if (id === STOP_LEVELS) truth[TRACK] = { ...Object.fromEntries(LEVEL_MS.map((k, i) => [k, PLANTED.levelMs[i] as number])), [JITTER_MS]: PLANTED.jitterMs };
    else if (id === STOP_ODDS) truth[TRACK] = Object.fromEntries(LEVEL_ODDS.map((k, i) => [k, PLANTED.odds[i] as number]));
    else for (const d of DRIVERS) truth[d] = Object.fromEntries(DRIVER_ODDS.map((k, i) => [k, (odds[d] as readonly number[])[i] as number]));
    return { truth, sessions: races.map((r) => r.slice), values: mixtureValuesFor(id, odds) };
  };

/** Arbitrary statistics as `measure` makes them: up to three small mixture races, each possibly discounted. */
export const mixtureStatistics = <S>(e: Estimator<S>): fc.Arbitrary<S> =>
  fc
    .array(fc.tuple(fc.integer({ min: 0, max: 2 ** 31 - 1 }), fc.constantFrom(1, 0.5, 0.25)), { maxLength: 3 })
    .map((xs) =>
      xs.reduce((acc, [seed, f]) => {
        const rng = createRng(seed);
        const race = mixtureRace(rng, `gen-${seed}`, { oddsOf: () => [0, 0], routine: 3 });
        return e.combine(acc, e.discount(e.measure(race.slice, CTX), f));
      }, e.empty),
    );

/**
 * A statistic that concerns `profile` and holds no data of it: a race whose one slot names it (a driver: its role; a
 * driver population: a new driver of its kind) or on its track (a track; the track population: a new track), no stop.
 */
export const mixtureNoData = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  if (profile.startsWith('track:')) return raceSlice({ ref: `nodata-${profile}`, seats: [{ ai: 'driver:ai:9998', car: 'car:9' }], stops: [], track: profile === TRACK_POPULATION ? 'track:9998' : profile });
  const seat: Seat =
    profile === 'driver:ai-population' ? { ai: 'driver:ai:9999', car: 'car:9' } : profile === 'driver:defaults' ? { human: 'driver:person:check-new', car: 'car:9' } : profile.startsWith('driver:person:') ? { human: profile, car: 'car:9' } : { ai: profile, car: 'car:9' };
  return raceSlice({ ref: `nodata-${profile}`, seats: [seat], stops: [] });
};

/** The refs of the joint odds of `profile` (the track's or a driver role's), in level order. */
export const jointOf = (profile: ProfileId, keys: readonly EntryKey[]): ValueRef[] => keys.map((k) => ref(profile, k));

export { AI, PERSON };
