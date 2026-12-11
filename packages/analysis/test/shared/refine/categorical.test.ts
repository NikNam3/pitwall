// R87's joint odds refinement (run5 revision §2.4, review 3 N7; math §3, §8.1, §8.2; C43, C62a "In a run"): a
// `categorical` observation (a session's stops, each drawn from one of three levels by log-odds against the last)
// refines a profile's two odds levels jointly, by two-dimensional numeric integration over their Student-t levels
// against the multinomial likelihood of the session's events (R43's quadrature as a product rule), never
// coordinate-wise; its sensitivities to the level values the posteriors read (`pit-stop.levelMs.*`, `.levelJitterMs`)
// pass through by secants.
//
// A toy estimator over the real catalogue keys `pit-stop.levelOdds.1`, `.2` (lane NOISE declares them; the refine
// calculators look entries up in `ALL_ENTRIES`): each lap of this race is one event, its lap time naming its level
// (1, 2 or 3). The reference is this file's own grid integration; the planted odds are this file's own numbers, never
// a research value.
import { describe, expect, it } from 'vitest';
import type { Known, ProfileId, ValueRef } from '@pitwall/domain';
import type { CategoricalObservation, DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../../src/shared/refine/index.ts';
import { fromScratch, laps as lapsOf, learned, num, ref, refineView } from './support.ts';

const TRACK: ProfileId = 'track:3';
const ODDS = ['pit-stop.levelOdds.1', 'pit-stop.levelOdds.2'] as const;
const JOINT: ValueRef[] = ODDS.map((k) => ref(TRACK, k));
const LEVEL_1: ValueRef = ref(TRACK, 'pit-stop.levelMs.1');

const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};

/** The toy's statistic: this session's events by level (1-based). */
type Stat = { levels: number[] };

/**
 * A toy stop-odds estimator: each lap one event at level `lapTimeMs` (1, 2, 3); its observation one-hot posteriors (or,
 * with `soft`, each row shifted by `h · d` toward level 1, `d` the sensitivity it reports to `pit-stop.levelMs.1`).
 */
const toyOdds = (o: { h?: number } = {}): Estimator<unknown> => {
  const d = [0.02, 0, -0.02];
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
    measure: (slice) => ({ levels: slice.projection.laps.map((l) => l.lapTimeMs as number) }),
    empty: { levels: [] },
    combine: (a, b) => ({ levels: [...a.levels, ...b.levels] }),
    subtract: (a, b) => ({ levels: a.levels.slice(0, a.levels.length - b.levels.length) }),
    discount: (s) => s,
    estimate: () => ({}),
    fromValue: () => ({ levels: [] }),
    observe: (s) => {
      if (s.levels.length === 0) return { values: {}, blocks: [] };
      const h = o.h ?? 0;
      const posteriors = s.levels.map((level) => [1, 2, 3].map((i, j) => (i === level ? 0.94 : 0.03) + h * (d[j] as number)));
      const obs: CategoricalObservation = {
        kind: 'categorical',
        levels: 3,
        joint: JOINT,
        posteriors,
        offsets: s.levels.map(() => [0, 0]),
        sensitivities: { [LEVEL_1]: s.levels.map(() => [...d]) },
      };
      return { values: Object.fromEntries(JOINT.map((r) => [r, obs])), blocks: [] };
    },
  };
  return e as unknown as Estimator<unknown>;
};

/** The planted profile: learned odds −1 and −0.5 (no spread of their own), round and session τ 0.6 and 0.8 each. */
const V = [-1, -0.5];
const TAU = { round: 0.6, session: 0.8 };
const VALUES: ProfileValues = {
  [TRACK]: Object.fromEntries(
    ODDS.flatMap((k, j) => [
      [k, learned(V[j] as number, 0)],
      [`${k}.tauRound`, learned(TAU.round, 0)],
      [`${k}.tauSession`, learned(TAU.session, 0)],
    ]),
  ),
  'track:population': Object.fromEntries(ODDS.map((k, j) => [k, learned(V[j] as number, 1)])),
};

/**
 * This race's events: `counts[i]` stops at level i + 1, each one lap of car 0; `levelSpread`: the track's learned level-1
 * time 2600 ms with that spread (the value the posteriors read).
 */
const viewOf = (counts: readonly number[], levelSpread: Readonly<Record<ValueRef, number>> = {}): EngineView => {
  const levels = counts.flatMap((n, i) => Array.from({ length: n }, () => i + 1));
  const ls = levels.map((level, k) => ({ ...lapsOf(0, 1, level, 10 + k)[0]!, lapNumber: k + 1 }));
  const spread = levelSpread[LEVEL_1];
  const values: ProfileValues = spread === undefined ? VALUES : { ...VALUES, [TRACK]: { ...VALUES[TRACK], 'pit-stop.levelMs.1': learned(2600, spread) } };
  return refineView({ kind: 'race', laps: ls, values });
};

const liveOf = (e: Estimator<unknown>, view: EngineView): DeepReadonly<LiveOutput> => {
  const roundOut = roundCalculator(e).compute(view);
  value<RoundOutput>(roundOut);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  return value<LiveOutput>(fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound) as Known<DeepReadonly<LiveOutput>>);
};

/**
 * The reference: the posterior mean of (θ1, θ2) = v + u with u_j ~ N(0, τ_round² + τ_session²) independent (ν 1000: the
 * normal), against Π_e Σ_i w_ei · softmax(θ1, θ2, 0)_i, by a 2-D grid (a product rule over both levels at once).
 */
function reference(counts: readonly number[]): [number, number] {
  const s = Math.hypot(TAU.round, TAU.session);
  const n = 241;
  const lo = (j: number) => (V[j] as number) - 7 * s;
  const step = (14 * s) / (n - 1);
  const rows = counts.flatMap((c, i) => Array.from({ length: c }, () => [1, 2, 3].map((l) => (l === i + 1 ? 0.94 : 0.03))));
  let z = 0;
  let m1 = 0;
  let m2 = 0;
  for (let a = 0; a < n; a++) {
    const t1 = lo(0) + a * step;
    for (let b = 0; b < n; b++) {
      const t2 = lo(1) + b * step;
      const den = Math.exp(t1) + Math.exp(t2) + 1;
      const p = [Math.exp(t1) / den, Math.exp(t2) / den, 1 / den];
      let logL = -0.5 * (((t1 - (V[0] as number)) / s) ** 2 + ((t2 - (V[1] as number)) / s) ** 2);
      for (const w of rows) logL += Math.log((w[0] as number) * (p[0] as number) + (w[1] as number) * (p[1] as number) + (w[2] as number) * (p[2] as number));
      const wt = Math.exp(logL);
      z += wt;
      m1 += wt * t1;
      m2 += wt * t2;
    }
  }
  return [m1 / z, m2 / z];
}

describe("the categorical observation's joint refinement (R87; run5 revision §2.4)", () => {
  it('a race of stops refines the profile\'s two odds levels without throwing', () => {
    expect(() => liveOf(toyOdds(), viewOf([3, 2, 5]))).not.toThrow();
  });

  it('five stops: both odds equal the joint 2-D posterior mean (the product rule over both levels), to 0.03', () => {
    const counts = [3, 1, 1];
    const live = liveOf(toyOdds(), viewOf(counts));
    const [r1, r2] = reference(counts);
    expect(Math.abs(num(live.live[TRACK]?.[ODDS[0]]) - r1), `odds 1 vs ${r1}`).toBeLessThan(0.03);
    expect(Math.abs(num(live.live[TRACK]?.[ODDS[1]]) - r2), `odds 2 vs ${r2}`).toBeLessThan(0.03);
  });

  it("joint, never coordinate-wise: stops only at level 1 move odds 2 too (each odds' likelihood holds the other's level)", () => {
    const counts = [6, 0, 0];
    const live = liveOf(toyOdds(), viewOf(counts));
    const [r1, r2] = reference(counts);
    expect(num(live.live[TRACK]?.[ODDS[0]])).toBeGreaterThan(V[0] as number);
    expect(Math.abs(num(live.live[TRACK]?.[ODDS[1]]) - r2)).toBeLessThan(0.03);
    expect(Math.abs(num(live.live[TRACK]?.[ODDS[0]]) - r1)).toBeLessThan(0.03);
  });

  it('a planted session recovers: 400 stops drawn at shares 50 %, 20 %, 30 % give odds near log(5/3) and log(2/3)', () => {
    const live = liveOf(toyOdds(), viewOf([200, 80, 120]));
    expect(Math.abs(num(live.live[TRACK]?.[ODDS[0]]) - Math.log(5 / 3))).toBeLessThan(0.15);
    expect(Math.abs(num(live.live[TRACK]?.[ODDS[1]]) - Math.log(2 / 3))).toBeLessThan(0.15);
  });

  it("the observation's sensitivity to a level value carries that value's spread into the refined odds' spread (math §8.1, §12: the chain's)", () => {
    const counts = [3, 1, 1];
    // the shift the sensitivity describes moves the refined odds (the secant is not 0)
    const h = 1e-3;
    const at = (by: number) => num(liveOf(toyOdds({ h: by }), viewOf(counts)).live[TRACK]?.[ODDS[0]]);
    expect(Math.abs(at(h) - at(-h))).toBeGreaterThan(0);
    const withSpread = liveOf(toyOdds(), viewOf(counts, { [LEVEL_1]: 300 })).live[TRACK]?.[ODDS[0]]?.total ?? NaN;
    const exact = liveOf(toyOdds(), viewOf(counts, { [LEVEL_1]: 0 })).live[TRACK]?.[ODDS[0]]?.total ?? NaN;
    expect(withSpread).toBeGreaterThan(exact);
  });

  it("the refined calculator's output names the odds under refined:<id>", () => {
    expect(refinedCalculator(toyOdds(), { live: ['laps'] }).id).toBe(refinedId('pit-stop.stop-odds'));
  });
});
