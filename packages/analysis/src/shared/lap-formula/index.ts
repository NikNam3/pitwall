// The one lap formula (design §1, §8; math §2.1 stored form): every estimator and consumer predicts a lap through it.
// Wet terms are absent: wet values are deferred (R31) and slick values learn from dry laps, where w = 0.
import type { LapRecord, Ms, StintRecord } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

/** A lap's learned values; %-offsets as fractions of T (`baseMs`). */
export type LapValues = {
  baseMs: number;
  fieldLevel: number;
  evolution: number;
  car: number;
  driver: number;
  difficulty: number;
  raceMode: number;
  freshOffset: number;
  lossPerPctMs: number;
  warmupMs: readonly [number, number];
  fuelEffectMsPerKg: number;
};

/** A lap's state. `difficulty`: the lobby's AI difficulty D on AI frames only, else null. */
export type LapState = { progressLaps: number; fuelKg: number; setAgeLaps: number; wearPct: number; difficulty: number | null; race: boolean };

/**
 * T · (1 + fieldLevel + evolution · progressLaps + car + driver + difficulty · (D − 90)[AI] + raceMode[race] + freshOffset)
 * + lossPerPct · wear% + warmup(setAge) + γ · fuel.
 */
export function lapFormulaMs(_v: LapValues, _s: LapState): number {
  throw new Error('L1');
}

/** The state part R42's residual subtracts: fuel, compound, set age and wear, evolution by session progress (no car, driver or level terms). */
export function statePartMs(_v: Pick<LapValues, 'baseMs' | 'evolution' | 'freshOffset' | 'lossPerPctMs' | 'warmupMs' | 'fuelEffectMsPerKg'>, _s: LapState): number {
  throw new Error('L1');
}

/** R46: a lap's residual against its car's full learned prediction (state part, car, driver, difficulty, race mode), levels at 0. */
export function fullResidualMs(_lapMs: number, _v: LapValues, _s: LapState): number {
  throw new Error('L1');
}

/** Session progress (R48): the field's mean completed laps at the lap's start (in a race the lap number); a pause adds none. */
export function progressLapsAt(_laps: readonly DeepReadonly<LapRecord>[], _at: Ms): number {
  throw new Error('L1');
}

/** The one warm-up window (design §8, math §3.2; review F8): a set's laps 1 and 2 and every out-lap. */
export function warmupWindow(_lap: DeepReadonly<LapRecord>, _stints: readonly DeepReadonly<StintRecord>[]): boolean {
  throw new Error('L1');
}
