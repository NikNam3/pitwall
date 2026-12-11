// The Monte Carlo's estimator on a duel of known spreads (SP4.3b spec §7, Task 19 rows 2 and 3; ported from
// `race-monte-carlo.test.ts` in the simulator switch Task C; math §12; review A13): a scenario's pace levels are its
// drawn race model's (`scenarioModel`, one per scenario, common to every candidate), no longer a per-car `paceSdMs`
// draw. The duel plants that model: `scenarioModel` is replaced here by a stand-in that draws each car's `baseMs` as
// its pace + its sd · z, z a standard normal per (base seed, scenario, car), so P(car 0 ahead) is analytic. Every pass
// at the next braking zone is certain, so the faster car of a scenario finishes ahead.
import type { StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it, vi } from 'vitest';
import { scoreAll } from '../../src/race-monte-carlo/index.ts';
import { interaction, startingPoint, type CarSpec } from '../race-forecast/start.ts';
import { carOf, mcInput, NO_STOP, shareSe } from './support.ts';

vi.mock('../../src/race-monte-carlo/model.ts', async () => {
  const { createRng: rngOf } = await import('@pitwall/engine/readers');
  /** Each duel car's planted pace sd (ms), by slot. */
  const SD = [100, 200];
  const normal = (seed: number): number => {
    const r = rngOf(seed);
    return Math.sqrt(-2 * Math.log(1 - r.next())) * Math.cos(2 * Math.PI * r.next());
  };
  return {
    scenarioModel: (start: StartingPoint, base: number, scenario: number) => {
      const point = start.model!;
      const cars = point.cars.map((m, c) => {
        if (m === null) return null;
        const shift = (SD[c] ?? 0) * normal((Math.imul(base, 0x9e3779b1) ^ Math.imul(scenario, 0x85ebca6b) ^ Math.imul(c + 1, 0xc2b2ae35)) | 0);
        const lap = Object.fromEntries(Object.entries(m.lap).map(([k, v]) => [k, v === null ? null : { ...v, baseMs: v.baseMs + shift }]));
        return { ...m, lap: lap as typeof m.lap };
      });
      return { model: { ...point, cars }, drawn: true };
    },
  };
});

/** The standard normal CDF (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Two cars on the line together, only their pace levels drawn (sd 100 and 200 ms); every pass at the next braking zone is certain. */
function paceDuel(): { start: StartingPoint; pAhead: number } {
  const cars: CarSpec[] = [
    { gapMs: 0, paceMs: 90_000 },
    { gapMs: 0, paceMs: 90_100 },
  ];
  const brakingZones = Array.from({ length: 20 }, (_, i) => (i + 0.5) / 20);
  const start = startingPoint({ lapsTotal: 5, cars, ours: [0], brakingZones, interaction: interaction({ minGapMs: 0, drsStraightGainMs: 0, curve: { level: 30, slopePerMs: 0, cap: 1 } }) });
  // P(car 0 ahead) = P(its pace level below car 1's)
  const pAhead = phi((90_100 - 90_000) / Math.sqrt(100 ** 2 + 200 ** 2));
  return { start, pAhead };
}

describe('race-monte-carlo: a duel of known spreads (rows 2 and 3, on drawn race models)', () => {
  // row 2
  it('two cars with known spreads give the analytic chance of finishing ahead', () => {
    const { start, pAhead } = paceDuel();
    const n = 4_000;
    const row = carOf(scoreAll(mcInput(start, { 0: [NO_STOP] }), createRng(3), n), 0).rows[0]!;
    expect(Math.abs(row.positionPmf[0]! - pAhead)).toBeLessThanOrEqual(3 * shareSe(pAhead, n));
    expect(row.positionPmf[0]! + row.positionPmf[1]!).toBeCloseTo(1, 9);
  });

  // row 3
  it('the E[pos] error falls as 1/√N', () => {
    const { start, pAhead } = paceDuel();
    const truth = 2 - pAhead;
    const sd = Math.sqrt(pAhead * (1 - pAhead));
    const seeds = 16;
    const rms = (n: number): number => {
      let s = 0;
      for (let seed = 1; seed <= seeds; seed++) s += (carOf(scoreAll(mcInput(start, { 0: [NO_STOP] }), createRng(1_000 * n + seed), n), 0).rows[0]!.ePos - truth) ** 2;
      return Math.sqrt(s / seeds);
    };
    const errors = [250, 1_000, 4_000].map((n) => ({ n, rms: rms(n) }));
    for (const { n, rms: e } of errors) {
      // the error times √N over the position's SD: 1, within the spread of 16 seeds' RMS
      const ratio = (e * Math.sqrt(n)) / sd;
      expect(ratio).toBeGreaterThan(0.55);
      expect(ratio).toBeLessThan(1.6);
    }
    expect(errors[0]!.rms).toBeGreaterThan(2 * errors[2]!.rms);
  });
});
