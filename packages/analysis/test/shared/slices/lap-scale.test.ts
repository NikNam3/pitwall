// The session's lap scale T (tyre-pace Q1 B; E4 Q2, E7 Q1): the median of the current clean laps, null with none.
import { carId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../../test-support/builders/index.ts';
import { medianCleanLapMs } from '../../../src/shared/slices/index.ts';

describe('medianCleanLapMs', () => {
  it('is the median of the clean laps: odd and even counts', () => {
    const laps = [90_000, 92_000, 91_000].map((t, i) => lap({ carId: carId(i), lapNumber: 3, lapTimeMs: t }));
    expect(medianCleanLapMs(laps)).toBe(91_000);
    expect(medianCleanLapMs([...laps, lap({ carId: carId(5), lapNumber: 3, lapTimeMs: 93_000 })])).toBe(91_500);
  });
  it('leaves out laps that are not clean (an in-lap, an invalid lap) and is null with none', () => {
    const laps = [lap({ lapNumber: 3, lapTimeMs: 90_000 }), lap({ carId: carId(1), lapNumber: 3, lapTimeMs: 120_000, inLap: true }), lap({ carId: carId(2), lapNumber: 3, lapTimeMs: 130_000, valid: { lap: false, sectors: [true, true, true] } })];
    expect(medianCleanLapMs(laps)).toBe(90_000);
    expect(medianCleanLapMs([])).toBeNull();
  });
});
