// "A value in a session" (race model Plan 2 M8; math §3, §3.2; R25, R35, R43, R45; review F2): `sessionValue` (a kind-1
// term from its learned value and whole-term variance, widened by its round and session τ, updated by the round's
// observations under the Student-t; θ_target leave-target-out), `rateSessionValue` (a count entry's, on the log-rate),
// `levelScale` (pctLap, log, entry) and `termVariance` (the chain covariance of a term's members).
import { describe, expect, it } from 'vitest';
import type { Observation } from '@pitwall/engine/readers';
import { ALL_ENTRIES } from '../../../src/shared/entries/index.ts';
import { levelScale, rateSessionValue, sessionValue, termVariance, type LevelScale } from '../../../src/shared/refine/index.ts';
import { pv } from '../../../../engine/test/support/profile-values.ts';
import { learned, NU_NORMAL, num, ref } from './support.ts';

const normal = (value: number, variance: number): Observation => ({ kind: 'normal', value, variance, df: 30, sensitivities: {} });
const counts = (events: number, exposure: number): Observation => ({ kind: 'counts', events, exposure, sensitivities: {} });
const ENTRY: LevelScale = { unit: 'entry' };
const entry = (key: string) => {
  const e = ALL_ENTRIES.find((d) => d.key === key);
  if (e === undefined) throw new Error(`no entry ${key}`);
  return e;
};

/** The normal update of `mean ± √var` by `y ± √v`. */
const update = (mean: number, variance: number, y: number, v: number): { mean: number; variance: number } => {
  const g = variance / (variance + v);
  return { mean: mean + g * (y - mean), variance: variance * (1 - g) };
};

describe('sessionValue: math §3\'s worked example (τ_W 210, τ_S 440, practice +600 ± 50, ν 1000)', () => {
  const levels = { tauRound: 210, tauSession: 440, nu: NU_NORMAL, scale: ENTRY };
  const practice = [{ session: 'fp', obs: normal(600, 50 * 50) }];

  it('the next session\'s value: T + 110 ± 479 (the round level +110 ± 190 widened by τ_S)', () => {
    const next = sessionValue(learned(0, 0), 0, levels, practice, 'new');
    expect(num(next)).toBeCloseTo(110.2, 0);
    expect(Math.abs(next.total - 479.2)).toBeLessThan(1);
  });

  it('the practice\'s own value: the round level without it (0 ± 210), widened by τ_S, updated by its own +600 ± 50', () => {
    const own = sessionValue(learned(0, 0), 0, levels, practice, 'fp');
    const e = update(0, 210 ** 2 + 440 ** 2, 600, 2500);
    expect(Math.abs(num(own) - e.mean)).toBeLessThan(1);
    expect(Math.abs(own.total - Math.sqrt(e.variance))).toBeLessThan(0.5);
  });

  it('R25: with ν 4 a basis session 6 τ off moves the round level less than with ν 1000', () => {
    const far = [{ session: 'fp', obs: normal(6 * Math.hypot(210, 440, 50), 2500) }];
    const heavy = sessionValue(learned(0, 0), 0, { ...levels, nu: 4 }, far, 'new');
    const light = sessionValue(learned(0, 0), 0, levels, far, 'new');
    expect(num(heavy)).toBeGreaterThan(0);
    expect(num(heavy)).toBeLessThan(num(light));
  });
});

describe('sessionValue: θ_b uses y_b once', () => {
  it('with two basis sessions θ_b = the leave-b-out round level, widened by τ_S, updated by y_b', () => {
    const levels = { tauRound: 210, tauSession: 440, nu: NU_NORMAL, scale: ENTRY };
    const round = [
      { session: 'b1', obs: normal(300, 2500) },
      { session: 'b2', obs: normal(-200, 3600) },
    ];
    const leaveOut = update(0, 210 ** 2, -200, 3600 + 440 ** 2);
    const e = update(leaveOut.mean, leaveOut.variance + 440 ** 2, 300, 2500);
    const b1 = sessionValue(learned(0, 0), 0, levels, round, 'b1');
    expect(Math.abs(num(b1) - e.mean)).toBeLessThan(1);
    expect(Math.abs(b1.total / Math.sqrt(e.variance) - 1)).toBeLessThan(0.01);
  });
});

describe('sessionValue: the start (R35)', () => {
  it('no basis, no live data: θ_live = the learned value with total² + τ_W² + τ_S² (t predictive sd)', () => {
    const v = sessionValue(learned(1000, 30), 30 ** 2, { tauRound: 20, tauSession: 40, nu: NU_NORMAL, scale: ENTRY }, [], 'live');
    expect(num(v)).toBe(1000);
    expect(Math.abs(v.total / Math.sqrt(30 ** 2 + 20 ** 2 + 40 ** 2) - 1)).toBeLessThan(0.003);
  });

  it('R35: a term whose learned value is wide (lane loss ±4 s) starts wide, and one live observation moves its session value to within 10 % of what it shows', () => {
    const lane = learned(20_000, 4000, { nu: 4 });
    const levels = { tauRound: 300, tauSession: 300, nu: 4, scale: ENTRY };
    const start = sessionValue(lane, 4000 ** 2, levels, [], 'live');
    expect(start.total).toBeGreaterThanOrEqual(4000);
    const moved = sessionValue(lane, 4000 ** 2, levels, [{ session: 'live', obs: normal(17_000, 300 ** 2) }], 'live');
    expect(Math.abs(num(moved) - 17_000)).toBeLessThanOrEqual(0.1 * 3000);
  });
});

describe('levelScale (review F2)', () => {
  it('pctLap for session-levels.base (T in ms, its τs in % of lap), log for a dimensionless levelUnit, the entry\'s own unit otherwise', () => {
    expect(levelScale(entry('session-levels.base'), 100_000)).toEqual({ unit: 'pctLap', baseMs: 100_000 });
    expect(levelScale(entry('fuel.base'), null)).toEqual({ unit: 'log' });
    expect(levelScale(entry('wear-factors.trackCorrection.16'), null)).toEqual({ unit: 'log' });
    expect(levelScale(entry('race-hazard.sc'), null)).toEqual({ unit: 'log' });
    expect(levelScale(entry('pit-loss.laneMs.green'), null)).toEqual({ unit: 'entry' });
    expect(levelScale(entry('driver-pace.offset'), 100_000)).toEqual({ unit: 'entry' });
  });

  it('levelScale pctLap: session-levels.base in ms with τ_W 0.21 % and τ_S 0.44 % of a 100 s T: one basis session at +600 ± 50 ms moves E by +110 ms (math §3 on the stored scale)', () => {
    const scale = levelScale(entry('session-levels.base'), 100_000);
    const next = sessionValue(learned(100_000, 0), 0, { tauRound: 0.0021, tauSession: 0.0044, nu: NU_NORMAL, scale }, [{ session: 'fp', obs: normal(100_600, 2500) }], 'new');
    expect(Math.abs(num(next) - 100_110.2)).toBeLessThan(1);
    expect(Math.abs(next.total - 479.2)).toBeLessThan(1);
  });

  it("levelScale log: a wear factor's level multiplies the factor (the same relative observation moves 1 and 2 by the same factor)", () => {
    const levels = { tauRound: 0.03, tauSession: 0.06, nu: NU_NORMAL, scale: { unit: 'log' } as const };
    const one = sessionValue(learned(1, 0), 0, levels, [{ session: 'fp', obs: normal(1.2, 0.012 ** 2) }], 'new');
    const two = sessionValue(learned(2, 0), 0, levels, [{ session: 'fp', obs: normal(2.4, 0.024 ** 2) }], 'new');
    expect(num(one)).toBeGreaterThan(1);
    expect(num(one)).toBeLessThan(1.2);
    expect(num(two) / num(one)).toBeCloseTo(2, 9);
    expect(two.total / one.total).toBeCloseTo(2, 6);
    // the level on ln: ln 1.2 × τ_W² / (τ_W² + τ_S² + (0.012 / 1.2)²)
    expect(Math.log(num(one))).toBeCloseTo((Math.log(1.2) * 0.03 ** 2) / (0.03 ** 2 + 0.06 ** 2 + 0.01 ** 2), 3);
  });
});

describe('rateSessionValue: a count entry (R43, on the log-rate)', () => {
  const rate = learned(0.01, 0.003);
  const levels = { tauRound: 0.3, tauSession: 0.5, nu: NU_NORMAL };

  it('no observation: the learned rate, wider than learned', () => {
    const v = rateSessionValue(rate, 0.003 ** 2, levels, [], 'new');
    expect(num(v)).toBeCloseTo(0.01, 9);
    expect(v.total).toBeGreaterThan(0.003);
  });

  it('a race with many events moves it up, one with none over a long exposure down; it stays positive', () => {
    const up = rateSessionValue(rate, 0.003 ** 2, levels, [{ session: 'r1', obs: counts(6, 50) }], 'new');
    const down = rateSessionValue(rate, 0.003 ** 2, levels, [{ session: 'r1', obs: counts(0, 400) }], 'new');
    expect(num(up)).toBeGreaterThan(0.01);
    expect(num(down)).toBeLessThan(0.01);
    expect(num(down)).toBeGreaterThan(0);
  });
});

describe('termVariance (R45; by the chain covariance)', () => {
  it('the variance of Σ coef · value: own spreads, and a value\'s sensitivity to another (math §8.1)', () => {
    const a = ref('track:3', 'x.a');
    const b = ref('track:3', 'x.b');
    const read = (s: Record<string, ReturnType<typeof pv>>) => (profile: string, key: string) => s[`${profile}|${key}`];
    const independent = { [a]: pv(0, 3), [b]: pv(0, 4) };
    expect(termVariance([{ ref: a, coef: 1 }, { ref: b, coef: 2 }], read(independent))).toBeCloseTo(9 + 4 * 16, 9);
    // b = 0.5 · a + its own (4): var b 18.25, cov(a, b) 4.5 → var(a + 2b) = 9 + 73 + 18
    const chained = { [a]: pv(0, 3), [b]: pv(0, Math.sqrt(18.25), 4, { sensitivities: { [a]: 0.5 } }) };
    expect(termVariance([{ ref: a, coef: 1 }, { ref: b, coef: 2 }], read(chained))).toBeCloseTo(100, 9);
  });
});
