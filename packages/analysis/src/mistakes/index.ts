// `mistakes` (F6): per car the mini-sectors it lost time in against its own reference, by cause; a calculator, no
// topic (C42).
export type { MiniSectorLoss, MistakesOutput } from '@pitwall/domain';
export * from './behaviour.ts';
export * from './config.ts';
export { isCleanLap } from './fold.ts';

/**
 * F6's summary of one car's lap (F6SUM), over the lap's entries (`MistakesOutput.byCar`) as `output` gives them:
 * `ownLossMs` the sum of its `own`, non-big losses; `allOwn` whether it has an entry for every mini-sector, each `own`
 * and none big (the rule by which E18 counts a lap); `firstFrame`, `lastFrame` the frames of its first and last entry.
 * Type-only stub of the test phase: requested to move to `domain` beside `MistakesOutput`, which gains
 * `lapSummaries: LapLossSummary[][]` (per car as `byCar`, one per lap with an entry, ascending by lap).
 */
export type LapLossSummary = { lap: number; ownLossMs: number; allOwn: boolean; firstFrame: number; lastFrame: number };

/** The calculator id. */
export const MISTAKES = 'mistakes';
