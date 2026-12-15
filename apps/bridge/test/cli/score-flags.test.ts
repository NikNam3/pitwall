// `pitwall score --predictive-races <n>` and `--leave-out-learn --exclude <file>` (C47's diagnostic rule: config
// entries overridden, sessions left out, for this call only; C59, C84): the recording's own config sidecar holds
// `forecast-score`'s config of its run, so `<data dir>/config.json` cannot switch the drawn races on for it.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { SessionRef } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import type { CliIo } from '../../src/cli/io.ts';
import { scoreConfig } from '../../src/cli/commands/score.ts';
import { main } from '../../src/cli/pitwall.ts';
import { processRecording } from '../../src/cli/process-recording.ts';
import { effectiveConfig } from '../../src/feature-config.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import { openDatabase } from '../../src/storage/db.ts';
import { rulesVersion, SOURCE_ROOT } from '../../src/storage/rules-version.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { log } from '../pipeline/snapshot-support.ts';

const REJOIN = segmentPath('race-rejoin.pwrec.gz');
const temp = (name: string): string => mkdtempSync(join(tmpdir(), `pitwall-score-flags-${name}-`));

/** REJOIN alone in a fresh dir. */
const copyOf = (): string => {
  const to = join(temp('rec'), basename(REJOIN));
  copyFileSync(REJOIN, to);
  return to;
};

/** Runs `pitwall score <args>` on the data dir `dataDir`. */
async function score(args: string[], dataDir = temp('data')) {
  const out: string[] = [], err: string[] = [];
  const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), env: { PITWALL_DATA_DIR: dataDir }, signal: new AbortController().signal };
  const code = await main(['score', ...args], io);
  return { code, stderr: err.join('\n'), dataDir };
}

describe('pitwall score --predictive-races', () => {
  it('overrides the recording\'s own config for this call: that one field, its sidecar as it was', () => {
    const file = copyOf();
    const recorded = effectiveConfig(FEATURES);
    const sidecar = JSON.stringify({ ...recorded, 'forecast-score': { ...recorded['forecast-score'], crpsScenarios: 77, predictiveRaces: 0 } });
    writeFileSync(`${file}.config.json`, sidecar);
    const own = scoreConfig(file, temp('data'), undefined, log);
    expect(own['forecast-score']).toMatchObject({ crpsScenarios: 77, predictiveRaces: 0 });
    expect(scoreConfig(file, temp('data'), 12, log)).toEqual({ ...own, 'forecast-score': { ...own['forecast-score'], predictiveRaces: 12 } });
    expect(readFileSync(`${file}.config.json`, 'utf8')).toBe(sidecar);
  });

  it('anything but a whole number ≥ 1 is a usage error', async () => {
    const { code, stderr, dataDir } = await score([copyOf(), '--predictive-races', '0']);
    expect(code).toBe(1);
    expect(stderr).toContain('--predictive-races');
    expect(readdirSync(dataDir)).toEqual([]);
  });
});

describe('pitwall score --leave-out-learn --exclude', { timeout: 240_000 }, () => {
  it('--exclude without --leave-out-learn is a usage error', async () => {
    const { code, stderr } = await score([copyOf(), '--exclude', 'list.json']);
    expect(code).toBe(1);
    expect(stderr).toContain('--exclude');
    expect(stderr).toContain('--leave-out-learn');
  });

  it('reads the stored sessions without the listed ones, as if not stored', async () => {
    const file = copyOf();
    const dataDir = temp('data');
    const db = openDatabase(join(dataDir, 'pitwall.db'));
    let refs: SessionRef[];
    try {
      const version = await rulesVersion(SOURCE_ROOT);
      await processRecording(file, db, log, new AbortController().signal, effectiveConfig([]), version);
      const repo = new WeekendRepository(db, { rulesVersion: version });
      refs = repo.weekendIds().flatMap((w) => repo.sessionsOf(w)).map((r) => ({ sessionUid: r.sessionUid, weekendId: r.weekendId }));
    } finally {
      db.close();
    }
    expect(refs).toHaveLength(1);
    const list = join(temp('list'), 'exclude.json');
    const args = [file, '--leave-out-learn', '--exclude', list];

    // another session listed: the recording's own is stored, the run goes on
    writeFileSync(list, JSON.stringify({ sessions: [{ sessionUid: '1', weekendId: '2' }] }));
    const other = await score(args, dataDir);
    expect(other.code, other.stderr).toBe(0);
    expect(other.stderr).toContain('1/2: not stored');

    // the recording's own session listed: not among the stored ones, so its round is unknown
    writeFileSync(list, JSON.stringify({ sessions: refs }));
    const own = await score(args, dataDir);
    expect(own.code).toBe(1);
    expect(own.stderr).toContain('--exclude');
  });
});
