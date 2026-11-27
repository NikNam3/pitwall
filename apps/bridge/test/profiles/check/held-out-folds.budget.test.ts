// The held-out check's speed target (task CHECKSPEED; plan 2 `:61` "one check --all … budget ≤ 20 min", `:558`; review
// G2 and its resolution "budget for a downstream check … 20 s synthetic"; user rule "fix slowness, not timeouts").
//
// A world sized like the check data (271 distinct stored sessions; a fold per session, leave-session-out): 90 rounds
// of a practice, a qualifying and a race plus one round of one, 20 AI-driven cars in 10 cars, two race-length settings,
// ages over a year. Its chain has the shapes the real chain's time goes to (measured on the check data, 2026-11-27):
// a per-setting kind-1 estimator (`profileTaus` τ grids over every session, as `imperfection.distribution`,
// `incident-rates.*`, `race-hazard.*`), a car estimator and a kind-1 driver estimator reading the track and the car
// (secants in the full run, session values through `levelReads`, as `driver-pace.offset`).
//
// Target: the whole check ≤ 20 s (the plan's synthetic figure for G2). Wall time is allowed here (a budget test, as
// `chain.budget.test.ts`; C2 holds in the chain). Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { ProfileId, RaceLength } from '@pitwall/domain';
import { heldOutChain } from '../../../src/profiles/check/held-out.ts';
import type { ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, entry, laps, toy, toySession, TRACK, type SessionReadValue, type ToyLog, type ToySlot } from '../learn/support.ts';

const BUDGET_MS = 20_000;

const DRIVERS: readonly ProfileId[] = Array.from({ length: 20 }, (_, i) => `driver:ai:${i + 1}`);
const CARS: readonly ProfileId[] = Array.from({ length: 10 }, (_, i) => `car:${i}`);

/** 20 AI-driven slots, two per car, each `perCar` laps around the car's and the driver's pace in round `r`. */
const grid = (r: number, kind: number, perCar: number): ToySlot[] =>
  DRIVERS.map((ai, slot) => ({ ai, car: CARS[slot >> 1] as ProfileId, laps: laps(perCar, 1000 + 2 * (slot >> 1) + (slot % 2) + 3 * Math.sin(r + kind), 3) }));

/** 271 sessions: 90 rounds of three, one round of one. */
function checkData(): ChainSession[] {
  const out: ChainSession[] = [];
  const kinds = ['practice', 'qualifying', 'race'] as const;
  for (let r = 0; r < 90; r += 1) {
    const rl: RaceLength = r % 3 === 0 ? 'short' : 'full';
    kinds.forEach((kind, k) => out.push(toySession({ uid: 10 * r + k, kind, round: `r${r}`, raceLength: rl, daysOld: 4 * (89 - r) + (2 - k), slots: grid(r, k, 12) })));
  }
  out.push(toySession({ uid: 5000, kind: 'race', round: 'one', raceLength: 'full', daysOld: 400, slots: grid(99, 2, 12) }));
  return out;
}

const valueOf = (read: SessionReadValue, profile: ProfileId, key: string): number => {
  const v = read(profile, key);
  return v !== undefined && v.value.known ? v.value.value : 0;
};

function chain() {
  const log: ToyLog = [];
  return {
    estimators: [
      toy({ id: 'toy-pop', key: 'toy.pop', who: 'aiPopulation', log }),
      toy({ id: 'toy-track', key: 'toy.track', who: 'track', log, perSetting: true, discount: 'identity' }),
      toy({ id: 'toy-car', key: 'toy.car', who: 'car', log, discount: 'identity', reads: ['toy-track'], minus: (read) => valueOf(read, TRACK, 'toy.track') - 1000 }),
      toy({
        id: 'toy-pace',
        key: 'toy.pace',
        who: 'driver',
        log,
        reads: ['toy-pop', 'toy-track', 'toy-car'],
        levelReads: ['toy-track'],
        minus: (read) => valueOf(read, TRACK, 'toy.track') - 1000,
      }),
    ],
    entries: [
      entry('toy.pop', 'driver', { estimator: 'toy-pop', holder: AI_POP }),
      entry('toy.track', 'track', { estimator: 'toy-track', kind: 1, conditions: ['raceLength'] }),
      entry('toy.car', 'car', { estimator: 'toy-car' }),
      entry('toy.pace', 'driver', { estimator: 'toy-pace', kind: 1 }),
    ],
  };
}

describe('heldOutChain: speed on a world sized like the check data (CHECKSPEED)', () => {
  it('a leave-session-out check --all over 271 sessions (271 folds) within 20 s', () => {
    const sessions = checkData();
    expect(sessions).toHaveLength(271);
    const start = performance.now();
    const result = heldOutChain(chainInput({ ...chain(), sessions }), 'session');
    const ms = performance.now() - start;
    expect(result.folds).toBe(271);
    for (const id of ['toy-pop', 'toy-track', 'toy-car', 'toy-pace']) expect(result.byEstimator[id]?.n, id).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(BUDGET_MS);
    // vitest's own limit only above the budget, so a miss reports its measured time (the budget is the assertion)
  }, BUDGET_MS + 10_000);
});
