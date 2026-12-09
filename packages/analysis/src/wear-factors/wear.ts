// `wear-factors`' statistic and its one wear formula (race model Plan 2 E12; math §2.2; design §1, §8 "wear"; R19, R31,
// R36, R42, R46, R49, R52; C8, C25, C31): every green, dry slick lap of a practice or race whose four corners' wear and
// fitted set's usable life are known, as the log of its wear (the mean of the four corners, %) against the game's own
// rate 70 / usableLife, by car slot, driver role, driver profile and actual compound. Equal-car sessions teach no wear
// entry (E12 Q2 (c)): their statistic is empty. `measure` uses no read value (C31); every estimator of the unit measures
// this one statistic.
import {
  actualCompoundFromCode,
  currentLaps,
  known,
  unknown,
  type ActualCompound,
  type Corners,
  type EntryKey,
  type Known,
  type LapRecord,
  type ProfileId,
  type SessionRef,
} from '@pitwall/domain';
import type { DeepReadonly, FrameRange, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { touchesNeutralisation } from '../lap-classes/index.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { GAME_USABLE_LIFE_WEAR_PCT } from '../shared/tyre-prior.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys

export const TYRE_KEY = 'wear-factors.tyre';
export const OVERALL_KEY = 'wear-factors.trackCorrection';
export const DRIVER_KEY = 'wear-factors.driver';
/** R84: the field's wear lap noise (track each, a log scatter) and a driver role's factor against it (driver each). */
export const FIELD_NOISE_KEY = 'wear-factors.fieldLapNoise';
export const DRIVER_NOISE_KEY = 'wear-factors.driverLapNoiseFactor';
/** The track's correction of compound `code` (the field's wear level, kind 1). */
export const compoundKey = (code: number): EntryKey => `${OVERALL_KEY}.${code}`;

/** The slick compounds the unit learns (game ids; the inter 7 and the wet 8 are deferred, R31, R57). */
export const SLICK_CODES = [16, 17, 18, 19, 20, 21, 22] as const;

/** The game's actual compound id of each actual compound the unit knows (the slicks, the inter, the wet). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map([...SLICK_CODES, 7, 8].map((c) => [actualCompoundFromCode(c), c]));
const SLICKS: ReadonlySet<number> = new Set(SLICK_CODES);

/** The game's actual compound id of `compound`, or none (an F2 or classic compound). */
export const compoundCode = (compound: ActualCompound): number | undefined => CODE_OF.get(compound);

// ---------------------------------------------------------------------------------------------------------------------
// The one wear formula (math §2.2)

/** The profiles one car's lap reads: the track, its compound's tyre, its driver role. */
export type WearRoles = { track: ProfileId | null; tyre: ProfileId | null; driver: ProfileId | null };

const numberOf = (v: { value: Known<number> } | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** The three factors of a slick lap's green wear (tyre × the track's correction of the compound × driver), or what is missing. */
export function wearFactorsOf(code: number, read: ReadValue, roles: WearRoles): { tyre: number; track: number; driver: number } | undefined {
  if (roles.tyre === null || roles.track === null || roles.driver === null) return undefined;
  const tyre = numberOf(read(roles.tyre, TYRE_KEY));
  const track = numberOf(read(roles.track, compoundKey(code)));
  const driver = numberOf(read(roles.driver, DRIVER_KEY));
  if (tyre === undefined || track === undefined || driver === undefined) return undefined;
  return { tyre, track, driver };
}

/** `greenWearPct`'s lap: its actual compound and its fitted set's usable life (`usableLifeOf`). */
export type GreenLap = { actualCompound: ActualCompound; usableLifeLaps: number };

/** The lap `greenWearPct` reads, from a compound and a usable life a caller got from `usableLifeOf` (E13 Q1 a). */
export const greenLapOf = (actualCompound: ActualCompound, life: number): GreenLap => ({ actualCompound, usableLifeLaps: life });

/**
 * The green wear prediction of one lap in % (the mean of the four corners; math §2.2): 70 / usableLife ×
 * `wear-factors.tyre` × `wear-factors.trackCorrection.<compound>` × `wear-factors.driver`, from the values `read` gives
 * for the profiles `roles` names (a run's refined values, learning's stage before). `lap`: the lap's actual compound and
 * its fitted set's usable life (as TyreSets gives it). Unknown for a compound the unit does not learn (the inter and the
 * wet are deferred, R31) or a factor the read holds none of (C3).
 */
export function greenWearPct(lap: GreenLap, read: ReadValue, roles: WearRoles): Known<number> {
  const code = compoundCode(lap.actualCompound);
  if (code === undefined || !SLICKS.has(code) || !(lap.usableLifeLaps > 0)) return unknown('notApplicable');
  const f = wearFactorsOf(code, read, roles);
  if (f === undefined) return unknown('notApplicable');
  return known((GAME_USABLE_LIFE_WEAR_PCT / lap.usableLifeLaps) * f.tyre * f.track * f.driver, 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

export type Role = 'ai' | 'human';

/** One car's wear laps of one driver role on one compound in one session: per lap its number, start and log wear against the game's rate. */
export type CarWear = { slot: number; role: Role; driver: ProfileId; compound: number; laps: readonly number[]; startAt: readonly number[]; x: readonly number[] };

/**
 * One session: its ref, round (weekend id), age weight, the profiles its association names (track, tyre per compound,
 * every driver role, data or none) and its cars' wear laps.
 */
export type SessionWear = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId | null;
  tyres: readonly (readonly [number, ProfileId])[];
  drivers: readonly { profile: ProfileId; role: Role }[];
  cars: readonly CarWear[];
};

/** The statistic: the sessions in the order combined (raw values, math §8.2). */
export type WearStat = readonly SessionWear[];

/** One corner's wear over the lap, or none when either end is unknown. */
const cornerWear = (a: DeepReadonly<Known<number>>, b: DeepReadonly<Known<number>>): number | undefined => (a.known && b.known ? b.value - a.value : undefined);

/**
 * The lap's wear in the mean of the four corners (%, design §1), or none when a corner is unknown (realism hides a
 * rival's, C8). The one owner of a lap's mean wear (C43): `wear-terms` reads it.
 */
export function meanWearPctOf(lap: DeepReadonly<LapRecord>): number | undefined {
  const start: DeepReadonly<Corners<Known<number>>> = lap.wearAtStartPct;
  const end: DeepReadonly<Corners<Known<number>>> = lap.wearAtEndPct;
  const fl = cornerWear(start.fl, end.fl);
  const fr = cornerWear(start.fr, end.fr);
  const rl = cornerWear(start.rl, end.rl);
  const rr = cornerWear(start.rr, end.rr);
  return fl === undefined || fr === undefined || rl === undefined || rr === undefined ? undefined : (fl + fr + rl + rr) / 4;
}

/**
 * The usable life of the lap's fitted set of its own compound, or none. The one owner of a lap's usable life (C43):
 * `wear-terms` reads it.
 */
export function usableLifeOf(lap: DeepReadonly<LapRecord>): number | undefined {
  if (!lap.tyreSets.known) return undefined;
  for (const s of lap.tyreSets.value) if (s.fitted && s.actualCompound === lap.actualCompound) return s.usableLifeLaps > 0 ? s.usableLifeLaps : undefined;
  return undefined;
}

/** Whether `frame` lies in one of the role's frame ranges (the engine's role reader's output, C39). */
const inRanges = (frame: number, ranges: readonly DeepReadonly<FrameRange>[]): boolean => {
  for (const r of ranges) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

const byOrder = (a: CarWear, b: CarWear): number => a.slot - b.slot || (a.role === b.role ? 0 : a.role === 'ai' ? -1 : 1) || a.compound - b.compound;

/**
 * One current lap's part of the wear rule that reads the lap alone (C43: `measureWear` and `wear-factors-live` share
 * it): a lap that is neither an in- nor an out-lap, touches no neutralisation, runs a slick whose four corners' wear
 * (> 0) and fitted set's usable life are known; its compound id and its log wear against the game's rate.
 */
export type WearLap = { lap: DeepReadonly<LapRecord>; code: number; x: number };

/** `lap`'s `WearLap`, or none (see `WearLap`). */
export function wearLapOf(lap: DeepReadonly<LapRecord>): WearLap | undefined {
  if (lap.inLap || lap.outLap || touchesNeutralisation(lap)) return undefined;
  const code = compoundCode(lap.actualCompound);
  if (code === undefined || !SLICKS.has(code)) return undefined;
  const wear = meanWearPctOf(lap);
  if (wear === undefined || !(wear > 0)) return undefined;
  const life = usableLifeOf(lap);
  if (life === undefined) return undefined;
  // log(wear / (70 / life))
  return { lap, code, x: Math.log((wear * life) / GAME_USABLE_LIFE_WEAR_PCT) };
}

/** One session's wear statistic (see the file header); empty for a session that teaches no wear entry. */
export function measureWear(slice: DeepReadonly<SessionSlice>): WearStat {
  if (!teachesWear(slice)) return [];
  const wearLaps: WearLap[] = [];
  for (const lap of currentLaps(slice.projection.laps as readonly LapRecord[])) {
    const w = wearLapOf(lap);
    if (w !== undefined) wearLaps.push(w);
  }
  return wearStatOf(slice, wearLaps);
}

/** Whether the session teaches a wear entry: a practice or race whose cars' performance is known not to be equal (E12 Q2 (c); C3). */
export const teachesWear = (slice: DeepReadonly<SessionSlice>): boolean =>
  (slice.kind === 'practice' || slice.kind === 'race') && slice.settings.equalCars.known && !slice.settings.equalCars.value;

/**
 * The session's wear statistic from its current laps' `WearLap`s in `currentLaps`' order (by car, then lap number): each
 * lap's driver role from the slice's role frames and its profile from the slice's association, the dry ones of them
 * (`dryLaps`), by car slot, role and compound. The rest of the wear rule, shared by `measureWear` and
 * `wear-factors-live`'s statistic (C43). Call it only for a session that `teachesWear`.
 */
export function wearStatOf(slice: DeepReadonly<SessionSlice>, wearLaps: readonly WearLap[]): WearStat {
  const a = slice.association;
  const p = slice.projection;
  const rows = new Map<number, { slot: number; role: Role; driver: ProfileId; compound: number; laps: number[]; startAt: number[]; x: number[] }>();
  const framesByCar = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  // the candidate laps first, then which of them are dry in one pass (`dryLaps`: the weather and, only with a car on an
  // inter or a wet, the laps and the car-driver spans; no other list is touched, C41)
  const candidates: { lap: DeepReadonly<LapRecord>; slot: number; role: Role; driver: ProfileId; code: number; x: number }[] = [];
  for (const { lap, code, x } of wearLaps) {
    const slot = lap.carId as number;
    const frames = framesByCar.get(slot);
    if (frames === undefined) continue;
    const role: Role | null = inRanges(lap.frame, frames.ai) ? 'ai' : inRanges(lap.frame, frames.human) ? 'human' : null;
    if (role === null) continue;
    const driver = (role === 'ai' ? a.aiDriver : a.humanDriver)[slot] ?? null;
    // an unassigned human role names no profile: no learned value, so its laps teach nothing and enter no reference (R49)
    if (driver === null) continue;
    candidates.push({ lap, slot, role, driver, code, x });
  }
  const dry = candidates.length === 0 ? [] : dryLaps(candidates.map((c) => c.lap), p.weather, membershipSourceOf(slice));
  candidates.forEach((c, i) => {
    if (dry[i] !== true) return;
    // one row per slot, role and compound (compound ids < 100)
    const k = (c.slot * 2 + (c.role === 'ai' ? 0 : 1)) * 100 + c.code;
    let row = rows.get(k);
    if (row === undefined) {
      row = { slot: c.slot, role: c.role, driver: c.driver, compound: c.code, laps: [], startAt: [], x: [] };
      rows.set(k, row);
    }
    row.laps.push(c.lap.lapNumber);
    row.startAt.push(c.lap.completedAt - c.lap.lapTimeMs);
    row.x.push(c.x);
  });
  const drivers = new Map<string, { profile: ProfileId; role: Role }>();
  for (const role of ['ai', 'human'] as const) {
    for (const profile of role === 'ai' ? a.aiDriver : a.humanDriver) if (profile !== null && profile !== undefined) drivers.set(`${role}|${profile}`, { profile, role });
  }
  const tyres = Object.entries(a.tyre)
    .filter((e): e is [string, ProfileId] => e[1] !== null && e[1] !== undefined)
    .map(([c, profile]) => [Number(c), profile] as const)
    .sort((x, y) => x[0] - y[0]);
  return [
    {
      ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId },
      round: slice.round,
      weight: 1,
      track: a.track,
      tyres,
      drivers: [...drivers.values()].sort((x, y) => (x.role === y.role ? (x.profile < y.profile ? -1 : x.profile > y.profile ? 1 : 0) : x.role === 'ai' ? -1 : 1)),
      cars: [...rows.values()].sort(byOrder),
    },
  ];
}

/** The statistic's algebra (math §8.1): concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
export const combineWear = (a: WearStat, b: WearStat): WearStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const sameSession = (a: SessionWear, b: SessionWear): boolean => JSON.stringify(a) === JSON.stringify(b);
export const subtractWear = (a: WearStat, b: WearStat): WearStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('wear-factors: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (!sameSession(s, b[i] as SessionWear)) throw new Error('wear-factors: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
};
export const discountWear = (s: WearStat, factor: number): WearStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));
