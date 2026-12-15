// The pit-loss table's emphasis (C68; mockups 4-longrun.html and source-badge.html): a condition whose lane loss is the
// declared default (no learned value yet, simulator switch Task U) is muted (dim); a stop that does not count (no clean
// reference, or a penalty served, R12) is faint. Colour only to highlight: nothing else of the table takes a role here
// (our cars take the kit's own-car role). Contract assumed: `conditionRole(source: EstimateSource)`.
import { describe, expect, it } from 'vitest';
import { conditionRole, stopRole } from './emphasis.ts';
import { declared, learned, overridden } from './fixtures.ts';

describe('conditionRole', () => {
  it('mutes a condition whose lane loss is declared', () => {
    expect(conditionRole(declared)).toBe('textDim');
  });

  it('leaves a learned or an overridden lane loss in the text colour', () => {
    expect(conditionRole(learned)).toBeUndefined();
    expect(conditionRole(overridden)).toBeUndefined();
  });
});

describe('stopRole', () => {
  it('leaves a counted stop in the text colour', () => {
    expect(stopRole('used')).toBeUndefined();
  });

  it('makes a stop without clean reference laps faint', () => {
    expect(stopRole('noReference')).toBe('textFaint');
  });

  it('makes a stop that served a penalty faint', () => {
    expect(stopRole('penalty')).toBe('textFaint');
  });
});
