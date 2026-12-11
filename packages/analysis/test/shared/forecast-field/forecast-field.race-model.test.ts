// The starting point's race model (simulator switch Task D; math §12; R90, R92, R93; reviews A5, A8, A19, B3, B8, N6;
// contract C3, C39, C43, C50, C51, C62c): `buildStartingPoint` fills `roles` (`rolesOf`), `points` (`pointValuesOf`,
// the refined outputs' `live` in a race), `context` (usable lives through `usableLifeOf`, corner shares through
// `cornerShareOf`, slots from `gridSlotsOf`, the wet values from `wetParamsOf`, the limit `tyre-model`'s), `model`
// (`raceModelOf(modelValuesOf(points), roles, context)`, the one builder, C43) and `profileDraws` (`chainedInput` over
// `MODEL_ESTIMATORS`). The generated race carries the empty run snapshot (`withDeclaredProfiles`, R92); the refined
// outputs are the as-of calculators' on it (`REFINED_AS_OF`). Behaviour only: no value of today's output is pinned.
//
// Ported here (C82): the tests of forecast-field's config keys the switch retires (Task Y deletes them: the cold-tyre
// terms, the SC and VSC factors, the dry compound offsets, the grid gap per place): what they set is now a model value
// the roles name, so overriding the old keys leaves the model as it is.
import { carId, NOISE_COMPOUNDS, unknown, type CarId, type NoiseCompound, type StartingPoint } from '@pitwall/domain';
import { asOfNow, runAsOf, type AsOfView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { MODEL_ESTIMATORS, modelValuesOf, pointValuesOf, rolesOf } from '../../../src/shared/model-values/index.ts';
import { chainedInput } from '../../../src/shared/chained-draw/index.ts';
import { buildStartingPoint, FORECAST_UNITS } from '../../../src/shared/forecast-field/index.ts';
import { wetParamsOf } from '../../../src/shared/forecast-field/wet-params.ts';
import { raceModelOf } from '../../../src/shared/race-model/index.ts';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { TRACK_WETNESS } from '../../../src/track-wetness/index.ts';
import { cornerShareOf, usableLifeOf } from '../../../src/tyre-model/from-profiles.ts';
import { TYRE_MODEL, TYRE_MODEL_CONFIG } from '../../../src/tyre-model/index.ts';
import type { TrackWetness, TyreModelOutput } from '@pitwall/domain';
import { WEEKEND_PACE } from '../../../src/weekend-pace/index.ts';
import { generated, materialised, PARAMS, plainNoise, plainWeekendPace, upstreamOf } from './support.ts';

const HUMANS = [6, 7];
const g = generated();

/** A known value, or the test fails with its reason. */
function valueOf<T>(k: { known: true; value: T } | { known: false; reason: string }, what: string): T {
  if (!k.known) throw new Error(`${what}: unknown (${k.reason})`);
  return k.value;
}

/** The view after the first frame of the leader's lap `lap`, as a plain as-of view with `over` on top. */
const viewAtLap = (lap: number, over: Partial<AsOfView> = {}): AsOfView => materialised(asOfNow(g.viewAt(g.race.framesOfLap(lap)[0]!)), over);

/** The build on `view` with its upstream outputs, and the view the builder reads them through (its `outputs` the upstream's). */
function build(view: AsOfView): { sp: StartingPoint; withOutputs: AsOfView } {
  // on the grid the old pace field reads weekend-pace (kept until Task Y): a plain one for every car
  const outputs = new Map([...upstreamOf(view, plainNoise(PARAMS.cars, HUMANS, view.at)), [WEEKEND_PACE, plainWeekendPace(PARAMS.cars)]]);
  const sp = valueOf(buildStartingPoint(view, outputs), `the starting point at ${view.at}`);
  return { sp, withOutputs: { ...view, outputs } };
}

describe("the starting point's race model (simulator switch Task D)", () => {
  // mid race (lap 6, every car on its start set) and on the grid (the leader's lap 1)
  for (const lap of [6, 1]) {
    it(`lap ${lap}: the model equals raceModelOf on its points; roles, points and the draw's inputs are the as-of view's`, () => {
      const { sp, withOutputs } = build(viewAtLap(lap));
      const roles = valueOf(rolesOf(withOutputs), 'roles');
      expect(sp.roles, 'the roles (C62c)').toEqual(roles);
      // a race reads the refined outputs' live values (review A5)
      expect(sp.points, 'the point values').toEqual(valueOf(pointValuesOf(withOutputs, roles, 'live'), 'points'));
      expect(sp.context, 'the build context').toBeDefined();
      expect(sp.model, 'the point model (C43: the one builder)').toEqual(valueOf(raceModelOf(modelValuesOf(sp.points!), sp.roles!, sp.context!), 'the model'));
      expect(sp.profileDraws, "the draw's inputs (math §12)").toEqual(valueOf(chainedInput(withOutputs, MODEL_ESTIMATORS, 'live'), 'the chained input'));
      // plain (C50, C51): the job's worker gets them as they are
      expect(structuredClone({ model: sp.model, points: sp.points, roles: sp.roles, context: sp.context })).toEqual({ model: sp.model, points: sp.points, roles: sp.roles, context: sp.context });
      // every running car has a model (review focus 1: never-learned profiles read their parents, nothing unknown)
      for (let k = 0; k < sp.cars; k++) if (sp.retired[k] === 0) expect(sp.model!.cars[k], `car ${k}: its model`).not.toBeNull();
    });
  }

  it('the context: the race laps, the wet values (wetParamsOf), the limit (tyre-model), the usable lives (usableLifeOf), the corner shares (cornerShareOf)', () => {
    const view = viewAtLap(6);
    const { sp, withOutputs } = build(view);
    const ctx = sp.context!;
    expect(ctx.lapsTotal).toBe(sp.lapsTotal);
    expect(ctx.wet, 'the one owner of the wet values (R92)').toEqual(wetParamsOf(view));
    expect(ctx.limitPct, "tyre-model's limit (review B8)").toBe(TYRE_MODEL_CONFIG.read(view).limitPct);
    // a compound's usable life is the game's, from any car's sets of it (used ones included); none where no car has one
    for (const c of NOISE_COMPOUNDS) {
      const lives = Array.from({ length: sp.cars }, (_, k) => usableLifeOf(withOutputs, carId(k), c)).flatMap((l) => (l.known ? [l.value] : []));
      if (lives.length === 0) expect(ctx.usableLifeLaps[c], `${c}: no car has a set`).toBeNull();
      else expect(lives, `${c}: one of the cars' usable lives`).toContain(ctx.usableLifeLaps[c]);
    }
    // per car its corner shares per compound (R90, user A19 b)
    for (let k = 0; k < sp.cars; k++) expect(ctx.cornerShare[k], `car ${k}: corner shares`).toEqual(cornerShareOf(withOutputs, carId(k)));
  });

  it('the old config keys no longer act: the cold-tyre terms, SC and VSC factors, dry compound offsets and grid gap move nothing of the model (Task Y deletes them)', () => {
    const base = build(viewAtLap(6)).sp;
    const retired = {
      coldTyreLap1Ms: 9_999,
      coldTyreLap2Ms: 9_999,
      coldTyreWetFactor: 9,
      scPaceFactor: 3,
      scWearFactor: 3,
      scFuelFactor: 3,
      vscPaceFactor: 3,
      vscWearFactor: 3,
      vscFuelFactor: 3,
      defaultSoftOffsetMs: -9_999,
      defaultHardOffsetMs: 9_999,
      gridGapMsPerPlace: 9_999,
    };
    const view = viewAtLap(6);
    const moved = build({ ...view, config: { ...view.config, 'forecast-field': retired } }).sp;
    expect(moved.model).toEqual(base.model);
    expect(moved.points).toEqual(base.points);
  });

  it('a planted refined value reaches the model: the points are the refined outputs the builder is given, not recomputed', () => {
    const view = viewAtLap(6);
    const outputs = new Map(upstreamOf(view, plainNoise(PARAMS.cars, HUMANS, view.at)));
    const withOutputs = { ...view, outputs };
    const roles = valueOf(rolesOf(withOutputs), 'roles');
    const before = valueOf(pointValuesOf(withOutputs, roles, 'live'), 'points');
    // every refined value of the medium's tyre profile moved by 1 %: the points and so the model follow
    const medium = roles.tyres.medium!;
    for (const [id, out] of outputs) {
      if (!id.startsWith('refined:')) continue;
      const o = out as { known: boolean; value?: { live: Record<string, Record<string, { value: { known: boolean; value?: number } }>> } };
      if (!o.known || o.value!.live[medium] === undefined) continue;
      const live = { ...o.value!.live, [medium]: Object.fromEntries(Object.entries(o.value!.live[medium]!).map(([key, v]) => [key, v.value.known ? { ...v, value: { ...v.value, value: v.value.value! * 1.01 } } : v])) };
      outputs.set(id, { ...o, value: { ...o.value!, live } });
    }
    const sp = valueOf(buildStartingPoint(view, outputs), 'the starting point');
    const after = valueOf(pointValuesOf({ ...view, outputs }, roles, 'live'), 'points');
    expect(after).not.toEqual(before);
    expect(sp.points).toEqual(after);
    expect(sp.model).toEqual(valueOf(raceModelOf(modelValuesOf(after), roles, sp.context!), 'the model'));
  });

  it('without profiles (no run snapshot) the starting point is unknown, never a model of zeros (C3)', () => {
    const view = viewAtLap(6, { profiles: unknown('notApplicable') });
    const sp = buildStartingPoint(view, upstreamOf(view, plainNoise(PARAMS.cars, HUMANS, view.at)));
    expect(sp.known).toBe(false);
  });
});

describe("FORECAST_UNITS on a view with declared profiles (review B3)", () => {
  it("runs the refined calculators before the units that read them; tyre-model's and track-wetness's as-of outputs are known", () => {
    const ids = FORECAST_UNITS.map((u) => u.id);
    for (const u of REFINED_AS_OF) expect(ids, u.id).toContain(u.id);
    const view = viewAtLap(6);
    const outputs = runAsOf(FORECAST_UNITS, { ...view, outputs: new Map() });
    for (const u of REFINED_AS_OF) expect(outputs.has(u.id), `${u.id} as of the view`).toBe(true);
    const tyreModel = outputs.get(TYRE_MODEL) as TyreModelOutput;
    for (let k = 0; k < PARAMS.cars; k++) {
      const car = tyreModel[k as CarId];
      expect(car, `car ${k}: tyre-model's entry`).toBeDefined();
      const fitted = car!.fittedCompound ?? unknown('notReceived');
      expect(fitted.known, `car ${k}: its fitted compound`).toBe(true);
      const c: NoiseCompound = fitted.known ? fitted.value : 'medium';
      expect(car!.compounds[c].lapsToLimit.known, `car ${k} ${c}: laps to the limit`).toBe(true);
    }
    const wetness = outputs.get(TRACK_WETNESS) as TrackWetness;
    expect(wetness.state.known, "track-wetness's state").toBe(true);
  });
});
