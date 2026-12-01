// `incident-rates`' entries (race model, Plan 1 F8; estimator task E16): a driver's retirement and big-mistake chances per
// lap (counts over exposure) and the size of a big mistake. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

/** Rates are fitted in logs, their levels on the log-rate (R43); the race-length setting acts on the rates (R68). */
const RATES = ['retirement', 'bigMistake'];

/** The estimator id of each entry name (C62a: one estimator per isolating measurement). */
const ESTIMATOR_OF: Record<string, string> = { bigMistakeSize: 'big-mistake-size', bigMistake: 'big-mistake', 'bigMistakeSize.sigmaLog': 'big-mistake-size-spread' };

const entry = (name: string, rest: Pick<EntryDeclaration, 'unit' | 'range' | 'declared' | 'expected'>): EntryDeclaration => ({
  key: `incident-rates.${name}`,
  type: 'driver',
  owner: 'incident-rates',
  estimator: `incident-rates.${ESTIMATOR_OF[name] ?? name}`,
  scope: 'each',
  frames: 'both',
  ...rest,
  kind: 1,
  ...((RATES.includes(name) || name === 'bigMistakeSize.sigmaLog') && { levelUnit: 'dimensionless' as const }),
  between: true,
  teaches: ['race'],
  conditions: RATES.includes(name) ? ['raceLength'] : [],
});

export const INCIDENT_RATES_ENTRIES: readonly EntryDeclaration[] = withTau([
  entry('retirement', {
    unit: 'perLap',
    range: [0, 0.05],
    declared: {
      value: known(0.0025, 0),
      spread: 0.005,
      from: { kind: 'research', note: 'research 23b: 8 mid-race AI retirements in about 3 800 AI laps (0.0021–0.0026 per lap; research 12 0.0030); AI frames only, humans unknown: a wide spread' },
    },
    expected: { value: 0.0025, source: 'research 23b (AI drivers)' },
  }),
  entry('bigMistake', {
    unit: 'perLap',
    range: [0, 0.05],
    declared: {
      value: known(0.003, 0),
      spread: 0.005,
      from: { kind: 'research', note: 'research 23b: 9 big AI laps (over 5 s) in 2 890 clean AI laps (0.0031; research 12 0.0023); AI frames only, humans unknown: a wide spread' },
    },
    expected: { value: 0.003, source: 'research 23b (AI drivers)' },
  }),
  entry('bigMistakeSize', {
    unit: 'ms',
    range: [5000, 60000],
    declared: {
      value: known(11700, 0),
      spread: 6000,
      from: { kind: 'research', note: 'research 23b: the 9 big AI mistakes cost 6.0–19.5 s, median 11.7 s; AI frames only, humans unknown' },
    },
    expected: { value: 11700, source: 'research 23b (median of 9 AI events)' },
  }),
  entry('bigMistakeSize.sigmaLog', {
    unit: 'dimensionless',
    range: [0, 2],
    declared: {
      value: known(0.3, 0),
      spread: 0.3,
      from: { kind: 'research', note: "Q2 A (user, 2026-11-24): a driver's log spread of big-mistake sizes, the size estimator's noise scale (R62, like σ_stop); research 23b: 9 AI events 6.0–19.5 s about a 11.7 s median, a log spread near 0.3" },
    },
    expected: { value: 0.3, source: 'research 23b (9 AI events, 6.0–19.5 s)' },
  }),
]);

export const INCIDENT_RATES_NEUTRAL: NeutralValues = neutralWithTau(INCIDENT_RATES_ENTRIES, {
  'incident-rates.retirement': { value: 0.025, spread: 0.0125, note: 'a count rate: the middle of the range' },
  'incident-rates.bigMistake': { value: 0.025, spread: 0.0125, note: 'a count rate: the middle of the range' },
  'incident-rates.bigMistakeSize': { value: 32500, spread: 13750, note: 'the middle of the range' },
  'incident-rates.bigMistakeSize.sigmaLog': { value: 1, spread: 0.5, note: 'the middle of the range' },
});
