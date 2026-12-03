// Race model Plan 2 Task M6, the association uiActions (C62c, C73, C76; review H2, I9). The profile store checks a
// `profiles.association.set|correct` (C73) and hands a valid one to its route (`routeAssociations`, M6's
// `AssociationRouting.apply`); without a route it answers `notYet`. `AssociationRouting` commits a `set` as an
// `association` decision on every feed of the feed's session (`SessionFeeds`), and rejects a track role named `null`
// itself (never the decoder, review H2). Temp dirs only (C84).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { carId, feedId, type FeedId, type SessionUid } from '@pitwall/domain';
import { AssociationRouting, type AssociationAction } from '../../../src/profiles/association/routing.ts';
import { SessionFeeds, type SessionDecision } from '../../../src/profiles/association/session-feeds.ts';
import { opener, tempDataDir } from '../support.ts';

const A = feedId('udp-20777');
const B = feedId('udp-20778');
const C = feedId('udp-20779');
const human0 = { kind: 'humanDriver', car: carId(0) } as const;

/** Feeds A and B run session 7, C session 8; each joined, with what it received. */
function joined() {
  const feeds = new SessionFeeds();
  const sessions = new Map<FeedId, SessionUid>([[A, '7'], [B, '7'], [C, '8']]);
  const got = new Map<FeedId, SessionDecision[]>();
  for (const [feed, session] of sessions) {
    got.set(feed, []);
    feeds.join(feed, session, (d) => void got.get(feed)!.push(d));
  }
  const routing = new AssociationRouting({
    feeds,
    sessionOf: (feed) => sessions.get(feed),
    dataDir: mkdtempSync(join(tmpdir(), 'm6-routing-')),
    seatOf: () => null,
    now: () => '2026-11-23T10:00:00.000Z',
    markStale: () => 0,
    stored: () => false,
    running: (ref) => [...sessions.values()].includes(ref.sessionUid),
  });
  return { routing, got };
}

describe('AssociationRouting.set (C76, review I9)', () => {
  it("commits an association decision on every feed of the feed's session, on no other", () => {
    const { routing, got } = joined();
    expect(routing.apply({ kind: 'profiles.association.set', feedId: B, role: human0, profile: 'driver:person:dr' })).toEqual({ ok: true });
    const decision = { kind: 'association', role: human0, profile: 'driver:person:dr' };
    expect(got.get(A)).toEqual([decision]);
    expect(got.get(B)).toEqual([decision]);
    expect(got.get(C)).toEqual([]);
  });

  it('a feed running no session: rejected, nothing committed', () => {
    const { routing, got } = joined();
    const answer = routing.apply({ kind: 'profiles.association.set', feedId: feedId('udp-1'), role: human0, profile: 'driver:person:dr' });
    expect(answer.ok).toBe(false);
    for (const decisions of got.values()) expect(decisions).toEqual([]);
  });

  it('track null rejected', () => {
    const { routing, got } = joined();
    const answer = routing.apply({ kind: 'profiles.association.set', feedId: A, role: { kind: 'track' }, profile: null });
    expect(answer.ok).toBe(false);
    for (const decisions of got.values()) expect(decisions).toEqual([]);
    // a track named, and any other role named none, are taken
    expect(routing.apply({ kind: 'profiles.association.set', feedId: A, role: { kind: 'track' }, profile: 'track:10' })).toEqual({ ok: true });
    expect(routing.apply({ kind: 'profiles.association.set', feedId: A, role: human0, profile: null })).toEqual({ ok: true });
    expect(got.get(A)?.map((d) => d.kind === 'association' && d.profile)).toEqual(['track:10', null]);
  });
});

describe('the profile store hands association actions to its route (C73)', () => {
  const stores = opener();
  afterEach(() => stores.closeAll());
  const set = (profile: string | null, role: AssociationAction['role'] = human0): AssociationAction => ({ kind: 'profiles.association.set', feedId: A, role, profile });

  it('without a route: notYet', () => {
    const store = stores.open(tempDataDir());
    expect(store.apply(set(null))).toEqual({ ok: false, reason: 'notYet' });
  });

  it('a valid action reaches the route and gets its answer; an invalid one never does', () => {
    const store = stores.open(tempDataDir());
    store.apply({ kind: 'profiles.person.create', name: 'DR' });
    const route = vi.fn((_action: AssociationAction) => ({ ok: true }) as const);
    store.routeAssociations(route);
    expect(store.apply(set('driver:person:dr'))).toEqual({ ok: true });
    expect(store.apply({ kind: 'profiles.association.correct', session: { sessionUid: '7', weekendId: '1' }, role: { kind: 'car', car: carId(1) }, profile: 'car:3' })).toEqual({ ok: true });
    expect(route.mock.calls.map(([action]) => action.kind)).toEqual(['profiles.association.set', 'profiles.association.correct']);
    // rejected before the route: a profile that does not exist, a profile of the wrong kind, a track named none
    expect(store.apply(set('driver:person:nobody')).ok).toBe(false);
    expect(store.apply(set('car:3')).ok).toBe(false);
    expect(store.apply(set(null, { kind: 'track' })).ok).toBe(false);
    expect(route).toHaveBeenCalledTimes(2);
    // the route's rejection is the answer
    route.mockReturnValueOnce({ ok: false, reason: 'this feed runs no session' } as never);
    expect(store.apply(set(null))).toEqual({ ok: false, reason: 'this feed runs no session' });
  });
});
