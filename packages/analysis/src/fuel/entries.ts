// `fuel`'s entries (race model, Plan 1 F8; estimator task E14): a track's base burn per lap and its factors under SC and
// VSC, a driver's burn factor against the field. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const FUEL_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'fuel.base',
    type: 'track',
    owner: 'fuel',
    estimator: 'fuel.base',
    unit: 'kgPerLap',
    range: [0.5, 4],
    scope: 'each',
    declared: {
      value: known(1.8, 0),
      spread: 0.4,
      from: { kind: 'research', note: 'research 23c: the AI dry burn 1.71–1.86 kg per lap (Texas, Suzuka, Singapore, Silverstone), Miami wet 1.50; the spread covers tracks, wet sessions and the humans’ 2–8 % more' },
    },
    expected: { value: 1.8, spread: 0.1, source: 'research 23c (AI dry 1.71–1.86 kg per lap)' },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['practice', 'qualifying', 'race'],
    conditions: ['raceLength'],
  },
  {
    key: 'fuel.sc',
    type: 'track',
    owner: 'fuel',
    estimator: 'fuel.sc-burn',
    unit: 'factor',
    range: [0, 1.5],
    scope: 'each',
    declared: {
      value: known(0.57, 0),
      spread: 0.1,
      from: { kind: 'research', note: 'research 19 §2: burn under SC 0.568 × green (4 SCs, 0.56–0.59 each); a crude check 0.62–0.64 (research 23c); the spread covers both' },
    },
    expected: { value: 0.57, source: 'research 19 §2 (123 SC laps)' },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: ['neutralisation', 'raceLength'],
  },
  {
    key: 'fuel.vsc',
    type: 'track',
    owner: 'fuel',
    estimator: 'fuel.vsc-burn',
    unit: 'factor',
    range: [0, 1.5],
    scope: 'each',
    declared: {
      value: known(0.62, 0),
      spread: 0.15,
      from: { kind: 'research', note: 'research 19 §2: burn under VSC 0.62 × green (3 VSCs, all wet, partial laps; thin)' },
    },
    expected: { value: 0.62, source: 'research 19 §2 (70 partial VSC laps, thin)' },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: ['neutralisation', 'raceLength'],
  },
  {
    key: 'fuel.burnFactor',
    type: 'driver',
    owner: 'fuel',
    estimator: 'fuel.burn-factor',
    unit: 'factor',
    range: [0.5, 1.5],
    scope: 'each',
    frames: 'both',
    declared: { value: known(1, 0), spread: 0.25, from: { kind: 'neutral', note: 'a factor: 1× (the field)' } },
    expected: { value: 1, source: 'AI drivers about the field; humans 1.00–1.08 dry, 1.22 wet (research 23c)' },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['practice', 'race'],
    conditions: ['raceLength'],
  },
]);

export const FUEL_NEUTRAL: NeutralValues = neutralWithTau(FUEL_ENTRIES, {
  'fuel.base': { value: 2.25, spread: 0.875, note: 'the middle of the range' },
  'fuel.sc': { value: 1, spread: 0.375, note: 'a factor: 1×' },
  'fuel.vsc': { value: 1, spread: 0.375, note: 'a factor: 1×' },
  'fuel.burnFactor': { value: 1, spread: 0.25, note: 'a factor: 1×' },
});
