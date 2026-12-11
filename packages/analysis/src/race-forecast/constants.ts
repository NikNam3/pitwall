// `race-forecast`'s constants (SP4.3a spec 6.3). A simulator has no view and so no `config.ts` (C47 binds calculators
// and analyses); these are the model's fixed terms, each with its source.

/** A passing car comes out this far ahead of the car it passed. */
export const PASS_MARGIN_MS = 1;
/** Plain mode: a held car passes once its summed hazard reaches ln 2, the median pass time (research 13 §10, new 13). */
export const MEDIAN_PASS_HAZARD = Math.LN2;
/**
 * Plain mode: a held car passes only when its pace advantage exceeds this. A plain forecast is the distribution's
 * mode, not a draw, so a pass it predicts must be likelier than not; the U9 Q3 C position diagnosis (2026-11-12) found
 * plain passes at smaller advantages less than 50 % right (Spa 41 %, Texas 28 %, China 2/11, Zandvoort 0/9). The
 * drawn (Monte Carlo) branch has no such floor.
 */
export const PLAIN_PASS_MIN_ADVANTAGE_MS = 1_500;
