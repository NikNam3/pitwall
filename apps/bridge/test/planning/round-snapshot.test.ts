// Race model Plan 2 Task M5, the planning round's run snapshot and race-length setting (C62d; contract changes 9, 10;
// R72, R73; review I2, L1, L3, L4, M3, N6). When the round opens the runner reads each practice session's final
// association (`runSnapshot.association`: `storedAssociation(dataDir)`) and resolves the current run snapshot of the
// store with the qualifying's final association as its start; the `ReplayJob` carries both and the round's setting
// (`RoundRace.raceLength`). While the setting is null no planning job runs and the round cannot be saved.
//
// Synthetic sessions in fresh temporary data dirs (C84); the race-model profile store on the place's data dir with the
// synthetic entries of `../profiles/support.ts`; the planning job the capture stand-in (`round-harness.ts`).
import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { carId, IMPORTED, type RoundRace, type RunSnapshots } from '@pitwall/domain';
import { writeCorrection } from '../../src/profiles/association/corrections.ts';
import { storedAssociation } from '../../src/profiles/basis/stored-association.ts';
import { snapshotSidecarPath } from '../../src/profiles/snapshot/index.ts';
import { opener } from '../profiles/support.ts';
import { cleanUp, F, newPlace, planningOf, samplesOf, storePractice, storeQualifying, TEAM, TRACK, type Place } from './round-harness.ts';

const stores = opener();
afterEach(async () => {
  await cleanUp();
  stores.closeAll();
});

const human = (car: number) => ({ kind: 'humanDriver' as const, car: carId(car) });
const race = (o: Partial<RoundRace> = {}): RoundRace => ({ laps: 5, sets: 'carried', conditions: IMPORTED, raceLength: 'short', ...o });

/** The planning module of `place` with the race-model store on its data dir. */
function planningWithStore(place: Place) {
  const store = stores.open(place.dirs.root);
  const p = planningOf(place, { runSnapshot: { store, association: storedAssociation(place.dirs.root) } });
  return { ...p, profiles: store };
}

/** Waits until the round's forecast rows are known (its replay of the qualifying ran), then a moment more. */
async function replayed(p: ReturnType<typeof planningOf>, replays: number): Promise<void> {
  await vi.waitFor(() => {
    expect(p.replays().length).toBeGreaterThanOrEqual(replays);
    expect(() => samplesOf(p.round())).not.toThrow();
  }, { timeout: 60_000 });
  await new Promise((resolve) => setTimeout(resolve, 500));
}

describe('the round\'s race-length setting (contract change 10; R72, R73)', { timeout: 180_000 }, () => {
  it('a planning round reads its race assumptions\' race-length setting', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    const p = planningOf(place);
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, race: race({ raceLength: 'short' }) })).toEqual({ ok: true });
    await p.settled(1);
    expect(p.replays()[0]!.job.raceLength).toBe('short');
  });

  it('a round with no setting entered runs no planning job (R73)', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    const p = planningOf(place);
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, race: race({ raceLength: null }) })).toEqual({ ok: true });
    await replayed(p, 1);
    expect(p.jobInputs()).toEqual([]);
    expect(p.round()).toMatchObject({ running: false, race: { laps: 5, raceLength: null } });
  });

  it('laps set with the setting empty runs no job (review M3)', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    const p = planningOf(place);
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, race: race({ laps: null, raceLength: null }) })).toEqual({ ok: true });
    await replayed(p, 1);
    expect(p.setRace(race({ laps: 5, raceLength: null }))).toEqual({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(p.jobInputs()).toEqual([]);
    // the setting entered: the job runs
    expect(p.setRace(race({ laps: 5, raceLength: 'medium' }))).toEqual({ ok: true });
    await p.settled(1);
    expect(p.replays().at(-1)!.job.raceLength).toBe('medium');
  });

  it('a round with laps but no race-length setting cannot be saved (review N6)', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    const p = planningOf(place);
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, race: race({ raceLength: null }) })).toEqual({ ok: true });
    await replayed(p, 1);
    expect(p.runner.save(F, { name: 'no setting' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(p.store.list(TEAM, TRACK)).toEqual([]);
  });
});

describe('the round\'s run snapshot and associations (C62d; contract change 9; review I2)', { timeout: 180_000 }, () => {
  it('a planning round\'s practice laps count for the person its correction names (contract change 9)', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    const practice = await storePractice(place);
    writeCorrection(place.dirs.root, { session: practice.ref, roles: [{ role: human(0), profile: 'driver:person:dr', seat: { teamId: TEAM, raceNumber: 2 }, committedAt: '2026-11-24T08:00:00.000Z' }] });
    const p = planningWithStore(place);
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, practice: [practice.ref], race: race() })).toEqual({ ok: true });
    await p.settled(1);
    const job = p.replays()[0]!.job;
    // the practice session's final association, as of when the round opened, travels with the job
    expect(job.associations).toEqual([{ session: practice.ref, association: expect.objectContaining({ humanDriver: expect.arrayContaining(['driver:person:dr']) }) }]);
    expect(job.associations![0]!.association.humanDriver[0]).toBe('driver:person:dr');
  });

  it('a correction made after the round opened does not change that round', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    const practice = await storePractice(place);
    const correct = (profile: string, committedAt: string) =>
      writeCorrection(place.dirs.root, { session: practice.ref, roles: [{ role: human(0), profile, seat: { teamId: TEAM, raceNumber: 2 }, committedAt }] });
    correct('driver:person:dr', '2026-11-24T08:00:00.000Z');
    const p = planningWithStore(place);
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, practice: [practice.ref], race: race() })).toEqual({ ok: true });
    await p.settled(1);
    correct('driver:person:asym', '2026-11-24T09:00:00.000Z');
    // new race assumptions replay the round again: still as of when it opened
    expect(p.setRace(race({ laps: 6 }))).toEqual({ ok: true });
    await p.settled(2);
    const jobs = p.replays().map((r) => r.job);
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    for (const job of jobs) expect(job.associations?.[0]?.association.humanDriver[0]).toBe('driver:person:dr');
  });

  it('the planning replay uses the current resolved snapshot with the qualifying\'s final association as its start, never the qualifying\'s .snapshot.json (C62d)', async () => {
    const place = newPlace();
    const qualifying = await storeQualifying(place);
    // the qualifying's own snapshot sidecar, as its session start wrote it: another snapshot, slot 18's human role named
    const own: RunSnapshots = {
      start: 'fp-of-the-recording',
      startAt: 2,
      snapshots: { 'fp-of-the-recording': { fingerprint: 'fp-of-the-recording', values: {}, start: { track: 'track:15', car: [], tyre: {}, aiDriver: [], humanDriver: Array.from({ length: 20 }, (_, i) => (i === 18 ? 'driver:person:sidecar' : null)) } } },
    };
    writeFileSync(snapshotSidecarPath(qualifying.file), JSON.stringify(own));
    // and its correction: the player (#2, slot 19) is person Q
    writeCorrection(place.dirs.root, { session: qualifying.ref, roles: [{ role: human(19), profile: 'driver:person:q', seat: { teamId: TEAM, raceNumber: 2 }, committedAt: '2026-11-24T08:00:00.000Z' }] });
    const p = planningWithStore(place);
    expect(p.profiles.apply({ kind: 'profiles.override.set', profile: 'car:population', key: 'car-pace.offset.tauBetween', value: 0.02, note: 'test' })).toEqual({ ok: true });
    expect(p.open({ qualifying: qualifying.ref, team: TEAM, race: race() })).toEqual({ ok: true });
    await p.settled(1);
    const snapshot = p.replays()[0]!.job.snapshot;
    expect(snapshot).toBeDefined();
    expect(snapshot).not.toBeNull();
    // the store's values now, never the recording's snapshot
    expect(snapshot!.fingerprint).not.toBe('fp-of-the-recording');
    expect(snapshot!.values).toEqual(p.profiles.resolvedAll());
    // its start: the qualifying's final association (the sidecar's start with the correction applied, C62c)
    expect(snapshot!.start.humanDriver[19]).toBe('driver:person:q');
    expect(snapshot!.start.humanDriver[18]).toBe('driver:person:sidecar');
  });
});
