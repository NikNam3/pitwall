// The chain covariance (race-model math §8.1, §12; R18, R39): every total spread is a diagonal of one joint covariance.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { invert, invertSymmetric } from './matrix.ts';

/**
 * One joint covariance, `A Aᵀ` with `A = (I − S)⁻¹ diag(σ_own)`, blocks inside (ties such as `Σ C_c = 0` kept), over
 * the learned layer; with `levels`, the second layer's level posteriors added given layer 1 (R39). Rows and columns in
 * `refs`' order.
 *
 * Layer 1 (math §8.1): each value's deviation `δ_i = Σ_j s_ij δ_j + ε_i`, `ε` with `σ_own²` on its diagonal and a block's
 * own covariance (`block.covariance`) between its members, so `Cov = (I − S)⁻¹ Σ_ε (I − S)⁻ᵀ`. A sensitivity to a ref no
 * value or level carries is to a fixed input and adds nothing.
 *
 * Layer 2 (math §12): a level's session value `u_round + u_session(target)` (`target` 'new' or a session without an
 * observation: its session level unobserved, `0 ± τ_session`), its prior 0 ± its round and session spread (their scales;
 * the target's session level at its Student-t predictive variance τ_session² · ν / (ν − 2), as `sessionValue`),
 * from its observations `value_k = u_round + u_session(session_k) + e_k` (e_k's variance `variance`), each shifted by
 * its sensitivities to the drawn values and to earlier levels (`value_k + Σ_j s_kj δ_j`): `δ_L = Σ_k g_k Σ_j s_kj δ_j + ε_L`,
 * `g` the posterior's gains, `ε_L` its posterior variance. A ref with both a value and a level is the term's session
 * value: their sum.
 */
export const chainCovariance = (values: readonly ChainedValue[], levels: readonly LevelDraw[], refs: readonly ValueRef[]): number[][] => {
  const nv = values.length;
  const n = nv + levels.length;
  const valueIndex = new Map<ValueRef, number>();
  values.forEach((v, i) => {
    if (valueIndex.has(v.ref)) throw new Error(`chainCovariance: ${v.ref} twice among the values`);
    valueIndex.set(v.ref, i);
  });
  const levelIndex = new Map<ValueRef, number>();
  levels.forEach((l, k) => {
    if (levelIndex.has(l.ref)) throw new Error(`chainCovariance: ${l.ref} twice among the levels`);
    levelIndex.set(l.ref, nv + k);
  });
  /** A sensitivity's target: the level of a ref drawn before (layer 2), else its value. */
  const targetOf = (ref: ValueRef, before: number): number | undefined => {
    const l = levelIndex.get(ref);
    if (l !== undefined && l < before) return l;
    return valueIndex.get(ref);
  };
  const b = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  const noise = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  values.forEach((v, i) => {
    for (const [ref, s] of Object.entries(v.sensitivities) as [ValueRef, number][]) {
      const j = valueIndex.get(ref);
      if (j !== undefined && j !== i) (b[i] as number[])[j] = ((b[i] as number[])[j] as number) + s;
    }
    const own = v.block?.covariance[v.ref];
    (noise[i] as number[])[i] = own ?? v.own * v.own;
    if (v.block !== undefined) {
      for (const [ref, c] of Object.entries(v.block.covariance) as [ValueRef, number][]) {
        const j = valueIndex.get(ref);
        if (j === undefined || j === i || values[j]?.block?.id !== v.block.id) continue;
        (noise[i] as number[])[j] = c;
      }
    }
  });
  levels.forEach((l, k) => {
    const row = nv + k;
    const { gains, variance } = levelPosterior(l);
    (noise[row] as number[])[row] = variance;
    l.observations.forEach((o, m) => {
      const g = gains[m] as number;
      if (g === 0) return;
      for (const [ref, s] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
        const j = targetOf(ref, row);
        if (j !== undefined) (b[row] as number[])[j] = ((b[row] as number[])[j] as number) + g * s;
      }
    });
  });
  // the noise's block entries symmetric (each member names the others); then Cov = M Σ Mᵀ, M = (I − B)⁻¹
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const s = (((noise[i] as number[])[j] as number) + ((noise[j] as number[])[i] as number)) / 2;
      (noise[i] as number[])[j] = s;
      (noise[j] as number[])[i] = s;
    }
  }
  const m = invert(b.map((row, i) => row.map((x, j) => (i === j ? 1 : 0) - x)));
  // the selection of each ref: its value, its level, or both (the term's session value)
  const select = refs.map((ref) => {
    const picks = [valueIndex.get(ref), levelIndex.get(ref)].filter((x): x is number => x !== undefined);
    if (picks.length === 0) throw new Error(`chainCovariance: ${ref} has no value and no level`);
    return picks;
  });
  // R = selection · M, then R Σ Rᵀ
  const r = select.map((picks) => {
    const out = Array.from({ length: n }, () => 0);
    for (const p of picks) {
      const mrow = m[p] as number[];
      for (let j = 0; j < n; j++) out[j] = (out[j] as number) + (mrow[j] as number);
    }
    return out;
  });
  const rs = r.map((row) => noise.map((_, j) => row.reduce((s, x, k) => s + x * ((noise[k] as number[])[j] as number), 0)));
  const cov = rs.map((row) => r.map((other) => row.reduce((s, x, k) => s + x * (other[k] as number), 0)));
  for (let i = 0; i < cov.length; i++) {
    for (let j = i + 1; j < cov.length; j++) {
      const s = (((cov[i] as number[])[j] as number) + ((cov[j] as number[])[i] as number)) / 2;
      (cov[i] as number[])[j] = s;
      (cov[j] as number[])[i] = s;
    }
  }
  return cov;
};

/**
 * One value's spread in a joint pass (M8d): `draw` its own level draw (its `ref` the value's), `sel` the term it spreads,
 * `Σ c · (value + level)`, its first member the value itself at `c` 1, every other member a value the term reads (`keep`).
 */
export type ChainPart = { draw: LevelDraw; sel: readonly { ref: ValueRef; c: number }[] };

/**
 * Every part's spread from one joint chain covariance per pass (M8d): one closure over the union of the parts' members,
 * their draws' sensitivities and the upstream levels those select; each part's figures equal the per-value path's (the
 * refined pass's `chainSpread`): `total` over the part's closure with its own draw and every upstream draw its refs
 * select (not its own value's), `own` with every value outside its members at own spread 0 and its own draw only; a part
 * whose value has no known value 0 and 0. In `parts`' order. M8D test phase: declared only, implemented in its implement phase.
 */
export declare const chainSpreads: (
  lookup: (ref: ValueRef) => ChainedValue | undefined,
  upstream: readonly LevelDraw[],
  parts: readonly ChainPart[],
) => { total: number; own: number }[];

/** The Student-t's predictive variance factor ν / (ν − 2) (math §3.2); 1 for ν ≤ 2 or ν = ∞. */
const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/**
 * A level's normal posterior of `u_round + u_session(target)` from its observations: the gains of each observation and
 * the posterior variance (the round and session spreads as variances, their scales squared).
 */
const levelPosterior = (l: LevelDraw): { gains: number[]; variance: number } => {
  const w2 = l.tauRound * l.tauRound;
  const s2 = l.tauSession * l.tauSession;
  // the target's session level at its Student-t predictive variance τ_S² · ν / (ν − 2), as sessionValue widens it (math §3.2)
  const t2 = s2 * tFactor(l.nu);
  const prior = w2 + t2;
  const obs = l.observations;
  if (obs.length === 0) return { gains: [], variance: prior };
  const isTarget = (session: string): boolean => l.target !== 'new' && session === l.target;
  // Cov(y) = τ_W² 11ᵀ + τ_S² [same session] + diag(variance); Cov(q, y_k) = τ_W² + τ_S² [session_k = target]
  const cy = obs.map((a, i) => obs.map((c, j) => w2 + (a.session === c.session ? (isTarget(a.session) ? t2 : s2) : 0) + (i === j ? a.variance : 0)));
  const cq = obs.map((o) => w2 + (isTarget(o.session) ? t2 : 0));
  const inv = invertSymmetric(cy);
  const gains = cq.map((_, k) => cq.reduce((s, c, m) => s + c * ((inv[m] as number[])[k] as number), 0));
  const explained = gains.reduce((s, g, k) => s + g * (cq[k] as number), 0);
  return { gains, variance: Math.max(0, prior - explained) };
};
