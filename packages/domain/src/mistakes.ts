// The mistake detector's output (F6), read by Plan 2's E16 and E18: per car the mini-sectors it lost time in, by cause. JSON-safe.
import type { FrameNumber } from './facts.ts';
import type { CarId, SessionTime } from './ids.ts';
import type { Ms } from './units.ts';

export const LOSS_KINDS = ['own', 'contact', 'traffic', 'neutralised'] as const;
export type MiniSectorLoss = { carId: CarId; lap: number; segment: number; at: SessionTime; frame: FrameNumber; lossMs: Ms; kind: (typeof LOSS_KINDS)[number]; big: boolean };
export type MistakesOutput = { byCar: MiniSectorLoss[][]; referenceLaps: number[] };
