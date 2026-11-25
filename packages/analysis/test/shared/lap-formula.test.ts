// The one lap formula, its state part and the full residual (race model Plan 2 Task L1; design §1, §8; math §2.1 stored
// form; R42, R46), session progress (R48) and the one warm-up window (design §8, math §3.2; review F8).
//
// lapFormulaMs = T · (1 + fieldLevel + evolution · progressLaps + car + driver + difficulty · (D − 90)[AI frames]
//                     + raceMode[race] + freshOffset) + lossScale · curve(wear%) + warmup(set age) + γ · fuel kg
// The wear part (R80; math §3.2 "Wear within a stint"): the learned scale times the game's stated loss, a
// piecewise-linear table per compound at knots 0, 3, 6, 9, 12, 15, 20, 30 % (0 at 0 %), above 30 % its last segment's
// slope (user Q7 A).
import { carId, currentLaps, type LapRecord, type StintRecord } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { field, lap } from '../../../../test-support/builders/index.ts';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import {
  fullResidualMs,
  lapFormulaMs,
  lossCurveAtMs,
  progressLapsAt,
  progressLapsIndex,
  progressLapsIndexOfCurrent,
  statePartMs,
  warmupWindow,
  type LapState,
  type LapValues,
  type LossCurveMs,
} from '../../src/shared/lap-formula/index.ts';

/** The knots (wear %) the curve's values stand at, in `LossCurveMs` order; 0 % is the curve's 0. */
const KNOTS = [3, 6, 9, 12, 15, 20, 30] as const;

/** A straight curve of `msPerPct` per % wear: each knot's value = slope × knot. */
const straight = (msPerPct: number): LossCurveMs => KNOTS.map((k) => msPerPct * k) as unknown as LossCurveMs;

/** Within 1 ms. */
const within1Ms = (actual: number, expected: number): void => {
  expect(Math.abs(actual - expected), `${actual} against ${expected}`).toBeLessThanOrEqual(1);
};

/**
 * An Austin lap (track 15, `data/tracks/15.json`). The track file holds no base lap time and entry keys §2 has no
 * expected `session-levels.base` per track ("none known yet"), so T = 96 000 ms is this test's input (a 1:36 lap).
 * Values: entry keys §2's expected values where one is known, else a value inside the entry's range:
 * - fieldLevel 0.002 (inside `session-levels.base.tauRound` 0.0021 of research 26 §5);
 * - evolution −0.00005 per lap (range [−0.001, 0.001]; none known yet);
 * - car 0.005 (the AI field spans 0.4–0.7 % of a lap, research 25);
 * - driver 0.0037 (an AI driver's own swing, research 26 §2, §3);
 * - difficulty −0.0008 per point (`session-levels.difficultySlope` expected, research 26 §4);
 * - raceMode 0.036 (the field's race pace +3.6 % gross, research 26 §5);
 * - freshOffset 118 / 96 000: the track file's soft offset against the medium, 118 ms (`compoundOffsetsMs.soft`);
 * - the wear part: scale 1 on a straight curve of 45 ms per % (the `tyre-pace.lossCurve.<knot>` declared defaults:
 *   research 22 §6's slope × the knot), so the hand-computed laps keep the straight loss's results;
 * - warm-up lap 1 −1200 ms (Austin −0.6 to −1.9 s, research 26 §7c), lap 2 −51 ms (dry C3, research 21 §6);
 * - γ 20 ms/kg (`track-evolution.fuelEffect` expected, Texas, research 12 §3).
 */
const T = 96_000;
const AUSTIN: LapValues = {
  baseMs: T,
  fieldLevel: 0.002,
  evolution: -0.00005,
  car: 0.005,
  driver: 0.0037,
  difficulty: -0.0008,
  raceMode: 0.036,
  freshOffset: 118 / T,
  lossCurveMs: straight(45),
  lossScale: 1,
  warmupMs: [-1200, -51],
  fuelEffectMsPerKg: 20,
};

/** An AI race lap: progress 20 laps, 60 kg, set age 5 (no warm-up), wear 12 %, difficulty 95. */
const AI_RACE: LapState = { progressLaps: 20, fuelKg: 60, setAgeLaps: 5, wearPct: 12, difficulty: 95, race: true };
/** A human practice lap on the set's second lap: progress 3.5 laps, 10 kg, wear 1.5 %. */
const HUMAN_PRACTICE: LapState = { progressLaps: 3.5, fuelKg: 10, setAgeLaps: 1, wearPct: 1.5, difficulty: null, race: false };

describe('lapFormulaMs (math §2.1 stored form)', () => {
  it('lapFormulaMs on a hand-computed Austin lap to 1 ms', () => {
    // AI race lap:
    //   %-sum = 0.002 + (−0.00005 × 20 = −0.001) + 0.005 + 0.0037 + (−0.0008 × (95 − 90) = −0.004) + 0.036 = 0.0417
    //   T × (1 + 0.0417) = 96 000 + 4 003.2 = 100 003.2; + freshOffset × T = 118 → 100 121.2
    //   + wear 45 × 12 = 540; + warm-up 0 (set age 5); + fuel 20 × 60 = 1 200 → 101 861.2
    within1Ms(lapFormulaMs(AUSTIN, AI_RACE), 101_861.2);
    // Human practice lap (no difficulty term, no race mode), the set's second lap:
    //   %-sum = 0.002 + (−0.00005 × 3.5 = −0.000175) + 0.005 + 0.0037 = 0.010525 → 96 000 × 0.010525 = 1 010.4
    //   96 000 + 1 010.4 + 118 = 97 128.4; + wear 45 × 1.5 = 67.5; + warm-up lap 2 −51; + fuel 20 × 10 = 200 → 97 344.9
    within1Ms(lapFormulaMs(AUSTIN, HUMAN_PRACTICE), 97_344.9);
    // The set's first lap: warm-up lap 1 −1200 instead of −51 → 97 344.9 + 51 − 1 200 = 96 195.9
    within1Ms(lapFormulaMs(AUSTIN, { ...HUMAN_PRACTICE, setAgeLaps: 0 }), 96_195.9);
    // From the set's third lap on no warm-up: 97 344.9 + 51 = 97 395.9
    within1Ms(lapFormulaMs(AUSTIN, { ...HUMAN_PRACTICE, setAgeLaps: 2 }), 97_395.9);
  });

  it('the difficulty term acts only with difficulty set', () => {
    // AI frames at D = 95: −0.0008 × 5 × 96 000 = −384 ms against the same lap without a difficulty.
    within1Ms(lapFormulaMs(AUSTIN, AI_RACE) - lapFormulaMs(AUSTIN, { ...AI_RACE, difficulty: null }), -384);
    // At D = 90 the term is 0.
    within1Ms(lapFormulaMs(AUSTIN, { ...AI_RACE, difficulty: 90 }), lapFormulaMs(AUSTIN, { ...AI_RACE, difficulty: null }));
    // With difficulty null the slope does not matter.
    within1Ms(lapFormulaMs({ ...AUSTIN, difficulty: -0.01 }, HUMAN_PRACTICE), lapFormulaMs(AUSTIN, HUMAN_PRACTICE));
  });

  it('race mode acts only in a race', () => {
    // 0.036 × 96 000 = 3 456 ms
    within1Ms(lapFormulaMs(AUSTIN, AI_RACE) - lapFormulaMs(AUSTIN, { ...AI_RACE, race: false }), 3_456);
    within1Ms(lapFormulaMs({ ...AUSTIN, raceMode: 0.5 }, HUMAN_PRACTICE), lapFormulaMs(AUSTIN, HUMAN_PRACTICE));
  });
});

/**
 * An S-shaped curve (planted; its shape follows research 27 §4's description, its values are this test's input):
 * 30 ms/% to 6 %, 100 to 9, 110 to 12, 65 to 15, 65 to 20, 66 to 30 → 90, 180, 480, 810, 1005, 1330, 1990 ms.
 */
const S_CURVE: LossCurveMs = [90, 180, 480, 810, 1005, 1330, 1990];
const S_AUSTIN: LapValues = { ...AUSTIN, lossCurveMs: S_CURVE, lossScale: 1.3 };

/** The wear part of `v` at `wearPct`: the lap against the same lap at 0 % wear. */
const wearPartMs = (v: LapValues, s: LapState, wearPct: number): number => lapFormulaMs(v, { ...s, wearPct }) - lapFormulaMs(v, { ...s, wearPct: 0 });

describe('lossCurveAtMs: the game’s stated loss, piecewise linear (R80; math §3.2)', () => {
  it('at a knot exactly the knot’s value; 0 at 0 %', () => {
    expect(lossCurveAtMs(S_CURVE, 0)).toBe(0);
    KNOTS.forEach((k, i) => expect(lossCurveAtMs(S_CURVE, k), `${k} %`).toBe(S_CURVE[i]));
  });

  it('between knots linear: 1 % → 30, 7.5 % → 330, 13 % → 875, 17.5 % → 1167.5, 25 % → 1660', () => {
    expect(lossCurveAtMs(S_CURVE, 1)).toBeCloseTo(30, 9); // 0 → 90 over 0–3 %
    expect(lossCurveAtMs(S_CURVE, 7.5)).toBeCloseTo(180 + 1.5 * 100, 9);
    expect(lossCurveAtMs(S_CURVE, 13)).toBeCloseTo(810 + 1 * 65, 9);
    expect(lossCurveAtMs(S_CURVE, 17.5)).toBeCloseTo(1005 + 2.5 * 65, 9);
    expect(lossCurveAtMs(S_CURVE, 25)).toBeCloseTo(1330 + 5 * 66, 9);
  });

  it('each segment’s midpoint is its knots’ mean', () => {
    const at = [0, ...KNOTS];
    const value = [0, ...S_CURVE];
    for (let i = 1; i < at.length; i++) {
      const mid = (at[i - 1]! + at[i]!) / 2;
      expect(lossCurveAtMs(S_CURVE, mid), `${mid} %`).toBeCloseTo((value[i - 1]! + value[i]!) / 2, 9);
    }
  });

  it('above the last knot (30 %) the last segment’s slope (20 → 30 %) goes on (user Q7 A)', () => {
    // slope (1990 − 1330) / 10 = 66 ms/%
    expect(lossCurveAtMs(S_CURVE, 35)).toBeCloseTo(1990 + 5 * 66, 9);
    expect(lossCurveAtMs(S_CURVE, 40)).toBeCloseTo(1990 + 10 * 66, 9);
    expect(lossCurveAtMs(S_CURVE, 61.5)).toBeCloseTo(1990 + 31.5 * 66, 9);
    // another last segment: 20 → 30 % flat, so above 30 % flat too
    const flatEnd: LossCurveMs = [90, 180, 480, 810, 1005, 1330, 1330];
    expect(lossCurveAtMs(flatEnd, 45)).toBeCloseTo(1330, 9);
  });

  it('continuous at every knot', () => {
    for (const k of KNOTS) expect(lossCurveAtMs(S_CURVE, k - 1e-9) - lossCurveAtMs(S_CURVE, k + 1e-9), `${k} %`).toBeCloseTo(0, 5);
  });
});

describe('the wear part = lossScale × curve(wear %) (R80)', () => {
  it('the formula’s wear part is the scale times the curve between knots, at a knot exactly scale × the knot’s value', () => {
    KNOTS.forEach((k, i) => expect(wearPartMs(S_AUSTIN, AI_RACE, k), `${k} %`).toBeCloseTo(1.3 * S_CURVE[i]!, 6));
    for (const w of [0.5, 1, 4.5, 7.5, 13, 17.5, 25, 30, 35]) {
      expect(wearPartMs(S_AUSTIN, AI_RACE, w), `${w} %`).toBeCloseTo(1.3 * lossCurveAtMs(S_CURVE, w), 6);
      expect(wearPartMs(S_AUSTIN, HUMAN_PRACTICE, w), `${w} % practice`).toBeCloseTo(1.3 * lossCurveAtMs(S_CURVE, w), 6);
    }
  });

  it('hand-computed: the AI race lap at 12 % on the S curve, scale 1.3', () => {
    // 101 861.2 with the straight 45 × 12 = 540 → without wear 101 321.2; + 1.3 × 810 = 1 053 → 102 374.2
    within1Ms(lapFormulaMs(S_AUSTIN, AI_RACE), 102_374.2);
    // at 7.5 %: 101 321.2 + 1.3 × 330 = 101 750.2
    within1Ms(lapFormulaMs(S_AUSTIN, { ...AI_RACE, wearPct: 7.5 }), 101_750.2);
    // at 35 % (above the last knot): 101 321.2 + 1.3 × 2320 = 104 337.2
    within1Ms(lapFormulaMs(S_AUSTIN, { ...AI_RACE, wearPct: 35 }), 104_337.2);
  });

  it('the scale multiplies the wear part only: doubling it doubles the wear part, the rest of the lap stays', () => {
    const twice: LapValues = { ...S_AUSTIN, lossScale: 2.6 };
    expect(wearPartMs(twice, AI_RACE, 12)).toBeCloseTo(2 * wearPartMs(S_AUSTIN, AI_RACE, 12), 6);
    expect(lapFormulaMs(twice, { ...AI_RACE, wearPct: 0 })).toBeCloseTo(lapFormulaMs(S_AUSTIN, { ...AI_RACE, wearPct: 0 }), 6);
    // scale 0: no wear part at all
    expect(wearPartMs({ ...S_AUSTIN, lossScale: 0 }, AI_RACE, 20)).toBeCloseTo(0, 6);
  });

  it('the state part and the full residual carry the same scaled wear part', () => {
    for (const w of [0, 3, 7.5, 13, 30, 35]) {
      const s = { ...AI_RACE, wearPct: w };
      expect(statePartMs(S_AUSTIN, s) - statePartMs(S_AUSTIN, { ...s, wearPct: 0 }), `${w} %`).toBeCloseTo(1.3 * lossCurveAtMs(S_CURVE, w), 6);
      expect(fullResidualMs(100_000, S_AUSTIN, { ...s, wearPct: 0 }) - fullResidualMs(100_000, S_AUSTIN, s), `${w} %`).toBeCloseTo(1.3 * lossCurveAtMs(S_CURVE, w), 6);
    }
  });

  it('scale 1 and a straight curve give the straight loss per % result (lossPerPct · wear%), above 30 % too', () => {
    for (const slope of [17, 45, 84]) {
      const v: LapValues = { ...AUSTIN, lossCurveMs: straight(slope), lossScale: 1 };
      for (const w of [0, 1.5, 3, 7, 12, 18, 25, 30, 38]) {
        const s = { ...AI_RACE, wearPct: w };
        // the lap formula as it was before R80: the same lap at 0 % wear + lossPerPct · wear%
        const before = lapFormulaMs(v, { ...s, wearPct: 0 }) + slope * w;
        expect(lapFormulaMs(v, s), `${slope} ms/% at ${w} %`).toBeCloseTo(before, 6);
        expect(lossCurveAtMs(straight(slope), w), `${slope} ms/% at ${w} %`).toBeCloseTo(slope * w, 9);
      }
    }
  });
});

describe('statePartMs (R42)', () => {
  it('statePartMs has no car, driver or level term', () => {
    // AI race lap's state part: 96 000 × (1 − 0.001) + 118 + 540 + 0 + 1 200 = 97 762
    within1Ms(statePartMs(AUSTIN, AI_RACE), 97_762);
    const other: LapValues = { ...AUSTIN, fieldLevel: 0.05, car: -0.02, driver: 0.03, difficulty: -0.003, raceMode: 0.06 };
    within1Ms(statePartMs(other, AI_RACE), 97_762);
    within1Ms(statePartMs(other, HUMAN_PRACTICE), statePartMs(AUSTIN, HUMAN_PRACTICE));
  });

  it('equals the lap formula with the car, driver, level, difficulty and race-mode terms at 0', () => {
    const bare: LapValues = { ...AUSTIN, fieldLevel: 0, car: 0, driver: 0, difficulty: 0, raceMode: 0 };
    for (const s of [AI_RACE, HUMAN_PRACTICE, { ...HUMAN_PRACTICE, setAgeLaps: 0 }]) within1Ms(statePartMs(AUSTIN, s), lapFormulaMs(bare, s));
  });
});

describe('fullResidualMs (R46)', () => {
  it('is the lap against its car’s full learned prediction, the levels at 0', () => {
    // Prediction without the field level: 101 861.2 − 0.002 × 96 000 (192) = 101 669.2; a 102 000 ms lap → +330.8
    within1Ms(fullResidualMs(102_000, AUSTIN, AI_RACE), 330.8);
    // The field level does not enter: the same residual with another level.
    within1Ms(fullResidualMs(102_000, { ...AUSTIN, fieldLevel: 0.04 }, AI_RACE), 330.8);
  });

  it('a lap exactly at its prediction with the field at its level leaves the level as residual', () => {
    const atLevel = lapFormulaMs(AUSTIN, HUMAN_PRACTICE);
    within1Ms(fullResidualMs(atLevel, AUSTIN, HUMAN_PRACTICE), 0.002 * T);
  });
});

describe('progressLapsAt (R48)', () => {
  it('progressLapsAt is the field’s mean completed laps at the lap’s start', () => {
    // Car 0 completes laps at 100 s, 200 s, 300 s, 400 s; car 1 at 150 s and 450 s.
    const laps: LapRecord[] = [
      ...[1, 2, 3, 4].map((n) => lap({ carId: carId(0), lapNumber: n, lapTimeMs: 100_000, completedAt: n * 100_000, frame: n * 1000 })),
      lap({ carId: carId(1), lapNumber: 1, lapTimeMs: 150_000, completedAt: 150_000, frame: 1500 }),
      lap({ carId: carId(1), lapNumber: 2, lapTimeMs: 300_000, completedAt: 450_000, frame: 4500 }),
    ];
    // At 160 s: car 0 has 1, car 1 has 1 → 1.
    expect(progressLapsAt(laps, 160_000)).toBeCloseTo(1, 9);
    // At 300 s (car 0's lap 4 starts as its lap 3 completes): car 0 has 3, car 1 has 1 → 2.
    expect(progressLapsAt(laps, 300_000)).toBeCloseTo(2, 9);
    // At 420 s: car 0 has 4, car 1 has 1 → 2.5.
    expect(progressLapsAt(laps, 420_000)).toBeCloseTo(2.5, 9);
  });

  it('a pause adds none: progress holds while no lap completes', () => {
    const laps = field({ cars: 3, laps: 5, paceMs: 100_000 }).laps;
    expect(progressLapsAt(laps, 210_000)).toBeCloseTo(progressLapsAt(laps, 299_000), 9);
  });

  it('in a race the field runs together: at the start of lap n every car has completed n − 1 laps', () => {
    const laps = field({ cars: 4, laps: 12, paceMs: [100_000, 100_100, 100_200, 100_300] }).laps;
    // Lap 10 of the field starts between 900 s (car 0) and 902.7 s (car 3); at 903 s every car has completed 9 laps.
    expect(progressLapsAt(laps, 903_000)).toBeCloseTo(9, 9);
  });
});

describe('progressLapsIndex: the batched form of progressLapsAt (R48; M8b)', () => {
  it('equals progressLapsAt at every crossing of the long race, and just before and after each, provisional and confirmed laps included (C25)', () => {
    const race = longRace();
    const view = race.viewAt(race.lastFrame);
    const laps = view.history.laps as readonly LapRecord[];
    const index = progressLapsIndex(laps);
    const times = new Set<number>([0, ...view.history.crossings.map((c) => c.at), ...laps.map((l) => l.completedAt)]);
    expect(times.size).toBeGreaterThan(1000);
    // every 40th time (progressLapsAt is O(laps) per call, no memo: C31; supervisor port)
    const sample = [...times].filter((_, i) => i % 40 === 0);
    expect(sample.length).toBeGreaterThan(25);
    for (const t of sample) {
      for (const at of [t - 1, t, t + 1]) expect(index(at), `at ${at}`).toBe(progressLapsAt(laps, at));
    }
  });

  it('equals progressLapsAt on a partial projection (a lap record not yet confirmed) and on none', () => {
    const race = longRace();
    const view = race.viewAt(race.framesOfLap(35)[3]!);
    const laps = view.history.laps as readonly LapRecord[];
    const index = progressLapsIndex(laps);
    // every 40th crossing (progressLapsAt is O(laps) per call, no memo: C31; supervisor port)
    const sample = view.history.crossings.filter((_, i) => i % 40 === 0);
    expect(sample.length).toBeGreaterThan(25);
    for (const c of sample) expect(index(c.at)).toBe(progressLapsAt(laps, c.at));
    expect(progressLapsIndex([])(1_000_000)).toBe(0);
  });
});

describe('progressLapsIndexOfCurrent: progressLapsIndex for laps already current (F6SUM)', () => {
  /** Every 20th of the projection's crossing and lap-completion times, and 1 ms either side of each. */
  const sampled = (laps: readonly LapRecord[], crossings: readonly { at: number }[]): number[] => {
    const times = [...new Set<number>([0, ...crossings.map((c) => c.at), ...laps.map((l) => l.completedAt)])].filter((_, i) => i % 20 === 0);
    return times.flatMap((t) => [t - 1, t, t + 1]);
  };

  it('progressLapsIndexOfCurrent(currentLaps(l)) equals progressLapsIndex(l) at every sampled time of the whole long race', () => {
    const race = longRace();
    const view = race.viewAt(race.lastFrame);
    const laps = view.history.laps as readonly LapRecord[];
    const index = progressLapsIndex(laps);
    const ofCurrent = progressLapsIndexOfCurrent(currentLaps(laps));
    const times = sampled(laps, view.history.crossings);
    expect(times.length).toBeGreaterThan(150);
    for (const at of times) expect(ofCurrent(at), `at ${at}`).toBe(index(at));
  });

  it('agrees on a partial projection (a lap record not yet confirmed, C25) and on none', () => {
    const race = longRace();
    const view = race.viewAt(race.framesOfLap(35)[3]!);
    const laps = view.history.laps as readonly LapRecord[];
    const index = progressLapsIndex(laps);
    const ofCurrent = progressLapsIndexOfCurrent(currentLaps(laps));
    for (const at of sampled(laps, view.history.crossings)) expect(ofCurrent(at), `at ${at}`).toBe(index(at));
    expect(progressLapsIndexOfCurrent([])(1_000_000)).toBe(0);
  });
});

describe('warmupWindow (design §8, math §3.2; review F8)', () => {
  const stint = (car: number, firstLap: number, lastLap: number): StintRecord => ({
    carId: carId(car),
    firstLap,
    lastLap,
    actualCompound: 'C3',
    visualCompound: 'soft',
    tyreAgeAtFitting: 0,
    frame: lastLap * 1000,
  });
  const stints = [stint(0, 1, 15), stint(0, 16, 30), stint(1, 7, 30)];
  const lapOf = (n: number, over: Partial<LapRecord> = {}): LapRecord => lap({ carId: carId(0), lapNumber: n, frame: n * 1000, ...over });

  it('warmupWindow marks a set’s laps 1–2 and out-laps, nothing else', () => {
    expect(warmupWindow(lapOf(1), stints)).toBe(true);
    expect(warmupWindow(lapOf(2), stints)).toBe(true);
    expect(warmupWindow(lapOf(3), stints)).toBe(false);
    expect(warmupWindow(lapOf(7), stints)).toBe(false); // another car's set starts on lap 7
    expect(warmupWindow(lapOf(15, { inLap: true }), stints)).toBe(false);
    expect(warmupWindow(lapOf(16, { outLap: true }), stints)).toBe(true);
    expect(warmupWindow(lapOf(17), stints)).toBe(true);
    expect(warmupWindow(lapOf(18), stints)).toBe(false);
  });

  it('an out-lap inside a set (back out of the garage) is in the window', () => {
    expect(warmupWindow(lapOf(8, { outLap: true }), stints)).toBe(true);
    expect(warmupWindow(lapOf(9), stints)).toBe(false);
  });
});
