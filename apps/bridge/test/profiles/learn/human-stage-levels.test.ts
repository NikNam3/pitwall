// The human stage's level reads (B13FIX, the review of batches 13–14, finding 1; C62a: an estimator is "same for
// learning, basis and live"; the cut, spec §2: "then on human-driven frames with the AI values fixed"; R40, R44; review
// I5). Race mode's push prediction reads T through its `levelReads`: in a run and in the basis every role, persons
// included, reads T's round level of the race. In learning, the human stage learns no track value, so a person's race
// mode reads the AI stage's session value of T (the AI values the cut keeps fixed), never the learned T.
//
// A toy pair with the same shape as `session-levels.levels` → `driver-pace.raceMode`: `toy-level` learns the track's
// kind-1 level from push sessions; `toy-mode` (a driver value, kind 1, taught by races) reads it through `levelReads`.
// Synthetic sessions only, no data dir, no profile file, no storage (C84); the planted numbers are this file's own.
import { describe, expect, it } from 'vitest';
import type { ProfileId } from '@pitwall/domain';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { runChain } from '../../../src/profiles/learn/chain.ts';
import { AI, callsOf, chainInput, entry, field, num, PERSON, sessionRef, toy, toySession, TRACK, type Read, type ToyLog } from './support.ts';

const nameOf = (uid: number, weekend = 'w1'): string => heldName(sessionRef(uid, weekend));
const readsOf = (reads: readonly Read[], profile: ProfileId, key: string): Read[] => reads.filter((r) => r.profile === profile && r.key === key);

describe("the human stage's level reads (B13FIX; C62a; spec §2, the cut; R40, R44; review I5)", () => {
  it("the human stage's race-mode estimate reads the AI stage's session value of the round's T, as a run does", () => {
    // ported (FIXRUN5 CHAIN): the round's T is race mode's declared `levelsAt: 'roundPush'` read (R88, review 3 N2),
    // no longer the race's `bySession` value (a race now observes its own T); it is the value the AI stage's race-mode
    // observation of the race reads, which the race's laps never move
    const world = (raceBase: number) => {
      const log: ToyLog = [];
      const estimators = [
        toy({ id: 'toy-level', key: 'toy.level', who: 'track', log }),
        toy({
          id: 'toy-mode',
          key: 'toy.mode',
          who: 'driver',
          log,
          reads: ['toy-level'],
          levelReads: ['toy-level'],
          levelsAt: 'roundPush',
          // the push prediction: the track's level of that session
          minus: (read, _p, _rl, session) => num(read(TRACK, 'toy.level', session)),
        }),
        // a reader of toy-mode's session values, so the chain computes them (only a levelReads-named estimator's are)
        toy({ id: 'toy-r', key: 'toy.r', who: 'track', log, reads: ['toy-mode'], levelReads: ['toy-mode'] }),
      ];
      const entries = [
        entry('toy.level', 'track', { estimator: 'toy-level', kind: 1, teaches: ['practice', 'qualifying'] }),
        entry('toy.mode', 'driver', { estimator: 'toy-mode', kind: 1, teaches: ['race'] }),
        entry('toy.r', 'track', { estimator: 'toy-r' }),
      ];
      // four rounds of practice, qualifying and race, a person in car 3 throughout; round r1's push pace 40 above the others'
      const sessions = [1, 2, 3, 4].flatMap((r) => {
        const push = r === 1 ? 1040 : 1000;
        return [
          toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, slots: field({ base: push, wobble: 2, person: push + 5 }) }),
          toySession({ uid: 10 * r + 2, kind: 'qualifying', round: `r${r}`, slots: field({ base: push + 3, wobble: 2, person: push + 8 }) }),
          toySession({ uid: 10 * r + 3, kind: 'race', round: `r${r}`, slots: field({ base: raceBase, wobble: 2, person: raceBase + 10 }) }),
        ];
      });
      return { log, result: runChain(chainInput({ estimators, sessions, entries })) };
    };
    const race = nameOf(13);
    const aiReadsOf = (log: ToyLog): Read[] =>
      callsOf(log, 'toy-mode', 'observe')
        .filter((c) => !c.human && c.sessions.length === 1 && c.sessions[0] === race)
        .flatMap((c) => readsOf(c.read, TRACK, 'toy.level'));
    const { log, result } = world(1100);
    const learnedT = num(result.values[TRACK]?.['toy.level']);
    const raceOwnT = num(result.bySession[race]?.[TRACK]?.['toy.level']);

    // the AI stage (as a run and the basis): race mode reads the round's T; the one at the values themselves is the
    // read shared with the slower world (a secant's moved reads are shared too: the race's laps move none of them)
    const aiReads = aiReadsOf(log);
    expect(aiReads.length).toBeGreaterThan(0);
    const slowerReads = new Set(aiReadsOf(world(1300).log).map((r) => num(r.value)));
    expect(new Set(aiReads.map((r) => num(r.value)))).toEqual(slowerReads);
    // round r1's push pace is 40 above the others': the round's T stands above the learned T
    expect(aiReads.some((r) => num(r.value) > learnedT + 10), 'a read of the round T above the learned T').toBe(true);
    // the race's own T (R88) is a different value, never one race mode reads
    const roundTs = new Set(aiReads.map((r) => num(r.value)));
    expect(roundTs.has(raceOwnT)).toBe(false);

    // the human stage: the person's race mode reads the same AI-stage session value of T, never the learned T
    const humanObserve = callsOf(log, 'toy-mode', 'observe').filter((c) => c.human && c.sessions.length === 1 && c.sessions[0] === race);
    expect(humanObserve.length, "the human stage observes the person's race").toBeGreaterThan(0);
    const humanObserveReads = humanObserve.flatMap((c) => readsOf(c.read, TRACK, 'toy.level'));
    expect(humanObserveReads.length).toBeGreaterThan(0);
    expect(humanObserveReads.some((r) => roundTs.has(num(r.value))), 'observe reads the round T').toBe(true);
    for (const r of humanObserveReads) expect(num(r.value), 'observe never reads the learned T').not.toBe(learnedT);

    const humanEstimates = callsOf(log, 'toy-mode', 'estimate').filter((c) => c.human && c.sessions.includes(race));
    expect(humanEstimates.length, 'the human stage estimates the person').toBeGreaterThan(0);
    const raceReads = humanEstimates.flatMap((c) => readsOf(c.read, TRACK, 'toy.level').filter((r) => r.session === race));
    expect(raceReads.length, 'the estimate reads T naming the race').toBeGreaterThan(0);
    expect(raceReads.some((r) => roundTs.has(num(r.value))), 'estimate reads the round T').toBe(true);
    for (const r of raceReads) expect(num(r.value), 'estimate never reads the learned T for the race').not.toBe(learnedT);

    // and the person learned a race mode; the AI drivers' too (the AI stage's)
    expect(result.values[PERSON]?.['toy.mode']).toBeDefined();
    expect(result.values[AI[0] as ProfileId]?.['toy.mode']).toBeDefined();
  });
});
