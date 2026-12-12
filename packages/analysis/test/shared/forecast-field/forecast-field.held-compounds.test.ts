// The compounds of the starting point (simulator switch, group {C, D, T} fix round; review A8; C3, C43, C62c; ported in
// Task TU, the user's ruling 2026-12-12, answer (a)): a compound the race model holds no values for (no tyre role names
// it) is `null` in every car's model; the builder drops nothing for it: our cars' sets are tyre-model's and each rival's
// next-compound odds rival-stops' (holding is the sets' fact; whatever needs the missing values is unknown downstream).
// And a slick a car runs has its tyre role whether or not a set of it is in view: the association names every compound
// a car runs (C62c; the bridge's start association, `withDeclaredProfiles` here), and the car's laps pair its visual
// compound with that actual compound. The generated race (`./support.ts`) with the empty run snapshot.
import { ActualCompound, NOISE_COMPOUNDS, type CarId, type NoiseCompound, type RivalStops, type StartingPoint, type TyreModelOutput } from '@pitwall/domain';
import { asOfNow, type AsOfView, type CalculatorId, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { RIVAL_STOPS } from '../../../src/rival-stops/index.ts';
import { buildStartingPoint } from '../../../src/shared/forecast-field/index.ts';
import { TYRE_MODEL } from '../../../src/tyre-model/id.ts';
import { WEEKEND_PACE } from '../../../src/weekend-pace/index.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { withGameSets } from '../../tyre-model/support.ts';
import { generated, GENERATED_TRACK_ID, materialised, PARAMS, plainNoise, plainWeekendPace, TRACK, upstreamOf } from './support.ts';

const HUMANS = [6, 7];
const g = generated();

/** A known value, or the test fails with its reason. */
function valueOf<T>(k: { known: true; value: T } | { known: false; reason: string }, what: string): T {
  if (!k.known) throw new Error(`${what}: unknown (${k.reason})`);
  return k.value;
}

/**
 * The view after the first frame of the leader's lap `lap`, dressed as `g.viewAt` dresses it (the track's id and file,
 * the game's sets), with `edit` applied to the live cars before the empty run snapshot is taken from them.
 */
function viewAt(lap: number, edit: (cars: EngineView['live']['cars']) => EngineView['live']['cars'] = (cars) => cars): EngineView {
  const v = g.race.viewAt(g.race.framesOfLap(lap)[0]!);
  const dressed = withGameSets({ ...v, live: { ...v.live, session: { ...v.live.session, trackId: GENERATED_TRACK_ID } }, track: TRACK });
  return withDeclaredProfiles({ ...dressed, live: { ...dressed.live, cars: edit(dressed.live.cars) } });
}

/** The upstream outputs of a build on as-of view `view`. */
const outputsOf = (view: AsOfView): ReadonlyMap<CalculatorId, unknown> =>
  new Map([...upstreamOf(view, plainNoise(PARAMS.cars, HUMANS, view.at)), [WEEKEND_PACE, plainWeekendPace(PARAMS.cars)]]);

/** The build on as-of view `view` with its upstream outputs. */
function build(view: AsOfView): StartingPoint {
  return valueOf(buildStartingPoint(view, outputsOf(view)), `the starting point at ${view.at}`);
}

/**
 * `cars` where the player car `player` holds no hard set and every other car's hard sets are C1, a compound no car runs
 * (the generated race's hard set is the C2 its cars run on the medium): the start association names no hard (C62c),
 * while the other cars' sets show one.
 */
const hardUnheld = (cars: EngineView['live']['cars'], player: CarId): EngineView['live']['cars'] =>
  cars.map((c) => {
    if (!c.tyres.sets.known) return c;
    const sets = c.tyres.sets.value.sets.flatMap((s) => (s.visualCompound !== 'hard' ? [s] : c.id === player ? [] : [{ ...s, actualCompound: ActualCompound.C1 }]));
    return { ...c, tyres: { ...c.tyres, sets: { ...c.tyres.sets, value: { ...c.tyres.sets.value, sets } } } };
  }) as EngineView['live']['cars'];

/** Whether car slot `k`'s model holds lap values of `compound`. */
const holds = (sp: StartingPoint, k: number, compound: NoiseCompound): boolean => sp.model?.cars[k]?.lap[compound] != null;

describe('the starting point drops nothing for a compound its race model holds no values of (user ruling 2026-12-12; C3)', () => {
  // Ported in Task TU (the user's ruling 2026-12-12, answer (a)): the deleted rule left such a compound out of our cars'
  // sets and the rivals' odds; now holding a set is the sets' fact (tyre-model's, C43) and the odds are rival-stops',
  // whatever the model holds. Whatever needs the missing values is unknown downstream (`../../strategy/missing-values.test.ts`).
  it("our cars' sets are tyre-model's and the rivals' next-compound odds rival-stops', the hard unheld (no tyre role names it)", () => {
    const now = g.viewAt(g.race.framesOfLap(6)[0]!);
    const player = now.live.playerCar as CarId;
    const view = viewAt(6, (cars) => hardUnheld(cars, player));
    const asOf = materialised(asOfNow(view));
    const outputs = outputsOf(asOf);
    const sp = valueOf(buildStartingPoint(asOf, outputs), 'the starting point');
    // the precondition: no car runs a hard yet and the player holds none, so no tyre role names the hard's compound
    expect(holds(sp, player, 'hard'), 'the precondition: the hard unheld').toBe(false);
    const tyreModel = outputs.get(TYRE_MODEL) as TyreModelOutput;
    const compoundsOf = (sets: readonly { compound: string }[]): string[] => sets.map((s) => s.compound).sort();
    let unheld = 0;
    for (const [car, sets] of Object.entries(sp.sets)) {
      const used = tyreModel[Number(car) as CarId]?.usedSets;
      if (used?.known !== true) continue;
      expect(compoundsOf(sets ?? []), `car ${car}: its sets`).toEqual(compoundsOf(used.value));
      unheld += (sets ?? []).filter((s) => !holds(sp, Number(car), s.compound)).length;
    }
    const stops = outputs.get(RIVAL_STOPS) as RivalStops;
    for (let k = 0; k < sp.cars; k++) {
      const next = stops[k as CarId]?.nextCompound;
      if (next?.known !== true) continue;
      expect(sp.nextOdds[k], `car ${k}: its next-compound odds`).toEqual(next.value);
      unheld += NOISE_COMPOUNDS.filter((c) => (next.value[c] ?? 0) > 0 && !holds(sp, k, c)).length;
    }
    expect(unheld, 'the precondition: a set or odds on a compound without values').toBeGreaterThan(0);
  });

  it("a slick the cars run, no set of which is in view: its tyre role from the cars' laps; the build is known and every running car's compound held", () => {
    // lap 12: every car past its stop onto the hard; no car's sets in view show a hard (`fixed.setsNow` without them)
    const now = g.viewAt(g.race.framesOfLap(12)[0]!);
    const asOf = materialised(asOfNow(now));
    const setsNow = (asOf.fixed.setsNow ?? []).map((s): NonNullable<AsOfView['fixed']['setsNow']>[number] =>
      s.known ? { ...s, value: { ...s.value, sets: s.value.sets.filter((x) => x.visualCompound !== 'hard') } } : s,
    );
    const view = materialised(asOf, { fixed: { ...asOf.fixed, setsNow } });
    const sp = build(view);
    for (let k = 0; k < sp.cars; k++) {
      if (sp.retired[k] === 1) continue;
      const compound = NOISE_COMPOUNDS[sp.compound[k]!]!;
      expect(holds(sp, k, compound), `car ${k} on ${compound}`).toBe(true);
    }
  });
});
