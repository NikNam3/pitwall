// M8 reads block observations (race model Plan 2 M8b; math §8.1; C43, C62a): an estimator's `observe(...).blocks` enter
// the round and refined calculators as its `values` do. Per block ref i, its marginal (values[i], covariance[i][i], the
// block's df, sensitivities[ref_i]) enters as one normal observation of that ref. The covariance's off-diagonals are
// ignored by design: refinement updates each moving value on its own marginal, as it does every normal observation, so
// a block toy with correlated values gives exactly what the same toy gives with the marginals as `values`.
import { describe, expect, it } from 'vitest';
import type { Known, ValueRef } from '@pitwall/domain';
import type { BlockObservation, DeepReadonly, EngineView, Estimator, Observation } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../../src/shared/refine/index.ts';
import { association, driverSpan, driverValues, fieldValues, fromScratch, laps, merged, num, openDriverSpan, ref, refineView, stored, toyDriverPace, toyField } from './support.ts';

type AnyEstimator = Estimator<unknown>;
const any = <S>(e: Estimator<S>): AnyEstimator => e as unknown as AnyEstimator;
const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};

const runBoth = (e: AnyEstimator, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs: new Map([...withRound.outputs, [refinedId(e.id), liveOut]]) };
};

/** The block's df: the one df every marginal of the toy pair carries. */
const BLOCK_DF = 7;

type Normal = Extract<Observation, { kind: 'normal' }>;

/**
 * The toy `e` twice: `marginal` gives its normal observations with the block's df, `block` the same values as one
 * block observation, every pair of values correlated at `rho` (the off-diagonals refinement ignores).
 */
const pairOf = (e: AnyEstimator, rho: number): { marginal: AnyEstimator; block: AnyEstimator } => {
  const normals = (s: unknown, read: Parameters<AnyEstimator['observe']>[1], ctx: Parameters<AnyEstimator['observe']>[2]): [ValueRef, Normal][] =>
    (Object.entries(e.observe(s, read, ctx).values) as [ValueRef, Observation][]).flatMap(([r, o]) => (o.kind === 'normal' ? [[r, { ...o, df: BLOCK_DF }]] : []));
  return {
    marginal: { ...e, observe: (s, read, ctx) => ({ values: Object.fromEntries(normals(s, read, ctx)), blocks: [] }) },
    block: {
      ...e,
      blockBecause: 'the toy block (M8b test)',
      observe: (s, read, ctx) => {
        const obs = normals(s, read, ctx);
        if (obs.length === 0) return { values: {}, blocks: [] };
        const block: BlockObservation = {
          kind: 'normalBlock',
          refs: obs.map(([r]) => r),
          values: obs.map(([, o]) => o.value),
          covariance: obs.map(([, a], i) => obs.map(([, b], j) => (i === j ? a.variance : rho * Math.sqrt(a.variance * b.variance)))),
          df: BLOCK_DF,
          sensitivities: Object.fromEntries(obs.map(([r, o]) => [r, o.sensitivities])),
        };
        return { values: {}, blocks: [block] };
      },
    },
  };
};

const T_REF = ref('track:3', 'session-levels.base');

describe('block observations enter refinement as their marginals (M8b)', () => {
  it('the field level: one basis session and the live laps, given only as a block, move round and live as the marginal does', () => {
    const practice = stored({ uid: 'fp1', laps: laps(0, 4, 100_600), spans: [driverSpan(0, 'ai', 0, 300)], association: association() });
    const view = refineView({ laps: laps(0, 5, 100_400), values: fieldValues(), basis: [practice] });
    const { marginal, block } = pairOf(any(toyField()), 0);
    const m = runBoth(marginal, view);
    const b = runBoth(block, view);
    // the block moves the value at all: the round and live levels left their learned 100 000 ms
    expect(b.round.observations[T_REF]?.length).toBe(1);
    expect(num(b.round.round['track:3']?.['session-levels.base'])).toBeGreaterThan(100_100);
    expect(num(b.live.live['track:3']?.['session-levels.base'])).toBeGreaterThan(100_100);
    expect(b.round).toEqual(m.round);
    expect(b.live).toEqual(m.live);
  });

  it('two driver roles in one block, strongly correlated: each moves on its own marginal, the correlation ignored by design', () => {
    const values = merged(fieldValues(), driverValues(['driver:ai:5', 'driver:ai:6'], ['car:0', 'car:1']));
    const basisLaps = [...laps(0, 4, 0.004, 10), ...laps(1, 4, -0.003, 10)];
    const practice = stored({ uid: 'fp1', laps: basisLaps, spans: [driverSpan(0, 'ai', 0, 300), driverSpan(1, 'ai', 0, 300, 1)], association: association() });
    const liveLaps = [...laps(0, 5, 0.006, 10), ...laps(1, 5, -0.002, 10)];
    const view = refineView({ kind: 'qualifying', laps: liveLaps, open: [openDriverSpan(0, 'ai', 0), openDriverSpan(1, 'ai', 0, 1)], values, basis: [practice] });
    const { marginal, block } = pairOf(any(toyDriverPace()), 0.9);
    const m = runBoth(marginal, view);
    const b = runBoth(block, view);
    for (const d of ['driver:ai:5', 'driver:ai:6']) {
      expect(b.round.observations[ref(d, 'driver-pace.offset')]?.length, d).toBe(1);
      expect(num(b.live.live[d]?.['driver-pace.offset']), d).not.toBe(0);
    }
    expect(num(b.live.live['driver:ai:5']?.['driver-pace.offset'])).toBeGreaterThan(0.002);
    expect(num(b.live.live['driver:ai:6']?.['driver-pace.offset'])).toBeLessThan(-0.001);
    expect(b.round).toEqual(m.round);
    expect(b.live).toEqual(m.live);
  });
});
