// `ratings`' entries (race model, Plan 1 F8): the game's driver ratings as entries of every driver profile (math §5.1),
// declared from the ratings file of the game version (C62b), never learned: estimator `ratings.game-stated` returns
// the profile value. A driver the file does not rate (a person, a new AI driver) reads `unknown('notApplicable')` (C3).
// Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import type { EntryDeclaration } from '@pitwall/domain';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const RATING_NAMES = ['overall', 'pace', 'awareness', 'experience', 'racecraft'] as const;

export const RATINGS_ENTRIES: readonly EntryDeclaration[] = RATING_NAMES.map(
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
    levels: { round: false, session: false, between: false },
    teaches: [],
    conditions: [],
  }),
);

export const RATINGS_NEUTRAL: NeutralValues = Object.fromEntries(
  RATING_NAMES.map((name) => [`ratings.${name}`, { gameStated: true, note: 'a game input, never learned: kept as the game states it' }]),
);
