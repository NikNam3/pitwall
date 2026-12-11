// `rejoin` on `stop-cost` (simulator switch Task F; reviews A15, B14; R87; C3, C43): our car's loss under each condition
// is the loss to pit exit of its own stop, `stop-cost`'s values for its driver role (`rejoinLossMs`: the lane loss + the
// stop mixture's mean stationary time). The position at pit exit holds no out-lap remainder (the tyre part after pit
// exit) and no human saving (R87's mixture by driver role holds it). `lossSource` is the lane value's: its resolution
// (declared, learned or overridden) in the `profile` variant of `EstimateSource`. Built races (`field.ts`); every case
// runs through the guarded view (C41).
import { carId, known, unknown, type Known, type OpenSpan, type PitCondition, type StopCost, type StopCosts, type StopTimeMixture } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { RACE_INTERACTION_CONFIG } from '../../src/race-interaction/config.ts';
import { rejoinCalculator } from '../../src/rejoin/calculator.ts';
import type { RejoinAt, RejoinOutput } from '../../src/rejoin/index.ts';
import { guardedQuick, openSpan } from '../situated.ts';
import { LANE_RESOLUTIONS, MEAN_STATIONARY_MS, MIXTURE, rejoinCase, stopCosts, US, type Field, type RejoinCase } from './field.ts';

const calc = guardedQuick(rejoinCalculator);

const CONDITIONS: readonly PitCondition[] = ['green', 'vsc', 'sc'];

/** Our teammate in the standard field (P9, 19.9 s behind us). */
const TEAMMATE = 8;

/** A mixture's mean stationary time: Σ p_i · level_i (by hand). */
const meanOf = (m: StopTimeMixture): number => m.levelMs.reduce((s, level, i) => s + (m.probabilities[i] ?? 0) * level, 0);

/** A person's mixture: mostly the quick level (R87). */
const PERSON: StopTimeMixture = { levelMs: [2_400, 2_800, 3_400], probabilities: [0.75, 0.125, 0.125], jitterMs: 30 };

/** `view` with open car-driver spans: each car of `drivers` its role (C17). */
const withDrivers = (view: EngineView, drivers: Record<number, 'ai' | 'human'>): EngineView => {
  const spans: OpenSpan[] = Object.entries(drivers).map(([id, role]) => openSpan('car-driver', role, { car: Number(id) }));
  return { ...view, situation: { ...view.situation, byMachine: { ...view.situation.byMachine, 'car-driver': spans } } };
};

const outputOf = (o: RejoinCase = {}, drivers: Record<number, 'ai' | 'human'> = {}): RejoinOutput => calc.compute(withDrivers(rejoinCase(o).view, drivers));

const conditionOf = (out: RejoinOutput, condition: PitCondition, car: number = US): RejoinAt => {
  const r = out.cars[carId(car)];
  if (r === undefined) throw new Error(`no rejoin entry for car ${car}`);
  return r.conditions[condition];
};

const valueOf = <T>(k: Known<T>): T => {
  if (!k.known) throw new Error(`unknown: ${k.reason}`);
  return k.value;
};

describe("rejoin: the loss is the loss to pit exit of our car's stop (review A15)", () => {
  it('the lane loss + the mixture\'s mean stationary time per condition: no remainder, no in-lap share, no release gap', () => {
    const lane = { green: 17_000, vsc: 9_500, sc: 7_000 };
    const field = rejoinCase().view.live.cars.map((c) => c.id as number);
    // each car's stop cost given directly: the lane losses above, the default mixture
    const costs = stopCosts(field, { losses: { green: lane.green + MEAN_STATIONARY_MS, vsc: lane.vsc + MEAN_STATIONARY_MS, sc: lane.sc + MEAN_STATIONARY_MS } });
    const out = calc.compute(rejoinCase({ stopCost: costs }).view);
    for (const c of CONDITIONS) expect(valueOf(conditionOf(out, c).lossMs), c).toBeCloseTo(lane[c] + meanOf(MIXTURE), 6);
    // the in-lap share and the release gap move the in-lap and a double stack, not the loss to pit exit
    const shift = (cost: StopCost): StopCost => ({ ...cost, inLapShare: known(0.9, 0), releaseGapMs: known(9_000, 0) });
    const shifted: StopCosts = Object.fromEntries(
      Object.entries(valueOf(costs)).map(([car, s]) => [car, { green: shift(s.green), vsc: shift(s.vsc), sc: shift(s.sc) }]),
    );
    const moved = calc.compute(rejoinCase({ stopCost: known(shifted, 0) }).view);
    for (const c of CONDITIONS) expect(conditionOf(moved, c).lossMs, c).toEqual(conditionOf(out, c).lossMs);
  });

  it("a human and an AI car differ by their stop mixtures' means", () => {
    // one lane loss for both of our cars (every car's: `LOSSES` less `MIXTURE`'s mean); ours (a person) its quick
    // mixture, the teammate (an AI) the default one: only the mixtures differ
    const field = rejoinCase().view.live.cars.map((c) => c.id as number);
    const all = valueOf(stopCosts(field));
    const person = (cost: StopCost): StopCost => ({ ...cost, stationary: known(PERSON, 0) });
    const ourCost = all[carId(US)];
    if (ourCost === undefined) throw new Error('our car has a stop cost');
    const costs: StopCosts = { ...all, [carId(US)]: { green: person(ourCost.green), vsc: person(ourCost.vsc), sc: person(ourCost.sc) } };
    for (const c of CONDITIONS) expect(valueOf(costs[carId(US)]![c].laneMs), c).toBe(valueOf(costs[carId(TEAMMATE)]![c].laneMs));
    const out = calc.compute(withDrivers(rejoinCase({ teammate: TEAMMATE, stopCost: known(costs, 0) }).view, { [US]: 'human', [TEAMMATE]: 'ai' }));
    for (const c of CONDITIONS) {
      const ours = valueOf(conditionOf(out, c, US).lossMs);
      const theirs = valueOf(conditionOf(out, c, TEAMMATE).lossMs);
      expect(theirs - ours, c).toBeCloseTo(meanOf(MIXTURE) - meanOf(PERSON), 6);
    }
  });

  it('no human saving: a human and an AI role with the same stop values rejoin alike', () => {
    // car 8 21.7 s behind us, our green loss 22.0 s: car 8 crosses 0.3 s before our rejoin; the minimum gap 0.1 s
    const field: Field = { 1: 0, 2: 1_000, 3: 2_000, 4: 3_000, 5: 4_000, 0: 5_000, 6: 8_100, 7: 17_000, 8: 26_700, 9: 29_000, 10: 35_000, 11: 40_000 };
    const config = { [RACE_INTERACTION_CONFIG.key]: { minGapMs: 100 } };
    const o: RejoinCase = { field, losses: { green: 22_000 }, config };
    const ai = conditionOf(outputOf(o, { [US]: 'ai' }), 'green');
    const human = conditionOf(outputOf(o, { [US]: 'human' }), 'green');
    expect(human.lossMs).toEqual(ai.lossMs);
    expect(valueOf(ai.lossMs)).toBeCloseTo(22_000, 6);
    expect(human.rejoinPosition).toEqual(ai.rejoinPosition);
    expect(ai.rejoinPosition).toMatchObject({ known: true, value: 9 });
    expect(human.order).toEqual(ai.order);
  });
});

describe("rejoin: the loss's source is the lane value's (review A15)", () => {
  it("per condition the profile variant: the track's lane value's resolution", () => {
    const out = outputOf();
    for (const c of CONDITIONS) {
      const source = conditionOf(out, c).lossSource;
      expect(source, c).toMatchObject({ kind: 'profile', value: LANE_RESOLUTIONS[c] });
      // no stop of this race moved the lane values (the refined values are the snapshot's)
      expect(source, c).toMatchObject({ sessionShare: 0 });
      expect(typeof (source as { parts: unknown }).parts, c).toBe('string');
    }
  });

  it('another resolution of the lane value: another source, the same loss', () => {
    const declared = { green: 'declared', vsc: 'declared', sc: 'declared' } as const;
    const overridden = { green: 'override', vsc: 'learned', sc: 'declared' } as const;
    const a = outputOf({ resolutions: declared });
    const b = outputOf({ resolutions: overridden });
    for (const c of CONDITIONS) {
      expect(conditionOf(a, c).lossSource, c).toMatchObject({ kind: 'profile', value: declared[c] });
      expect(conditionOf(b, c).lossSource, c).toMatchObject({ kind: 'profile', value: overridden[c] });
      expect(conditionOf(b, c).lossMs, c).toEqual(conditionOf(a, c).lossMs);
    }
  });
});

describe('rejoin: an unknown stop cost (C3)', () => {
  it("one condition's lane loss unknown: that condition's loss, position and order carry its reason; the others known", () => {
    const out = outputOf({ losses: { vsc: unknown('notApplicable') } });
    const vsc = conditionOf(out, 'vsc');
    expect(vsc.lossMs).toEqual(unknown('notApplicable'));
    expect(vsc.rejoinPosition).toEqual(unknown('notApplicable'));
    expect(vsc.order).toEqual(unknown('notApplicable'));
    expect(conditionOf(out, 'green').lossMs.known).toBe(true);
    expect(conditionOf(out, 'sc').lossMs.known).toBe(true);
  });

  it("stop-cost's output unknown (no profiles yet): every condition's loss unknown with its reason, never 0", () => {
    const out = calc.compute(rejoinCase({ stopCost: unknown('notApplicable') }).view);
    for (const c of CONDITIONS) {
      expect(conditionOf(out, c).lossMs, c).toEqual(unknown('notApplicable'));
      expect(conditionOf(out, c).rejoinPosition, c).toEqual(unknown('notApplicable'));
    }
  });
});
