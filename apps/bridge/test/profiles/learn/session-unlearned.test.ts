// Learning's session values of a profile with nothing learned start from its resolved value (task SESSIONVALUE; C62a
// "In a run", C86: no data = the parent ± its spread; R35, R40): `runChain` without held sessions, the solo track's
// every session excluded from its learning (C62a: per profile, sessions it excludes), so the run learns no value of it;
// each training session of round solo still gets its own value of the solo track's level, the from-scratch
// `sessionValue` of the declared default ± its spread over its whole round (learning keeps the whole round,
// CHECKEARLY), recovering the planted level; the downstream toy reading it (`levelReads`) learns each AI driver's planted
// offset, not one pulled by the solo laps against the declared default. With nothing excluded, unchanged (the oracle
// over the learned value). Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { ProfileId } from '@pitwall/domain';
import { runChain, sessionName, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { PLANTED } from '../check/fold-world.ts';
import { roundOf } from '../check/held-oracle.ts';
import { BASE_KEY, DECLARED, oracleAt, SOLO_LEVEL, SOLO_ROUND, SOLO_TRACK, unlearnedInput, WARM_KEY } from '../check/unlearned-world.ts';
import { AI } from './support.ts';

const close = (a: number, b: number, label: string): void => {
  expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
};
const value = (k: { known: boolean; value?: number } | undefined): number => (k !== undefined && k.known ? (k.value as number) : Number.NaN);

/** Learning with the solo track's sessions excluded from the solo track's own learning only. */
const excludedInput = () => unlearnedInput({ excluded: (profile: ProfileId) => profile === SOLO_TRACK });
const soloOf = (sessions: readonly ChainSession[]): ChainSession[] => sessions.filter((s) => s.round === SOLO_ROUND);

describe('runChain (learning): a training session of a profile with nothing learned starts from its resolved value (SESSIONVALUE; C62a, C86)', () => {
  it('the premise: the run learns no value of the solo track', () => {
    const run = runChain(excludedInput());
    expect(run.values[SOLO_TRACK]?.[BASE_KEY]).toBeUndefined();
  });

  it('each session of round solo: its value of the solo track = sessionValue of the declared default over its whole round, and recovers the planted level', () => {
    const input = excludedInput();
    const run = runChain(input);
    for (const s of soloOf(input.sessions)) {
      const name = sessionName(s.ref);
      const want = oracleAt(input, run, roundOf(input.sessions, s), s, SOLO_TRACK);
      const got = run.bySession[name]?.[SOLO_TRACK]?.[BASE_KEY];
      expect(want, `${name} oracle`).toBeDefined();
      expect(got, `${name} session value`).toBeDefined();
      close(value(got?.value), value(want?.value), `${name} session value`);
      close(got?.total as number, want?.total as number, `${name} session total`);
      const sd = got?.total as number;
      expect(sd, `${name} spread`).toBeLessThan((DECLARED.value - SOLO_LEVEL) / 10);
      expect(Math.abs(value(got?.value) - SOLO_LEVEL), `${name}: ${value(got?.value)} ± ${sd}`).toBeLessThanOrEqual(3 * sd);
    }
  });

  it('the downstream toy learns each AI driver\'s planted offset: the solo laps read at their own session values, not the declared default', () => {
    const run = runChain(excludedInput());
    AI.forEach((p, i) => {
      const v = run.values[p]?.[WARM_KEY];
      const want = PLANTED.ai[i] as number;
      expect(v, p).toBeDefined();
      // the laps' wobble is ± 2: within a few ms of the planted offset (the solo laps against 2000 would pull it ≈ 100 ms)
      expect(Math.abs(value(v?.value) - want), `${p}: ${value(v?.value)} vs planted ${want}`).toBeLessThan(5);
    });
  });
});

describe('runChain (learning): with a learned value, unchanged (SESSIONVALUE regression guard)', () => {
  it('nothing excluded: each session of round solo = the oracle over the solo track\'s learned value', () => {
    const input = unlearnedInput();
    const run = runChain(input);
    expect(run.values[SOLO_TRACK]?.[BASE_KEY]).toBeDefined();
    for (const s of soloOf(input.sessions)) {
      const name = sessionName(s.ref);
      const want = oracleAt(input, run, roundOf(input.sessions, s), s, SOLO_TRACK);
      const got = run.bySession[name]?.[SOLO_TRACK]?.[BASE_KEY];
      expect(got, name).toBeDefined();
      close(value(got?.value), value(want?.value), `${name} session value`);
    }
  });
});
