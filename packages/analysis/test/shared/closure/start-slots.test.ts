// The closure's start windows read each car's slot from the one owner, `gridSlotsOf` (simulator switch Task A; R82;
// review B6; C43): with a grid that is not the car order and the standing start's term planted at each car's grid slot,
// every start window closes. The closure's start windows stay as they were when it calls the shared owner.
import { known, type CarId, type Known, type RaceStartValues } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { closure, windowsOf, type ClosureLapValues } from '../../../src/shared/closure/index.ts';
import { CARS, raceSlice, trueStop, trueValues } from './support.ts';

const START: RaceStartValues = { lap1Ms: 3_000, gridSlopeMs: 250, lap2Ms: 800, driverMs: 40 };

/** The grid reversed: car slot 0 starts last. */
const gridOf = (slot: number): number => CARS - slot;

describe("the closure's start windows (R82): each car at its grid fact's slot", () => {
  const slice = raceSlice({
    noiseMs: 1,
    grid: gridOf,
    startMs: (n, slot) => (n === 1 ? START.lap1Ms + START.gridSlopeMs * (gridOf(slot) - 1) + START.driverMs : START.lap2Ms),
  });
  const values = (car: CarId): Known<ClosureLapValues> => known({ ...trueValues(car as number), start: known(START, 0) }, 0);

  it('the planted start at the grid slot closes every start window; each car has one', () => {
    const starts = closure(slice, values, trueStop, windowsOf(slice.projection)).filter((r) => r.window.kind === 'start');
    expect(new Set(starts.map((r) => r.car)).size).toBe(CARS);
    for (const r of starts) expect(Math.abs(r.residualMs), `car ${r.car}`).toBeLessThan(20);
  });

  it('a slope the model does not hold shows by grid slot, not by car order', () => {
    const flat = (car: CarId): Known<ClosureLapValues> => known({ ...trueValues(car as number), start: known({ ...START, gridSlopeMs: 0 }, 0) }, 0);
    const starts = closure(slice, flat, trueStop, windowsOf(slice.projection)).filter((r) => r.window.kind === 'start');
    // the slope acts on lap 1 only, one lap of the window's two
    for (const r of starts) expect(Math.abs(r.residualMs - START.gridSlopeMs * (gridOf(r.car as number) - 1)), `car ${r.car}`).toBeLessThan(20);
  });
});
