// M8d (race model Plan 2): one joint chain covariance per pass for an estimator's correlated values. `chainSpreads`
// computes every value's spread from one closure over the union of the values' reads, and must give every value what the
// per-value path gives (the refined pass's `chainSpread`: a closure per value, `chainCovariance` over it, total with the
// upstream levels its refs select, own with every value outside its term at own spread 0 and its own draw only). The
// per-value path is written out here over the public `chainCovariance`, as the reference.
import type { ChainedValue, LevelDraw, ValueRef } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { chainCovariance, chainSpreads, type ChainPart } from '../../../src/shared/estimation/chain.ts';

/** Relative agreement the joint covariance keeps with the per-value path (only the floating-point order differs). */
const REL = 1e-12;

// ---------------------------------------------------------------------------------------------------------------------
// The per-value path (the reference)

const closure = (refs: Iterable<ValueRef>, lookup: (ref: ValueRef) => ChainedValue | undefined): ChainedValue[] => {
  const out = new Map<ValueRef, ChainedValue>();
  const queue = [...refs];
  while (queue.length > 0) {
    const ref = queue.pop() as ValueRef;
    if (out.has(ref)) continue;
    const c = lookup(ref);
    if (c === undefined) continue;
    out.set(ref, c);
    for (const s of Object.keys(c.sensitivities) as ValueRef[]) if (!out.has(s)) queue.push(s);
  }
  return [...out.values()];
};

const perValue = (lookup: (ref: ValueRef) => ChainedValue | undefined, upstream: readonly LevelDraw[], part: ChainPart): { total: number; own: number } => {
  const { draw } = part;
  const keep = new Set<ValueRef>(part.sel.map((s) => s.ref));
  const refs = new Set<ValueRef>(keep);
  for (const o of draw.observations) for (const r of Object.keys(o.sensitivities) as ValueRef[]) refs.add(r);
  const up = upstream.filter((d) => d.ref !== draw.ref && refs.has(d.ref));
  for (const l of up) for (const o of l.observations) for (const r of Object.keys(o.sensitivities) as ValueRef[]) refs.add(r);
  const chained = closure(refs, lookup);
  const present = new Set(chained.map((c) => c.ref));
  if (!present.has(draw.ref)) return { total: 0, own: 0 };
  const sel = part.sel.filter((s) => present.has(s.ref));
  const variance = (values: readonly ChainedValue[], levels: readonly LevelDraw[]): number => {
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

// ---------------------------------------------------------------------------------------------------------------------
// The fixture: 20 drivers' wear factors (E12-shaped), the tyre factor and the track's correction they read

const N = 20;
const DRIVER = (i: number): ValueRef => `driver:ai:${i}|wear-factors.driver`;
const TYRE: ValueRef = 'tyre:16|wear-factors.tyre';
const TRACK: ValueRef = 'track:3|wear-factors.trackCorrection.16';
/** An upstream level no driver's refs select. */
const CAR: ValueRef = 'car:0|car-pace.offset';
/** Driver 18 holds no known value (a fixed input to the others); driver 19 is unobserved. */
const UNKNOWN = 18;
const UNOBSERVED = 19;

const chained = (ref: ValueRef, own: number, sensitivities: Record<ValueRef, number>, block?: ChainedValue['block']): ChainedValue => ({
  ref,
  value: 1,
  own,
  df: 30,
  sensitivities,
  ...(block !== undefined && { block }),
});

/** `loo`: each driver learned and observed against the other 19 (the leave-one-out field); else against the tyre only. */
const fixture = (loo: boolean) => {
  const others = (i: number, s: number): Record<ValueRef, number> =>
    loo ? Object.fromEntries(Array.from({ length: N }, (_, j) => j).filter((j) => j !== i).map((j) => [DRIVER(j), s])) : {};
  const block = (own: Record<ValueRef, number>): ChainedValue['block'] => ({ id: 'wear-factors.tyre', covariance: own });
  const values = new Map<ValueRef, ChainedValue>([
    [TRACK, chained(TRACK, 0.05, {}, block({ [TRACK]: 0.0025, [TYRE]: 0.03 }))],
    [TYRE, chained(TYRE, 3, { [TRACK]: 0.5 }, block({ [TYRE]: 9, [TRACK]: 0.03 }))],
    ...Array.from({ length: N }, (_, i) => i)
      .filter((i) => i !== UNKNOWN)
      .map((i): [ValueRef, ChainedValue] => [DRIVER(i), chained(DRIVER(i), 2 + 0.05 * i, { [TYRE]: 0.8, [TRACK]: 0.6, ...others(i, -0.03) })]),
  ]);
  const lookup = (ref: ValueRef): ChainedValue | undefined => values.get(ref);
  const upstream: LevelDraw[] = [
    {
      ref: TYRE,
      target: 'live@w1',
      tauRound: 0.04,
      tauSession: 0.06,
      nu: 1000,
      rate: false,
      observations: [
        { session: 'fp1@w1', value: 0.02, variance: 0.004, sensitivities: { [TYRE]: -1, [TRACK]: -0.4 } },
        { session: 'fp2@w1', value: -0.01, variance: 0.006, sensitivities: { [TYRE]: -1, [TRACK]: -0.4 } },
      ],
    },
    { ref: CAR, target: 'live@w1', tauRound: 0.002, tauSession: 0.003, nu: 1000, rate: false, observations: [{ session: 'fp1@w1', value: 0.001, variance: 1e-6, sensitivities: { [CAR]: -1 } }] },
  ];
  const parts: ChainPart[] = Array.from({ length: N }, (_, i) => {
    const sens = { [DRIVER(i)]: -1, [TYRE]: -0.9, ...others(i, -0.9 / (N - 1)) };
    const observations =
      i === UNOBSERVED
        ? []
        : ['fp1@w1', 'fp2@w1', 'live@w1'].map((session, k) => ({ session, value: 0.01 * (k - 1) + 0.001 * i, variance: 0.01 * (1 + k), sensitivities: sens }));
    const draw: LevelDraw = { ref: DRIVER(i), target: 'live@w1', tauRound: 0.05, tauSession: 0.08, nu: 30, rate: false, observations };
    // every even driver's term reads the track's correction too (a second member, kept at its own spread)
    return { draw, sel: i % 2 === 0 ? [{ ref: DRIVER(i), c: 1 }, { ref: TRACK, c: 0.5 }] : [{ ref: DRIVER(i), c: 1 }] };
  });
  return { lookup, upstream, parts };
};

const close = (got: number, want: number): boolean => Math.abs(got - want) <= REL * Math.max(Math.abs(want), Number.MIN_VALUE);

describe('chainSpreads: one joint chain covariance per pass gives every value the per-value path\'s spread (M8d)', () => {
  for (const [name, loo] of [['each driver observed against the other 19 (leave-one-out)', true], ['each driver reading the tyre and the track only', false]] as const) {
    it(`${name}: every value's total and own spread equal the per-value path's`, () => {
      const { lookup, upstream, parts } = fixture(loo);
      const joint = chainSpreads(lookup, upstream, parts);
      expect(joint).toHaveLength(N);
      parts.forEach((part, i) => {
        const want = perValue(lookup, upstream, part);
        const got = joint[i] as { total: number; own: number };
        expect(close(got.total, want.total), `${part.draw.ref} total ${got.total} vs ${want.total}`).toBe(true);
        expect(close(got.own, want.own), `${part.draw.ref} own ${got.own} vs ${want.own}`).toBe(true);
      });
      // the fixture exercises the general path: every known value reads outside its term (own below total); the value
      // with no known value spreads nothing
      parts.forEach((part, i) => {
        const want = perValue(lookup, upstream, part);
        if (i === UNKNOWN) expect(want).toEqual({ total: 0, own: 0 });
        else expect(want.own).toBeLessThan(want.total);
      });
    });

    it(`${name}: a part's figures do not depend on the other parts of the pass (one part alone, the parts reversed)`, () => {
      const { lookup, upstream, parts } = fixture(loo);
      const joint = chainSpreads(lookup, upstream, parts);
      const reversed = chainSpreads(lookup, upstream, [...parts].reverse()).reverse();
      parts.forEach((part, i) => {
        const [alone] = chainSpreads(lookup, upstream, [part]);
        for (const other of [alone, reversed[i]]) {
          expect(close(other?.total as number, joint[i]?.total as number), `${part.draw.ref} total`).toBe(true);
          expect(close(other?.own as number, joint[i]?.own as number), `${part.draw.ref} own`).toBe(true);
        }
      });
    });
  }
});
