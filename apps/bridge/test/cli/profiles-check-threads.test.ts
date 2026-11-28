// `pitwall profiles check --threads <n>` (task CHECKSPEED; user 2026-11-28 Q3; C3, C47): the worker threads the check
// runs its folds on, a whole number ≥ 1 (default 1, never the core count: user 2026-11-28); anything else a usage error, reported as
// a value (exit code and message), never an escaping throw. An empty temporary data dir the test made (C84).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCheckArgs } from '../../src/cli/commands/profiles.ts';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { USAGE, UsageError } from '../../src/cli/usage.ts';

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'checkspeed-cli-'));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

/** An io capturing both streams, over the empty data dir. */
function capture(): CliIo & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { stdout, stderr, out: (l) => stdout.push(l), err: (l) => stderr.push(l), env: { PITWALL_DATA_DIR: dataDir, HOME: dataDir }, signal: new AbortController().signal };
}

describe('profiles check --threads (CHECKSPEED)', () => {
  it('parseCheckArgs takes --threads as a whole number ≥ 1, for check --all and one estimator; without it no thread count', () => {
    expect(parseCheckArgs(['check'], { all: true, threads: '2' })).toEqual({ all: true, leave: 'session', fromNeutral: false, threads: 2 });
    expect(parseCheckArgs(['check', 'fuel.base'], { threads: '1' })).toEqual({ estimator: 'fuel.base', leave: 'session', fromNeutral: false, threads: 1 });
    expect(parseCheckArgs(['check'], { all: true })).not.toHaveProperty('threads');
  });

  it('--threads 0, a negative, a fraction or a word is a usage error naming --threads', () => {
    for (const bad of ['0', '-1', '1.5', 'four', '', '2x']) {
      expect(() => parseCheckArgs(['check'], { all: true, threads: bad }), bad).toThrow(UsageError);
      expect(() => parseCheckArgs(['check'], { all: true, threads: bad }), bad).toThrow(/--threads/);
    }
  });

  it('the CLI accepts --threads 2 (no usage error; here: no database to read)', async () => {
    const io = capture();
    const code = await main(['profiles', 'check', '--all', '--threads', '2'], io);
    const err = io.stderr.join('\n');
    expect(err).not.toContain('usage:');
    expect(err).not.toMatch(/--threads|Unknown option/);
    expect(err).toContain('no database');
    expect(code).toBe(1);
  });

  it('the CLI answers --threads 0 and --threads 1.5 with a usage error: an exit code and the usage, no throw (C3)', async () => {
    for (const bad of ['0', '1.5']) {
      const io = capture();
      const code = await main(['profiles', 'check', '--all', '--threads', bad], io);
      const err = io.stderr.join('\n');
      expect(code, bad).toBe(1);
      expect(err, bad).toContain('--threads');
      expect(err, bad).toContain('usage: pitwall');
      expect(err, bad).not.toContain('a bug');
      // the option is known: the value is what is rejected
      expect(err, bad).not.toContain('Unknown option');
    }
  });

  it('the usage lists --threads for profiles check', () => {
    const lines = USAGE.split('\n').filter((l) => l.includes('profiles check'));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((l) => l.includes('--threads'))).toBe(true);
  });
});
