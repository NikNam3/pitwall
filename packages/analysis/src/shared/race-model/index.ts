// The race model's one builder (simulator switch Task B; math §2.1–§2.8, §12; R82, R83, R87, R90–R93; C43, C50, C51):
// `raceModelOf` turns a source of values (`ModelValues`: the point values, or one race's chained draw over them) and the
// session's roles into the plain `RaceModel` the simulators read, per car and compound availability (review A8), each
// value through its unit's builder; the one owner of the stint limit (`lapsToLimitFrom`, review B8).
import { carId, known, NOISE_COMPOUNDS, type CarModel, type Corners, type Known, type ModelContext, type ModelRoles, type NoiseCompound, type RaceModel } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import { imperfectionFrom } from '../../driver-noise/from-profiles.ts';
import { burnFrom } from '../../fuel/from-profiles.ts';
import { carLapValuesFrom, lapValuesOfParts, tyreLapValuesFrom, type TyreLapValues } from '../../lap-model/from-profiles.ts';
import { hazardTableFrom } from '../../race-hazard/from-profiles.ts';
import { neutralisedFrom } from '../../race-hazard/neutralised.ts';
import { passDifficultyFrom, passLevelFrom } from '../../race-interaction/from-profiles.ts';
import { raceStartFrom } from '../../race-start/from-profiles.ts';
import { stopCostsFrom, stopValuesOf } from '../../stop-cost/index.ts';
import { driverWearFactorFrom, tyreWearFrom, wearOfParts, type TyreWear } from '../../tyre-model/from-profiles.ts';
import type { ModelValues } from '../model-values/index.ts';

/** Every corner at 1: a set before it has worn (R90). */
const EVEN: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };

/**
 * Laps until the worst corner of a set of `compound` on car `car` reaches `ctx.limitPct` (R90; review B8): each corner's
 * rate the model's mean rate × the corner's share (`model.cars[car].cornerShare[compound]`), from `wearNowPct`, the
 * set's mean wear now (its worst corner at mean × share; Task B ruling Q6 a); never below 0. `NaN` when the model holds no
 * wear of the compound for the car (C3: the caller offers it no stint); `Infinity` for a set that does not wear.
 */
export function lapsToLimitFrom(model: DeepReadonly<RaceModel>, ctx: DeepReadonly<ModelContext>, car: number, compound: NoiseCompound, wearNowPct: number): number {
  const c = model.cars[car];
  const wear = c?.wear[compound];
  if (c === null || c === undefined || wear === null || wear === undefined) return Number.NaN;
  const s = c.cornerShare[compound];
  const worst = Math.max(s.fl, s.fr, s.rl, s.rr);
  const rate = wear.ratePct * worst;
  if (!(rate > 0)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (ctx.limitPct - wearNowPct * worst) / rate);
}

/** Each compound's lap and wear parts, the same for every car (`null` where unknown). */
type CompoundParts = { lap: Record<NoiseCompound, TyreLapValues | null>; wear: Record<NoiseCompound, TyreWear | null> };

/** A `Known`'s value, `null` when unknown. */
const valueOr = <T>(k: Known<T>): T | null => (k.known ? k.value : null);

/**
 * Car slot `slot`'s model (math §2.1–§2.7): per compound its lap values and wear (`null` where unknown: never offered,
 * review A8), its corner shares and grid slot from the context, its start, burn, imperfection, racecraft and stops for
 * the role driving now; `null` when no car role names the slot or a per-car value is unknown (C3).
 */
function carModelOf(m: ModelValues, roles: DeepReadonly<ModelRoles>, ctx: DeepReadonly<ModelContext>, tyres: CompoundParts, slot: number): CarModel | null {
  const c = roles.cars[slot];
  if (c === null || c === undefined) return null;
  const car = carId(slot);
  const start = raceStartFrom(m, roles, car);
  const burn = burnFrom(m, roles, car);
  const imperfection = imperfectionFrom(m, roles, car);
  const pass = passLevelFrom(m, roles, car);
  if (!start.known || !burn.known || !imperfection.known || !pass.known) return null;
  const costs = stopCostsFrom(m, roles, car);
  const stop = { green: stopValuesOf(costs.green), vsc: stopValuesOf(costs.vsc), sc: stopValuesOf(costs.sc) };
  if (stop.green === null || stop.vsc === null || stop.sc === null) return null;
  const lap = {} as CarModel['lap'];
  const wear = {} as CarModel['wear'];
  const cornerShare = {} as CarModel['cornerShare'];
  const shares = ctx.cornerShare[slot];
  // `lapValuesFrom` and `wearRateFrom`, each from its car part (here) and its compound part (once per race)
  const carLap = valueOr(carLapValuesFrom(m, roles, car, c.role));
  const driverWear = valueOr(driverWearFactorFrom(m, roles, car));
  for (const compound of NOISE_COMPOUNDS) {
    const tyreLap = tyres.lap[compound];
    const tyreWear = tyres.wear[compound];
    lap[compound] = carLap === null || tyreLap === null ? null : lapValuesOfParts(carLap, tyreLap);
    wear[compound] = driverWear === null || tyreWear === null ? null : wearOfParts(tyreWear, driverWear);
    const s = shares?.[compound] ?? EVEN;
    cornerShare[compound] = { fl: s.fl, fr: s.fr, rl: s.rl, rr: s.rr };
  }
  return {
    role: c.role,
    lap,
    start: start.value,
    slot: ctx.slots[slot] ?? null,
    wear,
    cornerShare,
    burn: burn.value,
    imperfection: imperfection.value,
    racecraft: pass.value.racecraft,
    stop: { green: stop.green, vsc: stop.vsc, sc: stop.sc },
  };
}

/**
 * The race model from `m` and `roles` (C43: point and drawn alike, every value through its unit's builder): per car slot
 * its model (`null`: no car role, or a per-car value unknown), the neutralised lap's values, the track's pass difficulty,
 * the hazard table, the AI difficulty and the wet values from the context. Unknown only when a race-level value is
 * (review A8; C3). Plain (C50, C51).
 */
export function raceModelOf(m: ModelValues, roles: DeepReadonly<ModelRoles>, ctx: DeepReadonly<ModelContext>): Known<RaceModel> {
  const neutralised = neutralisedFrom(m, roles);
  if (!neutralised.known) return neutralised;
  const passDifficulty = passDifficultyFrom(m, roles);
  if (!passDifficulty.known) return passDifficulty;
  const hazard = hazardTableFrom(m, roles, ctx);
  if (!hazard.known) return hazard;
  const tyres: CompoundParts = { lap: {} as CompoundParts['lap'], wear: {} as CompoundParts['wear'] };
  for (const compound of NOISE_COMPOUNDS) {
    tyres.lap[compound] = valueOr(tyreLapValuesFrom(m, roles, compound));
    tyres.wear[compound] = valueOr(tyreWearFrom(m, roles, ctx, compound));
  }
  const cars = roles.cars.map((_, slot) => carModelOf(m, roles, ctx, tyres, slot));
  const wet = { slopePerMs: { ...ctx.wet.slopePerMs }, offsetMs: { ...ctx.wet.offsetMs } };
  return known({ cars, neutralised: neutralised.value, passDifficulty: passDifficulty.value, hazard: hazard.value, difficulty: ctx.difficulty, wet }, 0);
}
