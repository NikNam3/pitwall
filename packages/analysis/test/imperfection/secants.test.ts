// `imperfection.distribution`'s sensitivities are math §8.1's secants (R18; simulator switch IM, Task GM's Q1): the
// observation's scale and shape to each value the state part reads, over the read's own spread (one-sided where a side
// leaves the read's declared range, shrunk where both do), computed here from two observations at the read's points;
// and a profile's value pulled toward its population, to the population's value over its own spread. Before, the
// observation stepped 1e-5 · max(1, |x|), so a lap whose ε crossed 0 within that step gave sensitivities of about 1e7,
// and the race model's two-layer draw a shape of 1e129. The population is fitted in the same estimate, so that secant is
// watched at the one helper (`secant-spy.ts`, C43) and computed here from the recorded function.
import { describe, expect, it, vi } from 'vitest';
import type { EntryKey, ProfileValue, ValueRef } from '@pitwall/domain';
import { createRng, type BlockObservation, type DeepReadonly, type ProfileValues, type SessionSlice } from '@pitwall/engine/readers';
import { IMPERFECTION_ESTIMATORS } from '../../src/imperfection/estimators.ts';
import { expectSecants, resetSecants, secantAt, withOwn, type Read } from '../shared/refine/secant-spy.ts';
import { onResult } from '../shared/refine/secant.ts';
import { secantPoints } from '../shared/refine/secant.ts';
import { CTX, DISTRIBUTION, DISTRIBUTION_VALUES, estimatorOf, mergeValues, readOf, ref, SCALE_KEY, SHAPE_KEY, SIM_AI, SIM_DRIVERS, simulateDistribution, TRACK, TYRE } from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const E = () => estimatorOf(IMPERFECTION_ESTIMATORS, DISTRIBUTION);
const DRIVER = SIM_AI[0];
const SCALE_REF = ref(DRIVER, SCALE_KEY);
const SHAPE_REF = ref(DRIVER, SHAPE_KEY);

/** One simulated race's statistic. */
const statOf = (seed: number): unknown => E().measure(simulateDistribution(createRng(seed), `sec-${seed}`, { races: 1 }).sessions[0] as DeepReadonly<SessionSlice>, CTX);

/** The driver's block observation of `stat` reading `values`. */
const blockOf = (stat: unknown, values: ProfileValues): BlockObservation => {
  const b = E()
    .observe(stat, readOf(values), CTX)
    .blocks.find((x) => x.refs[0] === SCALE_REF);
  if (b === undefined) throw new Error('no block of the driver');
  return b as BlockObservation;
};

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('no value');
  return v.value.value;
};

/** The state part's reads as `values` holds them, by ref. */
const stateReads = (values: ProfileValues): Map<ValueRef, Read & { profile: string }> => {
  const out = new Map<ValueRef, Read & { profile: string }>();
  for (const profile of [TRACK, TYRE]) {
    for (const [key, v] of Object.entries(values[profile] ?? {}) as [EntryKey, ProfileValue][]) {
      if (!key.startsWith('session-levels.base') && !key.startsWith('track-evolution.') && !key.startsWith('tyre-pace.') && !key.startsWith('tyre-warmup.')) continue;
      if (key.includes('.tau') || key.includes('Noise') || key.includes('noise')) continue;
      out.set(ref(profile, key), { profile, key, x: numberOf(v), own: v.own });
    }
  }
  return out;
};

/**
 * Each state read's sensitivity of the driver's scale and shape equals the secant of two observations at the read's
 * points (none named where that secant is 0); the number of reads that moved the block.
 */
function expectObservedSecants(stat: unknown, values: ProfileValues): number {
  const block = blockOf(stat, values);
  let moved = 0;
  for (const [r, read] of stateReads(values)) {
    const at = (i: 0 | 1) => (by: number) => blockOf(stat, mergeValues(values, { [read.profile]: { [read.key]: { ...(values[read.profile]?.[read.key] as ProfileValue), value: { known: true, value: read.x + by, at: 0 } } } })).values[i] as number;
    for (const [i, own] of [[0, SCALE_REF], [1, SHAPE_REF]] as const) {
      const want = secantAt(at(i), read, onResult(own, block.values[i] as number));
      const got = block.sensitivities[own]?.[r] ?? 0;
      expect(Number.isFinite(got), `${own} ← ${r}: finite`).toBe(true);
      expect(Math.abs(got * (want.points[1] - want.points[0]) - want.rise), `${own} ← ${r}: ${got} against the secant ${want.secant}`).toBeLessThanOrEqual(1e-8 * want.scale);
      if (want.rise !== 0) moved += 1;
    }
  }
  return moved;
}

describe('imperfection: the observation’s sensitivities are §8.1 secants (R18; simulator switch IM)', () => {
  it("each value the state part reads, inside its range: the secant over the read's ± own spread", () => {
    const stat = statOf(11);
    expect(expectObservedSecants(stat, DISTRIBUTION_VALUES)).toBeGreaterThan(0);
  }, 300_000);

  it("a read whose own spread passes one edge of its range (the fuel effect): one-sided; past both (the evolution): shrunk to the larger in-range distance", () => {
    const fuel = DISTRIBUTION_VALUES[TRACK]?.['track-evolution.fuelEffect'] as ProfileValue;
    const evolution = DISTRIBUTION_VALUES[TRACK]?.['track-evolution.evolution'] as ProfileValue;
    const values = mergeValues(DISTRIBUTION_VALUES, {
      [TRACK]: { 'track-evolution.fuelEffect': withOwn(fuel, 1.5 * numberOf(fuel)), 'track-evolution.evolution': withOwn(evolution, 0.0015) },
    });
    const f = values[TRACK]?.['track-evolution.fuelEffect'] as ProfileValue;
    const e = values[TRACK]?.['track-evolution.evolution'] as ProfileValue;
    expect(secantPoints(numberOf(f), f.own, 'track-evolution.fuelEffect')[0], 'one-sided upward').toBe(0);
    const [from, to] = secantPoints(numberOf(e), e.own, 'track-evolution.evolution');
    expect(to - from, 'shrunk').toBeLessThan(e.own);
    expect(expectObservedSecants(statOf(11), values)).toBeGreaterThan(0);
  }, 300_000);
});

describe('imperfection: a value pulled toward its population carries the §8.1 secant to it (R18; simulator switch IM)', () => {
  it("each driver role's scale and shape: the secant of the pull over the population value's ± own spread", () => {
    const sim = simulateDistribution(createRng(31), 'pool');
    const e = E();
    const s = sim.sessions.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const read = readOf(DISTRIBUTION_VALUES);
    resetSecants();
    const out = e.estimate(s, read, read, CTX);
    expect(expectSecants(out, read, SIM_DRIVERS, [SCALE_KEY, SHAPE_KEY])).toBeGreaterThan(0);
  }, 300_000);
});
