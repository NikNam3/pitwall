// Learning in the bridge, the learn and its preview (race model Plan 2 Task M7; design §9; R29, R33, R37; C32, C58,
// C61, C62a; reviews B4, I14): one run over the chosen stored sessions fits every profile and becomes the preview the
// user saves whole or not at all; a stale chosen session is handed to the bridge's one rebuild service and read once
// current; a session of an open round is skipped; a session stored by two feeds is learned once; the per-session
// statistics stay in the data dir's cache, so a learn after one more race measures only its sessions. Synthetic stored
// sessions written through the storage writer into a temporary data dir (C84).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfilesPreview, ProfilesPreviewRun, TopicName } from '@pitwall/contracts';
import type { ProfileId, SessionRef } from '@pitwall/domain';
import type { ValueFor } from '../../../src/hub/topic-hub.ts';
import { publishPreview } from '../../../src/profiles/learn/service.ts';
import { profileFiles } from '../support.ts';
import { HYPER, lapsAround, logOf, TRACK_3, world, type World } from './bridge-support.ts';
import { callsOf, num } from './support.ts';

let w: World;
let made = false;
beforeEach(() => {
  made = false;
  w = world();
  made = true;
});
afterEach(async () => {
  if (made) await w.close();
});

const learn = (sessions: SessionRef[]): Promise<ProfilesPreviewRun> => w.service.learn({ sessions, hyper: HYPER });
const name = (r: SessionRef): string => `${r.sessionUid}/${r.weekendId}`;
const names = (refs: readonly SessionRef[]): string[] => refs.map(name).sort();
/** Every profile file's text (no modification times): what a save, and only a save, changes. */
const texts = (dataDir: string): Map<string, string> => new Map([...profileFiles(dataDir)].map(([k, v]) => [k, v.text]));
const perSessionOf = (run: ProfilesPreviewRun, profile: ProfileId, ref: SessionRef) => run.profiles[profile]?.perSession.find((s) => name(s.session) === name(ref));

describe('a learn fits every profile in one run and saves nothing (R33, R37)', () => {
  it('learn then preview: every profile\'s next values from the chosen sessions, its previous the resolved ones; no profile file written', async () => {
    const a = w.storeSession({ uid: '11', weekend: 'w1', daysOld: 10 });
    const b = w.storeSession({ uid: '12', weekend: 'w2', drivers: [1, 9] });
    const before = texts(w.dataDir);
    const previous = w.store.resolved(TRACK_3)['toy.track'];

    const run = await learn([a.ref, b.ref]);
    expect(names(run.sessions.used)).toEqual(names([a.ref, b.ref]));
    expect(run.sessions.chosen).toBe(2);
    expect(run.hyper).toEqual(HYPER);
    expect(run.progress).toBeUndefined();
    // the track: every lap on track 3 (car 0 about 1000, car 1 about 1020)
    expect(num(run.profiles[TRACK_3]?.next['toy.track'])).toBeCloseTo(1010, -1);
    // each driver against the learned track value
    expect(num(run.profiles['driver:ai:1']?.next['toy.pace'])).toBeCloseTo(-10, -1);
    expect(num(run.profiles['driver:ai:9']?.next['toy.pace'])).toBeCloseTo(10, -1);
    expect(run.profiles[TRACK_3]?.previous['toy.track']).toMatchObject({ value: previous?.value, total: previous?.total });
    // a preview saves nothing
    expect(texts(w.dataDir)).toEqual(before);
    // the run is what `profiles.preview` publishes now
    expect(w.service.current()).toEqual({ preview: run });
    expect(w.published.at(-1)).toEqual({ preview: run });
  });

  it('the summary per profile: the entries that move and the largest move in units of its old total spread (Δσ)', async () => {
    const a = w.storeSession({ uid: '11' });
    const run = await learn([a.ref]);
    const row = run.summary.find((s) => s.profile === TRACK_3);
    expect(row).toBeDefined();
    expect(row?.type).toBe('track');
    expect(row?.moved).toBe(1);
    expect(row?.largest.key).toBe('toy.track');
    expect(row?.largest.next).toEqual(run.profiles[TRACK_3]?.next['toy.track']);
    expect(row?.largest.previous).toEqual(run.profiles[TRACK_3]?.previous['toy.track']);
    const previous = row!.largest.previous;
    expect(row?.largest.dSigma).toBeCloseTo(Math.abs(num(row?.largest.next) - num(previous)) / previous.total, 9);
    // a profile no chosen session names moves nothing
    expect(run.summary.find((s) => s.profile === 'track:5')?.moved ?? 0).toBe(0);
  });

  it('each session\'s own value per profile: observe(measure(session)) against the run\'s values; a profile a session does not name: notDriven', async () => {
    const a = w.storeSession({ uid: '11', weekend: 'w1', laps: [lapsAround(1000), lapsAround(1020)] });
    const c = w.storeSession({ uid: '13', weekend: 'w3', drivers: [1, 9], laps: [lapsAround(1100), lapsAround(1120)] });
    const run = await learn([a.ref, c.ref]);
    const track = num(run.profiles[TRACK_3]?.next['toy.track']);
    expect(track).toBeCloseTo(1060, -1);
    // the track's own value per session: that session's laps
    expect(perSessionOf(run, TRACK_3, a.ref)?.own['toy.track']).toBeCloseTo(1010, -1);
    expect(perSessionOf(run, TRACK_3, c.ref)?.own['toy.track']).toBeCloseTo(1110, -1);
    // a driver's own value read against the run's learned track value, not against its declared default
    expect(perSessionOf(run, 'driver:ai:1', a.ref)?.own['toy.pace']).toBeCloseTo(1000 - track, -1);
    expect(perSessionOf(run, 'driver:ai:1', c.ref)?.own['toy.pace']).toBeCloseTo(1100 - track, -1);
    // AI driver 9 drove only in session c, AI driver 2 only in session a
    expect(perSessionOf(run, 'driver:ai:9', a.ref)?.skipped).toBe('notDriven');
    expect(perSessionOf(run, 'driver:ai:2', c.ref)?.skipped).toBe('notDriven');
    expect(perSessionOf(run, 'driver:ai:9', c.ref)?.skipped).toBeUndefined();
  });
});

describe('which sessions a learn reads (R29, C61, C62a)', () => {
  it('an open round\'s session is skipped: openRound', async () => {
    const a = w.storeSession({ uid: '11', weekend: 'w1' });
    // round of w2: a practice whose race (naming it as its basis) is not stored complete
    const p = w.storeSession({ uid: '21', weekend: 'w2', kind: 'practice', laps: [lapsAround(1500), lapsAround(1520)] });
    w.storeSession({ uid: '22', weekend: 'w2', kind: 'race', complete: false, basis: { practice: [p.ref], qualifying: null } });
    const run = await learn([a.ref, p.ref]);
    expect(names(run.sessions.used)).toEqual(names([a.ref]));
    expect(run.sessions.chosen).toBe(2);
    for (const profile of [TRACK_3, 'driver:ai:1', 'driver:ai:2']) expect(perSessionOf(run, profile, p.ref)?.skipped, profile).toBe('openRound');
    // never learned from: the practice's laps (about 1500) are not in the track value
    expect(num(run.profiles[TRACK_3]?.next['toy.track'])).toBeCloseTo(1010, -1);
    const source = run.profiles[TRACK_3]?.next['toy.track']?.source;
    expect(source?.kind === 'learned' && names(source.sessions.map((s) => s.ref))).toEqual(names([a.ref]));
  });

  it('two feeds learn once: a session stored by two feeds is measured once and counted once', async () => {
    const a = w.storeSession({ uid: '11', feeds: [0, 1] });
    const run = await learn([a.ref]);
    expect(names(run.sessions.used)).toEqual(names([a.ref]));
    for (const id of ['toy-track', 'toy-pace']) expect(callsOf(w.log, id, 'measure').map((c) => c.session), id).toEqual([name(a.ref)]);
    const source = run.profiles[TRACK_3]?.next['toy.track']?.source;
    expect(source?.kind === 'learned' && source.sessions.map((s) => name(s.ref))).toEqual([name(a.ref)]);
  });

  it('a stale chosen session is rebuilt first, then learned from: handed to the rebuild service, read once current, progress published while it runs', async () => {
    const a = w.storeSession({ uid: '11', stale: true, laps: [lapsAround(1000), lapsAround(1020)] });
    // what its recording gives under the current rules: other laps than the stale log's
    w.rebuild.setRebuiltLog(a.keys[0]!, logOf([lapsAround(1200), lapsAround(1220)]));
    const run = await learn([a.ref]);
    expect(w.rebuild.calls.flat().map((k) => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`)).toContain(`11/w1/0`);
    expect(w.repo.sessionOf(a.keys[0]!)?.rulesVersion).toBe('rules-now');
    expect(names(run.sessions.used)).toEqual(names([a.ref]));
    // learned from the rebuilt log, never from the stale one
    expect(num(run.profiles[TRACK_3]?.next['toy.track'])).toBeCloseTo(1210, -1);
    // progress while it ran: the rebuild counted, then done; the finished run carries none
    const progress = w.published.flatMap((v) => (v.preview?.progress === undefined ? [] : [v.preview.progress]));
    expect(progress.some((p) => p.toRebuild === 1)).toBe(true);
    expect(progress.some((p) => p.toRebuild === 1 && p.rebuilt === 1)).toBe(true);
    expect(w.published.at(-1)?.preview?.progress).toBeUndefined();
  });

  it('a learn after one more race measures only its sessions (C32: the statistics cache in the data dir, kept across a restart)', async () => {
    const a = w.storeSession({ uid: '11', weekend: 'w1', daysOld: 20 });
    const b = w.storeSession({ uid: '12', weekend: 'w2', daysOld: 10 });
    const first = await learn([a.ref, b.ref]);
    expect(names(first.sessions.fresh)).toEqual(names([a.ref, b.ref]));
    w.store.saveRun(first.fingerprint);

    const c = w.storeSession({ uid: '13', weekend: 'w3', drivers: [9, 2] });
    w = await w.restart();
    const second = await w.service.learn({ sessions: [a.ref, b.ref, c.ref], hyper: HYPER });
    for (const id of ['toy-track', 'toy-pace']) expect(callsOf(w.log, id, 'measure').map((x) => x.session), id).toEqual([name(c.ref)]);
    expect(names(second.sessions.used)).toEqual(names([a.ref, b.ref, c.ref]));
    // fresh: data in sessions new since the last saved run
    expect(names(second.sessions.fresh)).toEqual(names([c.ref]));
    // AI driver 9 drove only in c
    expect(second.summary.find((s) => s.profile === 'driver:ai:9')?.fresh).toBe(true);
  });
});

describe('the preview\'s publishing and its uiAction (C54, C55, C73)', () => {
  it('publishPreview publishes profiles.preview at once ({ preview: null }) and on every value after', async () => {
    const a = w.storeSession({ uid: '11' });
    const published: { topic: TopicName; value: unknown }[] = [];
    const stop = publishPreview(w.service, { publishGlobal: (topic, valueFor: ValueFor) => void published.push({ topic, value: valueFor({}) }) });
    expect(published).toEqual([{ topic: 'profiles.preview', value: { preview: null } }]);
    const run = await learn([a.ref]);
    expect(published.every((p) => p.topic === 'profiles.preview')).toBe(true);
    expect(published.at(-1)?.value).toEqual({ preview: run });
    stop();
  });

  it('profiles.learn.preview through the store starts a learn: answered at once, its run published once done', async () => {
    const a = w.storeSession({ uid: '11' });
    expect(w.store.apply({ kind: 'profiles.learn.preview', sessions: [a.ref], hyper: HYPER })).toEqual({ ok: true });
    await vi.waitFor(() => {
      const preview = (w.service.current() as ProfilesPreview).preview;
      expect(preview).not.toBeNull();
      expect(preview?.progress).toBeUndefined();
    });
    const preview = w.service.current().preview;
    expect(names(preview?.sessions.used ?? [])).toEqual(names([a.ref]));
    expect(num(preview?.profiles[TRACK_3]?.next['toy.track'])).toBeCloseTo(1010, -1);
  });
});
