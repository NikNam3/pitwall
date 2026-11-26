// The closure check's model on learned values (race model Plan 2 Task X1; the `profiles closure` CLI): a stored
// session's lap values and stop costs from values the chain learned on the other rounds, through their one owners
// (C43): C1's `lapValuesOf` and C2's `stopCostCalculator`, each handed a view that holds only what they read — the
// session's association as the profiles view, its race-length setting, the learned values as every refined output
// (each unit reads its own keys), and for C2 the stopping car's driver role as its one open car-driver span. The learned
// values carry no level (no session's observation enters them), so a residual holds this session's levels and the
// field residual cancels them (`closure`). A diagnostic: stores and publishes nothing (C47).
import { carDriverSpans, known, type ActualCompound, type CarId, type EntryKey, type Known, type ProfileId, type ProfileValue, type StopCost } from '@pitwall/domain';
import type { DeepReadonly, EngineView, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { CAR_PACE_REFINED } from '../../car-pace/refined.ts';
import { DRIVER_PACE_REFINED } from '../../driver-pace/refined.ts';
import { lapValuesOf } from '../../lap-model/from-profiles.ts';
import { PIT_LOSS_REFINED } from '../../pit-loss/refined.ts';
import { PIT_STOP_REFINED } from '../../pit-stop/refined.ts';
import { SESSION_LEVELS_REFINED } from '../../session-levels/refined.ts';
import { stopCostCalculator } from '../../stop-cost/index.ts';
import { TRACK_EVOLUTION_REFINED } from '../../track-evolution/refined.ts';
import { TYRE_PACE_REFINED } from '../../tyre-pace/refined.ts';
import { TYRE_WARMUP_REFINED } from '../../tyre-warmup/refined.ts';
import type { LapValues } from '../lap-formula/index.ts';
import type { StopCondition } from '../slices/conditions.ts';
import type { DriverRole } from '../slices/driven.ts';

/** The refined outputs C1 and C2 read. */
const REFINED = [SESSION_LEVELS_REFINED, CAR_PACE_REFINED, DRIVER_PACE_REFINED, TYRE_PACE_REFINED, TYRE_WARMUP_REFINED, TRACK_EVOLUTION_REFINED, PIT_LOSS_REFINED, PIT_STOP_REFINED];

/** The profile an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** The closure's model of one session: `values` and `stop` as `closure` takes them. */
export type ClosureModel = {
  values: (car: CarId, role: DriverRole, compound: ActualCompound) => Known<LapValues>;
  stop: (car: CarId, condition: StopCondition, role: DriverRole) => Known<StopCost>;
};

/**
 * The closure's model of `slice` on the values `read` gives (learned on the other rounds, else declared): every key of
 * `keys` (every declared entry, per-setting keys included) of every profile the session's association names, and
 * `driver:defaults`.
 */
export function learnedModel(slice: DeepReadonly<SessionSlice>, read: ReadValue, keys: readonly EntryKey[]): ClosureModel {
  const a = slice.association;
  const ids = new Set<ProfileId>([DRIVER_DEFAULTS]);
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
  return {
    values: (car, role, compound) => lapValuesOf(viewOf(car, null), car, role, compound),
    stop: (car, condition, role) => {
      const costs = stopCostCalculator.compute(viewOf(car, role) as EngineView);
      if (!costs.known) return costs;
      return known(costs.value[car]?.[condition] as StopCost, costs.at);
    },
  };
}
