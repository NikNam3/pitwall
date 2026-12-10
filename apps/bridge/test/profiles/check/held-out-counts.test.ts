// The held-out check compares count entries (FIXRUN5 lane CHECK; run5 revision §6 D2; R43; C86): per held race and
// profile, a count row: its events N given its exposure E, predicted from the fold's rate λ̂ (at the held setting) ±
// its total on the log scale, mixed over its round and session τ (Student-t, ν: the refinement's new-session start,
// `rateSessionValue(learned, termVar, τs, [], 'new')`); its score a randomised PIT of N under that predictive
// (u = F(N − 1) + V · (F(N) − F(N − 1)), V uniform from a seeded generator); coverage80 = the share of PITs in
// [0.1, 0.9]; meanAbs = mean |N − E · λ̂|; a pooled line ΣN against ΣE · λ̂.
// The planted world: single-race rounds, ten AI drivers, each with a planted base rate per lap; each driver's session
// log-rate varies by the model's own levels (a Student-t of scale τ_S, ν the hyper's; a small normal round level), its
// events Poisson given its exposure. Synthetic sessions only (C84); every number planted.
import { known, LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { ageWeight, rateSessionValue } from '@pitwall/analysis';
import type { Estimator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../../../../packages/engine/src/util/rng.ts';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { heldName, heldOutChain, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import type { ChainInput, ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, declaredOf, entry, rateToy, ref, toySession, withGenerated } from '../learn/support.ts';
import { inside80 } from './held-oracle.ts';

const KEY: EntryKey = 'toy.rate';
const ID = 'toy-rate';
const DRIVERS = 10;
const SESSIONS = 60;
/** Each driver's exposure (laps) per race. */
const EXPOSURE = 50;
/** The planted τs on the log-rate: a small round level, a session level of scale τ_S. */
const TAU = { tauRound: 0.02, tauSession: 0.6 } as const;
const NU = LEARN_HYPER_DEFAULTS.nu;

const driverOf = (k: number): ProfileId => `driver:ai:${k + 1}`;
/** Driver k's planted base rate per lap. */
const rateOf = (k: number): number => 0.06 + 0.01 * k;

const gaussOf = (next: () => number): number => Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
function tDraw(next: () => number, nu: number, scale: number): number {
  let chi = 0;
  for (let i = 0; i < nu; i++) chi += gaussOf(next) ** 2;
  return (gaussOf(next) / Math.sqrt(chi / nu)) * scale;
}
/** A Poisson draw (Knuth). */
function poisson(next: () => number, mu: number): number {
  const l = Math.exp(-mu);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= next();
  } while (p > l);
  return k - 1;
}

/** `n` laps of which `events` are events (a rate toy lap is an event when its time is 1), spread over the laps. */
const eventLaps = (n: number, events: number): number[] => Array.from({ length: n }, (_, j) => (j < events ? 1 : 1000));

function world(seed = 9): ChainSession[] {
  const rng = createRng(seed);
  const out: ChainSession[] = [];
  for (let s = 0; s < SESSIONS; s++) {
    const slots = Array.from({ length: DRIVERS }, (_, k) => {
      const eta = TAU.tauRound * gaussOf(rng.next) + tDraw(rng.next, NU, TAU.tauSession);
      const n = Math.min(EXPOSURE, poisson(rng.next, EXPOSURE * rateOf(k) * Math.exp(eta)));
      return { ai: driverOf(k), car: `car:${k}`, laps: eventLaps(EXPOSURE, n) };
    });
    out.push(toySession({ uid: 300 + s, kind: 'race', round: `c${s}`, daysOld: s, slots }));
  }
  return out;
}

export function countInput(): ChainInput {
  const estimators = [rateToy({ id: ID, key: KEY, log: [], who: 'driver' })] as Estimator<unknown>[];
  const entries = withGenerated([entry(KEY, 'driver', { estimator: ID, kind: 1, unit: 'perLap', range: [0, 1] })]);
  const plain = declaredOf(entries);
  const override: Record<ValueRef, ProfileValue> = {};
  for (const p of [...Array.from({ length: DRIVERS }, (_, k) => driverOf(k)), AI_POP])
    for (const [suffix, v] of Object.entries(TAU)) {
      const d = plain(p, `${KEY}.${suffix}`);
      if (d !== undefined) override[ref(p, `${KEY}.${suffix}`)] = { ...d, value: known(v, 0) };
    }
  expect(Object.keys(override).length, 'the τs are declared somewhere the check reads them').toBeGreaterThan(0);
  return chainInput({ estimators, entries, sessions: world(), declared: declaredOf(entries, override) });
}

/** The Poisson CDF P(N ≤ k | μ) (0 below k = 0). */
function poissonCdf(k: number, mu: number): number {
  if (k < 0) return 0;
  let term = Math.exp(-mu);
  let sum = term;
  for (let j = 1; j <= k; j++) {
    term *= mu / j;
    sum += term;
  }
  return Math.min(sum, 1);
}

/**
 * The oracle's predictive CDF of N: log λ a Student-t (ν) of centre `logMean` and standard deviation `logSd` (its scale
 * logSd · √((ν − 2)/ν)), N Poisson(E · λ); by Simpson's rule over u = tan φ.
 */
function countCdf(k: number, exposure: number, logMean: number, logSd: number, nu: number): number {
  const scale = nu > 2 ? logSd * Math.sqrt((nu - 2) / nu) : logSd;
  const density = (u: number): number => (1 + (u * u) / nu) ** (-(nu + 1) / 2);
  const N = 4000;
  const a = -Math.PI / 2 + 1e-6;
  const b = Math.PI / 2 - 1e-6;
  const h = (b - a) / N;
  let mass = 0;
  let cdf = 0;
  for (let i = 0; i <= N; i++) {
    const phi = a + i * h;
    const u = Math.tan(phi);
    const w = ((i === 0 || i === N ? 1 : i % 2 === 1 ? 4 : 2) * density(u)) / Math.cos(phi) ** 2;
    mass += w;
    cdf += w * poissonCdf(k, exposure * Math.exp(Math.min(logMean + scale * u, 50)));
  }
  return cdf / mass;
}

const valueOf = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);

/** One (held session, driver)'s events and exposure, as the rate toy counts them, and the session's start time (ms). */
type Cell = { n: number; e: number; at: number };

/** Each (held session, driver)'s events and exposure, as the rate toy counts them. */
function cellsOf(sessions: readonly ChainSession[]): Map<string, Cell> {
  const out = new Map<string, Cell>();
  for (const s of sessions)
    for (const l of s.slice.projection.laps) {
      const k = `${heldName(s.ref)} ${s.slice.association.aiDriver[l.carId as number] as string}`;
      const c = out.get(k) ?? { n: 0, e: 0, at: Date.parse(s.slice.startedAt) };
      c.e += 1;
      if ((l.lapTimeMs as number) === 1) c.n += 1;
      out.set(k, c);
    }
  return out;
}

const DAY_MS = 86_400_000;

/**
 * The fold's rate of `driver` without `held` (the rate toy's estimate over its discounted statistic: (k + ½) / E, total
 * rate / √(k + ½)), each training session's events and exposure weighted by the chain's age weight (R63; `ageWeight`,
 * the days to the fold's newest training session, the AI half-life).
 */
function foldRate(cells: Map<string, Cell>, held: string, driver: ProfileId, halfLifeDays: number): ProfileValue {
  const training = [...cells].filter(([name]) => !name.startsWith(`${held} `));
  const newest = Math.max(...training.map(([, c]) => c.at));
  let k = 0;
  let e = 0;
  for (const [name, c] of training) {
    if (!name.endsWith(` ${driver}`)) continue;
    const w = ageWeight(Math.max(0, (newest - c.at) / DAY_MS), halfLifeDays);
    k += w * c.n;
    e += w * c.e;
  }
  const rate = (k + 0.5) / e;
  return pv(rate, rate / Math.sqrt(k + 0.5));
}

describe('heldOutChain: count entries get rows, scored by a randomised PIT (D2)', () => {
  const input = countInput();
  const result = heldOutChain(input, 'session');
  const r = result.byEstimator[ID];
  const rows = (r?.perHeldOut ?? []).filter((x) => x.key === KEY);
  const cells = cellsOf(input.sessions);

  it('a count row per held race and profile: measured its events N, exposure E, predicted E · λ̂ (the fold\'s rate)', () => {
    expect(rows.length).toBe(DRIVERS * SESSIONS);
    for (const row of rows) {
      const c = cells.get(`${row.held} ${row.profile}`);
      expect(c, `${row.held} ${row.profile}`).toBeDefined();
      expect(row.exposure, `${row.held} ${row.profile} exposure`).toBe(c?.e);
      expect(row.measured, `${row.held} ${row.profile} events`).toEqual(known(c?.n as number, 0));
      const lambda = foldRate(cells, row.held, row.profile, input.hyper.halfLifeAiDays);
      expect(valueOf(row.predicted.value), `${row.held} ${row.profile} E · λ̂`).toBeCloseTo((c?.e as number) * valueOf(lambda.value), 9);
    }
  });

  it('the PIT lies between F(N − 1) and F(N) of the predictive (the fold\'s rate ± its total on the log scale, mixed over the round and session τ)', () => {
    for (const row of rows.slice(0, 60)) {
      const c = cells.get(`${row.held} ${row.profile}`) as { n: number; e: number };
      const learned = foldRate(cells, row.held, row.profile, input.hyper.halfLifeAiDays);
      // the new session's start on the log-rate (R35; R43's rate level): the fold's λ̂, its total² the term variance
      const start = rateSessionValue(learned, learned.total ** 2, { tauRound: TAU.tauRound, tauSession: TAU.tauSession, nu: NU }, [], 'new');
      const logMean = Math.log(valueOf(start.value));
      const logSd = start.total / valueOf(start.value);
      const lo = countCdf(c.n - 1, c.e, logMean, logSd, NU);
      const hi = countCdf(c.n, c.e, logMean, logSd, NU);
      expect(row.pit?.known, `${row.held} ${row.profile} pit known`).toBe(true);
      const u = valueOf(row.pit as HeldOutRow['z']);
      expect(u, `${row.held} ${row.profile} pit ${u} in [${lo}, ${hi}]`).toBeGreaterThanOrEqual(lo - 1e-3);
      expect(u, `${row.held} ${row.profile} pit ${u} in [${lo}, ${hi}]`).toBeLessThanOrEqual(hi + 1e-3);
    }
  });

  it('the randomised PIT is deterministic: the same check twice gives the same PITs (C2: a seeded generator)', () => {
    const again = (heldOutChain(countInput(), 'session').byEstimator[ID]?.perHeldOut ?? []).filter((x) => x.key === KEY);
    expect(again.map((x) => x.pit)).toEqual(rows.map((x) => x.pit));
  });

  it('coverage80 = the share of PITs in [0.1, 0.9], ≈ 0.8 in the planted world', () => {
    const inside = rows.filter((x) => inside80(valueOf(x.pit as HeldOutRow['z']))).length;
    expect(r?.coverage80).toEqual(known(expect.closeTo(inside / rows.length, 12) as number, 0));
    expect(inside / rows.length).toBeGreaterThan(0.7);
    expect(inside / rows.length).toBeLessThan(0.9);
  });

  it('the premise: a Poisson predictive at λ̂ alone (no τ mixing) covers far too little', () => {
    const rng = createRng(3);
    const plain = rows.filter((x) => {
      const mu = valueOf(x.predicted.value);
      const n = valueOf(x.measured);
      const u = poissonCdf(n - 1, mu) + rng.next() * (poissonCdf(n, mu) - poissonCdf(n - 1, mu));
      return inside80(u);
    }).length;
    expect(plain / rows.length).toBeLessThan(0.68);
  });

  it('meanAbs = the mean |N − E · λ̂|; the pooled line ΣN against ΣE · λ̂', () => {
    const abs = rows.map((x) => Math.abs(valueOf(x.measured) - valueOf(x.predicted.value)));
    expect(r?.meanAbs).toEqual(known(expect.closeTo(abs.reduce((a, b) => a + b, 0) / abs.length, 9) as number, 0));
    expect(r?.pooledCounts?.events).toBe(rows.reduce((a, x) => a + valueOf(x.measured), 0));
    expect(r?.pooledCounts?.expected).toBeCloseTo(rows.reduce((a, x) => a + valueOf(x.predicted.value), 0), 6);
  });

  it('a count row is no longer skipped (Q2 a void): the skipped count holds only values without a prediction', () => {
    expect(r?.skipped).toBe(0);
  });
});
