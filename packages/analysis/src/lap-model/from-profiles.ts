// `lap-model` on the profiles (race model Plan 2 Task C1; design §1, §8; math §2.1 stored form): a car's lap values from
// the refined outputs (`<unit>-refined`, C43), read per role through `profileFor` (C39), and a lap through L1's one
// formula. Every refined value already carries its levels (M8: refined T = this session's T + W + E; refined C_c, p_d
// their own levels), so no level term is added here. The unit does not call these yet; Plan 3 switches it.
import {
  actualCompoundFromCode,
  ActualCompound,
  known,
  unknown,
  valueAt,
  type CarId,
  type EntryKey,
  type Known,
  type ModelRoles,
  type Ms,
  type NoiseCompound,
  type ProfileId,
  type ProfileRole,
  type ProfilesView,
  type ProfileValue,
  type RaceLength,
} from '@pitwall/domain';
import { profileFor, type CalculatorId, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { CAR_PACE_REFINED } from '../car-pace/refined.ts';
import { DRIVER_PACE_REFINED } from '../driver-pace/refined.ts';
import { SESSION_LEVELS_REFINED } from '../session-levels/refined.ts';
import type { RefinedValues } from '../shared/entries/refined.ts';
import type { ModelValues } from '../shared/model-values/index.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, type LapState, type LapValues, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { TRACK_EVOLUTION_REFINED } from '../track-evolution/refined.ts';
import { TYRE_PACE_REFINED } from '../tyre-pace/refined.ts';
import { TYRE_WARMUP_REFINED } from '../tyre-warmup/refined.ts';

/** A driver role (C62c): which of a car's driver profiles a frame belongs to (`driverRoleAt`). */
export type DriverRole = 'ai' | 'human';

/** A set's own tyre values: its compound's fresh offset (fraction of T) and its warm-up on laps 1 and 2 (ms). */
export type SetValues = Pick<LapValues, 'freshOffset' | 'warmupMs'>;

/** The profile an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the tyre role's key (C62c). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/** Thrown inside `lapValuesOf` for an unknown input; turned into its `unknown` (C3). */
class Missing {
  readonly reason: Parameters<typeof unknown>[0];
  constructor(reason: Parameters<typeof unknown>[0]) {
    this.reason = reason;
  }
}

type Refined = DeepReadonly<RefinedValues>['byProfile'];

/** A refined output's values by profile; `Missing` when the output is absent or unknown. */
function refinedOf(view: DeepReadonly<EngineView>, id: CalculatorId): Refined {
  const out = view.outputs.get(id) as Known<DeepReadonly<RefinedValues>> | undefined;
  if (out === undefined) throw new Missing('notApplicable');
  if (!out.known) throw new Missing(out.reason);
  return out.value.byProfile;
}

/** Profile `profile`'s refined value of `key` at setting `rl` (`valueAt`: 'unknown' → the pooled key). */
function valueOf(refined: Refined, profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): number {
  const values = Object.hasOwn(refined, profile) ? refined[profile] : undefined;
  if (values === undefined) throw new Missing('notApplicable');
  const v = valueAt(values as Readonly<Record<EntryKey, ProfileValue>>, key, rl).value;
  if (!v.known) throw new Missing(v.reason);
  return v.value;
}

/**
 * Profile `profile`'s loss curve (`tyre-pace.lossCurve.<knot>`, R80): the game's stated loss, without the race-length
 * condition, so the pooled keys (supervisor ruling Q2 a).
 */
function lossCurveOf(refined: Refined, profile: ProfileId): LossCurveMs {
  const at = (knot: number): number => valueOf(refined, profile, `tyre-pace.lossCurve.${knot}`, 'unknown');
  const [x3, x6, x9, x12, x15, x20, x30] = LOSS_CURVE_KNOTS_PCT;
  return [at(x3), at(x6), at(x9), at(x12), at(x15), at(x20), at(x30)];
}

/** The profile a role names; `Missing` when none (an unassigned human reads `driver:defaults`, C62c). */
function roleProfile(profiles: DeepReadonly<ProfilesView>, role: ProfileRole): ProfileId {
  const p = profileFor(profiles, role);
  if (p !== null) return p;
  if (role.kind === 'humanDriver') return DRIVER_DEFAULTS;
  throw new Missing('notApplicable');
}

/**
 * Car `car`'s lap values for driver role `role` on `compound` (default: its fitted compound), from the refined outputs
 * of `session-levels`, `car-pace`, `driver-pace`, `tyre-pace`, `tyre-warmup` and `track-evolution`, at this session's
 * race-length setting (`valueAt`; 'unknown' reads the pooled keys). `fieldLevel` is 0: refined T carries the field's
 * levels. The difficulty coefficient is the driver's own full slope (`driver-pace.difficultySlope`, δ_diff its parent).
 */
export function lapValuesOf(view: DeepReadonly<EngineView>, car: CarId, role: DriverRole, compound?: ActualCompound): Known<LapValues> {
  const profiles = view.profiles;
  if (!profiles.known) return profiles;
  try {
    const rl = view.live.session.settings.raceLength;
    const fitted = compound ?? view.live.cars[car]?.tyres.actualCompound ?? ActualCompound.unknown;
    const code = CODE_OF.get(fitted);
    if (code === undefined) throw new Missing('notReceived');
    const track = roleProfile(profiles.value, { kind: 'track' });
    const carProfile = roleProfile(profiles.value, { kind: 'car', car });
    const driver = roleProfile(profiles.value, role === 'ai' ? { kind: 'aiDriver', car } : { kind: 'humanDriver', car });
    const tyre = roleProfile(profiles.value, { kind: 'tyre', compound: code });

    const levels = refinedOf(view, SESSION_LEVELS_REFINED);
    const cars = refinedOf(view, CAR_PACE_REFINED);
    const drivers = refinedOf(view, DRIVER_PACE_REFINED);
    const tyrePace = refinedOf(view, TYRE_PACE_REFINED);
    const warmup = refinedOf(view, TYRE_WARMUP_REFINED);
    const evolution = refinedOf(view, TRACK_EVOLUTION_REFINED);

    return known(
      {
        baseMs: valueOf(levels, track, 'session-levels.base', 'unknown'),
        fieldLevel: 0,
        evolution: valueOf(evolution, track, 'track-evolution.evolution', rl),
        car: valueOf(cars, carProfile, 'car-pace.offset', 'unknown'),
        driver: valueOf(drivers, driver, 'driver-pace.offset', 'unknown'),
        difficulty: valueOf(drivers, driver, 'driver-pace.difficultySlope', 'unknown'),
        raceMode: valueOf(drivers, driver, 'driver-pace.raceMode', rl),
        freshOffset: valueOf(tyrePace, tyre, 'tyre-pace.freshOffset', 'unknown'),
        lossCurveMs: lossCurveOf(tyrePace, tyre),
        lossScale: valueOf(tyrePace, tyre, 'tyre-pace.lossScale', rl),
        warmupMs: [valueOf(warmup, tyre, 'tyre-warmup.lap1', 'unknown'), valueOf(warmup, tyre, 'tyre-warmup.lap2', 'unknown')],
        fuelEffectMsPerKg: valueOf(evolution, track, 'track-evolution.fuelEffect', rl),
      },
      profiles.at,
    );
  } catch (e) {
    if (e instanceof Missing) return unknown(e.reason);
    throw e;
  }
}

/**
 * Car `car`'s lap values for driver role `role` on `compound` from a source of values (`ModelValues`: the point values or
 * one race's draw) and the session's roles (simulator switch Task B); an inter or wet: the medium's slick values (R92).
 * Type-only stub of the test phase.
 */
export declare function lapValuesFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId, role: DriverRole, compound: NoiseCompound): Known<LapValues>;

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
