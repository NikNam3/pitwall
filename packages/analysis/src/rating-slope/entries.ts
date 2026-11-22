// `rating-slope`'s entries (race model, Plan 1 F8; estimator task E6): the lap-time offset per pace-rating point, one per
// session kind (decision R9), each from AI teammates in sessions of its kind, and their shared family value. Negative:
// a higher rating is faster. Held by the AI driver population, learned from AI frames. Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration, type SessionKind } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const RANGE = [-0.002, 0.0005] as const;

const BY_KIND: Readonly<Record<SessionKind, Pick<EntryDeclaration, 'declared' | 'expected'>>> = {
  practice: {
    declared: { value: known(0, 0), spread: 0.000625, from: { kind: 'neutral', note: 'a slope: 0; practice not measured yet (programmes make its gaps noisy, research 25 §2)' } },
  },
  qualifying: {
    declared: {
      value: known(-0.00026, 0),
      spread: 0.0002,
      from: { kind: 'research', note: 'research 26 §6, research 25 §2: about 25 ms per pace point in qualifying (≈ 0.026 % of lap, r 0.62, 6 sessions); the spread covers the race slope and the noise of few pairs' },
    },
    expected: { value: -0.00026, source: 'research 26 §6 (25.1 ms per point, r 0.62)' },
  },
  race: {
    declared: {
      value: known(-0.00036, 0),
      spread: 0.0002,
      from: { kind: 'research', note: 'research 26 §6: about 36 ms per pace point in races (≈ 0.036 %, r 0.77), inflated by dirty air until the interaction model exists' },
    },
    expected: { value: -0.00036, source: 'research 26 §6 (35.9 ms per point, r 0.77)' },
  },
};

export const RATING_SLOPE_ENTRIES: readonly EntryDeclaration[] = withTau([
  ...(['practice', 'qualifying', 'race'] as const).map(
    (kind): EntryDeclaration => ({
      key: `rating-slope.${kind}`,
      type: 'driver',
      owner: 'rating-slope',
      estimator: `rating-slope.slope-${kind}`,
      unit: 'perPoint',
      range: RANGE,
      scope: 'population',
      holder: 'driver:ai-population',
      frames: 'ai',
      ...BY_KIND[kind],
      levels: { round: false, session: false, between: true },
      teaches: [kind],
      conditions: ['sessionKind'],
    }),
  ),
  {
    key: 'rating-slope.family',
    type: 'driver',
    owner: 'rating-slope',
    estimator: 'rating-slope.family',
    unit: 'perPoint',
    range: RANGE,
    scope: 'population',
    holder: 'driver:ai-population',
    frames: 'ai',
    declared: {
      value: known(-0.0003, 0),
      spread: 0.0003,
      from: { kind: 'research', note: 'research 26 §6: between the qualifying (−0.026 %) and race (−0.036 %) slopes per point; the spread covers both and the unmeasured practice' },
    },
    expected: { value: -0.0003, source: 'research 26 §6 (qualifying and race slopes)' },
    levels: { round: false, session: false, between: false },
    teaches: ['practice', 'qualifying', 'race'],
    conditions: ['sessionKind'],
  },
]);

export const RATING_SLOPE_NEUTRAL: NeutralValues = neutralWithTau(RATING_SLOPE_ENTRIES, {
  'rating-slope.practice': { value: 0, spread: 0.000625, note: 'a slope: 0' },
  'rating-slope.qualifying': { value: 0, spread: 0.000625, note: 'a slope: 0' },
  'rating-slope.race': { value: 0, spread: 0.000625, note: 'a slope: 0' },
  'rating-slope.family': { value: 0, spread: 0.000625, note: 'a slope: 0' },
});
