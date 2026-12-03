import type { ActualCompound, VisualCompound } from '@pitwall/domain/compounds';
import type { SessionTime } from '@pitwall/domain/ids';
import type { Known } from '@pitwall/domain/known';
import type { LapRecord } from '@pitwall/domain/records';
import type { Kg, Metres, Ms } from '@pitwall/domain/units';
import type { LapMark } from './lap-boundary.ts';

/** The lap a car is on, collected until the lap completes and becomes a `LapRecord`. */
export type LapCursor = LapMark & {
  startedAt: SessionTime;
  fuelAtStartKg: Known<Kg>;
  tyreAgeAtStart: number;
  scMs: Ms;
  vscMs: Ms;
  sector1Ms: Ms;
  sector2Ms: Ms;
  invalid: boolean;
  lastSeenAt: SessionTime;
  /** The car's lap distance on the lap's newest LapData frame: a fall on the same lap number is a crossing of the line. */
  lapDistanceM: Metres;
  trackedMs: Ms;
  actualCompound: ActualCompound;
  visualCompound: VisualCompound;
  /** The engine saw the lap from its start; false when it joined the car mid-lap, so ranges and fuel at start would cover part of it only. */
  fromStart: boolean;
  /**
   * Rule B (`MIN_SEEN_SHARE_OF_LAP` in `laps.ts`) judges the lap: seen from its start, or begun on a lap-number jump's
   * frame (which the feed saw, though a feed outage may land it mid-lap, so its start readings stay unknown).
   */
  judged: boolean;
  /** The AI drove some frame of the lap (its car-driver span `ai`): online, its fuel is judged (`lap-fuel.ts`). */
  aiDriven: boolean;
  /** Wear and ERS store from the frame that starts the lap; `unknown('notReceived')` when the engine joined the lap after its start. */
  wearAtStartPct: LapRecord['wearAtStartPct'];
  ersStoreAtStartJ: LapRecord['ersStoreAtStartJ'];
  /** Per band channel (the order of `CHANNELS` in `lap-samples.ts`): lowest and highest value of the lap's frames; min above max = none seen. */
  channelMin: number[];
  channelMax: number[];
  /** Per corner (the order of `CORNER_NAMES`): the sum and count of the lap's known carcass temperatures, for its mean. */
  carcassSumC: number[];
  carcassCount: number[];
  /** The last in-lap ERS totals (the game resets them at the line); `undefined` = none seen. */
  ersDeployedJ: number | undefined;
  ersHarvestedJ: number | undefined;
};
