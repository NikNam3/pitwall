// The plain forecast's lap time at horizon 1 (SP4.3a final review F7): on real races the h1 lap-time error was 5–11 s
// a lap (Texas 5.5 s with bias +3.0 s, Singapore 8.6 s, Zandvoort 11.4 s with bias −10.2 s) while the positions were
// close. A forecast one lap ahead on a green, dry lap with no stop must land within the lap's own noise.
//
// The reproduction is a generator race whose truth is known: the defaults' 20 cars and their stops (laps 18 to 22,
// medium to hard), every car an AI car with lap scatter σ = 200 ms and no mistakes, 30 laps, no safety car, dry. The
// cases scored are the h = 1 lap-time cases of the job's report whose start lap L and target lap L + 1 are green racing
// laps of that car: lap L ≥ 3, neither lap an in lap or an out lap, no SC or VSC share. Each is scored against the car's
// own confirmed lap L + 1. (F7's cause, a stop on a lap the car did not stop on, is guarded by own-predicted-stop.test.)
//
// Ported in the simulator switch (user, 2026-12-14): the forecast now runs on the run snapshot's profile values, so its
// accuracy against the generator is the profiles' quality, which the Euler scoring run measures on real races; the
// former bound (mean absolute error under 3 σ) is no unit test any more. What stays: the cases are there, scored right.
import { addLaps, emptyCurrentLaps, type LapRecord, type ScoreCase } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/forecast-score/job.ts';
import { GENERATOR_DEFAULTS, type GeneratorParams } from '../../../../test-support/race-generator/index.ts';
import { generated, inputAt } from './support.ts';

/** The generator's lap scatter of every car (ms). */
const SIGMA_MS = 200;

/** The defaults' field and stops, every car an AI car with σ 200 ms and no mistakes, 30 laps. */
const PARAMS: GeneratorParams = {
  ...GENERATOR_DEFAULTS,
  laps: 30,
  field: GENERATOR_DEFAULTS.field.map((car) => ({ ...car, human: false, sigmaMs: SIGMA_MS, rho: 0.3, mistakeRate: 0 })),
};

describe('forecast-score: the plain forecast one lap ahead (F7)', () => {
  it('on green dry laps with no stop, every h1 lap-time case is scored against the car\'s own next lap', () => {
    const input = inputAt(generated(PARAMS, 2));
    const report = run(input, createRng(0));

    const laps = addLaps(emptyCurrentLaps(), input.history.laps as readonly LapRecord[]);
    const lapOf = (car: number, n: number): LapRecord | undefined => laps[car]?.[n];
    /** A green racing lap of the car: no in lap, no out lap, no SC or VSC share. */
    const racing = (l: LapRecord | undefined): boolean => l !== undefined && !l.inLap && !l.outLap && l.scShare === 0 && l.vscShare === 0;

    const h1 = report.forecasts.filter((f) => f.horizon === 1).flatMap((f) => f.lapTime.cases);
    const scored: ScoreCase[] = h1.filter((c) => c.lap >= 3 && racing(lapOf(c.carId, c.lap)) && racing(lapOf(c.carId, c.lap + 1)));
    expect(scored.length, 'h1 lap-time cases on green racing laps').toBeGreaterThanOrEqual(300);

    // every case is scored against the car's own confirmed lap L + 1
    for (const c of scored) expect(c.actual).toBe(lapOf(c.carId, c.lap + 1)!.lapTimeMs);

    for (const c of scored) expect(c.error, `car ${c.carId} lap ${c.lap}: the error is predicted against actual`).toBe(c.actual - c.predicted);
  }, 300_000);
});
