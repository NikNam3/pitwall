// Race model Plan 2 Task M5 (delegated `profiles/defaults.ts`): the AI drivers' rating default (R60, R70; review L9, M8;
// C62a, C62b). Each AI driver's `driver-pace.offset` declared default is `driver-pace.ratingGuess · (ratings.pace −
// ratings.paceRef)`, from the ratings file, source "ratings file"; `ratings.paceRef` (r_ref) is the grid's mean pace
// rating of the file. It follows the file; a learned value does not. The store on a temporary data dir with the
// catalogue's four entries and the synthetic ratings file (`../support.ts`; C84).
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import { type ProfileValue, type RatingsFile } from '@pitwall/domain';
import { learned, opener, RATINGS, tempDataDir } from '../support.ts';

const KEYS = ['driver-pace.offset', 'driver-pace.ratingGuess', 'ratings.pace', 'ratings.paceRef'];
const ENTRIES = ALL_ENTRIES.filter((e) => KEYS.includes(e.key));
/** β_guess as the catalogue declares it (R60). */
const RATING_GUESS = -0.00026;

/** A resolved value's number; `NaN` when it is unknown or missing. */
const num = (v: ProfileValue | undefined): number => (v !== undefined && v.value.known ? v.value.value : Number.NaN);

const stores = opener();
afterEach(() => stores.closeAll());

/** The synthetic ratings file with driver 3's pace rating `pace`. */
const withPace3 = (pace: number): RatingsFile => ({ ...RATINGS, drivers: { ...RATINGS.drivers, '3': { ...RATINGS.drivers['3']!, pace } } });

describe('the AI drivers\' rating default (R70)', () => {
  it('uses the catalogue\'s entries', () => {
    expect(ENTRIES.map((e) => e.key).sort()).toEqual([...KEYS].sort());
  });

  it('r_ref is the grid\'s mean pace rating of the ratings file (review L9)', () => {
    // drivers 0 (85) and 3 (89) are rated, 7 has no pace rating
    const store = stores.open(tempDataDir(), { entries: ENTRIES });
    expect(num(store.resolved('driver:ai-population')['ratings.paceRef'])).toBeCloseTo(87, 12);
  });

  it('an AI driver\'s default is its rating × ratingGuess against paceRef', () => {
    const store = stores.open(tempDataDir(), { entries: ENTRIES });
    const three = store.resolved('driver:ai:3')['driver-pace.offset']!;
    expect(three.value.known).toBe(true);
    expect(num(three)).toBeCloseTo(RATING_GUESS * (89 - 87), 12);
    expect(three.resolvedFrom).toBe('declared');
    expect(three.source).toEqual({ kind: 'declared', from: expect.stringContaining('ratings file') });
    expect(num(store.resolved('driver:ai:0')['driver-pace.offset'])).toBeCloseTo(RATING_GUESS * (85 - 87), 12);
    // a person has no rating: the entry's own declared value (an offset: 0)
    expect(store.apply({ kind: 'profiles.person.create', name: 'Anna' })).toEqual({ ok: true });
    expect(store.resolved('driver:person:anna')['driver-pace.offset']!.value).toEqual({ known: true, value: 0, at: 0 });
  });

  it('a changed ratings file changes the default, not a learned value', () => {
    const dataDir = tempDataDir();
    const first = stores.open(dataDir, { entries: ENTRIES });
    first.saveLearned('driver:ai:0', { 'driver-pace.offset': learned(0.004, 0.002) });
    stores.closeAll();

    // driver 3's pace rating 89 → 95: r_ref 87 → 90
    const next = stores.open(dataDir, { entries: ENTRIES, ratings: withPace3(95) });
    expect(num(next.resolved('driver:ai-population')['ratings.paceRef'])).toBeCloseTo(90, 12);
    expect(num(next.resolved('driver:ai:3')['driver-pace.offset'])).toBeCloseTo(RATING_GUESS * (95 - 90), 12);
    const zero = next.resolved('driver:ai:0')['driver-pace.offset']!;
    expect(zero.resolvedFrom).toBe('learned');
    expect(num(zero)).toBe(0.004);
  });
});
