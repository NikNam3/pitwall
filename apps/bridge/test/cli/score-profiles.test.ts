// `pitwall score <file> [--profiles <snapshots.json>] [--defaults <estimatorId>[,…]] [--leave-out-learn]` (race model
// Plan 2 Task M10; design §16; review G5; C47's diagnostic rule, C59, C62c, C84): score runs a recording with other
// profiles in place of its run snapshot; it stores, publishes and writes nothing.
//
// The seam (`src/cli/commands/score.ts`): `scoreSnapshot(input)` gives the snapshot inputs score's run gets as its
// `recordedSnapshot` (`FeedPipelineOptions.recordedSnapshot`), in place of `recordedSnapshotOf(path)`:
//  - `--profiles <file>`: the file (a `RunSnapshots`, as a snapshot sidecar holds one) replaces the recording's snapshot
//    sidecar; it enters at this recording's start record (where its slots become known, as M5 enters a snapshot), never
//    at the file's `startAt`, and stays in force to the end;
//  - `--defaults <ids>`: every entry of the named estimators back to its declared default, every other value as it was;
//  - `--leave-out-learn`: M7a's chain over every session of every other complete round (practice and qualifying
//    included, R44), never the recording's own round;
//  - always the session's final association (its correction over its decisions over its start association, C62c), over
//    the start association of the file it runs on;
//  - no flags: the recording's own snapshot inputs, so the run is today's reprocess.
// The tests run what `scoreSnapshot` gives through M5's probe pipeline (`test/pipeline/snapshot-support.ts`) and look at
// `view.profiles`. Committed segments, temporary dirs only (C84).
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Association, CarId, EntryDeclaration, EntryKey, ProfileId, ProfileValue, RunSnapshot, RunSnapshots, SessionRef } from '@pitwall/domain';
import type { CliIo } from '../../src/cli/io.ts';
import { main } from '../../src/cli/pitwall.ts';
import { processRecording } from '../../src/cli/process-recording.ts';
import { scoreSnapshot, type ScoreProfiles, type ScoreSnapshotInput } from '../../src/cli/commands/score.ts';
import { effectiveConfig } from '../../src/feature-config.ts';
import { recordingDecisions } from '../../src/pipeline/decision-sidecars.ts';
import { writeCorrection } from '../../src/profiles/association/corrections.ts';
import { heldName } from '../../src/profiles/check/held-out.ts';
import { buildSnapshot, declaredSnapshot, decodeSnapshot, type RecordedSnapshot } from '../../src/profiles/snapshot/index.ts';
import type { StoredSlice } from '../../src/profiles/slices.ts';
import { openDatabase } from '../../src/storage/db.ts';
import { WeekendRepository } from '../../src/storage/weekend-repository.ts';
import { segmentPath } from '../fixtures/replay.ts';
import { CAR_OFFSET_TAU, LANE, LANE_TAU, learned, ZANDVOORT_LANE_MS } from '../profiles/support.ts';
import { AI, CARS, callsOf, chainInput, declaredOf, entry, field, toy, toySession, TRACK, withGenerated, type ToyLog } from '../profiles/learn/support.ts';
import { chosen, fakeRatingsFor, last, listing, log, profileStore, recordedSnapshotOf, replayOf, run, tmp, type Seen } from '../pipeline/snapshot-support.ts';
import { SessionFeeds } from '../../src/profiles/association/session-feeds.ts';

const LAP10 = segmentPath('race-zandvoort-lap10.pwrec.gz');
/** An AI car's stop in the race: a short segment for the CLI runs. */
const REJOIN = segmentPath('race-rejoin.pwrec.gz');
/** The record of LAP10 (1778 records) after which the live run edits the store. */
const EDIT_AT = 800;

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** The probe's view per frame: the snapshot in force, the association, the decisions. */
const perFrame = (seen: readonly Seen[]) => seen.map((s) => [s.at, s.snapshot, JSON.stringify(s.association), JSON.stringify(chosen(s))]);

/** A copy of `file` alone in a fresh dir, with the sidecars named in `sidecars` copied beside it. */
const copyOf = (file: string, sidecars: readonly string[] = []): string => {
  const to = join(tmp(), basename(file));
  copyFileSync(file, to);
  for (const suffix of sidecars) copyFileSync(`${file}${suffix}`, `${to}${suffix}`);
  return to;
};

/**
 * A live run of LAP10 with the synthetic profile store (M5's seam): its snapshot sidecar holds the start snapshot and,
 * after the store edit at `EDIT_AT` (the track's lane loss 18 s; the track and car populations' between spreads), a
 * second one, named by a recorded `snapshotChosen`. Built once per file.
 */
let recorded: Promise<{ file: string; live: Seen[] }> | undefined;
function liveRecording(): Promise<{ file: string; live: Seen[] }> {
  recorded ??= (async () => {
    const { store, closeAll } = profileStore();
    const feeds = new SessionFeeds();
    const live = await run(LAP10, {
      record: true,
      extra: { runSnapshot: { store, ratingsFor: fakeRatingsFor(), feeds }, association: { feeds, namings: () => [] } },
      after: (index) => {
        if (index !== EDIT_AT) return;
        store.apply({ kind: 'profiles.override.set', profile: 'track:26', key: LANE.key, value: 18_000, note: 'test' });
        store.apply({ kind: 'profiles.override.set', profile: 'track:population', key: LANE_TAU.key, value: 2_500, note: 'test' });
        store.apply({ kind: 'profiles.override.set', profile: 'car:population', key: CAR_OFFSET_TAU.key, value: 0.02, note: 'test' });
      },
    });
    closeAll();
    expect(chosen(last(live.seen)), 'the live run committed one snapshotChosen').toHaveLength(1);
    return { file: live.file!, live: live.seen };
  })();
  return recorded;
}

/** The recording's session and player car, as a reprocess stores them (a temporary database). */
async function storedOf(file: string): Promise<{ ref: SessionRef; playerCar: CarId }> {
  const db = openDatabase(join(tmp(), 'ref.db'));
  try {
    await processRecording(file, db, log, new AbortController().signal, effectiveConfig([]), 'unversioned');
    const repo = new WeekendRepository(db, { rulesVersion: 'unversioned' });
    const rows = repo.weekendIds().flatMap((w) => repo.sessionsOf(w));
    expect(rows, 'one stored session').toHaveLength(1);
    const row = rows[0]!;
    return { ref: { sessionUid: row.sessionUid, weekendId: row.weekendId }, playerCar: row.playerCar };
  } finally {
    db.close();
  }
}

const emptyDir = (name: string): string => mkdtempSync(join(tmpdir(), `pitwall-m10-${name}-`));

/** `scoreSnapshot` over `file` with `flags`, its recorded inputs the synthetic entries' (M5's seam). */
const scored = (file: string, flags: ScoreProfiles, o: Partial<ScoreSnapshotInput> = {}): Promise<RecordedSnapshot> =>
  scoreSnapshot({ path: file, flags, recorded: recordedSnapshotOf(file), dataDir: o.dataDir ?? emptyDir('data'), estimators: o.estimators ?? [], ...o });

/** The replay of `file` with score's snapshot inputs `snapshot` (its decisions sidecar as a reprocess reads it). */
const scoreRun = (file: string, snapshot: RecordedSnapshot) => run(file, { extra: { recorded: recordingDecisions(file, log), recordedSnapshot: snapshot } });

/** A given profiles file: one snapshot whose track:26 lane loss is `laneMs`, its start `start`, its `startAt` late in the recording. */
function givenFile(start: Association, laneMs: number, startAt = 1_700): { path: string; snapshots: RunSnapshots } {
  const snapshot: RunSnapshot = buildSnapshot({ 'track:26': { [LANE.key]: learned(laneMs, 400) } }, start);
  const snapshots: RunSnapshots = { start: snapshot.fingerprint, startAt, snapshots: { [snapshot.fingerprint]: snapshot } };
  const path = join(emptyDir('given'), 'snapshots.json');
  writeFileSync(path, `${JSON.stringify(snapshots, null, 2)}\n`);
  return { path, snapshots };
}

/** The value of `key` in `profile` the probe saw last. */
const valueSeen = (values: Record<ProfileId, Record<EntryKey, ProfileValue>> | null, profile: ProfileId, key: EntryKey): number | undefined => {
  const v = values?.[profile]?.[key]?.value;
  return v?.known === true ? v.value : undefined;
};

describe('pitwall score: no flags (M10)', { timeout: 240_000 }, () => {
  it('no flags: today\'s output: the run equals the reprocess of the recording, its sidecars included', async () => {
    const { file } = await liveRecording();
    const reprocess = await run(file, { extra: replayOf(file) });
    const score = await scoreRun(file, await scored(file, {}));
    expect(perFrame(score.seen)).toEqual(perFrame(reprocess.seen));
    expect(score.values).toEqual(reprocess.values);
    expect(score.hash).toBe(reprocess.hash);

    // a recording without a snapshot sidecar: declared defaults from its slots, as the reprocess
    const bare = copyOf(LAP10);
    const bareReprocess = await run(bare, { extra: replayOf(bare) });
    const bareScore = await scoreRun(bare, await scored(bare, {}));
    expect(perFrame(bareScore.seen)).toEqual(perFrame(bareReprocess.seen));
    expect(bareScore.values).toEqual(bareReprocess.values);
  });
});

describe('pitwall score --profiles (M10; design §16; review G5)', { timeout: 240_000 }, () => {
  it('--profiles replaces the sidecar and writes no file', async () => {
    const { file } = await liveRecording();
    const start = (await scored(file, {})).sidecar;
    expect(start, 'the live recording has a snapshot sidecar').not.toBeNull();
    const { path: given } = givenFile(start!.snapshots[start!.start]!.start, 20_000);
    const givenText = readFileSync(given, 'utf8');
    const dataDir = emptyDir('data');
    const folder = listing(join(file, '..'));

    const score = await scoreRun(file, await scored(file, { profiles: given }, { dataDir }));
    // the given lane loss, not the sidecar's (17 019 declared, 18 000 after the edit), to the end: also after the
    // recorded snapshotChosen, which names a snapshot of the replaced sidecar
    const after = score.seen.filter((s) => s.slots);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((s) => s.snapshot !== null), 'the given profiles are in force on every frame with slots').toBe(true);
    expect(valueSeen(score.values, 'track:26', LANE.key)).toBe(20_000);
    // nothing written: not beside the recording, not in the data dir, not to the given file
    expect(listing(join(file, '..'))).toEqual(folder);
    expect(readdirSync(dataDir)).toEqual([]);
    expect(readFileSync(given, 'utf8')).toBe(givenText);
  });

  it('--profiles replaces the sidecar and writes no file: the CLI run exits 0, nothing beside the recording or in the data dir', async () => {
    const file = copyOf(REJOIN);
    const { path: given } = givenFile({ track: 'track:26', car: [], tyre: {}, aiDriver: [], humanDriver: [] }, 20_000, 0);
    const givenText = readFileSync(given, 'utf8');
    const folder = listing(join(file, '..'));
    const dataDir = emptyDir('cli-data');
    const out: string[] = [], err: string[] = [];
    const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), env: { PITWALL_DATA_DIR: dataDir }, signal: new AbortController().signal };
    const code = await main(['score', file, '--profiles', given], io);
    expect(code, err.join('\n')).toBe(0);
    // the report is printed as without the flag (its tables)
    expect(out.some((l) => l.startsWith('rejoin'))).toBe(true);
    expect(listing(join(file, '..'))).toEqual(folder);
    expect(readdirSync(dataDir)).toEqual([]);
    expect(readFileSync(given, 'utf8')).toBe(givenText);
  });

  it('--profiles enters at this recording\'s start record; the final association wins', async () => {
    const { file } = await liveRecording();
    const { ref, playerCar } = await storedOf(file);
    const own = (await scored(file, {})).sidecar!;
    const recordingStart = own.snapshots[own.start]!.start;
    const aiSlot = recordingStart.aiDriver.findIndex((p, slot) => p !== null && slot !== (playerCar as number));
    expect(aiSlot, 'an AI slot in the recording').toBeGreaterThanOrEqual(0);

    // the given file's start association names other profiles than the recording's: a person for the player's human
    // role and another AI driver; its startAt lies late in the recording
    const fileStart: Association = structuredClone(recordingStart);
    fileStart.humanDriver[playerCar as number] = 'driver:person:given';
    fileStart.aiDriver[aiSlot] = 'driver:ai:999';
    const { path: given } = givenFile(fileStart, 20_000, 1_700);

    // the session's correction (C62c) names the player's human role
    const dataDir = emptyDir('data');
    writeCorrection(dataDir, {
      session: ref,
      roles: [{ role: { kind: 'humanDriver', car: playerCar }, profile: 'driver:person:scored', seat: null, committedAt: '2026-11-24T10:00:00.000Z' }],
    });

    const score = await scoreRun(file, await scored(file, { profiles: given }, { dataDir }));
    // it enters where the slots become known, as M5 enters a snapshot, not at the file's startAt
    expect(score.seen.length).toBeGreaterThan(0);
    for (const s of score.seen) expect(s.snapshot !== null, `at ${s.at}`).toBe(s.slots);
    // the session's final association: its correction over the recording's own start, never the file's
    const association = last(score.seen).association!;
    expect(association.humanDriver[playerCar as number]).toBe('driver:person:scored');
    expect(association.aiDriver[aiSlot]).toBe(recordingStart.aiDriver[aiSlot]);
    expect(association.track).toBe('track:26');
    expect(valueSeen(score.values, 'track:26', LANE.key)).toBe(20_000);
  });

  it('without --profiles the final association wins too: a correction over the recording\'s start', async () => {
    const { file } = await liveRecording();
    const { ref, playerCar } = await storedOf(file);
    const dataDir = emptyDir('data');
    writeCorrection(dataDir, {
      session: ref,
      roles: [{ role: { kind: 'humanDriver', car: playerCar }, profile: 'driver:person:scored', seat: null, committedAt: '2026-11-24T10:00:00.000Z' }],
    });
    const score = await scoreRun(file, await scored(file, {}, { dataDir }));
    expect(last(score.seen).association!.humanDriver[playerCar as number]).toBe('driver:person:scored');
  });
});

/** Registered estimators of the synthetic entries (`test/profiles/support.ts`): only their ids are read by `--defaults`. */
const ESTIMATORS = ['pit-loss.lane', 'car-pace.offset', 'tyre-pace.fresh', 'pit-stop.stop'].map((id) => toy({ id, key: `toy.${id}`, who: 'track', log: [] }));

describe('pitwall score --defaults (M10)', { timeout: 240_000 }, () => {
  it('--defaults only the named: the named estimators\' entries back to their declared defaults, every other value as recorded', async () => {
    const { file } = await liveRecording();
    const reprocess = await run(file, { extra: replayOf(file) });
    // as recorded after the edit
    expect(valueSeen(reprocess.values, 'track:26', LANE.key)).toBe(18_000);
    expect(valueSeen(reprocess.values, 'track:population', LANE_TAU.key)).toBe(2_500);
    expect(valueSeen(reprocess.values, 'car:population', CAR_OFFSET_TAU.key)).toBe(0.02);

    const score = await scoreRun(file, await scored(file, { defaults: ['pit-loss.lane'] }, { estimators: ESTIMATORS }));
    // the recorded snapshots stay in force as recorded (the snapshotChosen still names one)
    expect(perFrame(score.seen).map(([at, snapshot]) => [at, snapshot !== null])).toEqual(perFrame(reprocess.seen).map(([at, snapshot]) => [at, snapshot !== null]));
    // pit-loss.lane's entries: their declared defaults (the track file's lane loss; the between spread's neutral default)
    expect(valueSeen(score.values, 'track:26', LANE.key)).toBe(ZANDVOORT_LANE_MS);
    expect(valueSeen(score.values, 'track:population', LANE_TAU.key)).toBe(1_500);
    // car-pace.offset's: as recorded
    expect(valueSeen(score.values, 'car:population', CAR_OFFSET_TAU.key)).toBe(0.02);
    expect(score.values?.['car:population']?.[CAR_OFFSET_TAU.key]).toEqual(reprocess.values?.['car:population']?.[CAR_OFFSET_TAU.key]);
    // every value of an estimator not named, in every profile, as the reprocess saw it
    const notNamed = (values: typeof score.values) =>
      Object.fromEntries(Object.entries(values ?? {}).map(([p, byKey]) => [p, Object.fromEntries(Object.entries(byKey).filter(([k]) => k !== LANE.key && k !== LANE_TAU.key))]));
    expect(notNamed(score.values)).toEqual(notNamed(reprocess.values));
  });

  it('--defaults over --profiles: the given file\'s values of the named estimators back to their declared defaults', async () => {
    const { file } = await liveRecording();
    const own = (await scored(file, {})).sidecar!;
    const { path: given } = givenFile(own.snapshots[own.start]!.start, 20_000);
    const score = await scoreRun(file, await scored(file, { profiles: given, defaults: ['pit-loss.lane'] }, { estimators: ESTIMATORS }));
    expect(valueSeen(score.values, 'track:26', LANE.key)).toBe(ZANDVOORT_LANE_MS);
  });

  it('--defaults naming no registered estimator is a usage error naming it; nothing runs', async () => {
    await expect(scored(copyOf(REJOIN), { defaults: ['no-such-estimator'] }, { estimators: ESTIMATORS })).rejects.toThrow(/no-such-estimator/);
    const dataDir = emptyDir('cli-data');
    const err: string[] = [];
    const io: CliIo = { out: () => {}, err: (l) => err.push(l), env: { PITWALL_DATA_DIR: dataDir }, signal: new AbortController().signal };
    const code = await main(['score', copyOf(REJOIN), '--defaults', 'no-such-estimator'], io);
    expect(code).toBe(1);
    expect(err.join('\n')).toContain('no-such-estimator');
    expect(readdirSync(dataDir)).toEqual([]);
  });
});

describe('pitwall score --leave-out-learn (M10; design §16; R44; review G5)', { timeout: 240_000 }, () => {
  /** A track toy and a driver toy reading it (M7a's chain order: track first). */
  const toys = (log: ToyLog) => ({
    estimators: [
      toy({ id: 'toy-track', key: 'toy.track', who: 'track', log }),
      toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, reads: ['toy-track'] }),
    ],
    entries: [entry('toy.track', 'track', { estimator: 'toy-track' }), entry('toy.pace', 'driver', { estimator: 'toy-pace' })] as EntryDeclaration[],
  });

  /** Round `round`'s practice, qualifying and race (uids `uid`, +1, +2), the track's laps at `base`. */
  const roundOf = (round: string, uid: number, base: number, o: { open?: boolean } = {}): StoredSlice[] =>
    (['practice', 'qualifying', 'race'] as const).map((kind, i) =>
      toySession({ uid: uid + i, weekend: `w-${round}`, kind, round, ...(o.open !== undefined && { open: o.open }), slots: field({ base: base + 5 * i, wobble: 2 }) }),
    );

  /** `s` as the stored session `ref`. */
  const as = (s: StoredSlice, ref: SessionRef): StoredSlice => ({ ...s, ref, slice: { ...s.slice, ref } as StoredSlice['slice'] });

  /** The snapshot a replay of `r` hands its run (M5): its sidecar's start snapshot, else declared defaults over `start`. */
  const handed = (r: RecordedSnapshot, start: Association): RunSnapshot =>
    r.sidecar !== null ? decodeSnapshot(r.sidecar.snapshots[r.sidecar.start], r.entries, r.declared) : declaredSnapshot(start, r.entries, r.declared);

  it('--leave-out-learn never learns from the own round, and learns from the other rounds\' practice and qualifying', async () => {
    const file = copyOf(LAP10);
    const { ref } = await storedOf(file);
    const toyLog: ToyLog = [];
    const { estimators, entries } = toys(toyLog);

    // the own round: its practice and qualifying, and its race, the recording's session; the track far off the others
    const [ownPractice, ownQualifying, ownRaceToy] = roundOf('own', 1, 2_000);
    const ownRace = as(ownRaceToy!, ref);
    const own = [ownPractice!, ownQualifying!, ownRace];
    const others = [...roundOf('r2', 11, 1_000), ...roundOf('r3', 21, 1_000)];
    const open = roundOf('r4', 31, 3_000, { open: true });
    const sessions = [...own, ...others, ...open];

    const generated = withGenerated(entries);
    const declared = declaredOf(generated);
    const recorded: RecordedSnapshot = {
      sidecar: null,
      entries: generated,
      declared: (id, key) => {
        const v = declared(id, key);
        if (v === undefined) throw new Error(`no declared default of ${id} ${key}`);
        return v;
      },
    };
    const { sessions: _none, stats: _stats, estimators: _e, ...chain } = chainInput({ estimators, entries, sessions: [] });
    const dataDir = emptyDir('data');
    const snapshot = await scoreSnapshot({
      path: file,
      flags: { leaveOutLearn: true },
      recorded,
      dataDir,
      estimators,
      learn: { sessions: async () => sessions, chain },
    });

    // the chain estimated over the other complete rounds' sessions, practice and qualifying included, never the own round's
    const estimated = new Set(['toy-track', 'toy-pace'].flatMap((id) => callsOf(toyLog, id, 'estimate').flatMap((c) => c.sessions)));
    expect(estimated.size).toBeGreaterThan(0);
    for (const s of others) expect(estimated.has(heldName(s.ref)), `${heldName(s.ref)} (${s.slice.kind}) learned from`).toBe(true);
    for (const s of [...own, ...open]) expect(estimated.has(heldName(s.ref)), `${heldName(s.ref)} never learned from`).toBe(false);

    // scored with that snapshot: the track's value from the other rounds (1 000), not the own round's (2 000)
    const start: Association = { track: TRACK, car: [...CARS], tyre: {}, aiDriver: [...AI], humanDriver: AI.map(() => null) };
    const value = handed(snapshot, start).values[TRACK]?.['toy.track']?.value;
    expect(value?.known === true && value.value).toBeGreaterThan(900);
    expect(value?.known === true && value.value).toBeLessThan(1_100);
    // a diagnostic stores nothing (C47; review I11)
    expect(readdirSync(dataDir)).toEqual([]);
    expect(readdirSync(join(file, '..'))).toEqual([basename(file)]);
  });
});
