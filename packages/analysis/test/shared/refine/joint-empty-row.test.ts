// R87's joint odds where a read value's secant point empties a posterior row (simulator switch Task O open question 2,
// ruled b; C3: a non-finite result is a bug): the shifted observation then has no likelihood anywhere, so no fit is
// possible there, and the joint falls back to its learned value, as it does wherever no fit is possible. A toy
// estimator over the real catalogue keys `pit-stop.levelOdds.1`, `.2` (as `joint-fit.test.ts`): one stop event whose
// posterior row moves with `pit-stop.levelMs.1`, read at a value whose central secant (math §8.1) stays in its range.
import { describe, expect, it } from 'vitest';
import type { Known, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { CategoricalObservation, DeepReadonly, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { refinedCalculator, roundCalculator, roundId, type LiveOutput } from '../../../src/shared/refine/index.ts';
import { fromScratch, laps, learned, ref, refineView } from './support.ts';

const TRACK: ProfileId = 'track:3';
const ODDS = ['pit-stop.levelOdds.1', 'pit-stop.levelOdds.2'] as const;
const JOINT: ValueRef[] = ODDS.map((k) => ref(TRACK, k));
const LEVEL_1 = 'pit-stop.levelMs.1';
/** The read: its value and own spread (a central secant, both points in its range, as `joint-fit.test.ts`'s). */
const READ = { value: 2600, own: 400 };
/** The event's posterior row and its sensitivity to the read: one secant step up (+own) takes every level below 0. */
const ROW: [number, number, number] = [0.9, 0.05, 0.05];
const D: [number, number, number] = [-3e-3, -2e-3, -2e-3];
/** The odds' learned values. */
const V: [number, number] = [0.3, -0.4];

const toyOdds = (): Estimator<unknown> => {
  const e: Estimator<{ n: number }> = {
    id: 'pit-stop.stop-odds',
    unit: 'toy',
    entries: [...ODDS],
    blockBecause: 'the toy: the two odds of one profile are observed together',
    isolatedBy: 'the toy laps',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: {},
    measure: (slice) => ({ n: slice.projection.laps.length }),
    empty: { n: 0 },
    combine: (a, b) => ({ n: a.n + b.n }),
    subtract: (a, b) => ({ n: a.n - b.n }),
    discount: (s) => s,
    estimate: () => ({}),
    fromValue: () => ({ n: 0 }),
    observe: (s) => {
      if (s.n === 0) return { values: {}, blocks: [] };
      const obs: CategoricalObservation = { kind: 'categorical', levels: 3, joint: JOINT, posteriors: [[...ROW]], offsets: [[0, 0]], sensitivities: { [ref(TRACK, LEVEL_1)]: [[...D]] } };
      return { values: Object.fromEntries(JOINT.map((r) => [r, obs])), blocks: [] };
    },
  };
  return e as unknown as Estimator<unknown>;
};

const values: ProfileValues = {
  [TRACK]: {
    ...Object.fromEntries(ODDS.flatMap((k, j) => [[k, learned(V[j] as number, 0)], [`${k}.tauRound`, learned(0.5, 0)], [`${k}.tauSession`, learned(0.5, 0)]])),
    [LEVEL_1]: learned(READ.value, READ.own, { own: READ.own }),
  },
  'track:population': Object.fromEntries(ODDS.map((k, j) => [k, learned(V[j] as number, 1)])),
};

describe('a secant point that empties a posterior row (R87; C3)', () => {
  it('gives each odds a finite value: its learned one, this session and the next', () => {
    const view = refineView({ kind: 'race', laps: laps(0, 1, 1), values });
    const e = toyOdds();
    const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundCalculator(e).compute(view)]]) };
    const out = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound) as Known<DeepReadonly<LiveOutput>>;
    if (!out.known) throw new Error(`unknown output: ${out.reason}`);
    for (const which of ['live', 'next'] as const) {
      ODDS.forEach((k, j) => {
        const v = out.value[which][TRACK]?.[k] as DeepReadonly<ProfileValue> | undefined;
        if (v === undefined || !v.value.known) throw new Error(`${which} ${k}: no refined value`);
        expect(Number.isFinite(v.value.value) && Number.isFinite(v.total) && Number.isFinite(v.own), `${which} ${k}: ${v.value.value} ± ${v.total} (own ${v.own})`).toBe(true);
        expect(v.value.value, `${which} ${k}`).toBe(V[j]);
      });
    }
  });
});
