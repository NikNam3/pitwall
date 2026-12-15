// The pit-loss table's wording of the lane value's source (simulator switch Task U; review A15; C65, C68). Contract
// assumed of `text.ts`:
//  - `sourceWordOf(source)`: the SOURCE column's word; for the `profile` variant with `value` (the stop cost's lane value,
//    simulator switch) one word per resolution, declared, learned and overridden each its own, each fitting the SOURCE
//    column; any other source the kit's word (`sourceWord[kind]`);
//  - `sourceMarkOf(source)`: the badge's mark after the lane loss once SOURCE is dropped; per resolution its own mark, a
//    declared value marked (it rests on no learned value); any other source the kit's mark (`sourceMark[kind]`).
// The words and marks themselves are wording (C68), not pinned here: the user judges them on the screenshot.
import { describe, expect, it } from 'vitest';
import type { EstimateSource } from '@pitwall/domain';
import { sourceMark, sourceWord } from '../../kit/text.ts';
import { CONDITION_COLUMNS } from './columns.ts';
import { declared, learned, overridden } from './fixtures.ts';
import { sourceMarkOf, sourceWordOf } from './text.ts';

const calibration: EstimateSource = { kind: 'calibration', setName: 'league', sources: 3, sessionShare: 0, parts: 'calibration' };
const RESOLUTIONS = [learned, declared, overridden];

describe('sourceWordOf', () => {
  it('words a learned, a declared and an overridden lane loss apart', () => {
    expect(new Set(RESOLUTIONS.map(sourceWordOf)).size).toBe(3);
  });

  it('gives every resolution a word that fits the SOURCE column', () => {
    const width = CONDITION_COLUMNS.find((c) => c.key === 'source')!.widthCols;
    for (const s of RESOLUTIONS) {
      expect(sourceWordOf(s).length, sourceWordOf(s)).toBeGreaterThan(0);
      expect(sourceWordOf(s).length, sourceWordOf(s)).toBeLessThanOrEqual(width);
    }
  });

  it("keeps the kit's word for any other source", () => {
    expect(sourceWordOf(calibration)).toBe(sourceWord.calibration);
  });
});

describe('sourceMarkOf', () => {
  it('marks a learned, a declared and an overridden lane loss apart', () => {
    expect(new Set(RESOLUTIONS.map(sourceMarkOf)).size).toBe(3);
  });

  it('marks a declared lane loss: it rests on no learned value', () => {
    expect(sourceMarkOf(declared)).not.toBe('');
  });

  it("keeps the kit's mark for any other source", () => {
    expect(sourceMarkOf(calibration)).toBe(sourceMark.calibration);
  });
});
