#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { StartupError } from '../startup-error.ts';
import { SchemaVersionError } from '../storage/schema-version-error.ts';
import { defaultIo, type CliIo } from './io.ts';
import { USAGE, UsageError } from './usage.ts';

const OPTIONS = {
  realtime: { type: 'boolean' },
  paused: { type: 'boolean' },
  speed: { type: 'string' },
  'at-lap': { type: 'string' },
  'at-time': { type: 'string' },
  dev: { type: 'boolean' },
  replay: { type: 'string' },
  carId: { type: 'string' },
  car: { type: 'string' },
  url: { type: 'string' },
  feed: { type: 'string' },
  weekend: { type: 'string' },
  topic: { type: 'string' },
  warnings: { type: 'boolean' },
  catalogue: { type: 'string' },
  name: { type: 'string' },
  json: { type: 'string' },
  leave: { type: 'string' },
  track: { type: 'string' },
  'from-neutral': { type: 'boolean' },
  all: { type: 'boolean' },
  threads: { type: 'string' },
  workers: { type: 'string' },
  preflight: { type: 'boolean' },
  'max-folds': { type: 'string' },
  exclude: { type: 'string' },
  against: { type: 'string' },
  compare: { type: 'string' },
  profiles: { type: 'string' },
  defaults: { type: 'string' },
  'leave-out-learn': { type: 'boolean' },
  'predictive-races': { type: 'string' },
  runs: { type: 'string' },
  practice: { type: 'string', multiple: true },
  qualifying: { type: 'string' },
  plan: { type: 'string' },
  laps: { type: 'string' },
  sets: { type: 'string' },
  'race-length': { type: 'string' },
  team: { type: 'string' },
  'data-dir': { type: 'string' },
  apply: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values'];
type Command = (positionals: string[], values: Values, io: CliIo) => Promise<number>;

/**
 * Each command's module, imported when it runs: a command loads only what it needs (`tap`, a WebSocket client, starts
 * without the engine and the features the bridge commands load). The error classes `startupMessage` checks live in
 * modules of their own, so the classifier loads neither the storage nor SQLite.
 */
const COMMANDS: Record<string, () => Promise<{ run: Command }>> = {
  live: () => import('./commands/live.ts'),
  replay: () => import('./commands/replay.ts'),
  dev: () => import('./commands/dev.ts'),
  tap: () => import('./commands/tap.ts'),
  reprocess: () => import('./commands/reprocess.ts'),
  import: () => import('./commands/import.ts'),
  where: () => import('./commands/where.ts'),
  'scan-situations': () => import('./commands/scan-situations.ts'),
  drivers: () => import('./commands/drivers.ts'),
  score: () => import('./commands/score.ts'),
  strategy: () => import('./commands/strategy.ts'),
  basis: () => import('./commands/basis.ts'),
  plans: () => import('./commands/plans.ts'),
  profiles: () => import('./commands/profiles.ts'),
  migrate: () => import('./commands/migrate.ts'),
};

/** SQLite codes of a file that is not (or no longer) a database. */
const BROKEN_DATABASE_CODES = ['SQLITE_NOTADB', 'SQLITE_CORRUPT'];

/** The message for a problem the user can act on, or undefined for a bug. */
function startupMessage(error: unknown): string | undefined {
  if (error instanceof StartupError) return error.message;
  if (error instanceof SchemaVersionError) return `${error.message}; run "pitwall reprocess"`;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && BROKEN_DATABASE_CODES.includes(code)) {
    return 'the database file is not a valid SQLite database; run "pitwall reprocess" to rebuild it';
  }
  return undefined;
}

/** Runs the command line and returns the exit code. */
export async function main(argv: readonly string[], io: CliIo = defaultIo()): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], allowPositionals: true, strict: true, options: OPTIONS });
  } catch (error) {
    io.err(`pitwall: ${error instanceof Error ? error.message : String(error)}`);
    io.err(USAGE);
    return 1;
  }
  const [name, ...positionals] = parsed.positionals;
  if (parsed.values.help) {
    io.out(USAGE);
    return 0;
  }
  const command = name === undefined || !Object.hasOwn(COMMANDS, name) ? undefined : COMMANDS[name];
  if (command === undefined) {
    if (name !== undefined) io.err(`pitwall: unknown command "${name}"`);
    io.err(USAGE);
    return 1;
  }
  try {
    const { run } = await command();
    return await run(positionals, parsed.values, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`pitwall: ${error.message}`);
      io.err(USAGE);
      return 1;
    }
    const message = startupMessage(error);
    if (message !== undefined) io.err(`pitwall: ${message}`);
    else io.err(`pitwall: unexpected error (a bug)\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
