// Race model Plan 2 Task M10b: `RecordingRun.recordedSnapshot` (C38, C47's diagnostic rule, C59, C62a). A run given
// snapshot inputs (`pitwall score`'s, M10) builds its pipeline on them in place of the recording's snapshot sidecar;
// without one it builds on the recording's own (`recordedSnapshotOf(path, log)`), as a reprocess does today. Every
// other input stays the recording's sidecars. The pipelines built are captured, never started. Temporary dirs only (C84).
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as pipelineModule from '../../src/pipeline/feed-pipeline.ts';
import type { FeedPipelineOptions } from '../../src/pipeline/feed-pipeline.ts';
import { recordingHub, recordingPipeline } from '../../src/cli/process-recording.ts';
import { effectiveConfig } from '../../src/feature-config.ts';
import { createLogger } from '../../src/log.ts';
import { buildSnapshot, type RecordedSnapshot } from '../../src/profiles/snapshot/index.ts';
import { recordedSnapshotOf } from '../../src/profiles/snapshot/recorded.ts';
import type { Association, RunSnapshots } from '@pitwall/domain';
import { segmentPath } from '../fixtures/replay.ts';

/** The options of every `FeedPipeline` built since the last reset, in order. */
const built: FeedPipelineOptions[] = [];

vi.mock('../../src/pipeline/feed-pipeline.ts', async (importOriginal) => {
  const mod = await importOriginal<typeof pipelineModule>();
  class CapturingPipeline extends mod.FeedPipeline {
    constructor(opts: FeedPipelineOptions) {
      built.push(opts);
      super(opts);
    }
  }
  return { ...mod, FeedPipeline: CapturingPipeline };
});

beforeEach(() => {
  built.length = 0;
});

const log = createLogger({ level: 'silent' });
const LAP10 = segmentPath('race-zandvoort-lap10.pwrec.gz');
const START: Association = { track: 'track:26', car: [null], tyre: {}, aiDriver: [null], humanDriver: [null] };

/** A copy of LAP10 alone in a fresh dir (no sidecar). */
function copyOfLap10(): string {
  const to = join(mkdtempSync(join(tmpdir(), 'm10b-recording-run-')), basename(LAP10));
  copyFileSync(LAP10, to);
  return to;
}

/** Snapshot inputs no recording holds: one snapshot under its own fingerprint, the recording's entries and defaults. */
function givenInputs(path: string): RecordedSnapshot {
  const snapshot = buildSnapshot({}, START);
  const sidecar: RunSnapshots = { start: snapshot.fingerprint, startAt: null, snapshots: { [snapshot.fingerprint]: snapshot } };
  const own = recordedSnapshotOf(path, log);
  return { sidecar, entries: own.entries, declared: own.declared };
}

describe('RecordingRun.recordedSnapshot (M10b)', () => {
  it('given: the pipeline runs on it, in place of the recording\'s snapshot sidecar', () => {
    const path = copyOfLap10();
    const given = givenInputs(path);
    recordingPipeline({ path, hub: recordingHub(() => undefined), log, config: effectiveConfig([]), recordedSnapshot: given });
    expect(built).toHaveLength(1);
    expect(built[0]!.recordedSnapshot).toBe(given);
  });

  it('given with an association hook: the hook reaches the pipeline as given', () => {
    const path = copyOfLap10();
    const association = (fromSlots: Association): Association => fromSlots;
    const given = { ...givenInputs(path), association };
    recordingPipeline({ path, hub: recordingHub(() => undefined), log, config: effectiveConfig([]), recordedSnapshot: given });
    expect(built[0]!.recordedSnapshot).toBe(given);
  });

  it('not given: the pipeline runs on the recording\'s own snapshot inputs, as a reprocess does', () => {
    const path = copyOfLap10();
    recordingPipeline({ path, hub: recordingHub(() => undefined), log, config: effectiveConfig([]) });
    expect(built).toHaveLength(1);
    const own = recordedSnapshotOf(path, log);
    expect(built[0]!.recordedSnapshot?.sidecar).toEqual(own.sidecar);
    expect(built[0]!.recordedSnapshot?.entries).toBe(own.entries);
  });
});
