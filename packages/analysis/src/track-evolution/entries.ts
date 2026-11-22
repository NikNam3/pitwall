// `track-evolution`'s entries (race model, Plan 1 F8; estimator task E4): a track's fuel effect on pace and its
// evolution with laps run, one block (in a race both run with the lap number, design §8). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const TRACK_EVOLUTION_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'track-evolution.fuelEffect',
    type: 'track',
    owner: 'track-evolution',
    estimator: 'track-evolution.fuel-evolution',
    unit: 'msPerKg',
    range: [0, 100],
    scope: 'each',
    declared: {
      value: known(30, 0),
      spread: 15,
      from: { kind: 'literature', note: 'Bonomi 2023 (real F1: 30 ms per kg); the game measured 20 ms/kg at Texas, ≥ 21 at Mexico (research 12 §3), so the spread covers both' },
    },
    expected: { value: 20, spread: 10, source: 'research 12 §3 (Texas 20 ms/kg, 90 % −2…42; Mexico ≥ 21)' },
    levels: { round: false, session: false, between: true },
    teaches: ['practice', 'race'],
    conditions: [],
  },
  {
    key: 'track-evolution.evolution',
    type: 'track',
    owner: 'track-evolution',
    estimator: 'track-evolution.fuel-evolution',
    unit: 'pctLapPerLap',
    range: [-0.001, 0.001],
    scope: 'each',
    declared: { value: known(0, 0), spread: 0.0005, from: { kind: 'neutral', note: 'a slope: 0; nothing measured yet (today the degradation line absorbs it)' } },
    levels: { round: false, session: true, between: true },
    teaches: ['practice', 'qualifying', 'race'],
    conditions: [],
  },
]);

export const TRACK_EVOLUTION_NEUTRAL: NeutralValues = neutralWithTau(TRACK_EVOLUTION_ENTRIES, {
  'track-evolution.fuelEffect': { value: 0, spread: 25, note: 'a slope: 0' },
  'track-evolution.evolution': { value: 0, spread: 0.0005, note: 'a slope: 0' },
});
