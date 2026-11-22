// `race-interaction`'s entries (race model, Plan 1 F8; estimator task E17): a track's pass difficulty (the base log-odds
// of a pass per braking zone, negated: higher is harder) and a driver's racecraft against the field. Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const BETWEEN = { round: false, session: false, between: true } as const;

export const RACE_INTERACTION_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'race-interaction.passDifficulty',
    type: 'track',
    owner: 'race-interaction',
    estimator: 'race-interaction.pass-difficulty',
    unit: 'logOdds',
    range: [-1, 6],
    scope: 'each',
    declared: {
      value: known(2.629, 0),
      spread: 1.2,
      from: { kind: 'research', note: "research 19 (pass curve refit): the pooled per-zone level −2.629 (5 races, 118 passes); held-out races' passes differ by 2–3 × from it (research 23c), so the spread covers about ± 1 in log-odds" },
    },
    expected: { value: 2.629, source: 'research 19 pass-curve refit (level −2.629)' },
    levels: BETWEEN,
    teaches: ['race'],
    conditions: [],
  },
  {
    key: 'race-interaction.racecraft',
    type: 'driver',
    owner: 'race-interaction',
    estimator: 'race-interaction.racecraft',
    unit: 'logOdds',
    range: [-3, 3],
    scope: 'each',
    frames: 'both',
    declared: { value: known(0, 0), spread: 1.5, from: { kind: 'neutral', note: 'an offset: 0 (the AI field; the zero point ai-racecraft-0 as an AI driver’s parent)' } },
    expected: { value: 0, source: 'ai-racecraft-0 (the AI field); per driver none known yet' },
    levels: BETWEEN,
    teaches: ['race'],
    conditions: [],
  },
]);

export const RACE_INTERACTION_NEUTRAL: NeutralValues = neutralWithTau(RACE_INTERACTION_ENTRIES, {
  'race-interaction.passDifficulty': { value: 0, spread: 1.75, note: 'an offset: 0' },
  'race-interaction.racecraft': { value: 0, spread: 1.5, note: 'an offset: 0' },
});
