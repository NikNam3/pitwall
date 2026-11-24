// `wear-terms`' entries (race model, Plan 1 F8; estimator task E13): an actual compound's wear terms beyond the factor:
// the rise per second of wetness lost (drying), per °C of carcass above the reference (heat), and the factor under SC
// and VSC. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const WEAR_TERMS_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'wear-terms.dryingPerS',
    type: 'tyre',
    owner: 'wear-terms',
    estimator: 'wear-terms.drying',
    unit: 'perS',
    range: [-0.05, 0.3],
    scope: 'each',
    declared: { value: known(0, 0), spread: 0.0875, from: { kind: 'neutral', note: 'a rate: 0; slicks on a damp track not measurable yet (research 21 §3)' } },
    expected: { value: 0.06, spread: 0.03, source: 'research 21 §3: inters +3–9 % per s of wetness lost (pooled +0.076 %/lap per s), wets +0.03 (thin); slicks none known yet' },
    // deferred: a wet value not learned for now (R31, R57)
    kind: 'deferred',
    between: true,
    teaches: ['race'],
    conditions: ['wetness'],
  },
  {
    key: 'wear-terms.heatPerC',
    type: 'tyre',
    owner: 'wear-terms',
    estimator: 'wear-terms.heat',
    unit: 'pctPerLapPerC',
    range: [0, 0.5],
    scope: 'each',
    declared: { value: known(0, 0), spread: 0.125, from: { kind: 'neutral', note: "a rate: 0 (the AI's carcass is constant, so only human frames show it)" } },
    expected: { value: 0.042, source: 'research 20 §6: inters 0.042 %/lap per °C (404 corner-laps); slicks and wets 0' },
    // deferred: a wet value not learned for now (R31, R57)
    kind: 'deferred',
    between: true,
    teaches: ['practice', 'race'],
    conditions: [],
  },
  {
    key: 'wear-terms.neutralised.sc',
    type: 'tyre',
    owner: 'wear-terms',
    estimator: 'wear-terms.neutralised-sc',
    unit: 'factor',
    range: [0, 1.5],
    scope: 'each',
    declared: {
      value: known(0.36, 0),
      spread: 0.15,
      from: { kind: 'research', note: 'research 19 §2: wear under SC 0.355 × green (dry 0.336, Miami wet 0.44; 4 SCs in 4 races); the spread covers dry and wet' },
    },
    expected: { value: 0.36, source: 'research 19 §2 (123 SC laps, 4 SCs)' },
    // kind 1 by R62; wear is fitted in logs
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: ['neutralisation', 'raceLength'],
  },
  {
    key: 'wear-terms.neutralised.vsc',
    type: 'tyre',
    owner: 'wear-terms',
    estimator: 'wear-terms.neutralised-vsc',
    unit: 'factor',
    range: [0, 1.5],
    scope: 'each',
    declared: {
      value: known(0.24, 0),
      spread: 0.25,
      from: { kind: 'research', note: 'research 19 §2: wear under VSC 0.24 × green (3 VSCs, 2 races, thin; the SC 0.36); the spread covers the SC value' },
    },
    expected: { value: 0.24, source: 'research 19 §2 (70 partial VSC laps, thin)' },
    // kind 1 by R62; wear is fitted in logs
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: ['neutralisation', 'raceLength'],
  },
]);

export const WEAR_TERMS_NEUTRAL: NeutralValues = neutralWithTau(WEAR_TERMS_ENTRIES, {
  'wear-terms.dryingPerS': { value: 0, spread: 0.0875, note: 'a rate: 0' },
  'wear-terms.heatPerC': { value: 0, spread: 0.125, note: 'a rate: 0' },
  'wear-terms.neutralised.sc': { value: 1, spread: 0.375, note: 'a factor: 1×' },
  'wear-terms.neutralised.vsc': { value: 1, spread: 0.375, note: 'a factor: 1×' },
});
