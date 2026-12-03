// `pit-loss`'s entries (race model, Plan 1 F8; estimator task E2): a track's lane loss per condition, measured over the
// stretch against the field (decision R10), and the part of it before the timing line. Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const CONDITIONS = ['green', 'vsc', 'sc'] as const;

/** What each condition's file default holds against the stretch measure, and so its spread. */
const FILE_NOTE: Readonly<Record<(typeof CONDITIONS)[number], { spread: number; note: string }>> = {
  green: {
    spread: 4000,
    note: 'track file `defaults.pitLossMs.green`: real-F1 total stop loss (OpenF1), which holds the real stationary time; against the stretch lane loss about 2.4–3.8 s high (research 26 §7b: Austin 20.2 s against 16.4–16.5 s, Singapore 22.0 against 19.6 s), so the spread covers that and ± 1 s',
  },
  vsc: {
    spread: 9000,
    note: 'track file `defaults.pitLossMs.vsc`: real-F1 VSC loss (0.55 × green, a pitwall estimate); against the neutralised field the stretch reads about as green (research 26 §7b.6: Singapore VSC 19.1 s against the file 12.1 s), so the spread is wide',
  },
  sc: {
    spread: 9000,
    note: 'track file `defaults.pitLossMs.sc`: real-F1 SC loss (0.45 × green, a pitwall estimate); against the neutralised field the stretch reads about as green (research 26 §7b.6: Austin SC 16.0–16.5 s against the file 9.1 s), so the spread is wide',
  },
};

const EXPECTED = {
  green: { value: 16500, spread: 1600, source: 'research 26 §7b (stretch measure): Austin 16.43–16.53 s over 3 races, Singapore 19.63 s' },
  vsc: { value: 19100, spread: 1600, source: 'research 26 §7b.6: Singapore VSC 19.1 s (few stops)' },
  sc: { value: 16300, spread: 1600, source: 'research 26 §7b.6: Austin SC 16.0–16.5 s (few stops; Miami 14.4–21.5 s)' },
} as const;

export const PIT_LOSS_ENTRIES: readonly EntryDeclaration[] = withTau([
  ...CONDITIONS.map(
    (condition): EntryDeclaration => ({
      key: `pit-loss.laneMs.${condition}`,
      type: 'track',
      owner: 'pit-loss',
      estimator: `pit-loss.lane-loss-${condition}`,
      unit: 'ms',
      range: [5000, 45000],
      scope: 'each',
      declared: { file: 'track', field: `defaults.pitLossMs.${condition}`, spread: FILE_NOTE[condition].spread, from: { kind: 'file', note: FILE_NOTE[condition].note } },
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
]);

export const PIT_LOSS_NEUTRAL: NeutralValues = neutralWithTau(PIT_LOSS_ENTRIES, {
  'pit-loss.laneMs.green': { value: 25000, spread: 10000, note: 'the middle of the range' },
  'pit-loss.laneMs.vsc': { value: 25000, spread: 10000, note: 'the middle of the range' },
  'pit-loss.laneMs.sc': { value: 25000, spread: 10000, note: 'the middle of the range' },
  'pit-loss.inLapShare': { value: 0.5, spread: 0.25, note: 'the middle of the range' },
  'pit-loss.inLapShare.noise': { value: 0.25, spread: 0.25, note: 'the middle of the range' },
});
