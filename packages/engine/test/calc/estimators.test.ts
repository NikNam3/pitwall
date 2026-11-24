// The estimator registry (contract C62a, C86; race-model M1, math §8.1): `defineEstimator` declares a unit's estimator,
// one per entry, or a block of several with the reason no measurement isolates them; `chainOrder` puts the estimators in
// the order their `reads` give (the chain), and names both ids of a cycle. An estimator has no profile type of its own:
// its entries may live in profiles of several types and in population profiles.
import { describe, expect, it } from 'vitest';
import { LEARN_HYPER_DEFAULTS, type EntryKey } from '@pitwall/domain';
import type { Estimator, EstimatorId } from '../../src/calc/estimator-types.ts';
import { chainOrder, defineEstimator } from '../../src/calc/estimators.ts';
import { brokenProperty, checkEstimator } from '../support/estimator-properties.ts';
import { TOY_BLOCK_VALUES, toyBlock, toyBlockCheck, toySlice } from '../support/toy-estimators.ts';

/** An estimator of `entries` that reads `reads`, its statistic a count. */
const stub = (id: EstimatorId, reads: readonly EstimatorId[] = [], entries: readonly EntryKey[] = [`${id}.value`], blockBecause?: string): Omit<Estimator<number>, 'unit'> => ({
  id,
  entries,
  ...(blockBecause !== undefined && { blockBecause }),
  isolatedBy: 'test',
  reads,
  kind: 'quick',
  version: 1,
  parents: {},
  measure: () => 1,
  empty: 0,
  combine: (a, b) => a + b,
  subtract: (a, b) => a - b,
  discount: (s, f) => s * f,
  estimate: () => ({}),
  fromValue: () => 0,
  observe: () => ({ values: {}, blocks: [] }),
});

const ids = (es: readonly Estimator<unknown>[]): EstimatorId[] => es.map((e) => e.id);

describe('defineEstimator (C62a, math §8.1)', () => {
  it('declares the estimator under its unit', () => {
    const e = defineEstimator('pit-stop', stub('pit-stop.stop'));
    expect(e).toMatchObject({ id: 'pit-stop.stop', unit: 'pit-stop', entries: ['pit-stop.stop.value'] });
  });

  it('a block needs blockBecause', () => {
    expect(() => defineEstimator('car-pace', stub('car-pace.block', [], ['car-pace.a', 'car-pace.b']))).toThrow(/blockBecause/);
    expect(defineEstimator('car-pace', stub('car-pace.block', [], ['car-pace.a', 'car-pace.b'], 'Σ C_c = 0')).blockBecause).toBe('Σ C_c = 0');
    // one entry needs no reason
    expect(() => defineEstimator('pit-stop', stub('pit-stop.stop'))).not.toThrow();
  });

  it('a toy block whose entries live in a track profile, the track population and the AI driver population estimates all three in one call and registers without a type of its own', () => {
    const { unit: _unit, ...block } = toyBlock();
    const e = defineEstimator('toy', block);
    expect(e.unit).toBe('toy');
    expect(e).not.toHaveProperty('type');
    expect(ids(chainOrder([e as Estimator<unknown>]))).toEqual([e.id]);
    // one session: the three entries' samples average 2, 3 and 4
    const session = toySlice(TOY_BLOCK_VALUES.map(([profile], i) => ({ car: profile, samples: [i + 1, i + 3] })));
    const ctx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
    const out = e.estimate(e.measure(session, ctx), () => undefined, () => undefined, ctx);
    expect(Object.keys(out).sort()).toEqual(TOY_BLOCK_VALUES.map(([p]) => p).sort());
    TOY_BLOCK_VALUES.forEach(([profile, key], i) => expect(out[profile]?.[key]?.value).toEqual({ known: true, value: i + 2, at: 0 }));
    expect(brokenProperty(() => checkEstimator(e, toyBlockCheck()))).toBeUndefined();
  });
});

describe('chainOrder (C62a, math §8.1, §9.4)', () => {
  const define = (id: EstimatorId, reads: readonly EstimatorId[] = []) => defineEstimator('toy', stub(id, reads)) as Estimator<unknown>;

  it('chainOrder sorts by reads', () => {
    // the session levels before the driver pace that reads them, the car before both; independent ones keep their order
    const order = ids(chainOrder([define('driver-pace', ['session-levels', 'car-pace']), define('session-levels', ['car-pace']), define('pit-stop'), define('car-pace')]));
    expect(order.indexOf('car-pace')).toBeLessThan(order.indexOf('session-levels'));
    expect(order.indexOf('session-levels')).toBeLessThan(order.indexOf('driver-pace'));
    expect([...order].sort()).toEqual(['car-pace', 'driver-pace', 'pit-stop', 'session-levels']);
    expect(ids(chainOrder([define('a'), define('b'), define('c')]))).toEqual(['a', 'b', 'c']);
  });

  it('chainOrder throws on a cycle naming both ids', () => {
    const cycle = () => chainOrder([define('alpha-est', ['beta-est']), define('beta-est', ['alpha-est']), define('gamma-est')]);
    expect(cycle).toThrow(/alpha-est/);
    expect(cycle).toThrow(/beta-est/);
  });

  // Race model Plan 2 P1 (contract change 5, R40): an estimator's `levelReads` (the estimators whose session values its
  // observation uses) are among its `reads`; chainOrder throws naming the estimator otherwise.
  const withLevels = (id: EstimatorId, reads: readonly EstimatorId[], levelReads: readonly EstimatorId[]) =>
    defineEstimator('toy', { ...stub(id, reads), levelReads }) as Estimator<unknown>;

  it('chainOrder throws naming an estimator whose levelReads are not in its reads', () => {
    const order = () => chainOrder([define('levels-est'), withLevels('warmup-est', [], ['levels-est'])]);
    expect(order).toThrow(/warmup-est/);
    expect(order).toThrow(/levelReads/);
  });

  it('chainOrder throws when only some levelReads are in reads, naming the missing one', () => {
    const order = () => chainOrder([define('levels-est'), define('offset-est'), withLevels('race-mode-est', ['levels-est'], ['levels-est', 'offset-est'])]);
    expect(order).toThrow(/race-mode-est/);
    expect(order).toThrow(/offset-est/);
  });

  it('levelReads within reads order as reads do', () => {
    const order = ids(chainOrder([withLevels('warmup-est', ['levels-est'], ['levels-est']), define('levels-est')]));
    expect(order).toEqual(['levels-est', 'warmup-est']);
  });
});
