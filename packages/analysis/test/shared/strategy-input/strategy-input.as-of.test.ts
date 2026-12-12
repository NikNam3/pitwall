// The starting point's units as of the strategy input's view (simulator switch Task D; review B3; C39, C41, C43): on a
// view with declared profiles (`withDeclaredProfiles`, R92) the units `forecast-field` runs inside the input
// (`FORECAST_UNITS`, through `runAsOf`) give `tyre-model`'s and `track-wetness`'s as-of outputs known: the refined
// outputs they read are in the as-of view (seeded from the live view or run as of it, Task Q), never missing.
//
// How the test reads it (the test agent's decision): every `runAsOf` call is recorded through the engine readers'
// module with the real `runAsOf` running; the call whose units are `FORECAST_UNITS` is the input's.
import { NOISE_COMPOUNDS, type CarId, type NoiseCompound, type TrackWetness, type TyreModelOutput } from '@pitwall/domain';
import type * as readers from '@pitwall/engine/readers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FORECAST_UNITS } from '../../../src/shared/forecast-field/index.ts';
import { strategyInputFrom } from '../../../src/shared/strategy-input/index.ts';
import { TRACK_WETNESS } from '../../../src/track-wetness/index.ts';
import { TYRE_MODEL } from '../../../src/tyre-model/index.ts';
import { RACE, viewAt } from '../../strategy/support.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { SNAPSHOT_LAP } from './former.ts';

const rec = vi.hoisted(() => ({ calls: [] as { units: readonly unknown[]; out: ReadonlyMap<string, unknown> }[] }));

vi.mock('@pitwall/engine/readers', async (importOriginal) => {
  const real = await importOriginal<typeof readers>();
  return {
    ...real,
    runAsOf: (...args: Parameters<typeof real.runAsOf>) => {
      const out = real.runAsOf(...args);
      rec.calls.push({ units: args[0], out });
      return out;
    },
  };
});

beforeEach(() => {
  rec.calls = [];
});

describe('startOf on a view with declared profiles (review B3)', () => {
  it("tyre-model's and track-wetness's as-of outputs are known: our cars' fitted compound and its laps to the limit, the track's wetness state", () => {
    const view = withDeclaredProfiles(viewAt(RACE(), SNAPSHOT_LAP));
    const input = strategyInputFrom(view);
    expect(input.start.known, input.start.known ? '' : input.start.reason).toBe(true);
    const call = rec.calls.find((c) => c.units === FORECAST_UNITS);
    expect(call, 'the input runs FORECAST_UNITS as of its view').toBeDefined();
    const tyreModel = call!.out.get(TYRE_MODEL) as TyreModelOutput | undefined;
    expect(tyreModel, "tyre-model's as-of output").toBeDefined();
    // our cars, whose sets the view shows (a rival's sets are hidden here: its fitted compound comes from its laps)
    expect(input.ourCars.length).toBeGreaterThan(0);
    for (const k of input.ourCars) {
      const car = tyreModel![k as CarId];
      expect(car, `car ${k}: tyre-model's entry`).toBeDefined();
      const fitted = car!.fittedCompound;
      expect(fitted?.known, `car ${k}: its fitted compound`).toBe(true);
      const c: NoiseCompound = fitted?.known === true ? fitted.value : NOISE_COMPOUNDS[0]!;
      expect(car!.compounds[c].lapsToLimit.known, `car ${k} ${c}: laps to the limit`).toBe(true);
    }
    const wetness = call!.out.get(TRACK_WETNESS) as TrackWetness | undefined;
    expect(wetness, "track-wetness's as-of output").toBeDefined();
    expect(wetness!.state.known, "track-wetness's state").toBe(true);
  });
});
