// F12-1 (C3, ruling R37): `difficultyBands` can come from the user's `config.json`, so a malformed spec is an expected
// problem, not a bug: the calculator falls back to the config's default bands and never throws. (The priors aggregate
// it also covered is gone with the unit's prior path, simulator switch Task H.)
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceInteractionCalculator } from '../../src/race-interaction/calculator.ts';
import { RACE_INTERACTION_CONFIG } from '../../src/race-interaction/index.ts';
import { guardedQuick } from '../situated.ts';
import { laps, raceView, scene, type Scene } from './scene.ts';

const calc = guardedQuick(raceInteractionCalculator);
const KEY = RACE_INTERACTION_CONFIG.key;
const MALFORMED = ['0-79;80', '', 'a-b'] as const;

/** A config record whose `difficultyBands` is `spec`. */
const configWith = (spec: string): EngineView['config'] => ({ [KEY]: { ...RACE_INTERACTION_CONFIG.defaults, difficultyBands: spec } });

/** Car 1 starts 0.4 s behind car 0 and gains 0.1 s a lap. */
const CHASE: Scene = scene([
  { car: 0, startAt: 0, lapTimes: laps(8, 90_000) },
  { car: 1, startAt: 400, lapTimes: laps(8, 89_900) },
]);

describe('race-interaction survives a malformed difficultyBands (F12-1, C3)', () => {
  it.each(MALFORMED)('a malformed difficultyBands (%j) gives the default bands, no throw: the calculator', (spec) => {
    const expected = calc.compute(raceView(CHASE));
    expect(expected.bands.map(({ fromDifficulty, toDifficulty }) => [fromDifficulty, toDifficulty])).toEqual([
      [0, 79],
      [80, 110],
    ]);
    const out = calc.compute({ ...raceView(CHASE), config: configWith(spec) });
    expect(out).toEqual(expected);
  });
});
