// Race model Plan 2 Task M5, the planning replay's final pass and its inputs (C62d; contract changes 9, 10; R72, R78;
// review I2, N1, O1, O2, P1, P2, P3, P5). `replayForPlanning` runs in the rebuild worker, which has no data dir: it plays
// the qualifying on the job's run snapshot (never the recording's `.snapshot.json`) and its practice basis with the
// associations the job carries (`basisOf` reads no file), every basis session with the round's race-length setting. At
// the qualifying's end, before the job's input is built, one scheduler pass runs with `force` = the read closure of
// `FORECAST_UNITS` plus every `round:*` and `refined:*` calculator, on a copy of the ended live state with the race
// assumptions in place (laps, `settings.raceLength`, …), its delta from the last pass's list lengths (so an incremental
// accumulator equals from scratch); its outputs are on `PlanningReplay.outputs`. A live feed's ended session runs no
// such pass. Called in process here (as the rebuild worker calls it), with the test's units added to the features.
//
// Synthetic sessions in fresh temporary data dirs (C84); the race-model profile store with the catalogue's entries on a
// temporary data dir, its values the job's snapshot.
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ENTRIES, basisSlices, refinedCalculator, refinedId, roundCalculator, ZERO_POINTS, type LiveOutput } from '@pitwall/analysis';
import { carId, feedId, IMPORTED, type Association, type Known, type ProfileId, type RaceLength, type RunSnapshot, type RunSnapshots } from '@pitwall/domain';
import type { EngineView, IncrementalCalculator, QuickCalculator } from '@pitwall/engine';
import { toyLevel } from '../../../../packages/analysis/test/shared/refine/support.ts';
import { loadFeatureConfig } from '../../src/feature-config.ts';
import { defineFeature, type Feature } from '../../src/features/feature.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { PwrecSource } from '../../src/input/pwrec-source.ts';
import { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { writeCorrection } from '../../src/profiles/association/corrections.ts';
import { snapshotSidecarPath } from '../../src/profiles/snapshot/index.ts';
import { replayForPlanning, type PlanningReplay } from '../../src/planning/replay.ts';
import type { ReplayJob } from '../../src/storage/rebuild-service-types.ts';
import { opener, RATINGS, tempDataDir, trackFiles } from '../profiles/support.ts';
import { cleanUp, newPlace, QUALIFYING_CARS, RULES, silent, storePractice, storeQualifying, TRACK, type Place, type Stored } from './round-harness.ts';

const stores = opener();
afterEach(async () => {
  await cleanUp();
  stores.closeAll();
});

/** The wear-factors track correction of the C5 (a kind-1 per-setting entry, R68), the toy's key. */
const TC16 = 'wear-factors.trackCorrection.16';
const RACE_LAPS = 5;
const human = (car: number) => ({ kind: 'humanDriver' as const, car: carId(car) });

/** What the pass probe saw on one run: the session's setting and laps, the basis sessions' settings and associations, the snapshot in force, the laps the delta added, the projection's laps. */
type Pass = {
  raceLength: RaceLength | 'unknown';
  totalLaps: number;
  basis: { session: string; association: Association }[] | null;
  basisSettings: (RaceLength | 'unknown')[] | 'threw';
  snapshot: string | null;
  newLaps: number;
  laps: number;
};

/**
 * The test's units, ids under `refined:` so the final pass forces them: a quick probe that keeps what it saw on each run
 * (cadence: a lap, so on a live run every run after the first adds laps), and an incremental lap count (from scratch:
 * the projection's laps).
 */
function testUnits(): { feature: Feature; passes: Pass[] } {
  const passes: Pass[] = [];
  const probe: QuickCalculator<number> = {
    kind: 'quick',
    id: 'refined:test.pass',
    reads: ['laps', 'decisions'],
    cadence: { onChange: ['laps'] },
    compute: (view: EngineView) => {
      const { session } = view.live;
      passes.push({
        raceLength: session.settings.raceLength,
        totalLaps: session.totalLaps,
        basis: view.basis === undefined ? null : view.basis.sessions.map((s) => ({ session: s.sessionUid, association: structuredClone(s.association) as Association })),
        // the basis sessions as refinement reads them (M8's `basisSlices`): their setting is the live state's (R72)
        basisSettings: ((): (RaceLength | 'unknown')[] | 'threw' => {
          try {
            return basisSlices(view).map((s) => s.settings.raceLength);
          } catch {
            return 'threw';
          }
        })(),
        snapshot: view.profiles.known ? view.profiles.value.snapshot : null,
        newLaps: (view.delta.after.laps ?? 0) - (view.delta.before.laps ?? 0),
        laps: view.history.laps.length,
      });
      return passes.length;
    },
  };
  const count: IncrementalCalculator<number, number> = {
    kind: 'incremental',
    id: 'refined:test.laps',
    reads: ['laps'],
    cadence: { onChange: ['laps'] },
    init: (view) => view.history.laps.length,
    update: (acc, delta) => acc + (delta.after.laps ?? 0) - (delta.before.laps ?? 0),
    output: (acc) => acc,
  };
  return { feature: defineFeature({ name: 'final-pass-probe', calculators: [probe, count], topics: [] }), passes };
}

/** M8's round and refined calculators of a toy kind-1 per-setting estimator of the track (R78's pass reads `next`). */
/** The synthetic recordings' laps are 0 ms, which a log-scale level cannot observe: the toy reads each lap as 90 s longer. */
const toy = () => {
  const base = toyLevel({ id: 'final-pass-toy.track-correction-16', key: TC16, type: 'track', sigma: 0.01 });
  return { ...base, measure: (slice: Parameters<typeof base.measure>[0], ctx: Parameters<typeof base.measure>[1]) => base.measure({ ...slice, projection: { ...slice.projection, laps: slice.projection.laps.map((l) => ({ ...l, lapTimeMs: l.lapTimeMs + 90_000 })) } }, ctx) };
};
const toyFeature = (): Feature => {
  const e = toy();
  return defineFeature({ name: 'final-pass-toy', calculators: [roundCalculator(e), refinedCalculator(e, { live: ['laps'] })], topics: [] });
};

/** The qualifying's slots' association, the player (#2, slot 19) named `human19`. */
const startOf = (human19: ProfileId | null = null): Association => ({
  track: `track:${TRACK}`,
  car: QUALIFYING_CARS.map((c) => `car:${c.teamId}`),
  tyre: { 16: 'tyre:16', 17: 'tyre:17', 18: 'tyre:18' },
  aiDriver: QUALIFYING_CARS.map(() => null),
  humanDriver: QUALIFYING_CARS.map((_, i) => (i === 19 ? human19 : null)),
});

/** A run snapshot of the race-model store (catalogue entries) with the track's profile, as the runner resolves it when a round opens. */
function roundSnapshot(): RunSnapshot {
  const store = stores.open(tempDataDir(), { entries: ALL_ENTRIES, tracks: trackFiles(), ratings: RATINGS, stored: () => ({ trackIds: [], teamIds: [], aiDriverIds: [] }), zeroPoints: ZERO_POINTS });
  store.ensureFor({ trackId: TRACK, teamIds: [], aiDriverIds: [], compounds: [] });
  return { fingerprint: 'fp-round', values: store.resolvedAll(), start: startOf() };
}

/** A stored qualifying and practice of the round, the qualifying's own snapshot sidecar written as its session start would. */
async function round(place: Place): Promise<{ qualifying: Stored; practice: Stored }> {
  const qualifying = await storeQualifying(place);
  const practice = await storePractice(place);
  const own: RunSnapshots = { start: 'fp-of-the-recording', startAt: 1, snapshots: { 'fp-of-the-recording': { fingerprint: 'fp-of-the-recording', values: {}, start: startOf('driver:person:sidecar') } } };
  writeFileSync(snapshotSidecarPath(qualifying.file), JSON.stringify(own));
  // the practice's own sidecar and its correction: neither reaches the worker, which reads no file
  writeFileSync(snapshotSidecarPath(practice.file), JSON.stringify({ ...own, snapshots: { 'fp-of-the-recording': { ...own.snapshots['fp-of-the-recording']!, start: { ...startOf(), humanDriver: QUALIFYING_CARS.map((_, i) => (i === 0 ? 'driver:person:sidecar' : null)) } } } }));
  writeCorrection(place.dirs.root, { session: practice.ref, roles: [{ role: human(0), profile: 'driver:person:corrected', seat: { teamId: 0, raceNumber: 2 }, committedAt: '2026-11-24T08:00:00.000Z' }] });
  return { qualifying, practice };
}

/** The job the runner hands the worker: the round's snapshot, the practice's association as carried (`driver:person:carried` on slot 0). */
const jobOf = (r: { qualifying: Stored; practice: Stored }, raceLength: RaceLength, snapshot: RunSnapshot): ReplayJob => ({
  pwrecPath: r.qualifying.file,
  basisOverride: [r.practice.key],
  laps: RACE_LAPS,
  raceLength,
  sets: 'carried',
  conditions: IMPORTED,
  profiles: null,
  snapshot,
  associations: [{ session: r.practice.ref, association: { ...startOf(), car: ['car:0', 'car:0', 'car:1', 'car:1'], humanDriver: ['driver:person:carried', null, null, null] } }],
});

async function replay(place: Place, job: ReplayJob, features: readonly Feature[]): Promise<PlanningReplay> {
  const result = await replayForPlanning(job, { dbPath: join(place.dirs.root, 'live.db'), config: loadFeatureConfig(place.dirs.root, FEATURES), rulesVersion: RULES, log: silent, features: [...FEATURES, ...features] });
  expect(result).not.toBeNull();
  return result!;
}

const factCount = (place: Place): number => (place.db.prepare('SELECT COUNT(*) AS n FROM facts').get() as { n: number }).n;

describe('the planning replay\'s inputs (C62d; contract changes 9, 10; review I2)', { timeout: 300_000 }, () => {
  it('the final pass reads the race assumptions: laps and race-length setting; the practice basis takes the round\'s setting (R72)', async () => {
    const place = newPlace();
    const r = await round(place);
    const units = testUnits();
    await replay(place, jobOf(r, 'short', roundSnapshot()), [units.feature]);
    const final = units.passes.at(-1)!;
    expect(final).toMatchObject({ raceLength: 'short', totalLaps: RACE_LAPS, newLaps: 0 });
    // in the final pass the practice basis takes the round's setting: refinement reads it from the live state (R72)
    expect(units.passes.length).toBeGreaterThan(1);
    expect(final.basis?.map((b) => b.session)).toEqual([r.practice.ref.sessionUid]);
    expect(final.basisSettings).toEqual(['short']);
    // the replay's own passes saw the qualifying's own live state, never the assumptions
    for (const pass of units.passes.slice(0, -1)) expect(pass.totalLaps).not.toBe(RACE_LAPS);
  });

  it('basisOf reads no file (review I2): the practice\'s association is the job\'s, not its sidecar\'s or its correction\'s', async () => {
    const place = newPlace();
    const r = await round(place);
    const units = testUnits();
    await replay(place, jobOf(r, 'short', roundSnapshot()), [units.feature]);
    expect(units.passes.length).toBeGreaterThan(0);
    for (const pass of units.passes) expect(pass.basis?.[0]?.association.humanDriver[0]).toBe('driver:person:carried');
  });

  it('the planning replay uses the job\'s snapshot, never the qualifying\'s .snapshot.json (C62d)', async () => {
    const place = newPlace();
    const r = await round(place);
    const units = testUnits();
    await replay(place, jobOf(r, 'short', roundSnapshot()), [units.feature]);
    expect(units.passes.length).toBeGreaterThan(0);
    for (const pass of units.passes) expect(pass.snapshot).toBe('fp-round');
  });
});

describe('the final pass (R78; review N1, O1, P1, P2, P3, P5)', { timeout: 300_000 }, () => {
  it('an incremental calculator after the final pass equals from scratch (review P2)', async () => {
    const place = newPlace();
    const r = await round(place);
    const units = testUnits();
    const result = await replay(place, jobOf(r, 'short', roundSnapshot()), [units.feature]);
    expect(result.outputs).toBeDefined();
    const fromScratch = units.passes.at(-1)!.laps;
    expect(fromScratch).toBeGreaterThan(0);
    expect(result.outputs!.get('refined:test.laps')).toBe(fromScratch);
    expect(result.outputs!.get('refined:test.pass')).toBe(units.passes.length);
  });

  it('the final pass appends nothing: projection lengths and the scratch storage are unchanged', async () => {
    const place = newPlace();
    const r = await round(place);
    const units = testUnits();
    const facts = factCount(place);
    const recordings = readdirSync(place.dirs.recordings).sort();
    await replay(place, jobOf(r, 'short', roundSnapshot()), [units.feature]);
    const [before, final] = [units.passes.at(-2)!, units.passes.at(-1)!];
    // the pass added no lap (its delta is empty) and the projection holds what the replay's last run held
    expect(final.newLaps).toBe(0);
    expect(final.laps).toBe(before.laps);
    // the bridge's database and the recordings: as they were (the replay stores in its own scratch storage only)
    expect(factCount(place)).toBe(facts);
    expect(readdirSync(place.dirs.recordings).sort()).toEqual(recordings);
  });

  it('a planning round with the setting short: the final pass\'s refined value of a toy kind-1 per-setting estimator is its #short value, on PlanningReplay (R78; review N1, O1, P5)', async () => {
    const place = newPlace();
    const r = await round(place);
    const snapshot = roundSnapshot();
    const result = await replay(place, jobOf(r, 'short', snapshot), [toyFeature()]);
    const refined = result.outputs?.get(refinedId(toy().id)) as Known<LiveOutput> | undefined;
    expect(refined?.known).toBe(true);
    if (refined?.known !== true) return;
    const track = `track:${TRACK}`;
    const learned = snapshot.values[track]!;
    // the next session's value moved by this session's laps at the round's setting only (R72: the qualifying takes the race's)
    expect(refined.value.next[track]?.[`${TC16}#short`]?.value).not.toEqual(learned[`${TC16}#short`]?.value);
    expect(refined.value.next[track]?.[`${TC16}#full`]?.value).toEqual(learned[`${TC16}#full`]?.value);
  });

  it('the planning pass hands nextLevels to C7 (review P3)', async () => {
    const place = newPlace();
    const r = await round(place);
    const result = await replay(place, jobOf(r, 'short', roundSnapshot()), [toyFeature()]);
    const refined = result.outputs?.get(refinedId(toy().id)) as Known<LiveOutput> | undefined;
    expect(refined?.known).toBe(true);
    if (refined?.known !== true) return;
    // the levels the planning job's draw takes: for the next session ('new'), at the round's setting
    expect(refined.value.nextLevels.length).toBeGreaterThan(0);
    for (const level of refined.value.nextLevels) expect(level.target).toBe('new');
    expect(refined.value.nextLevels.map((l) => l.ref)).toContain(`track:${TRACK}|${TC16}#short`);
    // and they reach the job's input through the final pass's outputs (planningInputFrom keeps them, review O1)
    expect(result.input).toBeDefined();
  });

  it('a live feed\'s ended session runs no final pass', async () => {
    const place = newPlace();
    const { qualifying } = await round(place);
    const units = testUnits();
    const ended: unknown[] = [];
    const id = feedId('live');
    const pipeline = new FeedPipeline({
      feedId: id,
      source: new PwrecSource({ feedId: id, path: qualifying.file, mode: 'asFastAsPossible' }),
      hub: new TopicHub({ now: () => 0 }),
      features: [units.feature],
      log: silent,
      // the planning module is told the session ended, as on a live feed (`feed-pipeline.ts`'s shared end path)
      planning: { sessionStarted: () => {}, sessionEnded: (_feed, e) => void ended.push(e) },
    });
    pipeline.start();
    await pipeline.done;
    expect(ended).toHaveLength(1);
    expect(units.passes.length).toBeGreaterThan(1);
    // every run after the first came with a new lap: none was forced at the end
    for (const pass of units.passes.slice(1)) expect(pass.newLaps).toBeGreaterThan(0);
    for (const pass of units.passes) expect(pass.totalLaps).not.toBe(RACE_LAPS);
  });
});
