// `session-levels`' entries (race model, Plan 1 F8; estimator tasks E5, E8): the spread of the session level τ_S (E5),
// and the levels block (E8): each track's base lap T, the round level's spread τ_W and the global AI difficulty slope
// δ_diff, which no measurement isolates from each other (design §8). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const NO_LEVELS = { round: false, session: false, between: false } as const;

export const SESSION_LEVELS_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'session-levels.tauS',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.tau-session',
    unit: 'pctLap',
    range: [0, 0.02],
    scope: 'population',
    holder: 'track:population',
    declared: {
      value: known(0.0044, 0),
      spread: 0.0025,
      from: { kind: 'research', note: 'research 26 §5: τ_S 0.44 % [0.29, 0.66] after the difficulty term (15 sessions, 5 rounds); the spread covers the interval' },
    },
    expected: { value: 0.0044, spread: 0.0019, source: 'research 26 §5 (0.44 % [0.29, 0.66])' },
    levels: NO_LEVELS,
    teaches: ['practice', 'qualifying'],
    conditions: [],
  },
  {
    key: 'session-levels.tauW',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.levels',
    unit: 'pctLap',
    range: [0, 0.02],
    scope: 'population',
    holder: 'track:population',
    declared: {
      value: known(0.0021, 0),
      spread: 0.0025,
      from: { kind: 'research', note: 'research 26 §5: τ_W 0.21 % [0.06, 0.50] after the difficulty term; the spread covers the interval' },
    },
    expected: { value: 0.0021, spread: 0.0022, source: 'research 26 §5 (0.21 % [0.06, 0.50])' },
    levels: NO_LEVELS,
    teaches: ['practice', 'qualifying', 'race'],
    conditions: [],
  },
  {
    key: 'session-levels.difficultySlope',
    type: 'driver',
    owner: 'session-levels',
    estimator: 'session-levels.levels',
    unit: 'perPoint',
    range: [-0.003, 0.001],
    scope: 'population',
    holder: 'driver:ai-population',
    frames: 'ai',
    declared: {
      value: known(-0.0008, 0),
      spread: 0.0004,
      from: { kind: 'research', note: 'research 26 §4: −0.08 % of lap per difficulty point (Suzuka 2026-11-06, 65 → 90 in 47 minutes: −0.082; per step −0.072 to −0.090; humans −0.064 ± 0.026); reference difficulty 90' },
    },
    expected: { value: -0.0008, spread: 0.0002, source: 'research 26 §4 (−0.8 % per 10 points)' },
    levels: NO_LEVELS,
    teaches: ['practice', 'qualifying', 'race'],
    conditions: ['aiDifficulty'],
  },
  {
    key: 'session-levels.base',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.levels',
    unit: 'ms',
    range: [40000, 160000],
    scope: 'each',
    declared: {
      value: known(100000, 0),
      spread: 30000,
      from: { kind: 'neutral', note: "nothing better is known: the middle of the range (T: the average car's lap with an r_ref driver at AI difficulty 90, base state)" },
    },
    levels: { round: false, session: false, between: true },
    teaches: ['practice', 'qualifying', 'race'],
    conditions: [],
  },
]);

export const SESSION_LEVELS_NEUTRAL: NeutralValues = neutralWithTau(SESSION_LEVELS_ENTRIES, {
  'session-levels.tauS': { value: 0.005, spread: 0.005, note: 'a τ: a wide prior (range / 4)' },
  'session-levels.tauW': { value: 0.005, spread: 0.005, note: 'a τ: a wide prior (range / 4)' },
  'session-levels.difficultySlope': { value: 0, spread: 0.001, note: 'a slope: 0' },
  'session-levels.base': { value: 100000, spread: 30000, note: 'the middle of the range' },
});
