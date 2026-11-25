// The chain runner's speed targets (race model Plan 2 Task M7a; R37): fitting everything over 30 synthetic sessions with
// five estimators, and a leave-round-out `check --all` over 30 sessions in 12 rounds, each within 40 s. Synthetic
// sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { RaceLength } from '@pitwall/domain';
import { heldOutChain } from '../../../src/profiles/check/held-out.ts';
import { runChain } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, entry, field, TRACK, toy, toySession, type ToyLog } from './support.ts';

const BUDGET_MS = 40_000;

/** Five estimators: the AI population, the track (kind 1, per setting), the car, the tyre, and the driver reading them all (kind 1). */
function five(log: ToyLog) {
  return {
    estimators: [
      toy({ id: 'toy-pop', key: 'toy.pop', who: 'aiPopulation', log }),
      toy({ id: 'toy-track', key: 'toy.track', who: 'track', log, perSetting: true }),
      toy({ id: 'toy-car', key: 'toy.car', who: 'car', log, reads: ['toy-track'] }),
      toy({ id: 'toy-tyre', key: 'toy.tyre', who: 'tyre', log, reads: ['toy-track'] }),
      toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, reads: ['toy-pop', 'toy-track', 'toy-car', 'toy-tyre'], levelReads: ['toy-track'] }),
    ],
    entries: [
      entry('toy.pop', 'driver', { estimator: 'toy-pop', holder: AI_POP }),
      entry('toy.track', 'track', { estimator: 'toy-track', kind: 1, conditions: ['raceLength'] }),
      entry('toy.car', 'car', { estimator: 'toy-car' }),
      entry('toy.tyre', 'tyre', { estimator: 'toy-tyre' }),
      entry('toy.pace', 'driver', { estimator: 'toy-pace', kind: 1 }),
    ],
  };
}

/** 30 sessions in 12 rounds (practice, qualifying and race in six, practice and race in six), a person in every one. */
function sessions() {
  const kinds = (r: number) => (r < 6 ? (['practice', 'qualifying', 'race'] as const) : (['practice', 'race'] as const));
  return Array.from({ length: 12 }, (_, r) => r).flatMap((r) => {
    const rl: RaceLength = r % 3 === 0 ? 'short' : 'full';
    return kinds(r).map((kind, k) =>
      toySession({ uid: 100 * r + k, kind, round: `r${r}`, raceLength: rl, daysOld: 10 * (11 - r), slots: field({ perCar: 30, base: 1000 + 5 * r, person: 1050 + 5 * r }) }),
    );
  });
}

describe('runChain: speed (R37)', () => {
  it('fits everything over 30 synthetic sessions and five estimators within 40 s', () => {
    const all = sessions();
    expect(all).toHaveLength(30);
    const start = performance.now();
    const result = runChain(chainInput({ ...five([]), sessions: all }));
    const ms = performance.now() - start;
    expect(result.values[TRACK]?.['toy.track']).toBeDefined();
    expect(ms).toBeLessThanOrEqual(BUDGET_MS);
  });

  it('a leave-round-out check --all over 30 sessions in 12 rounds within 40 s', () => {
    const start = performance.now();
    const result = heldOutChain(chainInput({ ...five([]), sessions: sessions() }), 'round');
    const ms = performance.now() - start;
    expect(result.folds).toBe(12);
    expect(ms).toBeLessThanOrEqual(BUDGET_MS);
  });
});
