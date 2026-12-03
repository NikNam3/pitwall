// The held-out check reads each held-out session's own level (task CHECKLEVEL; supervisor ruling 2026-12-01; plan 2
// E10 row; R35, R38, R40; C62a "In a run", C86):
// - a held-out session's `measured` = its `observe(measure(session))` read as `runChain` reads a session it learns
//   from: each `levelReads` entry at that session's own value (`sessionValue`: the fold's learned value updated by the
//   observations of the sessions of that round that started before it and its own (CHECKEARLY, user ruling
//   2026-12-01; ported: the oracle read every session of the round), the fold's τs), every other read at the fold's
//   learned value (else declared); `predicted` stays the fold's learned value. Oracle: a from-scratch `sessionValue` of
//   the held-out session with the fold's values (`held-oracle.ts`; leave session and leave round; the AI stage and the
//   human stage, which reads the AI stage's session values);
// - the planted offsets come back: the downstream toy's held-out value of the session at its own level is the driver's
//   planted offset from that level, not the offset plus the level's step;
// - an estimator without `levelReads` gives the same rows as today's definition, deep equal (every read the fold's);
// - the folds on worker threads: identical at 1 and 3 threads, and equal to the in-process check, in the level world.
// Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue } from '@pitwall/domain';
import { chainOrder } from '@pitwall/engine/readers';
import { heldName, heldOutChain, heldOutChainOnThreads, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import { runChain, sessionName, type ChainInput, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, PERSON, sessionRef, TRACK } from '../learn/support.ts';
import { HI_LEVEL, LEVEL_KEY, levelToys, levelWorld, PLANTED, toys, WARM_KEY, world } from './fold-world.ts';
// the check's definitions, the oracle and the ruling's read (CHECKEARLY: a held session reads its round's earlier sessions)
import { earlierOf, foldRead, LEAVES, oracleLevel, roundOf, rowsWith, rulingRead, unitsOf } from './held-oracle.ts';

/** The level world's chain input: four rounds at ≈ 1000 and round `hi`, whose race alone runs at `HI_LEVEL`. */
const levelInput = (): ChainInput => chainInput({ ...levelToys(), sessions: levelWorld(4) });

/** The held-out session at its own level: round `hi`'s race. */
const HI = heldName(sessionRef(92));

/** `a` equals `b` within a relative tolerance. */
const close = (a: number, b: number, label: string): void => {
  expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
};
const value = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);

// ---------------------------------------------------------------------------------------------------------------------
// 1. A held-out session's level reads are its own session values

describe('heldOutChain: a levelReads estimator reads each held-out session at its own level (CHECKLEVEL; R40, C62a)', () => {
  it('the oracle is the chain\'s own session value: over a run\'s learned values and each round\'s sessions it gives every training session the value runChain gives it', () => {
    const input = levelInput();
    const full = runChain(input);
    for (const s of input.sessions) {
      // a training session reads its whole round (learning unchanged by CHECKEARLY)
      const own = oracleLevel(input, full, roundOf(input.sessions, s), s);
      const chain = full.bySession[sessionName(s.ref)]?.[TRACK]?.[LEVEL_KEY];
      expect(own, sessionName(s.ref)).toBeDefined();
      expect(chain, sessionName(s.ref)).toBeDefined();
      close(value((own as ProfileValue).value), value((chain as ProfileValue).value), `${sessionName(s.ref)} session value`);
    }
  });

  for (const leave of LEAVES) {
    it(`the premise: the held-out session at its own level has a session value far from the fold's track value (leave ${leave})`, () => {
      const input = levelInput();
      const { once, units } = unitsOf(input, leave);
      const [, members] = units.find(([, ms]) => ms.some((s) => heldName(s.ref) === HI)) as [string, ChainSession[]];
      const fold = runChain({ ...input, sessions: once.filter((s) => !members.includes(s)) });
      const m = members.find((s) => heldName(s.ref) === HI) as ChainSession;
      // round hi's race started after its practice: it reads both (CHECKEARLY; ported from every session of the round, the same here)
      const own = oracleLevel(input, fold, earlierOf(once, m), m);
      // the fold's track value sits at the other sessions' level, the session's own value at its own
      expect(Math.abs(value((fold.values[TRACK]?.[LEVEL_KEY] as ProfileValue).value) - 1000)).toBeLessThan(10);
      expect(Math.abs(value((own as ProfileValue).value) - HI_LEVEL)).toBeLessThan(5);
    });

    it(`the downstream estimator's measured values equal observe read at each held-out session's own level, the from-scratch sessionValue with the fold's values (leave ${leave})`, () => {
      const input = levelInput();
      const want = rowsWith(input, leave, rulingRead(input)).get('toy-warm') ?? [];
      const got = heldOutChain(input, leave).byEstimator['toy-warm']?.perHeldOut ?? [];
      expect(got.length, 'toy-warm: rows').toBe(want.length);
      expect(want.length).toBeGreaterThan(0);
      expect(want.every((r) => r.key === WARM_KEY)).toBe(true);
      // both stages: the AI drivers' rows and the person's (the human stage reads the AI stage's session values)
      expect(want.some((r) => r.held === (leave === 'session' ? HI : 'hi') && r.profile === PERSON)).toBe(true);
      got.forEach((r, i) => {
        const w = want[i] as HeldOutRow;
        expect([r.held, r.profile, r.key, r.role], `row ${i}`).toEqual([w.held, w.profile, w.key, w.role]);
        close(value(r.measured), value(w.measured), `${w.held} ${w.profile} measured`);
        // predicted stays the fold's learned value
        close(value(r.predicted.value), value(w.predicted.value), `${w.held} ${w.profile} predicted`);
        close(r.predicted.total, w.predicted.total, `${w.held} ${w.profile} total`);
        expect(r.z.known, `${w.held} ${w.profile} z known`).toBe(w.z.known);
        if (r.z.known && w.z.known) close(r.z.value, w.z.value, `${w.held} ${w.profile} z`);
      });
    });

    it(`the planted offsets come back: the session at its own level gives each driver its offset from that level, not the level's step on top (leave ${leave})`, () => {
      const rows = heldOutChain(levelInput(), leave).byEstimator['toy-warm']?.perHeldOut ?? [];
      const held = leave === 'session' ? HI : 'hi';
      const planted = new Map<ProfileId, number>([...AI.map((p, i) => [p, PLANTED.ai[i] as number] as const), [PERSON, PLANTED.person]]);
      // round hi's race (and, in leave round, its practice): each driver's row
      const mine = rows.filter((r) => r.held === held);
      expect(mine.length).toBeGreaterThanOrEqual(planted.size);
      for (const r of mine) {
        const want = planted.get(r.profile);
        if (want === undefined) continue;
        // a few ms: the laps' wobble (± 2) and the level's shrinkage, far below the level's 100 ms step
        expect(Math.abs(value(r.measured) - want), `${r.profile} measured ${value(r.measured)} vs planted ${want}`).toBeLessThan(5);
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. An estimator without levelReads: the same rows as today

describe('heldOutChain: an estimator without levelReads gives the same rows as today (CHECKLEVEL)', () => {
  const worlds = [
    { label: 'the level world', input: levelInput },
    { label: 'the oracle world with a downstream read', input: () => chainInput({ ...toys({ withReads: true }), sessions: world(4, 2, { person: true }) }) },
  ];
  for (const w of worlds) {
    for (const leave of LEAVES) {
      it(`its rows deep-equal today's definition, every read the fold's learned value (${w.label}, leave ${leave})`, () => {
        const input = w.input();
        const today = rowsWith(input, leave, (_e, fold) => foldRead(input, fold));
        const result = heldOutChain(input, leave);
        const plain = chainOrder(input.estimators).filter((e) => (e.levelReads ?? []).length === 0);
        expect(plain.length).toBeGreaterThan(0);
        for (const e of plain) expect(result.byEstimator[e.id]?.perHeldOut, e.id).toEqual(today.get(e.id));
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. The folds on worker threads, in the level world

/** The module a fold worker imports: the fold world (`chainWork`, its `level` toys). */
const FOLD_WORLD = new URL('./fold-world.ts', import.meta.url).href;

/** `x` without any learning date (`learnedAt`). */
function withoutDates(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutDates);
  if (x === null || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'learnedAt').map(([k, v]) => [k, withoutDates(v)]));
}

describe('heldOutChainOnThreads in the level world (CHECKLEVEL; CHECKSPEED thread invariance)', () => {
  for (const leave of LEAVES) {
    it(`the result at 1 and 3 threads is identical and equals the in-process check's (leave ${leave})`, async () => {
      const sessions = levelWorld(4);
      const work = { moduleHref: FOLD_WORLD, args: { withReads: false, level: true } };
      const one = await heldOutChainOnThreads({ work, sessions, leave, threads: 1 });
      const three = await heldOutChainOnThreads({ work, sessions, leave, threads: 3 });
      expect(withoutDates(three)).toEqual(withoutDates(one));
      expect(withoutDates(three)).toEqual(withoutDates(heldOutChain(chainInput({ ...levelToys(), sessions }), leave)));
    });
  }
});
