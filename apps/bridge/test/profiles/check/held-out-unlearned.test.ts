// A held session's value of a profile with nothing learned starts from its resolved value (task SESSIONVALUE; C62a "In
// a run": the run-snapshot value, resolved: override, else learned, else declared default, updated by `observe` of the
// round's basis sessions and of this session; C86: no data = the parent ± its spread; R35, R40; CHECKEARLY):
// - a track whose only sessions are the held round (leave round): the fold learns no value of it, yet each held
//   session's own value of its level is the from-scratch `sessionValue` of the declared default ± its spread, updated
//   by the observations of its round's sessions before it and its own (oracle, `unlearned-world.ts`), and recovers the
//   planted level within its spread;
// - the downstream toy (`levelReads`) measures each driver's planted offset from that level, not the offset shifted by
//   (declared − planted);
// - with a learned value present (leave session on the same track; any round of the learned track) unchanged: the
//   oracle over the fold's learned value (a regression guard).
// Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue } from '@pitwall/domain';
import { heldName, heldOutChain } from '../../../src/profiles/check/held-out.ts';
import { runChain, type ChainResult, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI, PERSON, sessionRef } from '../learn/support.ts';
import { PLANTED } from './fold-world.ts';
import { earlierOf, unitsOf } from './held-oracle.ts';
import { BASE_KEY, DECLARED, LEARNED_TRACK, oracleAt, SOLO_LEVEL, SOLO_NARROW_TAU, SOLO_ROUND, SOLO_TRACK, SOLO_UIDS, unlearnedInput, WARM_KEY } from './unlearned-world.ts';

const SOLO = [heldName(sessionRef(SOLO_UIDS.practice)), heldName(sessionRef(SOLO_UIDS.race))];

const close = (a: number, b: number, label: string): void => {
  expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
};
const value = (k: { known: boolean; value?: number } | undefined): number => (k !== undefined && k.known ? (k.value as number) : Number.NaN);

/** A fold as the check runs it: the chain on every session but the unit's, the unit's sessions held, ties by the listing. */
function foldOf(leave: 'session' | 'round', name: string): { fold: ChainResult; members: ChainSession[]; once: ChainSession[] } {
  const input = unlearnedInput();
  const { once, units } = unitsOf(input, leave);
  const [, members] = units.find(([, ms]) => ms.some((s) => heldName(s.ref) === name)) as [string, ChainSession[]];
  const fold = runChain({ ...input, sessions: once.filter((s) => !members.includes(s)) }, { held: members, listing: once });
  return { fold, members, once };
}

/** The held session's own value of `track`'s level: the AI stage's (the stage the oracle observes). */
const heldLevel = (fold: ChainResult, name: string, track: ProfileId): ProfileValue | undefined => fold.held?.ai['toy-base']?.[name]?.[track]?.[BASE_KEY];

// ---------------------------------------------------------------------------------------------------------------------
// 1. Nothing learned: the held session value starts from the declared default ± its spread

describe('runChain with held sessions: a profile with nothing learned starts from its resolved value (SESSIONVALUE; C62a "In a run", C86)', () => {
  it('the premise: holding round solo, the fold learns no value of its track', () => {
    const { fold } = foldOf('round', SOLO[0] as string);
    expect(fold.values[SOLO_TRACK]?.[BASE_KEY]).toBeUndefined();
    expect(fold.values[LEARNED_TRACK]?.[BASE_KEY]).toBeDefined();
  });

  for (const name of SOLO) {
    it(`held ${name}: its value of the solo track = sessionValue of the declared default over its round's earlier sessions and itself`, () => {
      const input = unlearnedInput();
      const { fold, once } = foldOf('round', name);
      const m = once.find((s) => heldName(s.ref) === name) as ChainSession;
      const want = oracleAt(input, fold, earlierOf(once, m), m, SOLO_TRACK);
      const got = heldLevel(fold, name, SOLO_TRACK);
      expect(want, `${name} oracle`).toBeDefined();
      expect(got, `${name} held value`).toBeDefined();
      close(value(got?.value), value(want?.value), `${name} held session value`);
      close(got?.total as number, want?.total as number, `${name} held session total`);
    });

    it(`held ${name}: the solo track's held value recovers its planted level within its spread, not the declared default`, () => {
      const { fold } = foldOf('round', name);
      const got = heldLevel(fold, name, SOLO_TRACK);
      expect(got, `${name} held value`).toBeDefined();
      const v = value(got?.value);
      const sd = got?.total as number;
      expect(sd, `${name} spread`).toBeLessThan((DECLARED.value - SOLO_LEVEL) / 10);
      expect(Math.abs(v - SOLO_LEVEL), `${name}: ${v} ± ${sd} vs planted ${SOLO_LEVEL}`).toBeLessThanOrEqual(3 * sd);
    });
  }

  it('heldOutChain (leave round): the downstream toy measures each driver\'s planted offset in round solo, not one shifted by declared − planted', () => {
    const rows = (heldOutChain(unlearnedInput(), 'round').byEstimator['toy-warm']?.perHeldOut ?? []).filter((r) => r.held === SOLO_ROUND && r.key === WARM_KEY);
    const planted = new Map<ProfileId, number>([...AI.map((p, i) => [p, PLANTED.ai[i] as number] as const), [PERSON, PLANTED.person]]);
    // a row per driver per session of the round (its practice and its race)
    expect(rows.map((r) => r.profile).sort()).toEqual([...planted.keys(), ...planted.keys()].sort());
    for (const r of rows) {
      const want = planted.get(r.profile) as number;
      // the laps' wobble is ± 2: the measured offset sits within a few ms of the planted one
      expect(Math.abs(value(r.measured) - want), `${r.profile}: measured ${value(r.measured)} vs planted ${want}`).toBeLessThan(5);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 1b. R85 (FIXRUN5 lane CHECK; run5 revision §3, §5; C86): a profile without data outside the held-out unit has a value
// all the same (its parent ± its spread; for the root toy its declared default), so it gets rows, scored like any
// other (plan-2 ruling Q3 a, "no row, counted in skipped", void). The solo track's level τs planted narrow
// (`SOLO_NARROW_TAU`), so its D1 predictive is narrow and the unlearned track shows as an outlier (supervisor ruling,
// FIXRUN5 fix round 3: with the declared τs the predictive is wide, its PIT not low).

describe('heldOutChain (leave round): the solo track, with no data outside its round, gets rows from its parent ± its spread (R85)', () => {
  const result = heldOutChain(unlearnedInput({ soloTaus: SOLO_NARROW_TAU }), 'round');
  const base = result.byEstimator['toy-base'];
  const solo = (base?.perHeldOut ?? []).filter((r) => r.held === SOLO_ROUND && r.profile === SOLO_TRACK && r.key === BASE_KEY);

  it('a row per session of round solo (its practice and its race), none skipped', () => {
    expect(solo).toHaveLength(2);
    expect(base?.skipped).toBe(0);
  });

  it("each row's prediction: the new session's start from the declared default (the root's parent), its spread at least the default's", () => {
    expect(solo.length).toBeGreaterThan(0);
    for (const r of solo) {
      expect(value(r.predicted.value), r.held).toBeCloseTo(DECLARED.value, 6);
      expect(r.predicted.total).toBeGreaterThanOrEqual(DECLARED.spread);
      expect(r.pit?.known, 'pit known').toBe(true);
      // the planted level lies far below the declared default: low in its predictive
      expect(value(r.pit as { known: boolean; value?: number })).toBeLessThan(0.1);
    }
  });

  it("the round's rows are scored like any other: counted in n", () => {
    expect(base?.n).toBe((base?.perHeldOut ?? []).filter((r) => r.z.known).length);
    expect(base?.n).toBeGreaterThanOrEqual(solo.length);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. A learned value present: unchanged

describe('runChain with held sessions: a profile with a learned value starts from it, as before (SESSIONVALUE regression guard)', () => {
  for (const name of SOLO) {
    it(`leave session, held ${name}: the fold learns the solo track from the round's other session; the held value = the oracle over that learned value`, () => {
      const input = unlearnedInput();
      const { fold, once } = foldOf('session', name);
      expect(fold.values[SOLO_TRACK]?.[BASE_KEY], 'learned from the other session').toBeDefined();
      const m = once.find((s) => heldName(s.ref) === name) as ChainSession;
      const want = oracleAt(input, fold, earlierOf(once, m), m, SOLO_TRACK);
      const got = heldLevel(fold, name, SOLO_TRACK);
      expect(got, `${name} held value`).toBeDefined();
      close(value(got?.value), value(want?.value), `${name} held session value`);
      close(got?.total as number, want?.total as number, `${name} held session total`);
    });
  }

  it('leave round, every round of the learned track: the held values = the oracle over the fold\'s learned value', () => {
    const input = unlearnedInput();
    const { once, units } = unitsOf(input, 'round');
    for (const [round, members] of units) {
      if (round === SOLO_ROUND) continue;
      const fold = runChain({ ...input, sessions: once.filter((s) => !members.includes(s)) }, { held: members, listing: once });
      for (const m of members) {
        const name = heldName(m.ref);
        const want = oracleAt(input, fold, earlierOf(once, m), m, LEARNED_TRACK);
        const got = heldLevel(fold, name, LEARNED_TRACK);
        expect(got, `${name} held value`).toBeDefined();
        close(value(got?.value), value(want?.value), `${name} held session value`);
      }
    }
  });
});
