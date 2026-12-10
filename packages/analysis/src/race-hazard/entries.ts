// `race-hazard`'s entries (race model, Plan 1 F8; estimator task E15): a track's chance per lap that an SC or a VSC
// starts and their mean durations in laps, counts over exposure (design §8); R83's neutralised pace and SC queue gap
// (run5 revision §2.2). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

/** The hazards are rates, their levels on the log-rate (R43), and the race-length setting acts on them (R68); the durations are positive (logs, review K5). */
const RATES = ['race-hazard.sc', 'race-hazard.vsc'];

const entry = (key: string, estimator: string, rest: Pick<EntryDeclaration, 'unit' | 'range' | 'declared' | 'expected'>): EntryDeclaration => ({
  key,
  type: 'track',
  owner: 'race-hazard',
  estimator,
  scope: 'each',
  ...rest,
  kind: 1,
  levelUnit: 'dimensionless',
  between: true,
  teaches: ['race'],
  conditions: RATES.includes(key) ? ['raceLength'] : [],
});

/** The hazards, their durations and the durations' scatters. */
const HAZARDS: readonly EntryDeclaration[] = [
  entry('race-hazard.sc', 'race-hazard.sc', {
    unit: 'perLap',
    range: [0, 0.1],
    declared: {
      value: known(0.01, 0),
      spread: 0.01,
      from: { kind: 'research', note: 'research 23b: 4 SCs after lap 1 in about 380–420 game laps (0.010 per lap), in line with the track files’ real-F1 bins 0.005–0.019; 0 lap-1 SCs in 12–13 game starts' },
    },
    expected: { value: 0.01, source: 'research 23b (4 SCs in about 400 laps)' },
  }),
  entry('race-hazard.vsc', 'race-hazard.vsc', {
    unit: 'perLap',
    range: [0, 0.1],
    declared: {
      value: known(0.0125, 0),
      spread: 0.01,
      from: { kind: 'research', note: 'research 23b: 5 VSC starts in about 400 game laps (3 of them in wet races), against the track files’ real-F1 0.0045–0.0103 per lap' },
    },
    expected: { value: 0.0125, source: 'research 23b (5 VSCs in about 400 laps)' },
  }),
  entry('race-hazard.scLaps', 'race-hazard.sc-duration', {
    unit: 'laps',
    range: [1, 15],
    declared: {
      value: known(3, 0),
      spread: 2,
      from: { kind: 'research', note: "research 23b, research 19 §2: the game's SCs touched 3 laps each (Miami, Texas; 4 SCs); real F1's mean 4.6 laps (the track files) inside the spread" },
    },
    expected: { value: 3, source: 'research 23b (Miami laps 2–4, Texas laps 12–14)' },
  }),
  entry('race-hazard.vscLaps', 'race-hazard.vsc-duration', {
    unit: 'laps',
    range: [1, 15],
    declared: {
      value: known(1.5, 0),
      spread: 1.5,
      from: { kind: 'research', note: "research 23b: the game's VSCs cover 1–2 laps (10–81 s)" },
    },
    expected: { value: 1.5, source: 'research 23b (Miami laps 13–14, Singapore 42–43)' },
  }),
  entry('race-hazard.scLaps.noise', 'race-hazard.sc-duration-noise', {
    unit: 'laps',
    range: [0, 5],
    declared: {
      value: known(1.25, 0),
      spread: 1.25,
      from: { kind: 'neutral', note: "Q4 A (user, 2026-11-24): one SC period's scatter around its session's typical duration, like σ_stop (math §8.3, R62); the middle of the range" },
    },
  }),
  entry('race-hazard.vscLaps.noise', 'race-hazard.vsc-duration-noise', {
    unit: 'laps',
    range: [0, 5],
    declared: {
      value: known(1.25, 0),
      spread: 1.25,
      from: { kind: 'neutral', note: "Q4 A (user, 2026-11-24): one VSC period's scatter around its session's typical duration, like σ_stop (math §8.3, R62); the middle of the range" },
    },
  }),
];

/**
 * R83 (run5 revision §2.2; math §2.1 "neutralised lap time"): the SC queue's lap, the lap a car runs while it closes
 * up to the queue and a VSC lap, each a factor of the race's base lap `T_s` (their levels in logs), and the gap each
 * car keeps in the queue (its level in ms). Each track's toward the track population's.
 */
const pace = (key: string, estimator: string, rest: Pick<EntryDeclaration, 'unit' | 'range' | 'declared'>): EntryDeclaration => ({
  key,
  type: 'track',
  owner: 'race-hazard',
  estimator,
  scope: 'each',
  ...rest,
  kind: 1,
  ...(rest.unit === 'factor' && { levelUnit: 'dimensionless' as const }),
  between: true,
  teaches: ['race'],
  conditions: [],
});

const PACE_ENTRIES: readonly EntryDeclaration[] = [
  pace('race-hazard.scPaceFactor', 'race-hazard.sc-pace', {
    unit: 'factor',
    range: [1, 2],
    declared: { value: known(1.27, 0), spread: 0.15, from: { kind: 'research', note: "run5 revision §2.2 (R83): today's scPaceFactor (SP4.3; research 19 §2: 123 SC laps, 4 SCs in 4 races), the SC queue's lap over the green lap" } },
  }),
  pace('race-hazard.scDeltaFactor', 'race-hazard.sc-delta', {
    unit: 'factor',
    range: [1, 2],
    declared: { value: known(1.1, 0), spread: 0.25, from: { kind: 'neutral', note: 'run5 revision §2.2 (R83): between the green lap and the SC pace; ± the range / 4' } },
  }),
  pace('race-hazard.scQueueGapMs', 'race-hazard.sc-queue', {
    unit: 'ms',
    range: [0, 3000],
    declared: { value: known(800, 0), spread: 800, from: { kind: 'neutral', note: 'run5 revision §2.2 (R83): a gap of under a second, ± itself' } },
  }),
  pace('race-hazard.vscPaceFactor', 'race-hazard.vsc-pace', {
    unit: 'factor',
    range: [1, 2],
    declared: { value: known(1.19, 0), spread: 0.15, from: { kind: 'research', note: "run5 revision §2.2 (R83): today's vscPaceFactor (SP4.3; research 19 §2: 70 partial VSC laps, 3 VSCs, wet only), a VSC lap over the green lap" } },
  }),
];

export const RACE_HAZARD_ENTRIES: readonly EntryDeclaration[] = withTau([...HAZARDS, ...PACE_ENTRIES]);

export const RACE_HAZARD_NEUTRAL: NeutralValues = neutralWithTau(RACE_HAZARD_ENTRIES, {
  'race-hazard.sc': { value: 0.05, spread: 0.025, note: 'a count rate: the middle of the range' },
  'race-hazard.vsc': { value: 0.05, spread: 0.025, note: 'a count rate: the middle of the range' },
  'race-hazard.scLaps': { value: 8, spread: 3.5, note: 'the middle of the range' },
  'race-hazard.vscLaps': { value: 8, spread: 3.5, note: 'the middle of the range' },
  'race-hazard.scLaps.noise': { value: 1.25, spread: 1.25, note: 'the middle of the range' },
  'race-hazard.vscLaps.noise': { value: 1.25, spread: 1.25, note: 'the middle of the range' },
  'race-hazard.scPaceFactor': { value: 1.5, spread: 0.25, note: 'the middle of the range' },
  'race-hazard.scDeltaFactor': { value: 1.1, spread: 0.25, note: 'a neutral default is its own neutral start: between the green lap and the SC pace' },
  'race-hazard.scQueueGapMs': { value: 800, spread: 800, note: 'a neutral default is its own neutral start: a gap of under a second, ± itself' },
  'race-hazard.vscPaceFactor': { value: 1.5, spread: 0.25, note: 'the middle of the range' },
});
