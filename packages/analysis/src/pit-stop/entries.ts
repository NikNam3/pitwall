// `pit-stop`'s entries (race model, Plan 1 F8, Plan 2 P0; estimator task E1; R87, run5 revision §2.4, §2.5): a routine
// stop's stationary time as a mixture of three discrete levels of the track (`levelMs.<i>`, ordered, with a jitter
// `levelJitterMs`), the level drawn by the track's log-odds against level 3 (`levelOdds.<i>`, the race's shift its
// session level) plus the driver role's odds relative to the track's (`driverLevelOdds.<i>`); a front-wing repair's
// extra time and the release gap (R41), each a driver role's term. Every entry kind 1 with its own level (R62).
// `pit-stop.stopMs` and `pit-stop.noiseMs` are retired (run5 revision §2.5). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

/** The stop levels (R87): three, the last the odds' reference. */
export const STOP_LEVEL_COUNT = 3;

/** Level `i`'s stationary time (1-based) and a level's jitter. */
export const LEVEL_MS = ['pit-stop.levelMs.1', 'pit-stop.levelMs.2', 'pit-stop.levelMs.3'] as const;
export const LEVEL_JITTER_MS = 'pit-stop.levelJitterMs';
/** The track's log-odds of levels 1 and 2 against level 3, and a driver role's against the track's. */
export const LEVEL_ODDS = ['pit-stop.levelOdds.1', 'pit-stop.levelOdds.2'] as const;
export const DRIVER_LEVEL_ODDS = ['pit-stop.driverLevelOdds.1', 'pit-stop.driverLevelOdds.2'] as const;

const LEVEL_DECLARED = [2500, 2900, 3330] as const;
const ODDS_DECLARED = [-1.58, -1.33] as const;

const levelEntry = (i: number): EntryDeclaration => ({
  key: LEVEL_MS[i] as string,
  type: 'track',
  owner: 'pit-stop',
  estimator: 'pit-stop.stop-levels',
  unit: 'ms',
  range: [1500, 6000],
  scope: 'each',
  declared: {
    value: known(LEVEL_DECLARED[i] as number, 0),
    spread: 300,
    from: { kind: 'research', note: `research 28 §2 (R87, run5 revision §2.4): the game's routine stationary times cluster at three levels; level ${i + 1} of them, in level order` },
  },
  kind: 1,
  between: true,
  teaches: ['race'],
  conditions: [],
});

const trackOddsEntry = (i: number): EntryDeclaration => ({
  key: LEVEL_ODDS[i] as string,
  type: 'track',
  owner: 'pit-stop',
  estimator: 'pit-stop.stop-odds',
  unit: 'logOdds',
  range: [-6, 6],
  scope: 'each',
  declared: {
    value: known(ODDS_DECLARED[i] as number, 0),
    spread: 1,
    from: { kind: 'research', note: `research 28 §2 (R87, run5 revision §2.4): the log-odds of level ${i + 1} against level 3 of an AI routine stop on the track; the race's shift is its session level` },
  },
  kind: 1,
  between: true,
  teaches: ['race'],
  conditions: [],
});

const driverOddsEntry = (i: number): EntryDeclaration => ({
  key: DRIVER_LEVEL_ODDS[i] as string,
  type: 'driver',
  owner: 'pit-stop',
  estimator: 'pit-stop.driver-stop-odds',
  unit: 'logOdds',
  range: [-6, 6],
  scope: 'each',
  frames: 'both',
  declared: {
    value: known(0, 0),
    spread: 3,
    from: { kind: 'neutral', note: `R87: a driver role's log-odds of level ${i + 1} against level 3 relative to the track's (an AI driver's parent its zero point, ai-stop-odds-${i + 1}-0)` },
  },
  kind: 1,
  between: true,
  teaches: ['race'],
  conditions: [],
});

export const PIT_STOP_ENTRIES: readonly EntryDeclaration[] = withTau([
  levelEntry(0),
  levelEntry(1),
  levelEntry(2),
  {
    key: LEVEL_JITTER_MS,
    type: 'track',
    owner: 'pit-stop',
    estimator: 'pit-stop.stop-levels',
    unit: 'ms',
    range: [0, 500],
    scope: 'each',
    declared: { value: known(20, 0), spread: 20, from: { kind: 'research', note: "research 28 §2 (R87, run5 revision §2.4): a routine stop's spread around its level's time" } },
    kind: 1,
    between: true,
    teaches: ['race'],
    conditions: [],
  },
  trackOddsEntry(0),
  trackOddsEntry(1),
  driverOddsEntry(0),
  driverOddsEntry(1),
  {
    key: 'pit-stop.repairMs',
    type: 'driver',
    owner: 'pit-stop',
    estimator: 'pit-stop.repair',
    unit: 'ms',
    range: [0, 20000],
    scope: 'each',
    frames: 'both',
    declared: {
      value: known(5200, 0),
      spread: 2000,
      from: { kind: 'game', note: "the user's game observation 2026-11-23: 2.5 s → 7.7 s with a front-wing change" },
    },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: [],
  },
  {
    key: 'pit-stop.releaseGapMs',
    type: 'driver',
    owner: 'pit-stop',
    estimator: 'pit-stop.release-gap',
    unit: 'ms',
    range: [0, 4000],
    scope: 'each',
    frames: 'both',
    declared: { value: known(2000, 0), spread: 1000, from: { kind: 'neutral', note: 'nothing better is known: the middle of the range' } },
    kind: 1,
    levelUnit: 'dimensionless',
    between: true,
    teaches: ['race'],
    conditions: [],
  },
]);

export const PIT_STOP_NEUTRAL: NeutralValues = neutralWithTau(PIT_STOP_ENTRIES, {
  // distinct and in level order (the mixture's labels follow the ordering): the range's quarters
  'pit-stop.levelMs.1': { value: 2625, spread: 1125, note: "the range's first quarter (distinct starts, in level order)" },
  'pit-stop.levelMs.2': { value: 3750, spread: 1125, note: "the range's middle (distinct starts, in level order)" },
  'pit-stop.levelMs.3': { value: 4875, spread: 1125, note: "the range's third quarter (distinct starts, in level order)" },
  'pit-stop.levelJitterMs': { value: 250, spread: 125, note: 'the middle of the range' },
  'pit-stop.levelOdds.1': { value: 0, spread: 3, note: 'the middle of the range: the levels alike' },
  'pit-stop.levelOdds.2': { value: 0, spread: 3, note: 'the middle of the range: the levels alike' },
  'pit-stop.driverLevelOdds.1': { value: 0, spread: 3, note: "the middle of the range: the track's odds" },
  'pit-stop.driverLevelOdds.2': { value: 0, spread: 3, note: "the middle of the range: the track's odds" },
  'pit-stop.repairMs': { value: 10000, spread: 5000, note: 'the middle of the range' },
  'pit-stop.releaseGapMs': { value: 2000, spread: 1000, note: 'the middle of the range' },
});
