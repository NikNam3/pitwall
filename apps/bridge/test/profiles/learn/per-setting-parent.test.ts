// The per-setting pool's parent (race model Plan 2 task CHAINZP; math §4.2, §4.3; entry keys §3; R68; C3, C86): the
// prior `settingPool` shrinks a per-setting entry's pooled value toward is its declared parent, resolved as the generic
// check's `parentExpectation` resolves it for every kind of parent: a zero point (its exact value ± the entry's between
// spread), a rating (an AI driver's β · (rating − r_ref), widened by the between spread and the slope's spread), and
// `null` (a root on its declared default and spread). Synthetic sessions only (C84); the expected prior comes from the
// reference rule, never a research number.
import { describe, expect, it } from 'vitest';
import { settingPool, ZERO_POINTS } from '@pitwall/analysis';
import { LEARN_HYPER_DEFAULTS, profileKindOf, type EntryKey, type ParentRef, type ProfileId, type ProfileValue, type RaceLength, type ValueRef } from '@pitwall/domain';
import type { Estimator } from '@pitwall/engine/readers';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { parentExpectation, type ParentContext } from '../../../../../packages/engine/test/support/estimator-properties.ts';
import { runChain, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, AI_POP, callsOf, chainInput, declaredOf, entry, laps, num, ref, toy, toySession, TRACK, withGenerated, type ToyLog, type ToySlot } from './support.ts';

const RLS = ['full', 'short'] as const;

/** A toy estimator with the parents `parents` declared for its key. */
const withParents = <S>(e: Estimator<S>, key: EntryKey, parents: Estimator<S>['parents'][EntryKey]): Estimator<S> => ({ ...e, parents: { [key]: parents } });

/** Three races per setting, each `slots(setting)`. */
const sessionsOf = (slots: (rl: RaceLength) => ToySlot[]) =>
  RLS.flatMap((rl, j) => [1, 2, 3].map((i) => toySession({ uid: 10 * j + i, kind: 'race', raceLength: rl, slots: slots(rl) })));

/**
 * The chain's pooled value of `profile`'s `key` and its settings, against `settingPool` over the groups' data-only
 * estimates with `parentExpectation`'s prior and the learned `raceLengthBetween`.
 */
function expectPooledAgainst(result: ChainResult, log: ToyLog, est: string, profile: ProfileId, key: EntryKey, prior: { mean: number; sd: number }, population: ProfileId): void {
  const groups = callsOf(log, est, 'estimateGroup');
  const last = (rl: RaceLength) => groups.filter((g) => g.rl[0] === rl).at(-1);
  const between = num(result.values[population]?.[`${key}.raceLengthBetween`]);
  const expected = settingPool(
    RLS.map((rl) => ({ rl, ...(last(rl)?.out[ref(profile, key)] as { value: number; se: number }) })),
    prior,
    between,
    LEARN_HYPER_DEFAULTS.nu,
  );
  const values = result.values[profile] ?? {};
  expect(num(values[key])).toBeCloseTo(expected.pooled.value, 6);
  expect(values[key]?.total).toBeCloseTo(expected.pooled.sd, 6);
  for (const rl of RLS) expect(num(values[`${key}#${rl}`]), rl).toBeCloseTo(expected.bySetting[rl].value, 6);
}

/** `parentExpectation` as a prior, failing the test if the reference cannot compute it. */
const priorOf = (parent: ParentRef, profile: ProfileId, key: EntryKey, read: Parameters<typeof parentExpectation>[2], ctx: ParentContext) => {
  const e = parentExpectation(parent, { profile, key, kind: profileKindOf(profile) }, read, ctx);
  if (typeof e === 'string') throw new Error(`reference: ${e}`);
  return { mean: e.value, sd: e.total };
};

describe('runChain: the per-setting pool resolves every kind of parent as parentExpectation does (CHAINZP)', () => {
  it('a zero-point parent: the pool learns without throwing, its prior the zero point\'s value ± the between spread', () => {
    const key = 'toy.zp';
    const zp = ZERO_POINTS.find((z) => z.id === 'track-wear-1');
    expect(zp).toBeDefined();
    const log: ToyLog = [];
    const parent: ParentRef = { zeroPoint: 'track-wear-1' };
    const estimator = withParents(toy({ id: 'toy-zp', key, who: 'track', log, perSetting: true, sigma: 60 }), key, { track: parent, trackPopulation: null });
    const raw = [entry(key, 'track', { estimator: 'toy-zp', kind: 3, between: true, conditions: ['raceLength'], range: [-40, 40] })];
    const entries = withGenerated(raw);
    const override: Record<ValueRef, ProfileValue> = { [ref('track:population', `${key}.tauBetween`)]: pv(4, 0) };
    const declared = declaredOf(entries, override);
    // laps around 20 (the zero point 1 far below them), thin enough that the prior shows
    const result = runChain(chainInput({ estimators: [estimator], sessions: sessionsOf((rl) => [{ ai: AI[0] as ProfileId, laps: laps(2, rl === 'full' ? 20 : 26, 3) }]), entries: raw, declared }));
    const prior = priorOf(parent, TRACK, key, declared, { zeroPoints: ZERO_POINTS, entries });
    expect(prior).toEqual({ mean: zp?.value, sd: 4 });
    expectPooledAgainst(result, log, 'toy-zp', TRACK, key, prior, 'track:population');
  });

  it('a rating parent: an AI driver\'s prior is β · (rating − r_ref) ± √(τ_b² + ((rating − r_ref) · β.total)²); an unrated one the population\'s value widened by the ratings\' spread × β', () => {
    const key = 'toy.rp';
    const slope = 'driver-pace.ratingGuess';
    const log: ToyLog = [];
    const parent: ParentRef = { rating: true };
    const estimator = withParents(toy({ id: 'toy-rp', key, who: 'driver', log, perSetting: true, sigma: 60 }), key, {
      aiDriver: parent,
      aiPopulation: null,
      person: { profile: 'driver:defaults', key },
      driverDefaults: null,
    });
    const raw = [entry(key, 'driver', { estimator: 'toy-rp', kind: 3, between: true, frames: 'ai', conditions: ['raceLength'], range: [-40, 40] })];
    const entries = withGenerated(raw);
    const rated = AI[0] as ProfileId;
    const unrated = AI[1] as ProfileId;
    const override: Record<ValueRef, ProfileValue> = {
      [ref(AI_POP, `${key}.tauBetween`)]: pv(2, 0),
      [ref(AI_POP, slope)]: pv(0.5, 0.1),
      [ref(AI_POP, 'ratings.paceRef')]: pv(85, 0),
      [ref(AI_POP, 'ratings.paceSd')]: pv(4, 0),
      [ref(AI_POP, key)]: pv(3, 1),
      [ref(rated, 'ratings.pace')]: pv(91, 0),
      [ref(unrated, 'ratings.pace')]: pv(null, 0),
    };
    const declared = declaredOf(entries, override);
    const slots = (rl: RaceLength): ToySlot[] => [
      { ai: rated, laps: laps(2, rl === 'full' ? 20 : 26, 3) },
      { ai: unrated, laps: laps(2, rl === 'full' ? 30 : 36, 3) },
    ];
    const result = runChain(chainInput({ estimators: [estimator], sessions: sessionsOf(slots), entries: raw, declared }));
    const ctx: ParentContext = { zeroPoints: ZERO_POINTS, entries, rating: { ref: 85, sd: 4, slope } };
    const ratedPrior = priorOf(parent, rated, key, declared, ctx);
    expect(ratedPrior.mean).toBeCloseTo(0.5 * 6, 12);
    expect(ratedPrior.sd).toBeCloseTo(Math.hypot(2, 6 * 0.1), 12);
    expectPooledAgainst(result, log, 'toy-rp', rated, key, ratedPrior, AI_POP);
    expectPooledAgainst(result, log, 'toy-rp', unrated, key, priorOf(parent, unrated, key, declared, ctx), AI_POP);
  });

  it('a null parent: a root\'s prior is its declared default and spread, never widened by a between spread', () => {
    const key = 'toy.root';
    const log: ToyLog = [];
    const parent: ParentRef = null;
    const estimator = withParents(toy({ id: 'toy-root', key, who: 'track', log, perSetting: true, sigma: 60 }), key, { track: parent, trackPopulation: null });
    const raw = [entry(key, 'track', { estimator: 'toy-root', kind: 3, between: true, value: 7, spread: 3, conditions: ['raceLength'], range: [-40, 40] })];
    const entries = withGenerated(raw);
    const declared = declaredOf(entries, { [ref('track:population', `${key}.tauBetween`)]: pv(5, 0) });
    const result = runChain(chainInput({ estimators: [estimator], sessions: sessionsOf((rl) => [{ ai: AI[0] as ProfileId, laps: laps(2, rl === 'full' ? 20 : 26, 3) }]), entries: raw, declared }));
    const prior = priorOf(parent, TRACK, key, declared, { zeroPoints: ZERO_POINTS, entries });
    expect(prior).toEqual({ mean: 7, sd: 3 });
    expectPooledAgainst(result, log, 'toy-root', TRACK, key, prior, 'track:population');
  });
});
