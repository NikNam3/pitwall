// `session-levels`' entries (race model, Plan 1 F8, Plan 2 P0; estimator tasks E5, E8): each track's base lap T, a
// term with the field's levels (W, E; kind 1), the spreads of its session and round levels τ_S (E5) and τ_W, declared
// by name (`session-levels.base.tauSession`, `.base.tauRound`: each track's, toward the global value on
// `track:population`, their spread of log τ between tracks declared by name too (R61); the generator makes no τ of its
// own for T; review J6), and the global AI difficulty slope δ_diff; T, τ_W and δ_diff form the levels block (E8), which
// no measurement isolates from each other (design §8). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const SESSION_LEVELS_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'session-levels.base.tauSession',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.tau-session',
    unit: 'pctLap',
    range: [0, 0.02],
    scope: 'each',
    declared: {
      value: known(0.0044, 0),
      spread: 0.0025,
      from: { kind: 'research', note: 'research 26 §5: τ_S 0.44 % [0.29, 0.66] after the difficulty term (15 sessions, 5 rounds); the spread covers the interval' },
    },
    expected: { value: 0.0044, spread: 0.0019, source: 'research 26 §5 (0.44 % [0.29, 0.66])' },
    kind: 3,
    between: true,
    teaches: ['practice', 'qualifying'],
    conditions: [],
  },
  {
    key: 'session-levels.base.tauRound',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.levels',
    unit: 'pctLap',
    range: [0, 0.02],
    scope: 'each',
    declared: {
      value: known(0.0021, 0),
      spread: 0.0025,
      from: { kind: 'research', note: 'research 26 §5: τ_W 0.21 % [0.06, 0.50] after the difficulty term; the spread covers the interval' },
    },
    expected: { value: 0.0021, spread: 0.0022, source: 'research 26 §5 (0.21 % [0.06, 0.50])' },
    kind: 3,
    between: true,
    teaches: ['practice', 'qualifying'],
    conditions: [],
  },
  {
    key: 'session-levels.base.tauSession.tauBetween',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.tau-session',
    unit: 'dimensionless',
    range: [0, 2],
    scope: 'population',
    holder: 'track:population',
    declared: {
      value: known(0.5, 0),
      spread: 0.5,
      from: { kind: 'neutral', note: 'a wide prior of its own (math §4.3): the spread of log τ_S between tracks (R61); learned by session-levels.tau-session' },
    },
    kind: 3,
    between: false,
    teaches: ['practice', 'qualifying'],
    conditions: [],
  },
  {
    key: 'session-levels.base.tauRound.tauBetween',
    type: 'track',
    owner: 'session-levels',
    estimator: 'session-levels.levels',
    unit: 'dimensionless',
    range: [0, 2],
    scope: 'population',
    holder: 'track:population',
    declared: {
      value: known(0.5, 0),
      spread: 0.5,
      from: { kind: 'neutral', note: 'a wide prior of its own (math §4.3): the spread of log τ_W between tracks (R61); learned by session-levels.levels' },
    },
    kind: 3,
    between: false,
    teaches: ['practice', 'qualifying'],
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
    // kind 2: inside the driver role's pace term (math §3.2, R45)
    kind: 2,
    in: 'driver-pace.offset',
    between: false,
    teaches: ['practice', 'qualifying'],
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
    kind: 1,
    levelUnit: 'pctLap',
    between: true,
    teaches: ['practice', 'qualifying'],
    conditions: [],
  },
]);

/** The estimator ids that solve several entries together, with the reason no measurement isolates them (C62a). */
export const SESSION_LEVELS_BLOCKS: Readonly<Record<string, string>> = {
  'session-levels.levels': 'rounds differ by track base, round level and lobby difficulty at once (fitted in two steps, R51, R53)',
};

export const SESSION_LEVELS_NEUTRAL: NeutralValues = neutralWithTau(SESSION_LEVELS_ENTRIES, {
  'session-levels.base.tauSession': { value: 0.005, spread: 0.005, note: 'a τ: a wide prior (range / 4)' },
  'session-levels.base.tauRound': { value: 0.005, spread: 0.005, note: 'a τ: a wide prior (range / 4)' },
  'session-levels.difficultySlope': { value: 0, spread: 0.001, note: 'a slope: 0' },
  'session-levels.base': { value: 100000, spread: 30000, note: 'the middle of the range' },
});
