// Kind-1 entries of the robust and logistic families (design §6; review B3): the family per session, then pooled with
// its two τs (t, ν).
import { describe, expect, it } from 'vitest';
import { perSessionPooled, robust, type RobustStat } from '../../../src/shared/estimation/index.ts';
import { seeded } from './support.ts';

const SCALE = 0.5;
/** The robust family per session: its own Huber centre (a flat prior) ± scale / √nEff. */
const robustCentres = {
  estimate: (s: RobustStat): { value: number; se: number } => {
    const e = robust.estimate(s, { mean: 0, sd: 1e6 }, SCALE);
    return { value: e.centre, se: SCALE / Math.sqrt(e.nEff) };
  },
};

const VALUE = 2;
const TAU_S = 0.3;
const TAU_W = 0.1;
const TAU = { session: { logMean: Math.log(0.2), logSd: 1 }, round: { logMean: Math.log(0.1), logSd: 1 } };

/** 8 rounds of 3 sessions, 20 stops each with two outliers (+5): the robust centre needs no trimming. */
const simulate = (rng: ReturnType<typeof seeded>): { s: RobustStat; weight: number; round: string }[] => {
  const out: { s: RobustStat; weight: number; round: string }[] = [];
  for (let r = 0; r < 8; r++) {
    const uW = TAU_W * rng.gauss();
    for (let k = 0; k < 3; k++) {
      const centre = VALUE + uW + TAU_S * rng.gauss();
      const xs = Array.from({ length: 20 }, (_, i) => centre + (i < 2 ? 5 : SCALE * rng.gauss()));
      out.push({ s: robust.of(xs), weight: 1, round: `r${r}` });
    }
  }
  return out;
};

describe('perSessionPooled', () => {
  it('perSessionPooled over robust per-session centres recovers a planted value and session τ', () => {
    const rng = seeded(53);
    const sims = 20;
    let value = 0;
    let tau = 0;
    for (let sim = 0; sim < sims; sim++) {
      const e = perSessionPooled(robustCentres, simulate(rng), { mean: 0, sd: 100 }, TAU, 4);
      if (Math.abs(e.value - VALUE) <= 3 * e.spread) value++;
      if (e.tau.lo <= TAU_S && TAU_S <= e.tau.hi) tau++;
      expect(e.tauRound.median).toBeGreaterThan(0);
    }
    expect(value / sims).toBeGreaterThanOrEqual(0.9);
    expect(tau / sims).toBeGreaterThanOrEqual(0.8);
  });

  it('a session with a lower age weight counts less', () => {
    const fresh = { s: robust.of([0, 0.1, -0.1, 0.05]), weight: 1, round: 'r1' };
    const other = (weight: number): { s: RobustStat; weight: number; round: string } => ({ s: robust.of([1, 1.1, 0.9, 1.05]), weight, round: 'r2' });
    const a = perSessionPooled(robustCentres, [fresh, other(1)], { mean: 0, sd: 100 }, TAU, 1000);
    const b = perSessionPooled(robustCentres, [fresh, other(0.25)], { mean: 0, sd: 100 }, TAU, 1000);
    expect(b.value).toBeLessThan(a.value);
  });

  it('no session gives the prior', () => {
    const e = perSessionPooled(robustCentres, [], { mean: 1.5, sd: 0.4 }, TAU, 4);
    expect(e.value).toBe(1.5);
    expect(e.spread).toBe(0.4);
    expect(e.df).toBe(0);
  });
});
