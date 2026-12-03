// CHAINSEC (race model Plan 2; math §8.1; review I6; C62a, C86): does the chain count a block's internal link twice?
//
// The smallest case of `session-levels.levels`' shape: an upstream estimator learns X; a block estimator reads X and
// learns δ (reading X) and T (reading δ, its own block value, and X), each value's sensitivities partial ("a central
// secant with the other values of the block fixed", as `session-levels` reports them), so `chainCovariance` counts the
// path X → δ → T once through δ. All three estimators are linear with independent Gaussian errors, so the truth is exact:
//   X̂ = X + e_X,   δ̂ = c · X̂ + e_δ,   T̂ = a · δ̂ + b · X̂ + e_T
//   Var T̂ = σ_T² + a² σ_δ² + (b + a c)² σ_X²,   Var δ̂ = σ_δ² + c² σ_X²
// (a seeded Monte Carlo over the planted errors confirms the formula within 5 %). The chain's reported total spread
// (`chainCovariance`'s diagonal over the learned layer, `finish`) must match it. The numbers are this file's own.
import { describe, expect, it } from 'vitest';
import { known, type EntryKey, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { createRng, type Estimator, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { runChain } from '../../../src/profiles/learn/chain.ts';
import { chainInput, entry, field, num, ref, toySession, TRACK } from './support.ts';

const X: EntryKey = 'chainsec.x';
const DELTA: EntryKey = 'chainsec.delta';
const T: EntryKey = 'chainsec.base';
const UP = 'chainsec-up';
const BLOCK = 'chainsec-block';

/** The planted model: the link's coefficients and each value's own spread (reads fixed). */
const A = 2; // ∂T/∂δ
const B = 1; // ∂T/∂X, δ fixed
const C = 3; // ∂δ/∂X
const SIGMA_X = 2;
const SIGMA_D = 0.5;
const SIGMA_T = 1;
const X0 = 10;
const D_DATA = 4;
const T_DATA = 50;

const learned = (value: number, own: number, sensitivities: Record<ValueRef, number> = {}): ProfileValue => ({
  value: known(value, 0),
  total: own,
  own,
  df: 10,
  spreadKind: 'parameter',
  sensitivities,
  source: { kind: 'learned', sessions: [], used: {}, hyper: { halfLifeAiDays: 0, halfLifeHumanDays: 0, nu: 0 }, against: '', gameVersion: null, estimatorVersion: 1, learnedAt: '' },
  stale: false,
});

/** A toy estimator whose statistic is nothing: its values come from `fit` over the reads (the data planted in it). */
const linear = (id: string, entries: readonly EntryKey[], reads: readonly string[], fit: (read: ReadValue) => ProfileValues): Estimator<number> => ({
  id,
  unit: 'toy',
  entries,
  isolatedBy: 'a planted linear fit',
  reads,
  kind: 'quick',
  version: 1,
  parents: {},
  measure: () => 1,
  empty: 0,
  combine: (a, b) => a + b,
  subtract: (a, b) => a - b,
  discount: (s) => s,
  estimate: (_s, _prior, read) => fit(read),
  fromValue: () => 0,
  observe: () => ({ values: {}, blocks: [] }),
});

const xRef = ref(TRACK, X);
const dRef = ref(TRACK, DELTA);

const upstream = linear(UP, [X], [], () => ({ [TRACK]: { [X]: learned(X0, SIGMA_X) } }));

/** δ reads X; T reads δ (its block's own value) and X; each sensitivity partial, the block's other values fixed. */
const block = linear(BLOCK, [DELTA, T], [UP], (read) => {
  const x = num(read(TRACK, X));
  const d = C * x + D_DATA;
  const t = A * d + B * x + T_DATA;
  return {
    [TRACK]: {
      [DELTA]: learned(d, SIGMA_D, { [xRef]: C }),
      [T]: learned(t, SIGMA_T, { [dRef]: A, [xRef]: B }),
    },
  };
});

const entries = [X, DELTA, T].map((key) => entry(key, 'track', { estimator: key === X ? UP : BLOCK, kind: 2, value: 0, spread: 1e4 }));
const sessions = [1, 2].map((uid) => toySession({ uid, slots: field() }));

const trueVarT = SIGMA_T ** 2 + A ** 2 * SIGMA_D ** 2 + (B + A * C) ** 2 * SIGMA_X ** 2;
const trueVarD = SIGMA_D ** 2 + C ** 2 * SIGMA_X ** 2;

/** A standard normal from the seeded generator (Box–Muller; C2). */
const normal = (rng: { next(): number }): number => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());

describe('CHAINSEC: a block value reading another value of its block counts its upstream read once (math §8.1; review I6)', () => {
  it('the truth: a seeded Monte Carlo over the planted errors gives the analytic variances within 5 %', () => {
    const rng = createRng(20261201);
    const n = 20_000;
    let st = 0;
    let stt = 0;
    let sd = 0;
    let sdd = 0;
    for (let i = 0; i < n; i++) {
      const x = X0 + SIGMA_X * normal(rng);
      const d = C * x + D_DATA + SIGMA_D * normal(rng);
      const t = A * d + B * x + T_DATA + SIGMA_T * normal(rng);
      st += t;
      stt += t * t;
      sd += d;
      sdd += d * d;
    }
    const varT = stt / n - (st / n) ** 2;
    const varD = sdd / n - (sd / n) ** 2;
    expect(Math.abs(varT / trueVarT - 1)).toBeLessThan(0.05);
    expect(Math.abs(varD / trueVarD - 1)).toBeLessThan(0.05);
  });

  it("δ's total (no internal read): its own and its upstream read's spread, as the truth", () => {
    const result = runChain(chainInput({ estimators: [upstream, block], sessions, entries }));
    const d = result.values[TRACK]?.[DELTA];
    expect(num(d)).toBeCloseTo(C * X0 + D_DATA, 9);
    expect(Math.abs((d?.total ?? 0) ** 2 / trueVarD - 1)).toBeLessThan(0.05);
  });

  it("T's total: the path X → δ → T counted once (truth σ_T² + a² σ_δ² + (b + a c)² σ_X²)", () => {
    const result = runChain(chainInput({ estimators: [upstream, block], sessions, entries }));
    const t = result.values[TRACK]?.[T];
    expect(num(t)).toBeCloseTo(A * (C * X0 + D_DATA) + B * X0 + T_DATA, 9);
    const reported = (t?.total ?? 0) ** 2;
    expect(Math.abs(reported / trueVarT - 1), `reported variance ${reported}, truth ${trueVarT}`).toBeLessThan(0.05);
  });
});
