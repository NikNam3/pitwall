// The AI drivers' rating default, its one owner (R60, R70; C43, C62a; B11FIX): an AI driver's push pace
// `driver-pace.offset` defaults to `driver-pace.ratingGuess · (ratings.pace − ratings.paceRef)`. The bridge's declared
// default (`apps/bridge/src/profiles/defaults.ts`) and every estimator subtracting it call this helper; each resolves the
// inputs from what it holds (the ratings file and the declarations; the run snapshot).
import { known, type Known } from '@pitwall/domain';

/**
 * The rating default `betaGuess · (pace − paceRef)` (R60, R70): β_guess (`driver-pace.ratingGuess`), the driver's pace
 * rating (`ratings.pace`) and r_ref (`ratings.paceRef`); any input unknown gives an unknown (C3).
 */
export function aiRatingDefault(betaGuess: Known<number>, pace: Known<number>, paceRef: Known<number>): Known<number> {
  if (!betaGuess.known) return betaGuess;
  if (!pace.known) return pace;
  if (!paceRef.known) return paceRef;
  // a fixed number, as a declared value: `at` 0
  return known(betaGuess.value * (pace.value - paceRef.value), 0);
}
