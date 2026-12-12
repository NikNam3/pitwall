// The draw's inputs from the view (race model Plan 2 Task C7; math §12; R39, R45, R60, R68; review C8, F7, L7, M6, O3,
// P3): `chainedInput` over the run snapshot and M8's refined outputs, on M8's toy estimators over real catalogue keys.
// Values are the snapshot's at the race's setting, population values any of them reads included, in chain order; levels
// are the refined outputs' `levels` (this session) or `nextLevels` (the next one, target 'new').
import type { ProfileValue, ValueRef } from '@pitwall/domain';
import { asOfNow, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { chainedInput, type ChainedInput } from '../../../src/shared/chained-draw/index.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput } from '../../../src/shared/refine/index.ts';
import {
  association,
  driverSpan,
  driverValues,
  fieldValues,
  laps,
  learned,
  merged,
  num,
  openDriverSpan,
  ref,
  refineView,
  stored,
  toyDriverPace,
  toyDriverWear,
  toyLevel,
  fromScratch,
} from '../refine/support.ts';
import { covariance, drawMany, mean, of, sd } from './support.ts';

type AnyEstimator = Estimator<unknown>;
const any = <S>(e: Estimator<S>): AnyEstimator => e as unknown as AnyEstimator;

/** Runs `round:<id>` then `refined:<id>` on `view`, as the scheduler hands them on; the view with both outputs. */
const withOutputs = (e: AnyEstimator, view: EngineView): { view: EngineView; live: DeepReadonly<LiveOutput> } => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound);
  if (!liveOut.known) throw new Error(`refined output unknown: ${liveOut.reason}`);
  return { view: { ...withRound, outputs: new Map([...withRound.outputs, [refinedId(e.id), liveOut]]) }, live: liveOut.value };
};

/** `chainedInput` on the view as of now (`asOfNow`, review A17): the as-of form equals the engine view's at the same frame. */
const inputOf = (view: EngineView, estimators: readonly AnyEstimator[], target: 'live' | 'next' = 'live'): ChainedInput => {
  const k = chainedInput(asOfNow(view), estimators, target);
  if (!k.known) throw new Error(`chainedInput unknown: ${k.reason}`);
  return k.value;
};

/** Chain order: every ref a value's sensitivities name that is among the values comes before it. */
const expectChainOrder = (input: ChainedInput): void => {
  const at = new Map(input.values.map((v, i) => [v.ref, i]));
  input.values.forEach((v, i) => {
    for (const r of Object.keys(v.sensitivities) as ValueRef[]) {
      const j = at.get(r);
      if (j !== undefined) expect(j).toBeLessThan(i);
    }
  });
};

/** Every ref a value's sensitivities or a level's observations name, where `snapshot` holds it, is among the values. */
const expectClosed = (input: ChainedInput, snapshot: ProfileValues): void => {
  const refs = new Set(input.values.map((v) => v.ref));
  const named = [...input.values.flatMap((v) => Object.keys(v.sensitivities)), ...input.levels.flatMap((l) => l.observations.flatMap((o) => Object.keys(o.sensitivities)))] as ValueRef[];
  for (const r of named) {
    const at = r.indexOf('|');
    if (snapshot[r.slice(0, at)]?.[r.slice(at + 1)] !== undefined) expect(refs.has(r), r).toBe(true);
  }
};

const DELTA: ValueRef = 'driver:ai-population|session-levels.difficultySlope';
const AI = ['driver:ai:5', 'driver:ai:6'] as const;
const slopeOf = (d: string): ValueRef => ref(d, 'driver-pace.difficultySlope');

describe('chainedInput: population values are drawn (review C8; R60)', () => {
  // each AI driver's slope learned against the population's δ_diff (sensitivity 1), own 0.0001; δ_diff ± 0.0002
  const base = merged(fieldValues(), driverValues([...AI], ['car:0', 'car:1']));
  const values: ProfileValues = merged(base, Object.fromEntries(AI.map((d) => [d, { 'driver-pace.difficultySlope': learned(-0.0008, Math.hypot(0.0001, 0.0002), { own: 0.0001, sensitivities: { [DELTA]: 1 } }) }])));
  const { view } = withOutputs(any(toyDriverPace()), refineView({ kind: 'race', values }));

  it('a δ_diff drawn high widens every AI driver\'s term: population values are drawn', () => {
    const input = inputOf(view, [any(toyDriverPace())]);
    const refs = input.values.map((v) => v.ref);
    expect(refs).toContain(DELTA);
    for (const d of AI) expect(refs).toContain(slopeOf(d));
    expectChainOrder(input);
    expectClosed(input, values);
    const draws = drawMany(input, 20_000);
    // both AI drivers move with the one δ_diff draw: their covariance is δ_diff's variance, each variance own² + δ_diff's
    const s5 = of(draws, slopeOf('driver:ai:5'));
    const s6 = of(draws, slopeOf('driver:ai:6'));
    const total2 = 0.0001 ** 2 + 0.0002 ** 2;
    expect(Math.abs(covariance(s5, s6) - 0.0002 ** 2)).toBeLessThanOrEqual(0.05 * total2);
    expect(Math.abs(sd(s5) - Math.sqrt(total2))).toBeLessThanOrEqual(0.05 * Math.sqrt(total2));
  });

  it('every moving value has its level; levels are the refined output\'s (target: this session)', () => {
    const input = inputOf(view, [any(toyDriverPace())]);
    for (const d of AI) expect(input.levels.map((l) => l.ref)).toContain(ref(d, 'driver-pace.offset'));
    expect(input.levels.every((l) => l.target !== 'new')).toBe(true);
  });

  it('without profiles in the view: unknown', () => {
    const none = { ...refineView({ kind: 'race', values }), profiles: { known: false, reason: 'notApplicable' } } as EngineView;
    expect(chainedInput(asOfNow(none), [any(toyDriverPace())]).known).toBe(false);
  });
});

describe("chainedInput: the race's setting (R68; review L7, O3)", () => {
  const K = 'wear-factors.driver';
  const taus = (k: string): Record<string, ProfileValue> => ({ [`${k}.tauRound`]: learned(0.05, 0), [`${k}.tauSession`]: learned(0.08, 0) });
  const wear = (): Record<string, ProfileValue> => ({
    [K]: learned(1, 0.03),
    [`${K}#short`]: learned(1.2, 0.03),
    [`${K}#full`]: learned(0.9, 0.03),
    ...taus(K),
    ...taus(`${K}#short`),
    ...taus(`${K}#full`),
  });
  const values: ProfileValues = {
    ...fieldValues(),
    'driver:ai:5': wear(),
    'driver:ai:6': wear(),
    'driver:ai-population': { ...fieldValues()['driver:ai-population'], ...wear() },
    'driver:defaults': wear(),
    'tyre:16': { 'wear-factors.tyre': learned(64, 4), 'wear-factors.tyre#short': learned(64, 4), 'wear-factors.tyre#full': learned(64, 4) },
    'track:3': { ...fieldValues()['track:3'], 'wear-factors.trackCorrection.16': learned(1, 0.05) },
  };

  it("in a short race the draw's mean wear factor is the #short value (review L7; R93, R95: a log-scale value and its level are moment-matched, so v̂ is its mean)", () => {
    const { view } = withOutputs(any(toyDriverWear()), refineView({ kind: 'race', raceLength: 'short', values }));
    const input = inputOf(view, [any(toyDriverWear())]);
    const short = ref('driver:ai:5', `${K}#short`);
    const refs = input.values.map((v) => v.ref);
    expect(refs).toContain(short);
    expect(refs).not.toContain(ref('driver:ai:5', K));
    expect(refs).not.toContain(ref('driver:ai:5', `${K}#full`));
    expect(input.values.find((v) => v.ref === short)?.value).toBe(1.2);
    expect(input.levels.map((l) => l.ref)).toContain(short);
    expect(input.levels.some((l) => l.ref === ref('driver:ai:5', K))).toBe(false);
    const draws = of(drawMany(input, 20_000), short);
    // within 4 standard errors (review N11)
    expect(Math.abs(mean(draws) - 1.2)).toBeLessThanOrEqual((4 * sd(draws)) / Math.sqrt(draws.length));
  });
});

describe("chainedInput: the next session (planning pass; review P3)", () => {
  // the driver's push pace observed against its car's offset and its race mode (sensitivity −1 each, R46): the
  // observation is of the whole term, as R35 reads it
  const carOf = (d: string): string => (d === 'driver:ai:5' ? 'car:0' : 'car:1');
  const pace = () =>
    any(
      toyLevel({
        id: 'driver-pace.offset',
        key: 'driver-pace.offset',
        type: 'driver',
        sigma: 0.001,
        minus: [
          { key: 'car-pace.offset', of: (p) => carOf(p) },
          { key: 'driver-pace.raceMode', of: (p) => p },
        ],
      }),
    );
  const values = merged(fieldValues(), driverValues([...AI], ['car:0', 'car:1']));
  const practice = stored({ uid: 'fp1', laps: laps(0, 4, 0.002), spans: [driverSpan(0, 'ai', 0, 300)], association: association() });
  const view0 = refineView({ kind: 'race', values, basis: [practice], laps: laps(0, 5, 0.003, 10), open: [openDriverSpan(0, 'ai', 0), openDriverSpan(1, 'ai', 0, 1)] });

  it("with target 'new', a level's drawn mean and spread equal next's (5 %) (review P3)", () => {
    const { view, live } = withOutputs(pace(), view0);
    const input = inputOf(view, [pace()], 'next');
    expect(input.levels.length).toBeGreaterThan(0);
    expect(input.levels.every((l) => l.target === 'new')).toBe(true);
    expectClosed(input, values);
    const next = live.next['driver:ai:5']?.['driver-pace.offset'];
    if (next === undefined) throw new Error('no next value');
    // the term's session value: the driver's value and level, its car's offset and its race mode (R45; all in % of lap)
    const draws = drawMany(input, 20_000);
    const offset = of(draws, ref('driver:ai:5', 'driver-pace.offset'));
    const car = of(draws, ref('car:0', 'car-pace.offset'));
    const raceMode = of(draws, ref('driver:ai:5', 'driver-pace.raceMode'));
    const term = offset.map((x, i) => x + (car[i] as number) + (raceMode[i] as number));
    expect(Math.abs(mean(term) - num(next))).toBeLessThanOrEqual(0.05 * next.total);
    expect(Math.abs(sd(term) - next.total)).toBeLessThanOrEqual(0.05 * next.total);
  });
});
