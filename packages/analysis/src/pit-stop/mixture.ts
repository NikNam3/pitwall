// The stop mixture's numbers (R87; run5 revision §2.4; math §2.4, §8.1, §8.2): a routine stop's stationary time is one
// of three levels of the track plus a normal jitter, the level drawn with probabilities softmax([z_1, z_2, 0]) of the
// log-odds against level 3 (the track's, the race's shift, the driver role's). Pure functions only:
// - `levelPosterior`: a stop's posterior of each level under a flat prior over the levels, with its derivatives in each
//   level's time and the jitter (a categorical observation's rows and sensitivities);
// - `fitLevels`: the levels and the jitter from weighted stops by EM, from several starts, labels by the ordering;
// - `fitOdds`: the log-odds of one session's events (their posteriors and offsets) by Newton, under Jeffreys' prior on
//   the level probabilities at the events' mean offset (every session's value finite; math §8.2);
// - `routineReference`: a driver role's expected routine stop time and its spread at given levels, jitter and odds.

/** The levels' probabilities from log-odds against the last level (the reference): softmax of `[...z, 0]`. */
export const probabilities = (z: readonly number[]): number[] => {
  const all = [...z, 0];
  const m = Math.max(...all);
  const e = all.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};

/**
 * A stop's posterior of each level given its stationary time `x`, the levels' times `levels` and the jitter `jitter`
 * under a flat prior over the levels; `dLevel[i][l]` = ∂ post_l / ∂ level_i, `dJitter[l]` = ∂ post_l / ∂ jitter:
 * with ℓ_l = −½ ((x − L_l) / j)², ∂ℓ_l/∂L_i = δ_li (x − L_i) / j², ∂ℓ_l/∂j = (x − L_l)² / j³ and
 * ∂ post_l = post_l (∂ℓ_l − Σ_m post_m ∂ℓ_m).
 */
export const levelPosterior = (x: number, levels: readonly number[], jitter: number): { post: number[]; dLevel: number[][]; dJitter: number[] } => {
  const ll = levels.map((l) => -0.5 * ((x - l) / jitter) ** 2);
  const m = Math.max(...ll);
  const e = ll.map((v) => Math.exp(v - m));
  const s = e.reduce((a, b) => a + b, 0);
  const post = e.map((v) => v / s);
  const dLevel = levels.map((li, i) => {
    const g = (x - li) / (jitter * jitter);
    return post.map((p, l) => p * ((l === i ? 1 : 0) - (post[i] as number)) * g);
  });
  const dl = levels.map((l) => (x - l) ** 2 / jitter ** 3);
  const mean = post.reduce((a, p, l) => a + p * (dl[l] as number), 0);
  return { post, dLevel, dJitter: post.map((p, l) => p * ((dl[l] as number) - mean)) };
};

/** One weighted stop: its stationary time and its session's age weight. */
export type WeightedStop = { x: number; a: number };

/** The levels' fit: times in level order with their standard errors, the jitter with its, the weighted log-likelihood. */
export type LevelFit = { levels: number[]; levelSe: number[]; jitter: number; jitterSe: number; logLik: number };

const LOG_2PI = Math.log(2 * Math.PI);

/** One EM run from `start`; none when the jitter collapses (no spread to fit). */
function emFrom(stops: readonly WeightedStop[], start: { levels: readonly number[]; jitter: number }): LevelFit | null {
  const k = start.levels.length;
  let levels = [...start.levels];
  let jitter = start.jitter;
  let weights = levels.map(() => 1 / k);
  const total = stops.reduce((a, s) => a + s.a, 0);
  let logLik = Number.NEGATIVE_INFINITY;
  let mass = levels.map(() => 0);
  for (let it = 0; it < 1000; it++) {
    // E: each stop's responsibilities (log-sum-exp); the weighted log-likelihood at the current values
    const sx = levels.map(() => 0);
    const n = levels.map(() => 0);
    const resp: number[][] = [];
    let ll = 0;
    for (const s of stops) {
      const lw = levels.map((l, i) => Math.log(weights[i] as number) - 0.5 * ((s.x - l) / jitter) ** 2);
      const m = Math.max(...lw);
      const e = lw.map((v) => Math.exp(v - m));
      const sum = e.reduce((a, b) => a + b, 0);
      ll += s.a * (m + Math.log(sum) - Math.log(jitter) - 0.5 * LOG_2PI);
      const r = e.map((v) => v / sum);
      resp.push(r);
      r.forEach((ri, i) => {
        n[i] = (n[i] as number) + s.a * ri;
        sx[i] = (sx[i] as number) + s.a * ri * s.x;
      });
    }
    // M: each level with mass its weighted mean (one without keeps its time), the weights, the pooled jitter
    levels = levels.map((l, i) => ((n[i] as number) > 0 ? (sx[i] as number) / (n[i] as number) : l));
    weights = n.map((ni) => ni / total);
    let ss = 0;
    stops.forEach((s, e) => (resp[e] as number[]).forEach((ri, i) => (ss += s.a * ri * (s.x - (levels[i] as number)) ** 2)));
    const next = Math.sqrt(ss / total);
    if (!(next > 0) || !Number.isFinite(next)) return null;
    jitter = next;
    mass = n;
    if (Math.abs(ll - logLik) < 1e-10 * Math.max(1, Math.abs(ll))) {
      logLik = ll;
      break;
    }
    logLik = ll;
  }
  // labels by the ordering
  const order = levels.map((l, i) => i).sort((p, q) => (levels[p] as number) - (levels[q] as number));
  return {
    levels: order.map((i) => levels[i] as number),
    levelSe: order.map((i) => ((mass[i] as number) > 0 ? jitter / Math.sqrt(mass[i] as number) : Number.POSITIVE_INFINITY)),
    jitter,
    jitterSe: jitter / Math.sqrt(2 * total),
    logLik,
  };
}

/** The weighted `q`-quantile of the stops' times. */
const quantile = (stops: readonly WeightedStop[], q: number): number => {
  const sorted = [...stops].sort((a, b) => a.x - b.x);
  const total = sorted.reduce((a, s) => a + s.a, 0);
  let c = 0;
  for (const s of sorted) {
    c += s.a;
    if (c >= q * total) return s.x;
  }
  return (sorted[sorted.length - 1] as WeightedStop).x;
};

/**
 * The levels and the jitter of weighted stops by EM (free mixing weights: the odds are their own estimators'), the best
 * of two starts by likelihood: `start` (the values the estimate starts from) and the stops' 1/6, 1/2 and 5/6 quantiles
 * at the same jitter; none without stops or when every start collapses.
 */
export function fitLevels(stops: readonly WeightedStop[], start: { levels: readonly number[]; jitter: number }): LevelFit | null {
  if (stops.length === 0 || !(stops.reduce((a, s) => a + s.a, 0) > 0)) return null;
  const k = start.levels.length;
  const starts = [start, { levels: Array.from({ length: k }, (_, i) => quantile(stops, (2 * i + 1) / (2 * k))), jitter: start.jitter }];
  let best: LevelFit | null = null;
  for (const s of starts) {
    const fit = emFrom(stops, s);
    if (fit !== null && (best === null || fit.logLik > best.logLik)) best = fit;
  }
  return best;
}

/** One event of a categorical draw: its posterior of each level (flat prior), its offsets (log-odds added), its weight. */
export type OddsEvent = { post: readonly number[]; offsets: readonly number[]; w: number };

/** 2 × 2 (or n × n) inverse by Gauss–Jordan; none when singular. */
const inverse = (m: readonly (readonly number[])[]): number[][] | null => {
  const n = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs((a[r] as number[])[c] as number) > Math.abs((a[p] as number[])[c] as number)) p = r;
    const pivot = (a[p] as number[])[c] as number;
    if (!(Math.abs(pivot) > 1e-300)) return null;
    [a[c], a[p]] = [a[p] as number[], a[c] as number[]];
    const row = a[c] as number[];
    for (let j = 0; j < 2 * n; j++) row[j] = (row[j] as number) / pivot;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = (a[r] as number[])[c] as number;
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) (a[r] as number[])[j] = ((a[r] as number[])[j] as number) - f * (row[j] as number);
    }
  }
  return a.map((row) => row.slice(n));
};

/**
 * The log-odds θ of a session's events (math §8.2): the maximum of Σ_e w_e log Σ_i post_ei p_i(θ + o_e) + ½ Σ_i log
 * p_i(θ + ō) (Jeffreys' prior on the level probabilities at the events' mean offset ō: every session's value finite,
 * one with a level unseen included), by damped Newton with the exact Hessian; its covariance the inverse of the
 * information there. With q_e = p(θ + o_e), π_ei = post_ei q_ei / Σ_l post_el q_el: ∂/∂θ_j = Σ_e w_e (π_ej − q_ej) +
 * ½ (1 − K p_j(θ + ō)); ∂²/∂θ_j∂θ_k = Σ_e w_e (π_ej (δ_jk − π_ek) − q_ej (δ_jk − q_ek)) − (K / 2) p_j (δ_jk − p_k).
 * None without events or when the information is singular.
 */
export function fitOdds(events: readonly OddsEvent[], start: readonly number[]): { theta: number[]; cov: number[][] } | null {
  if (events.length === 0) return null;
  const d = start.length;
  const K = d + 1;
  const wSum = events.reduce((a, e) => a + e.w, 0);
  if (!(wSum > 0)) return null;
  const meanOffset = Array.from({ length: d }, (_, j) => events.reduce((a, e) => a + e.w * (e.offsets[j] ?? 0), 0) / wSum);
  const objective = (theta: readonly number[]): number => {
    let f = 0;
    for (const e of events) {
      const q = probabilities(theta.map((t, j) => t + (e.offsets[j] ?? 0)));
      f += e.w * Math.log(e.post.reduce((a, p, i) => a + p * (q[i] as number), 0));
    }
    const p = probabilities(theta.map((t, j) => t + (meanOffset[j] as number)));
    return f + 0.5 * p.reduce((a, x) => a + Math.log(x), 0);
  };
  const derivatives = (theta: readonly number[]): { g: number[]; h: number[][] } => {
    const g = Array.from({ length: d }, () => 0);
    const h = Array.from({ length: d }, () => Array.from({ length: d }, () => 0));
    for (const e of events) {
      const q = probabilities(theta.map((t, j) => t + (e.offsets[j] ?? 0)));
      const L = e.post.reduce((a, p, i) => a + p * (q[i] as number), 0);
      const pi = q.map((qi, i) => ((e.post[i] as number) * qi) / L);
      for (let j = 0; j < d; j++) {
        g[j] = (g[j] as number) + e.w * ((pi[j] as number) - (q[j] as number));
        for (let k = 0; k < d; k++) {
          const dj = j === k ? 1 : 0;
          (h[j] as number[])[k] = ((h[j] as number[])[k] as number) + e.w * ((pi[j] as number) * (dj - (pi[k] as number)) - (q[j] as number) * (dj - (q[k] as number)));
        }
      }
    }
    const p = probabilities(theta.map((t, j) => t + (meanOffset[j] as number)));
    for (let j = 0; j < d; j++) {
      g[j] = (g[j] as number) + 0.5 * (1 - K * (p[j] as number));
      for (let k = 0; k < d; k++) (h[j] as number[])[k] = ((h[j] as number[])[k] as number) - (K / 2) * (p[j] as number) * ((j === k ? 1 : 0) - (p[k] as number));
    }
    return { g, h };
  };
  let theta = [...start];
  let f = objective(theta);
  for (let it = 0; it < 200; it++) {
    const { g, h } = derivatives(theta);
    const negH = h.map((row) => row.map((x) => -x));
    const inv = inverse(negH);
    // a step along the Newton direction where the information is positive definite, else along the gradient
    let step = inv === null ? g : inv.map((row) => row.reduce((a, x, k) => a + x * (g[k] as number), 0));
    if (step.reduce((a, s, j) => a + s * (g[j] as number), 0) <= 0) step = g;
    let t = 1;
    let next = theta.map((x, j) => x + t * (step[j] as number));
    let fn = objective(next);
    while (!(fn >= f) && t > 1e-12) {
      t /= 2;
      next = theta.map((x, j) => x + t * (step[j] as number));
      fn = objective(next);
    }
    const moved = Math.max(...next.map((x, j) => Math.abs(x - (theta[j] as number))));
    theta = next;
    f = fn;
    if (moved < 1e-12) break;
  }
  const { h } = derivatives(theta);
  const cov = inverse(h.map((row) => row.map((x) => -x)));
  if (cov === null || cov.some((row, j) => !((row[j] as number) > 0) || !Number.isFinite(row[j] as number))) return null;
  return { theta, cov };
}

/**
 * A driver role's routine stop as the mixture gives it (R87): its expected stationary time m = Σ_i p_i L_i at the
 * log-odds `z` (the track's + the role's), its variance Σ_i p_i (L_i − m)² + j², and the derivatives of m: ∂m/∂L_i = p_i,
 * ∂m/∂z_j = p_j (L_j − m).
 */
export const routineReference = (levels: readonly number[], jitter: number, z: readonly number[]): { mean: number; variance: number; dLevel: number[]; dOdds: number[] } => {
  const p = probabilities(z);
  const mean = p.reduce((a, pi, i) => a + pi * (levels[i] as number), 0);
  const variance = p.reduce((a, pi, i) => a + pi * ((levels[i] as number) - mean) ** 2, 0) + jitter * jitter;
  return { mean, variance, dLevel: p, dOdds: z.map((_, j) => (p[j] as number) * ((levels[j] as number) - mean)) };
};
