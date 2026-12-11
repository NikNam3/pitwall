// `lap-model` on the profiles (race model Plan 2 Task C1; design §1, §8; math §2.1 stored form): a car's lap values from
// the refined outputs (`<unit>-refined`, C43), read per role through `profileFor` (C39), and a lap through L1's one
// formula. Every refined value already carries its levels (M8: refined T = this session's T + W + E; refined C_c, p_d
// their own levels), so no level term is added here. The unit does not call these yet; Plan 3 switches it.
import { ActualCompound, known, unknown, type CarId, type EntryKey, type Known, type ModelRoles, type Ms, type NoiseCompound, type ProfileId } from '@pitwall/domain';
import { asOfNow, profileFor, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, type LapState, type LapValues, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { carRolesOf, driverProfileOf, tyreCodeOf, withTyreRole } from '../shared/race-model/roles.ts';

/** A driver role (C62c): which of a car's driver profiles a frame belongs to (`driverRoleAt`). */
export type DriverRole = 'ai' | 'human';

/** A set's own tyre values: its compound's fresh offset (fraction of T) and its warm-up on laps 1 and 2 (ms). */
export type SetValues = Pick<LapValues, 'freshOffset' | 'warmupMs'>;

/** Thrown inside `lapValuesFrom` for an unknown input; turned into its `unknown` (C3). */
class Missing {
  readonly reason: Parameters<typeof unknown>[0];
  constructor(reason: Parameters<typeof unknown>[0]) {
    this.reason = reason;
  }
}

/** The loss curve's knots as entry keys (`tyre-pace.lossCurve.<knot>`, R80). */
const LOSS_CURVE_KEYS = LOSS_CURVE_KNOTS_PCT.map((knot): EntryKey => `tyre-pace.lossCurve.${knot}`);

/**
 * Car `car`'s lap values for driver role `role` on `compound` from a source of values (`ModelValues`: the point values or
 * one race's draw) and the session's roles (simulator switch Task B; math §2.1): T (the track's `session-levels.base`),
 * the track's evolution and fuel effect, the car's offset, the role's offset, difficulty slope and race mode, and the
 * compound's fresh offset, loss curve (the game's stated loss, R80), loss scale and warm-up, each at the race's setting
 * where its entry has one (R68). `fieldLevel` is 0: refined T carries the field's levels. An inter or wet reads the
 * medium's slick values, its warm-up included (R92; Task B ruling Q7 a): the wet term adds its offset and slope. Unknown
 * when a role names no profile or a value is unknown (C3).
 */
export function lapValuesFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId, role: DriverRole, compound: NoiseCompound): Known<LapValues> {
  const c = carLapValuesFrom(m, roles, car, role);
  if (!c.known) return c;
  const t = tyreLapValuesFrom(m, roles, compound);
  if (!t.known) return t;
  return known(lapValuesOfParts(c.value, t.value), 0);
}

/** A lap's values of the car and its driver role: everything but the tyre's (`lapValuesFrom`'s car part). */
export type CarLapValues = Omit<LapValues, keyof TyreLapValues>;

/** A lap's values of the compound (`lapValuesFrom`'s tyre part). */
export type TyreLapValues = Pick<LapValues, 'freshOffset' | 'lossCurveMs' | 'lossScale' | 'warmupMs'>;

/** `fn` with a `Missing` it throws turned into its `unknown` (C3). */
function orUnknown<T>(fn: () => T): Known<T> {
  try {
    return known(fn(), 0);
  } catch (e) {
    if (e instanceof Missing) return unknown(e.reason);
    throw e;
  }
}

/** A reader of `m` at the race's setting that throws `Missing` for an unknown value. */
const valuesOf =
  (m: ModelValues, roles: DeepReadonly<ModelRoles>) =>
  (profile: ProfileId, key: EntryKey): number => {
    const v = m.read(profile, key, roles.raceLength);
    if (!v.known) throw new Missing(v.reason);
    return v.value;
  };

/**
 * `lapValuesFrom`'s car part (the race model builds it once per car): T, the track's evolution and fuel effect, the car's
 * offset, driver role `role`'s offset, difficulty slope and race mode. Unknown when a role names no profile or a value is
 * unknown (C3).
 */
export function carLapValuesFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId, role: DriverRole): Known<CarLapValues> {
  return orUnknown(() => {
    const carProfile = carRolesOf(roles, car)?.car ?? null;
    const driver = driverProfileOf(roles, car, role);
    if (carProfile === null || driver === null) throw new Missing('notApplicable');
    const value = valuesOf(m, roles);
    const track = roles.track;
    return {
      baseMs: value(track, 'session-levels.base'),
      fieldLevel: 0,
      evolution: value(track, 'track-evolution.evolution'),
      car: value(carProfile, 'car-pace.offset'),
      driver: value(driver, 'driver-pace.offset'),
      difficulty: value(driver, 'driver-pace.difficultySlope'),
      raceMode: value(driver, 'driver-pace.raceMode'),
      fuelEffectMsPerKg: value(track, 'track-evolution.fuelEffect'),
    };
  });
}

/**
 * `lapValuesFrom`'s tyre part (the race model builds it once per compound): the compound's fresh offset, loss curve (the
 * game's stated loss, R80), loss scale and warm-up; an inter or wet the medium's (R92; Task B ruling Q7 a). Unknown
 * without the compound's tyre role or a value (C3).
 */
export function tyreLapValuesFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, compound: NoiseCompound): Known<TyreLapValues> {
  return orUnknown(() => {
    if (roles.tyres[compound] === null) throw new Missing('notApplicable');
    const tyre = compound === 'inter' || compound === 'wet' ? roles.tyres.medium : roles.tyres[compound];
    if (tyre === null) throw new Missing('notApplicable');
    const value = valuesOf(m, roles);
    const lossCurveMs: number[] = [];
    for (const k of LOSS_CURVE_KEYS) lossCurveMs.push(value(tyre, k));
    return {
      freshOffset: value(tyre, 'tyre-pace.freshOffset'),
      lossCurveMs: lossCurveMs as unknown as LossCurveMs,
      lossScale: value(tyre, 'tyre-pace.lossScale'),
      warmupMs: [value(tyre, 'tyre-warmup.lap1'), value(tyre, 'tyre-warmup.lap2')],
    };
  });
}

/** One lap's values from its car part and its tyre part (`lapValuesFrom`'s), the tyre's arrays copied (each lap its own, plain). */
export function lapValuesOfParts(c: DeepReadonly<CarLapValues>, t: DeepReadonly<TyreLapValues>): LapValues {
  return {
    baseMs: c.baseMs,
    fieldLevel: c.fieldLevel,
    evolution: c.evolution,
    car: c.car,
    driver: c.driver,
    difficulty: c.difficulty,
    raceMode: c.raceMode,
    freshOffset: t.freshOffset,
    lossCurveMs: [...t.lossCurveMs] as unknown as LossCurveMs,
    lossScale: t.lossScale,
    warmupMs: [t.warmupMs[0], t.warmupMs[1]],
    fuelEffectMsPerKg: c.fuelEffectMsPerKg,
  };
}

/**
 * Car `car`'s lap values for driver role `role` on `compound` (default: its fitted compound): `lapValuesFrom` on the
 * view's point values (`pointValuesOf` of the refined outputs' `live`, at the roles `rolesOf` names, the compound's tyre
 * role the association's; C43), at this session's race-length setting.
 */
export function lapValuesOf(view: DeepReadonly<EngineView>, car: CarId, role: DriverRole, compound?: ActualCompound): Known<LapValues> {
  const profiles = view.profiles;
  if (!profiles.known) return profiles;
  const code = tyreCodeOf(compound ?? view.live.cars[car]?.tyres.actualCompound ?? ActualCompound.unknown);
  if (code === undefined) return unknown('notReceived');
  const tyre = profileFor(profiles.value, { kind: 'tyre', compound: code });
  if (tyre === null) return unknown('notApplicable');
  const asOf = asOfNow(view as EngineView);
  const roles = rolesOf(asOf);
  if (!roles.known) return roles;
  const at = withTyreRole(roles.value, code, tyre);
  const points = pointValuesOf(asOf, at.roles, 'live');
  if (!points.known) return points;
  const v = lapValuesFrom(modelValuesOf(points.value), at.roles, car, role, at.compound);
  return v.known ? known(v.value, profiles.at) : v;
}

/** L1's `lapFormulaMs` on `lapValuesOf(view, car, role)`. */
export function lapTimeOnProfiles(view: DeepReadonly<EngineView>, car: CarId, role: DriverRole, s: LapState): Known<Ms> {
  const v = lapValuesOf(view, car, role);
  if (!v.known) return v;
  return known(lapFormulaMs(v.value, s), v.at);
}

/**
 * The out-lap's tyre part outside the pit-exit stretch (design §8: the lane loss covers the stretch): the new set's
 * fresh offset (× T) over the part of the lap after `stretchEndFraction` (the stretch's end as a fraction of the lap
 * from the timing line), `(1 − f) · T · freshOffset`, plus its lap-1 warm-up whole (E10 measures it from the first
 * mini-sector boundary after pit exit, already outside the stretch; supervisor ruling Q2). For C2's stop cost.
 */
export function outLapRemainderMs(v: Pick<LapValues, 'baseMs'>, set: SetValues, stretchEndFraction: number): Ms {
  return set.warmupMs[0] + (1 - stretchEndFraction) * v.baseMs * set.freshOffset;
}
