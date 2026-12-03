// Saving a learn (race model Plan 2 Task M7; R33, R37; math §9.2; C62a; reviews C6, G4): `ProfileStore.saveRun` saves
// every profile of the run all or none, by a roll-forward journal (stage the run's files in `profiles/.run-<fp>/`, write
// `profiles/.commit-<fp>.json`, rename file by file, delete both); at the next start a present journal is finished and a
// staging folder without one discarded. Only the run's profile files are touched: a person or an association written
// meanwhile survives. A stale preview (a store change since) is refused. A crash is a throw from the store's injected
// step hook (`saveSteps`): the save stops there, as a process would. Temporary data dirs only (C84).
import { existsSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProfilesPreviewRun } from '@pitwall/contracts';
import { carId, type ProfileId, type SessionRef } from '@pitwall/domain';
import { readCorrection, writeCorrection } from '../../../src/profiles/association/corrections.ts';
import { writeProfileFile } from '../../../src/profiles/files.ts';
import type { SaveStep } from '../../../src/profiles/store.ts';
import { profileFiles, profileJson, profilePath, readProfileFile } from '../support.ts';
import { HYPER, leftovers, TRACK_3, world, type World, type WorldOptions } from './bridge-support.ts';

const open: World[] = [];
afterEach(async () => {
  for (const x of open.splice(0)) await x.close();
});
/** A world closed after the test (a restart's world replaces it in `open`). */
const make = (o: WorldOptions = {}): World => {
  const x = world(o);
  open.push(x);
  return x;
};
const restart = async (x: World, o: WorldOptions = {}): Promise<World> => {
  const next = await x.restart(o);
  open[open.indexOf(x)] = next;
  return next;
};

const name = (r: SessionRef): string => `${r.sessionUid}/${r.weekendId}`;
const texts = (dataDir: string): Map<string, string> => new Map([...profileFiles(dataDir)].map(([k, v]) => [k, v.text]));
/** The run's profiles that have values to save. */
const learnedProfiles = (run: ProfilesPreviewRun): ProfileId[] => Object.entries(run.profiles).filter(([, p]) => Object.keys(p.next).length > 0).map(([id]) => id);

/** Two races: a (track 3, AI drivers 1 and 2, game 1.5, older) and b (track 5, AI drivers 7 and 9, game 1.6, newest). */
function twoRaces(x: World) {
  const a = x.storeSession({ uid: '11', weekend: 'w1', daysOld: 10, gameVersion: [1, 5] });
  const b = x.storeSession({ uid: '12', weekend: 'w2', track: 5, drivers: [7, 9], gameVersion: [1, 6] });
  return { a, b };
}

describe('saveRun: provenance (math §9.2; R33, R37)', () => {
  it('learn then save writes provenance with statistics fingerprints, used values and hyper for every profile', async () => {
    const x = make();
    const { a, b } = twoRaces(x);
    const run = await x.service.learn({ sessions: [a.ref, b.ref], hyper: HYPER });
    const profiles = learnedProfiles(run);
    expect(profiles).toEqual(expect.arrayContaining([TRACK_3, 'track:5', 'driver:ai:1', 'driver:ai:2', 'driver:ai:7', 'driver:ai:9']));

    x.store.saveRun(run.fingerprint);
    const used = new Set(run.sessions.used.map(name));
    for (const id of profiles) {
      const file = readProfileFile(x.dataDir, id);
      expect(file.values, id).toEqual(run.profiles[id]?.next);
      for (const [key, v] of Object.entries(file.values)) {
        expect(v.source.kind, `${id} ${key}`).toBe('learned');
        if (v.source.kind !== 'learned') continue;
        expect(v.source.hyper).toEqual(HYPER);
        // the run's newest session's game version (b, 1.6)
        expect(v.source.gameVersion).toBe('1.6');
        expect(v.source.estimatorVersion).toBe(1);
        expect(v.source.sessions.length, `${id} ${key}`).toBeGreaterThan(0);
        for (const s of v.source.sessions) {
          expect(used.has(name(s.ref)), `${id} ${key} rests on ${name(s.ref)}`).toBe(true);
          expect(s.stats, `${id} ${key} ${name(s.ref)}`).toMatch(/\S/);
        }
      }
    }
    // a driver value used the track value it was read against, with its fingerprint
    const pace = readProfileFile(x.dataDir, 'driver:ai:1').values['toy.pace'];
    expect(pace?.source.kind === 'learned' && pace.source.used[`${TRACK_3}|toy.track`]).toMatch(/\S/);
    // track 5's value rests on b, whose laps it holds
    const track5 = readProfileFile(x.dataDir, 'track:5').values['toy.track'];
    expect(track5?.source.kind === 'learned' && track5.source.sessions.map((s) => name(s.ref))).toContain(name(b.ref));
  });

  it('a save records the run\'s hyper and game version as the newest run, kept across a restart', async () => {
    let x = make();
    const { a, b } = twoRaces(x);
    expect(x.store.lastRun()).toBeNull();
    const run = await x.service.learn({ sessions: [a.ref, b.ref], hyper: HYPER });
    expect(x.store.apply({ kind: 'profiles.learn.save', preview: run.fingerprint })).toEqual({ ok: true });
    const last = { fingerprint: run.fingerprint, hyper: HYPER, gameVersion: '1.6' };
    expect(x.store.lastRun()).toMatchObject(last);
    expect(x.store.lastRun()?.sessions.map(name).sort()).toEqual([name(a.ref), name(b.ref)].sort());
    x = await restart(x);
    expect(x.store.lastRun()).toMatchObject(last);
  });
});

describe('saveRun: all or none (R33; reviews C6, G4)', () => {
  it('one save saves all profiles or none: a run with one profile whose file is broken saves nothing', async () => {
    let x = make();
    const { a, b } = twoRaces(x);
    // AI driver 9's file broken (as by a hand edit): it loads untouched and takes no change
    writeFileSync(profilePath(x.dataDir, 'driver:ai:9'), '{ not json');
    x = await restart(x);
    const run = await x.service.learn({ sessions: [a.ref, b.ref], hyper: HYPER });
    const before = texts(x.dataDir);
    expect(() => x.store.saveRun(run.fingerprint)).toThrow();
    expect(texts(x.dataDir)).toEqual(before);
    expect(leftovers(x.dataDir)).toEqual([]);
    expect(x.store.lastRun()).toBeNull();
  });

  it('a stale preview\'s save is refused: a store change since the preview saves nothing; a fresh preview saves', async () => {
    const x = make();
    const { a } = twoRaces(x);
    const run = await x.service.learn({ sessions: [a.ref], hyper: HYPER });
    // any change of the store: an override in a profile the run does not even touch
    expect(x.store.apply({ kind: 'profiles.override.set', profile: 'track:5', key: 'toy.track', value: 900, note: 'test' })).toEqual({ ok: true });
    const before = texts(x.dataDir);
    expect(() => x.store.saveRun(run.fingerprint)).toThrow(/stale/);
    const answer = x.store.apply({ kind: 'profiles.learn.save', preview: run.fingerprint });
    expect(answer.ok).toBe(false);
    expect(!answer.ok && answer.reason).toMatch(/stale/);
    expect(texts(x.dataDir)).toEqual(before);
    // an unknown preview is refused too
    expect(x.store.apply({ kind: 'profiles.learn.save', preview: 'no-such-preview' }).ok).toBe(false);
    // learned again: saved
    const again = await x.service.learn({ sessions: [a.ref], hyper: HYPER });
    expect(x.store.apply({ kind: 'profiles.learn.save', preview: again.fingerprint })).toEqual({ ok: true });
    expect(readProfileFile(x.dataDir, TRACK_3).values).toEqual(again.profiles[TRACK_3]?.next);
  });
});

describe('saveRun: the roll-forward journal across a crash (reviews C6, G4)', () => {
  /** A step hook that throws (a crash) at the first step `at` matches. */
  const crashAt = (at: (s: SaveStep) => boolean) => (s: SaveStep): void => {
    if (at(s)) throw new Error('crash');
  };

  it.each([
    ['right after the journal is written', (s: SaveStep) => s.step === 'journaled'],
    ['after the first file renamed', (s: SaveStep) => s.step === 'renamed' && s.count === 1],
  ])('a crash after the journal is written (%s): the next start finishes the save', async (_label, at) => {
    let x = make({ saveSteps: crashAt(at) });
    const { a, b } = twoRaces(x);
    const run = await x.service.learn({ sessions: [a.ref, b.ref], hyper: HYPER });
    expect(() => x.store.saveRun(run.fingerprint)).toThrow('crash');
    x = await restart(x);
    for (const id of learnedProfiles(run)) expect(readProfileFile(x.dataDir, id).values, id).toEqual(run.profiles[id]?.next);
    expect(leftovers(x.dataDir)).toEqual([]);
    expect(x.store.lastRun()?.fingerprint).toBe(run.fingerprint);
    // the store reads what the files hold
    expect(x.store.resolved(TRACK_3)['toy.track']).toMatchObject({ value: run.profiles[TRACK_3]?.next['toy.track']?.value, resolvedFrom: 'learned' });
  });

  it('a crash before it: the previous values stay in force and the staging is discarded', async () => {
    let x = make({ saveSteps: crashAt((s) => s.step === 'staged') });
    const { a, b } = twoRaces(x);
    const run = await x.service.learn({ sessions: [a.ref, b.ref], hyper: HYPER });
    const before = texts(x.dataDir);
    expect(() => x.store.saveRun(run.fingerprint)).toThrow('crash');
    x = await restart(x);
    expect(texts(x.dataDir)).toEqual(before);
    expect(leftovers(x.dataDir)).toEqual([]);
    expect(x.store.lastRun()).toBeNull();
    expect(x.store.resolved(TRACK_3)['toy.track']?.resolvedFrom).toBe('declared');
  });

  it('a person or an association written during a save survives it: only the run\'s profile files are touched', async () => {
    const ref: SessionRef = { sessionUid: '11', weekendId: 'w1' };
    const correction = { session: ref, roles: [{ role: { kind: 'aiDriver' as const, car: carId(0) }, profile: 'driver:ai:7', seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-25T10:00:00.000Z' }] };
    let dataDir = '';
    // while the save runs (its journal written, nothing renamed yet), another writer adds a person and a correction
    let x = make({
      saveSteps: (s) => {
        if (s.step !== 'journaled') return;
        writeProfileFile(dataDir, { ...profileJson('driver:person:ann'), name: 'Ann', createdBy: 'user' });
        writeCorrection(dataDir, correction);
      },
    });
    dataDir = x.dataDir;
    const { a, b } = twoRaces(x);
    const run = await x.service.learn({ sessions: [a.ref, b.ref], hyper: HYPER });
    x.store.saveRun(run.fingerprint);
    expect(existsSync(profilePath(dataDir, 'driver:person:ann'))).toBe(true);
    expect(readProfileFile(dataDir, 'driver:person:ann').name).toBe('Ann');
    expect(readCorrection(dataDir, ref)).toEqual(correction);
    for (const id of learnedProfiles(run)) expect(readProfileFile(dataDir, id).values, id).toEqual(run.profiles[id]?.next);
    x = await restart(x);
    expect(x.store.list().some((p) => p.id === 'driver:person:ann')).toBe(true);
    expect(readCorrection(dataDir, ref)).toEqual(correction);
  });
});
