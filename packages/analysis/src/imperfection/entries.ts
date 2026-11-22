// `imperfection`'s entries (race model, Plan 1 F8; estimator task E18): a driver's small-mistake distribution, one-sided
// (lap = the best possible lap in its state + ε ≥ 0; design §11): its scale and shape (the family is the builder's).
// Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const IMPERFECTION_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'imperfection.scale',
    type: 'driver',
    owner: 'imperfection',
    estimator: 'imperfection.distribution',
    unit: 'ms',
    range: [0, 3000],
    scope: 'each',
    frames: 'both',
    declared: {
      value: known(250, 0),
      spread: 700,
      from: { kind: 'research', note: "research 23b, research 12 §2: the AI's lap scatter 138–257 ms (a symmetric σ standing in for the one-sided scale); humans 205–885 ms, so the spread covers the AI–human gap" },
    },
    expected: { value: 200, source: 'research 23b (AI σ 138–257 ms; humans DR 205–331, Asymetrisch 765–885)' },
    levels: { round: false, session: true, between: true },
    teaches: ['practice', 'race'],
    conditions: [],
  },
  {
    key: 'imperfection.shape',
    type: 'driver',
    owner: 'imperfection',
    estimator: 'imperfection.distribution',
    unit: 'dimensionless',
    range: [0.2, 10],
    scope: 'each',
    frames: 'both',
    declared: { value: known(1, 0), spread: 2.45, from: { kind: 'neutral', note: 'shape 1 (an exponential), nothing better known; the family is chosen on the stored races (design, left to the builder)' } },
    levels: { round: false, session: false, between: true },
    teaches: ['practice', 'race'],
    conditions: [],
  },
]);

export const IMPERFECTION_NEUTRAL: NeutralValues = neutralWithTau(IMPERFECTION_ENTRIES, {
  'imperfection.scale': { value: 1500, spread: 750, note: 'the middle of the range' },
  'imperfection.shape': { value: 1, spread: 2.45, note: 'shape 1 (an exponential)' },
});
