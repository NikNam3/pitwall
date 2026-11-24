// The bridge's lock on its data dir (race model Plan 2 Task M12; handoff Q6 b; C61 "one rebuild service"; review D5, G7,
// H7): `<data dir>/bridge.lock` holds the running bridge's pid, beside today's `drivers/.lock` (which stays until Plan 3
// migrates the drivers store; the bridge holds both). The diagnostic CLIs read it to rebuild nothing beside a bridge.
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';

/** `<data dir>/bridge.lock`. */
export const bridgeLockPath = (dataDir: string): string => join(dataDir, 'bridge.lock');

/** Whether a process with `pid` runs (one of another user's counts: `EPERM`). */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The pid a lock file names; `null` without the file or without a pid in it. */
function lockPid(path: string): number | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  const pid = Number.parseInt(text.trim(), 10);
  return Number.isInteger(pid) && pid > 0 && /^\d+$/.test(text.trim()) ? pid : null;
}

/** Takes `<data dir>/bridge.lock` with this process's pid; throws naming the lock and its pid while a live process holds it (a dead pid's lock is taken over). Returns the release. */
export function holdBridgeLock(dataDir: string): () => void {
  mkdirSync(dataDir, { recursive: true });
  const path = bridgeLockPath(dataDir);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx');
      try {
        writeSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      return () => {
        if (lockPid(path) === process.pid) rmSync(path, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const holder = bridgeHolds(dataDir);
      if (holder !== null) throw new Error(`another bridge holds the data dir ${dataDir} (${path}, pid ${holder.pid}): stop it first`, { cause: error });
      rmSync(path, { force: true });
    }
  }
  throw new Error(`could not take the data dir's lock ${path}`);
}

/** The live process holding `<data dir>/bridge.lock`; `null` when none does (no lock, or a dead pid's). */
export function bridgeHolds(dataDir: string): { pid: number } | null {
  const pid = lockPid(bridgeLockPath(dataDir));
  return pid !== null && isAlive(pid) ? { pid } : null;
}
