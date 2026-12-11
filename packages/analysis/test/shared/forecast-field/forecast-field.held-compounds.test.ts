// The compounds the starting point offers (simulator switch, group {C, D, T} fix round; review A8; C3, C43, C62c): a
// compound the race model holds no values for (no tyre role names it) is `null` in every car's model and never offered
// to a policy, so the builder offers only the compounds the model holds: our cars' sets (the DP's and the plans' one
// set rule, `newSetsOf` and `followable`, read them) and each rival's next-compound odds hold no other compound. And a
// slick a car runs has its tyre role whether or not a set of it is in view: the association names every compound a car
// runs (C62c; the bridge's start association, `withDeclaredProfiles` here), and the car's laps pair its visual compound
// with that actual compound. The generated race (`./support.ts`) with the empty run snapshot.
import { ActualCompound, NOISE_COMPOUNDS, type CarId, type NoiseCompound, type StartingPoint } from '@pitwall/domain';
import { asOfNow, type AsOfView, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { buildStartingPoint } from '../../../src/shared/forecast-field/index.ts';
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

/** The build on as-of view `view` with its upstream outputs. */
function build(view: AsOfView): StartingPoint {
  const outputs = new Map([...upstreamOf(view, plainNoise(PARAMS.cars, HUMANS, view.at)), [WEEKEND_PACE, plainWeekendPace(PARAMS.cars)]]);
  return valueOf(buildStartingPoint(view, outputs), `the starting point at ${view.at}`);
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

describe('the starting point offers only the compounds its race model holds (review A8; C3)', () => {
  it("our cars' sets and the rivals' next-compound odds name no compound without values (the player's sets without a hard: no tyre role names the hard)", () => {
    const now = g.viewAt(g.race.framesOfLap(6)[0]!);
    const player = now.live.playerCar as CarId;
    const view = viewAt(6, (cars) => hardUnheld(cars, player));
    const sp = build(materialised(asOfNow(view)));
    // the precondition: no car runs a hard yet and the player holds none, so no tyre role names the hard's compound;
    // another car's sets still show one
    expect(holds(sp, player, 'hard'), 'the precondition: the hard unheld').toBe(false);
    expect(view.live.cars.some((c) => c.tyres.sets.known && c.tyres.sets.value.sets.some((s) => s.visualCompound === 'hard')), 'the precondition: a hard set in view').toBe(true);
    for (const [car, sets] of Object.entries(sp.sets)) {
      for (const s of sets ?? []) expect(holds(sp, Number(car), s.compound), `car ${car}: a set of ${s.compound}`).toBe(true);
    }
    for (let k = 0; k < sp.cars; k++) {
      for (const c of NOISE_COMPOUNDS) {
        const p = sp.nextOdds[k]?.[c] ?? 0;
        if (p > 0) expect(holds(sp, k, c), `car ${k}: next-compound odds on ${c}`).toBe(true);
      }
    }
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
