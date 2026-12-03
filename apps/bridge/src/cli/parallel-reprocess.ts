// `pitwall reprocess --workers n` (C61: "the offline rebuild takes `--workers n`: up to n sessions rebuilt in parallel
// worker threads; one writer stores each session's log whole, one session at a time (C24)"), with the database and the
// report of the 1-worker run (C38).
//
// Each worker thread replays one recording at a time (`reprocess-worker.ts`), writing into a database of its own. A
// replay also reads stored sessions (a basis, C62): the 1-worker run reads them as it has rewritten the recordings before
// this one. A first replay reads the pitwall database, read only, as it stands then. When it reads a weekend (or a
// track) that a recording before it, not yet written when it started, writes, the recording is replayed again, beside
// it, once every recording before it has replied: on a copy of those weekends' stored sessions with what those
// recordings write there written over it (their replies; what a recording writes depends on its recording and sidecars
// only, C38), so it reads what the 1-worker run reads.
//
// This thread is the only writer. It takes the replays in the jobs' order, the order the 1-worker run processes them, and
// repeats each one's events on the database in one transaction: each log it replaced written whole (`replaceRows`, the
// session's own transaction inside it, C24), each read repeated and compared. When every read gives what the replay
// read, the replay is the 1-worker run's: its writes stand and its log lines are printed. Otherwise nothing of it is kept
// and the recording is processed again on this thread, as the 1-worker run does. So the database and the report are the
// same at any worker count.
import { Worker } from 'node:worker_threads';
import type { FeatureConfig } from '../feature-config.ts';
import { createLogger } from '../log.ts';
import { replayRead, SessionStorage, type StorageReadCall } from '../pipeline/session-storage.ts';
import { StartupError } from '../startup-error.ts';
import type { Db } from '../storage/db.ts';
import { StorageWriter, type ReplacedLog } from '../storage/storage-writer.ts';
import { cliLogger, whenAborted, type CliIo } from './io.ts';
import { RECORDING_FEED } from './process-recording.ts';
import {
  lineGist,
  readDigest,
  REPROCESS_WORKER,
  REPROCESS_WORKER_DATA,
  type Overlay,
  type ReplayFailure,
  type ReprocessEvent,
  type ReprocessJob,
  type ReprocessReading,
  type ReprocessReply,
} from './reprocess-worker.ts';

/**
 * The replies held for recordings not yet written, per worker (the characters of their logs' records): no first replay
 * starts beyond it, so the replies held stay below about a replay's memory per worker.
 */
const HELD_PER_WORKER = 256 * 1024 * 1024;

/** A reply's size as `HELD_PER_WORKER` counts it. */
const sizeOf = (reply: ReprocessReply): number => replacedOf(reply).reduce((n, { rows }) => rows.reduce((m, r) => m + r.record.length, n), 0);

/** A recording and the config it is processed with (`rebuild-database.ts`'s `RecordingJob`). */
type RecordingJob = { file: string; config: FeatureConfig };

/** A replay's read of stored sessions gave another result than the database gives now. */
class ReadDiffers extends Error {}

/** What a replay's reads depend on: the weekends and tracks of the stored sessions they ask for. */
type Scope = { weekends: Set<string>; tracks: Set<number> };

function addRead(scope: Scope, call: StorageReadCall): void {
  switch (call.method) {
    case 'weekendContext':
    case 'seatSessionsBefore':
      scope.weekends.add(call.args[0].weekendId);
      return;
    case 'seatRowsOf':
      for (const ref of call.args[0]) scope.weekends.add(String(ref.weekendId));
      return;
    case 'basisContext':
      for (const ref of [...call.args[0].practice, ...(call.args[0].qualifying === null ? [] : [call.args[0].qualifying])]) scope.weekends.add(String(ref.weekendId));
      return;
    case 'seatSessionsOnTrack':
      scope.tracks.add(call.args[0]);
      return;
  }
}

const isEmpty = (scope: Scope): boolean => scope.weekends.size === 0 && scope.tracks.size === 0;

const replacedOf = (reply: ReprocessReply): ReplacedLog[] => reply.events.flatMap((e) => (e.type === 'replaced' ? [e.replaced] : []));

/** Whether a reply's writes can change what reads of `scope` give. */
const touches = (scope: Scope, reply: ReprocessReply): boolean =>
  replacedOf(reply).some(({ row }) => scope.weekends.has(row.weekendId) || scope.tracks.has(row.trackId));

/**
 * One recording. `startedAt`: the recordings written when its first replay started; `scope`: what that replay read so
 * far; `first`: its reply; `again`: its replay on an overlay; `reply`: a finished replay's reply (what it writes, the
 * same for every replay, C38); `final`: the reply the writer takes.
 */
type Slot = {
  startedAt: number;
  scope: Scope;
  first?: ReprocessReply;
  again: 'no' | 'running' | 'done';
  reply?: ReprocessReply;
  /** `sizeOf(reply)`. */
  size: number;
  final?: ReprocessReply;
  waiters: Array<(reply: ReprocessReply) => void>;
};

/**
 * `jobs` into `db` on `workers` worker threads, as the 1-worker run processes them (see the file's head). `inThread`
 * processes one recording on this thread (false: `io.signal` stopped it, the user told). False when `io.signal` stopped
 * the run, after `interrupted` was printed. A failing recording: what its replay did before the failure is kept as the
 * 1-worker run keeps it, then it fails as that run does, and nothing after it is written.
 */
export async function replayInWorkers(
  jobs: readonly RecordingJob[],
  db: Db,
  io: CliIo,
  rulesVersion: string,
  interrupted: string,
  workers: number,
  inThread: (job: RecordingJob) => Promise<boolean>,
  onProgress?: (done: number, total: number) => void,
): Promise<boolean> {
  const log = cliLogger(io, 'warn');
  const writer = new StorageWriter(db, {
    rulesVersion,
    onError: (error) => log.error({ feedId: RECORDING_FEED, failure: 'storage', err: error }, 'write failed, off for the rest of the session'),
  });
  const pool: Worker[] = [];
  const spawn = (): Worker => {
    const worker = new Worker(REPROCESS_WORKER, { workerData: REPROCESS_WORKER_DATA });
    pool.push(worker);
    return worker;
  };
  const idle = Array.from({ length: Math.min(workers, jobs.length) }, spawn);
  const slots: Slot[] = [];
  let written = 0;
  let attempts = 0;

  /**
   * Whether recording `k`'s first replay read what a recording before it, not yet written when it started, writes;
   * undefined while that is not known (one of those has not replied).
   */
  const dependsOnUnwritten = (k: number): boolean | undefined => {
    const { scope, startedAt } = at(slots, k);
    if (isEmpty(scope)) return false;
    let unknown = false;
    for (let j = startedAt; j < k; j += 1) {
      const earlier = at(slots, j).reply;
      if (earlier === undefined) unknown = true;
      else if (touches(scope, earlier)) return true;
    }
    return unknown ? undefined : false;
  };

  /** What recording `k` replays again on: what it read so far, and what the recordings before it not yet written write there. */
  const overlayOf = (k: number): Overlay => {
    const { scope } = at(slots, k);
    const logs = slots.slice(written, k).flatMap(({ reply }) => (reply !== undefined && touches(scope, reply) ? replacedOf(reply) : []));
    return { weekends: [...scope.weekends], tracks: [...scope.tracks], logs };
  };

  const finish = (slot: Slot, reply: ReprocessReply): void => {
    slot.final = reply;
    for (const waiter of slot.waiters.splice(0)) waiter(reply);
  };

  /** A first replay is final when it read nothing a recording before it, not yet written when it started, writes. */
  const settle = (): void => {
    for (const [k, slot] of slots.entries()) {
      if (slot.final === undefined && slot.first !== undefined && slot.again === 'no' && dependsOnUnwritten(k) === false) finish(slot, slot.first);
    }
  };

  /** Replays recording `k` on `worker`: its first replay, or again on `overlay`. */
  const start = (worker: Worker, k: number, overlay?: Overlay): void => {
    const slot = (slots[k] ??= { startedAt: written, scope: { weekends: new Set(), tracks: new Set() }, again: 'no', size: 0, waiters: [] });
    if (overlay !== undefined) slot.again = 'running';
    const id = attempts++;
    const done = (reply: ReprocessReply, crashed = false): void => {
      worker.off('message', onMessage);
      worker.off('error', onError);
      // a worker that crashed has stopped: a new one takes its place
      idle.push(crashed ? spawn() : worker);
      if (slot.reply === undefined) {
        slot.reply = reply;
        slot.size = sizeOf(reply);
      }
      if (overlay === undefined) {
        slot.first = reply;
        for (const event of reply.events) if (event.type === 'read') addRead(slot.scope, event.call);
      } else {
        slot.again = 'done';
        if (slot.final === undefined) finish(slot, reply);
      }
      schedule();
    };
    const onMessage = (message: ReprocessReply | ReprocessReading): void => {
      if (message.id !== id) return;
      if ('reading' in message) {
        if (overlay === undefined) addRead(slot.scope, message.reading);
        schedule();
      } else done(message);
    };
    const onError = (error: Error): void => done({ id, events: [], failure: { message: error.message, startup: false, stack: error.stack } }, true);
    worker.on('message', onMessage);
    worker.on('error', onError);
    const { file, config } = at(jobs, k);
    worker.postMessage({ id, file, config, rulesVersion, dbPath: db.name, ...(overlay && { overlay }) } satisfies ReprocessJob);
  };

  /** Whether recording `k` is to be replayed again now: its reads depend on an unwritten one, and every one before it replied. */
  const dueAgain = (k: number): boolean => {
    const slot = at(slots, k);
    return slot.final === undefined && slot.again === 'no' && slots.slice(written, k).every((s) => s.reply !== undefined) && dependsOnUnwritten(k) === true;
  };

  /** The replies held for recordings not yet written, as `HELD_PER_WORKER` counts them. */
  const held = (): number => slots.slice(written).reduce((n, s) => n + s.size, 0);

  /**
   * Final replies settled; idle workers take, first, a recording to replay again; then the next one not yet replayed,
   * while the replies held stay below `workers × HELD_PER_WORKER` (the next to be written always starts).
   */
  function schedule(): void {
    settle();
    for (;;) {
      const again = slots.findIndex((_, k) => dueAgain(k));
      const next = again >= 0 || (slots.length < jobs.length && (slots.length <= written || held() < workers * HELD_PER_WORKER));
      const worker = next ? idle.pop() : undefined;
      if (worker === undefined) return;
      if (again >= 0) start(worker, again, overlayOf(again));
      else start(worker, slots.length);
    }
  }

  const finalReply = (k: number): Promise<ReprocessReply> => {
    const slot = at(slots, k);
    return slot.final !== undefined ? Promise.resolve(slot.final) : new Promise((resolve) => slot.waiters.push(resolve));
  };

  /** `events` repeated on `db` in one transaction; false (nothing kept) when a read gives another result now. */
  const repeat = (events: readonly ReprocessEvent[]): boolean => {
    const lines: string[] = [];
    const readLog = createLogger({ level: 'warn', destination: { write: (line: string) => void lines.push(line.trimEnd()) } });
    try {
      db.transaction(() => {
        const printed: string[] = [];
        for (const event of events) {
          if (event.type === 'line') printed.push(lineGist(event.line));
          else if (event.type === 'replaced') writer.replaceRows(event.replaced);
          else {
            lines.length = 0;
            // a storage of its own per read: a failed read turns only that one off
            const result = replayRead(new SessionStorage(db, { mode: 'read', log: readLog, onError: () => {}, rulesVersion }), event.call);
            // the same result, and the lines the read logs the last ones the replay logged before it
            const said = lines.map(lineGist);
            const before = printed.slice(printed.length - said.length);
            if (readDigest(result) !== event.digest || said.length > printed.length || said.some((l, i) => before[i] !== l)) throw new ReadDiffers();
          }
        }
      })();
      return true;
    } catch (error) {
      if (error instanceof ReadDiffers) return false;
      throw error;
    }
  };

  const stopped = whenAborted(io.signal).then(() => undefined);
  try {
    onProgress?.(0, jobs.length);
    for (; written < jobs.length; written += 1) {
      schedule();
      const reply = await Promise.race([finalReply(written), stopped]);
      if (reply === undefined || io.signal.aborted) {
        io.err(interrupted);
        return false;
      }
      if (repeat(reply.events)) {
        for (const event of reply.events) if (event.type === 'line') io.err(event.line);
        if (reply.failure !== undefined) throw replayError(reply.failure);
      } else if (!(await inThread(at(jobs, written)))) {
        return false;
      }
      onProgress?.(written + 1, jobs.length);
    }
    return true;
  } finally {
    await Promise.all(pool.map((worker) => worker.terminate()));
  }
}

/** `list[i]`, which exists (a bug otherwise). */
function at<T>(list: readonly T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`parallel reprocess: no entry ${i}`);
  return item;
}

/** A worker's failure as the 1-worker run throws it: a `StartupError` the user can act on, else the bug with its stack. */
function replayError(failure: ReplayFailure): Error {
  if (failure.startup) return new StartupError(failure.message);
  const error = new Error(failure.message);
  if (failure.stack !== undefined) error.stack = failure.stack;
  return error;
}
