// Staleness of learned values (race model Plan 2 Task M7; math §9.3; R22, R25a; C58, C61; reviews C11, H4, I14): a
// learned value is flagged, never recomputed or dropped, when a session statistic it rests on changed (by fingerprint:
// a rebuild that changes nothing flags nothing), a value it used changed, its estimator's version changed, a session it
// rests on was excluded or its association corrected, its game version is not the newest stored session's, or its
// hyperparameters are not the newest saved run's. Computed only at a learn or preview and when a session's rebuild
// completes (`onRebuilt`), never by re-measuring at bridge start. What a value rests on and used is what its saved
// provenance names (`source.sessions`, `source.used`), so each expected set is read from the saved files. Temporary data
// dirs only (C84).
import { afterEach, describe, expect, it } from 'vitest';
import { carId, type LearnHyper, type ProfileId, type SessionRef, type ValueRef } from '@pitwall/domain';
import { writeCorrection } from '../../../src/profiles/association/corrections.ts';
import { HYPER, lapsAround, logOf, TRACK_3, world, type World, type WorldOptions } from './bridge-support.ts';
import { callsOf } from './support.ts';

const open: World[] = [];
afterEach(async () => {
  for (const x of open.splice(0)) await x.close();
});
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
const staleOf = (x: World, id: ProfileId, key: string): boolean | undefined => x.store.resolved(id)[key]?.stale;

/** Every saved learned value as `profile|key` with its provenance. */
const learnedValues = (x: World) =>
  x.store.list().flatMap((p) =>
    Object.entries(p.values).flatMap(([key, v]) => (v.source.kind === 'learned' ? [{ ref: `${p.id}|${key}` as ValueRef, stale: v.stale, source: v.source }] : [])),
  );
/** Every learned value flagged stale, sorted. */
const flagged = (x: World): string[] => learnedValues(x).filter((v) => v.stale).map((v) => v.ref).sort();
/** Every learned value whose provenance rests on session `ref`, sorted. */
const restingOn = (x: World, ref: SessionRef): string[] => learnedValues(x).filter((v) => v.source.sessions.some((s) => name(s.ref) === name(ref))).map((v) => v.ref).sort();
/** Every learned value whose provenance used value `used`, sorted. */
const using = (x: World, used: ValueRef): string[] => learnedValues(x).filter((v) => Object.hasOwn(v.source.used, used)).map((v) => v.ref).sort();
const all = (x: World): string[] => learnedValues(x).map((v) => v.ref).sort();

/**
 * Saved: races a (track 3, AI drivers 1 and 2) and b (track 5, AI drivers 7 and 9), and e, an equal-car race on track
 * 3 (AI drivers 1 and 2), which teaches driver values only: the driver values rest on it, the track values do not.
 */
async function saved(x: World, hyper: LearnHyper = HYPER) {
  const a = x.storeSession({ uid: '11', weekend: 'w1', daysOld: 10 });
  const b = x.storeSession({ uid: '12', weekend: 'w2', track: 5, drivers: [7, 9], daysOld: 5 });
  const e = x.storeSession({ uid: '13', weekend: 'w3', equalCars: true, daysOld: 2 });
  const run = await x.service.learn({ sessions: [a.ref, b.ref, e.ref], hyper });
  x.store.saveRun(run.fingerprint);
  expect(flagged(x)).toEqual([]);
  // the provenance these tests read: e carries driver values only
  const onE = restingOn(x, e.ref);
  expect(onE.length).toBeGreaterThan(0);
  expect(onE.every((r) => r.endsWith('|toy.pace'))).toBe(true);
  expect(all(x).some((r) => !onE.includes(r))).toBe(true);
  return { a, b, e, run };
}

describe('staleness when a session\'s rebuild completes (onRebuilt; review H4)', () => {
  it('a rebuild that changes no statistic flags nothing; one that changes a session\'s statistic flags exactly the values resting on it', async () => {
    const x = make();
    const { a, e } = await saved(x);
    // a rebuild of a giving the same log: its statistics' fingerprints unchanged
    x.markStale(a.keys[0]!);
    x.rebuild.rebuildNow(a.keys[0]!);
    await x.service.settled();
    expect(flagged(x)).toEqual([]);
    // a rebuild of e giving other laps (as under changed rules): its statistics changed
    const onE = restingOn(x, e.ref);
    x.markStale(e.keys[0]!);
    x.rebuild.rebuildNow(e.keys[0]!, logOf([lapsAround(1300), lapsAround(1320)]));
    await x.service.settled();
    expect(flagged(x)).toEqual(onE);
    // flagged, never recomputed: the values are the saved ones
    expect(x.store.resolved('driver:ai:1')['toy.pace']?.resolvedFrom).toBe('learned');
  });

  it('onRebuilt flags the values resting on the rebuilt session: no learn asked, its statistics measured again from the rebuilt log', async () => {
    const x = make();
    const { e } = await saved(x);
    const onE = restingOn(x, e.ref);
    const before = callsOf(x.log, 'toy-pace', 'measure').length;
    // another reader's rebuild (a running session's basis), with other laps
    x.rebuild.rebuildNow(e.keys[0]!, logOf([lapsAround(900), lapsAround(920)]));
    await x.service.settled();
    expect(flagged(x)).toEqual(onE);
    // measured again (never served from the statistics cache): the rebuilt session's statistic
    expect(callsOf(x.log, 'toy-pace', 'measure').slice(before).map((c) => c.session)).toContain(name(e.ref));
  });

  it('nothing is measured or flagged at bridge start (review C11)', async () => {
    let x = make();
    await saved(x);
    x = await restart(x);
    await x.service.settled();
    expect(x.log.filter((c) => c.fn === 'measure')).toEqual([]);
    expect(flagged(x)).toEqual([]);
  });
});

describe('staleness at a learn or preview (math §9.3; R22, R25a)', () => {
  it('a correction flags the session\'s values: every value resting on the corrected session, none other; the next learn reads its corrected association', async () => {
    const x = make();
    const { a, b, e } = await saved(x);
    const onE = restingOn(x, e.ref);
    // session e corrected after it ran: car 0's AI driver was AI driver 7 (C62c); written as the routing writes it and flagged as it flags
    writeCorrection(x.dataDir, { session: e.ref, roles: [{ role: { kind: 'aiDriver', car: carId(0) }, profile: 'driver:ai:7', seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-25T10:00:00.000Z' }] });
    expect(x.store.markStaleFrom(e.ref)).toBe(onE.length);
    expect(flagged(x)).toEqual(onE);
    // the next learn cuts e's slices by the corrected association (never its cached statistics under the old one)
    const run = await x.service.learn({ sessions: [a.ref, b.ref, e.ref], hyper: HYPER });
    const seven = run.profiles['driver:ai:7']?.perSession.find((s) => name(s.session) === name(e.ref));
    expect(seven?.skipped).toBeUndefined();
    expect(seven?.own['toy.pace']).toBeTypeOf('number');
  });

  it('a value it used changed: a learn flags every value that used it, none other', async () => {
    const x = make();
    const { b } = await saved(x);
    const users = using(x, `${TRACK_3}|toy.track`);
    expect(users.length).toBeGreaterThan(0);
    // track 3's value changed by an override
    expect(x.store.apply({ kind: 'profiles.override.set', profile: TRACK_3, key: 'toy.track', value: 1500, note: 'test' })).toEqual({ ok: true });
    expect(flagged(x)).toEqual([]);
    await x.service.learn({ sessions: [b.ref], hyper: HYPER });
    expect(flagged(x)).toEqual(users);
  });

  it('its estimator version changed: a learn flags that estimator\'s values only', async () => {
    let x = make();
    const { a } = await saved(x);
    const pace = all(x).filter((r) => r.endsWith('|toy.pace'));
    x = await restart(x, { paceVersion: 2 });
    await x.service.learn({ sessions: [a.ref], hyper: HYPER });
    expect(flagged(x)).toEqual(pace);
  });

  it('a session it rests on was excluded: a learn flags that profile\'s values resting on it, not another profile\'s', async () => {
    const x = make();
    const { a, b } = await saved(x);
    expect(staleOf(x, 'driver:ai:1', 'toy.pace')).toBe(false);
    expect(x.store.apply({ kind: 'profiles.exclude', profile: 'driver:ai:1', session: a.ref })).toEqual({ ok: true });
    expect(flagged(x)).toEqual([]);
    await x.service.learn({ sessions: [b.ref], hyper: HYPER });
    expect(flagged(x)).toEqual(['driver:ai:1|toy.pace']);
    expect(staleOf(x, 'driver:ai:2', 'toy.pace')).toBe(false);
  });

  it('its game version differs from the newest stored session\'s: a learn flags it (R22)', async () => {
    const x = make();
    await saved(x);
    // a newer session of another game version is stored: every value learned under 1.5 is flagged as a hint to relearn
    const c = x.storeSession({ uid: '14', weekend: 'w4', gameVersion: [1, 6] });
    await x.service.learn({ sessions: [c.ref], hyper: HYPER });
    expect(flagged(x)).toEqual(all(x));
  });

  it('its hyperparameters differ from the newest saved run\'s: a learn flags it (R25a)', async () => {
    const x = make();
    const a = x.storeSession({ uid: '11', weekend: 'w1', daysOld: 10 });
    const b = x.storeSession({ uid: '12', weekend: 'w2', track: 5, drivers: [7, 9], daysOld: 5 });
    const first = await x.service.learn({ sessions: [a.ref], hyper: HYPER });
    x.store.saveRun(first.fingerprint);
    const other: LearnHyper = { ...HYPER, nu: 7 };
    const second = await x.service.learn({ sessions: [b.ref], hyper: other });
    x.store.saveRun(second.fingerprint);
    expect(flagged(x)).toEqual([]);
    // the newest run's hyper is `other`: the first run's values (a's profiles; b's profiles are others) are flagged at the next learn
    const fromFirst = [`${TRACK_3}|toy.track`, 'driver:ai:1|toy.pace', 'driver:ai:2|toy.pace'].sort();
    expect(learnedValues(x).filter((v) => v.source.hyper.nu === HYPER.nu).map((v) => v.ref).sort()).toEqual(fromFirst);
    await x.service.learn({ sessions: [b.ref], hyper: other });
    expect(flagged(x)).toEqual(fromFirst);
  });
});
