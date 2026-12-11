// `race-interaction` as of a frame (SP4.3a spec 5.4, 6.1): a pure function of the `AsOfView`.
//  - A pair's pass curve is the profiles' (`passCurveFromProfiles`, math §2.8; simulator switch Task H, R92): the unit
//    keeps no curve of its own, no calibration prior and no per-race refit. Every band's curve is the config's default
//    curve with the default source; the session's band (its AI difficulty) counts this race's following episodes and
//    their passes.
//  - The DRS pass factor and straight gain, the minimum gap and dirty air are the config's (R92); the O14 values too,
//    until the pooled fit's check (Task 13), and `notApplicable` in practice and `none` (the `weekend-phase` row, C14).
//  - Qualifying's row (the planning view, C62d): the defaults, no lap holds an episode.
import { known, unknown, type Known, type RaceInteraction } from '@pitwall/domain';
import type { AsOfView } from '@pitwall/engine/readers';
import { DRIVER_NOISE_CONFIG } from '../driver-noise/config.ts';
import { RACE_INTERACTION_BEHAVIOUR, type RaceInteractionEffect } from './behaviour.ts';
import { bandIndexOf, configOf, DEFAULT_SOURCE, defaultCurve, parseBands } from './bands.ts';
import { episodesOf } from './episodes.ts';

/** The weekend phase's row; a pending phase reads as the race's grid (C14). */
const phaseRow = (view: AsOfView): RaceInteractionEffect => {
  const kind = view.situation.weekendPhase.kind;
  return (kind === 'pending' ? undefined : RACE_INTERACTION_BEHAVIOUR['weekend-phase']?.[kind]) ?? {};
};

/** The session's AI difficulty, from the as-of view's fixed session values. */
const difficultyOf = (view: AsOfView): Known<number> => view.fixed.aiDifficulty;

/** The bands with the config's curve, DRS, the following gap and the O14 values, as of `view`'s frame. */
export function raceInteractionAsOf(view: AsOfView): RaceInteraction {
  const config = configOf(view.config);
  const bands = parseBands(config.difficultyBands);
  const row = phaseRow(view);
  const applicable = row.notApplicable !== true;
  let band: Known<number> = unknown('notApplicable');
  if (applicable) {
    const difficulty = difficultyOf(view);
    const index = difficulty.known ? bandIndexOf(bands, difficulty.value) : -1;
    band = !difficulty.known ? difficulty : index < 0 ? unknown('notApplicable') : known(index, difficulty.at);
  }
  const freeAirGapMs = DRIVER_NOISE_CONFIG.read(view).freeAirGapMs;
  // a weekend phase whose every lap is excluded (qualifying) holds no episode
  const episodes = band.known && view.track.known && row.excludesLap !== true ? episodesOf({ history: view.history, situation: view.situation }, view.track.value, config, freeAirGapMs) : [];
  const passes = episodes.reduce((n, e) => n + e.zones.filter((z) => z.passed).length, 0);
  const curve = defaultCurve(config);

  return {
    bands: bands.map((range, i) => {
      const session = band.known && band.value === i;
      return { ...range, curve, source: DEFAULT_SOURCE, episodes: session ? episodes.length : 0, passes: session ? passes : 0 };
    }),
    band,
    drsPassFactor: config.drsPassFactor,
    drsStraightGainMs: config.drsStraightGainMs,
    minGapMs: config.minGapMs,
    heldLossMsPerLap: applicable ? known(config.heldLossMsPerLap, 0) : unknown('notApplicable'),
    rejoinPushBackMs: applicable ? known(config.rejoinPushBackMs, 0) : unknown('notApplicable'),
    dirtyAirMsPerLap: config.dirtyAirMsPerLap,
  };
}
