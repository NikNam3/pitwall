// The closure check's model on learned values (race model Plan 2 Task X1; the `profiles closure` CLI): a stored
// session's lap values and stop costs from the values `read` gives, through their one owners (C43): C1's `lapValuesOf`
// and C2's `stopCostCalculator`, each handed a view that holds only what they read — the session's association (and the
// track population, which holds the start's grid slope) as the profiles view, its race-length setting, the read values
// as every refined output (each unit reads its own keys), and for C2 the stopping car's driver role as its one open
// car-driver span; the standing start's values from `race-start-refined` (R82) and the neutralised lap's from
// `race-hazard-refined` (R83) the same way (FIXRUN5 D14). What `read` gives decides the levels: the bridge's closure
// reads a held session's levels as of each window's start (D6, R88). A diagnostic: stores and publishes nothing (C47).
import {
  carDriverSpans,
  isPerRaceLength,
  known,
  unknown,
  valueAt,
  type ActualCompound,
  type CarId,
  type EntryKey,
  type Known,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type StopCost,
} from '@pitwall/domain';
import type { DeepReadonly, EngineView, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { CAR_PACE_REFINED } from '../../car-pace/refined.ts';
import { DRIVER_PACE_REFINED } from '../../driver-pace/refined.ts';
import { lapValuesOf } from '../../lap-model/from-profiles.ts';
import { PIT_LOSS_REFINED } from '../../pit-loss/refined.ts';
import { PIT_STOP_REFINED } from '../../pit-stop/refined.ts';
import { RACE_HAZARD_REFINED } from '../../race-hazard/refined.ts';
import { RACE_START_REFINED } from '../../race-start/refined.ts';
import { SESSION_LEVELS_REFINED } from '../../session-levels/refined.ts';
import { stopCostCalculator } from '../../stop-cost/index.ts';
import { TRACK_EVOLUTION_REFINED } from '../../track-evolution/refined.ts';
import { TYRE_PACE_REFINED } from '../../tyre-pace/refined.ts';
import { TYRE_WARMUP_REFINED } from '../../tyre-warmup/refined.ts';
import { entryOf } from '../entries/index.ts';
import type { RaceStartValues } from '../lap-formula/index.ts';
import type { NeutralisedValues } from '../neutralised-lap/index.ts';
import type { StopCondition } from '../slices/conditions.ts';
import type { DriverRole } from '../slices/driven.ts';
import type { ClosureLapValues } from './index.ts';

/** The refined outputs C1, C2, the start and the neutralised lap read. */
const REFINED = [
  SESSION_LEVELS_REFINED,
  CAR_PACE_REFINED,
  DRIVER_PACE_REFINED,
  TYRE_PACE_REFINED,
  TYRE_WARMUP_REFINED,
  TRACK_EVOLUTION_REFINED,
  PIT_LOSS_REFINED,
  PIT_STOP_REFINED,
  RACE_START_REFINED,
  RACE_HAZARD_REFINED,
];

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
  const plain = modelOn(slice, base);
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
      m = modelOn(slice, byProfile);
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

/** The closure's model of `slice` on the values `byProfile` holds (`modelValuesOf`'s, or those with some replaced). */
function modelOn(slice: DeepReadonly<SessionSlice>, byProfile: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ProfileValue>>>>): ClosureModel {
  const a = slice.association;
  const refined = known({ byProfile }, 0);
  const outputs = new Map<string, unknown>(REFINED.map((id) => [id, refined]));
  const profiles = known({ snapshot: 'closure', association: a, values: byProfile }, 0);
  const viewOf = (car: CarId, role: DriverRole | null): DeepReadonly<EngineView> =>
    ({
      profiles,
      outputs,
      live: { session: { settings: slice.settings }, cars: [{ id: car }] },
      situation: { byMachine: { [carDriverSpans.machine]: role === null ? [] : [{ machine: carDriverSpans.machine, carId: car, kind: role }] } },
    }) as unknown as DeepReadonly<EngineView>;
  const rl = slice.settings.raceLength;
  const ownerValues = (id: string): ByProfile => {
    const out = outputs.get(id) as Known<{ byProfile: ByProfile }>;
    return out.known ? out.value.byProfile : {};
  };
  // the neutralised lap's values: the track's (R83), the same for every car
  const hazard = ownerValues(RACE_HAZARD_REFINED);
  const neutralised: Known<Omit<NeutralisedValues, 'baseMs'>> = allKnown({
    scPaceFactor: numberAt(hazard, a.track, 'race-hazard.scPaceFactor', rl),
    scDeltaFactor: numberAt(hazard, a.track, 'race-hazard.scDeltaFactor', rl),
    scQueueGapMs: numberAt(hazard, a.track, 'race-hazard.scQueueGapMs', rl),
    vscPaceFactor: numberAt(hazard, a.track, 'race-hazard.vscPaceFactor', rl),
  });
  // the standing start's values (R82): the track's laps, the population's slope, the driver role's own start
  const starts = ownerValues(RACE_START_REFINED);
  const startOf = (car: CarId, role: DriverRole): Known<RaceStartValues> =>
    allKnown({
      lap1Ms: numberAt(starts, a.track, 'race-start.lap1Ms', rl),
      gridSlopeMs: numberAt(starts, TRACK_POPULATION, 'race-start.gridSlopeMs', rl),
      lap2Ms: numberAt(starts, a.track, 'race-start.lap2Ms', rl),
      driverMs: numberAt(starts, role === 'ai' ? (a.aiDriver[car] ?? null) : (a.humanDriver[car] ?? DRIVER_DEFAULTS), 'race-start.driverMs', rl),
    });
  return {
    values: (car, role, compound) => {
      const v = lapValuesOf(viewOf(car, null), car, role, compound);
      return v.known ? known({ ...v.value, start: startOf(car, role), neutralised }, v.at) : v;
    },
    stop: (car, condition, role) => {
      const costs = stopCostCalculator.compute(viewOf(car, role) as EngineView);
      if (!costs.known) return costs;
      return known(costs.value[car]?.[condition] as StopCost, costs.at);
    },
  };
}
