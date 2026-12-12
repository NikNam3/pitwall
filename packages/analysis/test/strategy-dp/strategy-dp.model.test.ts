// `strategy-dp` on the point race model (simulator switch Task E; math §12: the DP uses point values; A12 a, B8, B14,
// N7, R87, R90): a lap is `lapFormulaMs` on the car's point values with ε at 0; a stop is `stopLapsMs` with the mean
// stationary time of the car's role's mixture; a stint ends at `lapsToLimitFrom` on the worst corner; the fuel follows
// the model's burn; an SC lap is the queued neutralised lap and a VSC lap `T · vscPaceFactor`, their wear and burn ×
// the model's factors; a set of a compound the model holds no values of is a caller's bug, never fitted around (the
// user's ruling 2026-12-12; C3). Each expected time is summed here from the one owner of each value, not from
// `support.ts`' brute force.
import type { LapValues, NoiseCompound, StopTimeMixture } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import type { LapState } from '../../src/shared/lap-formula/index.ts';
import { lapFormulaMs } from '../../src/shared/lap-formula/index.ts';
import { neutralisedLapMs } from '../../src/shared/neutralised-lap/index.ts';
import { meanStationaryMs, stopLapsMs } from '../../src/stop-cost/index.ts';
import { bestWith, solveDp, solveWorld, type DpInput, type DpPlan, type DpResult } from '../../src/strategy-dp/index.ts';
import { carOf, dpInput, LAP, lapValuesOf, meetsLimit, NO_SETS, QUEUED, sequenceOf, stintsOf, type DpSpec } from './support.ts';

const TOL_MS = 1e-6;

const close = (actual: number, expected: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThanOrEqual(TOL_MS);
};

/** Every plan of a result: its plans, `boxThisLap` (where not `null`) and `continue`. */
const everyPlan = (r: DpResult): DpPlan[] => [...r.plans, ...(r.boxThisLap === null ? [] : [r.boxThisLap]), r.continue];

/** The car's green lap on `compound` at a state, by the one lap formula (ε at 0: no imperfection, big event or retirement). */
function formulaMs(input: DpInput, compound: NoiseCompound, s: Omit<LapState, 'race' | 'difficulty' | 'tyreType'>): number {
  const m = carOf(input);
  const state: LapState = { ...s, race: true, difficulty: m.role === 'ai' ? input.model.difficulty : null, tyreType: 'slick' };
  return lapFormulaMs(lapValuesOf(input, compound), state, m.start, input.model.wet);
}

/** A stop's out-lap base (`stopLapsMs`' contract): the green formula without the new set's warm-up and fresh offset. */
const outBaseMs = (v: LapValues, greenMs: number): number => greenMs - v.warmupMs[0] - v.baseMs * v.freshOffset;

/** Every %-term of the car planted, so a lap that drops one is caught. */
const PLANTED: Partial<LapValues> = { fieldLevel: 0.001, evolution: -0.0002, car: 0.004, driver: -0.002, difficulty: 0.0005, raceMode: -0.001 };

describe('strategy-dp: a lap is lapFormulaMs on the point model', () => {
  const spec = (role: 'ai' | 'human'): DpSpec => ({
    fromLap: 10,
    totalLaps: 18,
    lap: { ...LAP, fuelMsPerKg: 30, coldTyreMs: [800, 300], convexFromPct: 10, convexMsPerPct2: 1 },
    car: {
      compound: 'medium',
      tyreAge: 4,
      wearPct: 8,
      fuelKg: 20,
      fuelBurnKgPerLap: 1.5,
      degMsPerLap: 40,
      wearRatePct: { medium: 2 },
      role,
      lap: PLANTED,
      // the DP reads none of the imperfection (math §12: point values, ε at 0)
      imperfection: { scale: 400, shape: 0.5, meanMs: 200, bigRatePerLap: 0.5, bigSizeMs: 7_000, retireRatePerLap: 0.1 },
    },
    difficulty: 95,
    sets: NO_SETS,
    wetnessByLap: [0, 0, 500, 1_000, 0, 0, 2_000, 0, 0],
  });

  it('the stay-out race is the sum of the formula over its laps: progress, fuel by the burn, set age, mean wear, wetness; the difficulty on an AI role only', () => {
    const totals: Record<'ai' | 'human', number> = { ai: 0, human: 0 };
    for (const role of ['ai', 'human'] as const) {
      const input = dpInput(spec(role));
      let expected = 0;
      for (let i = 0; i <= 8; i++) {
        const lap = 10 + i;
        expected += formulaMs(input, 'medium', { progressLaps: lap - 1, fuelKg: 20 - 1.5 * i, setAgeLaps: 4 + i, wearPct: 8 + 2 * i, wetnessMs: input.worlds[0]!.wetnessByLap[i]! });
      }
      const r = solveDp(input);
      close(r.continue.expectedMs, expected, `${role}: continue`);
      expect(r.plans.map((p) => p.stops)).toEqual([[]]);
      close(r.plans[0]!.expectedMs, expected, `${role}: the only plan`);
      totals[role] = expected;
    }
    // the case: the difficulty term moves an AI role's laps only
    expect(Math.abs(totals.ai - totals.human)).toBeGreaterThan(1);
  });
});

/** A role's stop-level mixture (R87). */
const AI_STOPS: StopTimeMixture = { levelMs: [2_200, 3_400, 9_000], probabilities: [0.8, 0.15, 0.05], jitterMs: 300 };
const HUMAN_STOPS: StopTimeMixture = { levelMs: [2_000, 3_000, 8_000], probabilities: [0.9, 0.08, 0.02], jitterMs: 300 };

describe('strategy-dp: a stop is stopLapsMs with the mean stationary time of the car\'s role (R87; reviews A1, B4)', () => {
  const STRETCH_END = 0.35;
  const spec = (role: 'ai' | 'human', active: DpInput['active'] = null): DpSpec => ({
    fromLap: 5,
    totalLaps: 14,
    lap: {
      ...LAP,
      compoundOffsetMs: { soft: -300, medium: 0, hard: 400, inter: 0, wet: 0 },
      coldTyreMs: [900, 300],
      neutralised: { sc: { paceFactor: 1.4, wearFactor: 0.3, fuelFactor: 0.5 }, vsc: { paceFactor: 1.3, wearFactor: 0.4, fuelFactor: 0.6 } },
    },
    car: { compound: 'medium', tyreAge: 3, wearPct: 6, degMsPerLap: 30, wearRatePct: { medium: 2, hard: 1.2 }, role, stationary: role === 'ai' ? AI_STOPS : HUMAN_STOPS },
    pitLossMs: { green: 21_000, vsc: 14_000, sc: 10_000, inLapShare: 0.4 },
    stretchEndFraction: STRETCH_END,
    sets: { hard: 1 },
    owesSecondCompound: true,
    trafficMsByLap: [0, 0, 0, 1_200],
    active,
  });

  it('a green stop at the end of lap 8: the in-lap and out-lap by stopLapsMs on their base laps, the new set from lap 10 on, the lap\'s traffic', () => {
    const input = dpInput(spec('ai'));
    const plan = bestWith(solveWorld(input, 0), { stopLap: 8, compound: 'hard' });
    expect(plan?.stops).toEqual([{ lap: 8, compound: 'hard' }]);
    const m = carOf(input);
    const hard = lapValuesOf(input, 'hard');
    // laps 5–8 on the fitted medium (lap 8 the in-lap's base)
    const medium = [0, 1, 2, 3].map((i) => formulaMs(input, 'medium', { progressLaps: 5 + i - 1, fuelKg: 0, setAgeLaps: 3 + i, wearPct: 6 + 2 * i, wetnessMs: 0 }));
    // lap 9 the out-lap on a new hard (its base without warm-up and fresh offset), laps 10–14 on it
    const out = outBaseMs(hard, formulaMs(input, 'hard', { progressLaps: 8, fuelKg: 0, setAgeLaps: 0, wearPct: 0, wetnessMs: 0 }));
    const after = [1, 2, 3, 4, 5].map((j) => formulaMs(input, 'hard', { progressLaps: 9 + j - 1, fuelKg: 0, setAgeLaps: j, wearPct: 1.2 * j, wetnessMs: 0 }));
    const laps = stopLapsMs(m.stop.green, medium[3]!, out, 1, hard, hard, meanStationaryMs(AI_STOPS), 0, STRETCH_END);
    const expected = medium[0]! + medium[1]! + medium[2]! + laps.inLapMs + laps.outLapMs + after.reduce((a, b) => a + b, 0) + 1_200;
    close(plan!.expectedMs, expected, 'the one-stop at lap 8');
  });

  it("a human and an AI car differ by their roles' mixture means, nothing else", () => {
    const stopAt8 = (role: 'ai' | 'human'): number => bestWith(solveWorld(dpInput(spec(role)), 0), { stopLap: 8, compound: 'hard' })!.expectedMs;
    close(stopAt8('human') - stopAt8('ai'), meanStationaryMs(HUMAN_STOPS) - meanStationaryMs(AI_STOPS), 'the stop of the human against the AI car');
  });

  it("a stop under an SC: its in-lap is the SC row with the SC lane loss; a green out-lap after it", () => {
    // the SC ends on lap 5 (`fromLap`): box at its end, no neutralisation starts on lap 6
    const input = dpInput(spec('ai', { condition: 'sc', remaining: Float64Array.from([1]) }));
    const plan = bestWith(solveWorld(input, 0), { stopLap: 5, compound: 'hard' });
    expect(plan?.stops).toEqual([{ lap: 5, compound: 'hard' }]);
    const m = carOf(input);
    const hard = lapValuesOf(input, 'hard');
    const sc = neutralisedLapMs(input.model.neutralised, 'sc', QUEUED);
    const out = outBaseMs(hard, formulaMs(input, 'hard', { progressLaps: 5, fuelKg: 0, setAgeLaps: 0, wearPct: 0, wetnessMs: 0 }));
    const after = [1, 2, 3, 4, 5, 6, 7, 8].map((j) => formulaMs(input, 'hard', { progressLaps: 6 + j - 1, fuelKg: 0, setAgeLaps: j, wearPct: 1.2 * j, wetnessMs: 0 }));
    const laps = stopLapsMs(m.stop.sc, sc, out, 1, hard, hard, meanStationaryMs(AI_STOPS), 0, STRETCH_END);
    close(plan!.expectedMs, laps.inLapMs + laps.outLapMs + after.reduce((a, b) => a + b, 0), 'the SC stop');
  });

  it('a stop under a two-lap SC: the out-lap is the SC row too, without the new set\'s warm-up or fresh offset; it wears the new set × scFactor', () => {
    const input = dpInput(spec('ai', { condition: 'sc', remaining: Float64Array.from([0, 1]) }));
    const plan = bestWith(solveWorld(input, 0), { stopLap: 5, compound: 'hard' });
    expect(plan?.stops).toEqual([{ lap: 5, compound: 'hard' }]);
    const m = carOf(input);
    const hard = lapValuesOf(input, 'hard');
    const sc = neutralisedLapMs(input.model.neutralised, 'sc', QUEUED);
    // the out-lap (lap 6) is neutralised: its share of green 0, so no remainder; it wears the new set × scFactor
    const laps = stopLapsMs(m.stop.sc, sc, sc, 0, hard, hard, meanStationaryMs(AI_STOPS), 0, STRETCH_END);
    const scWear = 1.2 * 0.3;
    const after = [1, 2, 3, 4, 5, 6, 7, 8].map((j) => formulaMs(input, 'hard', { progressLaps: 7 + j - 2, fuelKg: 0, setAgeLaps: j, wearPct: scWear + 1.2 * (j - 1), wetnessMs: 0 }));
    close(plan!.expectedMs, laps.inLapMs + laps.outLapMs + after.reduce((a, b) => a + b, 0), 'the stop under a two-lap SC');
  });
});

describe('strategy-dp: the neutralised rows (review N7)', () => {
  const SC = { paceFactor: 1.45, wearFactor: 0.3, fuelFactor: 0.5 };
  const VSC = { paceFactor: 1.3, wearFactor: 0.4, fuelFactor: 0.6 };
  const spec = (active: DpInput['active']): DpSpec => ({
    fromLap: 6,
    totalLaps: 14,
    lap: { ...LAP, fuelMsPerKg: 35, neutralised: { sc: SC, vsc: VSC } },
    // a car term and a wet track: the neutralised lap holds neither
    car: { compound: 'medium', tyreAge: 2, wearPct: 5, fuelKg: 30, fuelBurnKgPerLap: 1.6, degMsPerLap: 50, wearRatePct: { medium: 2.5 }, lap: { car: 0.01 } },
    sets: NO_SETS,
    wetnessByLap: Array.from({ length: 9 }, () => 800),
    active,
  });

  for (const [kind, f, laps, title] of [
    ['sc', SC, 3, 'an SC row is the queued neutralised lap, its wear × scFactor, its burn × the burn\'s'],
    ['vsc', VSC, 2, 'a VSC row is the neutralised VSC lap (T · vscPaceFactor), its wear × vscFactor, its burn × the burn\'s'],
  ] as const) {
    it(title, () => {
      const remaining = Float64Array.from({ length: laps }, (_, k) => (k === laps - 1 ? 1 : 0));
      const input = dpInput(spec({ condition: kind, remaining }));
      const row = neutralisedLapMs(input.model.neutralised, kind, QUEUED);
      let expected = laps * row;
      for (let k = laps; k <= 8; k++) {
        const lap = 6 + k;
        const greens = k - laps;
        expected += formulaMs(input, 'medium', {
          progressLaps: lap - 1,
          fuelKg: 30 - 1.6 * (laps * f.fuelFactor + greens),
          setAgeLaps: 2 + k,
          wearPct: 5 + 2.5 * (laps * f.wearFactor + greens),
          wetnessMs: 800,
        });
      }
      close(solveDp(input).continue.expectedMs, expected, `stay out through the ${kind.toUpperCase()}`);
    });
  }
});

describe('strategy-dp: the stint limit on the worst corner (R90, review B8: lapsToLimitFrom)', () => {
  // at a 70 % limit, a medium wearing 5 %/lap with its front left at 1.4 × the mean reaches it after 10 laps on a new
  // set; the fitted medium at 10 % (14 % on its worst corner) after 8; with every corner at 1, after 14 and 12
  const spec = (worst: number): DpSpec => ({
    totalLaps: 20,
    car: { compound: 'medium', tyreAge: 2, wearPct: 10, degMsPerLap: 20, wearRatePct: { medium: 5 }, cornerShare: { medium: { fl: worst, fr: 1, rl: 0.9, rr: 0.8 } } },
    limitPct: 70,
    sets: { medium: 2 },
  });

  it('binds on the worst corner: 8 + 10 laps cannot reach the flag of 20, so no one-stop; a later medium set lasts 10 laps too', () => {
    const input = dpInput(spec(1.4));
    const r = solveDp(input);
    expect(r.plans.map((p) => sequenceOf(p.stops)).sort()).toEqual(['medium-medium']);
    for (const plan of everyPlan(r).filter((p) => p !== r.continue || meetsLimit(input, p.stops))) {
      const stints = stintsOf(input, plan.stops);
      expect(stints[0]!.laps, JSON.stringify(stints)).toBeLessThanOrEqual(8);
      for (const s of stints.slice(1)) expect(s.laps, JSON.stringify(stints)).toBeLessThanOrEqual(10);
    }
  });

  it('with every corner at the mean the same race is a one-stop (12 + 14 laps)', () => {
    const r = solveDp(dpInput(spec(1)));
    expect(r.plans.map((p) => sequenceOf(p.stops))).toContain('medium');
  });
});

describe('strategy-dp: a grid start\'s laps 1 and 2 carry the standing start (R82; supervisor ruling Q2 a)', () => {
  const START = { lap1Ms: 3_000, gridSlopeMs: 250, lap2Ms: 800, driverMs: -150 };
  const SLOT = 7;
  const spec = (grid: boolean): DpSpec => ({
    grid,
    // on the grid a free start; off it the same car on the same new set, its compound given
    startCompound: grid ? null : 'medium',
    fromLap: 1,
    totalLaps: 6,
    lap: { ...LAP, fuelMsPerKg: 30, coldTyreMs: [900, 300] },
    car: { compound: 'medium', fuelKg: 12, fuelBurnKgPerLap: 1.5, degMsPerLap: 20, wearRatePct: { medium: 2 }, start: START, slot: SLOT },
    sets: grid ? { medium: 1 } : NO_SETS,
  });

  /** The car's lap `lap` (on its new medium from lap 1) by the one lap formula, with `raceStart` where given (as the simulator adds it). */
  const lapMs = (input: DpInput, lap: number, raceStart: LapState['raceStart']): number => {
    const m = carOf(input);
    const state: LapState = {
      progressLaps: lap - 1,
      fuelKg: 12 - 1.5 * (lap - 1),
      setAgeLaps: lap - 1,
      wearPct: 2 * (lap - 1),
      difficulty: m.role === 'ai' ? input.model.difficulty : null,
      race: true,
      wetnessMs: 0,
      tyreType: 'slick',
      ...(raceStart !== undefined && { raceStart }),
    };
    return lapFormulaMs(lapValuesOf(input, 'medium'), state, m.start, input.model.wet);
  };

  it('on the grid laps 1 and 2 are lapFormulaMs with raceStart at the car\'s slot (no warm-up on them), laps 3 on without it', () => {
    const input = dpInput(spec(true));
    expect(input.grid).toBe(true);
    let expected = 0;
    for (let lap = 1; lap <= 6; lap++) expected += lapMs(input, lap, lap <= 2 ? { lap: lap === 1 ? 1 : 2, slot: SLOT } : undefined);
    const r = solveDp(input);
    expect(r.plans.map((p) => [p.startCompound, sequenceOf(p.stops)])).toEqual([['medium', '']]);
    close(r.plans[0]!.expectedMs, expected, 'the grid start\'s race');
    close(r.continue.expectedMs, expected, 'continue');
  });

  it('off the grid no lap carries it: laps 1 and 2 are the formula with the new set\'s warm-up', () => {
    const input = dpInput(spec(false));
    expect(input.grid).toBe(false);
    let expected = 0;
    for (let lap = 1; lap <= 6; lap++) expected += lapMs(input, lap, undefined);
    close(solveDp(input).continue.expectedMs, expected, 'the race off the grid');
    // the case: the start term differs from the warm-up it replaces, so a DP that drops or adds it is caught
    const grid = solveDp(dpInput(spec(true))).continue.expectedMs;
    const term = START.lap1Ms + START.gridSlopeMs * (SLOT - 1) + START.driverMs + START.lap2Ms;
    close(grid - solveDp(input).continue.expectedMs, term - 900 - 300, 'the grid against off the grid');
  });
});

describe('strategy-dp: the fuel follows the model\'s burn (A12 a)', () => {
  it('the burn per lap is the model\'s, never the fuel over the laps left', () => {
    const MS_PER_KG = 100;
    // 30 kg over 25 laps would be 1.2 kg a lap: every burn here differs from it; 1.8 runs dry before the flag (never below 0)
    for (const burn of [0, 0.7, 1.8]) {
      const input = dpInput({ totalLaps: 25, lap: { ...LAP, fuelMsPerKg: MS_PER_KG }, car: { fuelKg: 30, fuelBurnKgPerLap: burn }, sets: NO_SETS });
      const kgLaps = Array.from({ length: 25 }, (_, i) => Math.max(0, 30 - burn * i)).reduce((s, kg) => s + kg, 0);
      close(solveDp(input).continue.expectedMs, 25 * lapValuesOf(input, 'medium').baseMs + MS_PER_KG * kgLaps, `burn ${burn}`);
    }
  });
});

// Ported in simulator switch Task TU2 (the user's ruling 2026-12-12, answer (a); C3, C82): the "never offered" rule
// (review A8) is deleted. A type the race model holds no values for is missing data: `dp-input` plans no car holding a
// set of one (`notPlannedWhy`: `unknown('notReceived')`), so a DP input with such a set is a caller's bug and throws
// (C3: exception = bug), never a plan fitted around it.
describe('strategy-dp: a set of a compound the model holds no values of is a caller\'s bug (user ruling 2026-12-12; C3)', () => {
  it('a set to stop onto: solveDp throws', () => {
    const input = dpInput({ totalLaps: 20, car: { compound: 'medium', degMsPerLap: 40, unknown: ['hard'] }, sets: { soft: 1, hard: 2 }, owesSecondCompound: true });
    expect(() => solveDp(input)).toThrow();
  });

  it('a free start with a set of it: solveDp throws', () => {
    const input = dpInput({ startCompound: null, totalLaps: 20, car: { degMsPerLap: 40, unknown: ['hard'] }, sets: { medium: 1, hard: 2 } });
    expect(() => solveDp(input)).toThrow();
  });

  it('no set of it: the missing values change nothing', () => {
    const spec = (unknown: NoiseCompound[]): DpSpec => ({ totalLaps: 20, car: { compound: 'medium', degMsPerLap: 40, unknown }, sets: { soft: 1, medium: 1 }, owesSecondCompound: true });
    expect(solveDp(dpInput(spec(['hard'])))).toEqual(solveDp(dpInput(spec([]))));
  });
});
