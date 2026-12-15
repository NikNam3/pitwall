// The race model's one source of values (simulator switch Task A; math §12; R92, R93; C3, C39, C43, C50, C51, C62c):
// `pointValuesOf` takes every value the builder reads from the per-estimator refined outputs (`refined:<id>`: `live` in
// a race, `next` in planning, review A5), at the race's setting, as plain data a job's worker rebuilds its source from;
// `modelValuesOf` reads them back (`valueAt` over plain data); `drawnModelValues` lays one race's chained draw over
// them; `rolesOf` names the profile of every role per car slot. Every refined value already carries its levels: no
// reader adds a level term (Plan 2 consumer rule).
import {
  ActualCompound,
  actualCompoundFromCode,
  carId,
  currentLaps,
  isDeferred,
  isPerRaceLength,
  known,
  profileKindOf,
  unknown,
  type EntryKey,
  type Known,
  type LapRecord,
  type ModelRoles,
  type NoiseCompound,
  type PointValues,
  type ProfileId,
  type ProfileValue,
  type ProfileKind,
  type ProfilesView,
  type RaceLength,
  type TyreSet,
  type ValueRef,
} from '@pitwall/domain';
import { chainOrder, driverRoleNow, profileFor, type AsOfView, type CalculatorId, type DeepReadonly, type Dependency, type Estimator } from '@pitwall/engine/readers';
import { CAR_PACE_ESTIMATORS } from '../../car-pace/estimators.ts';
import { CAR_PACE_REFINED } from '../../car-pace/refined.ts';
import { DRIVER_PACE_ESTIMATORS } from '../../driver-pace/estimators.ts';
import { DRIVER_PACE_REFINED } from '../../driver-pace/refined.ts';
import { FUEL_ESTIMATORS } from '../../fuel/estimators.ts';
import { FUEL_REFINED } from '../../fuel/refined.ts';
import { IMPERFECTION_ESTIMATORS } from '../../imperfection/estimators.ts';
import { IMPERFECTION_REFINED } from '../../imperfection/refined.ts';
import { INCIDENT_RATES_ESTIMATORS } from '../../incident-rates/estimators.ts';
import { INCIDENT_RATES_REFINED } from '../../incident-rates/refined.ts';
import { PIT_LOSS_ESTIMATORS } from '../../pit-loss/estimators.ts';
import { PIT_LOSS_REFINED } from '../../pit-loss/refined.ts';
import { PIT_STOP_ESTIMATORS } from '../../pit-stop/estimators.ts';
import { PIT_STOP_REFINED } from '../../pit-stop/refined.ts';
import { RACE_HAZARD_ESTIMATORS } from '../../race-hazard/estimators.ts';
import { RACE_HAZARD_REFINED } from '../../race-hazard/refined.ts';
import { RACE_INTERACTION_ESTIMATORS } from '../../race-interaction/estimators.ts';
import { RACE_INTERACTION_REFINED } from '../../race-interaction/refined.ts';
import { RACE_START_ESTIMATORS } from '../../race-start/estimators.ts';
import { RACE_START_REFINED } from '../../race-start/refined.ts';
import { SESSION_LEVELS_ESTIMATORS } from '../../session-levels/estimators.ts';
import { SESSION_LEVELS_REFINED } from '../../session-levels/refined.ts';
import { TRACK_EVOLUTION_ESTIMATORS } from '../../track-evolution/estimators.ts';
import { TRACK_EVOLUTION_REFINED } from '../../track-evolution/refined.ts';
import { TYRE_PACE_ESTIMATORS } from '../../tyre-pace/estimators.ts';
import { TYRE_PACE_REFINED } from '../../tyre-pace/refined.ts';
import { TYRE_WARMUP_ESTIMATORS } from '../../tyre-warmup/estimators.ts';
import { TYRE_WARMUP_REFINED } from '../../tyre-warmup/refined.ts';
import { WEAR_FACTORS_ESTIMATORS } from '../../wear-factors/estimators.ts';
import { WEAR_FACTORS_REFINED } from '../../wear-factors/refined.ts';
import { WEAR_TERMS_ESTIMATORS } from '../../wear-terms/estimators.ts';
import { WEAR_TERMS_REFINED } from '../../wear-terms/refined.ts';
import { entryOf } from '../entries/index.ts';
import { FORECAST_FIELD_CONFIG } from '../forecast-field/config.ts';
import { isHumanDriver } from '../human-driver.ts';
import { refinedId, type LiveOutput } from '../refine/index.ts';

/** A source of values: profile `profile`'s value of `key` at setting `rl` (`<key>#<rl>` for a per-setting entry, else the pooled key). */
export type ModelValues = { read(profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): Known<number> };

/** The `*-refined` aggregates the race model reads (wet-pace never: `wetParamsOf` holds its place, R92). */
export const MODEL_REFINED: readonly CalculatorId[] = [
  SESSION_LEVELS_REFINED,
  TRACK_EVOLUTION_REFINED,
  CAR_PACE_REFINED,
  DRIVER_PACE_REFINED,
  TYRE_PACE_REFINED,
  TYRE_WARMUP_REFINED,
  WEAR_FACTORS_REFINED,
  WEAR_TERMS_REFINED,
  FUEL_REFINED,
  RACE_START_REFINED,
  IMPERFECTION_REFINED,
  INCIDENT_RATES_REFINED,
  RACE_INTERACTION_REFINED,
  PIT_LOSS_REFINED,
  PIT_STOP_REFINED,
  RACE_HAZARD_REFINED,
];

/** The estimators of `MODEL_REFINED`'s units, concatenated in chain order (`chainOrder`): `chainedInput`'s argument. */
export const MODEL_ESTIMATORS: readonly Estimator<unknown>[] = chainOrder([
  ...SESSION_LEVELS_ESTIMATORS,
  ...TRACK_EVOLUTION_ESTIMATORS,
  ...CAR_PACE_ESTIMATORS,
  ...DRIVER_PACE_ESTIMATORS,
  ...TYRE_PACE_ESTIMATORS,
  ...TYRE_WARMUP_ESTIMATORS,
  ...WEAR_FACTORS_ESTIMATORS,
  ...WEAR_TERMS_ESTIMATORS,
  ...FUEL_ESTIMATORS,
  ...RACE_START_ESTIMATORS,
  ...IMPERFECTION_ESTIMATORS,
  ...INCIDENT_RATES_ESTIMATORS,
  ...RACE_INTERACTION_ESTIMATORS,
  ...PIT_LOSS_ESTIMATORS,
  ...PIT_STOP_ESTIMATORS,
  ...RACE_HAZARD_ESTIMATORS,
]);

/**
 * What a caller of `pointValuesOf` and `rolesOf` declares (C41): every model estimator's refined output, the decisions
 * (profiles), the session (its setting), the tyres and the laps (the sets, else the laps, naming the slick roles), the
 * car-driver spans.
 */
export const modelReads: Dependency[] = [...MODEL_ESTIMATORS.map((e) => ({ calculator: refinedId(e.id) })), 'decisions', 'session', 'tyres', 'laps', 'spans:car-driver'];

// ---------------------------------------------------------------------------------------------------------------------
// The point values

/** The population profiles: every run reads them (C62c), whatever the roles. */
const POPULATION_KINDS: ReadonlySet<ProfileKind> = new Set(['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults']);

/** The entry a held key belongs to: its key without `#<rl>`. */
const rootOf = (key: EntryKey): EntryKey => {
  const hash = key.indexOf('#');
  return hash < 0 ? key : key.slice(0, hash);
};

/**
 * Whether a session at setting `rl` reads held key `key` (R68): a key without a setting, or a copy at `rl` (`<key>#<rl>`
 * and its generated spreads, `<key>#<rl>.<suffix>`); never another setting's copy.
 */
const atSetting = (key: EntryKey, rl: RaceLength | 'unknown'): boolean => {
  const hash = key.indexOf('#');
  if (hash < 0) return true;
  const rest = key.slice(hash + 1);
  const dot = rest.indexOf('.');
  return (dot < 0 ? rest : rest.slice(0, dot)) === rl;
};

/** The profiles the roles name (C62c): the track, each car, AI driver, human role and tyre. */
const roleProfiles = (roles: DeepReadonly<ModelRoles>): Set<ProfileId> => {
  const out = new Set<ProfileId>([roles.track]);
  for (const c of roles.cars) {
    if (c === null) continue;
    out.add(c.car);
    out.add(c.human);
    if (c.ai !== null) out.add(c.ai);
  }
  for (const t of Object.values(roles.tyres)) if (t !== null) out.add(t);
  return out;
};

/**
 * Every value the builder reads (math §12; R68, R92; review A5, A7, A8): per model estimator its refined output's `live`
 * (`target` `'live'`, a race) or `next` (`'next'`, planning), of the profiles the roles name and of every population
 * profile, each key without a setting and each copy at the roles' setting (`<key>#<rl>`). An estimator whose refined
 * output is absent or unknown leaves its refs out, so they read unknown (C3; ruling Q3 a); an unknown value likewise.
 * Plain (C50, C51). Unknown only without profiles (C3). With `estimators` (a reader of some units' values, simulator
 * switch H2): only those estimators' refined outputs are read (C41) and only their entries' values held, each as it is
 * without them.
 */
export function pointValuesOf(
  view: DeepReadonly<AsOfView>,
  roles: DeepReadonly<ModelRoles>,
  target: 'live' | 'next',
  estimators: readonly Estimator<unknown>[] = MODEL_ESTIMATORS,
): Known<PointValues> {
  if (!view.profiles.known) return view.profiles;
  const named = roleProfiles(roles);
  const outs = estimators.map((e) => view.outputs.get(refinedId(e.id)));
  const profiles = view.profiles.value as object;
  const hit = POINTS.find((m) => m.profiles === profiles && m.estimators === estimators && m.target === target && m.rl === roles.raceLength && sameSet(m.named, named) && m.outs.every((o, i) => o === outs[i]));
  if (hit !== undefined) return hit.result;
  const result = pointsOf(view, roles, target, estimators, named);
  POINTS.unshift({ profiles, estimators, target, rl: roles.raceLength, named, outs, result });
  if (POINTS.length > POINTS_KEPT) POINTS.pop();
  return result;
}

/**
 * The point sets made lately, newest first: `pointValuesOf` is a plain function of the run snapshot, the roles' profiles
 * and setting, the target and the refined outputs it reads (each the same object while its calculator has not run
 * again), and several units read the same set on one view (C43: each through its builder).
 */
type PointsMemo = { profiles: object; estimators: readonly Estimator<unknown>[]; target: 'live' | 'next'; rl: RaceLength | 'unknown'; named: ReadonlySet<ProfileId>; outs: readonly unknown[]; result: Known<PointValues> };
const POINTS: PointsMemo[] = [];
const POINTS_KEPT = 8;

const sameSet = (a: ReadonlySet<ProfileId>, b: ReadonlySet<ProfileId>): boolean => {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
};

/** `pointValuesOf`'s set, made. */
function pointsOf(
  view: DeepReadonly<AsOfView>,
  roles: DeepReadonly<ModelRoles>,
  target: 'live' | 'next',
  estimators: readonly Estimator<unknown>[],
  named: ReadonlySet<ProfileId>,
): Known<PointValues> {
  if (!view.profiles.known) return view.profiles;
  const wanted = (profile: ProfileId): boolean => named.has(profile) || POPULATION_KINDS.has(profileKindOf(profile));
  const points: PointValues = {};
  for (const e of estimators) {
    const out = view.outputs.get(refinedId(e.id)) as Known<DeepReadonly<LiveOutput>> | undefined;
    if (out === undefined || !out.known) continue;
    const reads = pointKeysOf(e, roles.raceLength);
    const byProfile = target === 'live' ? out.value.live : out.value.next;
    for (const profile in byProfile) {
      if (!Object.hasOwn(byProfile, profile) || !wanted(profile)) continue;
      const byKey = byProfile[profile] as DeepReadonly<Record<EntryKey, ProfileValue>>;
      const refs = refsOf(profile);
      for (const key in byKey) {
        if (!Object.hasOwn(byKey, key) || !reads(key)) continue;
        const v = (byKey[key] as DeepReadonly<ProfileValue>).value;
        if (!v.known) continue;
        let ref = refs.get(key);
        if (ref === undefined) refs.set(key, (ref = `${profile}|${key}`));
        points[ref] = v.value;
      }
    }
  }
  const entries = estimators === MODEL_ESTIMATORS ? undefined : new Set(estimators.flatMap((e) => e.entries));
  addDeferred(points, view.profiles.value as DeepReadonly<ProfilesView>, named, roles.raceLength, entries);
  return known(points, 0);
}

/** Per estimator and setting, whether a held key is a point the builder reads: one of its entries, at the setting (R68); found once per key. */
const POINT_KEYS = new WeakMap<Estimator<unknown>, Map<RaceLength | 'unknown', (key: EntryKey) => boolean>>();

function pointKeysOf(e: Estimator<unknown>, rl: RaceLength | 'unknown'): (key: EntryKey) => boolean {
  let bySetting = POINT_KEYS.get(e);
  if (bySetting === undefined) POINT_KEYS.set(e, (bySetting = new Map()));
  let reads = bySetting.get(rl);
  if (reads === undefined) {
    const own = new Set(e.entries);
    const known = new Map<EntryKey, boolean>();
    reads = (key) => {
      let r = known.get(key);
      if (r === undefined) known.set(key, (r = own.has(rootOf(key)) && atSetting(key, rl)));
      return r;
    };
    bySetting.set(rl, reads);
  }
  return reads;
}

/** Each profile's refs `<profile>|<key>`, made once per key (plain strings, the same for every caller). */
const REFS = new Map<ProfileId, Map<EntryKey, ValueRef>>();

function refsOf(profile: ProfileId): Map<EntryKey, ValueRef> {
  let refs = REFS.get(profile);
  if (refs === undefined) REFS.set(profile, (refs = new Map()));
  return refs;
}

/**
 * The role profiles' deferred values (R31, R57; R92 as revised by review N6; Task B ruling Q1 a): a deferred key no model
 * estimator's refined output holds (the inter's and the wet's track corrections) is read as a point at the run
 * snapshot's value, its declared default (never moved, never drawn), so a car on inters always has a model. With
 * `entries`, only keys of those entries.
 */
function addDeferred(points: PointValues, profiles: DeepReadonly<ProfilesView>, named: ReadonlySet<ProfileId>, rl: RaceLength | 'unknown', entries?: ReadonlySet<EntryKey>): void {
  for (const profile of named) {
    for (const [key, value] of deferredOf(profiles, profile)) {
      const ref: ValueRef = `${profile}|${key}`;
      if (Object.hasOwn(points, ref) || !atSetting(key, rl)) continue;
      if (entries !== undefined && !entries.has(rootOf(key))) continue;
      points[ref] = value;
    }
  }
}

/** Per profile values object, its profiles' deferred keys with known values: a run snapshot never changes (plain, read-only). */
const DEFERRED = new WeakMap<object, Map<ProfileId, readonly (readonly [EntryKey, number])[]>>();

/** `profile`'s deferred keys and their known values in `profiles` (`isDeferred`), found once per values object. */
function deferredOf(profiles: DeepReadonly<ProfilesView>, profile: ProfileId): readonly (readonly [EntryKey, number])[] {
  let byProfile = DEFERRED.get(profiles.values);
  if (byProfile === undefined) DEFERRED.set(profiles.values, (byProfile = new Map()));
  let list = byProfile.get(profile);
  if (list === undefined) {
    const found: (readonly [EntryKey, number])[] = [];
    const values = Object.hasOwn(profiles.values, profile) ? profiles.values[profile] : undefined;
    for (const [key, v] of Object.entries(values ?? {})) {
      if (!v.value.known) continue;
      const e = entryOf(rootOf(key));
      if (e !== undefined && isDeferred(e, profile, key)) found.push([key, v.value.value]);
    }
    byProfile.set(profile, (list = found));
  }
  return list;
}

/** The ref a read of `key` at setting `rl` resolves to (R68): `<key>#<rl>` for a per-setting entry at a known setting, else the pooled key. */
const refAt = (profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): ValueRef => {
  let byProfile = REFS_AT.get(rl);
  if (byProfile === undefined) REFS_AT.set(rl, (byProfile = new Map()));
  let byKey = byProfile.get(profile);
  if (byKey === undefined) byProfile.set(profile, (byKey = new Map()));
  let ref = byKey.get(key);
  if (ref === undefined) byKey.set(key, (ref = refOfRead(profile, key, rl)));
  return ref;
};

/** `refAt`'s refs, each resolved once (a plain function of the declarations). */
const REFS_AT = new Map<RaceLength | 'unknown', Map<ProfileId, Map<EntryKey, ValueRef>>>();

const refOfRead = (profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): ValueRef => {
  if (rl === 'unknown' || key.includes('#')) return `${profile}|${key}`;
  const e = entryOf(key);
  return e !== undefined && isPerRaceLength(e) ? `${profile}|${key}#${rl}` : `${profile}|${key}`;
};

const NONE = unknown('notApplicable');

/** `valueAt` over plain data: the point of `<key>#<rl>` for a per-setting entry, else of the pooled key; a ref no point holds unknown (C3). */
export function modelValuesOf(points: DeepReadonly<PointValues>): ModelValues {
  let reads = READS.get(points);
  if (reads === undefined) {
    reads = new Map();
    READS.set(points, reads);
  }
  return cachedValues(reads, (profile, key, rl) => {
    const ref = refAt(profile, key, rl);
    return Object.hasOwn(points, ref) ? known(points[ref] as number, 0) : NONE;
  });
}

/** Resolved reads by setting, profile and key. */
type Reads = Map<RaceLength | 'unknown', Map<ProfileId, Map<EntryKey, Known<number>>>>;

/** The reads already resolved per point set: a point set never changes (plain, read-only) and every build over it reads it. */
const READS = new WeakMap<object, Reads>();

/** A source that resolves each (setting, profile, key) once by `resolve` and keeps it in `reads` (a model build reads the track's, a tyre's and a driver's values for every car and compound). */
function cachedValues(reads: Reads, resolve: ModelValues['read']): ModelValues {
  // the last (setting, profile)'s keys: a builder reads a profile's keys in a run
  let lastRl: RaceLength | 'unknown' | undefined;
  let lastProfile: ProfileId | undefined;
  let lastKeys: Map<EntryKey, Known<number>> | undefined;
  return {
    read: (profile, key, rl) => {
      let byKey = lastKeys;
      if (byKey === undefined || profile !== lastProfile || rl !== lastRl) {
        let byProfile = reads.get(rl);
        if (byProfile === undefined) reads.set(rl, (byProfile = new Map()));
        byKey = byProfile.get(profile);
        if (byKey === undefined) byProfile.set(profile, (byKey = new Map()));
        lastRl = rl;
        lastProfile = profile;
        lastKeys = byKey;
      }
      let v = byKey.get(key);
      if (v === undefined) byKey.set(key, (v = resolve(profile, key, rl)));
      return v;
    },
  };
}

/** One race's values (math §12): a ref `drawRace` drew (`refs[i]` → `draw[i]`, `drawnRefs`' order) reads its draw, every other its point. */
export function drawnModelValues(points: DeepReadonly<PointValues>, refs: readonly ValueRef[], draw: Float64Array): ModelValues {
  const slots = drawSlotsOf(points, refs);
  return {
    read: (profile, key, rl) => {
      const slot = slots(profile, key, rl);
      return typeof slot === 'number' ? known(draw[slot] as number, 0) : slot;
    },
  };
}

/** Where a read of one race resolves (`drawnModelValues`): the index of its draw, else its point (or unknown). */
type DrawSlot = number | Known<number>;

/** Per point set and drawn refs, each read's slot, resolved once (a starting point's every race reads the same way). */
const DRAW_SLOTS = new WeakMap<object, WeakMap<readonly ValueRef[], ModelSlots>>();
type ModelSlots = (profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown') => DrawSlot;

function drawSlotsOf(points: DeepReadonly<PointValues>, refs: readonly ValueRef[]): ModelSlots {
  let byRefs = DRAW_SLOTS.get(points);
  if (byRefs === undefined) DRAW_SLOTS.set(points, (byRefs = new WeakMap()));
  let slots = byRefs.get(refs);
  if (slots === undefined) {
    const index = new Map<ValueRef, number>();
    refs.forEach((r, i) => index.set(r, i));
    const base = modelValuesOf(points);
    const resolved = new Map<RaceLength | 'unknown', Map<ProfileId, Map<EntryKey, DrawSlot>>>();
    let lastRl: RaceLength | 'unknown' | undefined;
    let lastProfile: ProfileId | undefined;
    let lastKeys: Map<EntryKey, DrawSlot> | undefined;
    slots = (profile, key, rl) => {
      let byKey = lastKeys;
      if (byKey === undefined || profile !== lastProfile || rl !== lastRl) {
        let byProfile = resolved.get(rl);
        if (byProfile === undefined) resolved.set(rl, (byProfile = new Map()));
        byKey = byProfile.get(profile);
        if (byKey === undefined) byProfile.set(profile, (byKey = new Map()));
        lastRl = rl;
        lastProfile = profile;
        lastKeys = byKey;
      }
      let slot = byKey.get(key);
      if (slot === undefined) byKey.set(key, (slot = index.get(refAt(profile, key, rl)) ?? base.read(profile, key, rl)));
      return slot;
    };
    byRefs.set(refs, slots);
  }
  return slots;
}

// ---------------------------------------------------------------------------------------------------------------------
// The roles

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the tyre role's key (C62c). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/** A slick's visual compound. */
export type Slick = 'soft' | 'medium' | 'hard';

const isSlick = (visual: string): visual is Slick => visual === 'soft' || visual === 'medium' || visual === 'hard';

/**
 * The actual compound each slick (soft, medium, hard) is in a session whose cars hold `sets` (cars in slot order, each
 * car's sets in the game's order; ruling Q2 a): the first set of that visual compound; none where no set is one.
 */
export function slickCompoundsOf(sets: readonly DeepReadonly<Pick<TyreSet, 'visualCompound' | 'actualCompound'>>[]): Partial<Record<Slick, ActualCompound>> {
  const out: Partial<Record<Slick, ActualCompound>> = {};
  for (const s of sets) {
    const visual = s.visualCompound;
    if (isSlick(visual) && out[visual] === undefined && s.actualCompound !== ActualCompound.unknown) out[visual] = s.actualCompound;
  }
  return out;
}

/**
 * The sets each car held as of the laps `laps` (a projection cut at a frame; simulator switch S1 Q2, ruled at S2; C43):
 * per car slot, its newest current lap's recorded `tyreSets` with the fitted set's index, as `fixed.setsNow` holds them;
 * a realism-hidden car's stay `unknown('realism')` (C8), never an older lap's (ruling S2 Q1 a). A slot below the highest
 * car with no lap: `unknown('notReceived')`; sets without one flagged fitted: the fitted index 0.
 */
export function setsAsOf(laps: DeepReadonly<readonly LapRecord[]>): NonNullable<AsOfView['fixed']['setsNow']> {
  const newest: DeepReadonly<LapRecord>[] = [];
  for (const l of currentLaps(laps as readonly LapRecord[])) {
    const had = newest[l.carId];
    if (had === undefined || l.lapNumber >= had.lapNumber) newest[l.carId] = l;
  }
  return Array.from(newest, (l): NonNullable<AsOfView['fixed']['setsNow']>[number] => {
    if (l === undefined) return unknown('notReceived');
    if (!l.tyreSets.known) return l.tyreSets;
    const sets = l.tyreSets.value;
    return known({ sets, fittedIdx: Math.max(0, sets.findIndex((s) => s.fitted)) }, l.tyreSets.at);
  });
}

/**
 * The sets the cars hold at the end of a session whose laps are `laps` (ruling Q1 d; C23): `setsAsOf` flattened, each
 * car's newest current lap's known sets, cars in slot order, each car's sets in the game's order: the list `setsNow`
 * gives at the end.
 */
export function setsAtEndOf(laps: DeepReadonly<readonly LapRecord[]>): readonly DeepReadonly<TyreSet>[] {
  return setsAsOf(laps).flatMap((s) => (s.known ? s.value.sets : []));
}

/**
 * The actual compound each slick is this session, a fact of the weekend's allocation, not a future value (ruling Q2 a;
 * group {C, D, T} fix round ruling B a; TU2 Q1 b), each slick from the first of these that shows one: `slickCompoundsOf`
 * the as-of view's sets (`fixed.setsNow`, live; in planning the qualifying's at its end, R92); else of the sets the
 * projection's current laps recorded (`setsAtEndOf`, ruling Q1 d: an as-of view of a past frame, whose `setsNow` is
 * null); else the projection's newest lap on that visual compound (a lap pairs the visual and the actual compound);
 * none where none shows one.
 */
const slickCompounds = (view: DeepReadonly<AsOfView>): Partial<Record<Slick, ActualCompound>> => {
  const out = slickCompoundsOf((view.fixed.setsNow ?? []).flatMap((sets) => (sets.known ? sets.value.sets : [])));
  const laps = view.history.laps;
  const missing = (): boolean => out.soft === undefined || out.medium === undefined || out.hard === undefined;
  if (missing()) {
    const recorded = slickCompoundsOf(setsAtEndOf(laps));
    for (const visual of ['soft', 'medium', 'hard'] as const) if (out[visual] === undefined && recorded[visual] !== undefined) out[visual] = recorded[visual];
  }
  for (let i = laps.length - 1; i >= 0 && missing(); i--) {
    const lap = laps[i];
    if (lap === undefined) continue;
    const visual = lap.visualCompound;
    if (isSlick(visual) && out[visual] === undefined && lap.actualCompound !== ActualCompound.unknown) out[visual] = lap.actualCompound;
  }
  return out;
};

/**
 * The profile each role names per car slot (C62c, R55; review A18): the track; per slot its car (`null`: no car role),
 * AI driver, human role (unassigned: `driver:defaults`) and the role driving now (its open car-driver span, else
 * `isHumanDriver` by forecast-field's `unknownDriverIsHuman`); per compound its tyre profile (soft, medium, hard by the
 * session's sets, else its laps' recorded sets, else its laps, `slickCompounds`; the inter by compound 7, the wet by 8;
 * `null` where none); the as-of view's setting. Plain (C50, C51). Unknown without profiles (C3).
 */
export function rolesOf(view: DeepReadonly<AsOfView>): Known<ModelRoles> {
  if (!view.profiles.known) return view.profiles;
  const profiles = view.profiles.value as DeepReadonly<ProfilesView>;
  const a = profiles.association;
  const { unknownDriverIsHuman } = FORECAST_FIELD_CONFIG.read(view);
  const slots = Math.max(a.car.length, a.aiDriver.length, a.humanDriver.length);
  const cars: ModelRoles['cars'] = Array.from({ length: slots }, (_, slot) => {
    const car = carId(slot);
    const carProfile = profileFor(profiles, { kind: 'car', car });
    if (carProfile === null) return null;
    const now = driverRoleNow(view as Parameters<typeof driverRoleNow>[0], car);
    return {
      car: carProfile,
      ai: profileFor(profiles, { kind: 'aiDriver', car }),
      human: profileFor(profiles, { kind: 'humanDriver', car }) ?? 'driver:defaults',
      role: isHumanDriver(now ?? undefined, unknownDriverIsHuman) ? 'human' : 'ai',
    };
  });
  const tyreOf = (compound: ActualCompound | undefined): ProfileId | null => {
    const code = compound === undefined ? undefined : CODE_OF.get(compound);
    return code === undefined ? null : profileFor(profiles, { kind: 'tyre', compound: code });
  };
  const slick = slickCompounds(view);
  const tyres: Record<NoiseCompound, ProfileId | null> = {
    soft: tyreOf(slick.soft),
    medium: tyreOf(slick.medium),
    hard: tyreOf(slick.hard),
    inter: tyreOf(ActualCompound.inter),
    wet: tyreOf(ActualCompound.wet),
  };
  return known({ track: profileFor(profiles, { kind: 'track' }) as ProfileId, cars, tyres, raceLength: view.fixed.raceLength }, 0);
}
