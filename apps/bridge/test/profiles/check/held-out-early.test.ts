// A held-out session's own values read only the sessions before it (task CHECKEARLY; user ruling 2026-12-01; R35, R40;
// C43, C62 basis, C62a "In a run", C86): for a held session only (the held-out check and the closure check), the round
// observations that update its session value are those of its round's sessions that started before it (training or
// held; an earlier `slice.startedAt`, at an equal one the stored order: listed earlier in the check's input), plus its
// own. Learning (every training session's value, every fit) keeps the whole round.
// - a round of practice → qualifying → race at 1000, 1050, 1100 (listed race, practice, qualifying): the held practice's
//   session value ignores the later sessions, the held race reads the practice and the qualifying (oracle: the
//   from-scratch `sessionValue` over the earlier sessions and the held one, `held-oracle.ts`), for both checks' runs
//   (`RunOptions.held`, with and without `heldEvery`) and the held-out check's rows (leave session and leave round);
// - a tie in start time: the session listed earlier in the check's input counts as before;
// - learning unchanged: `runChain` without `held` gives today's results (snapshot taken before the change), and every
//   training session's value still reads its whole round.
// Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { ProfileValue } from '@pitwall/domain';
import { heldName, heldOutChain, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import { heldValueOf, runChain, sessionName, type ChainInput, type ChainResult, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { sessionRef, TRACK } from '../learn/support.ts';
import { LEVEL_KEY } from './fold-world.ts';
import { earlierOf, earlyInput, LEAVES, oracleLevel, PQR, roundOf, rowsWith, rulingRead, unitsOf } from './held-oracle.ts';

const PRACTICE = heldName(sessionRef(81));
const QUALIFYING = heldName(sessionRef(82));
const RACE = heldName(sessionRef(83));
const TIE_PRACTICE = heldName(sessionRef(71));
const TIE_RACE = heldName(sessionRef(72));

const close = (a: number, b: number, label: string): void => {
  expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
};
const value = (k: { known: boolean; value?: number } | undefined): number => (k !== undefined && k.known ? (k.value as number) : Number.NaN);
const byName = (xs: readonly ChainSession[], name: string): ChainSession => xs.find((s) => heldName(s.ref) === name) as ChainSession;
const names = (xs: readonly ChainSession[]): string[] => xs.map((s) => heldName(s.ref)).sort();

/** `x` without any learning date (`learnedAt`). */
function withoutDates(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutDates);
  if (x === null || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'learnedAt').map(([k, v]) => [k, withoutDates(v)]));
}

/** A fold as the checks run it: the chain on every session but the unit's, the unit's sessions held. */
function foldOf(input: ChainInput, leave: 'session' | 'round', name: string, heldEvery: boolean): { fold: ChainResult; members: ChainSession[]; once: ChainSession[] } {
  const { once, units } = unitsOf(input, leave);
  const [, members] = units.find(([, ms]) => ms.some((s) => heldName(s.ref) === name)) as [string, ChainSession[]];
  const fold = runChain({ ...input, sessions: once.filter((s) => !members.includes(s)) }, { held: members, ...(heldEvery && { heldEvery: true }) });
  return { fold, members, once };
}

/** The held session's own value of the level toy's track value: the AI stage's (the stage the oracle observes). */
const heldLevel = (fold: ChainResult, name: string): ProfileValue | undefined => fold.held?.ai['toy-base']?.[name]?.[TRACK]?.[LEVEL_KEY];

// ---------------------------------------------------------------------------------------------------------------------
// The definition

describe('earlierOf: the sessions a held session reads (CHECKEARLY)', () => {
  it('by start time, whatever the listing: the practice reads itself, the qualifying the practice, the race all three', () => {
    const { once } = unitsOf(earlyInput(), 'session');
    expect(names(earlierOf(once, byName(once, PRACTICE)))).toEqual([PRACTICE]);
    expect(names(earlierOf(once, byName(once, QUALIFYING)))).toEqual([PRACTICE, QUALIFYING].sort());
    expect(names(earlierOf(once, byName(once, RACE)))).toEqual([PRACTICE, QUALIFYING, RACE].sort());
  });

  it('at an equal start time the session listed earlier counts as before', () => {
    const { once } = unitsOf(earlyInput({ tie: true }), 'session');
    expect(byName(once, TIE_PRACTICE).slice.startedAt).toBe(byName(once, TIE_RACE).slice.startedAt);
    expect(names(earlierOf(once, byName(once, TIE_PRACTICE)))).toEqual([TIE_PRACTICE]);
    expect(names(earlierOf(once, byName(once, TIE_RACE)))).toEqual([TIE_PRACTICE, TIE_RACE].sort());
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 1. A held session's own value reads only the sessions before it

describe('runChain with held sessions: a held session value reads its round\'s earlier sessions and itself (CHECKEARLY; C62a "In a run")', () => {
  for (const leave of LEAVES) {
    it(`the premise: the held practice's value over its whole round sits well above its value over itself alone (leave ${leave})`, () => {
      const input = earlyInput();
      const { fold, once } = foldOf(input, leave, PRACTICE, false);
      const m = byName(once, PRACTICE);
      const early = value(oracleLevel(input, fold, earlierOf(once, m), m)?.value);
      const whole = value(oracleLevel(input, fold, roundOf(once, m), m)?.value);
      // the thin practice alone follows its own laps; the qualifying (+5) and the race (+10), through the narrow session
      // level, pull the whole round's value up toward theirs
      expect(whole - early, `whole ${whole} vs early ${early}`).toBeGreaterThan(5);
      expect(whole, `whole ${whole}`).toBeLessThan(PQR.race);
    });

    for (const heldEvery of [false, true]) {
      const check = heldEvery ? 'the closure check (heldEvery)' : 'the held-out check';
      it(`each held session of round pqr: its value = the from-scratch sessionValue over its round's earlier sessions and itself (${check}, leave ${leave})`, () => {
        const input = earlyInput();
        for (const name of [PRACTICE, QUALIFYING, RACE]) {
          const { fold, once } = foldOf(input, leave, name, heldEvery);
          const m = byName(once, name);
          const want = oracleLevel(input, fold, earlierOf(once, m), m);
          const got = heldLevel(fold, name);
          expect(want, `${name} oracle`).toBeDefined();
          expect(got, `${name} held value`).toBeDefined();
          close(value(got?.value), value(want?.value), `${name} held session value`);
          close(got?.total as number, want?.total as number, `${name} held session total`);
          if (heldEvery) close(value(heldValueOf(fold, name, TRACK, LEVEL_KEY)?.value), value(want?.value), `${name} heldValueOf`);
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The held-out check's rows

describe('heldOutChain: the downstream reads each held session at its value over the sessions before it (CHECKEARLY)', () => {
  const worlds = [
    { label: 'the early world', tie: false },
    { label: 'the early world with a tie in start time', tie: true },
  ];
  for (const w of worlds) {
    for (const leave of LEAVES) {
      it(`toy-warm's rows = observe read at each held session's own value over its earlier sessions (${w.label}, leave ${leave})`, () => {
        const input = earlyInput({ tie: w.tie });
        const want = rowsWith(input, leave, rulingRead(input)).get('toy-warm') ?? [];
        const got = heldOutChain(input, leave).byEstimator['toy-warm']?.perHeldOut ?? [];
        expect(want.length).toBeGreaterThan(0);
        expect(got.length, 'toy-warm: rows').toBe(want.length);
        got.forEach((r, i) => {
          const x = want[i] as HeldOutRow;
          expect([r.held, r.profile, r.key, r.role], `row ${i}`).toEqual([x.held, x.profile, x.key, x.role]);
          close(value(r.measured), value(x.measured), `${x.held} ${x.profile} measured`);
          close(value(r.predicted.value), value(x.predicted.value), `${x.held} ${x.profile} predicted`);
        });
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Learning unchanged

describe('runChain without held: learning keeps the whole round (CHECKEARLY)', () => {
  it("its results deep-equal today's (the snapshot taken before the change, learning dates aside)", () => {
    const r = runChain(earlyInput({ tie: true }));
    expect(withoutDates({ values: r.values, bySession: r.bySession, noData: r.noData })).toMatchSnapshot();
  });

  it('every training session\'s value is the from-scratch sessionValue over its whole round, later sessions included', () => {
    const input = earlyInput({ tie: true });
    const full = runChain(input);
    for (const s of input.sessions) {
      const own = oracleLevel(input, full, roundOf(input.sessions, s), s);
      const chain = full.bySession[sessionName(s.ref)]?.[TRACK]?.[LEVEL_KEY];
      expect(own, sessionName(s.ref)).toBeDefined();
      close(value(chain?.value), value(own?.value), `${sessionName(s.ref)} session value`);
    }
  });

  it('holding sessions changes no learned value and no training session\'s value', () => {
    const input = earlyInput();
    const { once, units } = unitsOf(input, 'round');
    const members = (units.find(([round]) => round === 'pqr') as [string, ChainSession[]])[1];
    const training = once.filter((s) => !members.includes(s));
    const plain = runChain({ ...input, sessions: training });
    for (const heldEvery of [false, true]) {
      const held = runChain({ ...input, sessions: training }, { held: members, heldEvery });
      expect(withoutDates(held.values)).toEqual(withoutDates(plain.values));
      expect(withoutDates(held.bySession)).toEqual(withoutDates(plain.bySession));
    }
  });
});
