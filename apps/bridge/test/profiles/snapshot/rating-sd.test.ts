// Task RATSD (delegated `profiles/defaults.ts`): the ratings' spread `ratings.paceSd` (math §4, the parents table: an AI
// driver the ratings file lacks sits at the AI population's mean, its τ widened by the ratings' spread × β_guess). Its
// declared default is the grid's standard deviation of the ratings file's `pace` over the drivers it rates, the
// population sd (n denominator: the grid is the population), ± 0, game-stated (never learned). Resolved beside
// `ratingsMean`'s r_ref. The committed ratings file (C84: a committed reference file), the synthetic one (`../support.ts`)
// and a one-driver file; the store on a temporary data dir.
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import { unknown, type EntryDeclaration, type ProfileValue, type RatingsFile } from '@pitwall/domain';
import { declaredValue, type DefaultSources } from '../../../src/profiles/defaults.ts';
import { ratingsFor } from '../../../src/ratings-files/load.ts';
import { opener, RATINGS, tempDataDir } from '../support.ts';

const KEY = 'ratings.paceSd';
const HOLDER = 'driver:ai-population';

/** The catalogue's declaration; a test without it fails on the missing entry. */
function entry(): EntryDeclaration {
  const e = ALL_ENTRIES.find((x) => x.key === KEY);
  if (e === undefined) throw new Error(`${KEY} is not in the catalogue`);
  return e;
}

/** The population sd (n denominator) of every finite `pace` the file rates, computed here from the file itself. */
function paceSdOf(file: RatingsFile): number {
  const values = Object.values(file.drivers as Record<string, Record<string, unknown>>)
    .map((d) => d['pace'])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length);
}

/** No track files: the ratings' spread reads none. */
const sources = (ratings: RatingsFile): DefaultSources => ({ tracks: { ids: () => [], get: () => unknown('notApplicable') }, ratings });

const num = (v: ProfileValue | undefined): number => (v !== undefined && v.value.known ? v.value.value : Number.NaN);

const stores = opener();
afterEach(() => stores.closeAll());

describe("the ratings' spread ratings.paceSd (RATSD; math §4)", () => {
  it("resolves to the committed ratings file's population sd of pace, ± 0, from the ratings file", () => {
    const { file } = ratingsFor(null);
    const sd = paceSdOf(file);
    expect(sd).toBeGreaterThan(0);
    const v = declaredValue(entry(), HOLDER, sources(file));
    expect(v.value.known).toBe(true);
    expect(num(v)).toBeCloseTo(sd, 12);
    expect([v.total, v.own, v.df]).toEqual([0, 0, 0]);
    expect(v.source).toEqual({ kind: 'declared', from: expect.stringContaining('ratingsSd') });
  });

  it('uses the n denominator: the synthetic file rates 85 and 89 (7 unrated), so 2', () => {
    expect(num(declaredValue(entry(), HOLDER, sources(RATINGS)))).toBeCloseTo(2, 12);
  });

  it('a ratings file with one rated driver gives 0', () => {
    const one: RatingsFile = { ...RATINGS, drivers: { '0': RATINGS.drivers['0']! } };
    const v = declaredValue(entry(), HOLDER, sources(one));
    expect(v.value.known).toBe(true);
    expect(num(v)).toBe(0);
  });

  it('a ratings file that rates no pace gives unknown (C3), never 0', () => {
    const none: RatingsFile = { ...RATINGS, drivers: { '7': RATINGS.drivers['7']! } };
    expect(declaredValue(entry(), HOLDER, sources(none)).value).toEqual(unknown('notApplicable'));
  });

  it('the store resolves it on the AI population only, from the declaration (never learned), and it follows the file', () => {
    const entries = [entry()];
    const dataDir = tempDataDir();
    const first = stores.open(dataDir, { entries });
    const held = first.resolved(HOLDER)[KEY];
    expect(num(held)).toBeCloseTo(2, 12);
    expect(held?.resolvedFrom).toBe('declared');
    expect(first.resolved('driver:defaults')[KEY]).toBeUndefined();
    expect(first.resolved('driver:ai:3')[KEY]).toBeUndefined();
    stores.closeAll();

    // driver 3's pace 89 → 95: the grid 85, 95, sd 5
    const wider: RatingsFile = { ...RATINGS, drivers: { ...RATINGS.drivers, '3': { ...RATINGS.drivers['3']!, pace: 95 } } };
    const next = stores.open(dataDir, { entries, ratings: wider });
    expect(num(next.resolved(HOLDER)[KEY])).toBeCloseTo(5, 12);
  });
});
