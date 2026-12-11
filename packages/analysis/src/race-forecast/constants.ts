// `race-forecast`'s constants (SP4.3a spec 6.3). A simulator has no view and so no `config.ts` (C47 binds calculators
// and analyses); these are the model's fixed terms, each with its source.

/**
 * A human's stop is this much shorter than an AI car's, stationary time (research 12 §5, research 13). Read only by the
 * old stop cost (`stopCostOfLoss`) its last readers (`rejoin`, the DP) still call until they read `stop-cost` (simulator
 * switch Tasks E and F); the simulator's stops are the race model's (R87).
 */
export const HUMAN_STOP_SAVING_MS = 500;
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
