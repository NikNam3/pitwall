// The default profiles and the declared defaults (C3, C62a, C62b): which profiles the bridge creates, which entries a
// profile holds, and an entry's declared default in one profile: the declaration's own value, or, for a value a committed
// file holds per thing, that thing's file's (a track's track file, an AI driver's ratings), `unknown('notApplicable')`
// where the file lacks it. Never a parent's value: parents enter only through the owning estimator (C43).
import { readdirSync } from 'node:fs';
import {
  known, profileKindOf, unknown,
  type EntryDeclaration, type Known, type ProfileId, type ProfileValue, type RatingsFile, type TrackFile,
} from '@pitwall/domain';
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

/** What the declared defaults are read from. */
export type DefaultSources = { tracks: TrackFiles; ratings: RatingsFile };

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

/** The number a committed file holds for profile `id` at `field`; `undefined` where the thing has no file or the file lacks it. */
function fileValue(declared: { file: 'track' | 'ratings'; field: string }, id: ProfileId, sources: DefaultSources): number | undefined {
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

/**
 * The entry's declared default in profile `id` (C62a, C62b): its value ± its declared spread; a value no source holds
 * is `unknown('notApplicable')` with spreads 0 (C3). A declared default rests on no session: `df` 0.
 */
export function declaredValue(entry: EntryDeclaration, id: ProfileId, sources: DefaultSources): ProfileValue {
  const { declared } = entry;
  const value: Known<number> =
    'file' in declared
      ? ((v) => (v === undefined ? unknown('notApplicable') : known(v, 0)))(fileValue(declared, id, sources))
      : 'value' in declared
        ? declared.value
        : // M5: the grid's mean of the ratings file's pace (R70)
          unknown('notApplicable');
  const spread = value.known ? declared.spread : 0;
  return {
    value, total: spread, own: spread, df: 0, spreadKind: 'parameter', sensitivities: {},
    source: { kind: 'declared', from: `${declared.from.kind}: ${declared.from.note}` }, stale: false,
  };
}
