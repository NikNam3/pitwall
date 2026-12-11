// A simulated green lap's scatter (simulator switch Task C; R91; math §2.1, §2.7): the formula + (ε − E[ε]), ε the
// driver role's imperfection (a gamma at its scale and shape, `meanMs` its mean), plus a big event at `bigRatePerLap`
// of `bigSizeMs`; no Gaussian σ, no lap-to-lap ρ. So the mean simulated green lap is the formula and no lap is faster
// than the formula − meanMs. A lone car (no interaction) whose formula is its base lap on every lap; hand-built model.
import type { StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { drawn, noStops, PACE_MS, PLAIN, startingPoint, type CarSpec } from './start.ts';

const FIRST = 5;
const LAST = 29;
const SCALE = 400;
const SHAPE = 0.75;
const MEAN_MS = SCALE * SHAPE;

/** A lone car from lap 5 to 29 on an old set (no warm-up, no wear term, no fuel term): its formula is `PACE_MS` every lap. */
const lone = (spec: CarSpec): StartingPoint => startingPoint({ lap: FIRST, lapsTotal: LAST, cars: [{ gapMs: 0, tyreAge: 20, ...spec }] });

/** The car's green laps over `scenarios` drawn scenarios (25 laps each). */
function laps(start: StartingPoint, scenarios: number): number[] {
  const out: number[] = [];
  for (let id = 1; id <= scenarios; id++) {
    const r = raceForecast(start, noStops(1), drawn(id), createRng(id), { trace: true });
    for (const t of r.trace!) out.push(t.lapTimeMs[0]!);
  }
  return out;
}

const meanOf = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const sdOf = (xs: readonly number[]): number => {
  const m = meanOf(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

describe('race-forecast: the imperfection on a green lap (R91)', () => {
  const start = lone({ imperfection: { scale: SCALE, shape: SHAPE, meanMs: MEAN_MS, bigRatePerLap: 0, bigSizeMs: 0, retireRatePerLap: 0 } });
  const green = laps(start, 400);

  it('a plain forecast is the formula', () => {
    const r = raceForecast(start, noStops(1), PLAIN, createRng(1), { trace: true });
    for (const t of r.trace!) expect(Math.abs(t.lapTimeMs[0]! - PACE_MS)).toBeLessThanOrEqual(1);
  });

  it('mean green lap over 10 000 = the formula (0.5 %), centred: within a tenth of E[ε]', () => {
    expect(green.length).toBe(10_000);
    const mean = meanOf(green);
    expect(Math.abs(mean - PACE_MS) / PACE_MS).toBeLessThanOrEqual(0.005);
    expect(Math.abs(mean - PACE_MS)).toBeLessThanOrEqual(0.1 * MEAN_MS);
  });

  it('no lap below formula − meanMs; the spread is the gamma\'s (scale · √shape, 10 %)', () => {
    expect(Math.min(...green)).toBeGreaterThanOrEqual(PACE_MS - MEAN_MS - 1);
    expect(Math.abs(sdOf(green) / (SCALE * Math.sqrt(SHAPE)) - 1)).toBeLessThanOrEqual(0.1);
  });

  it('no lap-to-lap correlation (no ρ)', () => {
    const r = green.map((t) => t - PACE_MS);
    const m = meanOf(r);
    let num = 0;
    let n = 0;
    for (let i = 0; i < r.length; i++) {
      // pairs of successive laps of one scenario only (25 laps each)
      if (i % (LAST - FIRST + 1) === 0) continue;
      num += (r[i]! - m) * (r[i - 1]! - m);
      n++;
    }
    const sd = sdOf(r);
    expect(Math.abs(num / n / (sd * sd))).toBeLessThan(0.05);
  });
});

describe('race-forecast: big events (R91; math §2.7)', () => {
  it('a big event at bigRatePerLap adds bigSizeMs to its lap', () => {
    const RATE = 0.2;
    const SIZE = 6_000;
    const start = lone({ imperfection: { scale: 0, shape: 1, meanMs: 0, bigRatePerLap: RATE, bigSizeMs: SIZE, retireRatePerLap: 0 } });
    const all = laps(start, 200);
    for (const t of all) expect(Math.abs(t - PACE_MS) <= 1 || Math.abs(t - (PACE_MS + SIZE)) <= 1, `lap ${t}`).toBe(true);
    const share = all.filter((t) => t > PACE_MS + SIZE / 2).length / all.length;
    expect(Math.abs(share - RATE)).toBeLessThanOrEqual(3 * Math.sqrt((RATE * (1 - RATE)) / all.length));
  });
});
