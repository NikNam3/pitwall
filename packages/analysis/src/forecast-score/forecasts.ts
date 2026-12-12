// `forecast-score`'s forecast cases (SP4.3a spec 7.1; plan Task 19): per leader lap L and horizon h, per car, what the
// plain forecast from the leader's crossing of lap L is scored against at lap L + h, beside the "gaps stay" baseline.
import type { CarId, FrameNumber, LapRecord, Ms, Policy, SessionTime, StartingPoint } from '@pitwall/domain';
import type { DeepReadonly, Projection } from '@pitwall/engine/readers';
import { hasCompoundValues } from '../race-forecast/index.ts';
import { rivalCompounds, rivalPlainPolicy } from '../race-monte-carlo/rivals.ts';
import { FORECAST_SCORE_CONFIG } from './config.ts';
import { raceLaps } from './laps.ts';

/** The horizons the report has a table for (spec 7.1). */
export type Horizon = 1 | 3 | 5 | 10;

/** Every horizon a report may hold, ascending. */
export const HORIZONS: readonly Horizon[] = [1, 3, 5, 10];

/**
 * One car's forecast case. `lap`: the leader lap L the forecast starts from; `predictFrame`: the frame of the leader's
 * lap-L record (`positionAtEnd` 1), `predictAt` its race-clock time; `targetLap` = L + `horizon`, the car's own lap
 * number. Actual values from the car's confirmed record of `targetLap` (C25): `actualLapTimeMs`, `actualPosition`
 * (`positionAtEnd`). `baselinePosition`: the "gaps stay as they are" forecast, the car's `positionAtEnd` of lap L.
 * `basis`: `wear` when the car's lap-L record has its wear known (`wearAtEndPct`), else `age` (C8: tyre age times the
 * car's wear rate).
 */
export type ForecastCase = {
  lap: number;
  horizon: Horizon;
  carId: CarId;
  basis: 'wear' | 'age';
  predictFrame: FrameNumber;
  predictAt: SessionTime;
  targetLap: number;
  actualLapTimeMs: Ms;
  actualPosition: number;
  baselinePosition: number;
};

/** Whether every corner's wear of the lap's end is known. */
const wearKnown = (l: DeepReadonly<LapRecord>): boolean => {
  const w = l.wearAtEndPct;
  return w.fl.known && w.fr.known && w.rl.known && w.rr.known;
};

/**
 * The forecast cases of `history`: for every leader lap L that has a confirmed record of the leader, every horizon h
 * with lap L + h completed (a confirmed record) by the car. Dry laps only: a case whose laps L to L + h hold a lap on
 * inter or wet tyres, or a weather crossover (a stop from slicks to inter or wet tyres, or back), is no case. Green
 * horizons only: a case whose laps L + 1 to L + h of the car hold a lap with an SC or VSC share is no case (F1). No own
 * stop in the horizon: a case whose laps L + 1 to L + h hold the car's own in-lap or out-lap is no case, and no case
 * starts before leader lap `minPredictLap` (SP4.3b Task 11e; U9 Q1 A).
 */
export function forecastCases(
  history: Projection,
  horizons: readonly Horizon[],
  minPredictLap: number = FORECAST_SCORE_CONFIG.defaults.minPredictLap,
): ForecastCase[] {
  const race = raceLaps(history);
  const leaders: DeepReadonly<LapRecord>[] = [];
  for (let car = 0; car < race.cars; car++) for (const l of race.lapsOf(car)) if (l.positionAtEnd === 1) leaders[l.lapNumber] = l;
  const cases: ForecastCase[] = [];
  for (const leader of leaders) {
    if (leader === undefined) continue;
    const lap = leader.lapNumber;
    if (lap < minPredictLap) continue;
    for (const horizon of horizons) {
      for (let car = 0; car < race.cars; car++) {
        const start = race.lap(car, lap);
        const target = race.lap(car, lap + horizon);
        if (start === undefined || target === undefined || !race.dry(car, lap, lap + horizon)) continue;
        // F1 (SP4.3b spec 4.2): a horizon lap under an SC or VSC is no case; the start lap L is no horizon lap.
        if (race.neutralised(car, lap + 1, lap + horizon)) continue;
        // Task 11e: the car's own real stop is not in its predicted policy; stop timing is scored by the experiments.
        if (race.ownStopLap(car, lap + 1, lap + horizon)) continue;
        cases.push({
          lap,
          horizon,
          carId: car as CarId,
          basis: wearKnown(start) ? 'wear' : 'age',
          predictFrame: leader.frame,
          predictAt: leader.completedAt,
          targetLap: lap + horizon,
          actualLapTimeMs: target.lapTimeMs,
          actualPosition: target.positionAtEnd,
          baselinePosition: start.positionAtEnd,
        });
      }
    }
  }
  return cases;
}

/**
 * The policies of a scored forecast from the starting point `start` (plan review P7; SP4.3c O9): every car slot follows
 * its plain policy, `race-monte-carlo`'s one rival policy (`rivalPlainPolicy`), under no world: the scored cases are dry.
 */
export function forecastPolicies(start: StartingPoint): Policy[] {
  return Array.from({ length: start.cars }, (_, k): Policy => rivalPlainPolicy(start, k, null));
}

/**
 * Whether a forecast from `start` needs values of a tyre type the race model holds none of for a car (no tyre role names
 * it yet; the user's ruling 2026-12-12, answer (a); C3): a car the forecast models as a rival (`rival`) may fit one
 * (`rivalCompounds`, the check the jobs make), or another modelled car's policy (`policies`) stops onto one before the
 * flag. Such a case is `unknown('notReceived')`: left out of the score, never forecast with the stop dropped.
 */
export function needsMissingValues(start: StartingPoint, policies: readonly Policy[], rival: (k: number) => boolean): boolean {
  const model = start.model;
  for (let k = 0; k < start.cars; k++) {
    if (rival(k)) {
      if (rivalCompounds(start, k).some((c) => !hasCompoundValues(model, k, c))) return true;
    } else if (model?.cars[k] != null && (policies[k]?.stops ?? []).some((s) => s.lap < start.lapsTotal && !hasCompoundValues(model, k, s.compound))) return true;
  }
  return false;
}
