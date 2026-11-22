// The final basis and the rounds (race model Plan 1 Task M3; C62, glossary "round", design R12; Review focus 2 and 5).
// Plan 1's ruling on "rounds with a sprint": rounds that share a session merge into one round, open until every race in
// it is complete. Members and races are compared as sets of `sessionUid@weekendId` (their order is not the rule).
import { carId, NO_BASIS, type DecisionRecord, type SessionBasis, type SessionKind, type SessionRef } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { finalBasis, rounds, type Round, type RoundSession } from '../../../src/shared/slices/index.ts';

const ref = (sessionUid: string, weekendId = 'w1'): SessionRef => ({ sessionUid, weekendId });
const key = (r: SessionRef): string => `${r.sessionUid}@${r.weekendId}`;
const keys = (refs: readonly SessionRef[]): string[] => refs.map(key).sort();

const session = (r: SessionRef, kind: SessionKind | 'none', basis: SessionBasis = NO_BASIS, complete = true): RoundSession => ({ ref: r, kind, complete, basis });

/** The one round holding `r`; fails when none or several hold it. */
function roundOf(all: readonly Round[], r: SessionRef): Round {
  const holding = all.filter((round) => round.members.some((m) => key(m) === key(r)));
  expect(holding).toHaveLength(1);
  return holding[0] as Round;
}

const P1 = ref('101');
const P2 = ref('102');
const Q = ref('103', 'w2');
const R = ref('104', 'w3');

describe('rounds', () => {
  it('a race names its qualifying and practice, the qualifying names another practice: one round of four', () => {
    const all = rounds([
      session(P1, 'practice'),
      session(P2, 'practice'),
      session(Q, 'qualifying', { practice: [P1], qualifying: null }),
      session(R, 'race', { practice: [P2], qualifying: Q }),
    ]);
    expect(all).toHaveLength(1);
    const round = roundOf(all, R);
    expect(keys(round.members)).toEqual(keys([P1, P2, Q, R]));
    expect(keys(round.races)).toEqual(keys([R]));
    expect(round.open).toBe(false);
  });

  it('the round is open while its race is not complete, whatever its weekend ids', () => {
    const all = rounds([
      session(P1, 'practice'),
      session(Q, 'qualifying', { practice: [P1], qualifying: null }),
      session(R, 'race', { practice: [], qualifying: Q }, false),
    ]);
    expect(all).toHaveLength(1);
    expect(keys(roundOf(all, P1).members)).toEqual(keys([P1, Q, R]));
    expect(roundOf(all, P1).open).toBe(true);
  });

  it('a sprint and a grand prix sharing a qualifying: one round, open until both are complete', () => {
    const SQ = ref('201');
    const SPRINT = ref('202');
    const GP = ref('203');
    const basis: SessionBasis = { practice: [P1], qualifying: SQ };
    const of = (sprintDone: boolean, gpDone: boolean): Round[] =>
      rounds([
        session(P1, 'practice'),
        session(SQ, 'qualifying', { practice: [P1], qualifying: null }),
        session(SPRINT, 'race', basis, sprintDone),
        session(GP, 'race', basis, gpDone),
      ]);

    for (const [sprintDone, gpDone, open] of [
      [false, false, true],
      [true, false, true],
      [false, true, true],
      [true, true, false],
    ] as const) {
      const all = of(sprintDone, gpDone);
      expect(all).toHaveLength(1);
      const round = roundOf(all, GP);
      expect(keys(round.members)).toEqual(keys([P1, SQ, SPRINT, GP]));
      expect(keys(round.races)).toEqual(keys([SPRINT, GP]));
      expect(round.open, `sprint complete ${sprintDone}, grand prix complete ${gpDone}`).toBe(open);
    }
  });

  it('a sprint and a grand prix sharing only a practice merge into one round', () => {
    const SQ = ref('301');
    const SPRINT = ref('302');
    const QG = ref('303');
    const GP = ref('304');
    const all = rounds([
      session(P1, 'practice'),
      session(SQ, 'qualifying', { practice: [P1], qualifying: null }),
      session(SPRINT, 'race', { practice: [P1], qualifying: SQ }),
      session(QG, 'qualifying', { practice: [P1], qualifying: null }),
      session(GP, 'race', { practice: [], qualifying: QG }, false),
    ]);
    expect(all).toHaveLength(1);
    const round = roundOf(all, SPRINT);
    expect(keys(round.members)).toEqual(keys([P1, SQ, SPRINT, QG, GP]));
    expect(keys(round.races)).toEqual(keys([SPRINT, GP]));
    expect(round.open).toBe(true);
  });

  it('an unnamed practice is a round of one, closed', () => {
    const LONE = ref('401', 'w9');
    const all = rounds([
      session(LONE, 'practice'),
      session(P1, 'practice'),
      session(R, 'race', { practice: [P1], qualifying: null }, false),
    ]);
    expect(all).toHaveLength(2);
    expect(roundOf(all, LONE)).toEqual({ members: [LONE], races: [], open: false });
    expect(roundOf(all, R).open).toBe(true);
  });

  it('two feeds: a session stored by two feeds counts once', () => {
    const one = [
      session(P1, 'practice'),
      session(P2, 'practice'),
      session(Q, 'qualifying', { practice: [P1], qualifying: null }),
      session(R, 'race', { practice: [P2], qualifying: Q }),
    ];
    // The second feed's rows: the same refs (a new object each); a lone practice stored by both feeds as well.
    const twice = [...one, ...one.map((s) => ({ ...s, ref: { ...s.ref } })), session(ref('401', 'w9'), 'practice'), session(ref('401', 'w9'), 'practice')];
    const all = rounds(twice);
    expect(all).toHaveLength(2);
    const round = roundOf(all, R);
    expect(round.members).toHaveLength(4);
    expect(keys(round.members)).toEqual(keys([P1, P2, Q, R]));
    expect(round.races).toHaveLength(1);
    expect(roundOf(all, ref('401', 'w9')).members).toHaveLength(1);
  });

  it('the same session uid on another weekend id is another session', () => {
    const A = ref('501', 'w1');
    const B = ref('501', 'w2');
    const all = rounds([session(A, 'practice'), session(B, 'practice')]);
    expect(all).toHaveLength(2);
  });
});

describe('finalBasis', () => {
  const EARLIER = [
    { ref: P1, kind: 'practice' as const },
    { ref: ref('110'), kind: 'qualifying' as const },
    { ref: P2, kind: 'practice' as const },
    { ref: Q, kind: 'qualifying' as const },
  ];
  const START: SessionBasis = { practice: [P1], qualifying: null };
  const chosen = (basis: SessionBasis, frame: number): DecisionRecord => ({ kind: 'basisChosen', basis, frame });

  it('no start basis: the own weekend’s earlier sessions (every practice, the newest qualifying)', () => {
    expect(finalBasis(null, [], EARLIER, 'race')).toEqual({ practice: [P1, P2], qualifying: Q });
  });

  it('no start basis, a qualifying or a practice: the own weekend’s earlier practice only', () => {
    expect(finalBasis(null, [], EARLIER, 'qualifying')).toEqual({ practice: [P1, P2], qualifying: null });
    expect(finalBasis(null, [], EARLIER, 'practice')).toEqual({ practice: [P1, P2], qualifying: null });
  });

  it('no start basis and no earlier session: no basis, never an error', () => {
    expect(finalBasis(null, [], [], 'race')).toEqual(NO_BASIS);
  });

  it('a start basis without a decision', () => {
    expect(finalBasis(START, [], EARLIER, 'race')).toEqual(START);
  });

  it('the newest basisChosen wins over the start basis and earlier choices', () => {
    const first: SessionBasis = { practice: [P2], qualifying: Q };
    const newest: SessionBasis = { practice: [], qualifying: null };
    const decisions: DecisionRecord[] = [chosen(first, 10), { kind: 'snapshotChosen', snapshot: 'abc', frame: 20 }, chosen(newest, 30), { kind: 'planCleared', carId: carId(0), frame: 40 }];
    expect(finalBasis(START, decisions, EARLIER, 'race')).toEqual(newest);
    expect(finalBasis(null, decisions, EARLIER, 'race')).toEqual(newest);
  });
});
