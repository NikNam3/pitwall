// B11FIX (C43, C62a; R60, R70, R89): the AI drivers' rating term `driver-pace.ratingGuess · (ratings.pace −
// ratings.paceRef)` has one owner, `shared/rating-default.ts`; the bridge's declared default (at the declared β_guess)
// and car-pace's subtracted term (at the learned β it reads, R89) call it. Unknown in, unknown out (C3). The numbers
// are planted inputs, not research values.
import { known, unknown, type Known } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { aiRatingDefault as fromIndex } from '../../src/index.ts';
import { aiRatingDefault } from '../../src/shared/rating-default.ts';

const k = (v: number): Known<number> => known(v, 0);

/** A known result's number; fails on an unknown. */
const valueOf = (r: Known<number>): number => {
  expect(r.known).toBe(true);
  return r.known ? r.value : Number.NaN;
};

describe('aiRatingDefault: β · (pace − r_ref) (R70; β learned, R89)', () => {
  it('is β · (pace − ref) for planted numbers', () => {
    expect(valueOf(aiRatingDefault(k(-0.0003), k(92), k(87)))).toBeCloseTo(-0.0003 * (92 - 87), 15);
    expect(valueOf(aiRatingDefault(k(0.5), k(80), k(84)))).toBeCloseTo(0.5 * (80 - 84), 15);
    expect(valueOf(aiRatingDefault(k(2), k(70.25), k(70.25)))).toBe(0);
  });

  it('is linear in β and in pace − ref: doubling β or the gap doubles it', () => {
    const base = valueOf(aiRatingDefault(k(-0.0002), k(90), k(86)));
    expect(valueOf(aiRatingDefault(k(-0.0004), k(90), k(86)))).toBeCloseTo(2 * base, 15);
    expect(valueOf(aiRatingDefault(k(-0.0002), k(94), k(86)))).toBeCloseTo(2 * base, 15);
  });

  it('unknown in, unknown out (C3): each input unknown on its own gives an unknown with that input\'s reason', () => {
    const cases: Array<[Known<number>, Known<number>, Known<number>, string]> = [
      [unknown('notApplicable'), k(90), k(86), 'notApplicable'],
      [k(-0.0002), unknown('insufficientData'), k(86), 'insufficientData'],
      [k(-0.0002), k(90), unknown('notReceived'), 'notReceived'],
    ];
    for (const [beta, pace, ref, reason] of cases) {
      const r = aiRatingDefault(beta, pace, ref);
      expect(r.known, reason).toBe(false);
      if (!r.known) expect(r.reason).toBe(reason);
    }
  });

  it('every input unknown gives an unknown', () => {
    expect(aiRatingDefault(unknown('notApplicable'), unknown('notApplicable'), unknown('notApplicable')).known).toBe(false);
  });

  it('is exported from the analysis index (the bridge imports it from `@pitwall/analysis`)', () => {
    expect(fromIndex).toBe(aiRatingDefault);
  });
});
