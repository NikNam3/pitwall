// Task REBUILDLEAN (C22, C23, C49, C61): `processRecording` replays a recording with no feature, so no calculator,
// analysis, job or insight hook runs during a rebuild. Counted, no timer.
//
// The seam is the generated feature index itself: every unit a rebuild could start is one of `FEATURES`. Here the index
// is the real one plus a probe feature whose calculator no binding references (such a calculator runs on every frame
// with no subscriber, as one that raises insights does, C49) and whose `compute` and `insights` hooks count their calls.
// The probe runs when the pipeline is given the features (checked first, so its silence is no accident); a
// `processRecording` of the same committed segment (C84) into a temporary database runs it never.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuickCalculator } from '@pitwall/engine';
import { processRecording, recordingHub, recordingPipeline, runToEnd } from '../../src/cli/process-recording.ts';
import { effectiveConfig } from '../../src/feature-config.ts';
import type { Feature } from '../../src/features/feature.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import type * as Generated from '../../src/features/index.generated.ts';
import { createLogger } from '../../src/log.ts';
import type { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { openDatabase } from '../../src/storage/db.ts';
import { segmentPath } from '../fixtures/replay.ts';

const probe = vi.hoisted(() => {
  const runs = { compute: 0, insights: 0 };
  const calculator: QuickCalculator<number> = {
    kind: 'quick',
    id: 'rebuildlean.probe',
    reads: ['feed'],
    cadence: 'frame',
    compute: () => ++runs.compute,
    insights: () => {
      runs.insights += 1;
      return [];
    },
  };
  const feature: Feature = { name: 'rebuildlean-probe', calculators: [calculator], topics: [] };
  return { runs, feature };
});

vi.mock('../../src/features/index.generated.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Generated>();
  return { ...actual, FEATURES: [...actual.FEATURES, probe.feature] };
});

const log = createLogger({ level: 'silent' });
const SEGMENT = segmentPath('race-drive-through.pwrec.gz');
const RULES = 'rules-of-this-bridge';
const db = () => openDatabase(join(mkdtempSync(join(tmpdir(), 'pitwall-rebuildlean-probe-')), 'pitwall.db'));

beforeEach(() => {
  probe.runs.compute = 0;
  probe.runs.insights = 0;
});

describe('processRecording starts no unit (C22, C23, C49)', { timeout: 120_000 }, () => {
  it('the probe is in the feature index and runs when a pipeline is given the features', async () => {
    expect(FEATURES).toContain(probe.feature);
    const stored = db();
    try {
      let pipeline: FeedPipeline | undefined = undefined;
      const hub = recordingHub(() => pipeline);
      pipeline = recordingPipeline({
        path: SEGMENT, hub, log, config: effectiveConfig(FEATURES), features: FEATURES,
        storage: { db: stored, sourcePath: SEGMENT, rulesVersion: RULES, mode: 'replace' },
      });
      await runToEnd(pipeline, SEGMENT, new AbortController().signal);
    } finally {
      stored.close();
    }
    expect(probe.runs.compute).toBeGreaterThan(0);
    expect(probe.runs.insights).toBeGreaterThan(0);
  });

  it('a processRecording of the same recording runs no calculator and no insight hook, and stores its session', async () => {
    const stored = db();
    try {
      await processRecording(SEGMENT, stored, log, new AbortController().signal, effectiveConfig(FEATURES), RULES);
      expect(stored.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 });
      expect((stored.prepare('SELECT COUNT(*) AS n FROM facts').get() as { n: number }).n).toBeGreaterThan(0);
    } finally {
      stored.close();
    }
    expect(probe.runs).toEqual({ compute: 0, insights: 0 });
  });
});
