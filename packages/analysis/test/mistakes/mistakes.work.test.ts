// `mistakes` justifies its accumulator by counted work on the long race (contract C31): its reads at lap 7 and lap 70
// (C31.1) and its accumulator from the projection alone (C31.2), with the shared helpers of `work.ts`. The calculator is
// passed itself, not looked up by id: no other unit reads it in this plan (F6). Its C31.3 test is in mistakes.test.ts.
import type { Calculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { mistakesCalculator } from '../../src/mistakes/calculator.ts';
import { EARLY_LAP, foldedAndFromProjection, fromScratchReads, incrementalReads, LATE_LAP, readsOnlyTheProjection } from '../work.ts';

describe('mistakes: an incremental unit justifies its accumulator by counted work on the long race (C31)', () => {
  it('is an incremental calculator', () => {
    expect(mistakesCalculator.kind).toBe('incremental');
  });

  it(`its from-scratch reads per frame at lap ${LATE_LAP} are at least five times those at lap ${EARLY_LAP} (C31.1)`, () => {
    const early = fromScratchReads(mistakesCalculator, EARLY_LAP);
    const late = fromScratchReads(mistakesCalculator, LATE_LAP);
    expect(late, `from scratch: ${early} entries a frame at lap ${EARLY_LAP}`).toBeGreaterThan(early);
    expect(late, `from scratch: ${early} entries a frame at lap ${EARLY_LAP}`).toBeGreaterThanOrEqual(5 * early);
  });

  it(`its incremental reads per frame at lap ${LATE_LAP} are at most twice those at lap ${EARLY_LAP} (C31.1)`, () => {
    const early = incrementalReads(mistakesCalculator, EARLY_LAP);
    const late = incrementalReads(mistakesCalculator, LATE_LAP);
    expect(late, `incremental: ${early} entries a frame at lap ${EARLY_LAP}`).toBeLessThanOrEqual(2 * early);
  });

  it('its accumulator after a run equals init over the projection alone, the live state and situation empty (C31.2)', () => {
    const { folded, fromProjection } = foldedAndFromProjection(mistakesCalculator);
    expect(folded).toEqual(fromProjection);
  });

  it('its init reads no live state, situation, output or feed: they throw (C31.2)', () => {
    const calc = mistakesCalculator as Calculator;
    const last = longRace().framesOfLap(34).at(-1)!;
    expect(() => mistakesCalculator.init(readsOnlyTheProjection(calc, longRace().viewAt(last)))).not.toThrow();
  });
});
