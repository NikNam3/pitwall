// An AI-driven lap's fuel, online and offline (contract C3, C10, C11, C47, C90; AIFUEL round 2, user decision
// 2026-12-02, option a; OFFAIFUEL, user decision 2026-12-03, option a). Online, the game's Car Status fuel of an AI car
// is its tank on some feeds and not on others, per feed and per car; no per-reading threshold tells them apart, a
// per-lap judgement does. So the laps recorder keeps every AI-driven lap's fuel at start and end only if the lap is
// plausible, in a networked session and an offline one alike. Human-driven laps keep theirs as received.
import type { Known } from '@pitwall/domain/known';
import type { LapRecord } from '@pitwall/domain/records';
import type { Kg } from '@pitwall/domain/units';
import { unknown } from '../util/hot-domain.ts';

// The thresholds come from two scans. 2026-12-02 (AIFUEL round 2, every online feed of `check-data/recordings/` and two
// offline controls): with them the 8 good online feeds keep 99.2-100 % of their AI laps known and no lap the per-lap
// plausibility scan found implausible stays known; offline AI racing laps burn 1.45-1.96 kg each (sd ~0.03 kg).
// 2026-12-03 (OFFAIFUEL, every offline session of the stored database, 4876 AI laps): in the feeds the plausibility scan
// rates at least 99 % plausible the rule withholds no lap, and it keeps no lap that scan found implausible.

/** The largest burn of any lap, kg: a lap burning more is not the car's tank. */
export const MAX_LAP_BURN_KG = 3.0;
/** The smallest burn of a racing lap (neither in lap nor out lap, no SC or VSC share), kg. */
export const MIN_RACING_LAP_BURN_KG = 1.0;
/** How far a race lap's start may lie from the previous recorded lap's end of the same car, kg. */
export const CHAIN_TOLERANCE_KG = 0.1;

/** The fuel at the end of the car's newest provisional lap, as received (the recorder's own open state, C10). */
export type LapEndFuel = { lap: number; kg: Kg | undefined };

/** What the judgement reads besides the lap: whether the session is a race, the previous lap's end. */
export type LapFuelContext = {
  race: boolean;
  previous: LapEndFuel | undefined;
};

type LapFuel = Pick<LapRecord, 'lapNumber' | 'fuelAtStartKg' | 'fuelAtEndKg' | 'inLap' | 'outLap' | 'scShare' | 'vscShare'>;

const plausible = (lap: LapFuel, ctx: LapFuelContext): boolean => {
  const { fuelAtStartKg: start, fuelAtEndKg: end } = lap;
  if (!start.known || !end.known) return false;
  const burn = start.value - end.value;
  if (burn < 0 || burn > MAX_LAP_BURN_KG) return false;
  const racing = !lap.inLap && !lap.outLap && lap.scShare === 0 && lap.vscShare === 0;
  if (racing && burn < MIN_RACING_LAP_BURN_KG) return false;
  const { previous } = ctx;
  if (ctx.race && previous?.lap === lap.lapNumber - 1 && previous.kg !== undefined) {
    if (Math.abs(start.value - previous.kg) > CHAIN_TOLERANCE_KG) return false;
  }
  return true;
};

/** A reading withheld: a known one becomes `notReceived`, an unknown one keeps its own reason. */
const withhold = (reading: Known<Kg>): Known<Kg> => (reading.known ? unknown('notReceived') : reading);

/**
 * The AI-driven lap's fuel at start and end: as received if the lap is plausible, else both withheld. Plausible: start and end known, start >= end, start - end at most `MAX_LAP_BURN_KG`; a racing lap burns at
 * least `MIN_RACING_LAP_BURN_KG`; in a race, the lap starts within `CHAIN_TOLERANCE_KG` of the previous lap's end, where
 * that lap was recorded.
 */
export const judgedLapFuel = (lap: LapFuel, ctx: LapFuelContext): Pick<LapRecord, 'fuelAtStartKg' | 'fuelAtEndKg'> => {
  if (plausible(lap, ctx)) return { fuelAtStartKg: lap.fuelAtStartKg, fuelAtEndKg: lap.fuelAtEndKg };
  return { fuelAtStartKg: withhold(lap.fuelAtStartKg), fuelAtEndKg: withhold(lap.fuelAtEndKg) };
};

/** The lap's end as received, for the next lap's chain. */
export const lapEndFuel = (lap: number, end: Known<Kg>): LapEndFuel => ({ lap, kg: end.known ? end.value : undefined });
