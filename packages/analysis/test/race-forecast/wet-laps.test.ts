// A wet lap on the race model (simulator switch Task C; R92; math §2.1; Review focus 5's lap side): `lapFormulaMs` with
// the model's wet term (`model.wet`, the one owner's values): an inter or wet lap is the medium's values plus
// `offset_type + slope_type · w`, a slick lap adds `1 · w`. Three lone cars 40 s apart on a track at a constant wetness,
// the plain scenario; hand-built model with planted wet values (the lap model's wetness terms stay 0, so only the
// model's can act).
import type { StartingPoint, WetParams } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { lapFormulaMs } from '../../src/shared/lap-formula/index.ts';
import { noStops, PACE_MS, PLAIN, startingPoint, traceAt } from './start.ts';

const WET: WetParams = { slopePerMs: { slick: 1, inter: 0.5, wet: 0.25 }, offsetMs: { inter: 3_500, wet: 8_100 } };
const W = 2_000;

/** An inter car, a wet car and a slick (medium) car, each on an old set, at wetness `wetnessMs`. */
function field(wetnessMs: number): StartingPoint {
  const start = startingPoint({
    lap: 5,
    lapsTotal: 10,
    cars: [
      { gapMs: 0, compound: 'inter', tyreAge: 10 },
      { gapMs: 30_000, compound: 'wet', tyreAge: 10 },
      { gapMs: 60_000, compound: 'medium', tyreAge: 10 },
    ],
    wet: WET,
  });
  return { ...start, wetness: { wetnessMs, sdMs: 0, wet: wetnessMs > 0 } };
}

describe('race-forecast: the wet term (R92)', () => {
  it('an inter lap at w carries offset + slope · w; a wet lap its own; a slick lap 1 · w', () => {
    const r = raceForecast(field(W), noStops(3), PLAIN, createRng(1), { trace: true });
    for (const lap of [6, 7, 8]) {
      const t = traceAt(r, lap);
      expect(Math.abs(t.lapTimeMs[0]! - (PACE_MS + WET.offsetMs.inter + WET.slopePerMs.inter * W)), `lap ${lap}, inter`).toBeLessThanOrEqual(1);
      expect(Math.abs(t.lapTimeMs[1]! - (PACE_MS + WET.offsetMs.wet + WET.slopePerMs.wet * W)), `lap ${lap}, wet`).toBeLessThanOrEqual(1);
      expect(Math.abs(t.lapTimeMs[2]! - (PACE_MS + W)), `lap ${lap}, slick`).toBeLessThanOrEqual(1);
    }
  });

  it('every lap is the one lap formula on the car\'s values at its state, with the model\'s wet values', () => {
    const start = field(W);
    const r = raceForecast(start, noStops(3), PLAIN, createRng(1), { trace: true });
    const cars = [
      { compound: 'inter', type: 'inter' },
      { compound: 'wet', type: 'wet' },
      { compound: 'medium', type: 'slick' },
    ] as const;
    for (const [car, { compound, type }] of cars.entries()) {
      const v = start.model!.cars[car]!.lap[compound]!;
      const formula = lapFormulaMs(v, { progressLaps: 0, fuelKg: 0, setAgeLaps: 12, wearPct: 0, difficulty: null, race: true, wetnessMs: W, tyreType: type }, undefined, start.model!.wet);
      expect(Math.abs(traceAt(r, 7).lapTimeMs[car]! - formula), `car ${car}`).toBeLessThanOrEqual(1);
    }
  });

  it('a dry track: the wet types carry their offsets only, a slick nothing', () => {
    const r = raceForecast(field(0), noStops(3), PLAIN, createRng(1), { trace: true });
    const t = traceAt(r, 7);
    expect(Math.abs(t.lapTimeMs[0]! - (PACE_MS + WET.offsetMs.inter))).toBeLessThanOrEqual(1);
    expect(Math.abs(t.lapTimeMs[1]! - (PACE_MS + WET.offsetMs.wet))).toBeLessThanOrEqual(1);
    expect(Math.abs(t.lapTimeMs[2]! - PACE_MS)).toBeLessThanOrEqual(1);
  });
});
