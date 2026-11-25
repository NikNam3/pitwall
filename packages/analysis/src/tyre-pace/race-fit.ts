// The within-race fit `lap-noise` and `loss-scale` share (race model Plan 2 E3; R38, R44, R80, research 27's method;
// rulings Q4 A, Q5 A, test round 2 Q1 c): a race's dry, clean, AI-driven laps outside warm-up windows, cars on different
// set ages in the same laps,
//   y_{c,l} − γ · fuel_{c,l} = α_c + β_l + δ_k + s_k · L_k(wear at the lap's middle) + e,
// car (α) and lap (β) fixed effects, a compound offset (δ) and a free scale per compound (s) on the learned curve's
// stated loss (L1's `lossCurveAtMs`), Huber's M-estimate (k = 1.345). `loss-scale` fits it at the learned lap noise of
// each driver (its cutoff and standard error, Q10 B): its observation is s_k; `lap-noise` fits it with each driver's
// scale unknown (Huber's proposal 2 on the leverage-adjusted residuals, jointly): its observation is each driver's scale.
// A person's laps never enter the fit (the cut, R44, R60): `lap-noise` measures a person's scatter around the AI fit.
//
// The lap effects form a diagonal block of the normal equations: they are eliminated per lap (Schur complement), so a
// pass costs O(laps) plus the small dense block of cars, compounds and scales.
import { ActualCompound, currentLaps, type EntryKey, type LapRecord, type ProfileId, type RaceLength, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { lossCurveAtMs, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap, dryLap } from '../shared/slices/index.ts';
import { CURVE_KEYS, deferred, LAP_NOISE, namedDrivers, namedTyres, refOf, refOfSlice, roleAt, teaches, tyreProfileOf, type Role } from './common.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The statistic (C31: raw laps, no read value)

/** One lap the fit can take: its car slot, lap number, time, fuel at its start, compound profile, wear at its middle, driver role. */
export type FitLap = { car: number; lap: number; ms: number; fuelKg: number; tyre: ProfileId; wearMid: number; driver: ProfileId; role: Role };

/** One race: its ref, round, age weight, track, the tyre and driver roles it names, its laps. */
export type RaceSession = {
  ref: SessionRef;
  round: string;
  weight: number;
  track: ProfileId;
  /** The race's race-length setting (R68): which copy of a per-setting value it reads. */
  raceLength: RaceLength | 'unknown';
  tyres: readonly ProfileId[];
  drivers: readonly { profile: ProfileId; role: Role }[];
  laps: readonly FitLap[];
};

export type RaceStat = readonly RaceSession[];

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/**
 * One race's laps the fit can take (`teachesKey`: races only, Q5 A): clean (`cleanLap`: valid, no in- or out-lap, not
 * neutralised), outside the warm-up windows (`warmupWindow`), on a slick the association names, wear and fuel known
 * (values realism hid are skipped, C8), driven by a role that names a profile (`roles`: AI only, or both), dry
 * (`dryLap`). Every tyre and driver role the race names is kept, with data or none.
 */
export function measureRace(slice: DeepReadonly<SessionSlice>, teachesKey: string, roles: 'ai' | 'both'): RaceStat {
  if (!teaches(slice, teachesKey)) return [];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  // `dryLap` reads the laps only for cars on an inter or a wet: with none in the race it gets none, the same answer
  // without its pass over every lap per lap
  const anyWet = current.some((l) => l.actualCompound === ActualCompound.inter || l.actualCompound === ActualCompound.wet);
  // (a source of no laps, not a copy of the projection: copying would read every list of it, C41)
  const source = { history: anyWet ? projection : ({ laps: [] } as unknown as typeof projection) };
  // each compound's slick profile, once per race (null: no role, or deferred)
  const slick = new Map<ActualCompound, ProfileId | null>();
  const slickOf = (c: ActualCompound): ProfileId | null => {
    if (!slick.has(c)) {
      const p = tyreProfileOf(slice, c);
      slick.set(c, p === null || deferred(p, CURVE_KEYS[0] as string) ? null : p);
    }
    return slick.get(c) as ProfileId | null;
  };
  const laps: FitLap[] = [];
  for (const l of current) {
    if (!cleanLap(l) || !l.fuelAtStartKg.known || !(l.lapTimeMs > 0)) continue;
    const tyre = slickOf(l.actualCompound);
    if (tyre === null) continue;
    const start = meanCorner(l.wearAtStartPct);
    const end = meanCorner(l.wearAtEndPct);
    if (start === null || end === null) continue;
    // without a car on an inter or a wet `dryLap` reads only the weather: the cheapest test first
    if (!anyWet && !dryLap(l, projection.weather, source)) continue;
    const who = roleAt(slice, l.carId, l.frame);
    if (who === null || (roles === 'ai' && who.role !== 'ai')) continue;
    if (warmupWindow(l, projection.stints)) continue;
    if (anyWet && !dryLap(l, projection.weather, source)) continue;
    laps.push({ car: l.carId, lap: l.lapNumber, ms: l.lapTimeMs, fuelKg: l.fuelAtStartKg.value, tyre, wearMid: (start + end) / 2, driver: who.profile, role: who.role });
  }
  const drivers = namedDrivers(slice).filter((d) => roles === 'both' || d.role === 'ai');
  return [{ ref: refOfSlice(slice), round: slice.ref.weekendId, weight: 1, track: slice.association.track, raceLength: slice.settings.raceLength, tyres: namedTyres(slice), drivers, laps }];
}

/** The statistic's algebra: concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
export const raceFamily = {
  empty: [] as RaceStat,
  combine: (a: RaceStat, b: RaceStat): RaceStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: RaceStat, b: RaceStat): RaceStat => {
    if (b.length === 0) return a;
    if (b.length > a.length) throw new Error('tyre-pace: subtracting more sessions than the statistic holds');
    const head = a.slice(0, a.length - b.length);
    a.slice(a.length - b.length).forEach((s, i) => {
      if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('tyre-pace: subtracting a session that is not the last ones combined');
    });
    return head;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Huber's constants at the normal

export const HUBER_K = 1.345;

function erf(x: number): number {
  let sum = x;
  let term = x;
  for (let n = 1; n < 200; n++) {
    term *= (-x * x) / n;
    const add = term / (2 * n + 1);
    sum += add;
    if (Math.abs(add) < 1e-17) break;
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

/**
 * At the normal: `beta` = E[min(Z², k²)] (proposal 2's consistency factor), `scaleVar` = the asymptotic variance of
 * σ̂ / σ times n (proposal 2), `locVar` = E[ψ²] / E[ψ′]², the M-estimate's variance over the mean's.
 */
export const HUBER = (() => {
  const k = HUBER_K;
  const phi = Math.exp(-0.5 * k * k) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + erf(k / Math.SQRT2));
  const inside = 2 * cdf - 1;
  const tail = 2 * (1 - cdf);
  const m2 = inside - 2 * k * phi;
  const m4 = 3 * inside - 2 * phi * (k ** 3 + 3 * k);
  const beta = m2 + k * k * tail;
  const chi2 = m4 + k ** 4 * tail - beta * beta;
  return { beta, scaleVar: chi2 / (2 * m2) ** 2, locVar: beta / (inside * inside) };
})();

// ---------------------------------------------------------------------------------------------------------------------
// The design: lap effects (a diagonal block) and the rest (cars but the first, compounds but the first, the scales)

type Row = { l: number; z: readonly (readonly [number, number])[]; y: number; sigma: number; lap: FitLap };

type Design = { rows: Row[]; nLaps: number; q: number; scaleIndex: ReadonlyMap<ProfileId, number>; tyreIndex: ReadonlyMap<ProfileId, number>; lapIndex: ReadonlyMap<number, number> };

const sortedUnique = <T>(xs: readonly T[]): T[] => [...new Set(xs)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** The design of `laps` with the stated loss `stated(lap)` and the noise scale `sigma(lap)` of each. */
function designOf(laps: readonly FitLap[], stated: (l: FitLap) => number, sigma: (l: FitLap) => number, y: (l: FitLap) => number): Design {
  const lapNumbers = sortedUnique(laps.map((l) => l.lap));
  const cars = sortedUnique(laps.map((l) => l.car));
  const tyres = sortedUnique(laps.map((l) => l.tyre));
  const lapIndex = new Map(lapNumbers.map((n, i) => [n, i]));
  const carIndex = new Map(cars.slice(1).map((c, i) => [c, i]));
  const tyreIndex = new Map(tyres.slice(1).map((t, i) => [t, cars.length - 1 + i]));
  const scaleIndex = new Map(tyres.map((t, i) => [t, cars.length - 1 + tyres.length - 1 + i]));
  const q = cars.length - 1 + 2 * tyres.length - 1;
  const rows = laps.map((l): Row => {
    const z: [number, number][] = [];
    const c = carIndex.get(l.car);
    if (c !== undefined) z.push([c, 1]);
    const t = tyreIndex.get(l.tyre);
    if (t !== undefined) z.push([t, 1]);
    z.push([scaleIndex.get(l.tyre) as number, stated(l)]);
    return { l: lapIndex.get(l.lap) as number, z, y: y(l), sigma: sigma(l), lap: l };
  });
  return { rows, nLaps: lapNumbers.length, q, scaleIndex, tyreIndex, lapIndex };
}

/** The sweep inverse of a symmetric non-negative definite matrix; a direction without information (pivot ≤ tol) is dropped (its row and column 0). */
export function sweepInverse(m: number[][]): { inv: number[][]; free: boolean[] } {
  const n = m.length;
  const a = m.map((r) => [...r]);
  const free = new Array<boolean>(n).fill(false);
  const scale = Math.max(1e-300, ...a.map((r, i) => Math.abs(r[i] as number)));
  for (let k = 0; k < n; k++) {
    const d = (a[k] as number[])[k] as number;
    if (!(d > 1e-11 * scale)) continue;
    free[k] = true;
    const rk = a[k] as number[];
    for (let i = 0; i < n; i++) {
      if (i === k) continue;
      const ri = a[i] as number[];
      const f = (ri[k] as number) / d;
      if (f === 0) continue;
      for (let j = 0; j < n; j++) if (j !== k) ri[j] = (ri[j] as number) - f * (rk[j] as number);
    }
    for (let j = 0; j < n; j++) if (j !== k) rk[j] = (rk[j] as number) / d;
    for (let i = 0; i < n; i++) if (i !== k) (a[i] as number[])[k] = ((a[i] as number[])[k] as number) / d;
    rk[k] = -1 / d;
  }
  // the sweep leaves −A⁻¹ on the swept block
  const inv = a.map((r, i) => r.map((v, j) => (free[i] && free[j] ? -v : 0)));
  return { inv, free };
}

/** The normal equations' blocks at weights `w`: the lap block's diagonal, the coupling, the rest's block. */
type Blocks = { dl: Float64Array; c: number[][]; e: number[][]; sInv: number[][]; u: number[][] };

function blocksOf(d: Design, w: Float64Array): Blocks {
  const dl = new Float64Array(d.nLaps);
  const c = Array.from({ length: d.nLaps }, () => new Array<number>(d.q).fill(0));
  const e = Array.from({ length: d.q }, () => new Array<number>(d.q).fill(0));
  d.rows.forEach((r, i) => {
    const wi = w[i] as number;
    if (wi === 0) return;
    dl[r.l] = (dl[r.l] as number) + wi;
    const cl = c[r.l] as number[];
    for (const [j, x] of r.z) {
      cl[j] = (cl[j] as number) + wi * x;
      const ej = e[j] as number[];
      for (const [k, x2] of r.z) ej[k] = (ej[k] as number) + wi * x * x2;
    }
  });
  // u_l = C_l / D_l; S = E − Σ_l D_l u_l u_lᵀ
  const u = c.map((cl, l) => ((dl[l] as number) > 0 ? cl.map((x) => x / (dl[l] as number)) : cl.map(() => 0)));
  const s = e.map((row) => [...row]);
  for (let l = 0; l < d.nLaps; l++) {
    const dll = dl[l] as number;
    if (!(dll > 0)) continue;
    const ul = u[l] as number[];
    for (let j = 0; j < d.q; j++) {
      const uj = ul[j] as number;
      if (uj === 0) continue;
      const sj = s[j] as number[];
      for (let k = 0; k < d.q; k++) sj[k] = (sj[k] as number) - dll * uj * (ul[k] as number);
    }
  }
  return { dl, c, e, sInv: sweepInverse(s).inv, u };
}

/** A solve of the normal equations at `blocks` for the right-hand side `(bl, br)`: the lap effects and the rest. */
function solveWith(d: Design, b: Blocks, bl: Float64Array, br: readonly number[]): { beta: Float64Array; rest: number[] } {
  // rest = S⁻¹ (b_r − Σ_l u_l b_l); β_l = (b_l − C_l · rest) / D_l
  const rhs = [...br];
  for (let l = 0; l < d.nLaps; l++) {
    const bll = bl[l] as number;
    if (bll === 0) continue;
    const ul = b.u[l] as number[];
    for (let j = 0; j < d.q; j++) rhs[j] = (rhs[j] as number) - (ul[j] as number) * bll;
  }
  const rest = b.sInv.map((row) => row.reduce((s, v, j) => s + v * (rhs[j] as number), 0));
  const beta = new Float64Array(d.nLaps);
  for (let l = 0; l < d.nLaps; l++) {
    const dll = b.dl[l] as number;
    if (!(dll > 0)) continue;
    const cl = b.c[l] as number[];
    let cr = 0;
    for (let j = 0; j < d.q; j++) cr += (cl[j] as number) * (rest[j] as number);
    beta[l] = ((bl[l] as number) - cr) / dll;
  }
  return { beta, rest };
}

/** `x_iᵀ A⁻¹ x_i` of row `r` (the hat matrix's diagonal over its weight): 1/D_l + (u_l − z_i)ᵀ S⁻¹ (u_l − z_i). */
function quadOf(r: Row, b: Blocks): number {
  const dll = b.dl[r.l] as number;
  if (!(dll > 0)) return 0;
  const v = [...(b.u[r.l] as number[])];
  for (const [j, x] of r.z) v[j] = (v[j] as number) - x;
  let q = 0;
  for (let j = 0; j < v.length; j++) {
    const vj = v[j] as number;
    if (vj === 0) continue;
    const sj = b.sInv[j] as number[];
    for (let k = 0; k < v.length; k++) q += vj * (sj[k] as number) * (v[k] as number);
  }
  return 1 / dll + q;
}

const fitted = (r: Row, beta: Float64Array, rest: readonly number[]): number => {
  let f = beta[r.l] as number;
  for (const [j, x] of r.z) f += (rest[j] as number) * x;
  return f;
};

/** The right-hand side `Xᵀ (w ∘ v)`. */
function rhsOf(d: Design, w: Float64Array, v: (r: Row, i: number) => number): { bl: Float64Array; br: number[] } {
  const bl = new Float64Array(d.nLaps);
  const br = new Array<number>(d.q).fill(0);
  d.rows.forEach((r, i) => {
    const x = (w[i] as number) * v(r, i);
    if (x === 0) return;
    bl[r.l] = (bl[r.l] as number) + x;
    for (const [j, z] of r.z) br[j] = (br[j] as number) + x * z;
  });
  return { bl, br };
}

const MAX_ITERATIONS = 500;
/** The fit has converged when no fitted lap time moves by more than this (ms). */
const FIT_TOLERANCE_MS = 1e-9;

const huberWeight = (u: number): number => (Math.abs(u) <= HUBER_K ? 1 : HUBER_K / Math.abs(u));

/** Huber's M-estimate at the rows' fixed scales by IRLS to convergence. */
function irls(d: Design): { beta: Float64Array; rest: number[] } {
  const n = d.rows.length;
  const w = new Float64Array(n);
  d.rows.forEach((r, i) => (w[i] = 1 / (r.sigma * r.sigma)));
  let b = blocksOf(d, w);
  let rhs = rhsOf(d, w, (r) => r.y);
  let sol = solveWith(d, b, rhs.bl, rhs.br);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    d.rows.forEach((r, i) => (w[i] = huberWeight((r.y - fitted(r, sol.beta, sol.rest)) / r.sigma) / (r.sigma * r.sigma)));
    b = blocksOf(d, w);
    rhs = rhsOf(d, w, (r) => r.y);
    const next = solveWith(d, b, rhs.bl, rhs.br);
    // converged when no fitted lap time moves (ms)
    let change = 0;
    for (const r of d.rows) change = Math.max(change, Math.abs(fitted(r, next.beta, next.rest) - fitted(r, sol.beta, sol.rest)));
    sol = next;
    if (change <= FIT_TOLERANCE_MS) break;
  }
  return sol;
}

// ---------------------------------------------------------------------------------------------------------------------
// loss-scale's fit: each compound's scale at the learned lap noise, with its sensitivities

/** The reads of one race: each compound's learned curve, each driver's learned lap noise, the track's learned fuel effect. */
export type ScaleReads = { curve: (tyre: ProfileId) => LossCurveMs | null; sigma: (driver: ProfileId) => number | null; gamma: number; gammaKey: EntryKey };

/** One compound's scale in one race: its value, variance, degrees of freedom and `∂s / ∂` each read value. */
export type ScaleObs = { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> };

/** The unit curve's basis at `wearPct`: `∂ lossCurveAtMs / ∂ knot_j` (the curve is linear in its knots). */
export const curveBasis = (wearPct: number): number[] =>
  CURVE_KEYS.map((_, j) => lossCurveAtMs(CURVE_KEYS.map((__, k) => (k === j ? 1 : 0)) as unknown as LossCurveMs, wearPct));

/**
 * The race's fit at the learned noise (`loss-scale`): per compound with an identified scale its value, its variance
 * (the M-estimate's at the read noise, `HUBER.locVar` × (Xᵀ W X)⁻¹ with W = 1/σ²) and its sensitivities by implicit
 * differentiation of Huber's estimating equation (math §8.1): to each knot of each compound's curve, to each driver's
 * lap noise, to the fuel effect.
 */
export function fitScales(race: RaceSession, reads: ScaleReads): Map<ProfileId, ScaleObs> {
  const out = new Map<ProfileId, ScaleObs>();
  const laps = race.laps.filter((l) => l.role === 'ai' && reads.curve(l.tyre) !== null && reads.sigma(l.driver) !== null);
  if (laps.length === 0) return out;
  const d = designOf(
    laps,
    (l) => lossCurveAtMs(reads.curve(l.tyre) as LossCurveMs, l.wearMid),
    (l) => reads.sigma(l.driver) as number,
    (l) => l.ms - reads.gamma * l.fuelKg,
  );
  const sol = irls(d);
  // the model-based variance at the read noise
  const w = new Float64Array(d.rows.length);
  d.rows.forEach((r, i) => (w[i] = 1 / (r.sigma * r.sigma)));
  const bw = blocksOf(d, w);
  // the derivative's matrix: Huber's ψ′ / σ² (inside the cutoff)
  const inside = d.rows.map((r) => Math.abs((r.y - fitted(r, sol.beta, sol.rest)) / r.sigma) <= HUBER_K);
  const wd = new Float64Array(d.rows.length);
  d.rows.forEach((r, i) => (wd[i] = inside[i] ? 1 / (r.sigma * r.sigma) : 0));
  const bd = blocksOf(d, wd);
  const p = d.rows.length - (d.nLaps + d.q);
  /** dθ for a perturbation of the estimating equation g = Σ ψ(u_i)/σ_i x_i: (∂g/∂p as lap and rest parts). */
  const dTheta = (gl: Float64Array, gr: number[]): number[] => solveWith(d, bd, gl, gr).rest;
  const psiOver = (r: Row): number => {
    const u = (r.y - fitted(r, sol.beta, sol.rest)) / r.sigma;
    return Math.max(-HUBER_K, Math.min(HUBER_K, u)) / r.sigma;
  };
  for (const [tyre, j] of d.scaleIndex) {
    const s = sol.rest[j] as number;
    const v = HUBER.locVar * (((bw.sInv[j] as number[])[j] as number) || 0);
    if (!(v > 0) || !Number.isFinite(s)) continue;
    out.set(tyre, { value: s, variance: v, df: Math.max(1, p), sensitivities: {} });
  }
  if (out.size === 0) return out;
  const addSens = (ref: ValueRef, gl: Float64Array, gr: number[]): void => {
    const dt = dTheta(gl, gr);
    for (const [tyre, j] of d.scaleIndex) {
      const o = out.get(tyre);
      if (o === undefined) continue;
      const x = dt[j] as number;
      if (x !== 0 && Number.isFinite(x)) o.sensitivities[ref] = x;
    }
  };
  // ∂g/∂(knot j of compound k): −ψ′/σ² s_k B_j x_i + ψ(u_i)/σ_i B_j e_{s_k}, over compound k's laps
  for (const [tyre, sj] of d.scaleIndex) {
    const sk = sol.rest[sj] as number;
    CURVE_KEYS.forEach((key, kj) => {
      const gl = new Float64Array(d.nLaps);
      const gr = new Array<number>(d.q).fill(0);
      let any = false;
      d.rows.forEach((r, i) => {
        if (r.lap.tyre !== tyre) return;
        const bj = curveBasis(r.lap.wearMid)[kj] as number;
        if (bj === 0) return;
        any = true;
        const a = -(wd[i] as number) * sk * bj;
        gl[r.l] = (gl[r.l] as number) + a;
        for (const [jj, x] of r.z) gr[jj] = (gr[jj] as number) + a * x;
        gr[sj] = (gr[sj] as number) + psiOver(r) * bj;
      });
      if (any) addSens(refOf(tyre, key), gl, gr);
    });
  }
  // ∂g/∂σ_d: inside −2 r/σ³, outside −k sign(r)/σ², over driver d's laps
  for (const driver of sortedUnique(laps.map((l) => l.driver))) {
    const gl = new Float64Array(d.nLaps);
    const gr = new Array<number>(d.q).fill(0);
    d.rows.forEach((r, i) => {
      if (r.lap.driver !== driver) return;
      const res = r.y - fitted(r, sol.beta, sol.rest);
      const a = inside[i] ? (-2 * res) / r.sigma ** 3 : (-HUBER_K * Math.sign(res)) / (r.sigma * r.sigma);
      gl[r.l] = (gl[r.l] as number) + a;
      for (const [jj, x] of r.z) gr[jj] = (gr[jj] as number) + a * x;
    });
    addSens(refOf(driver, LAP_NOISE), gl, gr);
  }
  // ∂g/∂γ: −ψ′/σ² fuel_i x_i
  {
    const gl = new Float64Array(d.nLaps);
    const gr = new Array<number>(d.q).fill(0);
    d.rows.forEach((r, i) => {
      const a = -(wd[i] as number) * r.lap.fuelKg;
      if (a === 0) return;
      gl[r.l] = (gl[r.l] as number) + a;
      for (const [jj, x] of r.z) gr[jj] = (gr[jj] as number) + a * x;
    });
    addSens(refOf(race.track, reads.gammaKey), gl, gr);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// lap-noise's fit: each driver's scale, jointly with the fit

/** One driver role's scatter in one race: its value, variance and degrees of freedom. */
export type NoiseObs = { value: number; variance: number; df: number };

const MAD_SD = 1.482602218505602;

const medianOf = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

/** Huber's proposal 2 (location and scale together) of `xs`, from the median and the MAD; null without a spread. */
const locationScale = (xs: readonly number[]): { centre: number; scale: number } | null => {
  const n = xs.length;
  if (n < 2) return null;
  let centre = medianOf(xs);
  let scale = MAD_SD * medianOf(xs.map((x) => Math.abs(x - centre)));
  if (!(scale > 0)) return null;
  for (let it = 0; it < 500; it++) {
    const c = HUBER_K * scale;
    let sw = 0;
    let swx = 0;
    let ss = 0;
    for (const x of xs) {
      const r = x - centre;
      const a = Math.abs(r);
      const w = a <= c ? 1 : c / a;
      sw += w;
      swx += w * x;
      ss += Math.min(r * r, c * c);
    }
    const nextCentre = swx / sw;
    const nextScale = Math.sqrt(ss / ((n - 1) * HUBER.beta));
    const moved = Math.abs(nextCentre - centre) + Math.abs(nextScale - scale);
    centre = nextCentre;
    scale = nextScale;
    if (moved <= 1e-13 * (1 + Math.abs(centre))) break;
  }
  return { centre, scale };
};

/** One joint fit of AI laps with each driver's scale unknown: the design, the solution, each driver's scale and residual df. */
type JointFit = { d: Design; sol: { beta: Float64Array; rest: number[] }; sigma: Map<ProfileId, number>; df: Map<ProfileId, number> };

/**
 * Huber's M-estimate with each driver's scale unknown: per driver proposal 2's scale of its leverage-adjusted residuals,
 * iterated with the fit to the fixed point (started from least squares and each driver's MAD). Returns the drivers whose
 * laps keep less than one residual degree of freedom (Σ (1 − h)) once the fit leans on them: their scale has no interior
 * fixed point in this race (their scatter is masked by the lap effects' own uncertainty), so they are `unidentified`.
 */
function jointFit(ai: readonly FitLap[], stated: (l: FitLap) => number): JointFit | { unidentified: ProfileId[] } | null {
  const drivers = sortedUnique(ai.map((l) => l.driver));
  const sigma = new Map<ProfileId, number>();
  const d = designOf(ai, stated, () => 1, (l) => l.ms);
  const n = d.rows.length;
  const w = new Float64Array(n).fill(1);
  let b = blocksOf(d, w);
  let rhs = rhsOf(d, w, (r) => r.y);
  let sol = solveWith(d, b, rhs.bl, rhs.br);
  const resid = (r: Row): number => r.y - fitted(r, sol.beta, sol.rest);
  const pooled = MAD_SD * medianOf(d.rows.map((r) => Math.abs(resid(r))));
  if (!(pooled > 0)) return null;
  for (const dr of drivers) {
    const rs = d.rows.filter((r) => r.lap.driver === dr).map((r) => Math.abs(resid(r)));
    const s = rs.length > 0 ? MAD_SD * medianOf(rs) : 0;
    // a driver whose residuals show no spread starts from the race's (its own scale moves from there)
    sigma.set(dr, s > 0 ? s : pooled);
  }
  const lev = new Float64Array(n);
  const df = new Map<ProfileId, number>();
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    d.rows.forEach((r, i) => {
      const s = sigma.get(r.lap.driver) as number;
      w[i] = huberWeight(resid(r) / s) / (s * s);
    });
    b = blocksOf(d, w);
    rhs = rhsOf(d, w, (r) => r.y);
    sol = solveWith(d, b, rhs.bl, rhs.br);
    d.rows.forEach((r, i) => (lev[i] = Math.min(1, (w[i] as number) * quadOf(r, b))));
    for (const dr of drivers) df.set(dr, 0);
    d.rows.forEach((r, i) => df.set(r.lap.driver, (df.get(r.lap.driver) as number) + 1 - (lev[i] as number)));
    const unidentified = drivers.filter((dr) => (df.get(dr) as number) < 1);
    if (unidentified.length > 0) return { unidentified };
    let change = 0;
    for (const dr of drivers) {
      const s = sigma.get(dr) as number;
      const c = HUBER_K * s;
      let ss = 0;
      let m = 0;
      d.rows.forEach((r, i) => {
        if (r.lap.driver !== dr) return;
        const adj = resid(r) / Math.sqrt(1 - (lev[i] as number));
        ss += Math.min(adj * adj, c * c);
        m += 1;
      });
      const next = Math.sqrt(ss / (m * HUBER.beta));
      if (next > 0) {
        change = Math.max(change, Math.abs(next / s - 1));
        sigma.set(dr, next);
      }
    }
    if (change <= 1e-12) break;
  }
  return { d, sol, sigma, df };
}

/**
 * The race's fit with each AI driver's scale unknown (`lap-noise`, ruling Q1 c; `jointFit`): each AI driver's scale with
 * its variance from proposal 2 over its residual df. A driver left with less than one residual degree of freedom
 * observes no lap noise in this race, and the fit is made again without its laps (they would pin the lap effects).
 * A person's laps are measured against the AI fit, its car's level its own robust centre (the cut: they never enter it).
 */
export function fitNoise(race: RaceSession, curve: (tyre: ProfileId) => LossCurveMs | null): Map<string, NoiseObs> {
  const out = new Map<string, NoiseObs>();
  const stated = (l: FitLap): number => lossCurveAtMs(curve(l.tyre) as LossCurveMs, l.wearMid);
  let ai = race.laps.filter((l) => l.role === 'ai' && curve(l.tyre) !== null);
  let fit: JointFit | null = null;
  while (ai.length > 0) {
    const r = jointFit(ai, stated);
    if (r === null) break;
    if ('unidentified' in r) {
      const out_ = new Set(r.unidentified);
      ai = ai.filter((l) => !out_.has(l.driver));
      continue;
    }
    fit = r;
    break;
  }
  if (fit === null) return out;
  const { d, sol } = fit;
  for (const [dr, s] of fit.sigma) {
    const df = fit.df.get(dr) as number;
    if (s > 0) out.set(`ai|${dr}`, { value: s, variance: (HUBER.scaleVar * s * s) / df, df });
  }
  // the persons: their laps against the AI fit (its lap effects, compound offsets and scales), their car's level their own centre
  const people = sortedUnique(race.laps.filter((l) => l.role === 'human').map((l) => l.driver));
  for (const person of people) {
    const xs: number[] = [];
    for (const l of race.laps) {
      if (l.role !== 'human' || l.driver !== person || curve(l.tyre) === null) continue;
      const li = d.lapIndex.get(l.lap);
      const sj = d.scaleIndex.get(l.tyre);
      if (li === undefined || sj === undefined) continue;
      const tj = d.tyreIndex.get(l.tyre);
      xs.push(l.ms - (sol.beta[li] as number) - (tj === undefined ? 0 : (sol.rest[tj] as number)) - (sol.rest[sj] as number) * stated(l));
    }
    const ls = locationScale(xs);
    if (ls === null) continue;
    out.set(`human|${person}`, { value: ls.scale, variance: (HUBER.scaleVar * ls.scale * ls.scale) / (xs.length - 1), df: xs.length - 1 });
  }
  return out;
}
