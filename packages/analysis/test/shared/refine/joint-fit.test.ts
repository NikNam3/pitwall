// R87's joint odds fit against a brute-force reference (simulator switch Task O; run5 revision §2.4; math §3, §8.1, §8.2;
// `categorical.ts`'s definition): on planted joints (a wide and a narrow posterior, a level near its range's edge), the
// refined odds' value, total and own spreads (round level, this session, the next session) equal the posterior moments
// a fine grid gives, and each read value's sensitivity (the secant of the refined mean in it, which widens the spread by
// that value's spread) equals the reference's secant. Tolerances are shares of the reference spread.
//
// The secant (math §8.1, mixture row; supervisor ruling Task O Q2 b): central with a step of the read's own spread;
// one-sided with the same step where one side would leave the read's declared range; where both would, one-sided with
// the step shrunk to the larger in-range distance. The read's part of the spread: the secant × the read's total spread.
//
// The model as `categorical.ts` states it: per odds j the round level ρ_j ~ Student-t(v_j, √(termVar + τ_round²), ν)
// (termVar 0 here: the odds' learned spread is 0); a session's likelihood with its session level u ~ N(0, τ_session²)
// integrated out; this session's θ: without other sessions the product of Student-t's around v with scale
// √(τ_round² + τ_session² · ν/(ν − 2)), else the normal of the round posterior's moments widened by τ_session² · ν/(ν − 2),
// times this session's likelihood Π_e Σ_i w_ei softmax(θ + o_e, 0)_i; the next session: the round posterior over every
// session, widened the same way. The reference integrates the whole posterior, its Student-t tails included (a grid
// uniform around the mass, sinh-spaced beyond it), never truncated.
//
// A toy estimator over the real catalogue keys `pit-stop.levelOdds.1`, `.2` (as `categorical.test.ts`): each lap of a
// session is one stop event, its lap time coding the level it names and its observation's variant (posterior row,
// offsets, sensitivities to `pit-stop.levelMs.1`, `.levelMs.3` and `.levelJitterMs`). The planted numbers are this
// file's own; the reads' ranges are the catalogue's.
import { describe, expect, it } from 'vitest';
import type { Known, LapRecord, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { CategoricalObservation, DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { entryOf } from '../../../src/shared/entries/index.ts';
import { refinedCalculator, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../../src/shared/refine/index.ts';
import { fromScratch, laps as lapsOf, learned, ref, refineView, stored, association } from './support.ts';

const TRACK: ProfileId = 'track:3';
const ODDS = ['pit-stop.levelOdds.1', 'pit-stop.levelOdds.2'] as const;
const JOINT: ValueRef[] = ODDS.map((k) => ref(TRACK, k));
const LEVEL_1: ValueRef = ref(TRACK, 'pit-stop.levelMs.1');
const LEVEL_3: ValueRef = ref(TRACK, 'pit-stop.levelMs.3');
const JITTER: ValueRef = ref(TRACK, 'pit-stop.levelJitterMs');

/** A value the posteriors read: the snapshot's number of it and its own spread (the secant's step). */
type Read = { ref: ValueRef; key: string; value: number; own: number };
const READS: readonly Read[] = [
  // its step stays inside its range both ways: a central secant
  { ref: LEVEL_1, key: 'pit-stop.levelMs.1', value: 2600, own: 400 },
  // its step below would leave its range (a spread larger than its value): one-sided upward
  { ref: JITTER, key: 'pit-stop.levelJitterMs', value: 20, own: 50 },
  // its step would leave its range both ways: shrunk to the larger in-range distance
  { ref: LEVEL_3, key: 'pit-stop.levelMs.3', value: 5000, own: 4000 },
];

/** A read's secant (math §8.1): its two points as shifts from its value, inside its declared range. */
const secantOf = (r: Read): [from: number, to: number] => {
  const entry = entryOf(r.key);
  if (entry === undefined) throw new Error(`no declared entry ${r.key}`);
  const [lo, hi] = entry.range;
  const down = r.value - r.own >= lo;
  const up = r.value + r.own <= hi;
  if (down && up) return [-r.own, r.own];
  if (up) return [0, r.own];
  if (down) return [-r.own, 0];
  return hi - r.value >= r.value - lo ? [0, hi - r.value] : [lo - r.value, 0];
};

/** Value and spreads within this share of the reference's spread; each read's part of the spread within `SENSITIVITY` of the reference's total spread. */
const TOL = { value: 0.02, spread: 0.02, sensitivity: 0.03 };

// ---------------------------------------------------------------------------------------------------------------------
// The planted events

/** An observation's variant: its posterior row given the level the event names (1-based), its offsets, its sensitivity rows per read. */
type Variant = { w: (level: number) => [number, number, number]; o: [number, number]; d: Record<ValueRef, [number, number, number]> };

const row = (level: number, at: number, near: number, rest: number): [number, number, number] => {
  const r: [number, number, number] = [rest, rest, rest];
  r[(level % 3) as 0 | 1 | 2] = near;
  r[level - 1] = at;
  return r;
};

const VARIANTS: readonly Variant[] = [
  { w: (l) => row(l, 0.92, 0.04, 0.04), o: [0, 0], d: { [LEVEL_1]: [2e-4, -1e-4, -1e-4], [JITTER]: [-1e-3, 2e-3, -1e-3], [LEVEL_3]: [1e-5, -2e-5, 1e-5] } },
  { w: (l) => row(l, 0.6, 0.34, 0.06), o: [0.4, -0.3], d: { [LEVEL_1]: [-1e-4, 3e-4, -2e-4], [JITTER]: [2e-3, -1e-3, 5e-4], [LEVEL_3]: [-2e-5, 1e-5, 1e-5] } },
  { w: (l) => row(l, 0.85, 0.1, 0.05), o: [-0.7, 0.5], d: { [LEVEL_1]: [1e-4, 1e-4, -3e-4], [JITTER]: [0, 1e-3, -2e-3], [LEVEL_3]: [1e-5, 1e-5, -2e-5] } },
];

/** One stop event: the level it names (1–3) and its observation's variant. */
type Event = { level: number; variant: number };

/** An event's lap time code, and back. */
const codeOf = (e: Event): number => e.level + 3 * e.variant;
const eventOf = (code: number): Event => ({ level: ((code - 1) % 3) + 1, variant: Math.floor((code - 1) / 3) });

/** `n` events drawn at `shares` (a seeded generator), the variants in turn. */
const drawn = (n: number, shares: readonly [number, number, number], seed: number): Event[] => {
  let s = seed >>> 0;
  const next = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return Array.from({ length: n }, (_, k) => {
    const u = next();
    const level = u < shares[0] ? 1 : u < shares[0] + shares[1] ? 2 : 3;
    return { level, variant: k % VARIANTS.length };
  });
};

/** Events at the levels `levels`, the variants in turn. */
const listed = (levels: readonly number[]): Event[] => levels.map((level, k) => ({ level, variant: k % VARIANTS.length }));

// ---------------------------------------------------------------------------------------------------------------------
// The toy estimator and its views

/** The toy's statistic: the session's event codes. */
type Stat = { codes: number[] };

const toyOdds = (): Estimator<unknown> => {
  const e: Estimator<Stat> = {
    id: 'pit-stop.stop-odds',
    unit: 'toy',
    entries: [...ODDS],
    blockBecause: 'the toy: the two odds of one profile are observed together',
    isolatedBy: 'the toy laps',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: {},
    measure: (slice) => ({ codes: slice.projection.laps.map((l) => l.lapTimeMs as number) }),
    empty: { codes: [] },
    combine: (a, b) => ({ codes: [...a.codes, ...b.codes] }),
    subtract: (a, b) => ({ codes: a.codes.slice(0, a.codes.length - b.codes.length) }),
    discount: (s) => s,
    estimate: () => ({}),
    fromValue: () => ({ codes: [] }),
    observe: (s) => {
      if (s.codes.length === 0) return { values: {}, blocks: [] };
      const events = s.codes.map(eventOf);
      const variant = (e: Event): Variant => VARIANTS[e.variant] as Variant;
      const obs: CategoricalObservation = {
        kind: 'categorical',
        levels: 3,
        joint: JOINT,
        posteriors: events.map((ev) => [...variant(ev).w(ev.level)]),
        offsets: events.map((ev) => [...variant(ev).o]),
        sensitivities: Object.fromEntries(READS.map((r) => [r.ref, events.map((ev) => [...(variant(ev).d[r.ref] as number[])])])),
      };
      return { values: Object.fromEntries(JOINT.map((r) => [r, obs])), blocks: [] };
    },
  };
  return e as unknown as Estimator<unknown>;
};

/** A planted joint: both odds' learned values (no spread of their own), their τs and ν; this session's events and each basis session's. */
type Planted = { name: string; v: [number, number]; tauRound: number; tauSession: number; nu: number; live: Event[]; basis: Event[][] };

/** A session's laps: one per event, car 0, the event's code its lap time. */
const lapsFor = (events: readonly Event[]): LapRecord[] => events.map((e, k) => ({ ...(lapsOf(0, 1, codeOf(e), 10 + k)[0] as LapRecord), lapNumber: k + 1 }));

/** The view of a planted joint, each read value with the own and total spread `spreads` gives it (none: 0). */
const viewOf = (p: Planted, spreads: Readonly<Partial<Record<ValueRef, { own: number; total: number }>>> = {}): EngineView => {
  const at = { nu: p.nu };
  const values: ProfileValues = {
    [TRACK]: {
      ...Object.fromEntries(
        ODDS.flatMap((k, j) => [
          [k, learned(p.v[j] as number, 0, at)],
          [`${k}.tauRound`, learned(p.tauRound, 0, at)],
          [`${k}.tauSession`, learned(p.tauSession, 0, at)],
        ]),
      ),
      ...Object.fromEntries(READS.map((r) => [r.key, learned(r.value, spreads[r.ref]?.total ?? 0, { ...at, own: spreads[r.ref]?.own ?? 0 })])),
    },
    'track:population': Object.fromEntries(ODDS.map((k, j) => [k, learned(p.v[j] as number, 1, at)])),
  };
  const basis = p.basis.map((events, b) => stored({ uid: `basis-${b}`, kind: 'practice', laps: lapsFor(events), association: association(), startedAt: `2026-11-1${b}T10:00:00Z` }));
  return refineView({ kind: 'race', laps: lapsFor(p.live), values, ...(basis.length > 0 && { basis }) });
};

const value = <T,>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};

/** The fit's figures of one odds: its value and spreads. */
type Fit = { value: number; total: number; own: number };
type Fits = { round: Fit[] | null; live: Fit[]; next: Fit[] };

const fitOf = (v: DeepReadonly<ProfileValue> | undefined): Fit => {
  if (v === undefined || !v.value.known) throw new Error('no refined odds');
  return { value: v.value.value, total: v.total, own: v.own };
};

/** The round and refined calculators' odds on `view`. */
const fitsOn = (view: EngineView): Fits => {
  const e = toyOdds();
  const roundOut = roundCalculator(e).compute(view);
  const round = value<RoundOutput>(roundOut as Known<DeepReadonly<RoundOutput>>);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const live = value<LiveOutput>(fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound) as Known<DeepReadonly<LiveOutput>>);
  const odds = (values: DeepReadonly<ProfileValues>): Fit[] => ODDS.map((k) => fitOf(values[TRACK]?.[k]));
  return { round: Object.keys(round.observations).length === 0 ? null : odds(round.round), live: odds(live.live), next: odds(live.next) };
};

// ---------------------------------------------------------------------------------------------------------------------
// The reference: the posterior moments on a fine grid

/** A session's events grouped by (level, variant): its posterior row, offsets, count and sensitivity rows. */
type Row = { w: number[]; o: [number, number]; count: number; d: Record<ValueRef, readonly number[]> };

const rowsOf = (events: readonly Event[]): Row[] => {
  const by = new Map<number, Row>();
  for (const ev of events) {
    const code = codeOf(ev);
    const hit = by.get(code);
    if (hit !== undefined) hit.count++;
    else {
      const v = VARIANTS[ev.variant] as Variant;
      by.set(code, { w: v.w(ev.level), o: v.o, count: 1, d: v.d });
    }
  }
  return [...by.values()];
};

/** `rows` with every posterior moved by `by` × its sensitivity to `read` (as a shifted observation, floored at 0). */
const shiftedRows = (rows: readonly Row[], read: ValueRef, by: number): Row[] =>
  rows.map((r) => ({ ...r, w: r.w.map((w, i) => Math.max(0, w + by * ((r.d[read]?.[i] as number | undefined) ?? 0))) }));

/** One axis's nodes and trapezoid weights: uniform over [lo, hi] at `step`, then sinh-spaced beyond to 10⁴ × `tail`. */
type Axis = { x: Float64Array; w: Float64Array };

const axis = (lo: number, hi: number, step: number, tail: number): Axis => {
  const n = Math.max(2, Math.ceil((hi - lo) / step));
  const core = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
  const left: number[] = [];
  const right: number[] = [];
  for (let t = 0.1; t <= Math.asinh(1e4); t += 0.1) {
    left.push(lo - tail * Math.sinh(t));
    right.push(hi + tail * Math.sinh(t));
  }
  const x = Float64Array.from([...left.reverse(), ...core, ...right]);
  const w = new Float64Array(x.length);
  for (let k = 0; k < x.length; k++) w[k] = ((x[Math.min(k + 1, x.length - 1)] as number) - (x[Math.max(k - 1, 0)] as number)) / 2;
  return { x, w };
};

type Grid = [Axis, Axis];
type Moments = { mean: [number, number]; cov: [[number, number], [number, number]] };

/** `f` at every node (axis 0 outer). */
const onGrid = (g: Grid, f: (x0: number, x1: number) => number): Float64Array => {
  const [a, b] = g;
  const out = new Float64Array(a.x.length * b.x.length);
  for (let i = 0; i < a.x.length; i++) for (let j = 0; j < b.x.length; j++) out[i * b.x.length + j] = f(a.x[i] as number, b.x[j] as number);
  return out;
};

/** A session's log-likelihood of θ: Σ_rows count · log Σ_i w_i softmax(θ + o, 0)_i. */
const logLik = (rows: readonly Row[], t0: number, t1: number): number => {
  let s = 0;
  for (const r of rows) {
    const z0 = t0 + r.o[0];
    const z1 = t1 + r.o[1];
    const m = Math.max(z0, z1, 0);
    const e0 = Math.exp(z0 - m);
    const e1 = Math.exp(z1 - m);
    const e2 = Math.exp(-m);
    const num = (r.w[0] as number) * e0 + (r.w[1] as number) * e1 + (r.w[2] as number) * e2;
    s += r.count * (num > 0 ? Math.log(num / (e0 + e1 + e2)) : Number.NEGATIVE_INFINITY);
  }
  return s;
};

/** The Student-t's log density of `x` with scale `s` and ν degrees of freedom, up to a constant in x. */
const logT = (x: number, s: number, nu: number): number => -Math.log(s) - ((nu + 1) / 2) * Math.log1p((x / s) ** 2 / nu);

/** The posterior's mean and covariance from its log density at the nodes. */
const momentsOf = (g: Grid, logp: Float64Array): Moments => {
  const [a, b] = g;
  const nb = b.x.length;
  let max = Number.NEGATIVE_INFINITY;
  for (const l of logp) if (l > max) max = l;
  const p = new Float64Array(logp.length);
  let z = 0;
  let m0 = 0;
  let m1 = 0;
  for (let i = 0; i < a.x.length; i++) {
    for (let j = 0; j < nb; j++) {
      const k = i * nb + j;
      const q = Math.exp((logp[k] as number) - max) * (a.w[i] as number) * (b.w[j] as number);
      p[k] = q;
      z += q;
      m0 += q * (a.x[i] as number);
      m1 += q * (b.x[j] as number);
    }
  }
  m0 /= z;
  m1 /= z;
  let c00 = 0;
  let c11 = 0;
  let c01 = 0;
  for (let i = 0; i < a.x.length; i++) {
    const d0 = (a.x[i] as number) - m0;
    for (let j = 0; j < nb; j++) {
      const q = p[i * nb + j] as number;
      const d1 = (b.x[j] as number) - m1;
      c00 += q * d0 * d0;
      c11 += q * d1 * d1;
      c01 += q * d0 * d1;
    }
  }
  return {
    mean: [m0, m1],
    cov: [
      [c00 / z, c01 / z],
      [c01 / z, c11 / z],
    ],
  };
};

/**
 * A session's log-likelihood at the round level on the grid's nodes, its session level (normal, sd `tau`) integrated out:
 * the likelihood at the nodes blurred by the normal kernel, axis by axis, each node's kernel normalised over the nodes it
 * reaches (exact for a constant; the likelihood is flat where the sinh-spaced nodes lie apart).
 */
const blurred = (g: Grid, logL: Float64Array, tau: number): Float64Array => {
  const [a, b] = g;
  const na = a.x.length;
  const nb = b.x.length;
  let max = Number.NEGATIVE_INFINITY;
  for (const l of logL) if (l > max) max = l;
  const L = logL.map((l) => Math.exp(l - max));
  const kernel = (ax: Axis, i: number): { from: number; k: Float64Array } => {
    const xi = ax.x[i] as number;
    let from = i;
    while (from > 0 && xi - (ax.x[from - 1] as number) <= 9 * tau) from--;
    let to = i;
    while (to < ax.x.length - 1 && (ax.x[to + 1] as number) - xi <= 9 * tau) to++;
    const k = new Float64Array(to - from + 1);
    let sum = 0;
    for (let q = from; q <= to; q++) {
      const v = Math.exp(-0.5 * (((ax.x[q] as number) - xi) / tau) ** 2) * (ax.w[q] as number);
      k[q - from] = v;
      sum += v;
    }
    for (let q = 0; q < k.length; q++) k[q] = (k[q] as number) / sum;
    return { from, k };
  };
  // axis 0, then axis 1
  const tmp = new Float64Array(na * nb);
  for (let i = 0; i < na; i++) {
    const { from, k } = kernel(a, i);
    for (let q = 0; q < k.length; q++) {
      const kq = k[q] as number;
      const base = (from + q) * nb;
      for (let j = 0; j < nb; j++) tmp[i * nb + j] = (tmp[i * nb + j] as number) + kq * (L[base + j] as number);
    }
  }
  const out = new Float64Array(na * nb);
  const kb = Array.from({ length: nb }, (_, j) => kernel(b, j));
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nb; j++) {
      const { from, k } = kb[j] as { from: number; k: Float64Array };
      let s = 0;
      for (let q = 0; q < k.length; q++) s += (k[q] as number) * (tmp[i * nb + from + q] as number);
      out[i * nb + j] = s > 0 ? Math.log(s) + max : Number.NEGATIVE_INFINITY;
    }
  }
  return out;
};

const tFactor = (nu: number): number => (nu > 2 ? nu / (nu - 2) : 1);

/** The round level's posterior given `sessions` on grid `g`: the Student-t prior around v, each session's likelihood with its session level integrated out. */
const roundOn = (p: Planted, g: Grid, sessions: readonly (readonly Row[])[]): Moments => {
  const logp = onGrid(g, (x0, x1) => logT(x0 - p.v[0], p.tauRound, p.nu) + logT(x1 - p.v[1], p.tauRound, p.nu));
  for (const rows of sessions) {
    const b = blurred(g, onGrid(g, (x0, x1) => logLik(rows, x0, x1)), p.tauSession);
    for (let k = 0; k < logp.length; k++) logp[k] = (logp[k] as number) + (b[k] as number);
  }
  return momentsOf(g, logp);
};

/** The grid of a posterior with centre `m`, sd `sd` per axis: uniform over ± `half` sds (plus `pad`) at `step`, its tails sinh-spaced at `tail`. */
const gridAround = (m: readonly number[], sd: readonly number[], o: { half: number; pad?: number; step: readonly number[]; tail: number }): Grid =>
  [0, 1].map((j) => axis((m[j] as number) - o.half * (sd[j] as number) - (o.pad ?? 0), (m[j] as number) + o.half * (sd[j] as number) + (o.pad ?? 0), o.step[j] as number, o.tail)) as Grid;

const sdOf = (m: Moments): [number, number] => [Math.sqrt(m.cov[0][0]), Math.sqrt(m.cov[1][1])];

/** The round posterior's grid over `sessions`: located on a coarse grid, then fine enough for the posterior, the session level's kernel and each session's likelihood. */
const roundGrid = (p: Planted, sessions: readonly (readonly Row[])[]): Grid => {
  const coarse = gridAround(p.v, [p.tauRound, p.tauRound], { half: 15, step: [p.tauRound / 4, p.tauRound / 4], tail: p.tauRound });
  const a = roundOn(p, coarse, sessions);
  const sdA = sdOf(a);
  // each session's likelihood's width: its θ posterior around the round's, on the coarse grid
  const widths = sessions.map((rows) => {
    const v = [a.cov[0][0] + p.tauSession ** 2, a.cov[1][1] + p.tauSession ** 2];
    return sdOf(momentsOf(coarse, onGrid(coarse, (x0, x1) => -0.5 * ((x0 - a.mean[0]) ** 2 / (v[0] as number) + (x1 - a.mean[1]) ** 2 / (v[1] as number)) + logLik(rows, x0, x1))));
  });
  const step = [0, 1].map((j) => Math.min(sdA[j] as number, p.tauSession, ...widths.map((w) => w[j] as number)) / 4);
  return gridAround(a.mean, sdA, { half: 12, pad: 6 * p.tauSession, step, tail: p.tauRound });
};

/** This session's θ posterior on grid `g`: its prior (`prior`: the normal of the round's moments widened; none: the Student-t's around v) times its likelihood. */
const sessionOn = (p: Planted, g: Grid, rows: readonly Row[], prior: Moments | null): Moments => {
  const scale = Math.sqrt(p.tauRound ** 2 + p.tauSession ** 2 * tFactor(p.nu));
  if (prior === null) return momentsOf(g, onGrid(g, (x0, x1) => logT(x0 - p.v[0], scale, p.nu) + logT(x1 - p.v[1], scale, p.nu) + logLik(rows, x0, x1)));
  const [[a, b], [, d]] = prior.cov;
  const det = a * d - b * b;
  return momentsOf(
    g,
    onGrid(g, (x0, x1) => {
      const u = x0 - prior.mean[0];
      const w = x1 - prior.mean[1];
      return -0.5 * ((d * u * u - 2 * b * u * w + a * w * w) / det) + logLik(rows, x0, x1);
    }),
  );
};

/** The round moments widened by the session level (the next session's, and this session's prior). */
const widened = (p: Planted, r: Moments): Moments => {
  const add = p.tauSession ** 2 * tFactor(p.nu);
  return {
    mean: r.mean,
    cov: [
      [r.cov[0][0] + add, r.cov[0][1]],
      [r.cov[1][0], r.cov[1][1] + add],
    ],
  };
};

/** The reference's figures of one odds: posterior mean and variance, and the secant of the mean in each read value. */
type RefFit = { mean: number; variance: number; d: Record<ValueRef, number> };
type RefFits = { round: RefFit[] | null; live: RefFit[]; next: RefFit[] };

/**
 * The reference of a planted joint: each figure's moments on its grid (fixed by the unshifted sessions), and each read's
 * secant of the means (math §8.1, `secantOf`): the posterior means at its two points, each a full fine-grid integral of
 * the sessions shifted by that point × their sensitivities, on the same grids.
 */
const referenceOf = (p: Planted): RefFits => {
  const liveRows = rowsOf(p.live);
  const basisRows = p.basis.map(rowsOf);
  const scale = Math.sqrt(p.tauRound ** 2 + p.tauSession ** 2 * tFactor(p.nu));
  const roundG = basisRows.length === 0 ? null : roundGrid(p, basisRows);
  const nextG = roundGrid(p, [...basisRows, liveRows]);
  // this session's grid: located on a coarse grid around its prior, then fine around its posterior
  const liveG = ((): Grid => {
    const prior = roundG === null ? null : widened(p, roundOn(p, roundG, basisRows));
    const centre = prior === null ? p.v : prior.mean;
    const sd0 = prior === null ? [scale, scale] : sdOf(prior);
    const a = sessionOn(p, gridAround(centre, sd0, { half: 15, step: sd0.map((s) => s / 4), tail: scale }), liveRows, prior);
    const sdA = sdOf(a);
    return gridAround(a.mean, sdA, { half: 14, step: sdA.map((s) => s / 5), tail: scale });
  })();
  const figures = (shift: (rows: readonly Row[]) => readonly Row[]): { round: Moments | null; live: Moments; next: Moments } => {
    const live = shift(liveRows);
    const basis = basisRows.map(shift);
    const round = roundG === null ? null : roundOn(p, roundG, basis);
    return { round, live: sessionOn(p, liveG, live, round === null ? null : widened(p, round)), next: widened(p, roundOn(p, nextG, [...basis, live])) };
  };
  const base = figures((r) => r);
  const derivatives = READS.map((r) => {
    const [from, to] = secantOf(r);
    const at = (by: number): typeof base => (by === 0 ? base : figures((rows) => shiftedRows(rows, r.ref, by)));
    const up = at(to);
    const down = at(from);
    const of = (m: (f: typeof base) => Moments | null): number[] => [0, 1].map((j) => (((m(up) as Moments).mean[j] as number) - ((m(down) as Moments).mean[j] as number)) / (to - from));
    return { ref: r.ref, round: base.round === null ? null : of((f) => f.round), live: of((f) => f.live), next: of((f) => f.next) };
  });
  const fits = (m: Moments, which: 'round' | 'live' | 'next'): RefFit[] =>
    [0, 1].map((j) => ({
      mean: m.mean[j] as number,
      variance: (m.cov[j] as [number, number])[j] as number,
      d: Object.fromEntries(derivatives.map((x) => [x.ref, (x[which] as number[])[j] as number])),
    }));
  return { round: base.round === null ? null : fits(base.round, 'round'), live: fits(base.live, 'live'), next: fits(base.next, 'next') };
};

// ---------------------------------------------------------------------------------------------------------------------
// The planted joints

const CASES: readonly Planted[] = [
  // wide: three stops of this race, no basis; ν 4 (the pipeline's default), the posterior mostly the levels' heavy tails
  { name: 'a wide posterior (three stops, heavy-tailed levels)', v: [-0.6, 0.4], tauRound: 0.9, tauSession: 1.1, nu: 4, live: drawn(3, [0.25, 0.45, 0.3], 7), basis: [] },
  // narrow: many stops in this race and in one basis session, normal levels
  { name: 'a narrow posterior (120 stops, a basis session of 80)', v: [0.3, -0.4], tauRound: 0.25, tauSession: 0.3, nu: 1000, live: drawn(120, [0.5, 0.2, 0.3], 11), basis: [drawn(80, [0.5, 0.2, 0.3], 13)] },
  // the edge: odds 1 near its range's lower edge (−6), level 1 never seen; heavy-tailed levels
  { name: "a level near its range's edge (odds 1 at −5.5, level 1 never drawn)", v: [-5.5, 1], tauRound: 0.6, tauSession: 0.8, nu: 4, live: listed([2, 3, 2, 2, 3, 2, 3, 2]), basis: [listed([3, 2, 2, 3, 2, 3])] },
];

describe("the joint odds fit equals a fine-grid reference (R87; simulator switch Task O)", () => {
  for (const p of CASES) {
    let memo: { ref: RefFits; base: Fits } | undefined;
    const once = () => (memo ??= { ref: referenceOf(p), base: fitsOn(viewOf(p)) });
    const outputs = (f: Fits) => [['round', f.round], ['live', f.live], ['next', f.next]] as const;

    it(`${p.name}: each odds' value and its total and own spreads (round level, this session, the next) equal the reference posterior's`, () => {
      const { ref: r, base } = once();
      expect(base.round === null).toBe(r.round === null);
      for (const [which, fits] of outputs(base)) {
        const refs = r[which];
        if (fits === null || refs === null) continue;
        fits.forEach((fit, j) => {
          const want = refs[j] as RefFit;
          const sd = Math.sqrt(want.variance);
          const at = `${which} odds ${j + 1}: value ${fit.value} ± ${fit.total} (own ${fit.own}) against ${want.mean} ± ${sd}`;
          expect(Math.abs(fit.value - want.mean) / sd, at).toBeLessThanOrEqual(TOL.value);
          expect(Math.abs(fit.total - sd) / sd, at).toBeLessThanOrEqual(TOL.spread);
          expect(Math.abs(fit.own - sd) / sd, at).toBeLessThanOrEqual(TOL.spread);
        });
      }
    }, 120_000);

    it(`${p.name}: each read value's sensitivity (its secant, math §8.1) widens each odds' spread by the reference's secant times that value's total spread`, () => {
      const { ref: r, base } = once();
      // the reads' secants as planted: central, one-sided at its range's edge, shrunk where both sides leave the range
      const kinds = READS.map((read) => {
        const [from, to] = secantOf(read);
        return from < 0 && to > 0 ? 'central' : to - from === read.own ? 'one-sided' : 'shrunk';
      });
      expect(kinds).toEqual(['central', 'one-sided', 'shrunk']);
      for (const read of READS) {
        // the read's total spread: at least its own; its part of this session's spread of the odds it moves most at least that spread
        const reach = Math.min(...r.live.map((f) => Math.sqrt(f.variance) / Math.abs(f.d[read.ref] as number)));
        expect(Number.isFinite(reach), `${read.ref}: the planted sensitivity moves the posterior`).toBe(true);
        const spread = Math.max(read.own, reach);
        const fits = fitsOn(viewOf(p, { [read.ref]: { own: read.own, total: spread } }));
        for (const [which, got] of outputs(fits)) {
          const refs = r[which];
          const without = base[which];
          if (got === null || refs === null || without === null) continue;
          got.forEach((fit, j) => {
            const want = refs[j] as RefFit;
            const part = Math.abs(want.d[read.ref] as number) * spread;
            const total = Math.sqrt(want.variance + part * part);
            // the read's part of the fit's spread, beside the spread without it
            const fitPart = Math.sqrt(Math.max(0, fit.total ** 2 - (without[j] as Fit).total ** 2));
            const at = `${which} odds ${j + 1}, ${read.ref} ± ${spread}: part ${fitPart} against ${part} (total ${fit.total} against ${total})`;
            expect(Math.abs(fitPart - part) / total, at).toBeLessThanOrEqual(TOL.sensitivity);
            expect(Math.abs(fit.total - total) / total, at).toBeLessThanOrEqual(TOL.spread);
          });
        }
      }
    }, 120_000);
  }
});
