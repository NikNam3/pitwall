// Race model Plan 2 Task M10b: the reader of a plain run-snapshots file (`pitwall score --profiles <file>`), built on the
// snapshot sidecar's decoder (C3, C59, C62a). A good file gives its `RunSnapshots`; a missing, unreadable, non-JSON or
// misshapen one gives an error value naming the file, never a throw. Temporary dirs and the committed sidecar fixtures
// of `./fixtures/` only (C84).
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Association, RunSnapshots } from '@pitwall/domain';
import { buildSnapshot, readRunSnapshotsFile } from '../../../src/profiles/snapshot/index.ts';
import { learned } from '../support.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'm10b-snapshots-file-'));
const FIXTURES = join(import.meta.dirname, 'fixtures');

const START: Association = { track: 'track:26', car: ['car:3', null], tyre: { 18: 'tyre:18' }, aiDriver: [null, 'driver:ai:0'], humanDriver: [null, null] };

/** A run-snapshots file of one snapshot, written to a fresh dir. */
function goodFile(startAt: number | null = 12): { path: string; snapshots: RunSnapshots } {
  const snapshot = buildSnapshot({ 'track:26': { 'pit-loss.laneMs.green': learned(17_400, 500) } }, START);
  const snapshots: RunSnapshots = { start: snapshot.fingerprint, startAt, snapshots: { [snapshot.fingerprint]: snapshot } };
  const path = join(tmp(), 'snapshots.json');
  writeFileSync(path, `${JSON.stringify(snapshots, null, 2)}\n`);
  return { path, snapshots };
}

/** `text` as a file in a fresh dir. */
function fileOf(text: string): string {
  const path = join(tmp(), 'snapshots.json');
  writeFileSync(path, text);
  return path;
}

/** The read of `path`, which must be an error value naming it (and must not throw). */
function errorOf(path: string): string {
  const read = readRunSnapshotsFile(path);
  expect(read.ok, `${path} is no run-snapshots file`).toBe(false);
  if (read.ok) throw new Error('unreachable');
  expect(read.file).toBe(path);
  expect(read.error).toContain(path);
  return read.error;
}

describe('readRunSnapshotsFile (M10b; C3)', () => {
  it('a good file gives its run snapshots, as written', () => {
    const { path, snapshots } = goodFile();
    const read = readRunSnapshotsFile(path);
    expect(read).toEqual({ ok: true, snapshots });
  });

  it('a file without startAt (Plan 1\'s format) reads with startAt null, as a sidecar does', () => {
    const { path, snapshots } = goodFile();
    const { startAt: _startAt, ...without } = snapshots;
    writeFileSync(path, JSON.stringify(without));
    expect(readRunSnapshotsFile(path)).toEqual({ ok: true, snapshots: { ...snapshots, startAt: null } });
  });

  it('a committed snapshot sidecar read as a plain file gives what it holds', () => {
    const path = join(tmp(), 'given.json');
    copyFileSync(join(FIXTURES, 'start-at.snapshot.json'), path);
    const read = readRunSnapshotsFile(path);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.snapshots).toEqual(JSON.parse(readFileSync(path, 'utf8')));
  });

  it('a missing file is an error value naming the file', () => {
    errorOf(join(tmp(), 'missing.json'));
  });

  it('an unreadable path (a directory) is an error value naming it', () => {
    const dir = join(tmp(), 'a-dir.json');
    mkdirSync(dir);
    errorOf(dir);
  });

  it('a file that is no JSON is an error value naming the file', () => {
    errorOf(fileOf('{ not json'));
  });

  it.each([
    ['an array', '[]'],
    ['no start', JSON.stringify({ startAt: null, snapshots: {} })],
    ['a start naming no snapshot of it', JSON.stringify({ start: 'fp-absent', startAt: null, snapshots: {} })],
    ['a snapshot under another fingerprint', JSON.stringify({ start: 'fp-a', startAt: null, snapshots: { 'fp-a': { fingerprint: 'fp-b', start: START, values: {} } } })],
    ['a malformed start association', JSON.stringify({ start: 'fp-a', startAt: null, snapshots: { 'fp-a': { fingerprint: 'fp-a', start: { track: 3 }, values: {} } } })],
    ['a negative startAt', JSON.stringify({ start: 'fp-a', startAt: -1, snapshots: { 'fp-a': { fingerprint: 'fp-a', start: START, values: {} } } })],
  ])('a file of another shape (%s) is an error value naming the file', (_name, text) => {
    errorOf(fileOf(text));
  });

  it('never throws, whatever the file holds', () => {
    for (const text of ['', 'null', '42', '"text"', '{}', JSON.stringify({ start: 1, snapshots: [] })]) {
      expect(() => readRunSnapshotsFile(fileOf(text))).not.toThrow();
      expect(readRunSnapshotsFile(fileOf(text)).ok).toBe(false);
    }
  });
});
