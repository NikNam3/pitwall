// The replay pipeline's speed budget (SP4.3c Task 12s; user rule: fix slowness, never raise a timeout). A feed's whole
// pipeline (input, the engine's four steps, the scheduler with every shipped feature, publishing) over the segment
// race-zandvoort-lap10 (fixtures/index.json: 5 s of a 20-car race, 333 frames), replayed as fast as possible, as the
// replay controller's jumps run it (apps/bridge/test/replay/replay-controller.test.ts). The test runs set
// `PITWALL_FREEZE_OUTPUTS` (vitest.global-setup.ts), so every output is frozen deep as in every bridge test.
//
// Simulator switch Task T (review B11, A13, N12; supervisor ruling Q2 b; C62a): the pipeline runs unserved, as a
// replay serving no UI builds it (jobs on demand, C49), on a snapshot-sized run snapshot, so the budget measures the
// race model's refined calculators (`shared/refine`) on it: the segment's own empty snapshot (every key of every role
// profile of its 20-car race at its declared default, R92), each value given sensitivities as a learned value has them
// (each reads the same profile's values of the entries its estimator reads, 0.01, and the same key of the profile above
// it, 0.1; the rule of `packages/analysis/test/shared/refine/as-of-support.ts`'s `withSensitivities`), handed over as the
// recording's snapshot sidecar at the slots. The served cost (C49's jobs always) has no budget here (the user's call).
// A miss whose cause lies in `shared/refine` is reported to the supervisor, never met by raising the target (review N12).
//
// Measured on the shared machine, best of 3 passes: 3.6–4.8 ms per frame at d817eea8 (`tyre-model`, Task 12, runs on every
// frame through its `onChange: ['tyres']` cadence: 332 runs, ~1.7 ms each plus the deep freeze of its output), against
// 1.3–1.6 ms per frame with `tyre-model` run at 4 Hz as `tyre-life` ran before Task 12 (20 runs; the pre-Task-12 speed
// of 89b7649c, where the replay-controller test took 0.7–0.9 s against 2.5–3.0 s since). The target is that speed with
// a margin for load. The best of the timed passes counts, so machine load cannot flake it (docs/testing.md 6).
// At Task T's test commit (on 93b1bf9f; the machine shared with three other workers, timed with dev calculator stats):
// 2.4–2.7 ms per frame without a snapshot and unserved (this test before T); 3.7–3.9 with the declared snapshot (the
// `refined:` and `round:` calculators ~1 ms per frame of the added time); 5.8–7.5 served on the snapshot-sized one;
// 6.5 unserved on the snapshot-sized one (this test at its round-2 test commit, the machine shared likewise).
import { MODEL_ESTIMATORS } from '@pitwall/analysis';
import { feedId, profileAbove, type Association, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { SessionTracker } from '@pitwall/engine';
import type { EngineView, QuickCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { defineFeature } from '../../src/features/feature.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { PwrecSource } from '../../src/input/pwrec-source.ts';
import { createLogger } from '../../src/log.ts';
import { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { buildSnapshot, type RecordedSnapshot } from '../../src/profiles/snapshot/index.ts';
import { recordedSnapshotOf } from '../../src/profiles/snapshot/recorded.ts';
import { segmentPackets, segmentPath } from '../../../../test-support/segments.ts';

const SEGMENT = 'race-zandvoort-lap10.pwrec.gz';
const FEED = feedId('budget');
const log = createLogger({ level: 'silent' });
/** Timed passes after one warm pass; the best of them counts. */
const PASSES = 3;
/** The pre-Task-12 speed (1.3–1.6 ms per frame) with a margin for load; 3.6–4.8 ms per frame at d817eea8. */
const TARGET_MS_PER_FRAME = 2;

type Values = Record<ProfileId, Record<EntryKey, ProfileValue>>;

/** The segment's frames, as frame assembly splits them. */
async function frameCount(): Promise<number> {
  const tracker = new SessionTracker({ feedId: FEED });
  const events = (await segmentPackets(SEGMENT)).flatMap(({ packet, receivedAtMs }) => tracker.push(packet, receivedAtMs));
  return [...events, ...tracker.end()].filter((e) => e.type === 'frame').length;
}

/** Each value with sensitivities as a learned value has them (see the header). */
function withSensitivities(values: Values): Values {
  const byEntry = new Map<EntryKey, (typeof MODEL_ESTIMATORS)[number]>();
  for (const e of MODEL_ESTIMATORS) for (const key of e.entries) byEntry.set(key, e);
  const byId = new Map(MODEL_ESTIMATORS.map((e) => [e.id, e]));
  const root = (key: string): EntryKey => key.split('#')[0] as EntryKey;
  const out: Values = {};
  for (const [profile, byKey] of Object.entries(values)) {
    const above = profileAbove(profile);
    out[profile] = Object.fromEntries(
      Object.entries(byKey).map(([key, v]) => {
        const reads = (byEntry.get(root(key))?.reads ?? []).flatMap((id) => byId.get(id)?.entries ?? []);
        const sensitivities: Record<ValueRef, number> = {};
        for (const k of Object.keys(byKey)) if (reads.includes(root(k))) sensitivities[`${profile}|${k}` as ValueRef] = 0.01;
        if (above !== null && values[above]?.[key as EntryKey] !== undefined) sensitivities[`${above}|${key}` as ValueRef] = 0.1;
        return [key, { ...v, sensitivities }];
      }),
    );
  }
  return out;
}

/**
 * The snapshot-sized run snapshot (see the header): the segment's empty snapshot as its replay enters it at the slots,
 * captured once, with sensitivities, as a snapshot sidecar entered at the slots.
 */
async function sizedSnapshot(): Promise<RecordedSnapshot> {
  const recorded = recordedSnapshotOf(segmentPath(SEGMENT), log);
  expect(recorded.sidecar, 'a committed segment has no snapshot sidecar').toBeNull();
  let captured: { values: Values; association: Association } | undefined;
  const capture: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.budget-snapshot',
    reads: ['feed'],
    cadence: 'frame',
    compute: (view: EngineView) => {
      if (captured === undefined && view.profiles.known) {
        captured = structuredClone({ values: view.profiles.value.values, association: view.profiles.value.association }) as { values: Values; association: Association };
      }
      return 0;
    },
  };
  const source = new PwrecSource({ feedId: FEED, path: segmentPath(SEGMENT), mode: 'asFastAsPossible' });
  const features = [defineFeature({ name: 'budget-snapshot', calculators: [capture], topics: [] })];
  const pipeline = new FeedPipeline({ feedId: FEED, source, hub: new TopicHub({ now: () => 0 }), features, log, recordedSnapshot: recorded });
  pipeline.start();
  await pipeline.done;
  if (captured === undefined) throw new Error('the replay entered no run snapshot');
  const profiles = Object.keys(captured.values);
  expect(profiles.filter((id) => id.startsWith('driver:ai:')).length, 'every AI driver of the 20-car race').toBeGreaterThan(10);
  const snapshot = buildSnapshot(withSensitivities(captured.values), captured.association);
  return { ...recorded, sidecar: { start: snapshot.fingerprint, startAt: null, snapshots: { [snapshot.fingerprint]: snapshot } } };
}

/** One pass: a fresh unserved pipeline replays the segment as fast as possible; its last position keeps the work observable. */
async function pass(snapshot: RecordedSnapshot): Promise<{ ms: number; sessionTimeMs: number | undefined; profiles: number }> {
  let profiles = 0;
  const count: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.budget-profiles',
    reads: ['feed'],
    cadence: 'frame',
    compute: (view: EngineView) => (view.profiles.known ? ++profiles : profiles),
  };
  const features = [...FEATURES, defineFeature({ name: 'budget-profiles', calculators: [count], topics: [] })];
  const source = new PwrecSource({ feedId: FEED, path: segmentPath(SEGMENT), mode: 'asFastAsPossible' });
  const pipeline = new FeedPipeline({ feedId: FEED, source, hub: new TopicHub({ now: () => 0 }), features, log, recordedSnapshot: snapshot });
  const start = performance.now();
  pipeline.start();
  await pipeline.done;
  const ms = performance.now() - start;
  return { ms, sessionTimeMs: pipeline.position()?.sessionTimeMs, profiles };
}

describe('replay pipeline budget', () => {
  it(`${SEGMENT}, every shipped feature, unserved, on a snapshot-sized run snapshot: the best of ${PASSES} warm passes replays a frame in under ${TARGET_MS_PER_FRAME} ms on average`, async () => {
    expect(process.env.PITWALL_FREEZE_OUTPUTS).toBe('1');
    const frames = await frameCount();
    expect(frames).toBeGreaterThan(300);
    const snapshot = await sizedSnapshot();
    const warm = await pass(snapshot);
    expect(warm.sessionTimeMs).toBeDefined();
    // the run snapshot is in force on the segment's frames
    expect(warm.profiles).toBeGreaterThan(300);
    const times: number[] = [];
    for (let i = 0; i < PASSES; i++) {
      const { ms, sessionTimeMs } = await pass(snapshot);
      times.push(ms);
      expect(sessionTimeMs).toBe(warm.sessionTimeMs);
    }
    const perFrame = Math.min(...times) / frames;
    console.info(`[replay pipeline budget] ${SEGMENT}, ${frames} frames: ${times.map((t) => t.toFixed(0)).join(' ms, ')} ms (best ${perFrame.toFixed(2)} ms per frame, target ${TARGET_MS_PER_FRAME} ms)`);
    expect(perFrame).toBeLessThan(TARGET_MS_PER_FRAME);
  }, 60_000);
});
