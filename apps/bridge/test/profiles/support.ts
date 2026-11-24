// Shared fixtures of the profile store's tests (race-model Task M4; C84): synthetic entry declarations (the real
// catalogue is F8's), two synthetic track files (Zandvoort's committed copy and a variant), a synthetic ratings file,
// and a store on a fresh temporary data dir. No test reads the user's data dir, profile files or storage.
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  known, LEARN_HYPER_DEFAULTS, unknown,
  type EntryDeclaration, type EntryKey, type Known, type Profile, type ProfileId, type ProfileValue, type RatingsFile, type SessionRef, type TrackFile, type ValueRef, type ZeroPoint,
} from '@pitwall/domain';
import { zandvoortTrackFile } from '../../../../test-support/track.ts';
import type { TrackFiles } from '../../src/profiles/defaults.ts';
import { ProfileStore, type ProfileStoreDeps } from '../../src/profiles/store.ts';

// --- entries --------------------------------------------------------------------------------------------------------

const neutral = (value: number, spread: number): EntryDeclaration['declared'] => ({ value: known(value, 0), spread, from: { kind: 'neutral', note: 'test' } });

/** A track each-entry whose default comes from each track's own file (C62b). */
export const LANE: EntryDeclaration = {
  key: 'pit-loss.laneMs.green', type: 'track', owner: 'pit-loss', estimator: 'pit-loss.lane', unit: 'ms', range: [0, 60_000], scope: 'each',
  declared: { file: 'track', field: 'defaults.pitLossMs.green', spread: 1500, from: { kind: 'file', note: 'track file' } },
  kind: 1, between: true, teaches: ['race'], conditions: ['neutralisation'],
};
/** Its population entry: how tracks differ (holder `track:population`). */
export const LANE_TAU: EntryDeclaration = {
  key: 'pit-loss.laneMs.green.tauBetween', type: 'track', owner: 'pit-loss', estimator: 'pit-loss.lane', unit: 'ms', range: [0, 20_000], scope: 'population', holder: 'track:population',
  declared: neutral(1500, 1500), kind: 3, between: false, teaches: ['race'], conditions: [],
};
export const CAR_OFFSET: EntryDeclaration = {
  key: 'car-pace.offset', type: 'car', owner: 'car-pace', estimator: 'car-pace.offset', unit: 'pctLap', range: [-0.05, 0.05], scope: 'each',
  declared: neutral(0, 0.0125), kind: 2, in: 'driver-pace.offset', between: true, teaches: ['practice', 'qualifying', 'race'], conditions: [],
};
export const CAR_OFFSET_TAU: EntryDeclaration = {
  key: 'car-pace.offset.tauBetween', type: 'car', owner: 'car-pace', estimator: 'car-pace.offset', unit: 'pctLap', range: [0, 0.05], scope: 'population', holder: 'car:population',
  declared: neutral(0.01, 0.0125), kind: 3, between: false, teaches: ['practice', 'qualifying', 'race'], conditions: [],
};
export const FRESH: EntryDeclaration = {
  key: 'tyre-pace.freshOffset', type: 'tyre', owner: 'tyre-pace', estimator: 'tyre-pace.fresh', unit: 'pctLap', range: [-0.05, 0.05], scope: 'each',
  declared: neutral(0, 0.025), kind: 3, between: true, teaches: ['practice', 'race'], conditions: ['wetness'],
};
export const FRESH_TAU: EntryDeclaration = {
  key: 'tyre-pace.freshOffset.tauBetween', type: 'tyre', owner: 'tyre-pace', estimator: 'tyre-pace.fresh', unit: 'pctLap', range: [0, 0.05], scope: 'population', holder: 'tyre:population',
  declared: neutral(0.01, 0.0125), kind: 3, between: false, teaches: ['practice', 'race'], conditions: [],
};
/** A driver each-entry acting on every driver's frames, with its between spread held by the AI driver population (and, P1, driver defaults). */
export const STOP: EntryDeclaration = {
  key: 'pit-stop.stopMs', type: 'driver', owner: 'pit-stop', estimator: 'pit-stop.stop', unit: 'ms', range: [1000, 10_000], scope: 'each', frames: 'both',
  declared: { value: known(3320, 0), spread: 1000, from: { kind: 'research', note: 'research 26 §2' } },
  kind: 1, between: true, teaches: ['race'], conditions: [],
};
/**
 * Its between spread, held by both driver populations (R61, review K9): `holder` names the first; until P1's `holds()`
 * reads `holders`, it resolves in `driver:ai-population` only.
 */
export const STOP_TAU: EntryDeclaration = {
  key: 'pit-stop.stopMs.tauBetween', type: 'driver', owner: 'pit-stop', estimator: 'pit-stop.stop', unit: 'ms', range: [0, 5000], scope: 'population',
  holder: 'driver:ai-population', holders: ['driver:ai-population', 'driver:defaults'], frames: 'both',
  declared: neutral(300, 1250), kind: 3, between: false, teaches: ['race'], conditions: [],
};
/** A population entry held by driver defaults alone (a synthetic stand-in: the second driver population's own value). */
export const DEFAULTS_ONLY: EntryDeclaration = {
  key: 'pit-stop.defaultsOnly', type: 'driver', owner: 'pit-stop', estimator: 'pit-stop.stop', unit: 'ms', range: [0, 5000], scope: 'population', holder: 'driver:defaults', frames: 'human',
  declared: neutral(500, 1250), kind: 3, between: false, teaches: ['race'], conditions: [],
};
/** A driver each-entry whose default comes from the ratings file, per AI driver (C62b). */
export const PACE_RATING: EntryDeclaration = {
  key: 'ratings.pace', type: 'driver', owner: 'ratings', estimator: 'ratings.game-stated', unit: 'count', range: [0, 100], scope: 'each', frames: 'ai',
  declared: { file: 'ratings', field: 'pace', spread: 0, from: { kind: 'file', note: 'ratings file' } },
  kind: 3, between: false, teaches: [], conditions: [],
};

export const ENTRIES: readonly EntryDeclaration[] = [LANE, LANE_TAU, CAR_OFFSET, CAR_OFFSET_TAU, FRESH, FRESH_TAU, STOP, STOP_TAU, DEFAULTS_ONLY, PACE_RATING];

// --- committed-file stand-ins ---------------------------------------------------------------------------------------

export const ZANDVOORT = 26;
export const OTHER_TRACK = 10;
export const NO_FILE_TRACK = 99;
/** Zandvoort's green lane loss in its committed file. */
export const ZANDVOORT_LANE_MS = 17_019;
export const OTHER_LANE_MS = 21_000;

function otherTrackFile(): TrackFile {
  const file = zandvoortTrackFile();
  return {
    ...file, trackId: OTHER_TRACK, name: 'Other',
    defaults: { ...file.defaults, pitLossMs: { ...file.defaults.pitLossMs, green: known({ value: OTHER_LANE_MS, source: 'test' }, 0) } },
  };
}

/** Track files for Zandvoort (26) and a variant (10); every other track has none. */
export function trackFiles(): TrackFiles {
  const files = new Map<number, TrackFile>([[ZANDVOORT, zandvoortTrackFile()], [OTHER_TRACK, otherTrackFile()]]);
  return {
    ids: () => [...files.keys()],
    get: (trackId) => {
      const file = files.get(trackId);
      return file === undefined ? unknown('notApplicable') : known(file, 0);
    },
  };
}

const rated = (name: string, pace: number | null) => ({ name, idFrom: 'participants' as const, overall: pace, pace, awareness: pace, experience: pace, racecraft: pace });
/** Drivers 0 (pace 85) and 3 (pace 89) rated, 7 listed without a pace rating. */
export const RATINGS: RatingsFile = {
  version: 'test-ratings', gameVersions: [], source: 'test', publishedAt: '2026-05-20',
  drivers: { '0': rated('SAINZ', 85), '3': rated('ALONSO', 89), '7': rated('UNRATED', null) },
};

export const CAR_SUM: ZeroPoint = {
  id: 'car-sum-0', key: 'car-pace.offset', value: 0, note: 'test',
  on: { meanOver: { kind: 'car', version: 'f1-25-teams', members: Array.from({ length: 10 }, (_, i) => `car:${i}`) } },
};

/** What the stored sessions name (beyond the defaults): track 99 (no file), team 104 (beyond 0–9), AI driver 150 (not in the ratings file). */
export const STORED = { trackIds: [ZANDVOORT, NO_FILE_TRACK], teamIds: [0, 3, 104], aiDriverIds: [0, 150] };

/** Every profile `open` creates from these deps. */
export const EXPECTED_IDS: readonly ProfileId[] = [
  'track:26', 'track:10', 'track:99', 'track:population',
  ...Array.from({ length: 10 }, (_, i) => `car:${i}`), 'car:104', 'car:population',
  'tyre:7', 'tyre:8', 'tyre:16', 'tyre:17', 'tyre:18', 'tyre:19', 'tyre:20', 'tyre:21', 'tyre:22', 'tyre:population',
  'driver:ai:0', 'driver:ai:3', 'driver:ai:7', 'driver:ai:150', 'driver:ai-population', 'driver:defaults',
];

// --- the store on a temporary data dir ------------------------------------------------------------------------------

export const tempDataDir = (): string => mkdtempSync(join(tmpdir(), 'pitwall-profiles-'));

export function deps(overrides: Partial<ProfileStoreDeps> = {}): ProfileStoreDeps {
  return { entries: ENTRIES, tracks: trackFiles(), ratings: RATINGS, stored: () => STORED, zeroPoints: [CAR_SUM], ...overrides };
}

/** Opens stores on data dirs and closes every one of them after the test. */
export function opener() {
  const open: ProfileStore[] = [];
  return {
    open: (dataDir: string, overrides: Partial<ProfileStoreDeps> = {}): ProfileStore => {
      const store = ProfileStore.open(dataDir, deps(overrides));
      open.push(store);
      return store;
    },
    closeAll: () => { for (const store of open.splice(0)) store.close(); },
  };
}

/** `PITWALL_DATA_DIR/profiles/<type>/<id-with-colons-as-underscores>.json`. */
export const profilePath = (dataDir: string, id: ProfileId): string => join(dataDir, 'profiles', id.split(':')[0] ?? '', `${id.replaceAll(':', '_')}.json`);

/** Every profile file under the data dir with its text and modification time. */
export function profileFiles(dataDir: string): Map<string, { text: string; mtimeMs: number }> {
  const root = join(dataDir, 'profiles');
  const files = new Map<string, { text: string; mtimeMs: number }>();
  for (const type of readdirSync(root)) {
    for (const name of readdirSync(join(root, type))) {
      const path = join(root, type, name);
      files.set(`${type}/${name}`, { text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs });
    }
  }
  return files;
}

export const readProfileFile = (dataDir: string, id: ProfileId): Profile => JSON.parse(readFileSync(profilePath(dataDir, id), 'utf8')) as Profile;

// --- values ---------------------------------------------------------------------------------------------------------

export const SESSION_A: SessionRef = { sessionUid: '4011121896695002375', weekendId: '548397152' };

/** A learned value: `value ± total`, using `used` (value → fingerprint), learned `against` the given zero points. */
export function learned(value: number | Known<number>, total: number, o: { used?: Record<ValueRef, string>; against?: string } = {}): ProfileValue {
  return {
    value: typeof value === 'number' ? known(value, 0) : value, total, own: total * 0.8, df: 4, spreadKind: 'parameter', sensitivities: {},
    source: {
      kind: 'learned', sessions: [{ ref: SESSION_A, stats: 'stats-a' }], used: o.used ?? {}, hyper: LEARN_HYPER_DEFAULTS,
      against: o.against ?? '', gameVersion: null, estimatorVersion: 1, learnedAt: '2026-11-22T12:00:00.000Z',
    },
    stale: false,
  };
}

/** A well-formed profile file of `id`, as the store writes one. */
export function profileJson(id: ProfileId, values: Record<EntryKey, ProfileValue> = {}): Profile {
  const type = id.split(':')[0] as Profile['type'];
  return { id, type, name: id, createdBy: 'pitwall', values, overrides: {}, excluded: [] };
}
