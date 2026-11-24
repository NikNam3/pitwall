// The bridge's lock on its data dir (race model Plan 2 Task M12; handoff Q6 b; C61; review D5, G7, H7): a temp data
// dir the test made (C84); no bridge is started. A live pid is this test process's own; a dead one a child that exited.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bridgeHolds, holdBridgeLock } from '../../src/profiles/data-lock.ts';
import { lockPath as driversLockPath, takeLock as takeDriversLock } from '../../src/drivers/persons.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitwall-lock-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const LOCK = 'bridge.lock';

/** The pid of a process that has exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '']);
  if (child.pid === undefined) throw new Error('no child pid');
  return child.pid;
}

describe('holdBridgeLock and bridgeHolds', () => {
  it('takes <data dir>/bridge.lock with this process\'s pid; bridgeHolds names it; the release frees it', () => {
    expect(bridgeHolds(dir)).toBeNull();
    const release = holdBridgeLock(dir);
    expect(existsSync(join(dir, LOCK))).toBe(true);
    expect(Number.parseInt(readFileSync(join(dir, LOCK), 'utf8'), 10)).toBe(process.pid);
    expect(bridgeHolds(dir)).toEqual({ pid: process.pid });
    release();
    expect(existsSync(join(dir, LOCK))).toBe(false);
    expect(bridgeHolds(dir)).toBeNull();
  });

  it('a second bridge on the data dir refuses to start, naming the lock and its pid', () => {
    writeFileSync(join(dir, LOCK), `${process.pid}\n`);
    expect(() => holdBridgeLock(dir)).toThrow(LOCK);
    expect(() => holdBridgeLock(dir)).toThrow(String(process.pid));
    // the holder's lock is left as it was
    expect(readFileSync(join(dir, LOCK), 'utf8')).toBe(`${process.pid}\n`);
  });

  it('a dead pid\'s lock does not block: bridgeHolds sees none and holdBridgeLock takes it over', () => {
    writeFileSync(join(dir, LOCK), `${deadPid()}\n`);
    expect(bridgeHolds(dir)).toBeNull();
    const release = holdBridgeLock(dir);
    expect(bridgeHolds(dir)).toEqual({ pid: process.pid });
    release();
  });

  it('a lock file without a pid counts as none', () => {
    writeFileSync(join(dir, LOCK), 'not a pid\n');
    expect(bridgeHolds(dir)).toBeNull();
  });

  it('the bridge holds bridge.lock and drivers/.lock: the bridge lock leaves the drivers lock to the drivers store, and both stand together', () => {
    // serve takes bridge.lock (holdBridgeLock), then the drivers store takes drivers/.lock (`takeLock`, until Plan 3)
    const releaseBridge = holdBridgeLock(dir);
    expect(existsSync(driversLockPath(dir))).toBe(false);
    const releaseDrivers = takeDriversLock(dir);
    expect(bridgeHolds(dir)).toEqual({ pid: process.pid });
    expect(Number.parseInt(readFileSync(driversLockPath(dir), 'utf8'), 10)).toBe(process.pid);
    // while both stand, a second bridge is refused at the bridge lock and a drivers CLI at the drivers lock
    expect(() => holdBridgeLock(dir)).toThrow(LOCK);
    expect(() => takeDriversLock(dir)).toThrow('.lock');
    releaseDrivers();
    releaseBridge();
    expect(bridgeHolds(dir)).toBeNull();
  });
});
