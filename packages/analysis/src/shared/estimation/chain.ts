// The chain covariance (race-model math §8.1, §12; R18, R39): every total spread is a diagonal of one joint covariance.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { invert } from './matrix.ts';

/**
 * One joint covariance, `A Aᵀ` with `A = (I − S)⁻¹ diag(σ_own)`, blocks inside (ties such as `Σ C_c = 0` kept), over
 * the learned layer; with `levels`, the second layer's level posteriors added given layer 1 (R39). Rows and columns in
 * `refs`' order.
 *
 * Layer 1 (math §8.1): each value's deviation `δ_i = Σ_j s_ij δ_j + ε_i`, `ε` with `σ_own²` on its diagonal and a block's
 * own covariance (`block.covariance`) between its members, so `Cov = (I − S)⁻¹ Σ_ε (I − S)⁻ᵀ`. A sensitivity to a ref no
 * value or level carries is to a fixed input and adds nothing.
 *
 * Layer 2 (math §12 as amended, R81): each level's term (R45, `termMembersOf`) has its round and session deviation
 * `D = δ_T + u_round + u_session(target)` drawn from R35's posterior (`levelPosterior`): its prior the members' layer-1
 * variance `P = Var(Σ c δ_m)` widened by the round and session spread (their scales; the target's session level at its
 * Student-t predictive variance τ_session² · ν / (ν − 2), as `sessionValue`; `target` 'new' or a session without an
 * observation: its session level unobserved), from its observations `value_k = D_k + e_k` (e_k's variance `variance`),
 * each shifted only by its sensitivities to earlier levels' draws (ruling Q1). The level is `D` minus the members'
 * drawn deviations: `δ_L = Σ_k g_k Σ_j s_kj δ_Lj + ε_L − Σ_m c_m δ_m`, `g` the posterior's gains, `ε_L` its posterior
 * variance; so the term `Σ c (value + level)` is `D`, independent of layer 1. A ref with both a value and a level is the
 * term's session value: their sum.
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
  const b = Array.from({ length: nv }, () => Array.from({ length: nv }, () => 0));
  const noise = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  values.forEach((v, i) => {
    if (!Number.isFinite(v.own)) throw new Error(`chainCovariance: ${v.ref}'s own spread is ${v.own}`);
    for (const [ref, s] of Object.entries(v.sensitivities) as [ValueRef, number][]) {
      if (!Number.isFinite(s)) throw new Error(`chainCovariance: ${v.ref}'s sensitivity to ${ref} is ${s}`);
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
  // the values' noise block entries symmetric (each member names the others)
  for (let i = 0; i < nv; i++) {
    for (let j = i + 1; j < nv; j++) {
      const s = (((noise[i] as number[])[j] as number) + ((noise[j] as number[])[i] as number)) / 2;
      (noise[i] as number[])[j] = s;
      (noise[j] as number[])[i] = s;
    }
  }
  /** `Σ r_a r_b Σ_ab` over the values' noise. */
  const valueQuadratic = (r: readonly number[]): number => {
    let v = 0;
    for (let a = 0; a < nv; a++) {
      const ra = r[a] as number;
      if (ra === 0) continue;
      const na = noise[a] as number[];
      for (let c = 0; c < nv; c++) v += ra * (na[c] as number) * (r[c] as number);
    }
    return v;
  };
  // M = (I − B)⁻¹ row by row: the values' rows `(I − S)⁻¹`, then each level's by forward substitution over the rows before it
  const m: number[][] = (nv === 0 ? [] : invert(b.map((row, i) => row.map((x, j) => (i === j ? 1 : 0) - x)))).map((row) => [...row, ...levels.map(() => 0)]);
  const has = (ref: ValueRef): boolean => valueIndex.has(ref);
  levels.forEach((l, k) => {
    const row = nv + k;
    const members = termMembersOf(l, has);
    // the term's layer-1 deviation Σ c δ_m as a row of M, and its variance P
    const term = Array.from({ length: n }, () => 0);
    for (const x of members) {
      const src = m[valueIndex.get(x.ref) as number] as number[];
      for (let j = 0; j < nv; j++) term[j] = (term[j] as number) + x.c * (src[j] as number);
    }
    const { gains, variance } = levelPosterior(l, members.length === 0 ? 0 : valueQuadratic(term));
    (noise[row] as number[])[row] = variance;
    const out = Array.from({ length: n }, (_, j) => (j === row ? 1 : 0) - (term[j] as number));
    l.observations.forEach((o, q) => {
      const g = gains[q] as number;
      if (g === 0) return;
      for (const [ref, s] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
        const lj = levelIndex.get(ref);
        if (lj === undefined || lj >= row) continue;
        const src = m[lj] as number[];
        for (let j = 0; j < lj + 1; j++) out[j] = (out[j] as number) + g * s * (src[j] as number);
      }
    });
    m.push(out);
  });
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

/** A part's spread: `total` with every value and upstream level it reads, `own` conditional on them. */
export type ChainSpread = { total: number; own: number };

/**
 * Every part's spread (M8d), each equal to the per-value path's: `total` over the part's closure (its members, its
 * draw's sensitivities and those of every upstream draw its refs select, transitively through the values) with every
 * upstream draw its refs select (not its own value's) and its own draw; `own` with every value outside its members at
 * own spread 0 and its own draw only; a part whose value has no known value 0 and 0. Parts whose closures and upstream
 * draws coincide (a driver role learned against the leave-one-out field) share one joint chain covariance: `(I − S)⁻¹`
 * over their common closure and the upstream levels' rows once, each part's own draw a row of its own that no other row
 * reads, so each part's figures are its per-value ones up to the floating-point order; every other part takes the
 * per-value path (`chainCovariance` over its closure). In `parts`' order.
 *
 * `chain` the values as the chain covariance reads them: a lookup, or a `chainIndex` over one, which keeps what the
 * values alone give (each ref's closure, each common closure's `(I − S)⁻¹` and noise) for every call it serves.
 */
export const chainSpreads = (chain: ((ref: ValueRef) => ChainedValue | undefined) | ChainIndex, upstream: readonly LevelDraw[], parts: readonly ChainPart[]): ChainSpread[] => {
  const index = typeof chain === 'function' ? chainIndex(chain) : chain;
  const out: ChainSpread[] = parts.map(() => ({ total: 0, own: 0 }));
  /** A part ready for its path: its upstream draws, its draw's observations' refs (`keys`, per observation). */
  type Prepared = { at: number; part: ChainPart; up: LevelDraw[]; keys: ValueRef[][] };
  const groups = new Map<string, { closure: Closure; members: Prepared[] }>();
  const seen: number[] = [];
  const stamp: number[] = [];
  parts.forEach((part, at) => {
    const { draw } = part;
    const mark = at + 1;
    // the part's closure: the union of each of its refs' (the values alone give each), each distinct closure once; a ref
    // already in the union adds nothing (its closure lies inside the closure that brought it)
    const union: number[] = [];
    let largest: Closure | undefined;
    const visit = (ref: ValueRef): void => {
      const id = index.ids.get(ref);
      if (id !== undefined && stamp[id] === mark) return;
      const c = closureOfRef(index, ref);
      if (seen[c.id] === mark) return;
      seen[c.id] = mark;
      if (largest === undefined || c.ids.length > largest.ids.length) largest = c;
      for (const i of c.ids) {
        if (stamp[i] === mark) continue;
        stamp[i] = mark;
        union.push(i);
      }
    };
    for (const s of part.sel) visit(s.ref);
    for (const x of draw.members ?? []) visit(x.ref);
    // each observation's refs read once (the joint path reads them again); an observation over the same refs as the one
    // before it adds nothing
    const keys: ValueRef[][] = [];
    draw.observations.forEach((o, k) => {
      const before = draw.observations[k - 1];
      if (before !== undefined && before.sensitivities === o.sensitivities) {
        keys.push(keys[k - 1] as ValueRef[]);
        return;
      }
      const ks = Object.keys(o.sensitivities) as ValueRef[];
      keys.push(ks);
      const bk = keys[k - 1];
      if (bk !== undefined && bk.length === ks.length && ks.every((r, i) => r === bk[i])) return;
      for (const r of ks) visit(r);
    });
    const up = upstream.filter((d) => d.ref !== draw.ref && (part.sel.some((s) => s.ref === d.ref) || draw.observations.some((o) => Object.hasOwn(o.sensitivities, d.ref))));
    for (const l of up) {
      for (const o of l.observations) for (const r in o.sensitivities) visit(r as ValueRef);
      for (const x of l.members ?? []) visit(x.ref);
    }
    // a value with no known value spreads nothing
    const ownId = index.ids.get(draw.ref);
    if (largest === undefined || ownId === undefined || stamp[ownId] !== mark) return;
    const closure = largest.ids.length === union.length ? largest : canonical(index, union);
    const key = `${closure.id}|${up.map((d) => d.ref).join('\n')}`;
    let group = groups.get(key);
    if (group === undefined) groups.set(key, (group = { closure, members: [] }));
    group.members.push({ at, part, up, keys });
  });
  for (const [key, { closure, members }] of groups) {
    if (members.length === 1) {
      const { at, part, up } = members[0] as Prepared;
      // the per-value path, its refs in the order it always read them: the members, the draw's sensitivities, the upstream draws'
      const keep = new Set<ValueRef>(part.sel.map((s) => s.ref));
      const refs = new Set<ValueRef>(keep);
      for (const o of part.draw.observations) for (const r in o.sensitivities) refs.add(r as ValueRef);
      for (const x of part.draw.members ?? []) refs.add(x.ref);
      for (const l of up) {
        for (const o of l.observations) for (const r in o.sensitivities) refs.add(r as ValueRef);
        for (const x of l.members ?? []) refs.add(x.ref);
      }
      const chained = closureOf(refs, index.lookup);
      out[at] = perValueSpread(part, keep, chained, new Set(chained.map((c) => c.ref)), up);
      continue;
    }
    let joint = index.joints.get(key);
    if (joint === undefined) {
      joint = jointOf(
        closure.ids.map((id) => index.values[id] as ChainedValue),
        (members[0] as Prepared).up.length,
      );
      index.joints.set(key, joint);
    }
    const spreads = jointSpreads(joint, (members[0] as Prepared).up, members);
    members.forEach((p, i) => (out[p.at] = spreads[i] as ChainSpread));
  }
  return out;
};

/** A closure: the ids of its values, ascending; one object per distinct set (`id`), so equal closures are the same. */
type Closure = { id: number; ids: readonly number[] };

/**
 * What the values alone give the joint path, kept across calls over the same values: each known value's id (`values`
 * by id), each ref's closure, each distinct closure once (`canon`, by its ids), each common closure's structure
 * (`Joint`) by its key.
 */
export type ChainIndex = {
  lookup: (ref: ValueRef) => ChainedValue | undefined;
  ids: Map<ValueRef, number>;
  values: ChainedValue[];
  closures: Map<ValueRef, Closure>;
  canon: Map<string, Closure>;
  joints: Map<string, Joint>;
};

/** An empty index over `lookup`: it holds only what `lookup`'s values give, so it serves every call over the same values. */
export const chainIndex = (lookup: (ref: ValueRef) => ChainedValue | undefined): ChainIndex => ({
  lookup,
  ids: new Map(),
  values: [],
  closures: new Map(),
  canon: new Map(),
  joints: new Map(),
});

/** The closure of the ids `ids` (any order, no repeats), the one object for its set. */
const canonical = (index: ChainIndex, ids: readonly number[]): Closure => {
  const sorted = [...ids].sort((a, b) => a - b);
  const key = sorted.join(',');
  let c = index.canon.get(key);
  if (c === undefined) index.canon.set(key, (c = { id: index.canon.size, ids: sorted }));
  return c;
};

/** Every value `ref` reaches through the values' sensitivities (itself included where known). */
const closureOfRef = (index: ChainIndex, ref: ValueRef): Closure => {
  const kept = index.closures.get(ref);
  if (kept !== undefined) return kept;
  const ids: number[] = [];
  for (const c of closureOf([ref], index.lookup)) {
    let id = index.ids.get(c.ref);
    if (id === undefined) {
      id = index.values.length;
      index.ids.set(c.ref, id);
      index.values.push(c);
    }
    ids.push(id);
  }
  const closure = canonical(index, ids);
  index.closures.set(ref, closure);
  return closure;
};

/** Every value `refs` reaches through the values' sensitivities, each once. */
const closureOf = (refs: Iterable<ValueRef>, lookup: (ref: ValueRef) => ChainedValue | undefined): ChainedValue[] => {
  const out = new Map<ValueRef, ChainedValue>();
  const queue = [...refs];
  while (queue.length > 0) {
    const ref = queue.pop() as ValueRef;
    if (out.has(ref)) continue;
    const c = lookup(ref);
    if (c === undefined) continue;
    out.set(ref, c);
    for (const s in c.sensitivities) if (!out.has(s as ValueRef)) queue.push(s as ValueRef);
  }
  return [...out.values()];
};

/** The per-value path: `chainCovariance` over the part's closure (with its upstream draws and its own), then without the reads. */
const perValueSpread = (part: ChainPart, keep: ReadonlySet<ValueRef>, chained: readonly ChainedValue[], present: ReadonlySet<ValueRef>, up: readonly LevelDraw[]): ChainSpread => {
  const { draw } = part;
  const sel = part.sel.filter((s) => present.has(s.ref));
  const variance = (values: readonly ChainedValue[], levels: readonly LevelDraw[]): number => {
    const diagonal = diagonalVariance(values, levels, sel);
    if (diagonal !== null) return diagonal;
    const cov = chainCovariance(values, levels, sel.map((s) => s.ref));
    let v = 0;
    sel.forEach((a, i) => sel.forEach((b, j) => (v += a.c * b.c * ((cov[i] as number[])[j] as number))));
    return Math.max(0, v);
  };
  const total = Math.sqrt(variance(chained, [...up, draw]));
  const reads = up.length > 0 || chained.some((c) => !keep.has(c.ref));
  if (!reads) return { total, own: total };
  const fixed = chained.map((c) => (keep.has(c.ref) ? c : ({ ref: c.ref, value: c.value, own: 0, df: c.df, sensitivities: c.sensitivities } as ChainedValue)));
  return { total, own: Math.min(total, Math.sqrt(variance(fixed, [draw]))) };
};

/**
 * What a common closure alone gives the joint path: its values (in id order) and their index, each value's row of
 * `(I − S)⁻¹` (length `nv + nu + 1`, the levels' columns 0), the values' noise: the diagonal (own variance, or the
 * block's own entry) and the block pairs `i < j` symmetrised as chainCovariance does.
 */
type Joint = {
  chained: readonly ChainedValue[];
  valueIndex: ReadonlyMap<ValueRef, number>;
  rows: readonly Float64Array[];
  diag: Float64Array;
  pairs: readonly { i: number; j: number; c: number }[];
};

const jointOf = (chained: readonly ChainedValue[], nu: number): Joint => {
  const nv = chained.length;
  const n = nv + nu + 1;
  const valueIndex = new Map<ValueRef, number>();
  chained.forEach((v, i) => valueIndex.set(v.ref, i));
  const ia = Array.from({ length: nv }, (_, i) => Array.from({ length: nv }, (_, j) => (i === j ? 1 : 0)));
  const diag = new Float64Array(n);
  const raw = new Map<number, number>();
  chained.forEach((v, i) => {
    const row = ia[i] as number[];
    for (const ref in v.sensitivities) {
      const j = valueIndex.get(ref as ValueRef);
      if (j !== undefined && j !== i) row[j] = (row[j] as number) - (v.sensitivities[ref as ValueRef] as number);
    }
    const blockOwn = v.block?.covariance[v.ref];
    diag[i] = blockOwn ?? v.own * v.own;
    if (v.block !== undefined) {
      for (const ref in v.block.covariance) {
        const j = valueIndex.get(ref as ValueRef);
        if (j === undefined || j === i || chained[j]?.block?.id !== v.block.id) continue;
        raw.set(i * nv + j, v.block.covariance[ref as ValueRef] as number);
      }
    }
  });
  const pairs: { i: number; j: number; c: number }[] = [];
  for (const [k, c] of raw) {
    const i = Math.floor(k / nv);
    const j = k % nv;
    if (i < j) pairs.push({ i, j, c: (c + (raw.get(j * nv + i) ?? 0)) / 2 });
    else if (!raw.has(j * nv + i)) pairs.push({ i: j, j: i, c: c / 2 });
  }
  const rows = invert(ia).map((r) => {
    const row = new Float64Array(n);
    for (let j = 0; j < nv; j++) row[j] = r[j] as number;
    return row;
  });
  return { chained, valueIndex, rows, diag, pairs };
};

/**
 * The joint path over a common closure (`joint`) and common upstream draws `up` (in `upstream`'s order). Rows of
 * `M = (I − B)⁻¹` (chainCovariance's layers): the values' `(I − S)⁻¹` once, each upstream level's row by forward
 * substitution once (its sensitivities to earlier upstream levels, minus its term's members, R81), each part's own draw
 * a last row (its sensitivities to the upstream levels minus its term's members; without the reads its members only).
 * Noise as chainCovariance's: the values' own variances and block covariances, each level's posterior variance (R35's,
 * its prior the term's variance: without the reads over the part's members alone); without the reads only the part's
 * members and its own draw carry noise.
 */
const jointSpreads = (joint: Joint, up: readonly LevelDraw[], group: readonly { part: ChainPart; keys: readonly (readonly ValueRef[])[] }[]): ChainSpread[] => {
  const { chained, valueIndex, pairs } = joint;
  const nv = chained.length;
  const nu = up.length;
  const n = nv + nu + 1;
  const own = n - 1;
  const levelIndex = new Map<ValueRef, number>();
  up.forEach((l, k) => {
    if (levelIndex.has(l.ref)) throw new Error(`chainCovariance: ${l.ref} twice among the levels`);
    levelIndex.set(l.ref, nv + k);
  });
  const diag = Float64Array.from(joint.diag);
  const rows: Float64Array[] = [...joint.rows];
  /** `e_at + Σ b_j · row_j` over the targets `b` gives (dense, rows below `at`), into `row` (a new one if not given). */
  const rowOf = (at: number, b: Float64Array, row: Float64Array = new Float64Array(n)): Float64Array => {
    row.fill(0);
    row[at] = 1;
    for (let j = 0; j < at; j++) {
      const s = b[j] as number;
      if (s === 0) continue;
      const src = rows[j] as Float64Array;
      for (let k = 0; k < at; k++) row[k] = (row[k] as number) + s * (src[k] as number);
    }
    return row;
  };
  /**
   * A level's sensitivities to the upstream levels drawn before `before`, dense, into `b` (an observation is shifted only
   * by earlier levels' draws: math §12 as amended, ruling Q1).
   */
  const targetsOf = (l: LevelDraw, keys: readonly (readonly ValueRef[])[] | null, gains: readonly number[], before: number, b: Float64Array): void => {
    if (nu === 0) return;
    const obs = l.observations;
    obs.forEach((o, m) => {
      const sens = o.sensitivities;
      // observations sharing one sensitivities object (consecutive) read it once, at their summed gain
      if (m > 0 && (obs[m - 1] as LevelDraw['observations'][number]).sensitivities === sens) return;
      let g = gains[m] as number;
      for (let q = m + 1; q < obs.length && (obs[q] as LevelDraw['observations'][number]).sensitivities === sens; q++) g += gains[q] as number;
      if (g === 0) return;
      for (const ref of keys?.[m] ?? (Object.keys(sens) as ValueRef[])) {
        const lv = levelIndex.get(ref);
        if (lv === undefined || lv >= before) continue;
        b[lv] = (b[lv] as number) + g * (sens[ref] as number);
      }
    });
  };
  /** `Σ r_a r_b Σ_ab` over the noise; `keep` (when given) marks the only values carrying it, the upstream levels none then. */
  const quadratic = (r: Float64Array, keep: Uint8Array | null): number => {
    let v = 0;
    for (let i = 0; i < nv; i++) if (keep === null || keep[i] === 1) v += (r[i] as number) * (r[i] as number) * (diag[i] as number);
    for (const p of pairs) {
      if (keep !== null && !(keep[p.i] === 1 && keep[p.j] === 1)) continue;
      v += 2 * (r[p.i] as number) * (r[p.j] as number) * p.c;
    }
    if (keep === null) for (let k = nv; k < own; k++) v += (r[k] as number) * (r[k] as number) * (diag[k] as number);
    return v + (r[own] as number) * (r[own] as number) * (diag[own] as number);
  };
  const has = (ref: ValueRef): boolean => valueIndex.has(ref);
  /** A level's term (R45, R81) as a row over the values, `Σ c (I − S)⁻¹` rows of its members, into `term`. */
  const termRow = (l: LevelDraw, term: Float64Array): Float64Array => {
    term.fill(0);
    for (const x of termMembersOf(l, has)) {
      const src = rows[valueIndex.get(x.ref) as number] as Float64Array;
      for (let j = 0; j < nv; j++) term[j] = (term[j] as number) + x.c * (src[j] as number);
    }
    return term;
  };
  /** The level's row: `e_at + Σ b_j row_j − term`, into `row`. */
  const levelRow = (at: number, b: Float64Array, term: Float64Array, row: Float64Array): Float64Array => {
    rowOf(at, b, row);
    for (let j = 0; j < nv; j++) row[j] = (row[j] as number) - (term[j] as number);
    return row;
  };
  const term = new Float64Array(n);
  up.forEach((l, k) => {
    const at = nv + k;
    termRow(l, term);
    const members = termMembersOf(l, has).length;
    const { gains, variance } = levelPosterior(l, members === 0 ? 0 : quadratic(term, null));
    diag[at] = variance;
    const b = new Float64Array(n);
    targetsOf(l, null, gains, at, b);
    rows.push(levelRow(at, b, term, new Float64Array(n)));
  });
  /** `Σ c · (value row + level row)` over `sel` into `r`; the own draw's row `drawRow`, the upstream levels' rows where `levels`. */
  const selRow = (sel: readonly { ref: ValueRef; c: number }[], drawRef: ValueRef, drawRow: Float64Array, levels: boolean, r: Float64Array): Float64Array => {
    r.fill(0);
    const add = (c: number, src: Float64Array): void => {
      for (let k = 0; k < n; k++) r[k] = (r[k] as number) + c * (src[k] as number);
    };
    for (const s of sel) {
      add(s.c, rows[valueIndex.get(s.ref) as number] as Float64Array);
      const lv = levels && nu > 0 ? levelIndex.get(s.ref) : undefined;
      if (lv !== undefined) add(s.c, rows[lv] as Float64Array);
      if (s.ref === drawRef) add(s.c, drawRow);
    }
    return r;
  };
  // scratch shared by the parts (each part's figures computed before the next one starts)
  const keep = new Uint8Array(nv);
  const bTotal = new Float64Array(n);
  const none = new Float64Array(n);
  const drawRow = new Float64Array(n);
  const fixedRow = new Float64Array(n);
  const rTotal = new Float64Array(n);
  const rOwn = new Float64Array(n);
  return group.map(({ part, keys }) => {
    const { draw } = part;
    const sel = part.sel.filter((s) => valueIndex.has(s.ref));
    keep.fill(0);
    let kept = 0;
    for (const s of part.sel) {
      const i = valueIndex.get(s.ref);
      if (i !== undefined && keep[i] === 0) {
        keep[i] = 1;
        kept++;
      }
    }
    termRow(draw, term);
    const members = termMembersOf(draw, has).length;
    const withReads = levelPosterior(draw, members === 0 ? 0 : quadratic(term, null));
    diag[own] = withReads.variance;
    bTotal.fill(0);
    targetsOf(draw, keys, withReads.gains, own, bTotal);
    const r = selRow(sel, draw.ref, levelRow(own, bTotal, term, drawRow), true, rTotal);
    const total = Math.sqrt(Math.max(0, quadratic(r, null)));
    const reads = nu > 0 || kept < nv;
    if (!reads) return { total, own: total };
    // without the reads: every value outside the part's members fixed (the term's prior from the kept values only), no upstream level
    const alone = levelPosterior(draw, members === 0 ? 0 : quadratic(term, keep));
    diag[own] = alone.variance;
    const rf = selRow(sel, draw.ref, levelRow(own, none, term, fixedRow), false, rOwn);
    return { total, own: Math.min(total, Math.sqrt(Math.max(0, quadratic(rf, keep)))) };
  });
};

/**
 * `Var(Σ c · (value + level))` over `sel` where the chain covariance is diagonal: every value independent (no
 * sensitivity, no block) and every level unobserved (its prior, τ_W² + τ_S² · ν / (ν − 2), as chainCovariance's level
 * posterior without observations). Each ref's diagonal is its value's own² plus its level's prior; the sum runs in
 * chainCovariance's order, so the figure is the same to the bit. A level whose term holds other members (R81) takes
 * `termsDiagonal`. Null where the covariance is not diagonal.
 */
export const diagonalVariance = (values: readonly ChainedValue[], levels: readonly LevelDraw[], sel: readonly { ref: ValueRef; c: number }[]): number | null => {
  let ownTermsOnly = true;
  for (const l of levels) {
    if (l.observations.length > 0) return null;
    if (l.members !== undefined && !(l.members.length === 1 && l.members[0]?.ref === l.ref && l.members[0].c === 1)) ownTermsOnly = false;
  }
  const ownOf = new Map<ValueRef, number>();
  for (const c of values) {
    if (c.block !== undefined || !Number.isFinite(c.own)) return null;
    for (const _ in c.sensitivities) return null;
    ownOf.set(c.ref, c.own * c.own);
  }
  const priorOf = new Map<ValueRef, number>();
  for (const l of levels) priorOf.set(l.ref, l.tauRound * l.tauRound + l.tauSession * l.tauSession * tFactor(l.nu));
  if (!ownTermsOnly) return termsDiagonal(ownOf, priorOf, levels, sel);
  let v = 0;
  for (const s of sel) {
    const own = ownOf.get(s.ref);
    const prior = priorOf.get(s.ref);
    if (own === undefined && prior === undefined) throw new Error(`chainCovariance: ${s.ref} has no value and no level`);
    const d = own === undefined ? (prior as number) : prior === undefined ? own : own + prior;
    v += s.c * s.c * d;
  }
  return Math.max(0, v);
};

/**
 * `diagonalVariance` where a level's term holds other members than its own value (R81): each level `D_k − Σ c_km δ_m`,
 * `D_k` independent at `P_k + prior_k` (`P_k = Σ c_km² own_m²`), so the selection is `Σ_m a_m δ_m + Σ_k b_k D_k`.
 */
const termsDiagonal = (ownOf: ReadonlyMap<ValueRef, number>, priorOf: ReadonlyMap<ValueRef, number>, levels: readonly LevelDraw[], sel: readonly { ref: ValueRef; c: number }[]): number => {
  const byRef = new Map(levels.map((l) => [l.ref, l]));
  const a = new Map<ValueRef, number>();
  const b = new Map<ValueRef, number>();
  for (const s of sel) {
    const hasValue = ownOf.has(s.ref);
    const l = byRef.get(s.ref);
    if (!hasValue && l === undefined) throw new Error(`chainCovariance: ${s.ref} has no value and no level`);
    if (hasValue) a.set(s.ref, (a.get(s.ref) ?? 0) + s.c);
    if (l !== undefined) b.set(s.ref, (b.get(s.ref) ?? 0) + s.c);
  }
  let v = 0;
  for (const [ref, bk] of b) {
    const l = byRef.get(ref) as LevelDraw;
    let p = 0;
    for (const x of termMembersOf(l, (r) => ownOf.has(r))) {
      p += x.c * x.c * (ownOf.get(x.ref) as number);
      a.set(x.ref, (a.get(x.ref) ?? 0) - bk * x.c);
    }
    v += bk * bk * (p + (priorOf.get(ref) as number));
  }
  for (const [ref, am] of a) v += am * am * (ownOf.get(ref) as number);
  return Math.max(0, v);
};

/** The Student-t's predictive variance factor ν / (ν − 2) (math §3.2); 1 for ν ≤ 2 or ν = ∞. */
const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/**
 * A level's term members (R45; math §12 as amended, R81): its `members`, else its own value alone at `c` 1; a member
 * `has` gives no value (a fixed input) or at `c` 0 dropped.
 */
export const termMembersOf = (l: LevelDraw, has: (ref: ValueRef) => boolean): { ref: ValueRef; c: number }[] => (l.members ?? [{ ref: l.ref, c: 1 }]).filter((x) => x.c !== 0 && has(x.ref));

/**
 * R35's posterior of a term's round and session deviation `D = δ_T + u_round + u_session(target)` from its
 * observations (math §12 as amended, R81): its prior the term's layer-1 variance `termVar` (its members' chain
 * covariance; 0: the level alone) widened by the round and session spreads (their scales squared; the target's session
 * level at its Student-t predictive variance τ_S² · ν / (ν − 2), as sessionValue widens it, math §3.2); each
 * observation `D_k + e_k`. The gains of each observation and the posterior variance.
 */
export const levelPosterior = (l: LevelDraw, termVar = 0): { gains: number[]; variance: number } => {
  const s2 = l.tauSession * l.tauSession;
  const t2 = s2 * tFactor(l.nu);
  const prior = l.tauRound * l.tauRound + t2;
  const obs = l.observations;
  // unobserved: the order diagonalVariance sums in (own² + τ prior), so the figure is the same to the bit
  if (obs.length === 0) return { gains: [], variance: termVar === 0 ? prior : termVar + prior };
  // the term's learned deviation is common to every session, as the round level is
  const w2 = termVar + l.tauRound * l.tauRound;
  const n = obs.length;
  const isTarget = (session: string): boolean => l.target !== 'new' && session === l.target;
  // Cov(y) = (P + τ_W²) 11ᵀ + τ_S² [same session] + diag(variance); Cov(D, y_k) = P + τ_W² + τ_S² [session_k = target]
  const cy = new Float64Array(n * n);
  const cq = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = obs[i] as LevelDraw['observations'][number];
    cq[i] = w2 + (isTarget(a.session) ? t2 : 0);
    for (let j = 0; j < n; j++) cy[i * n + j] = w2 + (a.session === (obs[j] as LevelDraw['observations'][number]).session ? (isTarget(a.session) ? t2 : s2) : 0) + (i === j ? a.variance : 0);
  }
  const inv = invertSymmetricFlat(n, cy);
  const gains: number[] = [];
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let m = 0; m < n; m++) s = s + (cq[m] as number) * (inv[m * n + k] as number);
    gains.push(s);
  }
  return { gains, variance: posteriorVariance(l, w2, s2, t2) };
};

/**
 * The posterior variance of `A + u_target` (A the term's learned deviation with the round level, variance `w2`) in
 * information form, without `prior − explained`'s cancellation when the data is strong (R35's own order: the round
 * from every other session, each its session mean at variance τ_S² + 1/Σ(1/variance); widened by the target's session
 * level `t2`; updated by the target's own observations).
 */
const posteriorVariance = (l: LevelDraw, w2: number, s2: number, t2: number): number => {
  const isTarget = (session: string): boolean => l.target !== 'new' && session === l.target;
  const precision = new Map<string, number>();
  let own = 0;
  for (const o of l.observations) {
    if (isTarget(o.session)) own += 1 / o.variance;
    else precision.set(o.session, (precision.get(o.session) ?? 0) + 1 / o.variance);
  }
  let info = 0;
  for (const p of precision.values()) info += 1 / (s2 + 1 / p);
  const round = w2 === 0 ? 0 : 1 / (1 / w2 + info);
  const widened = round + t2;
  return widened === 0 ? 0 : 1 / (1 / widened + own);
};

/**
 * `invertSymmetric` over a flat row-major `n × n` matrix (consumed): the same operations in the same order (Gauss–Jordan
 * with partial pivoting, then symmetrised), so the same figures to the bit, without its allocations.
 */
const invertSymmetricFlat = (n: number, a: Float64Array): Float64Array => {
  const inv = new Float64Array(n * n);
  for (let i = 0; i < n; i++) inv[i * n + i] = 1;
  const swap = (m: Float64Array, r1: number, r2: number): void => {
    for (let j = 0; j < n; j++) {
      const t = m[r1 * n + j] as number;
      m[r1 * n + j] = m[r2 * n + j] as number;
      m[r2 * n + j] = t;
    }
  };
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r * n + col] as number) > Math.abs(a[pivot * n + col] as number)) pivot = r;
    const pv = a[pivot * n + col] as number;
    if (!Number.isFinite(pv) || pv === 0) throw new Error('estimation: singular matrix');
    if (pivot !== col) {
      swap(a, col, pivot);
      swap(inv, col, pivot);
    }
    for (let j = 0; j < n; j++) {
      a[col * n + j] = (a[col * n + j] as number) / pv;
      inv[col * n + j] = (inv[col * n + j] as number) / pv;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r * n + col] as number;
      if (f === 0) continue;
      for (let j = 0; j < n; j++) {
        a[r * n + j] = (a[r * n + j] as number) - f * (a[col * n + j] as number);
        inv[r * n + j] = (inv[r * n + j] as number) - f * (inv[col * n + j] as number);
      }
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const s = ((inv[i * n + j] as number) + (inv[j * n + i] as number)) / 2;
      inv[i * n + j] = s;
      inv[j * n + i] = s;
    }
  }
  return inv;
};
