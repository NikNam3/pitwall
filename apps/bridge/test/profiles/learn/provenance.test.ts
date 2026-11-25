// Learned values' provenance per profile (race model Plan 2 Task PROV1; C62a; math §9.2, §9.3). A value's `sessions`
// are the sessions holding its own data (its profile's observations, by role and the cut); its `used` the values its
// own estimate read (its reads and parents as they entered its estimate), with their fingerprints. A fit over several
// profiles never lends one profile's sessions or reads to another, so a correction, rebuild or changed value flags only
// the values resting on it stale. Toy estimators and synthetic sessions only (C84); no research number is pinned.
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue, SessionRef, ValueRef } from '@pitwall/domain';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { runChain, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, entry, field, PERSON, ref, sessionRef, toy, toySession, type ToyLog, type ToySlot } from './support.ts';

const run = (o: Parameters<typeof chainInput>[0]): ChainResult => runChain(chainInput(o));
const nameOf = (uid: number): string => heldName(sessionRef(uid));

type Learned = Extract<ProfileValue['source'], { kind: 'learned' }>;

/** A value's learned source, failing the test where it has none. */
const sourceOf = (v: ProfileValue | undefined): Learned => {
  if (v === undefined) throw new Error('expected a value, got none');
  if (v.source.kind !== 'learned') throw new Error(`expected a learned value, got ${v.source.kind}`);
  return v.source;
};
const sessionsOf = (v: ProfileValue | undefined): string[] => sourceOf(v).sessions.map((s) => heldName(s.ref)).sort();
const usedOf = (v: ProfileValue | undefined): ValueRef[] => (Object.keys(sourceOf(v).used) as ValueRef[]).sort();

/** `ProfileStore.markStale`'s test: the value's used fingerprints include a changed one. */
const staleByFingerprint = (v: ProfileValue | undefined, changed: ReadonlySet<string>): boolean => Object.values(sourceOf(v).used).some((fp) => changed.has(fp));
/** `ProfileStore.markStaleFrom`'s test: the value's sessions name the corrected session. */
const staleBySession = (v: ProfileValue | undefined, r: SessionRef): boolean =>
  sourceOf(v).sessions.some((s) => s.ref.sessionUid === r.sessionUid && s.ref.weekendId === r.weekendId);

const T3: ProfileId = 'track:3';
const T5: ProfileId = 'track:5';
const TRACK_POP: ProfileId = 'track:population';

/**
 * Two tracks learned in one fit: `toy.u` per track, then `toy.d` per track reading its own track's `toy.u` (the toy
 * subtracts it) with the track population's `toy.d` as parent. Sessions 1 and 2 on track 3, session 3 on track 5,
 * their laps apart so the two tracks' values (and fingerprints) differ.
 */
function twoTracks(): ChainResult {
  const log: ToyLog = [];
  const estimators = [
    toy({ id: 'toy-u', key: 'toy.u', who: 'track', log }),
    toy({
      id: 'toy-d',
      key: 'toy.d',
      who: 'track',
      log,
      reads: ['toy-u'],
      minus: (read, p) => {
        const v = read(p, 'toy.u');
        return v !== undefined && v.value.known ? v.value.value : 0;
      },
      parentOf: () => ({ profile: TRACK_POP, key: 'toy.d' }),
    }),
  ];
  const entries = [entry('toy.u', 'track', { estimator: 'toy-u' }), entry('toy.d', 'track', { estimator: 'toy-d' })];
  const sessions = [
    toySession({ uid: 1, track: T3, slots: field({ base: 1000 }) }),
    toySession({ uid: 2, track: T3, daysOld: 3, slots: field({ base: 1010 }) }),
    toySession({ uid: 3, track: T5, daysOld: 6, slots: field({ base: 1300 }) }),
  ];
  return run({ estimators, sessions, entries });
}

describe('provenance per profile: two tracks in one fit (C62a)', () => {
  it('each track\'s value names only its own sessions', () => {
    const result = twoTracks();
    for (const key of ['toy.u', 'toy.d']) {
      expect(sessionsOf(result.values[T3]?.[key]), `${T3}|${key}`).toEqual([nameOf(1), nameOf(2)].sort());
      expect(sessionsOf(result.values[T5]?.[key]), `${T5}|${key}`).toEqual([nameOf(3)]);
    }
  });

  it('each track\'s value uses only its own parent and its own reads', () => {
    const result = twoTracks();
    for (const [own, other] of [
      [T3, T5],
      [T5, T3],
    ] as const) {
      // toy.u: its parent is itself (a root, never listed as its own use): nothing of the other track
      for (const r of usedOf(result.values[own]?.['toy.u'])) expect(r.startsWith(`${other}|`), `${own}|toy.u uses ${r}`).toBe(false);
      // toy.d: the population's parent and its own track's toy.u, nothing else
      expect(usedOf(result.values[own]?.['toy.d'])).toEqual([ref(TRACK_POP, 'toy.d'), ref(own, 'toy.u')].sort());
    }
  });
});

describe('provenance per profile: persons (C62a; the cut, R44)', () => {
  it('a person\'s value names only the sessions with that person\'s frames and uses no other person\'s values', () => {
    const log: ToyLog = [];
    const Q: ProfileId = 'driver:person:q';
    const estimators = [
      toy({ id: 'toy-lvl', key: 'toy.lvl', who: 'driver', log }),
      toy({
        id: 'toy-pace',
        key: 'toy.pace',
        who: 'driver',
        log,
        reads: ['toy-lvl'],
        minus: (read, p) => {
          const v = read(p, 'toy.lvl');
          return v !== undefined && v.value.known ? v.value.value / 2 : 0;
        },
      }),
    ];
    const entries = [entry('toy.lvl', 'driver', { estimator: 'toy-lvl' }), entry('toy.pace', 'driver', { estimator: 'toy-pace' })];
    const withQ: ToySlot[] = [...field(), { human: Q, laps: [1200, 1203, 1198, 1201, 1199, 1202] }];
    const sessions = [
      toySession({ uid: 1, slots: field({ person: 1100 }) }),
      toySession({ uid: 2, daysOld: 2, slots: field({ person: 1110 }) }),
      toySession({ uid: 3, daysOld: 4, slots: withQ }),
      // AI drivers only: no human frames at all
      toySession({ uid: 4, daysOld: 6, slots: field() }),
    ];
    const result = run({ estimators, sessions, entries });
    for (const key of ['toy.lvl', 'toy.pace']) {
      expect(sessionsOf(result.values[PERSON]?.[key]), `${PERSON}|${key}`).toEqual([nameOf(1), nameOf(2)].sort());
      expect(sessionsOf(result.values[Q]?.[key]), `${Q}|${key}`).toEqual([nameOf(3)]);
      for (const r of usedOf(result.values[PERSON]?.[key])) expect(r.startsWith(`${Q}|`), `${PERSON}|${key} uses ${r}`).toBe(false);
      for (const r of usedOf(result.values[Q]?.[key])) expect(r.startsWith(`${PERSON}|`), `${Q}|${key} uses ${r}`).toBe(false);
    }
    // the person's pace uses its own level
    expect(usedOf(result.values[PERSON]?.['toy.pace'])).toContain(ref(PERSON, 'toy.lvl'));
    // an AI driver's value names every session it drove, the human stage's sessions none of its own
    expect(sessionsOf(result.values[AI[0] as ProfileId]?.['toy.pace'])).toEqual([1, 2, 3, 4].map(nameOf).sort());
  });
});

describe('provenance per profile: what flags a value stale (math §9.3)', () => {
  it('a value whose read changed is stale; a value of another profile in the same fit is not', () => {
    const result = twoTracks();
    const d3 = result.values[T3]?.['toy.d'];
    const d5 = result.values[T5]?.['toy.d'];
    const read5 = sourceOf(d5).used[ref(T5, 'toy.u')];
    expect(read5).toBeDefined();
    expect(read5).not.toBe(sourceOf(d3).used[ref(T3, 'toy.u')]);
    // track 5's toy.u relearned: its old fingerprint changed
    const changed = new Set([read5 as string]);
    expect(staleByFingerprint(d5, changed)).toBe(true);
    expect(staleByFingerprint(d3, changed)).toBe(false);
    expect(staleByFingerprint(result.values[T3]?.['toy.u'], changed)).toBe(false);
  });

  it('a corrected session flags its own track\'s values stale, never another track\'s of the same fit', () => {
    const result = twoTracks();
    for (const key of ['toy.u', 'toy.d']) {
      expect(staleBySession(result.values[T5]?.[key], sessionRef(3)), `${T5}|${key}`).toBe(true);
      expect(staleBySession(result.values[T3]?.[key], sessionRef(3)), `${T3}|${key}`).toBe(false);
      expect(staleBySession(result.values[T5]?.[key], sessionRef(1)), `${T5}|${key}`).toBe(false);
    }
  });
});
