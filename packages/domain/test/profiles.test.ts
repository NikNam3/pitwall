// Race model Plan 1, Task F1 (C62a, C62c; contract changes 2–4): the profile tree is structure only. `profileAbove` names
// the profile above an id (never a parent, which is an estimator's), `profileKindOf` its kind; every id form maps to its
// own, every walk upward reaches a root without a cycle, and an id of no known form is a bug (C3) and throws.
import { describe, expect, it } from 'vitest';
import { profileAbove, profileKindOf, type ProfileId, type ProfileKind } from '../src/index.ts';

const FORMS: [ProfileId, ProfileKind, ProfileId | null][] = [
  ['track:10', 'track', 'track:population'],
  ['track:0', 'track', 'track:population'],
  ['track:population', 'trackPopulation', null],
  ['car:3', 'car', 'car:population'],
  ['car:population', 'carPopulation', null],
  ['tyre:16', 'slick', 'tyre:population'],
  ['tyre:22', 'slick', 'tyre:population'],
  ['tyre:7', 'inter', 'tyre:population'],
  ['tyre:8', 'wet', 'tyre:population'],
  ['tyre:population', 'tyrePopulation', null],
  ['driver:ai:42', 'aiDriver', 'driver:ai-population'],
  ['driver:ai-population', 'aiPopulation', 'driver:defaults'],
  ['driver:person:dr', 'person', 'driver:defaults'],
  ['driver:person:asymetrisch-2', 'person', 'driver:defaults'],
  ['driver:defaults', 'driverDefaults', null],
];

const ROOTS: readonly ProfileId[] = ['track:population', 'car:population', 'tyre:population', 'driver:defaults'];

describe('profileAbove and profileKindOf', () => {
  it.each(FORMS)('%s is a %s profile below %s', (id, kind, above) => {
    expect(profileKindOf(id)).toBe(kind);
    expect(profileAbove(id)).toBe(above);
  });

  it.each(FORMS.map(([id]) => [id]))('the walk up from %s reaches a root without a cycle', (id) => {
    const seen = new Set<ProfileId>();
    let at: ProfileId | null = id;
    let last: ProfileId = id;
    while (at !== null) {
      expect(seen.has(at), `cycle at ${at}`).toBe(false);
      seen.add(at);
      last = at;
      at = profileAbove(at);
    }
    expect(ROOTS).toContain(last);
    expect(seen.size).toBeLessThanOrEqual(3);
  });

  it('the AI driver walks through its population to the driver defaults, a person straight to them', () => {
    expect(profileAbove(profileAbove('driver:ai:7') ?? '')).toBe('driver:defaults');
    expect(profileAbove('driver:person:dr')).toBe('driver:defaults');
  });

  it.each([
    [''],
    ['track'],
    ['track:'],
    ['track:abc'],
    ['track:-1'],
    ['track:1.5'],
    ['car:01'],
    ['tyre:wet'],
    ['driver:7'],
    ['driver:ai:'],
    ['driver:ai:x'],
    ['driver:person:'],
    ['driver:population'],
    ['weather:1'],
    ['track:population:1'],
  ])('throws on %j, an id of no known form (C3)', (id) => {
    expect(() => profileAbove(id)).toThrow(/not a profile id/);
    expect(() => profileKindOf(id)).toThrow(/not a profile id/);
  });
});
