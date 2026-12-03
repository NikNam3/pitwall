// The mistake detector's output (F6), read by Plan 2's E16 and E18: per car the mini-sectors it lost time in, by cause. JSON-safe.
import type { FrameNumber } from './facts.ts';
import type { CarId, SessionTime } from './ids.ts';
import type { Ms } from './units.ts';

export const LOSS_KINDS = ['own', 'contact', 'traffic', 'neutralised'] as const;
export type MiniSectorLoss = { carId: CarId; lap: number; segment: number; at: SessionTime; frame: FrameNumber; lossMs: Ms; kind: (typeof LOSS_KINDS)[number]; big: boolean };
/**
 * F6's summary of one car's lap (F6SUM), over the lap's entries (`MistakesOutput.byCar`) as its output gives them:
 * `ownLossMs` the sum of its `own`, non-big losses; `allOwn` whether it has an entry for every mini-sector, each `own`
 * and none big (the rule by which E18 counts a lap); `firstFrame`, `lastFrame` the frames of its first and last entry.
 */
export type LapLossSummary = { lap: number; ownLossMs: Ms; allOwn: boolean; firstFrame: FrameNumber; lastFrame: FrameNumber };

/** `lapSummaries`: per car as `byCar`, one per lap with an entry, ascending by lap (F6SUM). */
export type MistakesOutput = { byCar: MiniSectorLoss[][]; referenceLaps: number[]; lapSummaries: LapLossSummary[][] };
