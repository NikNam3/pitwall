// The one lap formula (design §1, §8; math §2.1 stored form): every estimator and consumer predicts a lap through it.
// Wet terms are absent: wet values are deferred (R31) and slick values learn from dry laps, where w = 0.
import { currentLaps, type LapRecord, type Ms, type StintRecord } from '@pitwall/domain';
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
  /** The game's stated tyre loss of the compound at each knot (ms; `tyre-pace.lossCurve.<knot>`, R80, math §3.2). */
  lossCurveMs: LossCurveMs;
  /** The learned scale on the game's stated loss (`tyre-pace.lossScale`, R80), at the session's race-length setting. */
  lossScale: number;
  warmupMs: readonly [number, number];
  fuelEffectMsPerKg: number;
};

/** The game's stated loss at the knots 3, 6, 9, 12, 15, 20, 30 % wear (ms; R80); the curve is 0 at 0 %. */
export type LossCurveMs = readonly [number, number, number, number, number, number, number];

/**
 * The one piecewise-linear evaluation of the loss curve at `wearPct` (R80; C43: E3 and E4 read it): 0 at 0 %, linear
 * between knots, above the last knot its last segment's slope (20 → 30 %; user Q7 A). Type-only stub (test phase C1R80).
 */
export declare function lossCurveAtMs(curve: LossCurveMs, wearPct: number): number;

/** A lap's state. `difficulty`: the lobby's AI difficulty D on AI frames only, else null. */
export type LapState = { progressLaps: number; fuelKg: number; setAgeLaps: number; wearPct: number; difficulty: number | null; race: boolean };

/** The difficulty the difficulty term is centred on: `difficulty · (D − 90)` (math §2.1 stored form). */
const DIFFICULTY_CENTRE = 90;

type StateValues = Pick<LapValues, 'baseMs' | 'evolution' | 'freshOffset' | 'lossCurveMs' | 'lossScale' | 'warmupMs' | 'fuelEffectMsPerKg'>;

/** The warm-up term by set age: age 0 (the set's first lap) → `warmupMs[0]`, age 1 → `warmupMs[1]`, later none. */
const warmupMsAt = (v: StateValues, setAgeLaps: number): number => (setAgeLaps === 0 ? v.warmupMs[0] : setAgeLaps === 1 ? v.warmupMs[1] : 0);

/** The car's own %-terms: car, driver, difficulty on AI frames, race mode in a race; no level. */
const ownFraction = (v: LapValues, s: LapState): number =>
  v.car + v.driver + (s.difficulty === null ? 0 : v.difficulty * (s.difficulty - DIFFICULTY_CENTRE)) + (s.race ? v.raceMode : 0);

/**
 * T · (1 + fieldLevel + evolution · progressLaps + car + driver + difficulty · (D − 90)[AI] + raceMode[race] + freshOffset)
 * + lossPerPct · wear% + warmup(setAge) + γ · fuel.
 */
export function lapFormulaMs(v: LapValues, s: LapState): number {
  return statePartMs(v, s) + v.baseMs * (v.fieldLevel + ownFraction(v, s));
}

/** The state part R42's residual subtracts: fuel, compound, set age and wear, evolution by session progress (no car, driver or level terms). */
export function statePartMs(v: StateValues, s: LapState): number {
  return v.baseMs * (1 + v.evolution * s.progressLaps + v.freshOffset) + v.lossPerPctMs * s.wearPct + warmupMsAt(v, s.setAgeLaps) + v.fuelEffectMsPerKg * s.fuelKg;
}

/** R46: a lap's residual against its car's full learned prediction (state part, car, driver, difficulty, race mode), levels at 0. */
export function fullResidualMs(lapMs: number, v: LapValues, s: LapState): number {
  return lapMs - (statePartMs(v, s) + v.baseMs * ownFraction(v, s));
}

/**
 * Session progress (R48): the field's mean completed laps at the lap's start (in a race the lap number); a pause adds
 * none. The field = every car with a lap record in `laps` (current versions, C25); a lap completed at `at` counts.
 */
export function progressLapsAt(laps: readonly DeepReadonly<LapRecord>[], at: Ms): number {
  const completed = new Map<number, number>();
  for (const l of currentLaps(laps as readonly LapRecord[])) {
    const done = completed.get(l.carId) ?? 0;
    completed.set(l.carId, l.completedAt <= at ? done + 1 : done);
  }
  if (completed.size === 0) return 0;
  let sum = 0;
  for (const n of completed.values()) sum += n;
  return sum / completed.size;
}

/**
 * The one warm-up window (design §8, math §3.2; review F8): a set's laps 1 and 2 and every out-lap. The set is the car's
 * stint holding the lap; a lap after the car's last recorded stint belongs to the running set, which began on the lap
 * after that stint's last (on lap 1 with no stint recorded).
 */
export function warmupWindow(lap: DeepReadonly<LapRecord>, stints: readonly DeepReadonly<StintRecord>[]): boolean {
  if (lap.outLap) return true;
  let firstLap = 1;
  for (const s of stints) {
    if (s.carId !== lap.carId) continue;
    if (s.firstLap <= lap.lapNumber && lap.lapNumber <= s.lastLap) return lap.lapNumber - s.firstLap < 2;
    if (s.lastLap < lap.lapNumber && s.lastLap + 1 > firstLap) firstLap = s.lastLap + 1;
  }
  return lap.lapNumber - firstLap < 2;
}
