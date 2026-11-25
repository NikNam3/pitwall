// The chain covariance (race-model math §8.1, §12; R18, R39): every total spread is a diagonal of one joint covariance.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { invertSymmetric } from './matrix.ts';

/** `n` zeros, cheap to allocate (no mapping callback, no typed array). */
const zeros = (n: number): number[] => new Array<number>(n).fill(0);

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
  for (let i = 0; i < nv; i++) {
    const ref = (values[i] as ChainedValue).ref;
    if (valueIndex.has(ref)) throw new Error(`chainCovariance: ${ref} twice among the values`);
    valueIndex.set(ref, i);
  }
  const levelIndex = new Map<ValueRef, number>();
  for (let k = 0; k < levels.length; k++) {
    const ref = (levels[k] as LevelDraw).ref;
    if (levelIndex.has(ref)) throw new Error(`chainCovariance: ${ref} twice among the levels`);
    levelIndex.set(ref, nv + k);
  }
  // the selection of each ref: its value, its level, or both (the term's session value)
  const k = refs.length;
  const select: number[][] = [];
  for (const ref of refs) {
    const picks: number[] = [];
    const v = valueIndex.get(ref);
    if (v !== undefined) picks.push(v);
    const l = levelIndex.get(ref);
    if (l !== undefined) picks.push(l);
    if (picks.length === 0) throw new Error(`chainCovariance: ${ref} has no value and no level`);
    select.push(picks);
  }
  // B's rows, sparse (column, coefficient), built for the rows the selection reaches; a level's posterior variance
  const bCols: (number[] | undefined)[] = new Array<number[] | undefined>(n);
  const bVals: number[][] = new Array<number[]>(n);
  const levelVariance: number[] = new Array<number>(n);
  const build = (i: number): void => {
    const cols: number[] = [];
    const xs: number[] = [];
    const put = (j: number, x: number): void => {
      const at = cols.indexOf(j);
      if (at < 0) {
        cols.push(j);
        xs.push(x);
      } else xs[at] = (xs[at] as number) + x;
    };
    if (i < nv) {
      const sens = (values[i] as ChainedValue).sensitivities;
      for (const ref in sens) {
        const j = valueIndex.get(ref as ValueRef);
        if (j !== undefined && j !== i) put(j, sens[ref as ValueRef] as number);
      }
    } else {
      const l = levels[i - nv] as LevelDraw;
      const { gains, variance } = levelPosterior(l);
      levelVariance[i] = variance;
      for (let m = 0; m < l.observations.length; m++) {
        const g = gains[m] as number;
        if (g === 0) continue;
        const sens = (l.observations[m] as LevelDraw['observations'][number]).sensitivities;
        for (const ref in sens) {
          // a sensitivity's target: the level of a ref drawn before (layer 2), else its value
          const lv = levelIndex.get(ref as ValueRef);
          const j = lv !== undefined && lv < i ? lv : valueIndex.get(ref as ValueRef);
          if (j !== undefined) put(j, g * (sens[ref as ValueRef] as number));
        }
      }
    }
    bCols[i] = cols;
    bVals[i] = xs;
  };
  // the closure: every row a selected row reaches through a non-zero sensitivity (zero entries carry nothing)
  const local = new Array<number>(n).fill(-1);
  const order: number[] = [];
  const stack: number[] = [];
  for (const picks of select) for (const p of picks) stack.push(p);
  while (stack.length > 0) {
    const i = stack.pop() as number;
    if ((local[i] as number) >= 0) continue;
    local[i] = order.length;
    order.push(i);
    build(i);
    const cols = bCols[i] as number[];
    const xs = bVals[i] as number[];
    for (let c = 0; c < cols.length; c++) if (xs[c] !== 0 && (local[cols[c] as number] as number) < 0) stack.push(cols[c] as number);
  }
  const u = order.length;
  // the noise Σ over the closure: its diagonal, and a block's entries symmetric (each member names the others: their mean)
  const diag = zeros(u);
  const offA: number[] = [];
  const offB: number[] = [];
  const offC: number[] = [];
  for (let a = 0; a < u; a++) {
    const i = order[a] as number;
    if (i >= nv) {
      diag[a] = levelVariance[i] as number;
      continue;
    }
    const v = values[i] as ChainedValue;
    const block = v.block;
    if (block === undefined) {
      diag[a] = v.own * v.own;
      continue;
    }
    diag[a] = block.covariance[v.ref] ?? v.own * v.own;
    for (const ref in block.covariance) {
      const j = valueIndex.get(ref as ValueRef);
      if (j === undefined || j === i || values[j]?.block?.id !== block.id) continue;
      const b = local[j] as number;
      if (b < 0) continue;
      const c = (block.covariance[ref as ValueRef] as number) / 2;
      if (c === 0) continue;
      offA.push(a);
      offB.push(b);
      offC.push(c);
    }
  }
  // R over the closure: R (I − B) = selection, i.e. (I − B)ᵀ Rᵀ = selectionᵀ, solved by elimination with partial
  // pivoting; one flat array each (row p at p · width; plain arrays: a typed array costs microseconds to allocate)
  const mat = zeros(u * u);
  const r = zeros(u * k);
  for (let p = 0; p < u; p++) mat[p * u + p] = 1;
  for (let p = 0; p < u; p++) {
    const i = order[p] as number;
    const cols = bCols[i] as number[];
    const xs = bVals[i] as number[];
    for (let c = 0; c < cols.length; c++) {
      const q = local[cols[c] as number] as number;
      const x = xs[c] as number;
      if (q >= 0 && x !== 0) mat[q * u + p] = (mat[q * u + p] as number) - x;
    }
  }
  for (let c = 0; c < k; c++) for (const p of select[c] as number[]) r[(local[p] as number) * k + c] = (r[(local[p] as number) * k + c] as number) + 1;
  solve(mat, r, u, k);
  // R Σ Rᵀ: Σ R (k columns) first, its off-diagonal entries both ways
  const sr = zeros(u * k);
  for (let p = 0; p < u; p++) {
    const d = diag[p] as number;
    for (let c = 0; c < k; c++) sr[p * k + c] = d * (r[p * k + c] as number);
  }
  for (let e = 0; e < offA.length; e++) {
    const a = (offA[e] as number) * k;
    const b = (offB[e] as number) * k;
    const s = offC[e] as number;
    for (let c = 0; c < k; c++) {
      sr[a + c] = (sr[a + c] as number) + s * (r[b + c] as number);
      sr[b + c] = (sr[b + c] as number) + s * (r[a + c] as number);
    }
  }
  const cov: number[][] = [];
  for (let x = 0; x < k; x++) cov.push(new Array<number>(k).fill(0));
  for (let p = 0; p < u; p++) {
    for (let x = 0; x < k; x++) {
      const rx = r[p * k + x] as number;
      if (rx === 0) continue;
      const row = cov[x] as number[];
      for (let y = 0; y < k; y++) row[y] = (row[y] as number) + rx * (sr[p * k + y] as number);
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
 * `X` with `A X = B` in place of `b` (`a` square u × u, row-major, non-singular: a singular one is a bug and throws;
 * `b` u × k, row-major), by Gaussian elimination with partial pivoting; `a` is overwritten.
 */
const solve = (a: number[], b: number[], u: number, k: number): void => {
  const swap = (m: number[], w: number, x: number, y: number): void => {
    for (let j = 0; j < w; j++) {
      const t = m[x * w + j] as number;
      m[x * w + j] = m[y * w + j] as number;
      m[y * w + j] = t;
    }
  };
  for (let col = 0; col < u; col++) {
    let pivot = col;
    for (let r = col + 1; r < u; r++) if (Math.abs(a[r * u + col] as number) > Math.abs(a[pivot * u + col] as number)) pivot = r;
    const pv = a[pivot * u + col] as number;
    if (!Number.isFinite(pv) || pv === 0) throw new Error('estimation: singular matrix');
    if (pivot !== col) {
      swap(a, u, col, pivot);
      swap(b, k, col, pivot);
    }
    for (let r = col + 1; r < u; r++) {
      const f = (a[r * u + col] as number) / pv;
      if (f === 0) continue;
      for (let j = col; j < u; j++) a[r * u + j] = (a[r * u + j] as number) - f * (a[col * u + j] as number);
      for (let c = 0; c < k; c++) b[r * k + c] = (b[r * k + c] as number) - f * (b[col * k + c] as number);
    }
  }
  for (let col = u - 1; col >= 0; col--) {
    for (let j = col + 1; j < u; j++) {
      const x = a[col * u + j] as number;
      if (x === 0) continue;
      for (let c = 0; c < k; c++) b[col * k + c] = (b[col * k + c] as number) - x * (b[j * k + c] as number);
    }
    const pv = a[col * u + col] as number;
    for (let c = 0; c < k; c++) b[col * k + c] = (b[col * k + c] as number) / pv;
  }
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
