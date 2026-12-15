// `tyre-pace`'s observe speed target (simulator switch IMR; math §8.1, R18; the user's ruling 2026-12-14, option a):
// every `observe` sensitivity is the secant of its value over the read's own spread, the race's fit again at each
// read's two points; `observe` runs live in refinement (`shared/refine`, quick, main thread), so the shifted fits start
// from the base fit's solution and share what they can with it. Target: on the race statistic of `checkEstimator`'s
// first draw (seed 1, as `estimators.test.ts` builds it), the best of 5 `observe` calls (after one warm-up) of each
// estimator with read sensitivities is at most 3 × the best of 5 of the base fit alone (the fit `observe` calls, at the
// values read, no sensitivity), measured in the same run: relative, so the machine does not matter. The base fit is
// named here as an implementation detail: `fitNoise` (field-lap-noise, driver-lap-noise) and `fitScales` (loss-scale),
// with the reads `observe` hands them. The timer is in this test only.
import type { EntryKey, ProfileId } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { TYRE_PACE_ESTIMATORS } from '../../src/index.ts';
import type { LossCurveMs } from '../../src/shared/lap-formula/index.ts';
import { numberOf } from '../../src/tyre-pace/common.ts';
import { driverLapNoiseMs } from '../../src/tyre-pace/lap-noise.ts';
import { fitNoise } from '../../src/tyre-pace/noise-fit.ts';
import { fitScales, type RaceStat } from '../../src/tyre-pace/race-fit.ts';
import { CTX, CURVE_KEYS, FUEL_EFFECT, IDS, pick, simulateNoise, simulateScale, valuesFor } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const PASSES = 5;
/** At most 3 × the base fit's time (the user's ruling 2026-12-14). */
const RATIO = 3;

/** `checkEstimator`'s first draw: `simulate(createRng(seed × 7919 + 0))`, seed 1 (its default, as estimators.test.ts runs it). */
const FIRST_DRAW_SEED = 7919;

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** A compound's learned curve as the fit reads it (its seven knots), null where a knot is missing. */
const curveOf =
  (read: ReadValue) =>
  (tyre: ProfileId): LossCurveMs | null => {
    const ys = CURVE_KEYS.map((k) => numberOf(read(tyre, k)));
    return ys.every((y): y is number => y !== undefined) ? (ys as unknown as LossCurveMs) : null;
  };

/** The base fit of each race of `stat`, at the values `read` (what `observe` fits once, before any sensitivity). */
const BASE_FIT: Readonly<Record<string, (stat: RaceStat, read: ReadValue) => void>> = {
  [IDS.fieldLapNoise]: (stat, read) => {
    for (const race of stat) fitNoise(race, curveOf(read));
  },
  [IDS.driverLapNoise]: (stat, read) => {
    for (const race of stat) fitNoise(race, curveOf(read));
  },
  [IDS.lossScale]: (stat, read) => {
    for (const race of stat) {
      const gammaKey: EntryKey = race.raceLength === 'unknown' ? FUEL_EFFECT : `${FUEL_EFFECT}#${race.raceLength}`;
      fitScales(race, { curve: curveOf(read), sigma: (driver) => driverLapNoiseMs(read, race.track, driver) ?? null, gamma: numberOf(read(race.track, gammaKey)) ?? 0, gammaKey });
    }
  },
};

const SIMULATE: Readonly<Record<string, (rng: ReturnType<typeof createRng>) => { sessions: readonly DeepReadonly<SessionSlice>[] }>> = {
  [IDS.fieldLapNoise]: simulateNoise(IDS.fieldLapNoise),
  [IDS.driverLapNoise]: simulateNoise(IDS.driverLapNoise),
  [IDS.lossScale]: simulateScale,
};

/** The calls of `run` one timed pass makes: doubled until a pass of the base takes at least 5 ms (short passes flake). */
const batchFor = (run: () => void): number => {
  let n = 1;
  for (;;) {
    const start = performance.now();
    for (let k = 0; k < n; k++) run();
    if (performance.now() - start >= 5 || n >= 1 << 16) return n;
    n *= 2;
  }
};

/** The best of `PASSES` timed passes of `n` calls of `run`, after one warm-up call: the time of one call. */
const best = (run: () => void, n = 1): number => {
  run();
  let min = Infinity;
  for (let k = 0; k < PASSES; k++) {
    const start = performance.now();
    for (let j = 0; j < n; j++) run();
    min = Math.min(min, (performance.now() - start) / n);
  }
  return min;
};

describe('tyre-pace observe budget: refit secants at most 3 × the base fit (math §8.1, R18; ruling 2026-12-14 a)', () => {
  for (const id of [IDS.fieldLapNoise, IDS.driverLapNoise, IDS.lossScale]) {
    it(`budget: ${id}'s observe on the first draw's race, at most ${RATIO} × its base fit`, () => {
      const e: AnyEstimator = pick(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[], id);
      const simulate = SIMULATE[id] as (typeof SIMULATE)[string];
      const slice = simulate(createRng(FIRST_DRAW_SEED)).sessions[0] as DeepReadonly<SessionSlice>;
      const stat = e.measure(slice, CTX) as RaceStat;
      const read = lookup(valuesFor(id));
      // the race is one the fit takes, and its observation reads values: the target times real secants
      expect(stat.length).toBeGreaterThan(0);
      const obs = Object.values(e.observe(stat, read, CTX).values);
      expect(obs.some((o) => o.kind === 'normal' && Object.keys(o.sensitivities).length > 0)).toBe(true);

      const fit = BASE_FIT[id] as (typeof BASE_FIT)[string];
      const n = batchFor(() => fit(stat, read));
      const baseMs = best(() => fit(stat, read), n);
      const observeMs = best(() => e.observe(stat, read, CTX), n);
      console.info(`[tyre-pace observe budget] ${id}: observe ${observeMs.toFixed(2)} ms, base fit ${baseMs.toFixed(2)} ms, ratio ${(observeMs / baseMs).toFixed(2)} (target ≤ ${RATIO})`);
      expect(observeMs).toBeLessThanOrEqual(RATIO * baseMs);
    }, 300_000);
  }
});
