// The one lap formula (design §1, §8; math §2.1 stored form): every estimator and consumer predicts a lap through it.
// The wet term (R92): its values are config's (`wetParamsOf`) until the wet estimators exist (E19, E20); slick values
// learn from dry laps, where w = 0 and the term is absent.
import { currentLaps, type LapRecord, type LapValues, type LossCurveMs, type Ms, type RaceStartState, type RaceStartValues, type StintRecord, type TyreType, type WetParams } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

// The lap's values and the start's live in the domain (the race model's plain types, simulator switch P1); re-exported
// here so every reader keeps importing them from the formula.
export type { LapValues, LossCurveMs, RaceStartState, RaceStartValues } from '@pitwall/domain';

/** The curve's knots in wear % (R80), in `LossCurveMs` order; the curve is 0 at 0 % with no entry (ruling Q1 a). */
export const LOSS_CURVE_KNOTS_PCT = [3, 6, 9, 12, 15, 20, 30] as const;

/**
 * The one piecewise-linear evaluation of the loss curve at `wearPct` (R80; C43: E3 and E4 read it): 0 at 0 %, linear
 * between knots, above the last knot its last segment's slope (20 → 30 %; user Q7 A).
 */
export function lossCurveAtMs(curve: LossCurveMs, wearPct: number): number {
  // The segment holding `wearPct`: from the knot before it (0 at 0 %) to the first knot at or above it; past the
  // last knot the last segment, which extends. Indexed reads only: no arrays per call (a refined pass calls it ~40k times).
  const last = LOSS_CURVE_KNOTS_PCT.length - 1;
  let i = 0;
  while (i < last && !(wearPct <= (LOSS_CURVE_KNOTS_PCT[i] as number))) i++;
  const x0 = i === 0 ? 0 : (LOSS_CURVE_KNOTS_PCT[i - 1] as number);
  const y0 = i === 0 ? 0 : (curve[i - 1] as number);
  const x1 = (LOSS_CURVE_KNOTS_PCT[i] as number);
  const y1 = (curve[i] as number);
  return y0 + ((y1 - y0) * (wearPct - x0)) / (x1 - x0);
}

/** A lap's state. `difficulty`: the lobby's AI difficulty D on AI frames only, else null. */
export type LapState = {
  progressLaps: number;
  fuelKg: number;
  setAgeLaps: number;
  wearPct: number;
  difficulty: number | null;
  race: boolean;
  /** Race lap 1 or 2 of a standing start (R82): the start term replaces warm-up on it; absent on every other lap. */
  raceStart?: RaceStartState;
  /** The track's wetness on the lap (ms; R92's wet term, simulator switch Task A); absent or 0: a dry lap. */
  wetnessMs?: number;
  /** The tyre type the lap runs on (R92); absent: slick. */
  tyreType?: TyreType;
};

/** The difficulty the difficulty term is centred on: `difficulty · (D − 90)` (math §2.1 stored form). */
const DIFFICULTY_CENTRE = 90;

type StateValues = Pick<LapValues, 'baseMs' | 'evolution' | 'freshOffset' | 'lossCurveMs' | 'lossScale' | 'warmupMs' | 'fuelEffectMsPerKg'>;

/**
 * The warm-up term by set age: age 0 (the set's first lap) → `warmupMs[0]`, age 1 → `warmupMs[1]`, later none; never on
 * race lap 1 or 2 of a standing start, where the start term replaces it (R82).
 */
const warmupMsAt = (v: StateValues, s: LapState): number =>
  s.raceStart !== undefined ? 0 : s.setAgeLaps === 0 ? v.warmupMs[0] : s.setAgeLaps === 1 ? v.warmupMs[1] : 0;

/**
 * The standing start's term (R82, math §2.1): lap 1 `lap1Ms + gridSlopeMs · (slot − 1) + driverMs` (a pit-lane starter:
 * `lap1Ms` only), lap 2 `lap2Ms`; 0 on every other lap or without start values.
 */
export function raceStartTermMs(s: LapState, start: RaceStartValues | undefined): number {
  if (s.raceStart === undefined || start === undefined) return 0;
  if (s.raceStart.lap === 2) return start.lap2Ms;
  const slot = s.raceStart.slot;
  return slot === null ? start.lap1Ms : start.lap1Ms + start.gridSlopeMs * (slot - 1) + start.driverMs;
}

/** The car's own %-terms: car, driver, difficulty on AI frames, race mode in a race; no level. */
const ownFraction = (v: LapValues, s: LapState): number =>
  v.car + v.driver + (s.difficulty === null ? 0 : v.difficulty * (s.difficulty - DIFFICULTY_CENTRE)) + (s.race ? v.raceMode : 0);

/**
 * The wet term (R92; math §2.1): a slick lap `1 · w` (its zero point, `slick-wet-1`), an inter or wet lap its dry offset
 * against medium plus its slope · w, from `wet` (`wetParamsOf`, the one owner); 0 on a slick without wetness. An inter
 * or wet lap without wet values is a bug (C3) and throws.
 */
export function wetTermMs(s: LapState, wet: WetParams | undefined): number {
  const type = s.tyreType ?? 'slick';
  const w = s.wetnessMs ?? 0;
  if (type === 'slick') return w;
  if (wet === undefined) throw new Error(`wetTermMs: a lap on ${type} needs the wet values (wetParamsOf)`);
  return wet.offsetMs[type] + wet.slopePerMs[type] * w;
}

/**
 * T · (1 + fieldLevel + evolution · progressLaps + car + driver + difficulty · (D − 90)[AI] + raceMode[race] + freshOffset)
 * + lossScale · lossCurve(wear%) + warmup(setAge) + γ · fuel; on race lap 1 or 2 of a standing start the start term
 * (`raceStartTermMs`) instead of warm-up (R82); on a wet track or on inters or wets the wet term (`wetTermMs`, R92), an
 * inter's or wet's `v` the medium's (config's offsets are against medium). A dry slick lap is the formula without it.
 */
export function lapFormulaMs(v: LapValues, s: LapState, start?: RaceStartValues, wet?: WetParams): number {
  const dry = statePartMs(v, s) + v.baseMs * (v.fieldLevel + ownFraction(v, s)) + raceStartTermMs(s, start);
  const slick = s.tyreType === undefined || s.tyreType === 'slick';
  return slick && (s.wetnessMs === undefined || s.wetnessMs === 0) ? dry : dry + wetTermMs(s, wet);
}

/** The state part R42's residual subtracts: fuel, compound, set age and wear, evolution by session progress (no car, driver or level terms). */
export function statePartMs(v: StateValues, s: LapState): number {
  return v.baseMs * (1 + v.evolution * s.progressLaps + v.freshOffset) + v.lossScale * lossCurveAtMs(v.lossCurveMs, s.wearPct) + warmupMsAt(v, s) + v.fuelEffectMsPerKg * s.fuelKg;
}

/**
 * R46: a lap's residual against its car's full learned prediction (state part, car, driver, difficulty, race mode, the
 * start term on a start lap), levels at 0.
 */
export function fullResidualMs(lapMs: number, v: LapValues, s: LapState, start?: RaceStartValues): number {
  return lapMs - (statePartMs(v, s) + v.baseMs * ownFraction(v, s) + raceStartTermMs(s, start));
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
 * The batched form of `progressLapsAt` (the same definition; a caller asking many times builds it once per pass, no
 * memo: C31): built once over `laps`, then each call answers
 * `progressLapsAt(laps, at)`: the number of current laps completed at or before `at` (binary search over their sorted
 * completion times) ÷ the field size.
 */
export function progressLapsIndex(laps: readonly DeepReadonly<LapRecord>[]): (at: Ms) => number {
  return progressLapsIndexOfCurrent(currentLaps(laps as readonly LapRecord[]));
}

/**
 * `progressLapsIndex` for a caller already holding the current laps (`currentLaps(laps)`, C25): the same definition
 * without the `currentLaps` pass (F6SUM).
 */
export function progressLapsIndexOfCurrent(current: readonly DeepReadonly<LapRecord>[]): (at: Ms) => number {
  const cars = new Set<number>();
  const times = new Float64Array(current.length);
  for (let i = 0; i < current.length; i++) {
    const l = current[i] as DeepReadonly<LapRecord>;
    cars.add(l.carId);
    times[i] = l.completedAt;
  }
  const field = cars.size;
  if (field === 0) return () => 0;
  times.sort();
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
