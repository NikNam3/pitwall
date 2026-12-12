// SP4.3c Task 17 (O8, B8; C43): `rejoin` calls the one stop-and-rejoin model, `race-forecast`'s `stopperRejoin`, and
// keeps no rule of its own. The built race (`field.ts`) and a hand-built starting point of the same field (`start.ts`
// of `race-forecast`'s tests: each car its offset behind the leader, car 1) give the same rejoin position under every
// condition, for a stop now. The losses are chosen so that no car lies within 500 ms of a rejoin time (the pit-exit
// yield decides no place). Simulator switch Task F: the loss is the loss to pit exit of our car's stop (`stop-cost`'s
// lane loss + its mixture's mean stationary time, review A15), the same for a human and an AI role with the same stop
// values (the human saving went: R87's mixture by driver role holds it), so its R55 cases went with it.
//
// Simulator switch Task F2 (C43): rejoin's cost and position are the starting point's for a human and an AI car under
// every condition: rejoin's loss is `stop-cost`'s `rejoinLossMs` of the car's stop values for its driver role, the same
// the simulator prices its stops with (`rejoinLossMs(model.stop[condition])`), and the place `stopperRejoin`'s. The two
// roles' mixtures differ, so the person and the AI car rejoin on different places where a car lies between the two.
import { carId, known, type Known, type OpenSpan, type PitCondition, type StopCost, type StopCosts, type StopTimeMixture, type StopValues } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { RACE_INTERACTION_CONFIG } from '../../src/race-interaction/config.ts';
import { startLapOf, stopperRejoin } from '../../src/race-forecast/index.ts';
import { rejoinCalculator } from '../../src/rejoin/calculator.ts';
import { rejoinLossMs, stopValuesOf } from '../../src/stop-cost/index.ts';
import { interaction, startingPoint, withCar } from '../race-forecast/start.ts';
import { guardedQuick, openSpan } from '../situated.ts';
import { FIELD, MIXTURE, rejoinCase, stopCosts, US, type Field } from './field.ts';

const calc = guardedQuick(rejoinCalculator);

const LOSSES: Record<PitCondition, number> = { green: 22_000, vsc: 13_100, sc: 9_800 };

/** The starting point of `field` (car slot → offset behind the leader) with `LOSSES`, on the leader's lap 3. */
function startOf(field: Field) {
  const slots = Object.keys(field).map(Number);
  const cars = Array.from({ length: Math.max(...slots) + 1 }, (_, slot) => ({ gapMs: field[slot] ?? 0 }));
  return startingPoint({ lap: 3, lapsTotal: 30, cars, pitLossMs: { ...LOSSES, inLapShare: 0 }, interaction: interaction({ minGapMs: 500 }) });
}

describe('rejoin: the one stop-and-rejoin model (SP4.3c Task 17, O8)', () => {
  it("the standard field: each condition's rejoin position is stopperRejoin's for the same starting point", () => {
    const out = calc.compute(rejoinCase({ losses: LOSSES }).view);
    const start = startOf(FIELD);
    for (const condition of ['green', 'vsc', 'sc'] as const) {
      const expected = stopperRejoin(start, US, condition, startLapOf(start, US)).position;
      expect(out.cars[carId(US)]?.conditions[condition].rejoinPosition, condition).toMatchObject({ known: true, value: expected });
    }
    // the standard field's places: green P9, VSC P8, SC P7
    expect(stopperRejoin(start, US, 'green', startLapOf(start, US)).position).toBe(9);
  });

  it('a field with a car right behind us and one far back: the same positions', () => {
    // car 6 0.8 s behind us, car 7 at +15 s, car 8 at +40 s
    const field: Field = { 1: 0, 2: 1_000, 3: 2_000, 4: 3_000, 5: 4_000, 0: 5_000, 6: 5_800, 7: 20_000, 8: 45_000 };
    const out = calc.compute(rejoinCase({ field, losses: LOSSES }).view);
    const start = startOf(field);
    for (const condition of ['green', 'vsc', 'sc'] as const) {
      const expected = stopperRejoin(start, US, condition, startLapOf(start, US)).position;
      expect(out.cars[carId(US)]?.conditions[condition].rejoinPosition, condition).toMatchObject({ known: true, value: expected });
    }
  });
});

describe("rejoin: a human's and an AI car's cost and position are the starting point's (Task F2, C43)", () => {
  const CONDITIONS: readonly PitCondition[] = ['green', 'vsc', 'sc'];
  /** A person's mixture: mostly the quick level (R87); its mean 425 ms under `MIXTURE`'s. */
  const PERSON: StopTimeMixture = { levelMs: [2_400, 2_800, 3_400], probabilities: [0.75, 0.125, 0.125], jitterMs: 30 };
  /** The roles: our car a person with its mixture, or an AI car with the default one. */
  const ROLES = [
    { role: 'human', mixture: PERSON },
    { role: 'ai', mixture: MIXTURE },
  ] as const;
  // car 8 21.7 s behind us; our green loss to pit exit 22.0 s as the AI (its mixture's mean), 21.575 s as the person:
  // car 8 lies between the two rejoins, no car within the minimum gap (0.1 s) of any rejoin
  const field: Field = { 1: 0, 2: 1_000, 3: 2_000, 4: 3_000, 5: 4_000, 0: 5_000, 6: 8_100, 7: 17_000, 8: 26_700, 9: 29_000, 10: 35_000, 11: 40_000 };
  const losses: Record<PitCondition, number> = { green: 22_000, vsc: 13_100, sc: 9_800 };
  const MIN_GAP_MS = 100;
  const config = { [RACE_INTERACTION_CONFIG.key]: { minGapMs: MIN_GAP_MS } };

  const valueOf = <T>(k: Known<T>): T => {
    if (!k.known) throw new Error(`unknown: ${k.reason}`);
    return k.value;
  };

  /**
   * `stop-cost`'s output with our car's role's mixture (R87): every car's lane loss `losses` less `MIXTURE`'s mean, our
   * car's stationary time `mixture`; so the two roles share their lane loss and differ only by their mixtures.
   */
  function costsOf(mixture: StopTimeMixture): StopCosts {
    const cars = rejoinCase({ field }).view.live.cars.map((c) => c.id as number);
    const all = valueOf(stopCosts(cars, { losses }));
    const ours = all[carId(US)];
    if (ours === undefined) throw new Error('our car has a stop cost');
    const withMixture = (cost: StopCost): StopCost => ({ ...cost, stationary: known(mixture, 0) });
    return { ...all, [carId(US)]: { green: withMixture(ours.green), vsc: withMixture(ours.vsc), sc: withMixture(ours.sc) } };
  }

  /** Our car's stop values per condition in `costs` (plain, as the race model holds them). */
  function stopsOf(costs: StopCosts): Record<PitCondition, StopValues> {
    const ours = costs[carId(US)];
    if (ours === undefined) throw new Error('our car has a stop cost');
    const out = {} as Record<PitCondition, StopValues>;
    for (const c of CONDITIONS) {
      const v = stopValuesOf(ours[c]);
      if (v === null) throw new Error(`our ${c} stop values are known`);
      out[c] = v;
    }
    return out;
  }

  /** Rejoin's view with `stop-cost`'s output `costs` and our car's car-driver span `role` (C17). */
  function rejoinView(role: 'ai' | 'human', costs: StopCosts): EngineView {
    const base = rejoinCase({ field, config, stopCost: known(costs, 0) }).view;
    const driver: OpenSpan[] = [openSpan('car-driver', role, { car: US })];
    return { ...base, situation: { ...base.situation, byMachine: { ...base.situation.byMachine, 'car-driver': driver } } };
  }

  /** The starting point of the same field, our car the role with the same stop values. */
  function startOfRole(role: 'ai' | 'human', stops: Record<PitCondition, StopValues>) {
    const slots = Object.keys(field).map(Number);
    const cars = Array.from({ length: Math.max(...slots) + 1 }, (_, slot) => ({ gapMs: field[slot] ?? 0, ...(slot === US && { human: role === 'human' }) }));
    const start = startingPoint({ lap: 3, lapsTotal: 30, cars, interaction: interaction({ minGapMs: MIN_GAP_MS }) });
    return withCar(start, US, (m) => ({ ...m, role, stop: stops }));
  }

  for (const { role, mixture } of ROLES) {
    it(`${role}: each condition's loss is rejoinLossMs of the starting point's stop and its position stopperRejoin's`, () => {
      const costs = costsOf(mixture);
      const view = rejoinView(role, costs);
      const start = startOfRole(role, stopsOf(costs));
      const out = calc.compute(view).cars[carId(US)];
      if (out === undefined) throw new Error('no rejoin entry for our car');
      for (const c of CONDITIONS) {
        const model = start.model?.cars[US];
        if (model === null || model === undefined) throw new Error('our car has a race model');
        expect(valueOf(out.conditions[c].lossMs), c).toBeCloseTo(rejoinLossMs(model.stop[c]), 6);
        expect(out.conditions[c].rejoinPosition, c).toMatchObject({ known: true, value: stopperRejoin(start, US, c, startLapOf(start, US)).position });
      }
    });
  }

  it('the person and the AI car rejoin on different places where a car lies between their rejoins (green P8 against P9)', () => {
    const at = (role: 'ai' | 'human', mixture: StopTimeMixture) => calc.compute(rejoinView(role, costsOf(mixture))).cars[carId(US)]?.conditions.green.rejoinPosition;
    expect(at('human', PERSON)).toMatchObject({ known: true, value: 8 });
    expect(at('ai', MIXTURE)).toMatchObject({ known: true, value: 9 });
  });
});
