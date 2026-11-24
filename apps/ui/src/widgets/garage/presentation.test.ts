// The garage's presentation table (C66; race-model Plan 2 Task M9; mockups docs/design/race-model/, round 1 Q1–Q2 = A)
// and its emphasis (C68). Contract assumed of `presentation.ts`:
//  - `presentation.situations['car-driver']`: a row per kind of the `car-driver` sub-machine (the session tab's NOW
//    column), `{ unassigned: 'shown' | 'hidden' }`: a human-driven car whose association names no person shows
//    `unassigned` (amber); an AI-driven car shows the none mark `–` in the person column (association.html);
//  - `presentation.source`: a value's source to its emphasis, `{ role: Role; mark: boolean }`: `learned` plain;
//    `override` plain with the override mark `ᵒ`; `declared` amber (`warning`: a declared default; profile-browser.html,
//    learning-run.html); `ratingsFile` plain (round 1 Q2: the ratings rows plain, source `ratings file`);
//  - `presentation.stale`: the stale mark's role, `critical` (round 1 Q1: the word `stale` in red);
//  - `sourceOf(value, declaration)`: the row of a resolved value: `override` and `learned` by `resolvedFrom`, `declared`
//    unless its entry's declared default comes from the ratings file (`declared.file === 'ratings'`): `ratingsFile`.
// The machine decided the situation (C43); the bridge resolved the value; the display only maps them.
// Needs `presentation.ts` (implementation): fails at typecheck until it exists.
import { carDriverSpans } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { entries, ID, KEY, values, VER } from './fixtures.ts';
import { presentation, sourceOf } from './presentation.ts';

const declOf = (key: string) => entries.find((e) => e.key === key);
const valueOf = (profile: string, key: string) => {
  const v = values.byProfile[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile} ${key}`);
  return v;
};

describe('the garage presentation table: car-driver', () => {
  it('has a row for every kind of car-driver, and no other', () => {
    expect(Object.keys(presentation.situations['car-driver']).sort()).toEqual([...carDriverSpans.kinds].sort());
  });

  it('a human-driven car without a person shows unassigned; an AI-driven car does not', () => {
    expect(presentation.situations['car-driver']).toEqual({ human: { unassigned: 'shown' }, ai: { unassigned: 'hidden' } });
  });
});

describe('the garage presentation table: a value\'s source to its emphasis (C68)', () => {
  it('a row for each source: learned, override, declared, ratings file', () => {
    expect(Object.keys(presentation.source).sort()).toEqual(['declared', 'learned', 'override', 'ratingsFile']);
  });

  it('declared amber; learned, override and ratings-file values plain; only an override carries the mark', () => {
    expect(presentation.source).toEqual({
      learned: { role: 'text', mark: false },
      override: { role: 'text', mark: true },
      declared: { role: 'warning', mark: false },
      ratingsFile: { role: 'text', mark: false },
    });
  });

  it('stale in red', () => {
    expect(presentation.stale).toEqual({ role: 'critical' });
  });

  it('sourceOf: by resolvedFrom; a declared value from the ratings file is ratingsFile, one from the track file stays declared', () => {
    expect(sourceOf(valueOf(VER, KEY.offset), declOf(KEY.offset))).toBe('learned');
    expect(sourceOf(valueOf(ID.dr, KEY.burn), declOf(KEY.burn))).toBe('override');
    expect(sourceOf(valueOf(VER, KEY.burn), declOf(KEY.burn))).toBe('declared');
    expect(sourceOf(valueOf(VER, KEY.ratingsPace), declOf(KEY.ratingsPace))).toBe('ratingsFile');
    expect(sourceOf(valueOf(ID.suzuka, KEY.inLapShare), declOf(KEY.inLapShare))).toBe('declared');
    // an entry no longer declared: by resolvedFrom alone
    expect(sourceOf(valueOf(VER, KEY.burn), undefined)).toBe('declared');
  });
});
