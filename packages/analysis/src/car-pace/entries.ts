// `car-pace`'s entry (race model, Plan 1 F8; estimator task E7): a team's car offset C_c, the car block (Σ C_c = 0 over
// the ten teams ties every car profile, design §8; zero point car-sum-0). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const CAR_PACE_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'car-pace.offset',
    type: 'car',
    owner: 'car-pace',
    estimator: 'car-pace.offset',
    unit: 'pctLap',
    range: [-0.03, 0.03],
    scope: 'each',
    declared: { value: known(0, 0), spread: 0.015, from: { kind: 'neutral', note: 'an offset: 0 (the cars average 0 by car-sum-0)' } },
    expected: { value: 0, spread: 0.005, source: 'car-sum-0 (mean 0); the AI field spans 0.4–0.7 % of lap (research 25)' },
    // kind 2: inside the driver role's pace term (math §3.2, R45); push sessions only (R58)
    kind: 2,
    in: 'driver-pace.offset',
    between: true,
    teaches: ['practice', 'qualifying'],
    conditions: ['equalCars'],
  },
]);

export const CAR_PACE_NEUTRAL: NeutralValues = neutralWithTau(CAR_PACE_ENTRIES, {
  'car-pace.offset': { value: 0, spread: 0.015, note: 'an offset: 0' },
});
