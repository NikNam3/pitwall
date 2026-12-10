// The standing start in the one lap formula (race model run5 revision §2.1, R82; math §2.1; C43): on race lap 1 or 2
// of a standing start (`LapState.raceStart`) the start term replaces warm-up, so every consumer of `lapFormulaMs`
// agrees:
//   lap 1: race-start.lap1Ms + race-start.gridSlopeMs · (slot − 1) + race-start.driverMs (the driver role's own start)
//   lap 2: race-start.lap2Ms
// A pit-lane starter (slot null) gets no slope and no `driverMs`. Every other term of the formula acts as on any lap;
// on every other lap (no race-start state) nothing changes. The start term is learned against the full residual (no
// interaction term): `fullResidualMs` is the lap against the same prediction, levels at 0.
// The values are this test's own numbers; research numbers appear nowhere as a correct output.
import { describe, expect, it } from 'vitest';
import { fullResidualMs, lapFormulaMs, statePartMs, type LapState, type LapValues, type LossCurveMs, type RaceStartValues } from '../../../src/shared/lap-formula/index.ts';

const T = 90_000;
const CURVE: LossCurveMs = [30, 60, 90, 120, 150, 200, 300];

/** A race lap's learned values: every term non-zero, so a start lap's other terms are seen to act. */
const VALUES: LapValues = {
  baseMs: T,
  fieldLevel: 0.001,
  evolution: -0.0001,
  car: 0.004,
  driver: 0.002,
  difficulty: -0.0005,
  raceMode: 0.03,
  freshOffset: 0.0015,
  lossCurveMs: CURVE,
  lossScale: 1.2,
  warmupMs: [700, 250],
  fuelEffectMsPerKg: 25,
};

/** The start values: this test's own. */
const START: RaceStartValues = { lap1Ms: 1_800, gridSlopeMs: 300, lap2Ms: 650, driverMs: -420 };

/** A fresh set's lap at the race's start: set age 0 on lap 1, 1 on lap 2 (warm-up would act on both). */
const lapState = (lap: 1 | 2, slot: number | null): LapState => ({
  progressLaps: lap - 1,
  fuelKg: 100 - 1.6 * (lap - 1),
  setAgeLaps: lap - 1,
  wearPct: 0.5 + (lap - 1),
  difficulty: 90 + 4,
  race: true,
  raceStart: { lap, slot },
});

/** The same lap without the race-start state (what the formula gave before R82: warm-up by set age). */
const plain = (s: LapState): LapState => {
  const { raceStart: _raceStart, ...rest } = s;
  return rest;
};

/** The same lap's prediction with no warm-up and no start term: every other term. */
const others = (s: LapState): number => lapFormulaMs({ ...VALUES, warmupMs: [0, 0] }, plain(s));

const within = (actual: number, expected: number, tol = 1e-6): void => {
  expect(Math.abs(actual - expected), `${actual} against ${expected}`).toBeLessThanOrEqual(tol);
};

describe('lapFormulaMs on race laps 1 and 2 of a standing start (R82)', () => {
  it('lap 1 at slot s: every other term plus lap1Ms + gridSlopeMs · (s − 1) + driverMs, no warm-up', () => {
    for (const slot of [1, 2, 7, 20]) {
      const s = lapState(1, slot);
      within(lapFormulaMs(VALUES, s, START), others(s) + START.lap1Ms + START.gridSlopeMs * (slot - 1) + START.driverMs);
    }
  });

  it('pole (slot 1) has no slope term: lap1Ms + driverMs', () => {
    const s = lapState(1, 1);
    within(lapFormulaMs(VALUES, s, START), others(s) + START.lap1Ms + START.driverMs);
  });

  it('lap 2: every other term plus lap2Ms; neither the slope nor driverMs acts (driverMs acts on lap 1 only), no warm-up', () => {
    for (const slot of [1, 9, null]) {
      const s = lapState(2, slot);
      within(lapFormulaMs(VALUES, s, START), others(s) + START.lap2Ms);
    }
  });

  it('a pit-lane starter (slot null) on lap 1: lap1Ms only, no slope and no driverMs', () => {
    const s = lapState(1, null);
    within(lapFormulaMs(VALUES, s, START), others(s) + START.lap1Ms);
  });

  it('warm-up never acts on a start lap: any warm-up value leaves laps 1 and 2 as they are', () => {
    for (const lap of [1, 2] as const) {
      const s = lapState(lap, 5);
      within(lapFormulaMs({ ...VALUES, warmupMs: [5_000, -3_000] }, s, START), lapFormulaMs(VALUES, s, START));
    }
  });

  it('the start term grows with slot by gridSlopeMs per slot, linearly', () => {
    const at = (slot: number) => lapFormulaMs(VALUES, lapState(1, slot), START);
    for (const slot of [1, 4, 11]) within(at(slot + 1) - at(slot), START.gridSlopeMs);
  });

  it('every other term acts on a start lap as on any lap: the car, the driver, race mode, fuel and the field level move it', () => {
    const s = lapState(1, 3);
    within(lapFormulaMs({ ...VALUES, car: VALUES.car + 0.001 }, s, START) - lapFormulaMs(VALUES, s, START), 0.001 * T);
    within(lapFormulaMs({ ...VALUES, raceMode: VALUES.raceMode + 0.01 }, s, START) - lapFormulaMs(VALUES, s, START), 0.01 * T);
    within(lapFormulaMs({ ...VALUES, fuelEffectMsPerKg: VALUES.fuelEffectMsPerKg + 1 }, s, START) - lapFormulaMs(VALUES, s, START), s.fuelKg);
    within(lapFormulaMs({ ...VALUES, fieldLevel: VALUES.fieldLevel + 0.002 }, s, START) - lapFormulaMs(VALUES, s, START), 0.002 * T);
  });

  it('a start lap without start values: no warm-up and no start term (each start value 0)', () => {
    for (const lap of [1, 2] as const) {
      const s = lapState(lap, 6);
      within(lapFormulaMs(VALUES, s), others(s));
      within(lapFormulaMs(VALUES, s, { lap1Ms: 0, gridSlopeMs: 0, lap2Ms: 0, driverMs: 0 }), others(s));
    }
  });
});

describe('every other lap is as before (R82 changes race laps 1–2 of a standing start only)', () => {
  it('without the race-start state the start values never act and warm-up acts by set age', () => {
    for (const lap of [1, 2] as const) {
      const s = plain(lapState(lap, 4));
      within(lapFormulaMs(VALUES, s, START), lapFormulaMs(VALUES, s));
      within(lapFormulaMs(VALUES, s) - others(s), VALUES.warmupMs[lap - 1]!);
    }
  });

  it('a race’s lap 3 and a practice’s laps: the start values never act', () => {
    const lap3: LapState = { progressLaps: 2, fuelKg: 96, setAgeLaps: 2, wearPct: 2.5, difficulty: 94, race: true };
    within(lapFormulaMs(VALUES, lap3, START), lapFormulaMs(VALUES, lap3));
    const practice: LapState = { progressLaps: 0, fuelKg: 20, setAgeLaps: 0, wearPct: 0.5, difficulty: 94, race: false };
    within(lapFormulaMs(VALUES, practice, START), lapFormulaMs(VALUES, practice));
  });
});

describe('fullResidualMs on a start lap (R46; R82: the start term learned against the full residual)', () => {
  it('the lap against the same prediction as lapFormulaMs at the field level 0, the start term included', () => {
    const atZero: LapValues = { ...VALUES, fieldLevel: 0 };
    for (const [lap, slot] of [[1, 1], [1, 12], [1, null], [2, 8]] as const) {
      const s = lapState(lap, slot);
      const lapMs = 95_000;
      within(fullResidualMs(lapMs, VALUES, s, START), lapMs - lapFormulaMs(atZero, s, START));
    }
  });

  it('with the start values 0 the residual holds the whole start: what the start estimators observe', () => {
    const s = lapState(1, 10);
    const zero: RaceStartValues = { lap1Ms: 0, gridSlopeMs: 0, lap2Ms: 0, driverMs: 0 };
    const lapMs = lapFormulaMs({ ...VALUES, fieldLevel: 0 }, s, START);
    within(fullResidualMs(lapMs, VALUES, s, zero), START.lap1Ms + START.gridSlopeMs * 9 + START.driverMs);
    within(fullResidualMs(lapMs, VALUES, s), START.lap1Ms + START.gridSlopeMs * 9 + START.driverMs);
  });

  it('statePartMs drops warm-up on a start lap as the formula does', () => {
    for (const lap of [1, 2] as const) {
      const s = lapState(lap, 3);
      within(statePartMs({ ...VALUES, warmupMs: [5_000, -3_000] }, s), statePartMs({ ...VALUES, warmupMs: [0, 0] }, s));
    }
  });
});
