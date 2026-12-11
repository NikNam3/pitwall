// The default profiles and the declared defaults (C3, C62a, C62b): which profiles the bridge creates, which entries a
// profile holds, and an entry's declared default in one profile: the declaration's own value, or, for a value a committed
// file holds per thing, that thing's file's (a track's track file, an AI driver's ratings; the track population's: the
// mean over the committed track files), the entry's `otherwise` where no file holds it and one is declared (R94), else
// `unknown('notApplicable')`. Never a parent's value: parents enter only through the owning estimator (C43).
import { readdirSync } from 'node:fs';
import {
  known, profileKindOf, unknown,
  type EntryDeclaration, type Known, type ProfileId, type ProfileValue, type RatingsFile, type TrackFile,
} from '@pitwall/domain';
import { aiRatingDefault } from '@pitwall/analysis';
import { typeOfId } from './files.ts';

/**
 * The committed track files the store reads its file-based defaults from (C62b): every track id that has a file, and
 * the file per track id (`unknown('notApplicable')` without a valid one, as `loadTrackFile`).
 */
export type TrackFiles = {
  ids(): readonly number[];
  get(trackId: number): Known<TrackFile>;
};

/** The committed track files of `dir` (`data/tracks/<trackId>.json`), each read through `load` (`loadTrackFile`). */
export function committedTrackFiles(dir: string, load: (trackId: number, dir: string) => Known<TrackFile>): TrackFiles {
  const ids = readdirSync(dir).filter((name) => /^\d+\.json$/.test(name)).map((name) => Number(name.slice(0, -'.json'.length))).sort((a, b) => a - b);
  const files = new Map<number, Known<TrackFile>>();
  return {
    ids: () => ids,
    get: (trackId) => {
      const cached = files.get(trackId);
      if (cached !== undefined) return cached;
      const file = ids.includes(trackId) ? load(trackId, dir) : unknown('notApplicable');
      files.set(trackId, file);
      return file;
    },
  };
}

/**
 * What the declared defaults are read from: the track files, the ratings file and, for the AI drivers' rating default
 * (R70), the declared entries (`driver-pace.ratingGuess`'s declared value; without them an AI driver's push pace takes
 * the entry's own declared value).
 */
export type DefaultSources = { tracks: TrackFiles; ratings: RatingsFile; entries?: readonly EntryDeclaration[] };

/** The four population profiles and driver defaults (contract changes 2, 3), created by the bridge. */
export const POPULATION_IDS: readonly ProfileId[] = ['track:population', 'car:population', 'tyre:population', 'driver:ai-population', 'driver:defaults'];
/** The F1 teams of the game (team ids 0–9): every other team id gets its profile once a session names it. */
export const F1_TEAM_IDS: readonly number[] = Array.from({ length: 10 }, (_, i) => i);
/** The actual compounds: inter 7, wet 8 and the slicks 16–22 (F1 25 UDP spec). */
export const ACTUAL_COMPOUNDS: readonly number[] = [7, 8, 16, 17, 18, 19, 20, 21, 22];

const COMPOUND_NAMES: Readonly<Record<number, string>> = { 7: 'Inter', 8: 'Wet', 16: 'C5', 17: 'C4', 18: 'C3', 19: 'C2', 20: 'C1', 21: 'C0', 22: 'C6' };
const POPULATION_NAMES: Readonly<Record<ProfileId, string>> = {
  'track:population': 'Track population', 'car:population': 'Car population', 'tyre:population': 'Tyre population',
  'driver:ai-population': 'AI driver population', 'driver:defaults': 'Driver defaults',
};

/** The game id in `track:<id>`, `car:<id>`, `tyre:<id>` or `driver:ai:<id>`; `undefined` for any other profile. */
export function gameIdOf(id: ProfileId): number | undefined {
  const kind = profileKindOf(id);
  if (kind === 'track' || kind === 'car' || kind === 'slick' || kind === 'inter' || kind === 'wet' || kind === 'aiDriver') return Number(id.split(':').at(-1));
  return undefined;
}

/** The name a profile the bridge creates gets: the track file's or ratings file's where it holds one. */
export function defaultName(id: ProfileId, sources: DefaultSources): string {
  const population = POPULATION_NAMES[id];
  if (population !== undefined) return population;
  const gameId = gameIdOf(id) ?? -1;
  switch (profileKindOf(id)) {
    case 'track': {
      const file = sources.tracks.get(gameId);
      return file.known ? file.value.name : `Track ${gameId}`;
    }
    case 'car': return `Team ${gameId}`;
    case 'aiDriver': return sources.ratings.drivers[String(gameId)]?.name ?? `AI driver ${gameId}`;
    case 'slick': case 'inter': case 'wet': return COMPOUND_NAMES[gameId] ?? `Compound ${gameId}`;
    default: return id;
  }
}

/**
 * Whether profile `id` holds `entry`: an each-entry every profile of its type (the populations included), a population
 * entry only its holders (C62a; a driver entry's τ between and race-length spreads both driver populations, R61, review K9).
 */
export function holds(entry: EntryDeclaration, id: ProfileId): boolean {
  if (typeOfId(id) !== entry.type) return false;
  return entry.scope === 'each' || (entry.holders ?? [entry.holder]).includes(id);
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NOT_APPLICABLE = Symbol('notApplicable');

/** Steps through `Known` (an unknown one ends the walk) and `TrackDefault` (`{ value, source }`) wrappers. */
function unwrap(value: unknown): unknown {
  let current = value;
  for (;;) {
    if (isRec(current) && typeof current['known'] === 'boolean') {
      if (current['known'] !== true) return NOT_APPLICABLE;
      current = current['value'];
    } else if (isRec(current) && 'value' in current && typeof current['source'] === 'string' && Object.keys(current).length === 2) {
      current = current['value'];
    } else return current;
  }
}

/** The number at the dot path `field` of a track file, through its wrappers (`defaults.pitLossMs.green`); `undefined` where there is none. */
function trackField(file: TrackFile, field: string): number | undefined {
  let current: unknown = file;
  for (const part of field.split('.')) {
    current = unwrap(current);
    if (!isRec(current) || !Object.hasOwn(current, part)) return undefined;
    current = current[part];
  }
  current = unwrap(current);
  return typeof current === 'number' && Number.isFinite(current) ? current : undefined;
}

const TRACK_POPULATION: ProfileId = 'track:population';

/**
 * The track population's value of a track-file field (POPFILE ruling (a)): the mean of `field` over every committed track
 * file that holds it, with the number of files; `undefined` where none holds it (as `ratingsMean` for the ratings file).
 */
function trackFilesMean(field: string, tracks: TrackFiles): { mean: number; n: number } | undefined {
  const values = tracks.ids().flatMap((trackId) => {
    const file = tracks.get(trackId);
    const v = file.known ? trackField(file.value, field) : undefined;
    return v === undefined ? [] : [v];
  });
  return values.length === 0 ? undefined : { mean: values.reduce((a, b) => a + b, 0) / values.length, n: values.length };
}

/**
 * The number a committed file holds for profile `id` at `field`; `undefined` where the thing has no file or the file
 * lacks it. The track population's value of a track-file field = the mean over the committed track files (`trackFilesMean`).
 */
function fileValue(declared: { file: 'track' | 'ratings'; field: string }, id: ProfileId, sources: DefaultSources): number | undefined {
  if (declared.file === 'track' && id === TRACK_POPULATION) return trackFilesMean(declared.field, sources.tracks)?.mean;
  const kind = profileKindOf(id);
  const gameId = gameIdOf(id);
  if (gameId === undefined) return undefined;
  if (declared.file === 'track') {
    if (kind !== 'track') return undefined;
    const file = sources.tracks.get(gameId);
    return file.known ? trackField(file.value, declared.field) : undefined;
  }
  if (kind !== 'aiDriver') return undefined;
  const ratings: unknown = sources.ratings.drivers[String(gameId)];
  const value = isRec(ratings) ? ratings[declared.field] : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Every finite value of a ratings-file field over the drivers the file rates in it. */
function ratedValues(field: 'pace', ratings: RatingsFile): number[] {
  return Object.values(ratings.drivers as Record<string, unknown>).flatMap((d) => {
    const v = isRec(d) ? d[field] : undefined;
    return typeof v === 'number' && Number.isFinite(v) ? [v] : [];
  });
}

/** The grid's mean of a ratings-file field over every driver the file rates in it (r_ref, R70; review L9); `undefined` with none. */
function ratingsMean(field: 'pace', ratings: RatingsFile): number | undefined {
  const rated = ratedValues(field, ratings);
  return rated.length === 0 ? undefined : rated.reduce((a, b) => a + b, 0) / rated.length;
}

/**
 * The grid's standard deviation of a ratings-file field over every driver the file rates in it, the population sd (n
 * denominator: the grid is the population; the ratings' spread, math §4); `undefined` with none.
 */
function ratingsSd(field: 'pace', ratings: RatingsFile): number | undefined {
  const rated = ratedValues(field, ratings);
  const mean = ratingsMean(field, ratings);
  return mean === undefined ? undefined : Math.sqrt(rated.reduce((a, v) => a + (v - mean) ** 2, 0) / rated.length);
}

/**
 * The AI drivers' rating default (R60, R70): an AI driver's push pace `driver-pace.offset` defaults to
 * `driver-pace.ratingGuess · (ratings.pace − ratings.paceRef)` from the ratings file, β_guess its declared value (never
 * learned) and r_ref the grid's mean pace rating; it follows the file, a learned value does not.
 */
const RATING_DEFAULT = { key: 'driver-pace.offset', guess: 'driver-pace.ratingGuess', field: 'pace' } as const;

/** An AI driver's rating default (`RATING_DEFAULT`); `undefined` when the file rates it not or no β_guess is declared. */
function ratingDefault(id: ProfileId, sources: DefaultSources): number | undefined {
  const guess = sources.entries?.find((e) => e.key === RATING_DEFAULT.guess)?.declared;
  const beta = guess !== undefined && 'value' in guess && guess.value.known ? guess.value.value : undefined;
  const pace = fileValue({ file: 'ratings', field: RATING_DEFAULT.field }, id, sources);
  const ref = ratingsMean(RATING_DEFAULT.field, sources.ratings);
  const orUnknown = (v: number | undefined): Known<number> => (v === undefined ? unknown('notApplicable') : known(v, 0));
  const value = aiRatingDefault(orUnknown(beta), orUnknown(pace), orUnknown(ref));
  return value.known ? value.value : undefined;
}

/**
 * The entry's declared default in profile `id` (C62a, C62b): its value ± its declared spread; a value no source holds
 * is `unknown('notApplicable')` with spreads 0 (C3). A declared default rests on no session: `df` 0. An AI driver's push
 * pace is its rating default (R70), source "ratings file".
 */
export function declaredValue(entry: EntryDeclaration, id: ProfileId, sources: DefaultSources): ProfileValue {
  const { declared } = entry;
  const rating = entry.key === RATING_DEFAULT.key && profileKindOf(id) === 'aiDriver' ? ratingDefault(id, sources) : undefined;
  const orUnknown = (v: number | undefined): Known<number> => (v === undefined ? unknown('notApplicable') : known(v, 0));
  const filed = 'file' in declared ? fileValue(declared, id, sources) : undefined;
  // R94: a file-defaulted entry's `otherwise` where the file gives no value (the thing's file lacks the field; for the
  // track population, no committed file holds it)
  const otherwise = 'file' in declared && filed === undefined && rating === undefined ? declared.otherwise : undefined;
  const value: Known<number> =
    rating !== undefined
      ? known(rating, 0)
      : otherwise !== undefined
        ? otherwise.value
        : 'file' in declared
          ? orUnknown(filed)
          : 'value' in declared
            ? declared.value
            : 'ratingsMean' in declared
              ? orUnknown(ratingsMean(declared.ratingsMean, sources.ratings))
              : orUnknown(ratingsSd(declared.ratingsSd, sources.ratings));
  const spread = value.known ? (otherwise?.spread ?? declared.spread) : 0;
  const populationMean = 'file' in declared && declared.file === 'track' && id === TRACK_POPULATION
    ? trackFilesMean(declared.field, sources.tracks)
    : undefined;
  const from = rating !== undefined
    ? `ratings file: ${RATING_DEFAULT.guess} × (ratings.pace − ratings.paceRef) of ${sources.ratings.version} (R70)`
    : otherwise !== undefined
      ? `${otherwise.from.kind}: ${otherwise.from.note}`
      : populationMean !== undefined && 'file' in declared
        ? `track files: mean of ${declared.field} over ${populationMean.n} files`
        : `${declared.from.kind}: ${declared.from.note}`;
  // R85, ruling Q4 a: the source names the committed file only for a value that file states for this thing; never an
  // `otherwise`, a rating default (a computation over the file) or the track population's mean (no one file states it)
  const file = 'file' in declared && filed !== undefined && rating === undefined && populationMean === undefined ? declared.file : undefined;
  return {
    value, total: spread, own: spread, df: 0, spreadKind: 'parameter', sensitivities: {},
    source: { kind: 'declared', from, ...(file !== undefined && { file }) }, stale: false,
  };
}
