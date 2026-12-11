// A key the catalogue declares by name is its own root (race model Plan 2 M8, fixed for E5; supervisor ruling, E5
// round 2 Req 4; C43, C62a): `refined:<id>` holds every held key of its estimator's entries, and a τ the catalogue
// declares as an entry of its own (`session-levels.base.tauSession`, `session-levels.base.tauRound`, their
// `.tauBetween`) is that entry, never read as a generated τ of `session-levels.base` and stripped. A generated τ (one the
// catalogue does not declare by name and its entry's estimator learns, e.g. `wear-factors.trackCorrection.7.tauRound`)
// still belongs to its entry.
import { describe, expect, it } from 'vitest';
import { type Known, type ProfileValue } from '@pitwall/domain';
import { type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { ALL_ENTRIES } from '../../../src/shared/entries/index.ts';
import { refinedCalculator, roundCalculator, roundId, type LiveOutput } from '../../../src/shared/refine/index.ts';
import { fieldValues, fromScratch, learned, merged, refineView, toyLevel } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const TAU_S = 'session-levels.base.tauSession';
const TAU_S_BETWEEN = 'session-levels.base.tauSession.tauBetween';
// a correction whose estimator still owns its level τs (compound 7, deferred; D8 gave the slicks' τs to field-swing)
const TC7 = 'wear-factors.trackCorrection.7';

const live = (e: AnyEstimator, view: EngineView): DeepReadonly<LiveOutput> => {
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundCalculator(e).compute(view)]]) };
  const out = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound) as Known<DeepReadonly<LiveOutput>>;
  if (!out.known) throw new Error(`unknown output: ${out.reason}`);
  return out.value;
};

describe("a named τ key is its own root (M8's rootOf; E5 round 2 Req 4)", () => {
  it('the catalogue declares session-levels.base.tauSession and its between spread by name (the premise)', () => {
    expect(ALL_ENTRIES.some((d) => d.key === TAU_S)).toBe(true);
    expect(ALL_ENTRIES.some((d) => d.key === TAU_S_BETWEEN)).toBe(true);
  });

  it("a named τ key reaches refined:<id>'s output: an estimator of session-levels.base.tauSession (kind 3) holds each track's and the population's value, unchanged", () => {
    const e = toyLevel({ id: 'session-levels.tau-session', key: TAU_S, type: 'track', extra: [TAU_S_BETWEEN] }) as unknown as AnyEstimator;
    const values: ProfileValues = merged(fieldValues(), {
      'track:3': { [TAU_S]: learned(0.006, 0.001) },
      'track:population': { [TAU_S]: learned(0.005, 0.001), [TAU_S_BETWEEN]: learned(0.3, 0.1) },
    });
    const out = live(e, refineView({ values }));
    expect(out.live['track:3']?.[TAU_S]).toEqual(values['track:3']?.[TAU_S]);
    expect(out.live['track:population']?.[TAU_S]).toEqual(values['track:population']?.[TAU_S]);
    expect(out.live['track:population']?.[TAU_S_BETWEEN]).toEqual(values['track:population']?.[TAU_S_BETWEEN]);
  });

  it("an estimator of session-levels.base alone does not hold session-levels.base.tauSession: a named τ is another entry's, not T's generated τ", () => {
    const e = toyLevel({ id: 'session-levels.levels', key: 'session-levels.base', type: 'track' }) as unknown as AnyEstimator;
    const out = live(e, refineView({ values: fieldValues() }));
    expect(out.live['track:population']?.['session-levels.base']).toBeDefined();
    expect(out.live['track:population']?.[TAU_S]).toBeUndefined();
  });

  it('a generated τ (not declared by name) still belongs to its entry and passes through with it', () => {
    const e = toyLevel({ id: 'wear-factors.track-correction-7', key: TC7, type: 'track' }) as unknown as AnyEstimator;
    const tau: ProfileValue = learned(0.05, 0);
    const values = merged(fieldValues(), { 'track:3': { [TC7]: learned(1, 0.05), [`${TC7}.tauRound`]: tau, [`${TC7}.tauSession`]: learned(0.08, 0) } });
    const out = live(e, refineView({ values }));
    expect(out.live['track:3']?.[`${TC7}.tauRound`]).toEqual(tau);
  });
});
