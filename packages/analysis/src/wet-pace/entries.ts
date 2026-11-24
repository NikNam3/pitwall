// `wet-pace`'s entries (race model, Plan 1 F8; estimator task E19): an actual compound's pace loss per ms of wetness w
// (on the slick's scale; the slick's slope is 1 by the zero point slick-wet-1) and a driver's own wet value κ on top
// of it. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const WET_PACE_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'wet-pace.slope',
    type: 'tyre',
    owner: 'wet-pace',
    estimator: 'wet-pace.slope',
    unit: 'msPerMs',
    range: [0, 2],
    scope: 'each',
    declared: {
      value: known(0.5, 0),
      spread: 0.5,
      from: { kind: 'research', note: 'research 19 §4: inter 0.5 (not identifiable), wet 0.25, one race each; slicks 1 by the zero point; the spread covers all three' },
    },
    expected: { value: 0.5, source: 'research 19 §4 (inter 0.5, wet 0.25; slicks 1 by definition)' },
    // deferred: a wet value not learned for now (R31, R57)
    kind: 'deferred',
    between: false,
    teaches: ['race'],
    conditions: ['wetness'],
  },
  {
    key: 'wet-pace.kappa',
    type: 'driver',
    owner: 'wet-pace',
    estimator: 'wet-pace.kappa',
    unit: 'msPerMs',
    range: [-1, 1],
    scope: 'each',
    frames: 'both',
    declared: { value: known(0, 0), spread: 0.5, from: { kind: 'neutral', note: 'an offset: 0 (on top of the tyre’s slope)' } },
    // deferred: a wet value not learned for now (R31, R57)
    kind: 'deferred',
    between: true,
    teaches: ['race'],
    conditions: ['wetness'],
  },
]);

export const WET_PACE_NEUTRAL: NeutralValues = neutralWithTau(WET_PACE_ENTRIES, {
  'wet-pace.slope': { value: 1, spread: 0.5, note: "a factor of the slick's scale: 1×" },
  'wet-pace.kappa': { value: 0, spread: 0.5, note: 'an offset: 0' },
});
