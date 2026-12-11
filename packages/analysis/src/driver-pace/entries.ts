// `driver-pace`'s entries (race model, Plan 1 F8; estimator tasks E9, E11): one pace offset for every driver (AI frames
// first, then human frames with the AI values fixed; an AI driver's parent is its rating, a person's driver defaults,
// design §5), a driver's own AI difficulty slope, its race mode and the rating slope β, learned within teams (R89). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const DRIVER_PACE_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'driver-pace.offset',
    type: 'driver',
    owner: 'driver-pace',
    estimator: 'driver-pace.offset',
    unit: 'pctLap',
    range: [-0.03, 0.03],
    scope: 'each',
    frames: 'both',
    declared: { value: known(0, 0), spread: 0.015, from: { kind: 'neutral', note: 'an offset: 0 (against an r_ref driver in the same car)' } },
    expected: { value: 0, spread: 0.004, source: 'AI drivers about their rating parent, between sessions τ ≈ 0.37 % (research 26 §2, §3); persons none known yet' },
    kind: 1,
    between: true,
    teaches: ['practice', 'qualifying'],
    conditions: ['sessionKind'],
  },
  {
    key: 'driver-pace.difficultySlope',
    type: 'driver',
    owner: 'driver-pace',
    estimator: 'driver-pace.difficulty-slope',
    unit: 'perPoint',
    range: [-0.003, 0.001],
    scope: 'each',
    frames: 'ai',
    declared: {
      value: known(-0.0008, 0),
      spread: 0.0004,
      from: { kind: 'research', note: "research 26 §4: the global slope −0.08 % per point as the start of every driver's own; per-driver slopes small (± 0.03 % per point, research 25 §4)" },
    },
    expected: { value: -0.0008, spread: 0.0003, source: 'research 26 §4, research 25 §4' },
    kind: 2,
    in: 'driver-pace.offset',
    between: true,
    teaches: ['practice', 'qualifying', 'race'],
    conditions: ['aiDifficulty'],
  },
  {
    key: 'driver-pace.raceMode',
    type: 'driver',
    owner: 'driver-pace',
    estimator: 'driver-pace.race-mode',
    unit: 'pctLap',
    range: [-0.02, 0.06],
    scope: 'each',
    frames: 'both',
    declared: { value: known(0, 0), spread: 0.02, from: { kind: 'neutral', note: 'an offset: 0 (what the race slope leaves of race pace against push pace)' } },
    kind: 2,
    in: 'driver-pace.offset',
    between: true,
    teaches: ['race'],
    conditions: ['sessionKind', 'raceLength'],
  },
  {
    // β, an AI driver's push pace per pace-rating point, `ratingGuess · (ratings.pace − ratings.paceRef)` (R70); learned
    // within teams from push sessions (R89, superseding R60's "never learned"), its parent the research β_guess declared
    // here. Negative by the catalogue's slope rule: a higher rating is faster.
    key: 'driver-pace.ratingGuess',
    type: 'driver',
    owner: 'driver-pace',
    estimator: 'driver-pace.rating-guess',
    unit: 'perPoint',
    range: [-0.002, 0.0005],
    scope: 'population',
    holder: 'driver:ai-population',
    frames: 'ai',
    declared: {
      value: known(-0.00026, 0),
      spread: 0.00013,
      from: { kind: 'research', note: 'research 25, 26 §6: about 25 ms per point in push sessions; a wide spread, R60' },
    },
    expected: { value: -0.00026, source: 'research 26 §6 (25.1 ms per point in qualifying, r 0.62)' },
    kind: 3,
    between: false,
    teaches: ['practice', 'qualifying'],
    conditions: [],
  },
]);

export const DRIVER_PACE_NEUTRAL: NeutralValues = neutralWithTau(DRIVER_PACE_ENTRIES, {
  'driver-pace.offset': { value: 0, spread: 0.015, note: 'an offset: 0' },
  'driver-pace.difficultySlope': { value: 0, spread: 0.001, note: 'a slope: 0' },
  'driver-pace.raceMode': { value: 0, spread: 0.02, note: 'an offset: 0' },
  'driver-pace.ratingGuess': { value: 0, spread: 0.000625, note: 'a slope: 0' },
});
