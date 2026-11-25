// The chain covariance (race-model math §8.1, §12; R18, R39): every total spread is a diagonal of one joint covariance.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { invertSymmetric } from './matrix.ts';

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
 *
 * Computed for the selected rows only (`R = selection · (I − B)⁻¹`, solved, never the dense inverse): a selected row's
 * `R` is non-zero only on the rows it reaches through non-zero sensitivities, so the solve and `R Σ Rᵀ` run over that
 * closure, `B` and `Σ` held sparse. Exact: the rows outside the closure contribute nothing.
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
  // the selection of each ref: its value, its level, or both (the term's session value)
  const select = refs.map((ref) => {
    const picks = [valueIndex.get(ref), levelIndex.get(ref)].filter((x): x is number => x !== undefined);
    if (picks.length === 0) throw new Error(`chainCovariance: ${ref} has no value and no level`);
    return picks;
  });
  /** A sensitivity's target: the level of a ref drawn before (layer 2), else its value. */
  const targetOf = (ref: ValueRef, before: number): number | undefined => {
    const l = levelIndex.get(ref);
    if (l !== undefined && l < before) return l;
    return valueIndex.get(ref);
  };
  // B's rows, sparse, built lazily for the rows the selection reaches; a level's variance with its row
  const bRows: (Map<number, number> | undefined)[] = Array.from({ length: n });
  const levelVariance = new Map<number, number>();
  const add = (row: Map<number, number>, j: number, x: number): void => {
    row.set(j, (row.get(j) ?? 0) + x);
  };
  const rowOf = (i: number): Map<number, number> => {
    let row = bRows[i];
    if (row !== undefined) return row;
    row = new Map();
    if (i < nv) {
      const v = values[i] as ChainedValue;
      for (const [ref, s] of Object.entries(v.sensitivities) as [ValueRef, number][]) {
        const j = valueIndex.get(ref);
        if (j !== undefined && j !== i) add(row, j, s);
      }
    } else {
      const l = levels[i - nv] as LevelDraw;
      const { gains, variance } = levelPosterior(l);
      levelVariance.set(i, variance);
      l.observations.forEach((o, m) => {
        const g = gains[m] as number;
        if (g === 0) return;
        for (const [ref, s] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
          const j = targetOf(ref, i);
          if (j !== undefined) add(row, j, g * s);
        }
      });
    }
    bRows[i] = row;
    return row;
  };
  // the closure: every row a selected row reaches through a non-zero sensitivity (zero entries carry nothing)
  const local = new Map<number, number>();
  const order: number[] = [];
  const stack = select.flat();
  while (stack.length > 0) {
    const i = stack.pop() as number;
    if (local.has(i)) continue;
    local.set(i, order.length);
    order.push(i);
    for (const [j, x] of rowOf(i)) if (x !== 0 && !local.has(j)) stack.push(j);
  }
  const u = order.length;
  // the noise Σ over the closure, sparse: the diagonal, then a block's entries symmetric (each member names the others)
  const diag = order.map((i) => {
    if (i >= nv) return levelVariance.get(i) as number;
    const v = values[i] as ChainedValue;
    return v.block?.covariance[v.ref] ?? v.own * v.own;
  });
  const off = new Map<number, number>();
  const pair = (a: number, b: number): number => (a < b ? a * u + b : b * u + a);
  order.forEach((i, a) => {
    if (i >= nv) return;
    const v = values[i] as ChainedValue;
    if (v.block === undefined) return;
    for (const [ref, c] of Object.entries(v.block.covariance) as [ValueRef, number][]) {
      const j = valueIndex.get(ref);
      if (j === undefined || j === i || values[j]?.block?.id !== v.block.id) continue;
      const b = local.get(j);
      if (b === undefined) continue;
      const key = pair(a, b);
      off.set(key, (off.get(key) ?? 0) + c / 2);
    }
  });
  const offRows: [number, number][][] = Array.from({ length: u }, () => []);
  for (const [key, c] of off) {
    if (c === 0) continue;
    const a = Math.floor(key / u);
    const b = key % u;
    (offRows[a] as [number, number][]).push([b, c]);
    (offRows[b] as [number, number][]).push([a, c]);
  }
  // R over the closure: R (I − B) = selection, i.e. (I − B)ᵀ Rᵀ = selectionᵀ, solved by elimination with partial pivoting
  const k = select.length;
  const a = Array.from({ length: u }, () => new Float64Array(u));
  for (let p = 0; p < u; p++) (a[p] as Float64Array)[p] = 1;
  order.forEach((i, p) => {
    for (const [j, x] of bRows[i] as Map<number, number>) {
      const q = local.get(j);
      if (q !== undefined && x !== 0) (a[q] as Float64Array)[p] = ((a[q] as Float64Array)[p] as number) - x;
    }
  });
  const rhs = Array.from({ length: u }, () => new Float64Array(k));
  select.forEach((picks, c) => {
    for (const p of picks) (rhs[local.get(p) as number] as Float64Array)[c] = ((rhs[local.get(p) as number] as Float64Array)[c] as number) + 1;
  });
  const r = solve(a, rhs, k);
  // R Σ Rᵀ over the sparse Σ
  const cov = Array.from({ length: k }, () => Array.from({ length: k }, () => 0));
  for (let p = 0; p < u; p++) {
    const rp = r[p] as Float64Array;
    const sp = new Float64Array(k);
    for (let c = 0; c < k; c++) sp[c] = (diag[p] as number) * (rp[c] as number);
    for (const [q, s] of offRows[p] as [number, number][]) {
      const rq = r[q] as Float64Array;
      for (let c = 0; c < k; c++) sp[c] = (sp[c] as number) + s * (rq[c] as number);
    }
    for (let x = 0; x < k; x++) {
      const rx = rp[x] as number;
      if (rx === 0) continue;
      const row = cov[x] as number[];
      for (let y = 0; y < k; y++) row[y] = (row[y] as number) + rx * (sp[y] as number);
    }
  }
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const s = (((cov[i] as number[])[j] as number) + ((cov[j] as number[])[i] as number)) / 2;
      (cov[i] as number[])[j] = s;
      (cov[j] as number[])[i] = s;
    }
  }
  return cov;
};

/**
 * `X` with `A X = B` (`A` square u × u, non-singular: a singular one is a bug and throws; `B` u × k), by Gaussian
 * elimination with partial pivoting; `a` and `b` are overwritten.
 */
const solve = (a: Float64Array[], b: Float64Array[], k: number): Float64Array[] => {
  const u = a.length;
  for (let col = 0; col < u; col++) {
    let pivot = col;
    for (let r = col + 1; r < u; r++) if (Math.abs((a[r] as Float64Array)[col] as number) > Math.abs((a[pivot] as Float64Array)[col] as number)) pivot = r;
    const pv = (a[pivot] as Float64Array)[col] as number;
    if (!Number.isFinite(pv) || pv === 0) throw new Error('estimation: singular matrix');
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot] as Float64Array, a[col] as Float64Array];
      [b[col], b[pivot]] = [b[pivot] as Float64Array, b[col] as Float64Array];
    }
    const arow = a[col] as Float64Array;
    const brow = b[col] as Float64Array;
    for (let r = col + 1; r < u; r++) {
      const ar = a[r] as Float64Array;
      const f = (ar[col] as number) / pv;
      if (f === 0) continue;
      for (let j = col; j < u; j++) ar[j] = (ar[j] as number) - f * (arow[j] as number);
      const br = b[r] as Float64Array;
      for (let c = 0; c < k; c++) br[c] = (br[c] as number) - f * (brow[c] as number);
    }
  }
  for (let col = u - 1; col >= 0; col--) {
    const arow = a[col] as Float64Array;
    const brow = b[col] as Float64Array;
    for (let j = col + 1; j < u; j++) {
      const x = arow[j] as number;
      if (x === 0) continue;
      const bj = b[j] as Float64Array;
      for (let c = 0; c < k; c++) brow[c] = (brow[c] as number) - x * (bj[c] as number);
    }
    const pv = arow[col] as number;
    for (let c = 0; c < k; c++) brow[c] = (brow[c] as number) / pv;
  }
  return b;
};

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
