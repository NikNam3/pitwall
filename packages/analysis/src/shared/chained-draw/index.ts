// The two-layer Monte Carlo draw (race model Plan 2 Task C7; math §8.1, §12; R39, R43, R45, R60, R68; C2, C39, C41):
// per simulated race, first the learned values (own spreads, sensitivities, blocks jointly), then each term's round and
// session deviation from R35's posterior, its kind-1 level that deviation minus the term's drawn members (math §12 as
// amended, R81). `chainedInput` builds what a race draws from the view; `drawRace` draws one race from its injected
// generator (C2). Its moments are `chainCovariance`'s (M2b) over both layers.
import {
  isDeferred,
  isPerRaceLength,
  known,
  type Association,
  type ChainedValue,
  type DrawScale,
  type EntryKey,
  type Known,
  type LevelDraw,
  type ProfileId,
  type ProfileValue,
  type ProfilesView,
  type RaceLength,
  type ValueRef,
} from '@pitwall/domain';
import type { AsOfView, DeepReadonly, Dependency, Estimator, Rng } from '@pitwall/engine/readers';
import { entryOf } from '../entries/index.ts';
import { levelPosterior, termMembersOf } from '../estimation/chain.ts';
import { rateLevel } from '../estimation/index.ts';
import { invert } from '../estimation/matrix.ts';
import { refinedId, type LiveOutput } from '../refine/index.ts';
import { scaleOf } from '../refine/secant.ts';

/**
 * The scale a value and its levels are drawn on (R93, math §12): `log` a positive quantity (range from 0, learned value
 * above 0), `logit` a share, `linear` every other. The domain's type (`ChainedValue.scale`, `LevelDraw.scale`).
 */
export type { DrawScale } from '@pitwall/domain';

/** What one race's draw reads: the learned values in chain order, then the levels (math §12). */
export type ChainedInput = { values: ChainedValue[]; levels: LevelDraw[] };

// ---------------------------------------------------------------------------------------------------------------------
// The input from the view

type Values = DeepReadonly<Record<ProfileId, Record<EntryKey, ProfileValue>>>;

/** The generated spreads' suffixes (a τ, a between spread, a race-length spread): spreads of a value, never drawn. */
const GENERATED = /\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/;

const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => {
  const at = ref.indexOf('|');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

/** The entry a held key belongs to: its key without `#<rl>`. */
const rootOf = (key: EntryKey): EntryKey => {
  const hash = key.indexOf('#');
  return hash < 0 ? key : key.slice(0, hash);
};

/** Whether a session at setting `rl` reads held key `key` (R68; review L7): a per-setting entry's `#<rl>` copy, else the pooled key. */
const readsKey = (key: EntryKey, rl: RaceLength | 'unknown'): boolean => {
  if (GENERATED.test(key)) return false;
  const root = rootOf(key);
  const e = entryOf(root);
  if (e === undefined || !isPerRaceLength(e) || rl === 'unknown') return key === root;
  return key === `${root}#${rl}`;
};

/** The ref a read of `ref` resolves to at setting `rl` (R68: as refinement's reads resolve it, `<key>#<rl>` for a per-setting entry). */
const refAt = (ref: ValueRef, rl: RaceLength | 'unknown'): ValueRef => {
  if (rl === 'unknown') return ref;
  const [profile, key] = splitRef(ref);
  if (key.includes('#')) return ref;
  const e = entryOf(key);
  return e !== undefined && isPerRaceLength(e) ? `${profile}|${key}#${rl}` : ref;
};

/** The profiles the roles name (C62c): the track, every car, compound and driver; an unassigned human role reads driver defaults. */
const roleProfiles = (a: DeepReadonly<Association>): ProfileId[] => {
  const out = new Set<ProfileId>([a.track]);
  for (const c of a.car) if (c !== null) out.add(c);
  for (const t of Object.values(a.tyre)) if (t !== null && t !== undefined) out.add(t);
  for (const d of a.aiDriver) if (d !== null) out.add(d);
  for (const d of a.humanDriver) out.add(d ?? 'driver:defaults');
  return [...out];
};

/**
 * Whether a ref is deferred (R31, R57; R92): an inter or wet value, or a deferred key, read as a point at its declared
 * default and never drawn (review N6). A key no unit declares is not.
 */
const isDeferredRef = (ref: ValueRef): boolean => {
  const [profile, key] = splitRef(ref);
  const e = entryOf(rootOf(key));
  return e !== undefined && isDeferred(e, profile, key);
};

/** A held known value as the draw reads it, with its scale and linear total spread (R93); undefined where the snapshot holds none. */
const chainedOf = (values: Values, ref: ValueRef): ChainedValue | undefined => {
  const [profile, key] = splitRef(ref);
  const byKey = Object.hasOwn(values, profile) ? values[profile] : undefined;
  const v = byKey !== undefined && Object.hasOwn(byKey, key) ? byKey[key] : undefined;
  if (v === undefined || !v.value.known) return undefined;
  return {
    ref,
    value: v.value.value,
    own: v.own,
    df: v.df,
    sensitivities: { ...v.sensitivities },
    ...(v.block !== undefined && { block: { id: v.block.id, covariance: { ...v.block.covariance } } }),
    scale: scaleOf(entryOf(rootOf(key)), v.value.value),
    total: v.total,
  };
};

/** A level with its observations' reads resolved at the race's setting (as refinement's `readWith` resolved them). */
const levelAt = (l: DeepReadonly<LevelDraw>, rl: RaceLength | 'unknown'): LevelDraw => ({
  ref: l.ref,
  target: l.target,
  tauRound: l.tauRound,
  tauSession: l.tauSession,
  nu: l.nu,
  rate: l.rate,
  observations: l.observations.map((o) => {
    const sensitivities: Record<ValueRef, number> = {};
    for (const [r, s] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
      const at = refAt(r, rl);
      sensitivities[at] = (sensitivities[at] ?? 0) + s;
    }
    return { session: o.session, value: o.value, variance: o.variance, ...(o.events !== undefined && { events: o.events }), ...(o.exposure !== undefined && { exposure: o.exposure }), sensitivities };
  }),
  ...(l.members !== undefined && { members: l.members.map((x) => ({ ref: refAt(x.ref, rl), c: x.c })) }),
});

/**
 * `values` in chain order, as groups: every value after each value its sensitivities name (stable otherwise), values that
 * read each other, directly or through others (R44: an observation subtracts any learned value, also a later one's),
 * together in one group (R99; the strongly connected components, Tarjan). A value in no loop is a group of its own.
 */
const chainGroups = (values: readonly ChainedValue[]): ChainedValue[][] => {
  const byRef = new Map(values.map((v) => [v.ref, v]));
  const found = new Map<ValueRef, number>();
  const low = new Map<ValueRef, number>();
  const open: ChainedValue[] = [];
  const isOpen = new Set<ValueRef>();
  const out: ChainedValue[][] = [];
  const visit = (v: ChainedValue): void => {
    const at = found.size;
    found.set(v.ref, at);
    low.set(v.ref, at);
    open.push(v);
    isOpen.add(v.ref);
    for (const r of Object.keys(v.sensitivities) as ValueRef[]) {
      const w = byRef.get(r);
      if (w === undefined || r === v.ref) continue;
      if (!found.has(r)) visit(w);
      if (isOpen.has(r)) low.set(v.ref, Math.min(low.get(v.ref) as number, low.get(r) as number));
    }
    if (low.get(v.ref) !== at) return;
    const group = open.splice(open.indexOf(v));
    for (const w of group) isOpen.delete(w.ref);
    out.push(group);
  };
  for (const v of values) if (!found.has(v.ref)) visit(v);
  return out;
};

/** The reads a unit calling `chainedInput` declares (C41): each estimator's refined output, the decisions (profiles) and the session (its setting). */
export const chainedReads = (estimators: readonly Estimator<unknown>[]): Dependency[] => [...estimators.map((e) => ({ calculator: refinedId(e.id) })), 'decisions', 'session'];

/**
 * The draw's inputs from the view (math §12; R39, R45, R60, R68; review C8, F7, L7, M6, O3, P3): the run snapshot's
 * values of the profiles the roles name at the race's setting (`<key>#<rl>` for a per-setting entry, the pooled key at an
 * unknown setting; spreads never), and every value any of them, a block or a level's observation reads, transitively
 * (population values included, as `δ_diff` and `driver-pace.ratingGuess`), in chain order. A term's members (R45,
 * `termMembers`) are values of these profiles, so all of them are drawn. The levels: each estimator's refined output
 * (`refined:<id>`), `levels` for this session (`'live'`), `nextLevels` for the next one (`'next'`, the planning pass;
 * review P3), their observations' reads at the race's setting. A unit calling it declares `chainedReads(estimators)`.
 *
 * The as-of form (review A17): the setting is `view.fixed`'s (a planning round's assumed race-length setting in
 * `asOfEnded`). Each value carries its scale and its linear total spread (R93). Deferred refs (R31, R57; R92) are left
 * out: a drawn value reading one reads it as its fixed input (review N6).
 */
export function chainedInput(view: DeepReadonly<AsOfView>, estimators: readonly Estimator<unknown>[], target: 'live' | 'next' = 'live'): Known<ChainedInput> {
  if (!view.profiles.known) return view.profiles;
  const rl = view.fixed.raceLength;
  const levels: LevelDraw[] = [];
  const levelRefs = new Set<ValueRef>();
  for (const e of estimators) {
    const out = view.outputs.get(refinedId(e.id)) as Known<DeepReadonly<LiveOutput>> | undefined;
    if (out === undefined) return { known: false, reason: 'notApplicable' } as Known<ChainedInput>;
    if (!out.known) return out;
    for (const l of target === 'live' ? out.value.levels : out.value.nextLevels) {
      if (levelRefs.has(l.ref)) throw new Error(`chainedInput: ${l.ref} has two levels`);
      levelRefs.add(l.ref);
      levels.push(levelAt(l, rl));
    }
  }
  // the levels' refs and their observations' reads: the walk's second part
  const levelQueue: ValueRef[] = [];
  for (const l of levels) {
    levelQueue.push(l.ref);
    for (const o of l.observations) for (const r of Object.keys(o.sensitivities) as ValueRef[]) levelQueue.push(r);
  }
  const found = drawnValuesOf(view.profiles.value as DeepReadonly<ProfilesView>, rl, levelQueue);
  // each level moves its value on that value's scale (R93); a level naming no drawn value is linear
  const scaled = levels.map((l) => ({ ...l, scale: found.byRef.get(l.ref)?.scale ?? 'linear' }));
  return known({ values: found.ordered, levels: scaled }, 0);
}

/** One walk's drawn values: by ref, and in chain order (read-only: shared by every call with the same walk). */
type Walk = { levelQueue: readonly ValueRef[]; byRef: ReadonlyMap<ValueRef, ChainedValue>; ordered: ChainedValue[] };

/** The walks kept per run snapshot (its profiles view, fixed for a run, C62a) and setting; a few, newest first. */
const WALKS = new WeakMap<object, Map<string, Walk[]>>();
const WALKS_KEPT = 4;

/**
 * The values the draw holds (R39, R45, R60): the role profiles' values at setting `rl`, then the levels' refs and their
 * observations' reads (`levelQueue`), then everything any of them and their blocks read, transitively, in that order
 * (deferred refs left out, review N6), and in chain order. A pure function of the run snapshot, the setting and
 * `levelQueue`, so a walk is kept per snapshot and found again for the same `levelQueue`.
 */
function drawnValuesOf(profiles: DeepReadonly<ProfilesView>, rl: RaceLength | 'unknown', levelQueue: readonly ValueRef[]): Walk {
  let bySetting = WALKS.get(profiles);
  if (bySetting === undefined) WALKS.set(profiles, (bySetting = new Map()));
  let kept = bySetting.get(rl);
  if (kept === undefined) bySetting.set(rl, (kept = []));
  const same = (w: Walk): boolean => w.levelQueue.length === levelQueue.length && w.levelQueue.every((r, i) => r === levelQueue[i]);
  const hit = kept.find(same);
  if (hit !== undefined) return hit;
  const values = profiles.values as Values;
  // the role profiles' values at the setting, then everything they, their blocks and the levels' observations read
  const queue: ValueRef[] = [];
  for (const profile of roleProfiles(profiles.association)) {
    const byKey = Object.hasOwn(values, profile) ? values[profile] : undefined;
    if (byKey === undefined) continue;
    for (const key of Object.keys(byKey)) if (readsKey(key, rl)) queue.push(`${profile}|${key}`);
  }
  queue.push(...levelQueue);
  const found = new Map<ValueRef, ChainedValue>();
  const missing = new Set<ValueRef>();
  for (let i = 0; i < queue.length; i++) {
    const ref = queue[i] as ValueRef;
    if (found.has(ref) || missing.has(ref)) continue;
    const c = isDeferredRef(ref) ? undefined : chainedOf(values, ref);
    if (c === undefined) {
      missing.add(ref);
      continue;
    }
    found.set(ref, c);
    queue.push(...(Object.keys(c.sensitivities) as ValueRef[]));
    if (c.block !== undefined) queue.push(...(Object.keys(c.block.covariance) as ValueRef[]));
  }
  const walk: Walk = { levelQueue: [...levelQueue], byRef: found, ordered: chainGroups([...found.values()]).flat() };
  kept.unshift(walk);
  if (kept.length > WALKS_KEPT) kept.pop();
  return walk;
}

// ---------------------------------------------------------------------------------------------------------------------
// The draw

/** The refs `drawRace`'s array holds, in its order: every value's ref, then every level's ref that names no value. */
export function drawnRefs(input: ChainedInput): ValueRef[] {
  return planOf(input).refs;
}

/** A normal level's draw: `c + Σ a·d + sd · z`, `d` its term members' deviations (`a` = −c_m) and the earlier levels' draws. */
type NormalLevel = { rate: false; c: number; vIdx: Int32Array; vA: Float64Array; lIdx: Int32Array; lA: Float64Array; sd: number; nu: number };
/** One count observation of a count level: `events` over its exposure at the base rate, shifted by earlier levels' draws. */
type RateObs = { events: number; logExposure: number; target: boolean; lIdx: Int32Array; lS: Float64Array };
/**
 * A count level (R43; ruling C): the term's log-rate deviation `D_log` through `rateLevel`, prior `0 ± √(P / v̂² + τ_round²)`
 * (`priorSd`), the level `D_log + Σ a·δ_m` (`a` = −c_m / v̂, R35 linearised as `rateSessionValue`); `none`: no level (v̂ ≤ 0,
 * as `rateSessionValue` keeps the learned value).
 */
type RateLevel = { rate: true; none: boolean; obs: RateObs[]; priorSd: number; vIdx: Int32Array; vA: Float64Array; tauSession: number; nu: number };

/**
 * Values that read each other (R99): `members` at `start` of the chain order, contiguous, and `inverse` =
 * `(I − S)⁻¹` over their reads of each other (row-major); their `sIdx` hold only their reads outside the loop.
 */
type Loop = { start: number; members: Int32Array; inverse: Float64Array };

type Plan = {
  refs: ValueRef[];
  nv: number;
  mean: Float64Array;
  order: Int32Array;
  /** The loops in the chain order (R99). */
  loops: Loop[];
  sIdx: Int32Array[];
  sVal: Float64Array[];
  own: Float64Array;
  df: Float64Array;
  inBlock: Int32Array;
  blocks: { members: Int32Array; chol: Float64Array; df: number }[];
  levels: (NormalLevel | RateLevel)[];
  /** Per value its scale (R93): `LINEAR`, `LOG` or `LOGIT`; per log or logit value `k = σ_w / σ_lin`, ½ σ_w² (log) and logit(v̂) (logit). */
  scale: Int8Array;
  k: Float64Array;
  half: Float64Array;
  centre: Float64Array;
  /** Per level the scale of the value it moves (its own `scale`, else its value's), and that value's index (−1: none). */
  levelScale: Int8Array;
  levelValue: Int32Array;
  levelRefs: ValueRef[];
  /**
   * Per level 1 where its term is its value alone (R97), 2 where a log-scale term has other members (R98: layer 1's log
   * deviation its members' own, weighted), else 0 (a share's term with other members: R95's combination of the linear level).
   */
  levelOwn: Uint8Array;
  /** Per log-scale level (R95) `k = σ_w / σ_lin` and ½ σ_w², `σ_lin` the level's linear spread (its posterior sd). */
  levelK: Float64Array;
  levelHalf: Float64Array;
  /** Per output ref: its value's index (−1: none), its level's index (−1: none), whether its level is a count level. */
  outValue: Int32Array;
  outLevel: Int32Array;
};

const LINEAR = 0;
const LOG = 1;
const LOGIT = 2;

const scaleCode = (s: DrawScale | undefined): number => (s === 'log' ? LOG : s === 'logit' ? LOGIT : LINEAR);

/** The logistic function, without overflow for large |x|. */
const logistic = (x: number): number => {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
};

const logit = (p: number): number => Math.log(p / (1 - p));

/**
 * A log or logit value's constants (R93, math §12). Log: `σ_w² = log(1 + (σ_lin / v̂)²)`, `k = σ_w / σ_lin` (its limit
 * 1 / v̂ at σ_lin = 0), the draw `v̂ · exp(k · x − ½ σ_w²)`. Logit: the same rule on the logit, `k` the logit's slope at
 * v̂, `1 / (v̂ (1 − v̂))`, the draw `logistic(logit v̂ + k · x)`. A value whose v̂ lies outside its scale's domain is
 * drawn linear.
 */
const scaleConstants = (scale: number, vHat: number, sigmaLin: number): { scale: number; k: number; half: number; centre: number } => {
  if (scale === LOG && vHat > 0) {
    if (!(sigmaLin > 0)) return { scale, k: 1 / vHat, half: 0, centre: 0 };
    const sw2 = Math.log1p((sigmaLin / vHat) ** 2);
    return { scale, k: Math.sqrt(sw2) / sigmaLin, half: sw2 / 2, centre: 0 };
  }
  if (scale === LOGIT && vHat > 0 && vHat < 1) return { scale, k: 1 / (vHat * (1 - vHat)), half: 0, centre: logit(vHat) };
  return { scale: LINEAR, k: 1, half: 0, centre: 0 };
};

const plans = new WeakMap<ChainedInput, Plan>();

const planOf = (input: ChainedInput): Plan => {
  let p = plans.get(input);
  if (p === undefined) {
    p = compile(input);
    plans.set(input, p);
  }
  return p;
};

/** The Student-t's predictive variance factor ν / (ν − 2) (math §3.2); 1 for ν ≤ 2 or ν = ∞. */
const tFactor = (nu: number): number => (Number.isFinite(nu) && nu > 2 ? nu / (nu - 2) : 1);

/** A pinned session deviation for the count level's own-session step (as refinement's `rateSessionValue`). */
const PINNED_SCALE = 1e-6;

/** The Cholesky factor of a positive semi-definite matrix (row-major, lower); a pivot below 1e-12 of the largest diagonal is a tie (Σ C_c = 0) and draws nothing. */
const cholesky = (a: readonly number[][]): Float64Array => {
  const n = a.length;
  const l = new Float64Array(n * n);
  let maxDiag = 0;
  for (let i = 0; i < n; i++) maxDiag = Math.max(maxDiag, (a[i] as number[])[i] as number);
  for (let j = 0; j < n; j++) {
    let d = (a[j] as number[])[j] as number;
    for (let k = 0; k < j; k++) d -= (l[j * n + k] as number) ** 2;
    if (d <= 1e-12 * maxDiag) continue;
    const ljj = Math.sqrt(d);
    l[j * n + j] = ljj;
    for (let i = j + 1; i < n; i++) {
      let s = (a[i] as number[])[j] as number;
      for (let k = 0; k < j; k++) s -= (l[i * n + k] as number) * (l[j * n + k] as number);
      l[i * n + j] = s / ljj;
    }
  }
  return l;
};

/**
 * `Var(Σ c δ_m)` over layer 1 (chainCovariance's, own² on the diagonal, a block's covariance among its members):
 * `w = cᵀ (I − S)⁻¹` by back substitution in reverse chain order (a loop's members at once, R99), then `wᵀ Σ_ε w`.
 */
const memberVariance = (members: readonly { i: number; c: number }[], nv: number, order: Int32Array, loops: readonly Loop[], sIdx: readonly Int32Array[], sVal: readonly Float64Array[], own: Float64Array, inBlock: Int32Array, blockCov: readonly { members: Int32Array; cov: number[][] }[]): number => {
  const w = new Float64Array(nv);
  for (const m of members) w[m.i] = (w[m.i] as number) + m.c;
  let next = loops.length - 1;
  for (let o = nv - 1; o >= 0; o--) {
    const loop = loops[next];
    if (loop !== undefined && o === loop.start + loop.members.length - 1) {
      const m = loop.members.length;
      const at = Float64Array.from(loop.members, (i) => w[i] as number);
      for (let a = 0; a < m; a++) {
        let x = 0;
        for (let c = 0; c < m; c++) x += (loop.inverse[c * m + a] as number) * (at[c] as number);
        w[loop.members[a] as number] = x;
      }
      next--;
    }
    const i = order[o] as number;
    const wi = w[i] as number;
    if (wi === 0) continue;
    const idx = sIdx[i] as Int32Array;
    const s = sVal[i] as Float64Array;
    for (let k = 0; k < idx.length; k++) w[idx[k] as number] = (w[idx[k] as number] as number) + (s[k] as number) * wi;
  }
  let v = 0;
  for (let i = 0; i < nv; i++) if (inBlock[i] === -1) v += (w[i] as number) * (w[i] as number) * (own[i] as number) * (own[i] as number);
  for (const b of blockCov) {
    for (let a = 0; a < b.members.length; a++) {
      const wa = w[b.members[a] as number] as number;
      if (wa === 0) continue;
      for (let c = 0; c < b.members.length; c++) v += wa * ((b.cov[a] as number[])[c] as number) * (w[b.members[c] as number] as number);
    }
  }
  return Math.max(0, v);
};

const compile = (input: ChainedInput): Plan => {
  const nv = input.values.length;
  const valueIndex = new Map<ValueRef, number>();
  input.values.forEach((v, i) => {
    if (valueIndex.has(v.ref)) throw new Error(`drawRace: ${v.ref} twice among the values`);
    valueIndex.set(v.ref, i);
  });
  const levelIndex = new Map<ValueRef, number>();
  input.levels.forEach((l, k) => {
    if (levelIndex.has(l.ref)) throw new Error(`drawRace: ${l.ref} twice among the levels`);
    levelIndex.set(l.ref, k);
  });
  // layer 1: each value's sensitivities to the values (a ref no value carries is a fixed input), in chain order
  const sIdx: Int32Array[] = [];
  const sVal: Float64Array[] = [];
  const own = new Float64Array(nv);
  const df = new Float64Array(nv);
  const mean = new Float64Array(nv);
  const scale = new Int8Array(nv);
  const k = new Float64Array(nv);
  const half = new Float64Array(nv);
  const centre = new Float64Array(nv);
  input.values.forEach((v, i) => {
    const c = scaleConstants(scaleCode(v.scale), v.value, v.total ?? v.own);
    scale[i] = c.scale;
    k[i] = c.k;
    half[i] = c.half;
    centre[i] = c.centre;
  });
  const groups = chainGroups(input.values).map((g) => g.map((v) => valueIndex.get(v.ref) as number));
  const order = Int32Array.from(groups.flat());
  const loops: Loop[] = [];
  const loopOf = new Int32Array(nv).fill(-1);
  let start = 0;
  for (const g of groups) {
    if (g.length > 1) {
      for (const i of g) loopOf[i] = loops.length;
      const within = g.map((i) => g.map((j) => (i === j ? 1 : -((input.values[i] as ChainedValue).sensitivities[(input.values[j] as ChainedValue).ref] ?? 0))));
      loops.push({ start, members: Int32Array.from(g), inverse: Float64Array.from(invert(within).flat()) });
    }
    start += g.length;
  }
  input.values.forEach((v, i) => {
    const idx: number[] = [];
    const s: number[] = [];
    for (const [ref, x] of Object.entries(v.sensitivities) as [ValueRef, number][]) {
      const j = valueIndex.get(ref);
      if (j === undefined || j === i || x === 0) continue;
      if (loopOf[i] !== -1 && loopOf[i] === loopOf[j]) continue; // within its loop: the loop's inverse
      idx.push(j);
      s.push(x);
    }
    sIdx.push(Int32Array.from(idx));
    sVal.push(Float64Array.from(s));
    own[i] = v.own;
    df[i] = v.df;
    mean[i] = v.value;
  });
  // blocks: their members' noise jointly (the Cholesky factor of the block's covariance, symmetrised)
  const inBlock = new Int32Array(nv).fill(-1);
  const byId = new Map<string, number[]>();
  input.values.forEach((v, i) => {
    if (v.block === undefined) return;
    byId.set(v.block.id, [...(byId.get(v.block.id) ?? []), i]);
  });
  const blocks: Plan['blocks'] = [];
  const blockCov: { members: Int32Array; cov: number[][] }[] = [];
  for (const members of byId.values()) {
    const cov = members.map((i) =>
      members.map((j) => {
        const a = input.values[i] as ChainedValue;
        const b = input.values[j] as ChainedValue;
        if (i === j) return a.block?.covariance[a.ref] ?? a.own * a.own;
        return ((a.block?.covariance[b.ref] ?? 0) + (b.block?.covariance[a.ref] ?? 0)) / 2;
      }),
    );
    const b = blocks.length;
    for (const i of members) inBlock[i] = b;
    blocks.push({ members: Int32Array.from(members), chol: cholesky(cov), df: (input.values[members[0] as number] as ChainedValue).df });
    blockCov.push({ members: Int32Array.from(members), cov });
  }
  const levels = input.levels.map((l, k): NormalLevel | RateLevel => {
    // the term's deviation D from R35's posterior (math §12 as amended, R81): its prior the members' layer-1 variance
    // widened by the τs; its observations shifted only by earlier levels' draws (ruling Q1); the level D − Σ c δ_m
    const members = termMembersOf(l, (ref) => valueIndex.has(ref)).map((x) => ({ i: valueIndex.get(x.ref) as number, c: x.c }));
    const termVar = members.length === 0 ? 0 : memberVariance(members, nv, order, loops, sIdx, sVal, own, inBlock, blockCov);
    if (l.rate) {
      // a count term on the log-rate (R43): R35 linearised at its learned value v̂, as rateSessionValue (ruling C)
      const vi = valueIndex.get(l.ref);
      const vHat = vi === undefined ? 1 : (mean[vi] as number);
      const none = vi !== undefined && !(vHat > 0);
      const v = new Map<number, number>();
      if (!none) for (const m of members) v.set(m.i, (v.get(m.i) ?? 0) - m.c / vHat);
      const counts = l.observations.filter((o) => o.events !== undefined && o.exposure !== undefined);
      return {
        rate: true,
        none,
        priorSd: none ? 0 : Math.sqrt(termVar / (vHat * vHat) + l.tauRound * l.tauRound),
        vIdx: Int32Array.from(v.keys()),
        vA: Float64Array.from(v.values()),
        tauSession: l.tauSession,
        nu: l.nu,
        obs: counts.map((o) => {
          // shifted only by earlier levels' draws (ruling Q1)
          const lv = new Map<number, number>();
          for (const [ref, s] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
            const lj = levelIndex.get(ref);
            if (lj !== undefined && lj < k) lv.set(lj, (lv.get(lj) ?? 0) + s);
          }
          const events = o.events as number;
          // the base rate the observation was measured against: log(max(events, ½) / exposure) − value
          const logBase = Math.log(Math.max(events, 0.5) / (o.exposure as number)) - o.value;
          return {
            events,
            logExposure: Math.log(o.exposure as number) + logBase,
            target: l.target !== 'new' && o.session === l.target,
            lIdx: Int32Array.from(lv.keys()),
            lS: Float64Array.from(lv.values()),
          };
        }),
      };
    }
    const { gains, variance } = levelPosterior(l, termVar);
    const v = new Map<number, number>();
    const lv = new Map<number, number>();
    for (const m of members) v.set(m.i, (v.get(m.i) ?? 0) - m.c);
    let c = 0;
    l.observations.forEach((o, m) => {
      const g = gains[m] as number;
      if (g === 0) return;
      c += g * o.value;
      for (const [ref, s] of Object.entries(o.sensitivities) as [ValueRef, number][]) {
        const lj = levelIndex.get(ref);
        if (lj !== undefined && lj < k) lv.set(lj, (lv.get(lj) ?? 0) + g * s);
      }
    });
    return { rate: false, c, vIdx: Int32Array.from(v.keys()), vA: Float64Array.from(v.values()), lIdx: Int32Array.from(lv.keys()), lA: Float64Array.from(lv.values()), sd: Math.sqrt(variance), nu: l.nu };
  });
  const refs = [...input.values.map((v) => v.ref), ...input.levels.filter((l) => !valueIndex.has(l.ref)).map((l) => l.ref)];
  const levelScale = Int8Array.from(
    input.levels.map((l) => {
      const vi = valueIndex.get(l.ref);
      // a log or logit level only where its value is drawn on that scale (its constants hold v̂'s domain)
      return vi === undefined ? LINEAR : l.scale === undefined ? (scale[vi] as number) : scaleCode(l.scale) === scale[vi] ? (scale[vi] as number) : LINEAR;
    }),
  );
  // R97 (math §12) for a log or logit term that is its value alone; R98 for a log-scale term with other members (its
  // layer-1 log deviation from its members' own logs, weighted); a share's term with other members keeps R95's combination
  // of the linear `D − Σ c δ_m`
  const levelOwn = Uint8Array.from(
    input.levels.map((l, li) => {
      const members = termMembersOf(l, (ref) => valueIndex.has(ref));
      if (members.length === 1 && (members[0] as { ref: ValueRef }).ref === l.ref) return 1;
      return levelScale[li] === LOG ? 2 : 0;
    }),
  );
  // a log-scale level's constants (R95): its value's layer-1 rule with the level's own linear spread
  const levelK = new Float64Array(levels.length);
  const levelHalf = new Float64Array(levels.length);
  levels.forEach((l, li) => {
    if (l.rate || levelScale[li] !== LOG) return;
    const c = scaleConstants(LOG, mean[valueIndex.get((input.levels[li] as LevelDraw).ref) as number] as number, l.sd);
    levelK[li] = c.k;
    levelHalf[li] = c.half;
  });
  return {
    refs,
    nv,
    mean,
    order,
    loops,
    sIdx,
    sVal,
    own,
    df,
    inBlock,
    blocks,
    levels,
    scale,
    k,
    half,
    centre,
    levelScale,
    levelValue: Int32Array.from(input.levels.map((l) => valueIndex.get(l.ref) ?? -1)),
    levelRefs: input.levels.map((l) => l.ref),
    levelOwn,
    levelK,
    levelHalf,
    outValue: Int32Array.from(refs.map((r) => valueIndex.get(r) ?? -1)),
    outLevel: Int32Array.from(refs.map((r) => levelIndex.get(r) ?? -1)),
  };
};

/** Above this ν (or df) the Student-t is the normal to the draw's precision. */
const NORMAL_NU = 1e4;

/** The draws of one race from its generator: standard normals (Box–Muller, the pair's second kept), gammas, Student-t. */
const sampler = (rng: Rng) => {
  let spare = Number.NaN;
  const normal = (): number => {
    if (!Number.isNaN(spare)) {
      const z = spare;
      spare = Number.NaN;
      return z;
    }
    const r = Math.sqrt(-2 * Math.log(1 - rng.next()));
    const a = 2 * Math.PI * rng.next();
    spare = r * Math.sin(a);
    return r * Math.cos(a);
  };
  /** Gamma(shape, 1), Marsaglia–Tsang (shape < 1 by the boost). */
  const gamma = (shape: number): number => {
    if (shape < 1) return gamma(shape + 1) * Math.pow(1 - rng.next(), 1 / shape);
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const x = normal();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = rng.next();
      if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  /** The Student-t's mixing factor √(ν / χ²_ν): a normal times it is t_ν; 1 for df 0 (the normal) or a large ν. */
  const tScale = (nu: number): number => (nu > 0 && nu < NORMAL_NU ? Math.sqrt(nu / (2 * gamma(nu / 2))) : 1);
  return { normal, tScale };
};

/** The row-major square matrix `m` times `x`. */
const times = (m: Float64Array, x: Float64Array): Float64Array => {
  const n = x.length;
  const out = new Float64Array(n);
  for (let a = 0; a < n; a++) {
    let y = 0;
    for (let c = 0; c < n; c++) y += (m[a * n + c] as number) * (x[c] as number);
    out[a] = y;
  }
  return out;
};

/**
 * One race's values (math §12; R39): per ref of `drawnRefs(input)`, its drawn value plus its level's draw where it has
 * one (a count level multiplies: value × exp(level), R43; a level naming no value: the level's draw).
 *
 * Layer 1: `δ_i = Σ_j s_ij δ_j + σ_own,i · z_i` in chain order, `z` Student-t with its df (normal for df 0; ruling Q3:
 * `own` a Student-t scale), a block's noise jointly (its covariance's Cholesky factor, one t mixing factor), values that read each other
 * solved together (R99: `x = (I − S)⁻¹ (ε + reads outside the loop)`, each drawn on its own scale from its `x`). Layer 2
 * (math §12 as amended, R81): each term's (R45, `termMembersOf`) round and session deviation `D` from R35's posterior
 * (`levelPosterior`: prior its members' layer-1 variance widened by its round and session τ, its observations shifted
 * only by earlier levels' draws, ruling Q1), drawn as the posterior mean plus its posterior sd times a Student-t (its
 * ν) of unit variance for an additive value, a normal for a log or logit value (R95); the level `D − Σ c δ_m`, so the term's value is R35's draw whatever layer 1 drew and the moments
 * are `chainCovariance`'s; a log or logit term that is its value alone has its level as that deviation on its own scale
 * (R97, `levelOnScale`), so the term is R35's draw on that scale too (later levels' observations shift by the linear
 * `D − Σ c δ_m`); one with other members combines the linear level by R95 (`withLevel`). A count level on
 * the log-rate through `rateLevel`, given the drawn reads.
 *
 * Scales (R93, math §12): a log-scale value is drawn `v̂ · exp(w − ½ σ_w²)`, `w = (σ_w / σ_lin) · (Σ s·δ + σ_own · z)`,
 * `z` normal (log-normal, moment-matched, mean v̂); a share by the same rule on the logit; the deviation `δ` handed on to
 * later values and level members is `draw − v̂`, in the entry's unit; a level follows its value's layer-1 rule (R95, `withLevel`).
 */
export function drawRace(input: ChainedInput, rng: Rng): Float64Array {
  const p = planOf(input);
  const { normal, tScale } = sampler(rng);
  const nv = p.nv;
  const eps = new Float64Array(nv);
  // layer 1's noise: blocks jointly, every other value its own
  for (const b of p.blocks) {
    const m = b.members.length;
    const z = new Float64Array(m);
    for (let i = 0; i < m; i++) z[i] = normal();
    const t = tScale(b.df);
    for (let i = 0; i < m; i++) {
      let s = 0;
      for (let k = 0; k <= i; k++) s += (b.chol[i * m + k] as number) * (z[k] as number);
      const member = b.members[i] as number;
      // a log or logit member's z is normal (R93); the block's t mixing factor acts on its linear members
      eps[member] = p.scale[member] === LINEAR ? s * t : s;
    }
  }
  for (let i = 0; i < nv; i++) {
    if (p.inBlock[i] !== -1) continue;
    const own = p.own[i] as number;
    eps[i] = own === 0 ? 0 : p.scale[i] === LINEAR ? own * normal() * tScale(p.df[i] as number) : own * normal();
  }
  // each value's deviation from v̂ in its entry's unit (R93: a log or logit value's draw − v̂), in chain order; a log or
  // logit value's draw also on its own scale (`arg`: `ln(draw / v̂)`, a share's `logit(draw)`), which a level combines
  // with: `v̂ + δ` loses a draw far in its tail (a share's below ~1e-17 rounds to 0)
  const delta = new Float64Array(nv);
  const arg = new Float64Array(nv);
  /** Value i's noise plus its reads' deviations (of a loop's member: its reads outside the loop). */
  const linear = (i: number): number => {
    let d = eps[i] as number;
    const idx = p.sIdx[i] as Int32Array;
    const s = p.sVal[i] as Float64Array;
    for (let k = 0; k < idx.length; k++) d += (s[k] as number) * (delta[idx[k] as number] as number);
    return d;
  };
  let nextLoop = 0;
  let solved: Float64Array | undefined;
  let from = 0;
  for (let o = 0; o < nv; o++) {
    const i = p.order[o] as number;
    const loop = p.loops[nextLoop];
    if (loop !== undefined && o === loop.start) {
      solved = times(loop.inverse, Float64Array.from(loop.members, linear));
      from = o;
      nextLoop++;
    }
    const d = solved !== undefined && o < from + solved.length ? (solved[o - from] as number) : linear(i);
    const sc = p.scale[i] as number;
    if (sc === LINEAR) delta[i] = d;
    else {
      const vHat = p.mean[i] as number;
      const w = (p.k[i] as number) * d;
      const a = sc === LOG ? w - (p.half[i] as number) : (p.centre[i] as number) + w;
      arg[i] = a;
      delta[i] = (sc === LOG ? vHat * Math.exp(a) : logistic(a)) - vHat;
    }
  }
  // layer 2
  const nl = p.levels.length;
  const level = new Float64Array(nl);
  const onScale = new Float64Array(nl);
  for (let k = 0; k < nl; k++) {
    const l = p.levels[k] as NormalLevel | RateLevel;
    if (!l.rate) {
      // the term's deviation D from R35's posterior, then the members' layer-1 deviations −Σ c δ_m
      let d = l.c;
      for (let j = 0; j < l.lIdx.length; j++) d += (l.lA[j] as number) * (level[l.lIdx[j] as number] as number);
      if (l.sd > 0) {
        if (p.levelScale[k] !== LINEAR) d += l.sd * normal();
        else {
          // an additive value's level: a Student-t of unit variance (ν > 2), its posterior variance stays chainCovariance's
          const unit = l.nu > 2 && l.nu < NORMAL_NU ? Math.sqrt((l.nu - 2) / l.nu) : 1;
          d += l.sd * normal() * tScale(l.nu) * unit;
        }
      }
      let members = 0;
      for (let j = 0; j < l.vIdx.length; j++) members += (l.vA[j] as number) * (delta[l.vIdx[j] as number] as number);
      level[k] = d + members;
      if (p.levelScale[k] !== LINEAR && p.levelOwn[k] === 1) onScale[k] = levelOnScale(p, k, d, ownArg(p, k, l, arg, members));
      else if (p.levelScale[k] === LOG && p.levelOwn[k] === 2) onScale[k] = (p.levelK[k] as number) * d - (p.levelHalf[k] as number) - layerOneLog(p, k, l, delta, arg);
      continue;
    }
    level[k] = rateDraw(l, delta, level, normal);
  }
  const out = new Float64Array(p.refs.length);
  for (let r = 0; r < out.length; r++) {
    const vi = p.outValue[r] as number;
    const li = p.outLevel[r] as number;
    const v = vi === -1 ? 0 : (p.mean[vi] as number) + (delta[vi] as number);
    if (li === -1) out[r] = v;
    else if (vi === -1) out[r] = level[li] as number;
    else out[r] = withLevel(p, vi, li, v, arg[vi] as number, level[li] as number, onScale[li] as number);
  }
  return out;
}

/**
 * Layer 1's draw of a log or logit term that is its value alone (`levelOwn` 1) on the term's scale: `ln(draw / v̂)` (a
 * share's `logit(draw)`), its value's `arg` where the term is the value at `c` 1, else from `v̂ − members` (`members` =
 * −c δ). A draw outside the scale's domain is a bug (C3).
 */
const ownArg = (p: Plan, k: number, l: NormalLevel, arg: Float64Array, members: number): number => {
  const vi = p.levelValue[k] as number;
  if (l.vIdx.length === 1 && l.vIdx[0] === vi && l.vA[0] === -1) return arg[vi] as number;
  const vHat = p.mean[vi] as number;
  const layer1 = vHat - members;
  if (p.levelScale[k] === LOG) {
    if (!(layer1 > 0)) throw new Error(`drawRace: the term of ${p.levelRefs[k]} drew ${layer1} on layer 1 (v̂ ${vHat}), outside its log scale (R97)`);
    return Math.log(layer1 / vHat);
  }
  if (!(layer1 > 0 && layer1 < 1)) throw new Error(`drawRace: the term of ${p.levelRefs[k]} drew ${layer1} on layer 1 (v̂ ${vHat}), outside its logit scale (R97)`);
  return logit(layer1);
};

/**
 * A log or logit term's kind-1 level on its own scale (R97, math §12): R35's draw of the term by its value's layer-1
 * rule (R95: `v̂ · exp(w − ½ σ_w²)`, `w = (σ_w / σ_lin) · D`; a share's `logistic(logit v̂ + D / (v̂ (1 − v̂)))`) against
 * layer 1's draw of the term on that scale (`layer1`, `ownArg`), as the deviation on the log, `ln(R35 / v̂) − ln(layer 1
 * / v̂)` (a share's on the logit).
 */
const levelOnScale = (p: Plan, k: number, d: number, layer1: number): number => {
  if (p.levelScale[k] === LOG) return (p.levelK[k] as number) * d - (p.levelHalf[k] as number) - layer1;
  const vHat = p.mean[p.levelValue[k] as number] as number;
  return logit(vHat) + d / (vHat * (1 - vHat)) - layer1;
};

/**
 * A log-scale term's layer-1 log deviation from its members (R98, math §12): `ln(layer 1 / v̂) = Σ_m c_m · v̂_m ·
 * ln(draw_m / v̂_m) / v̂`, a member not drawn on the log contributing `c_m · δ_m / v̂` (`l.vA` = −c, as `members`). Finite
 * always, exact for a product of factors, R97's for one member.
 */
const layerOneLog = (p: Plan, k: number, l: NormalLevel, delta: Float64Array, arg: Float64Array): number => {
  const vHat = p.mean[p.levelValue[k] as number] as number;
  let sum = 0;
  for (let j = 0; j < l.vIdx.length; j++) {
    const m = l.vIdx[j] as number;
    const c = -(l.vA[j] as number);
    sum += c * (p.scale[m] === LOG ? (p.mean[m] as number) * (arg[m] as number) : (delta[m] as number));
  }
  return sum / vHat;
};

/**
 * A drawn value `v` with its level (R43, R95, R97: a level follows its value's layer-1 rule): a count level `x`
 * multiplies, `v · exp(x)`; a log-scale value's level on the log `y` (`levelOnScale`) multiplies, `v · exp(y)`; a
 * share's adds on the logit, `logistic(logit v + y)`; every other's `x` adds. A log or logit term with other members
 * (`levelOwn` 0) combines its linear level `x` by R95: `v · exp(w − ½ σ_w²)`, `w = (σ_w / σ_lin) · x`; a share's
 * `logistic(logit v + x / (v̂ (1 − v̂)))`.
 */
const withLevel = (p: Plan, vi: number, li: number, v: number, a: number, x: number, y: number): number => {
  if ((p.levels[li] as NormalLevel | RateLevel).rate) return v * Math.exp(x);
  const sc = p.levelScale[li] as number;
  if (sc === LINEAR) return v + x;
  // a log or logit level's value is drawn on that scale: `a` its draw there (`ln(v / v̂)`, a share's `logit v`)
  const vHat = p.mean[vi] as number;
  if (p.levelOwn[li] === 1 || (sc === LOG && p.levelOwn[li] === 2)) return sc === LOG ? vHat * Math.exp(a + y) : logistic(a + y);
  if (sc === LOG) return vHat * Math.exp(a + (p.levelK[li] as number) * x - (p.levelHalf[li] as number));
  return logistic(a + x / (vHat * (1 - vHat)));
};

/**
 * A count level's draw on the log-rate (R43; R35 linearised as `rateSessionValue`, ruling C): each session's events over
 * its exposure at the base rate it was measured against, shifted only by earlier levels' draws (ruling Q1); the term's
 * round deviation from every session but the target's (`rateLevel`, prior 0 ± √(P / v̂² + τ_round²), each session's level
 * t with τ_session), widened by the target's session level (its predictive variance), updated by the target's own counts;
 * `D_log` drawn from that normal posterior; the level `D_log − Σ c δ_m / v̂`.
 */
const rateDraw = (l: RateLevel, delta: Float64Array, level: Float64Array, normal: () => number): number => {
  if (l.none) return 0;
  const others: { events: number; exposure: number; weight: number }[] = [];
  const own: { events: number; exposure: number; weight: number }[] = [];
  for (const o of l.obs) {
    let shift = 0;
    for (let j = 0; j < o.lIdx.length; j++) shift += (o.lS[j] as number) * (level[o.lIdx[j] as number] as number);
    (o.target ? own : others).push({ events: o.events, exposure: Math.exp(o.logExposure - shift), weight: 1 });
  }
  const round = rateLevel({ logMean: 0, logSd: l.priorSd }, { round: 0, session: l.tauSession }, l.nu, others);
  const widened = { logMean: round.logMean, logSd: Math.sqrt(round.logSd * round.logSd + l.tauSession * l.tauSession * tFactor(l.nu)) };
  const post = own.length === 0 ? widened : rateLevel(widened, { round: 0, session: PINNED_SCALE }, l.nu, own);
  let x = post.logMean + post.logSd * normal();
  for (let j = 0; j < l.vIdx.length; j++) x += (l.vA[j] as number) * (delta[l.vIdx[j] as number] as number);
  return x;
};
