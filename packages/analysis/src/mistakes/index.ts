// `mistakes` (F6): per car the mini-sectors it lost time in against its own reference, by cause; a calculator, no
// topic (C42).
export type { MiniSectorLoss, MistakesOutput } from '@pitwall/domain';
export * from './behaviour.ts';
export * from './config.ts';
export { isCleanLap } from './fold.ts';

export type { LapLossSummary } from '@pitwall/domain';

/** The calculator id. */
export const MISTAKES = 'mistakes';
