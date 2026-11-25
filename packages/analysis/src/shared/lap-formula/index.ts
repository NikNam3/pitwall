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
  lossPerPctMs: number;
  warmupMs: readonly [number, number];
  fuelEffectMsPerKg: number;
};

/** A lap's state. `difficulty`: the lobby's AI difficulty D on AI frames only, else null. */
export type LapState = { progressLaps: number; fuelKg: number; setAgeLaps: number; wearPct: number; difficulty: number | null; race: boolean };

/** The difficulty the difficulty term is centred on: `difficulty · (D − 90)` (math §2.1 stored form). */
const DIFFICULTY_CENTRE = 90;

type StateValues = Pick<LapValues, 'baseMs' | 'evolution' | 'freshOffset' | 'lossPerPctMs' | 'warmupMs' | 'fuelEffectMsPerKg'>;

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
  return indexOf(laps)(at);
}

/**
 * `progressLapsIndex(laps)`, built once per list as it stands: a pure memo, keyed by the list and checked against its
 * length and last entry (a projected list only grows; a rebuild makes a new one, C28), so it answers exactly what a
 * fresh build does. It holds no state of its own beyond that result (C31).
 */
const built = new WeakMap<readonly unknown[], { length: number; last: unknown; index: (at: Ms) => number }>();
const indexOf = (laps: readonly DeepReadonly<LapRecord>[]): ((at: Ms) => number) => {
  const memo = built.get(laps);
  if (memo !== undefined && memo.length === laps.length && memo.last === laps.at(-1)) return memo.index;
  const index = progressLapsIndex(laps);
  built.set(laps, { length: laps.length, last: laps.at(-1), index });
  return index;
};

/**
 * The batched form of `progressLapsAt` (the same definition): built once over `laps`, then each call answers
 * `progressLapsAt(laps, at)`: the number of current laps completed at or before `at` (binary search over their sorted
 * completion times) ÷ the field size.
 */
export function progressLapsIndex(laps: readonly DeepReadonly<LapRecord>[]): (at: Ms) => number {
  const current = currentLaps(laps as readonly LapRecord[]);
  const field = new Set(current.map((l) => l.carId)).size;
  if (field === 0) return () => 0;
  const times = current.map((l) => l.completedAt).sort((a, b) => a - b);
  return (at) => {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((times[mid] as number) <= at) lo = mid + 1;
      else hi = mid;
    }
    return lo / field;
  };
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
