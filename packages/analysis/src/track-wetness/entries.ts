// `track-wetness`'s entries (race model, Plan 1 F8; estimator task E20): a track's wetting per rain lap and drying per dry
// lap, in ms of wetness on the slick's scale. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const TRACK_WETNESS_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'track-wetness.wetting',
    type: 'track',
    owner: 'track-wetness',
    estimator: 'track-wetness.wetting',
    unit: 'msPerLap',
    range: [0, 20000],
    scope: 'each',
    declared: {
      value: known(8500, 0),
      spread: 5000,
      from: { kind: 'research', note: "research 19 (wetness dynamics): Singapore's rain onset 8 501 ms per rain lap (5 667 counting a lap of onset); one onset, thin" },
    },
    expected: { value: 8500, source: 'research 19 wetness dynamics (one onset)' },
    // deferred: a wet value not learned for now (R31, R57)
    kind: 'deferred',
    between: true,
    teaches: ['practice', 'race'],
    conditions: ['wetness'],
  },
  {
    key: 'track-wetness.drying',
    type: 'track',
    owner: 'track-wetness',
    estimator: 'track-wetness.drying',
    unit: 'msPerLap',
    range: [0, 10000],
    scope: 'each',
    declared: {
      value: known(3000, 0),
      spread: 2500,
      from: { kind: 'research', note: "research 19 (wetness dynamics): Singapore's drying 3 104 ms per dry lap (2 030 slick only near the floor); one drying, thin" },
    },
    expected: { value: 3000, source: 'research 19 wetness dynamics (one drying)' },
    // deferred: a wet value not learned for now (R31, R57)
    kind: 'deferred',
    between: true,
    teaches: ['practice', 'race'],
    conditions: ['wetness'],
  },
]);

export const TRACK_WETNESS_NEUTRAL: NeutralValues = neutralWithTau(TRACK_WETNESS_ENTRIES, {
  'track-wetness.wetting': { value: 0, spread: 5000, note: 'a rate: 0' },
  'track-wetness.drying': { value: 0, spread: 2500, note: 'a rate: 0' },
});
