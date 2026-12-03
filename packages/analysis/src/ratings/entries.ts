// `ratings`' entries (race model, Plan 1 F8): the game's driver ratings as entries of every driver profile (math §5.1),
// declared from the ratings file of the game version (C62b), never learned: estimator `ratings.game-stated` returns
// the profile value. A driver the file does not rate (a person, a new AI driver) reads `unknown('notApplicable')` (C3).
// `ratings.paceRef` is r_ref (R70): the grid's mean pace rating of the ratings file, declared once on the AI driver
// population, never learned; `ratings.paceSd` is the ratings' spread (math §4): the grid's population standard
// deviation of the same field, declared beside it, never learned. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import type { EntryDeclaration } from '@pitwall/domain';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const RATING_NAMES = ['overall', 'pace', 'awareness', 'experience', 'racecraft'] as const;

export const RATINGS_ENTRIES: readonly EntryDeclaration[] = [
  ...RATING_NAMES.map(
  (name): EntryDeclaration => ({
    key: `ratings.${name}`,
    type: 'driver',
    owner: 'ratings',
    estimator: 'ratings.game-stated',
    unit: 'points',
    range: [0, 100],
    scope: 'each',
    frames: 'ai',
    declared: { file: 'ratings', field: name, spread: 0, from: { kind: 'file', note: `the ratings file's \`${name}\` of the AI driver (EA's published table of the game version), game-stated` } },
    kind: 3,
    between: false,
    teaches: [],
    conditions: [],
  }),
  ),
  {
    key: 'ratings.paceRef',
    type: 'driver',
    owner: 'ratings',
    estimator: 'ratings.pace-ref',
    unit: 'points',
    range: [0, 100],
    scope: 'population',
    holder: 'driver:ai-population',
    frames: 'ai',
    declared: { ratingsMean: 'pace', spread: 0, from: { kind: 'ratingsMean', field: 'pace', note: "r_ref: the grid's mean `pace` of the ratings file of the game version (R70), game-stated" } },
    kind: 3,
    between: false,
    teaches: [],
    conditions: [],
  },
  {
    key: 'ratings.paceSd',
    type: 'driver',
    owner: 'ratings',
    estimator: 'ratings.pace-sd',
    unit: 'points',
    range: [0, 100],
    scope: 'population',
    holder: 'driver:ai-population',
    frames: 'ai',
    declared: {
      ratingsSd: 'pace',
      spread: 0,
      from: { kind: 'ratingsSd', field: 'pace', note: "the ratings' spread: the grid's population standard deviation of `pace` in the ratings file of the game version (math §4), game-stated" },
    },
    kind: 3,
    between: false,
    teaches: [],
    conditions: [],
  },
];

export const RATINGS_NEUTRAL: NeutralValues = Object.fromEntries(
  [...RATING_NAMES.map((name) => `ratings.${name}`), 'ratings.paceRef', 'ratings.paceSd'].map((key) => [key, { gameStated: true, note: 'a game input, never learned: kept as the game states it' }]),
);
