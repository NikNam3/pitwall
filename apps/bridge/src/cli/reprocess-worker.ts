// A worker thread of `pitwall reprocess --workers n` (C61: the offline rebuild replays up to n sessions in parallel
// worker threads; one writer stores each session's log whole). It only replays: one recording at a time, as
// `pitwall reprocess` processes it (`processRecording`, C38), writing into a database of its own in memory and reading
// the stored sessions (a basis, C62) from the pitwall database, read only, or from an overlay the main thread names.
// It posts each read as it happens (`ReprocessReading`) and, at its end, what that run did, in order (`ReprocessEvent`:
// its log lines, each read with a digest of its result, each log it replaced); the main thread, the pitwall database's
// only writer, repeats the reads on the database as the 1-worker run has it and writes the logs (`parallel-reprocess.ts`).
import { createHash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import type { Statement } from 'better-sqlite3';
import type { FeatureConfig } from '../feature-config.ts';
import { createLogger, type Logger } from '../log.ts';
import type { StorageReadCall } from '../pipeline/session-storage.ts';
import { StartupError } from '../startup-error.ts';
import { openDatabase, openDatabaseReadOnly, type Db } from '../storage/db.ts';
import { StorageWriter, type ReplacedLog } from '../storage/storage-writer.ts';
import { processRecording } from './process-recording.ts';

/**
 * A recording the main thread hands a worker; `dbPath`: the pitwall database the replay reads stored sessions from.
 * `overlay`: the replay instead reads a copy of the stored sessions of those weekends and tracks, with `logs` (what
 * recordings before it, not yet written, write there) written over them in order: the database as the 1-worker run has
 * it when it reaches this recording, where this one reads.
 */
export type ReprocessJob = { id: number; file: string; config: FeatureConfig; rulesVersion: string; dbPath: string; overlay?: Overlay };
export type Overlay = { weekends: string[]; tracks: number[]; logs: ReplacedLog[] };

/** One thing a replay did, in its order: a log line (as `cliLogger` writes it), a read of stored sessions, a log it replaced. */
export type ReprocessEvent =
  | { type: 'line'; line: string }
  | { type: 'read'; call: StorageReadCall; digest: string }
  | { type: 'replaced'; replaced: ReplacedLog };

/** A replay's end: what it did, and its failure if it failed (`startup`: a `StartupError`, else a bug, with its stack). */
export type ReprocessReply = { id: number; events: ReprocessEvent[]; failure?: ReplayFailure };
/** Posted at each read, as it happens: what the replay reads, before its end. */
export type ReprocessReading = { id: number; reading: StorageReadCall };
export type ReplayFailure = { message: string; startup: boolean; stack: string | undefined };

/** The worker thread's module and the `workerData` it is started with (the main thread imports this module too). */
export const REPROCESS_WORKER = new URL('./reprocess-worker.ts', import.meta.url);
export const REPROCESS_WORKER_DATA = { reprocessWorker: true } as const;

/** A digest of a read's result: two reads with the same digest returned the same (JSON-safe, C3) value. */
export function readDigest(result: unknown): string {
  const json = JSON.stringify(result ?? null, (_key, value: unknown) =>
    typeof value === 'bigint' ? `${value}n` : value instanceof Map ? [...value] : value instanceof Set ? [...value] : value,
  );
  return createHash('sha256').update(json).digest('hex');
}

/** A log line as two runs compare it: a JSON line without its time, process and host, its error by message only. */
export function lineGist(line: string): string {
  if (!line.startsWith('{')) return line;
  try {
    const { time: _time, pid: _pid, hostname: _hostname, err, ...rest } = JSON.parse(line) as Record<string, unknown> & { err?: { message?: unknown } };
    return JSON.stringify({ ...rest, ...(err !== undefined && { err: err.message }) });
  } catch {
    return line;
  }
}

/** The tables of a stored session, in the order their rows can be inserted (C60). */
const TABLES = ['weekends', 'sessions', 'cars', 'facts'] as const;

/** Copies the stored sessions of `overlay`'s weekends and tracks from `stored` into `db`, then writes its logs over them. */
function copyOverlay(stored: Db, db: Db, overlay: Overlay, rulesVersion: string): void {
  const weekends = JSON.stringify(overlay.weekends);
  const tracks = JSON.stringify(overlay.tracks);
  const ofScope = `(weekend_id IN (SELECT value FROM json_each(@weekends)) OR track_id IN (SELECT value FROM json_each(@tracks)))`;
  const sessionsOfScope = `(session_uid, weekend_id, player_car) IN (SELECT session_uid, weekend_id, player_car FROM sessions WHERE ${ofScope})`;
  const where: Record<(typeof TABLES)[number], string> = { weekends: ofScope, sessions: ofScope, cars: sessionsOfScope, facts: sessionsOfScope };
  db.transaction(() => {
    for (const table of TABLES) {
      const select = stored.prepare(`SELECT * FROM ${table} WHERE ${where[table]}`);
      let insert: Statement | undefined;
      for (const row of select.iterate({ weekends, tracks }) as Iterable<Record<string, unknown>>) {
        insert ??= db.prepare(`INSERT OR REPLACE INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map((c) => `@${c}`).join(', ')})`);
        insert.run(row);
      }
    }
  })();
  const writer = new StorageWriter(db, { rulesVersion, onError: (error) => { throw error; } });
  for (const replaced of overlay.logs) writer.replaceRows(replaced);
}

async function run(port: NonNullable<typeof parentPort>, { id, file, config, rulesVersion, dbPath, overlay }: ReprocessJob): Promise<void> {
  const events: ReprocessEvent[] = [];
  const log: Logger = createLogger({ level: 'warn', destination: { write: (line: string) => void events.push({ type: 'line', line: line.trimEnd() }) } });
  const db = openDatabase(':memory:');
  let stored: Db | undefined;
  try {
    stored = openDatabaseReadOnly(dbPath);
    if (overlay !== undefined) copyOverlay(stored, db, overlay, rulesVersion);
    await processRecording(file, db, log, new AbortController().signal, config, rulesVersion, {
      ...(overlay === undefined && { readDb: stored }),
      onRead: (call, result) => {
        events.push({ type: 'read', call, digest: readDigest(result) });
        port.postMessage({ id, reading: call } satisfies ReprocessReading);
      },
      onReplaced: (replaced) => events.push({ type: 'replaced', replaced }),
    });
    port.postMessage({ id, events } satisfies ReprocessReply);
  } catch (error) {
    const failure = { message: error instanceof Error ? error.message : String(error), startup: error instanceof StartupError, stack: error instanceof Error ? error.stack : undefined };
    port.postMessage({ id, events, failure } satisfies ReprocessReply);
  } finally {
    stored?.close();
    db.close();
  }
}

const port = parentPort;
if (port !== null && (workerData as { reprocessWorker?: unknown } | null)?.reprocessWorker === true) {
  port.on('message', (job: ReprocessJob) => void run(port, job));
}
