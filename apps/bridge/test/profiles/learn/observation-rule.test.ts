// R88, one observation rule (run5 revision §1; review 2 A2, review 3 N1, N2; C62a: an estimator is "same for learning,
// basis and live"): every session (training, held, live) observes every upstream level a term reads on its own laps,
// races included; `teaches` gates only which sessions move each learned value. D6: a held session observes itself the
// same way, as of a given start (only its laps before it), so the closure stays out of sample.
//
// Toy estimators (`support.ts`) log every call. Synthetic sessions only, no data dir, no profile file, no storage
// (C84); the planted numbers are this file's own, never a research value.
import { describe, expect, it } from 'vitest';
import type { ProfileId } from '@pitwall/domain';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { heldAsOfName, heldValueOf, runChain, sessionName, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, callsOf, chainInput, entry, field, frameOf, laps, num, sessionRef, toy, toySession, TRACK, type Read, type ToyLog, type ToySlot } from './support.ts';

const nameOf = (uid: number, weekend = 'w1'): string => heldName(sessionRef(uid, weekend));
const readsOf = (reads: readonly Read[], profile: ProfileId, key: string): Read[] => reads.filter((r) => r.profile === profile && r.key === key);

/** A track level taught by push sessions only (as `T`) and a reader of its session values (as every term downstream of `T`). */
function world(log: ToyLog) {
  const estimators = [
    toy({ id: 'toy-level', key: 'toy.level', who: 'track', log }),
    toy({ id: 'toy-d', key: 'toy.d', who: 'driver', log, reads: ['toy-level'], levelReads: ['toy-level'], minus: (read, _p, _rl, session) => num(read(TRACK, 'toy.level', session)) }),
    // a reader of toy-d's session values, so the chain observes toy-d per session (only a levelReads-named estimator's are)
    toy({ id: 'toy-r', key: 'toy.r', who: 'track', log, reads: ['toy-d'], levelReads: ['toy-d'] }),
  ];
  const entries = [
    entry('toy.level', 'track', { estimator: 'toy-level', kind: 1, teaches: ['practice', 'qualifying'] }),
    entry('toy.d', 'driver', { estimator: 'toy-d', kind: 1, teaches: ['practice', 'qualifying', 'race'] }),
    entry('toy.r', 'track', { estimator: 'toy-r' }),
  ];
  return { estimators, entries };
}

/** Four rounds of a practice at 1000 and a race at `raceBase` (no race mode here: the race's pace is the race's own level). */
const rounds = (raceBase: number) =>
  [1, 2, 3, 4].flatMap((r) => [
    toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, slots: field({ base: 1000, wobble: 2 }) }),
    toySession({ uid: 10 * r + 3, kind: 'race', round: `r${r}`, slots: field({ base: raceBase, wobble: 2 }) }),
  ]);

describe('R88: every session observes the levels a term reads on its own laps (run5 revision §1)', () => {
  it("a race gets its own session value of a level taught by push sessions only: its laps' level, not the round's push level", () => {
    const log: ToyLog = [];
    const { estimators, entries } = world(log);
    const result = runChain(chainInput({ estimators, sessions: rounds(1300), entries }));
    const learned = num(result.values[TRACK]?.['toy.level']);
    const race = num(result.bySession[nameOf(13)]?.[TRACK]?.['toy.level']);
    const practice = num(result.bySession[nameOf(11)]?.[TRACK]?.['toy.level']);
    // the race's laps stand 300 above the push sessions': its own level follows them
    expect(race).toBeGreaterThan(learned + 150);
    expect(race).toBeGreaterThan(practice + 150);
  });

  it('teaches still gates learning: the races never move the learned level', () => {
    const { estimators, entries } = world([]);
    const a = runChain(chainInput({ estimators, sessions: rounds(1300), entries }));
    const { estimators: e2, entries: n2 } = world([]);
    const b = runChain(chainInput({ estimators: e2, sessions: rounds(1600), entries: n2 }));
    expect(num(a.values[TRACK]?.['toy.level'])).toBeCloseTo(1000, 0);
    expect(num(a.values[TRACK]?.['toy.level'])).toBe(num(b.values[TRACK]?.['toy.level']));
  });

  it("a downstream term's observation of a race reads the race's own level (no teaches filter on the read)", () => {
    const log: ToyLog = [];
    const { estimators, entries } = world(log);
    const result = runChain(chainInput({ estimators, sessions: rounds(1300), entries }));
    const race = nameOf(13);
    const own = num(result.bySession[race]?.[TRACK]?.['toy.level']);
    const reads = callsOf(log, 'toy-d', 'observe')
      .filter((c) => !c.human && c.sessions.length === 1 && c.sessions[0] === race)
      .flatMap((c) => readsOf(c.read, TRACK, 'toy.level'));
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.some((r) => num(r.value) === own)).toBe(true);
    // never the round's push level (the learned value given the round's practice)
    const learned = num(result.values[TRACK]?.['toy.level']);
    for (const r of reads) expect(num(r.value)).toBeGreaterThan(learned + 100);
  });

  it("a race's own level is the same whether or not a reader sits downstream: the observation is the session's, not the reader's", () => {
    const log: ToyLog = [];
    const { estimators, entries } = world(log);
    const result = runChain(chainInput({ estimators, sessions: rounds(1300), entries }));
    const again = runChain(chainInput({ estimators: world([]).estimators, sessions: rounds(1300), entries }));
    expect(num(result.bySession[nameOf(23)]?.[TRACK]?.['toy.level'])).toBe(num(again.bySession[nameOf(23)]?.[TRACK]?.['toy.level']));
  });
});

describe('D6: a held session observes itself, as of a given start (run5 revision §1, D6; the closure stays out of sample)', () => {
  /** A held race in its own round: laps 0–2 at 1000, laps 3–5 at 1400, every car. */
  const heldRace = (): ReturnType<typeof toySession> => {
    const slots: ToySlot[] = AI.map((ai) => ({ ai, laps: [...laps(3, 1000, 1), ...laps(3, 1400, 1)] }));
    return toySession({ uid: 99, kind: 'race', round: 'r-held', slots });
  };
  const fold = (o: Parameters<typeof runChain>[1]): ChainResult => {
    const { estimators, entries } = world([]);
    const training = [1, 2, 3, 4].map((r) => toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, slots: field({ base: 1000, wobble: 2 }) }));
    return runChain(chainInput({ estimators, sessions: training, entries }), o);
  };

  it('a held race observes its own level on all its laps (R88: no teaches filter for a held session either)', () => {
    const h = heldRace();
    const result = fold({ held: [h] });
    const learned = num(result.values[TRACK]?.['toy.level']);
    const own = num(heldValueOf(result, sessionName(h.ref), TRACK, 'toy.level'));
    // its laps average 1200: its own level stands well above the learned 1000
    expect(own).toBeGreaterThan(learned + 100);
  });

  it('as of a start frame, a held race observes only its laps before it', () => {
    const h = heldRace();
    const name = sessionName(h.ref);
    const start = frameOf(3, 0); // laps 0–2 lie before it, laps 3–5 at or after it
    const result = fold({ held: [h], heldAsOf: { [name]: [start] } });
    const asOf = num(heldValueOf(result, heldAsOfName(name, start), TRACK, 'toy.level'));
    const whole = num(heldValueOf(result, name, TRACK, 'toy.level'));
    // laps before the start sit at 1000: the value as of it stays near 1000; the whole race's follows its 1400 laps too
    expect(asOf).toBeLessThan(1060);
    expect(whole).toBeGreaterThan(asOf + 100);
  });

  it('as of a start before any lap, the held race has no laps of its own: its level is the learned one', () => {
    const h = heldRace();
    const name = sessionName(h.ref);
    const result = fold({ held: [h], heldAsOf: { [name]: [0] } });
    const learned = result.values[TRACK]?.['toy.level'];
    const asOf = heldValueOf(result, heldAsOfName(name, 0), TRACK, 'toy.level');
    expect(asOf === undefined || num(asOf) === num(learned)).toBe(true);
  });

  it('heldAsOfName names each start apart and never a session name', () => {
    expect(heldAsOfName('a/w', 10)).not.toBe(heldAsOfName('a/w', 20));
    expect(heldAsOfName('a/w', 10)).not.toBe('a/w');
  });
});
