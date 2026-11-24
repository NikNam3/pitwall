// Race model Plan 2 Task M5, contract change 8: each basis session's final association reaches `view.basis` (C62, C62c,
// C38). When a basis session enters the run's basis the bridge reads its final association (`BasisInputs.association`:
// `storedAssociation(dataDir)`) and appends it to the basis sidecar's `associations` with the record index; the run's
// `StoredSession.association` is it. A replay reads the recorded one, so a correction made later changes nothing there;
// a basis session without a recorded association keeps the one from its slots, human frames none. A stored practice of
// the race's seat in one temporary database, its correction in a temporary data dir; the race on a manual source
// (live-like), replayed from its session file (C84). Shared seam: `./basis-support.ts`.
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { carId, feedId, type Association, type FeedId } from '@pitwall/domain';
import type { EngineView, QuickCalculator } from '@pitwall/engine';
import { packetBytes } from '../../../../packages/engine/test/builders/index.ts';
import { defineFeature, type Feature } from '../../src/features/feature.ts';
import { TopicHub } from '../../src/hub/topic-hub.ts';
import { PwrecSource } from '../../src/input/pwrec-source.ts';
import { basisSidecarPath, recordingBasis } from '../../src/pipeline/basis-sidecar.ts';
import { recordingDecisions } from '../../src/pipeline/decision-sidecars.ts';
import { FeedPipeline } from '../../src/pipeline/feed-pipeline.ts';
import { TeamFeeds } from '../../src/pipeline/team-feeds.ts';
import { writeCorrection } from '../../src/profiles/association/corrections.ts';
import { storedAssociation } from '../../src/profiles/basis/stored-association.ts';
import { openDatabase, type Db } from '../../src/storage/db.ts';
import { ManualSource } from '../helpers/manual-source.ts';
import { AT, builder, fakeLastChoice, fakeRebuild, log, RACE_UID, RULES, SESSION_TYPE, settle, storeSession, tmp } from './basis-support.ts';

const A = feedId('udp-20777');
const WEEKEND = 52;
const human = (car: number) => ({ kind: 'humanDriver' as const, car: carId(car) });

/** What the probe saw on one frame: per basis session (`uid/playerCar`) its association (`null`: none in the view). */
type Seen = { at: number; associations: Record<string, Association> | null };

function associationProbe(): { feature: Feature; seen: Seen[] } {
  const seen: Seen[] = [];
  const calc: QuickCalculator<number> = {
    kind: 'quick',
    id: 'test.basis-association-probe',
    reads: ['feed', 'decisions'],
    cadence: 'frame',
    compute: (view: EngineView) => {
      const basis = view.basis;
      seen.push({
        at: view.live.sessionTime,
        associations: basis === undefined ? null : Object.fromEntries(basis.sessions.map((s) => [`${s.sessionUid}/${s.playerCar}`, structuredClone(s.association) as Association])),
      });
      return seen.length;
    },
  };
  return { feature: defineFeature({ name: 'basis-association-probe', calculators: [calc], topics: [] }), seen };
}

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** A live race of the seat (player 0, team 3) on a manual source, its basis inputs with `storedAssociation(dataDir)`. */
function liveRace(db: Db, dataDir: string, id: FeedId = A) {
  const probe = associationProbe();
  const source = new ManualSource(id);
  const dir = tmp();
  const pipeline = new FeedPipeline({
    feedId: id,
    source,
    hub: new TopicHub({ now: () => 0 }),
    features: [probe.feature],
    log,
    teams: new TeamFeeds(),
    storage: { db, rulesVersion: RULES, recordingsDir: dir },
    wallClock: () => AT.race,
    basis: { rebuild: fakeRebuild(db).service, lastChoice: fakeLastChoice(), association: storedAssociation(dataDir) },
  });
  pipeline.start();
  stops.push(async () => {
    await source.stop();
    await pipeline.done;
  });
  return {
    seen: probe.seen,
    push: (packets: ReturnType<ReturnType<typeof builder>['packets']>) => {
      for (const { packet, receivedAtMs } of packets) source.push(packetBytes(packet), receivedAtMs);
    },
    end: async (): Promise<string> => {
      await source.stop();
      await pipeline.done;
      const files = readdirSync(dir).filter((name) => name.endsWith('.pwrec.gz'));
      expect(files).toHaveLength(1);
      return join(dir, files[0]!);
    },
  };
}

/** Replays the race's session file with its sidecars, its basis sessions read from `db` (C38): what the probe saw. */
async function replay(db: Db, file: string): Promise<Seen[]> {
  const probe = associationProbe();
  const pipeline = new FeedPipeline({
    feedId: A,
    source: new PwrecSource({ feedId: A, path: file, mode: 'asFastAsPossible' }),
    hub: new TopicHub({ now: () => 0 }),
    features: [probe.feature],
    log,
    teams: new TeamFeeds(),
    recorded: recordingDecisions(file),
    recordedBasis: recordingBasis(file, log),
    storage: { db, rulesVersion: RULES, mode: 'replace', sourcePath: file },
  });
  pipeline.start();
  await pipeline.done;
  return probe.seen;
}

/** A stored practice of the race's seat, its human role corrected to `driver:person:dr` in `dataDir`. */
async function storedPractice() {
  const db = openDatabase(join(tmp(), 'live.db'));
  const dataDir = mkdtempSync(join(tmpdir(), 'm5-basis-data-'));
  const practice = await storeSession(db, { uid: 31n, weekend: WEEKEND, type: SESSION_TYPE.practice, player: 0, at: AT.practice });
  writeCorrection(dataDir, { session: practice, roles: [{ role: human(0), profile: 'driver:person:dr', seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-24T08:00:00.000Z' }] });
  return { db, dataDir, practice };
}

const PRACTICE_KEY = '31/0';

describe('a basis session\'s association (contract change 8)', () => {
  it('a basis session\'s association is recorded when it enters and a later correction does not change the replay', async () => {
    const { db, dataDir, practice } = await storedPractice();
    const race = liveRace(db, dataDir);
    race.push(builder({ uid: RACE_UID, weekend: WEEKEND, type: SESSION_TYPE.race, player: 0 }).frames(20, () => {}).packets());
    await settle();
    const file = await race.end();

    // the basis sidecar: the practice's final association (its correction), with the record index it entered at
    const sidecar = JSON.parse(readFileSync(basisSidecarPath(file), 'utf8')) as { associations?: Array<{ session: unknown; association: Association; at: number }> };
    expect(sidecar.associations).toEqual([{ session: practice, association: expect.objectContaining({ humanDriver: ['driver:person:dr', null, null, null] }), at: expect.any(Number) }]);
    // the run's basis session holds it from its first frame
    expect(race.seen.length).toBeGreaterThan(0);
    for (const s of race.seen) expect(s.associations?.[PRACTICE_KEY]?.humanDriver[0]).toBe('driver:person:dr');

    // corrected again after the race: the replay keeps what the run read (C38)
    writeCorrection(dataDir, { session: practice, roles: [{ role: human(0), profile: 'driver:person:asym', seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-24T22:00:00.000Z' }] });
    const replayed = await replay(db, file);
    expect(replayed.map((s) => [s.at, JSON.stringify(s.associations)])).toEqual(race.seen.map((s) => [s.at, JSON.stringify(s.associations)]));
  });

  it('a basis session without a recorded association: from its slots, humans none', async () => {
    const { db, dataDir } = await storedPractice();
    const race = liveRace(db, dataDir);
    race.push(builder({ uid: RACE_UID, weekend: WEEKEND, type: SESSION_TYPE.race, player: 0 }).frames(20, () => {}).packets());
    await settle();
    const file = await race.end();
    // the sidecar as a recording before contract change 8 holds it: no associations
    const path = basisSidecarPath(file);
    expect(existsSync(path)).toBe(true);
    const { associations: _dropped, ...older } = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify(older));

    const replayed = await replay(db, file);
    expect(replayed.length).toBeGreaterThan(0);
    for (const s of replayed) {
      // the slots' association as storage builds it (P1's `slotAssociation`): the correction never reaches it
      expect(s.associations?.[PRACTICE_KEY]).toMatchObject({
        track: 'track:0',
        car: ['car:3', 'car:3', 'car:4', 'car:4'],
        humanDriver: [null, null, null, null],
      });
      expect(s.associations?.[PRACTICE_KEY]?.aiDriver.slice(1)).toEqual(['driver:ai:1', 'driver:ai:2', 'driver:ai:3']);
    }
  });
});
