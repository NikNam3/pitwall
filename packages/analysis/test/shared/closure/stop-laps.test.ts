// The closure prices each stop through the one owner of a stop's laps (simulator switch Task B; reviews A1, B4; C43):
// it unwraps its stop cost's Knowns into plain `StopValues` and calls `stopLapsMs`; its stop windows and their rows stay
// as they were (the planted model still closes every stop window; the SC stopper still gets its SC lane loss).
import { carId, known, type CarId, type Known, type StopCost, type StopValues } from '@pitwall/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closure, windowsOf, type ClosureRow } from '../../../src/shared/closure/index.ts';
import * as stopCost from '../../../src/stop-cost/index.ts';
import { inLapOf, mixtureStopCostOf, raceSlice, SC_LAPS, stopCostOf, TRUE_STOP, trueValues, valuesBy, CARS } from './support.ts';

vi.mock('../../../src/stop-cost/index.ts', async (importOriginal) => {
  const mod = await importOriginal<typeof stopCost>();
  return { ...mod, stopLapsMs: vi.fn((...args: Parameters<typeof mod.stopLapsMs>) => mod.stopLapsMs(...args)) };
});

const spy = vi.mocked(stopCost.stopLapsMs);
const stopArgs = (): StopValues[] => spy.mock.calls.map((c) => c[0] as StopValues);

const LEVELS = [2000, 2500, 3000] as const;
const CHANCES = [0.2, 0.3, 0.5] as const;
const MEAN = LEVELS.reduce((a, l, i) => a + l * (CHANCES[i] as number), 0);
const MIXTURE: StopCost = mixtureStopCostOf({ laneMs: TRUE_STOP.laneMs, levelMs: LEVELS, probabilities: CHANCES, jitterMs: 20, releaseGapMs: TRUE_STOP.releaseGapMs, inLapShare: TRUE_STOP.inLapShare });
const PLAIN: StopValues = {
  laneMs: TRUE_STOP.laneMs,
  inLapShare: TRUE_STOP.inLapShare,
  stationary: { levelMs: [...LEVELS], probabilities: [...CHANCES], jitterMs: 20 },
  releaseGapMs: TRUE_STOP.releaseGapMs,
};

const rowsOf = (slice: ReturnType<typeof raceSlice>, stop: (car: CarId, condition: 'green' | 'vsc' | 'sc') => Known<StopCost>): ClosureRow[] =>
  closure(slice, valuesBy(), stop, windowsOf(slice.projection));

beforeEach(() => {
  spy.mockClear();
});

describe('the closure prices each stop through stopLapsMs (simulator switch Task B; C43)', () => {
  const slice = raceSlice({ noiseMs: 0, stopOf: () => ({ laneMs: TRUE_STOP.laneMs, stationaryMs: MEAN, inLapShare: TRUE_STOP.inLapShare }) });

  it('every stop window\'s stop goes through stopLapsMs, with its cost\'s values unwrapped', () => {
    const stops = rowsOf(slice, () => known(MIXTURE, 0)).filter((r) => r.window.kind === 'stop');
    expect(stops).toHaveLength(CARS);
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(CARS);
    for (const s of stopArgs()) expect(s).toEqual(PLAIN);
  });

  it('its stop windows unchanged: the mixture\'s mean closes every stop window; each row\'s detail as before', () => {
    const stops = rowsOf(slice, () => known(MIXTURE, 0)).filter((r) => r.window.kind === 'stop');
    for (const r of stops) {
      expect(r.residualMs, `car ${r.car}`).toBeCloseTo(0, 3);
      expect(r.stop?.laneMs).toBeCloseTo(TRUE_STOP.laneMs, 6);
      expect(r.stop?.stationaryMs).toBeCloseTo(MEAN, 6);
      expect(r.stop?.remainderMs).toBeCloseTo(trueValues(r.car as number).warmupMs[0], 6);
    }
  });
});

describe('a stop under SC: stopLapsMs gets the SC cost\'s values (reviews B4; FIXRUN5 D7)', () => {
  const SC_STOPPER = 0;
  const SC_LANE = 12_000;
  const slice = raceSlice({ stopLap: (slot) => (slot === SC_STOPPER ? SC_LAPS[0] : inLapOf(slot)) });
  const byCondition = (_car: CarId, condition: 'green' | 'vsc' | 'sc'): Known<StopCost> =>
    known(stopCostOf({ ...TRUE_STOP, laneMs: condition === 'sc' ? SC_LANE : TRUE_STOP.laneMs }), 0);

  it('the SC stopper\'s stop is priced with the SC lane loss, every other stop with the green one', () => {
    const rows = rowsOf(slice, byCondition);
    expect(rows.some((r) => r.car === carId(SC_STOPPER) && r.window.kind === 'neutralised' && r.window.laps.includes(SC_LAPS[0]))).toBe(true);
    const lanes = stopArgs().map((s) => s.laneMs);
    expect(lanes).toContain(SC_LANE);
    expect(lanes.filter((l) => l === TRUE_STOP.laneMs).length).toBeGreaterThanOrEqual(CARS - 1);
  });
});
