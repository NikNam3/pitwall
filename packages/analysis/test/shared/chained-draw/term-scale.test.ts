// A term's level on the term's own scale (R97, math §12; simulator switch LG): the kind-1 level is R35's draw minus
// layer 1's draw of the term's members, so the term's value is R35's draw whatever layer 1 drew. For a log-scale term
// the level is the deviation on the log, `ln(R35 draw / v̂) − ln(layer-1 draw / v̂)` (a share's on the logit), combined
// multiplicatively (R95): with no observation at all, two races whose layer 1 drew differently and whose level drew the
// same give the same term value. A linear term keeps the linear difference (as before).
//
// The two races share every generator number but the first two: layer 1's two normals (the term's value and a second
// value, one Box–Muller pair) take those, the level's normal the numbers after them. A third value reads the term's
// value with sensitivity 1 and no own spread, so its draw shows what layer 1 drew (`draw − v̂`, handed on in the unit).
import type { ValueRef } from '@pitwall/domain';
import type { Rng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { drawnRefs, drawRace, type ChainedInput, type DrawScale } from '../../../src/shared/chained-draw/index.ts';
import { profileRng } from '../../../src/race-forecast/draws.ts';
import { level, value } from './support.ts';

const OTHER: ValueRef = 'track:3|pit-loss.laneMs.green';
const SHOW: ValueRef = 'driver:ai:3|pit-stop.releaseGapMs';

/** A generator whose first two numbers are `first`, then race 0's numbers under base seed 11 (the same for every call). */
const rngWith = (first: readonly [number, number]): Rng => {
  const tail = profileRng(11, 0);
  let k = 0;
  const next = (): number => (k < 2 ? (first[k++] as number) : tail.next());
  return { next, int: (min, max) => min + Math.floor(next() * (max - min + 1)) };
};

/** The term's value (with its level) and layer 1's draw of it (shown by `SHOW`) in one race of `input` from `rng`. */
const race = (input: ChainedInput, term: ValueRef, rng: Rng): { term: number; layer1: number } => {
  const refs = drawnRefs(input);
  const out = drawRace(input, rng);
  const at = (r: ValueRef): number => out[refs.indexOf(r)] as number;
  return { term: at(term), layer1: at(SHOW) };
};

/** A term `ref` (v̂ ± own, on `scale`) with a level (τs, no observation), a second value, and the value showing layer 1. */
const termInput = (ref: ValueRef, vHat: number, own: number, scale: DrawScale, tau: { tauRound: number; tauSession: number }): ChainedInput => ({
  values: [value(ref, vHat, own, {}, 0, { scale }), value(OTHER, 20_000, 400), value(SHOW, 0, 0, { [ref]: 1 })],
  levels: [level(ref, { ...tau, scale })],
});

// two layer-1 draws: the pairs (0.3, 0.1) and (0.7, 0.35) give the term's normal 1.26 · cos 0.2π and 0.49 · cos 0.7π
const FIRST: readonly [number, number] = [0.3, 0.1];
const SECOND: readonly [number, number] = [0.7, 0.35];

const sameTerm = (input: ChainedInput, ref: ValueRef): void => {
  const a = race(input, ref, rngWith(FIRST));
  const b = race(input, ref, rngWith(SECOND));
  expect(Number.isFinite(a.term) && Number.isFinite(b.term), 'the term values are finite').toBe(true);
  // the premise: layer 1 drew differently
  expect(Math.abs(a.layer1 - b.layer1), 'layer 1 drew differently').toBeGreaterThan(1e-6 * Math.max(1, Math.abs(a.layer1)));
  expect(Math.abs(a.term - b.term), `the term ${a.term} against ${b.term}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a.term)));
};

describe('drawRace: a term with no observation equals R35\'s draw whatever layer 1 drew (R97)', () => {
  it('a log-scale term (a never-learned person\'s imperfection.scale, 250 ± 700): the level a deviation on the log', () => {
    const ref: ValueRef = 'driver:person:p|imperfection.scale';
    sameTerm(termInput(ref, 250, 700, 'log', { tauRound: 500, tauSession: 400 }), ref);
  });

  it('a narrow log-scale term (a wear factor 0.5 ± 0.2) likewise', () => {
    const ref: ValueRef = 'driver:ai:5|wear-factors.driver';
    sameTerm(termInput(ref, 0.5, 0.2, 'log', { tauRound: 0.12, tauSession: 0.1 }), ref);
  });

  it('a share\'s term: the level a deviation on the logit', () => {
    const ref: ValueRef = 'track:3|pit-loss.inLapShare';
    sameTerm(termInput(ref, 0.3, 0.1, 'logit', { tauRound: 0.1, tauSession: 0.08 }), ref);
  });

  it('a linear term keeps the linear difference (as before)', () => {
    const ref: ValueRef = 'driver:ai:5|driver-pace.offset';
    sameTerm(termInput(ref, 0.2, 0.3, 'linear', { tauRound: 0.3, tauSession: 0.4 }), ref);
  });
});

describe('drawRace: a term whose layer 1 lands far in its tail (forecast-score budget, 2026-12-15)', () => {
  // the share reads OTHER (20,000 ± 400 ms) at 0.05 per ms: layer 1's logit moves by ~100 per sd of OTHER, so its draw
  // lies far closer to 0 or 1 than 1e-17, where `v̂ + δ` rounds to the edge; the term is still R35's draw
  const ref: ValueRef = 'track:3|pit-loss.inLapShare';
  const far: ChainedInput = {
    values: [value(OTHER, 20_000, 400), value(ref, 0.25, 0.1, { [OTHER]: 0.05 }, 0, { scale: 'logit' }), value(SHOW, 0, 0, { [ref]: 1 })],
    levels: [level(ref, { tauRound: 0.1, tauSession: 0.08, scale: 'logit' })],
  };

  it("a share's term: R35's draw whatever layer 1 drew", () => {
    sameTerm(far, ref);
  });

  it("a share's term: drawn in [0, 1] in each of 200 races, never thrown", () => {
    const refs = drawnRefs(far);
    for (let race = 0; race < 200; race++) {
      const term = drawRace(far, profileRng(3, race))[refs.indexOf(ref)] as number;
      expect(term >= 0 && term <= 1, `race ${race}: ${term}`).toBe(true);
    }
  });
});
