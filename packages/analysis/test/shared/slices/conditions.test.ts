// A stop's neutralisation condition and the clean-lap rule (race model Plan 1 Task M3; C12a; design §4, R3-Q4): a stop
// whose in-lap (`stop.lap`) or out-lap (`stop.lap + 1`) of its own car has ≥ 2000 ms under SC or VSC is not green; the
// larger share's kind wins. A lap's neutralised time = (scShare + vscShare) × lapTimeMs. Laps of 100 s here.
import { carId, type LapRecord, type PitStopRecord } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../../test-support/builders/index.ts';
import { cleanLap, stopCondition } from '../../../src/shared/slices/index.ts';

const LAP_MS = 100_000;
const CAR = carId(3);
const OTHER = carId(4);

const stop = (over: Partial<PitStopRecord> = {}): PitStopRecord => ({
  carId: CAR,
  lap: 10,
  pitLaneEntry: 900_000,
  pitLaneExit: 922_000,
  pitLaneTimeMs: 22_000,
  stationaryTimeMs: 2_500,
  flag: 'green',
  penaltyServed: false,
  frame: 9_000,
  ...over,
});

/** Laps 8–12 of `car`, green, with the in-lap (10) and out-lap (11) marked; `over` per lap number. */
function laps(car = CAR, over: Record<number, Partial<LapRecord>> = {}): LapRecord[] {
  return [8, 9, 10, 11, 12].map((n) =>
    lap({ carId: car, lapNumber: n, lapTimeMs: LAP_MS, inLap: n === 10, outLap: n === 11, frame: n * 1_000, ...over[n] }),
  );
}

describe('stopCondition', () => {
  it('stop with 2.1 s SC on the in-lap: sc; 1.9 s: green', () => {
    expect(stopCondition(stop(), laps(CAR, { 10: { scShare: 2_100 / LAP_MS } }))).toBe('sc');
    expect(stopCondition(stop(), laps(CAR, { 10: { scShare: 1_900 / LAP_MS } }))).toBe('green');
  });

  it('2.1 s VSC on the out-lap: vsc', () => {
    expect(stopCondition(stop(), laps(CAR, { 11: { vscShare: 2_100 / LAP_MS } }))).toBe('vsc');
  });

  it('no neutralised time on either lap: green', () => {
    expect(stopCondition(stop(), laps())).toBe('green');
  });

  it('neutralised time on the laps before and after the stop laps does not count', () => {
    expect(stopCondition(stop(), laps(CAR, { 9: { scShare: 0.5 }, 12: { vscShare: 0.5 } }))).toBe('green');
  });

  it('the larger share of the two laps wins: 2.5 s SC on the in-lap, 6 s VSC on the out-lap: vsc', () => {
    expect(stopCondition(stop(), laps(CAR, { 10: { scShare: 2_500 / LAP_MS }, 11: { vscShare: 6_000 / LAP_MS } }))).toBe('vsc');
    expect(stopCondition(stop(), laps(CAR, { 10: { scShare: 6_000 / LAP_MS }, 11: { vscShare: 2_500 / LAP_MS } }))).toBe('sc');
  });

  it('a stop is judged by its own car’s laps only', () => {
    const field = [...laps(CAR), ...laps(OTHER, { 10: { scShare: 0.5 }, 11: { scShare: 0.5 } })];
    expect(stopCondition(stop(), field)).toBe('green');
    expect(stopCondition(stop({ carId: OTHER }), field)).toBe('sc');
  });

  it('the stop’s green flag does not make a neutralised in-lap green', () => {
    expect(stopCondition(stop({ flag: 'green' }), laps(CAR, { 10: { scShare: 0.3 } }))).toBe('sc');
  });
});

describe('cleanLap', () => {
  const clean = (over: Partial<LapRecord> = {}): LapRecord => lap({ lapNumber: 5, lapTimeMs: LAP_MS, ...over });

  it('a valid green lap on a known tyre is clean', () => {
    expect(cleanLap(clean())).toBe(true);
    expect(cleanLap(clean({ actualCompound: 'inter', visualCompound: 'inter' }))).toBe(true);
    expect(cleanLap(clean({ actualCompound: 'wet', visualCompound: 'wet' }))).toBe(true);
  });

  it('an invalid lap is not clean', () => {
    expect(cleanLap(clean({ valid: { lap: false, sectors: [true, true, false] } }))).toBe(false);
  });

  it('an in-lap or an out-lap is not clean', () => {
    expect(cleanLap(clean({ inLap: true }))).toBe(false);
    expect(cleanLap(clean({ outLap: true }))).toBe(false);
  });

  it('2 s or more under SC or VSC is not clean; less is', () => {
    expect(cleanLap(clean({ scShare: 1_900 / LAP_MS }))).toBe(true);
    expect(cleanLap(clean({ scShare: 2_100 / LAP_MS }))).toBe(false);
    expect(cleanLap(clean({ vscShare: 2_100 / LAP_MS }))).toBe(false);
    expect(cleanLap(clean({ scShare: 1_100 / LAP_MS, vscShare: 1_000 / LAP_MS }))).toBe(false);
  });

  it('the neutralised limit is a parameter', () => {
    expect(cleanLap(clean({ scShare: 1_000 / LAP_MS }), 500)).toBe(false);
    expect(cleanLap(clean({ scShare: 2_500 / LAP_MS }), 3_000)).toBe(true);
  });

  it('a lap on an unknown tyre is not clean', () => {
    expect(cleanLap(clean({ actualCompound: 'unknown', visualCompound: 'unknown' }))).toBe(false);
  });
});
