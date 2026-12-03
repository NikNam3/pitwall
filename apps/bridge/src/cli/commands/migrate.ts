// `pitwall migrate seat-links --data-dir <path> [--apply]` (race model Plan 2 Task M13; C59, C61, C62a, C62c; review
// J1, J4, J5): today's person files (`drivers/*.json`) become person profiles, one correction per stored session and
// linked human-driven seat, and per-profile exclusions. Without `--apply` it prints the plan and writes nothing. It takes
// only the data dir `--data-dir` names: never `PITWALL_DATA_DIR` nor the default one, and in Plan 2 only a check copy
// (S1's `check-data.marker`); it refuses beside a running bridge (`bridgeHolds`). Stored sessions are read through
// `readStoredSlices` (one feed per session, R29); a stale one is made current first by the CLI's own rebuild (C61).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { unknown, type CarKey, type SessionRef } from '@pitwall/domain';
import type { HumanSeat } from '../../profiles/migrate/seat-links.ts';
import { cliLogger, type CliIo } from '../io.ts';
import { UsageError } from '../usage.ts';
import { cliStoredSlices } from './profiles.ts';

/** The flags `pitwall migrate` reads. */
export type MigrateValues = { 'data-dir'?: string | undefined; apply?: boolean | undefined };

/** S1's mark of a check copy: Plan 2 migrates nothing else. */
export const CHECK_DATA_MARKER = 'check-data.marker';

const sessionText = (r: SessionRef): string => `${r.sessionUid}/${r.weekendId}`;
const seatText = (s: CarKey): string => `team ${s.teamId} race number ${s.raceNumber}`;

/** Why `dataDir` may not be migrated here; `undefined` when it may. */
function refusalOf(dataDir: string, env: CliIo['env']): string | undefined {
  const root = resolve(dataDir);
  const defaultDir = resolve(join(env['HOME'] ?? homedir(), '.local', 'share', 'pitwall'));
  if (root === defaultDir) return `${dataDir} is the default data dir: migrate seat-links takes only a check copy`;
  const set = env['PITWALL_DATA_DIR'];
  if (set !== undefined && set !== '' && resolve(set) === root) return `${dataDir} is PITWALL_DATA_DIR: migrate seat-links takes only a check copy`;
  if (!existsSync(join(root, CHECK_DATA_MARKER))) return `${dataDir} holds no ${CHECK_DATA_MARKER}: migrate seat-links takes only a check copy`;
  return undefined;
}

export async function run(positionals: string[], values: MigrateValues, io: CliIo): Promise<number> {
  const [what, ...extra] = positionals;
  if (what !== 'seat-links') throw new UsageError(what === undefined ? 'migrate needs a migration: seat-links' : `unknown migration "${what}"`);
  if (extra.length > 0) throw new UsageError(`migrate seat-links takes no arguments, got "${extra.join(' ')}"`);
  const given = values['data-dir'];
  if (given === undefined || given === '') {
    io.err('pitwall: migrate seat-links needs --data-dir <path> (it never takes PITWALL_DATA_DIR or the default data dir)');
    return 1;
  }
  const refusal = refusalOf(given, io.env);
  if (refusal !== undefined) {
    io.err(`pitwall: ${refusal}; nothing written`);
    return 1;
  }
  const root = resolve(given);
  const { bridgeHolds, bridgeLockPath } = await import('../../profiles/data-lock.ts');
  const holder = bridgeHolds(root);
  if (holder !== null) {
    io.err(`pitwall: a bridge holds the data dir ${root} (${bridgeLockPath(root)}, pid ${holder.pid}): stop it first; nothing written`);
    return 1;
  }

  const [
    { FEATURES },
    { loadFeatureConfig },
    { openDatabase },
    { rulesVersion, SOURCE_ROOT },
    { WeekendRepository },
    { StaleSessions },
    { readCorrection },
    { findProfileFiles },
    { applySeatLinks, correctedKey, planSeatLinks, readPersonFiles, readSeatLinksMap },
  ] = await Promise.all([
    import('../../features/index.generated.ts'),
    import('../../feature-config.ts'),
    import('../../storage/db.ts'),
    import('../../storage/rules-version.ts'),
    import('../../storage/weekend-repository.ts'),
    import('../rebuild-database.ts'),
    import('../../profiles/association/corrections.ts'),
    import('../../profiles/files.ts'),
    import('../../profiles/migrate/seat-links.ts'),
  ]);

  const { persons, skipped: notPersons } = readPersonFiles(root);
  for (const path of notPersons) io.err(`pitwall: ${path} is no person file: left out`);

  // Every stored session with its human-driven seats (C17's car-driver spans, through the slice's role frames).
  const sessions: { ref: SessionRef; startedAt: string; humanSeats: HumanSeat[] }[] = [];
  const dbPath = join(root, 'pitwall.db');
  if (existsSync(dbPath)) {
    const db = openDatabase(dbPath);
    try {
      const version = await rulesVersion(SOURCE_ROOT);
      const repo = new WeekendRepository(db, { rulesVersion: version, log: cliLogger(io, 'warn') });
      let stale: InstanceType<typeof StaleSessions> | undefined;
      const rebuild = async (refs: SessionRef[]): Promise<void> => {
        stale ??= new StaleSessions(db, loadFeatureConfig(root, FEATURES), io, version);
        for (const ref of refs) {
          for (const row of repo.sessionsOf(ref.weekendId)) {
            if (row.sessionUid === ref.sessionUid && row.complete && row.rulesVersion !== version) await stale.rebuild(row);
          }
        }
      };
      const set = await cliStoredSlices({
        repo, weekendIds: repo.weekendIds(), track: () => unknown('notApplicable'), warn: (text) => io.err(`pitwall: ${text}`),
        rulesVersion: version, dataDir: root, rebuild, err: (line) => io.err(line),
      });
      for (const s of set.skipped) io.err(`pitwall: stored session ${sessionText(s.ref)} not read (${s.why}): no correction for it`);
      for (const { ref, slice } of set.sessions) {
        const row = repo.sessionOf({ sessionUid: ref.sessionUid, weekendId: ref.weekendId, playerCar: slice.feedCar });
        if (row === undefined) continue;
        const humanSeats = slice.roleFrames.flatMap((r) => {
          const car = row.cars.find((c) => c.carId === r.car);
          return r.human.length === 0 || car === undefined ? [] : [{ teamId: car.carKey.teamId, raceNumber: car.carKey.raceNumber, car: r.car }];
        });
        sessions.push({ ref: { sessionUid: ref.sessionUid, weekendId: ref.weekendId }, startedAt: slice.startedAt, humanSeats });
      }
    } finally {
      db.close();
    }
  }

  // What the data dir holds already: the map, every corrected human role (C62c: the user's own correction wins), the person profiles.
  const corrected = new Set<string>();
  for (const s of sessions) {
    for (const r of readCorrection(root, s.ref)?.roles ?? []) if (r.role.kind === 'humanDriver') corrected.add(correctedKey(s.ref, r.role.car));
  }
  const profiles = new Set(findProfileFiles(root).filter((f) => f.type === 'driver').map((f) => f.id));

  let plan;
  try {
    plan = planSeatLinks(persons, sessions, { persons: readSeatLinksMap(root), corrected, profiles });
  } catch (error) {
    io.err(`pitwall: ${error instanceof Error ? error.message : String(error)}; nothing written`);
    return 1;
  }

  io.out(`seat-link migration of ${root}${values.apply === true ? '' : ' (plan only: run with --apply to write it)'}`);
  io.out('persons:');
  for (const p of plan.persons) io.out(`  ${p.from} → ${p.profile}${p.created ? ' (new)' : ' (exists)'}`);
  io.out('corrections:');
  for (const c of plan.corrections) io.out(`  ${sessionText(c.session)} ${seatText(c.seat)} → ${c.profile} (committed ${c.committedAt})`);
  io.out('exclusions:');
  for (const e of plan.exclusions) io.out(`  ${e.profile}: ${sessionText(e.session)}`);
  if (values.apply !== true) return 0;

  applySeatLinks(root, plan);
  io.out(`written: ${plan.persons.filter((p) => p.created).length} profiles, ${plan.corrections.length} corrections`);
  return 0;
}
