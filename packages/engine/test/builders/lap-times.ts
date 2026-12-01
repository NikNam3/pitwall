// Lap times for scripted laps (SIMLAPS2): the lap time a scenario reports for a lap is the time its frames span on the
// race clock, as the game's would be for a lap the feed saw driven.

/**
 * The car's last lap time on each frame, as the frames span it: `laps[i]` is the car's lap number on frame `i`, the frames
 * `stepMs` apart. On a frame the lap number changes, the lap that ended there spans the frames from its first one (frame
 * 0, or the frame its lap number began on) up to this one; until the first change the time is `before`.
 */
export const spannedLapTimes = (laps: readonly number[], stepMs: number, before = 0): number[] => {
  let start = 0;
  let last = before;
  return laps.map((lap, i) => {
    if (i > 0 && lap !== laps[i - 1]) {
      last = (i - start) * stepMs;
      start = i;
    }
    return last;
  });
};
