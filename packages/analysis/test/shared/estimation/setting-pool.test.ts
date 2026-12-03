// Values per race-length setting (R68, R74; reviews K2, L5, M2, M7, N3): each setting's value pulled toward the pooled
// value under `raceLengthBetween`; the parent enters once, on the pooled value.
import type { RaceLength } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { raceLengthBetween, settingPool, settingPoolBlock, settingPoolRate, shrink } from '../../../src/shared/estimation/index.ts';
import { seeded, tDeviate } from './support.ts';

/** ν so large the deviations are normal. */
const NORMAL = 1000;
const WIDE = { mean: 0, sd: 100 };

type M2 = [[number, number], [number, number]];
const inv2 = (m: M2): M2 => {
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0];
  return [
    [m[1][1] / det, -m[0][1] / det],
    [-m[1][0] / det, m[0][0] / det],
  ];
};
const add2 = (a: M2, b: M2): M2 => [
  [a[0][0] + b[0][0], a[0][1] + b[0][1]],
  [a[1][0] + b[1][0], a[1][1] + b[1][1]],
];
const mul2v = (m: M2, v: readonly [number, number]): [number, number] => [m[0][0] * v[0] + m[0][1] * v[1], m[1][0] * v[0] + m[1][1] * v[1]];

describe('settingPool', () => {
  it('settingPool: one short race leaves the short value at the pooled', () => {
    const r = settingPool(
      [
        { rl: 'medium', value: 1.0, se: 0.02 },
        { rl: 'short', value: 1.2, se: 0.2 },
      ],
      WIDE,
      0.05,
      4,
    );
    expect(Math.abs(r.bySetting.short.value - r.pooled.value)).toBeLessThan(0.1 * 0.2);
  });

  it('settingPool: 20 planted 50 % above split it', () => {
    const r = settingPool(
      [
        { rl: 'medium', value: 1.0, se: 0.02 },
        { rl: 'short', value: 1.5, se: 0.2 / Math.sqrt(20) },
      ],
      WIDE,
      0.1,
      4,
    );
    expect(r.bySetting.short.value).toBeGreaterThan(1.35);
    expect(r.bySetting.medium.value).toBeLessThan(1.1);
  });

  it('the pooled value counts each session once (review K2)', () => {
    const groups = [
      { rl: 'medium' as const, value: 1.0, se: 0.05 },
      { rl: 'short' as const, value: 1.3, se: 0.1 },
      { rl: 'full' as const, value: 0.9, se: 0.2 },
    ];
    const prior = { mean: 1.1, sd: 0.3 };
    const between = 0.1;
    const r = settingPool(groups, prior, between, NORMAL);
    // every group's data-only likelihood once, the parent once
    let precision = 1 / (prior.sd * prior.sd);
    let weighted = prior.mean * precision;
    for (const g of groups) {
      const w = 1 / (g.se * g.se + between * between);
      precision += w;
      weighted += g.value * w;
    }
    expect(r.pooled.value).toBeCloseTo(weighted / precision, 3);
    expect(r.pooled.sd).toBeCloseTo(1 / Math.sqrt(precision), 3);
  });

  it('one setting with data: the pooled value is that group\'s estimate with the prior counted once (review L5)', () => {
    const prior = { mean: 8, sd: 1 };
    const between = 0.3;
    const r = settingPool([{ rl: 'medium', value: 10, se: 0.5 }], prior, between, NORMAL);
    const pooled = shrink(10, Math.hypot(0.5, between), prior.mean, prior.sd);
    expect(r.pooled.value).toBeCloseTo(pooled.value, 3);
    expect(r.pooled.sd).toBeCloseTo(pooled.spread, 3);
    const own = shrink(10, 0.5, prior.mean, Math.hypot(prior.sd, between));
    expect(r.bySetting.medium.value).toBeCloseTo(own.value, 3);
    expect(r.bySetting.medium.sd).toBeCloseTo(own.spread, 3);
  });
});

describe('settingPoolRate', () => {
  const tight = { round: 0.01, session: 0.01 };

  it('settingPoolRate: zero SC periods in a setting gives a finite value (review L5)', () => {
    const r = settingPoolRate(
      [
        { rl: 'medium', sessions: Array.from({ length: 10 }, () => ({ events: 2, exposure: 50, weight: 1 })), tau: tight },
        { rl: 'short', sessions: [{ events: 0, exposure: 30, weight: 1 }], tau: tight },
      ],
      { logMean: Math.log(0.03), logSd: 1 },
      0.3,
      4,
    );
    expect(Number.isFinite(r.bySetting.short.logMean)).toBe(true);
    expect(Number.isFinite(r.bySetting.short.logSd)).toBe(true);
    expect(r.bySetting.short.logMean).toBeLessThan(r.pooled.logMean);
  });

  it('settingPoolRate: two settings with the same planted rate but different session τs do not look different (review M7)', () => {
    const steady = Array.from({ length: 10 }, () => ({ events: 10, exposure: 100, weight: 1 }));
    const swinging = Array.from({ length: 10 }, (_, i) => ({ events: i % 2 === 0 ? 7 : 14, exposure: 100, weight: 1 }));
    const r = settingPoolRate(
      [
        { rl: 'medium', sessions: steady, tau: tight },
        { rl: 'long', sessions: swinging, tau: { round: 0.01, session: 0.5 } },
      ],
      { logMean: Math.log(0.05), logSd: 2 },
      1,
      4,
    );
    const a = r.bySetting.medium;
    const b = r.bySetting.long;
    expect(Math.abs(a.logMean - b.logMean)).toBeLessThan(Math.hypot(a.logSd, b.logSd));
    expect(b.logSd).toBeGreaterThan(1.5 * a.logSd);
  });
});

describe('raceLengthBetween', () => {
  const SETTINGS: readonly RaceLength[] = ['short', 'medium', 'full'];
  /** 20 profiles, each a base value of its own and its three settings' data-only estimates around it. */
  const profiles = (
    rng: ReturnType<typeof seeded>,
    between: number,
    n = 20,
    deviate: () => number = () => rng.gauss(),
  ): { rl: RaceLength; value: number; se: number }[][] =>
    Array.from({ length: n }, () => {
      const base = 1 + 0.5 * rng.gauss();
      return SETTINGS.map((rl) => ({ rl, value: base + between * deviate() + 0.05 * rng.gauss(), se: 0.05 }));
    });
  const PRIOR = { logMean: Math.log(0.1), logSd: 1.5 };

  it('raceLengthBetween: planted 0 across 20 profiles gives a small value (review M2)', () => {
    const r = raceLengthBetween(profiles(seeded(71), 0), PRIOR, 4);
    expect(r.median).toBeGreaterThan(0);
    expect(r.median).toBeLessThan(0.05);
  });

  it('raceLengthBetween: planted 0.3 recovers within [lo, hi] (review M2)', () => {
    const rng = seeded(72);
    const sims = 20;
    let covered = 0;
    for (let sim = 0; sim < sims; sim++) {
      // ported (round 2): τ is the t's scale (math §3.2), so the deviations planted are Student-t, scale 0.3, ν 4
      const r = raceLengthBetween(profiles(rng, 0.3, 20, () => tDeviate(rng, 4)), PRIOR, 4);
      if (r.lo <= 0.3 && 0.3 <= r.hi) covered++;
    }
    expect(covered / sims).toBeGreaterThanOrEqual(0.8);
  });

  it('a person\'s per-setting data moves no AI raceLengthBetween (review N3)', () => {
    const ai = profiles(seeded(73), 0.1);
    const persons = profiles(seeded(74), 0.8, 5);
    const before = raceLengthBetween(ai, PRIOR, 4);
    const humans = raceLengthBetween(persons, PRIOR, 4);
    const after = raceLengthBetween(ai, PRIOR, 4);
    expect(after).toEqual(before);
    // the human stage's own value is the persons'
    expect(humans.median).toBeGreaterThan(before.median);
  });
});

describe('settingPoolBlock', () => {
  it('settingPoolBlock keeps the block\'s covariance', () => {
    const cov: M2 = [
      [0.04, 0.03],
      [0.03, 0.09],
    ];
    const value: [number, number] = [1, 2];
    const prior = [
      { mean: 0, sd: 1 },
      { mean: 0, sd: 1 },
    ];
    const between = [0.1, 0.1];
    const r = settingPoolBlock([{ rl: 'medium', value: [...value], cov: cov.map((row) => [...row]) }], prior, between, NORMAL);
    // the pooled block: prior P once, the group's likelihood with Σ + diag(between²)
    const pInv: M2 = [
      [1, 0],
      [0, 1],
    ];
    const groupInv = inv2(add2(cov, [
      [0.01, 0],
      [0, 0.01],
    ]));
    const pooledCov = inv2(add2(pInv, groupInv));
    const pooledValue = mul2v(pooledCov, mul2v(groupInv, value));
    for (let i = 0; i < 2; i++) {
      expect(r.pooled.value[i] as number).toBeCloseTo(pooledValue[i] as number, 3);
      for (let j = 0; j < 2; j++) expect(r.pooled.cov[i]?.[j] as number).toBeCloseTo(pooledCov[i]?.[j] as number, 3);
    }
    expect(r.pooled.cov[0]?.[1] as number).toBeGreaterThan(0.01);
    expect(r.bySetting.medium.cov[0]?.[1] as number).toBeGreaterThan(0.01);
    expect(r.bySetting.medium.cov[0]?.[1]).toBeCloseTo(r.bySetting.medium.cov[1]?.[0] as number, 12);
  });
});
