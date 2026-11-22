// `pit-stop`'s entries (race model, Plan 1 F8; estimator task E1): a driver's stationary time and a track's stop noise.
// Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const PIT_STOP_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'pit-stop.stopMs',
    type: 'driver',
    owner: 'pit-stop',
    estimator: 'pit-stop.stop-time',
    unit: 'ms',
    range: [1500, 8000],
    scope: 'each',
    frames: 'both',
    declared: {
      value: known(3320, 0),
      spread: 1000,
      from: {
        kind: 'research',
        note: 'research 26 §2: AI stationary time 3.32 s, ± 9 ms between races, no AI driver effect; AI frames only, so humans unknown: the spread covers the human 2.5 s (research 23c, R14: an AI–human gap of 814 ms)',
      },
    },
    expected: { value: 3320, spread: 9, source: 'research 26 §2 (AI drivers); humans 2.48–2.52 s, research 23c' },
    levels: { round: false, session: true, between: true },
    teaches: ['race'],
    conditions: [],
  },
  {
    key: 'pit-stop.noiseMs',
    type: 'track',
    owner: 'pit-stop',
    estimator: 'pit-stop.stop-noise',
    unit: 'ms',
    range: [0, 3000],
    scope: 'each',
    declared: {
      value: known(300, 0),
      spread: 300,
      from: { kind: 'research', note: 'research 26 §7b: stop noise over the stretch 129–374 ms per race (robust SD); the spread covers the races and tracks seen' },
    },
    expected: { value: 250, spread: 120, source: 'research 26 §7b: Singapore 196, Austin 129–374 ms' },
    levels: { round: false, session: true, between: true },
    teaches: ['race'],
    conditions: [],
  },
]);

export const PIT_STOP_NEUTRAL: NeutralValues = neutralWithTau(PIT_STOP_ENTRIES, {
  'pit-stop.stopMs': { value: 4750, spread: 1625, note: 'the middle of the range' },
  'pit-stop.noiseMs': { value: 1500, spread: 750, note: 'the middle of the range' },
});
