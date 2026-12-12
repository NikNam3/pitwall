// The closure check's model on learned values (race model Plan 2 Task X1; the `profiles closure` CLI): a stored
// session's lap values and stop costs from the values `read` gives, through their one owners (C43): C1's builder
// `lapValuesFrom` and C2's `stopCostFrom` over those values as a source (simulator switch Task B), with the session's
// association (and the track population, which holds the start's grid slope) as the roles, its race-length setting, and
// the car's driver role as given; the standing start's values (R82) and the neutralised lap's (R83) from the same values
// (FIXRUN5 D14). What `read` gives decides the levels: the bridge's closure reads a held session's levels as of each
// window's start (D6, R88). A diagnostic: stores and publishes nothing (C47).
import { ActualCompound, currentLaps, isPerRaceLength, known, unknown, valueAt, type CarId, type EntryKey, type Known, type LapRecord, type ModelRoles, type ProfileId, type ProfileValue, type RaceLength, type StopCost, type TyreSet } from '@pitwall/domain';
import type { DeepReadonly, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { lapValuesFrom } from '../../lap-model/from-profiles.ts';
import { raceStartFrom } from '../../race-start/from-profiles.ts';
import { stopCostFrom } from '../../stop-cost/index.ts';
import { entryOf } from '../entries/index.ts';
import type { RaceStartValues } from '../lap-formula/index.ts';
import { slickCompoundsOf, type ModelValues } from '../model-values/index.ts';
import type { NeutralisedValues } from '../neutralised-lap/index.ts';
import { tyreCodeOf, withTyreRole } from '../race-model/roles.ts';
import type { StopCondition } from '../slices/conditions.ts';
import type { DriverRole } from '../slices/driven.ts';
import type { ClosureLapValues } from './index.ts';

/** The profile an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';
/** The profile holding the start's grid slope (`race-start.gridSlopeMs`, a population entry). */
const TRACK_POPULATION: ProfileId = 'track:population';

/** The closure's model of one session: `values` and `stop` as `closure` takes them (each as of a frame, D6). */
export type ClosureModel = {
  values: (car: CarId, role: DriverRole, compound: ActualCompound, asOf?: number) => Known<ClosureLapValues>;
  stop: (car: CarId, condition: StopCondition, role: DriverRole, asOf?: number) => Known<StopCost>;
};

type ByProfile = Readonly<Record<ProfileId, Readonly<Record<EntryKey, ProfileValue>>>>;

/** `profile`'s value of `key` at setting `rl` where the entry has one (R68); unknown where the profile holds none (C3). */
function numberAt(byProfile: ByProfile, profile: ProfileId | null, key: EntryKey, rl: RaceLength | 'unknown'): Known<number> {
  if (profile === null) return unknown('notApplicable');
  const values = Object.hasOwn(byProfile, profile) ? byProfile[profile] : undefined;
  const e = entryOf(key);
  const at = e !== undefined && isPerRaceLength(e) ? rl : 'unknown';
  if (values === undefined || !Object.hasOwn(values, at === 'unknown' ? key : `${key}#${at}`)) return unknown('notApplicable');
  return valueAt(values, key, at).value;
}

/** Every value of `parts` known: their numbers; else the first unknown (C3). */
function allKnown<K extends string>(parts: Record<K, Known<number>>): Known<Record<K, number>> {
  const out = {} as Record<K, number>;
  for (const [k, v] of Object.entries(parts) as [K, Known<number>][]) {
    if (!v.known) return v;
    out[k] = v.value;
  }
  return known(out, 0);
}

/**
 * The values that differ by the frame they are read as of (D6): the refs (profile, key) and their reader as of a frame
 * (`undefined`: a lap in no window); a value it does not give is absent.
 */
export type AsOfReads = { refs: readonly (readonly [ProfileId, EntryKey])[]; read: (asOf: number | undefined) => ReadValue };

/**
 * The closure's model of `slice` on the values `read` gives (learned on the other rounds, else declared): every key of
 * `keys` (every declared entry, per-setting keys included) of every profile the session's association names,
 * `driver:defaults` and the track population; with `asOf`, its refs re-read as of the frame `closure` asks at (D6).
 */
export function learnedModel(slice: DeepReadonly<SessionSlice>, read: ReadValue, keys: readonly EntryKey[], asOf?: AsOfReads): ClosureModel {
  const base = modelValuesOf(slice, read, keys);
  const tyres = tyreRolesOf(slice);
  const plain = modelOn(slice, tyres, base);
  if (asOf === undefined || asOf.refs.length === 0) return plain;
  const models = new Map<number | undefined, ClosureModel>();
  const modelAt = (frame: number | undefined): ClosureModel => {
    let m = models.get(frame);
    if (m === undefined) {
      const at = asOf.read(frame);
      const over = new Map<ProfileId, Map<EntryKey, ProfileValue | undefined>>();
      for (const [profile, key] of asOf.refs) {
        if (!Object.hasOwn(base, profile)) continue;
        const byKey = over.get(profile) ?? new Map<EntryKey, ProfileValue | undefined>();
        byKey.set(key, at(profile, key) as ProfileValue | undefined);
        over.set(profile, byKey);
      }
      const byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> = { ...base };
      for (const [profile, byKey] of over) byProfile[profile] = layered(base[profile] as Record<EntryKey, ProfileValue>, byKey);
      m = modelOn(slice, tyres, byProfile);
      models.set(frame, m);
    }
    return m;
  };
  return {
    values: (car, role, compound, frame) => modelAt(frame).values(car, role, compound, frame),
    stop: (car, condition, role, frame) => modelAt(frame).stop(car, condition, role, frame),
  };
}

/**
 * `values` with `over`'s keys in place of its own (a key `over` maps to `undefined` is absent), as an own-key record
 * (`valueAt` reads own keys), without copying `values`: a profile's record holds every key of its type, and a held
 * session's values as of each window start replace only its level values (D6).
 */
function layered(values: Record<EntryKey, ProfileValue>, over: ReadonlyMap<EntryKey, ProfileValue | undefined>): Record<EntryKey, ProfileValue> {
  const mine = (k: string | symbol): k is EntryKey => typeof k === 'string' && over.has(k);
  return new Proxy(values, {
    get: (t, k) => (mine(k) ? over.get(k) : Reflect.get(t, k)),
    has: (t, k) => (mine(k) ? over.get(k) !== undefined : Reflect.has(t, k)),
    getOwnPropertyDescriptor: (t, k) => {
      if (!mine(k)) return Reflect.getOwnPropertyDescriptor(t, k);
      const v = over.get(k);
      return v === undefined ? undefined : { value: v, writable: false, enumerable: true, configurable: true };
    },
    ownKeys: (t) => [...Reflect.ownKeys(t).filter((k) => !mine(k)), ...[...over].filter(([, v]) => v !== undefined).map(([k]) => k)],
  });
}

/** The values `learnedModel` holds: every key of `keys` that `read` gives, of every profile the session's association names, `driver:defaults` and the track population. */
function modelValuesOf(slice: DeepReadonly<SessionSlice>, read: ReadValue, keys: readonly EntryKey[]): Record<ProfileId, Record<EntryKey, ProfileValue>> {
  const a = slice.association;
  const ids = new Set<ProfileId>([DRIVER_DEFAULTS, TRACK_POPULATION]);
  for (const p of [a.track, ...a.car, ...Object.values(a.tyre), ...a.aiDriver, ...a.humanDriver]) if (p !== null && p !== undefined) ids.add(p);
  const byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const p of ids) {
    const values: Record<EntryKey, ProfileValue> = {};
    for (const key of keys) {
      const v = read(p, key);
      if (v !== undefined) values[key] = v;
    }
    byProfile[p] = values;
  }
  return byProfile;
}

/**
 * The session's tyre roles (C62c), as `rolesOf` names them: each slick by `slickCompoundsOf` over the sets the cars hold
 * at the session's end (ruling Q1 d: each car's newest lap with known `tyreSets`, C23; cars in slot order, each car's sets
 * in the game's order: the list `setsNow` gives at the end), the inter and the wet by their own compound; each the tyre
 * profile the association names for that compound, `null` where none. An inter or wet lap reads the medium's (R92).
 */
function tyreRolesOf(slice: DeepReadonly<SessionSlice>): ModelRoles['tyres'] {
  const newest = new Map<CarId, readonly TyreSet[]>();
  for (const l of currentLaps(slice.projection.laps as readonly LapRecord[])) if (l.tyreSets.known) newest.set(l.carId, l.tyreSets.value);
  const sets = [...newest].sort(([a], [b]) => a - b).flatMap(([, s]) => s);
  const slick = slickCompoundsOf(sets);
  const tyre = slice.association.tyre;
  const tyreOf = (compound: ActualCompound | undefined): ProfileId | null => {
    const code = compound === undefined ? undefined : tyreCodeOf(compound);
    return code === undefined ? null : (tyre[code] ?? null);
  };
  return { soft: tyreOf(slick.soft), medium: tyreOf(slick.medium), hard: tyreOf(slick.hard), inter: tyreOf(ActualCompound.inter), wet: tyreOf(ActualCompound.wet) };
}

/** The closure's model of `slice` with tyre roles `tyres` on the values `byProfile` holds (`modelValuesOf`'s, or those with some replaced). */
function modelOn(slice: DeepReadonly<SessionSlice>, tyres: ModelRoles['tyres'], byProfile: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ProfileValue>>>>): ClosureModel {
  const a = slice.association;
  const rl = slice.settings.raceLength;
  // the values as a source the builders read (`lapValuesFrom`, `stopCostFrom`; C43), each at its setting (R68)
  const m: ModelValues = { read: (profile, key, at) => numberAt(byProfile, profile, key, at) };
  // car `car`'s roles with `role` driving (an unassigned human: `driver:defaults`, C62c) and the session's tyre roles
  const rolesFor = (car: CarId, role: DriverRole): ModelRoles => {
    const carProfile = a.car[car] ?? null;
    const slot = carProfile === null ? null : { car: carProfile, ai: a.aiDriver[car] ?? null, human: a.humanDriver[car] ?? DRIVER_DEFAULTS, role };
    return {
      track: a.track,
      cars: Array.from({ length: car + 1 }, (_, s) => (s === car ? slot : null)),
      tyres,
      raceLength: rl,
    };
  };
  // the neutralised lap's values: the track's (R83), the same for every car (its T is the lap's own `baseMs`)
  const neutralised: Known<Omit<NeutralisedValues, 'baseMs'>> = allKnown({
    scPaceFactor: m.read(a.track, 'race-hazard.scPaceFactor', rl),
    scDeltaFactor: m.read(a.track, 'race-hazard.scDeltaFactor', rl),
    scQueueGapMs: m.read(a.track, 'race-hazard.scQueueGapMs', rl),
    vscPaceFactor: m.read(a.track, 'race-hazard.vscPaceFactor', rl),
  });
  // the standing start's values (R82), from their one builder for the role given
  const startOf = (car: CarId, role: DriverRole): Known<RaceStartValues> => raceStartFrom(m, rolesFor(car, role), car);
  return {
    values: (car, role, compound) => {
      const code = tyreCodeOf(compound);
      const tyre = code === undefined ? undefined : a.tyre[code];
      if (code === undefined || tyre === undefined) return unknown('notApplicable');
      const at = withTyreRole(rolesFor(car, role), code, tyre);
      const v = lapValuesFrom(m, at.roles, car, role, at.compound);
      return v.known ? known({ ...v.value, start: startOf(car, role), neutralised }, v.at) : v;
    },
    stop: (car, condition, role) => stopCostFrom(m, rolesFor(car, role), car, condition),
  };
}
