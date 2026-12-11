// `pit-loss`'s entries (race model, Plan 1 F8; estimator task E2): a track's lane loss per condition, measured over the
// stretch against the field (decision R10), and the part of it before the timing line. Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const CONDITIONS = ['green', 'vsc', 'sc'] as const;

/**
 * What each condition's file default holds against the stretch measure, and so its spread (R86, run5 revision §4): the
 * track file's lane loss `defaults.pitLaneLossMs.*`, the real total less the real stationary median of the same OpenF1
 * stops; for VSC and SC the green lane loss (user, 2026-12-08: against a neutralised field the game's lane loss reads
 * about as green, research 26 §7b.6). The real-F1 0.55 × / 0.45 × ratio stays in `pitLossMs` only.
 */
const FILE_NOTE: Readonly<Record<(typeof CONDITIONS)[number], { spread: number; note: string }>> = {
  green: {
    spread: 1000,
    note: 'track file `defaults.pitLaneLossMs.green`: the real-F1 lane loss (OpenF1: the total stop loss less the stationary median of the same stops), what the stretch measures; ± 1 s (R86)',
  },
  vsc: {
    spread: 2000,
    note: 'track file `defaults.pitLaneLossMs.vsc`: the green lane loss (user, 2026-12-08): against the neutralised field the stretch reads about as green (research 26 §7b.6: Singapore VSC 19.1 s; one track backs it), so ± 2 s (R86)',
  },
  sc: {
    spread: 2000,
    note: 'track file `defaults.pitLaneLossMs.sc`: the green lane loss (user, 2026-12-08): against the neutralised field the stretch reads about as green (research 26 §7b.6: Austin SC 16.0–16.5 s; one track backs it), so ± 2 s (R86)',
  },
};

const EXPECTED = {
  green: { value: 16500, spread: 1600, source: 'research 26 §7b (stretch measure): Austin 16.43–16.53 s over 3 races, Singapore 19.63 s' },
  vsc: { value: 19100, spread: 1600, source: 'research 26 §7b.6: Singapore VSC 19.1 s (few stops)' },
  sc: { value: 16300, spread: 1600, source: 'research 26 §7b.6: Austin SC 16.0–16.5 s (few stops; Miami 14.4–21.5 s)' },
} as const;

export const PIT_LOSS_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'pit-loss.laneMs.noise',
    type: 'track',
    owner: 'pit-loss',
    estimator: 'pit-loss.lane-noise',
    unit: 'ms',
    range: [0, 3000],
    scope: 'each',
    declared: {
      value: known(500, 0),
      spread: 750,
      from: {
        kind: 'neutral',
        note: "run5 revision §2.4 (review 3 N3): one routine stop's scatter of its lane loss around its condition's centre in its session (each condition centred on its own, the scatter pooled; user, 2026-12-08), the lane loss's own scatter in place of σ_stop (R71's cutoff superseded); neutral, ± the range / 4",
      },
    },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: [],
  },
  ...CONDITIONS.map(
    (condition): EntryDeclaration => ({
      key: `pit-loss.laneMs.${condition}`,
      type: 'track',
      owner: 'pit-loss',
      estimator: `pit-loss.lane-loss-${condition}`,
      unit: 'ms',
      range: [5000, 45000],
      scope: 'each',
      declared: { file: 'track', field: `defaults.pitLaneLossMs.${condition}`, spread: FILE_NOTE[condition].spread, from: { kind: 'file', note: FILE_NOTE[condition].note } },
      expected: EXPECTED[condition],
      kind: 1,
      between: true,
      teaches: ['race'],
      conditions: ['neutralisation'],
    }),
  ),
  {
    key: 'pit-loss.inLapShare',
    type: 'track',
    owner: 'pit-loss',
    estimator: 'pit-loss.in-lap-share',
    unit: 'share',
    range: [0, 1],
    scope: 'each',
    declared: {
      file: 'track',
      field: 'defaults.pitLossInLapShare',
      spread: 0.25,
      from: { kind: 'file', note: "track file `defaults.pitLossInLapShare`: real-F1 pit-lane geometry (0 at Silverstone … 0.87 at Montreal); matched the game at 2 of 2 tracks with the old measure (research 23c); the stretch's split is new" },
    },
    // kind 1 by R62
    kind: 1,
    between: true,
    teaches: ['race'],
    conditions: [],
  },
  {
    key: 'pit-loss.inLapShare.noise',
    type: 'track',
    owner: 'pit-loss',
    estimator: 'pit-loss.in-lap-share-noise',
    unit: 'share',
    range: [0, 0.5],
    scope: 'each',
    declared: {
      value: known(0.25, 0),
      spread: 0.25,
      from: { kind: 'neutral', note: "E2 Q1 A (supervisor, by the user's Q4 A precedent, 2026-11-24): one stop's scatter of its in-lap share around its session's share, like σ_stop (math §8.3, R62); the middle of the range" },
    },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: [],
  },
  {
    // R94: where the pit-exit stretch ends (math §2.4, `outLapRemainderMs`), learned from every pit exit a session shows
    key: 'pit-loss.stretchEnd',
    type: 'track',
    owner: 'pit-loss',
    estimator: 'pit-loss.stretch-end',
    unit: 'share',
    range: [0, 1],
    scope: 'each',
    declared: {
      file: 'track',
      field: 'defaults.pitStretchEndFraction',
      spread: 0.03,
      from: { kind: 'file', note: 'track file `defaults.pitStretchEndFraction`: the share of the out-lap before its first mini-sector boundary after pit exit, measured outside pitwall from recordings (R94)' },
      otherwise: { value: known(0.1, 0), spread: 0.08, from: { kind: 'research', note: 'research seed: the timing line lies in the pit lane, the exit shortly after it (R94)' } },
    },
    kind: 1,
    between: true,
    teaches: ['race', 'practice', 'qualifying'],
    conditions: [],
  },
]);

/** R85 (run5 revision §3): a file value is an input like a rating, kept as filed; its `fileCorrection` starts neutral. */
const FILE_STATED = { fileStated: true, note: "a track file's per-track statement (R85): kept as filed; its fileCorrection starts at its neutral" } as const;

export const PIT_LOSS_NEUTRAL: NeutralValues = neutralWithTau(PIT_LOSS_ENTRIES, {
  'pit-loss.laneMs.noise': { value: 500, spread: 750, note: 'neutral (its declared default)' },
  'pit-loss.laneMs.green': FILE_STATED,
  'pit-loss.laneMs.vsc': FILE_STATED,
  'pit-loss.laneMs.sc': FILE_STATED,
  'pit-loss.inLapShare': FILE_STATED,
  'pit-loss.inLapShare.noise': { value: 0.25, spread: 0.25, note: 'the middle of the range' },
  'pit-loss.stretchEnd': FILE_STATED,
});
