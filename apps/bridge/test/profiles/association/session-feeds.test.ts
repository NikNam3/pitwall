// Race model Plan 2 Task M6, `SessionFeeds` (C76's session scope, C1a; review I9): every feed of a session (same
// session uid) gets a session-scoped decision, no feed of another session does; a feed joining later is handed the
// newest per key (per role: association; the run snapshot) when it joins; a feed that left gets nothing more.
import { describe, expect, it } from 'vitest';
import { carId, feedId } from '@pitwall/domain';
import { SessionFeeds, type SessionDecision } from '../../../src/profiles/association/session-feeds.ts';

const A = feedId('udp-20777');
const B = feedId('udp-20778');
const C = feedId('udp-20779');
const D = feedId('udp-20780');

const human = (car: number, profile: string | null): SessionDecision => ({ kind: 'association', role: { kind: 'humanDriver', car: carId(car) }, profile });
const snapshot = (fingerprint: string): SessionDecision => ({ kind: 'snapshotChosen', snapshot: fingerprint });

/** A feed's received decisions. */
const sink = () => {
  const got: SessionDecision[] = [];
  return { got, commit: (d: SessionDecision) => void got.push(d) };
};

describe('SessionFeeds (C76, review I9)', () => {
  it('SessionFeeds: a decision reaches every feed of its session and no feed of another session; a late feed gets the newest per key', () => {
    const feeds = new SessionFeeds();
    const [a, b, c, d] = [sink(), sink(), sink(), sink()];
    feeds.join(A, '7', a.commit);
    feeds.join(B, '7', b.commit);
    feeds.join(C, '8', c.commit);

    feeds.commit('7', human(0, 'driver:person:x'));
    feeds.commit('7', snapshot('fp-1'));
    feeds.commit('7', human(0, 'driver:person:y'));
    feeds.commit('7', human(1, 'driver:person:z'));
    feeds.commit('7', { kind: 'association', role: { kind: 'track' }, profile: 'track:10' });
    feeds.commit('7', snapshot('fp-2'));

    const all = [human(0, 'driver:person:x'), snapshot('fp-1'), human(0, 'driver:person:y'), human(1, 'driver:person:z'), { kind: 'association', role: { kind: 'track' }, profile: 'track:10' }, snapshot('fp-2')];
    expect(a.got).toEqual(all);
    expect(b.got).toEqual(all);
    expect(c.got).toEqual([]);

    // D joins session 7 later: the newest per role and the newest snapshot, each once
    feeds.join(D, '7', d.commit);
    expect(d.got).toHaveLength(4);
    expect(d.got).toEqual(expect.arrayContaining([human(0, 'driver:person:y'), human(1, 'driver:person:z'), { kind: 'association', role: { kind: 'track' }, profile: 'track:10' }, snapshot('fp-2')]));
    // a joining feed gets nothing of another session
    const late8 = sink();
    feeds.join(feedId('udp-20781'), '8', late8.commit);
    expect(late8.got).toEqual([]);
  });

  it('a role named none is kept as the newest of its role', () => {
    const feeds = new SessionFeeds();
    feeds.commit('7', human(0, 'driver:person:x'));
    feeds.commit('7', human(0, null));
    const a = sink();
    feeds.join(A, '7', a.commit);
    expect(a.got).toEqual([human(0, null)]);
  });

  it('a feed that left gets nothing more; joining again hands it the newest again', () => {
    const feeds = new SessionFeeds();
    const a = sink();
    const b = sink();
    const leave = feeds.join(A, '7', a.commit);
    feeds.join(B, '7', b.commit);
    leave();
    feeds.commit('7', human(0, 'driver:person:x'));
    expect(a.got).toEqual([]);
    expect(b.got).toEqual([human(0, 'driver:person:x')]);
    const again = sink();
    feeds.join(A, '7', again.commit);
    expect(again.got).toEqual([human(0, 'driver:person:x')]);
  });

  it("a feed joining a new session leaves its old one: the old session's decisions no longer reach it", () => {
    const feeds = new SessionFeeds();
    const old = sink();
    const next = sink();
    feeds.join(A, '7', old.commit);
    feeds.join(A, '9', next.commit);
    feeds.commit('7', human(0, 'driver:person:x'));
    expect(old.got).toEqual([]);
    expect(next.got).toEqual([]);
    feeds.commit('9', human(0, 'driver:person:y'));
    expect(next.got).toEqual([human(0, 'driver:person:y')]);
  });
});
