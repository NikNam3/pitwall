// `pitwall profiles check <estimatorId> [--leave session|round] [--track <id>] [--from-neutral] [--json <file>]
// [--against <file>]` (race model Plan 1 Task M11; design §13; the amended default rule 4): the held-out check of one
// estimator over the complete stored sessions, read through the weekend repository as projections (C28), each made
// current first (C61), with the values it fixes from the profile files, resolved as the profile store resolves them
// (`--from-neutral`: every value of the checked estimator's own entries replaced by its neutral start, game-stated ones
// kept). A diagnostic command (C47): it stores and publishes nothing; `--json` writes the report to the file it names.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEARN_HYPER_DEFAULTS, type Association, type ProfileId, type SessionRef } from '@pitwall/domain';
import type { Estimator } from '@pitwall/engine/readers';
import type { TodaysNumbers } from '../../profiles/check/report.ts';
import type { ReadStoredSlicesOptions, StoredSliceSet } from '../../profiles/slices.ts';
import { cliLogger, type CliIo } from '../io.ts';
import { UsageError } from '../usage.ts';

/** The options of `pitwall profiles check`. */
export type CheckOptions = { estimator: string; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string };

/** The flags `pitwall profiles` reads. */
export type ProfilesValues = { leave?: string | undefined; track?: string | undefined; 'from-neutral'?: boolean | undefined; json?: string | undefined; against?: string | undefined };

/** `check <estimatorId>` with its flags (`--leave` defaults to `session`); a usage error otherwise. */
export function parseCheckArgs(positionals: readonly string[], values: ProfilesValues): CheckOptions {
  const [verb, estimator, ...extra] = positionals;
  if (verb !== 'check') throw new UsageError(verb === undefined ? 'profiles needs a command: check' : `unknown profiles command "${verb}"`);
  if (estimator === undefined || estimator === '') throw new UsageError('profiles check needs an estimator id');
  if (extra.length > 0) throw new UsageError(`profiles check takes one estimator id, got also "${extra.join(' ')}"`);
  const leave = values.leave ?? 'session';
  if (leave !== 'session' && leave !== 'round') throw new UsageError(`--leave is session or round, got "${leave}"`);
  if (values.track !== undefined && !/^\d+$/.test(values.track)) throw new UsageError(`--track is a track id (a whole number), got "${values.track}"`);
  return {
    estimator,
    leave,
    ...(values.track !== undefined && { track: Number(values.track) }),
    fromNeutral: values['from-neutral'] === true,
    ...(values.json !== undefined && { json: values.json }),
    ...(values.against !== undefined && { against: values.against }),
  };
}

/** The registered estimator `id`; a usage error naming the registered ids otherwise. */
export function findEstimator(id: string, estimators: readonly Estimator<unknown>[]): Estimator<unknown> {
  const found = estimators.find((e) => e.id === id);
  if (found !== undefined) return found;
  const ids = estimators.map((e) => e.id).sort();
  throw new UsageError(`no estimator "${id}"; registered: ${ids.length === 0 ? 'none' : ids.join(', ')}`);
}

/** Today's numbers of `--against <file>`: `{ meanAbs?, coverage80? }`. */
function readAgainst(path: string): TodaysNumbers {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new UsageError(`--against ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new UsageError(`--against ${path}: not an object { meanAbs?, coverage80? }`);
  const out: TodaysNumbers = {};
  for (const name of ['meanAbs', 'coverage80'] as const) {
    const v = (json as Record<string, unknown>)[name];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new UsageError(`--against ${path}: ${name} is not a number`);
    out[name] = v;
  }
  return out;
}

/**
 * The stored slices a diagnostic CLI (`profiles check|learn`, `score`) reads (handoff Q6 b; C61 "one rebuild service"):
 * beside a bridge (`bridgeHolds(dataDir)`) it rebuilds nothing, reads the current sessions and lists each stale one it
 * skipped on `err`; without one each stale session is made current through `rebuild` (the CLI's own rebuild) first.
 */
export async function cliStoredSlices(
  _o: Omit<ReadStoredSlicesOptions, 'stale'> & { dataDir: string; rebuild: (refs: SessionRef[]) => Promise<void>; err: (line: string) => void },
): Promise<StoredSliceSet> {
  throw new Error('M12 implement phase');
}

/** Every profile an association names for a role. */
const profilesOf = (a: Association): ProfileId[] =>
  [a.track, ...a.car, ...Object.values(a.tyre), ...a.aiDriver, ...a.humanDriver].filter((p): p is ProfileId => p !== null);

export async function run(positionals: string[], values: ProfilesValues, io: CliIo): Promise<number> {
  const o = parseCheckArgs(positionals, values);
  const against = o.against === undefined ? undefined : readAgainst(o.against);
  const [
    { ALL_ENTRIES, entryOf, neutralOf, ZERO_POINTS },
    { FEATURES },
    { loadFeatureConfig },
    { openDatabase },
    { rulesVersion, SOURCE_ROOT },
    { WeekendRepository },
    tracks,
    { StaleSessions },
    { committedTrackFiles, POPULATION_IDS },
    { ratingsFor },
    { dataRoot },
    { heldOut, startValues },
    { checkReport, reportText },
    { readCheckSessions },
    { readProfiles, resolvedOf },
  ] = await Promise.all([
    import('@pitwall/analysis'),
    import('../../features/index.generated.ts'),
    import('../../feature-config.ts'),
    import('../../storage/db.ts'),
    import('../../storage/rules-version.ts'),
    import('../../storage/weekend-repository.ts'),
    import('../../track-files/load.ts'),
    import('../rebuild-database.ts'),
    import('../../profiles/defaults.ts'),
    import('../../ratings-files/load.ts'),
    import('./score.ts'),
    import('../../profiles/check/held-out.ts'),
    import('../../profiles/check/report.ts'),
    import('../../profiles/check/stored-slices.ts'),
    import('../../profiles/check/resolved.ts'),
  ]);
  const estimator = findEstimator(o.estimator, FEATURES.flatMap((f) => f.estimators ?? []));
  const root = dataRoot(io.env);
  const dbPath = join(root, 'pitwall.db');
  if (!existsSync(dbPath)) {
    io.err(`pitwall: no database at ${dbPath}: no stored sessions to check`);
    return 1;
  }
  const warn = (text: string): void => io.err(`pitwall: ${text}`);
  const db = openDatabase(dbPath);
  try {
    const version = await rulesVersion(SOURCE_ROOT);
    const config = loadFeatureConfig(root, FEATURES);
    const stale = new StaleSessions(db, config, io, version);
    try {
      const repo = new WeekendRepository(db, { rulesVersion: version, rebuild: stale.rebuild, log: cliLogger(io, 'warn') });
      const weekendIds = db.prepare('SELECT DISTINCT weekend_id FROM sessions ORDER BY weekend_id').pluck().all() as string[];
      const sessions = await readCheckSessions({
        repo,
        weekendIds,
        track: (row) => (row.pwrecPath === null ? tracks.loadTrackFile(row.trackId, tracks.TRACKS_DIR) : tracks.recordingTrack(row.pwrecPath, row.trackId, tracks.TRACKS_DIR)),
        ...(o.track !== undefined && { trackId: o.track }),
        warn,
      });

      // The values it reads and fixes, as resolved; with --from-neutral its own entries (its τ entries included) at their neutral start.
      const ids = new Set<ProfileId>([...POPULATION_IDS, ...sessions.flatMap((s) => profilesOf(s.slice.association as Association))]);
      const resolved = resolvedOf(ids, readProfiles(root, ALL_ENTRIES, warn), {
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        tracks: committedTrackFiles(tracks.TRACKS_DIR, (trackId, dir) => tracks.loadTrackFile(trackId, dir)),
        ratings: ratingsFor(null).file,
      });
      const own = new Set([...estimator.entries, ...ALL_ENTRIES.filter((e) => e.estimator === estimator.id).map((e) => e.key)]);
      const read = startValues(resolved, { fromNeutral: o.fromNeutral, neutralOf: (key) => (own.has(key) ? neutralOf(key) : undefined) });

      const result = heldOut(estimator, sessions, o.leave, read, { config, hyper: LEARN_HYPER_DEFAULTS });
      const report = checkReport(result, {
        estimator: estimator.id,
        leave: o.leave,
        fromNeutral: o.fromNeutral,
        expectedOf: (key) => entryOf(key)?.expected,
        ...(against !== undefined && { against }),
      });
      io.out(`${sessions.length} stored sessions read${o.track === undefined ? '' : ` on track ${o.track}`}, ${sessions.filter((s) => s.open).length} of open rounds (predicted, never learned from)`);
      io.out(reportText(report));
      if (o.json !== undefined) writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
      return 0;
    } finally {
      await stale.close();
    }
  } finally {
    db.close();
  }
}
