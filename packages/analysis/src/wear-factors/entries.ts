// `wear-factors`' entries (race model, Plan 1 F8; estimator task E12): the factors of the wear rate against the game's
// own rate (TyreSets usableLife), in the one wear measure, the mean of the four corners (design §1): the AI field's
// per actual compound, a track's overall correction and its correction per compound, a driver's against the AI field.
// Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { Neutral, NeutralValues } from '../shared/entries/neutral.ts';

/** The game's actual compound ids (F1 25: 16 C5, 17 C4, 18 C3, 19 C2, 20 C1, 21 C0, 22 C6, 7 inter, 8 wet), as in `tyre:<id>`. */
export const ACTUAL_COMPOUND_IDS = [16, 17, 18, 19, 20, 21, 22, 7, 8] as const;

const RANGE = [0.1, 3] as const;
const FACTOR_NEUTRAL: Neutral = { value: 1, spread: 0.725, note: 'a factor: 1×' };

const correction = (compound: number | null): EntryDeclaration => ({
  key: compound === null ? 'wear-factors.trackCorrection' : `wear-factors.trackCorrection.${compound}`,
  type: 'track',
  owner: 'wear-factors',
  // one estimator per compound (C62a: a measurement isolates each); 7 and 8 are deferred (R31; review F3), so no estimator is ever defined for them
  estimator: compound === null ? 'wear-factors.track-correction' : `wear-factors.track-correction-${compound}`,
  unit: 'factor',
  range: RANGE,
  scope: 'each',
  declared: {
    value: known(1, 0),
    spread: 0.725,
    from: { kind: 'neutral', note: compound === null ? 'a factor: 1× (the zero point track-wear-1 as its parent)' : `a factor: 1× (compound ${compound}, its parent the track's overall correction)` },
  },
  // the overall correction lies inside the field's wear level per compound (kind 2, the compound's key at use); each
  // compound's correction is that level's term (kind 1, in logs; math §3.2)
  ...(compound === null ? { kind: 2 as const, in: 'wear-factors.trackCorrection.<compound>' } : { kind: 1 as const, levelUnit: 'dimensionless' as const }),
  between: true,
  teaches: ['practice', 'race'],
  conditions: ['raceLength'],
});

export const WEAR_FACTORS_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'wear-factors.tyre',
    type: 'tyre',
    owner: 'wear-factors',
    estimator: 'wear-factors.tyre',
    unit: 'factor',
    range: RANGE,
    scope: 'each',
    declared: {
      value: known(0.64, 0),
      spread: 0.4,
      from: {
        kind: 'research',
        note: "research 26 §2: the AI field wears 0.56–0.69 × the game's rate in the mean of the four corners (median 0.64; between sessions about 6 %); inters at steady wetness about 1.0 in the worst corner (research 22 §1.2); the spread covers the compounds",
      },
    },
    expected: { value: 0.64, spread: 0.04, source: 'research 26 §2 (0.56–0.69, mean of four corners); research 22 §1.2 worst corner 0.86' },
    // kind 2: inside the field's wear level per compound, the track's correction of the compound at use (math §3.2)
    kind: 2,
    in: 'wear-factors.trackCorrection.<compound>',
    between: true,
    teaches: ['practice', 'race'],
    conditions: ['raceLength'],
  },
  correction(null),
  ...ACTUAL_COMPOUND_IDS.map(correction),
  {
    key: 'wear-factors.driver',
    type: 'driver',
    owner: 'wear-factors',
    estimator: 'wear-factors.driver',
    unit: 'factor',
    range: RANGE,
    scope: 'each',
    frames: 'both',
    declared: { value: known(1, 0), spread: 0.725, from: { kind: 'neutral', note: 'a factor: 1× (the AI field; the zero point ai-wear-1 as an AI driver’s parent)' } },
    expected: { value: 1, spread: 0.024, source: 'AI drivers: persistent effect ≈ 2.4 % (research 26 §2); humans 1.19 (DR) and 1.42 (Asym) × the game rate in the worst corner (research 22 §1.3)' },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['practice', 'race'],
    conditions: ['raceLength'],
  },
  {
    key: 'wear-factors.lapNoise',
    type: 'driver',
    owner: 'wear-factors',
    estimator: 'wear-factors.lap-noise',
    unit: 'dimensionless',
    range: [0, 0.5],
    scope: 'each',
    frames: 'both',
    declared: {
      value: known(0.25, 0),
      spread: 0.125,
      from: { kind: 'neutral', note: "E12 Q1 (a) (supervisor, by the user's Q4 A precedent, 2026-11-24): one lap's log scatter of a driver's wear (mean of four corners) around its prediction, like σ_stop (math §8.3, R62); the middle of the range" },
    },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['practice', 'race'],
    conditions: [],
  },
]);

export const WEAR_FACTORS_NEUTRAL: NeutralValues = neutralWithTau(WEAR_FACTORS_ENTRIES, {
  'wear-factors.tyre': FACTOR_NEUTRAL,
  'wear-factors.trackCorrection': FACTOR_NEUTRAL,
  ...Object.fromEntries(ACTUAL_COMPOUND_IDS.map((c) => [`wear-factors.trackCorrection.${c}`, FACTOR_NEUTRAL])),
  'wear-factors.driver': FACTOR_NEUTRAL,
  'wear-factors.lapNoise': { value: 0.25, spread: 0.125, note: 'the middle of the range' },
});
