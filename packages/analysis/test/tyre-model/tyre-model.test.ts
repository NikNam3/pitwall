// `tyre-model` (SP4.3c spec §5.2, O1; simulator switch Task G; C3, C8, C41, C43, C44, C47): per car, compound and
// corner the tyre terms every planner reads. Its rates, loss per %, ν, fresh offset and laps to the limit are the race
// model's (`on-profiles.test.ts`); this file holds the rest of the unit: what it reads, its config, the cars and
// compounds it covers, the fresh, used and fitted sets, the behaviour table.
//
// Deleted with their mechanism (simulator switch Task G, C82): the measured rate and its 3-lap / 5 % switch (rows 1 and
// 11), the game prior k × 70 / usableLife with the AI's, the human default's and the driver profile's k (row 2), the
// type modules' drying and heat terms (rows 3–5), the game's loss per % and the stint fit's ν (row 6, fix round F1).
//
// Every case runs through the guarded view (C41).
import { carId, NOISE_COMPOUNDS, unknown, type CarState } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { modelReads } from '../../src/shared/model-values/index.ts';
import { TYRE_MODEL, TYRE_MODEL_CONFIG, tyreModelCalculator } from '../../src/tyre-model/index.ts';
import { carState, realismHidden } from '../../../../test-support/builders/index.ts';
import { guardedQuick } from '../situated.ts';
import { ACTUAL, carOf, everyCorner, gainLaps, liveSets, modelCarState, modelView, tyreSet, valueOf, withModelValues } from './support.ts';

const calc = guardedQuick(tyreModelCalculator);

describe('tyre-model: the unit', () => {
  it('is the quick calculator `tyre-model` over the tyres, the laps, the car sub-machines and the race model\'s values (review B3)', () => {
    expect(tyreModelCalculator.id).toBe(TYRE_MODEL);
    expect(TYRE_MODEL).toBe('tyre-model');
    expect(tyreModelCalculator.kind).toBe('quick');
    expect(tyreModelCalculator.reads).toEqual(expect.arrayContaining(['tyres', 'laps', 'spans:car-driver', 'spans:car-status']));
    // the refined outputs the race model's values come from, the decisions (profiles) and the session (C39, C41)
    expect(tyreModelCalculator.reads).toEqual(expect.arrayContaining(modelReads));
  });

  it('config: the limit stays tyre-model\'s (C47); the drivers\' wear factors are gone (the race model\'s, math §2.2)', () => {
    expect(TYRE_MODEL_CONFIG.key).toBe('tyre-model');
    expect(TYRE_MODEL_CONFIG.defaults.limitPct).toBe(70);
    for (const key of ['aiWearFactor', 'humanWearFactor']) expect(TYRE_MODEL_CONFIG.defaults, key).not.toHaveProperty(key);
  });

  it('ruling R20: the carcass reference temperatures are car-bands\' (one key per threshold, C43): tyre-model declares none', () => {
    expect(Object.keys(TYRE_MODEL_CONFIG.defaults).filter((k) => /ref.*temp|temp.*ref/i.test(k))).toEqual([]);
  });

  it('every car in the session gets every compound; a slot without a car-status span none', () => {
    const out = calc.compute(withModelValues(modelView([{ id: 0 }, { id: 3, compound: 'hard' }])));
    for (const car of [0, 3]) expect(Object.keys(carOf(out, car).compounds).sort(), `car ${car}`).toEqual([...NOISE_COMPOUNDS].sort());
    expect(out[carId(5)]).toBeUndefined();
    expect(carOf(out, 0).limitPct).toBe(70);
  });
});

describe('a rival under realism (C8)', () => {
  it('its sets and wear unknown(realism): no throw, its fresh sets hidden', () => {
    const rival = realismHidden(carState({ id: carId(1), tyres: { actualCompound: ACTUAL.medium, visualCompound: 'medium', age: 6 } }));
    expect(rival.tyres.sets).toEqual(unknown('realism'));
    const hidden = everyCorner(() => unknown('realism'));
    const laps = gainLaps([2, 2, 2, 2, 2, 2], { car: 1, over: { wearAtStartPct: hidden, wearAtEndPct: hidden, tyreSets: unknown('realism') } });
    const view = withModelValues(modelView([{ id: 0, driver: 'human', sets: liveSets([tyreSet('medium', { fitted: true }), tyreSet('hard', { usableLifeLaps: 40 })]) }, rival], { laps }));
    let out: ReturnType<typeof calc.compute> | undefined;
    expect(() => (out = calc.compute(view))).not.toThrow();
    for (const c of NOISE_COMPOUNDS) expect(carOf(out!, 1).freshSets[c]).toEqual(unknown('realism'));
  });
});

describe('row 10b: the available fresh sets', () => {
  it('two fresh mediums, one used medium, one unavailable hard → freshSets medium 2, hard 0; the fitted soft is no fresh set', () => {
    const sets = liveSets([
      tyreSet('soft', { fitted: true, wearPct: 10 }),
      tyreSet('medium'),
      tyreSet('medium'),
      tyreSet('medium', { wearPct: 30 }),
      tyreSet('hard', { available: false }),
    ]);
    const car = carOf(calc.compute(withModelValues(modelView([{ id: 0, compound: 'soft', wearPct: 10, sets }]))), 0);
    expect(car.freshSets.medium).toMatchObject({ known: true, value: 2 });
    expect(car.freshSets.hard).toMatchObject({ known: true, value: 0 });
    expect(car.freshSets.soft).toMatchObject({ known: true, value: 0 });
  });

  it('sets not received → freshSets notReceived (C3: never 0)', () => {
    const car = carOf(calc.compute(withModelValues(modelView([{ id: 0, sets: unknown('notReceived') }]))), 0);
    for (const c of NOISE_COMPOUNDS) expect(car.freshSets[c]).toEqual(unknown('notReceived'));
  });
});

describe('the fitted set and the used sets (supervisor ruling 95a9a1b4)', () => {
  /** fl, fr, rl gain 2 % a lap, rr 4 (laps 1–5): wear fl 10, rr 20; rr's share 1.6, the others' 0.8. */
  const laps = gainLaps(Array.from({ length: 5 }, () => ({ fl: 2, fr: 2, rl: 2, rr: 4 })));
  const runView = (config: EngineView['config'] = {}): EngineView =>
    withModelValues(modelView([{ id: 0, compound: 'medium', age: 5, wearPct: { fl: 10, fr: 10, rl: 10, rr: 20 } }], { laps, config }));

  it('fittedLapsToLimit: the worst corner limits (rr: (limit − 20) / its rate); the limit from config', () => {
    const at70 = carOf(calc.compute(runView()), 0);
    const rr = valueOf(at70.compounds.medium.wearRatePct.rr);
    expect(valueOf(at70.fittedLapsToLimit)).toBeCloseTo((70 - 20) / rr, 9);
    const at80 = carOf(calc.compute(runView({ [TYRE_MODEL_CONFIG.key]: { limitPct: 80 } })), 0);
    expect(at80.limitPct).toBe(80);
    expect(valueOf(at80.fittedLapsToLimit)).toBeCloseTo((80 - 20) / valueOf(at80.compounds.medium.wearRatePct.rr), 9);
  });

  it('fittedLapsToLimit: 0 at or past the limit', () => {
    for (const wearPct of [70, 81]) expect(carOf(calc.compute(withModelValues(modelView([{ id: 0, wearPct }]))), 0).fittedLapsToLimit, `${wearPct} %`).toMatchObject({ known: true, value: 0 });
  });

  it('fittedLapsToLimit: unknown with its reason where the live wear is (C3, never 0)', () => {
    const car = modelCarState({ id: 0, wearPct: 10 });
    const hidden = { ...car, tyres: { ...car.tyres, corners: everyCorner(() => ({ ...car.tyres.corners.fl, wearPct: unknown('restricted') })) } } as CarState;
    expect(carOf(calc.compute(withModelValues(modelView([hidden]))), 0).fittedLapsToLimit).toEqual(unknown('restricted'));
  });

  it('fittedLifeSpanLaps: the fitted set`s lifeSpanLaps (not its usable life)', () => {
    const sets = liveSets([tyreSet('soft'), tyreSet('medium', { fitted: true, lifeSpanLaps: 22, usableLifeLaps: 19 }), tyreSet('hard', { lifeSpanLaps: 14 })], 1_000);
    expect(carOf(calc.compute(withModelValues(modelView([{ id: 0, sets }]))), 0).fittedLifeSpanLaps).toEqual({ known: true, value: 22, at: 1_000 });
  });

  it('usedSets: our car`s available sets but the fitted one, each with its compound and wear; unavailable sets left out', () => {
    const sets = liveSets([tyreSet('medium', { fitted: true, wearPct: 9 }), tyreSet('hard'), tyreSet('medium', { wearPct: 24 }), tyreSet('soft', { available: false })]);
    const out = carOf(calc.compute(withModelValues(modelView([{ id: 0, wearPct: 9, sets }]))), 0).usedSets;
    expect(out.known).toBe(true);
    if (!out.known) return;
    expect([...out.value].sort((a, b) => a.compound.localeCompare(b.compound) || a.wearPct - b.wearPct)).toEqual([
      { compound: 'hard', wearPct: 0 },
      { compound: 'medium', wearPct: 24 },
    ]);
  });

  it('usedSets: a rival`s are unknown(notApplicable), also with its sets known (the strategy plans only our cars)', () => {
    const sets = liveSets([tyreSet('medium', { fitted: true }), tyreSet('hard')]);
    const out = calc.compute(withModelValues(modelView([{ id: 0, sets }, { id: 1, sets }], { playerCar: 0 })));
    expect(carOf(out, 1).usedSets).toEqual(unknown('notApplicable'));
    expect(carOf(out, 0).usedSets.known).toBe(true);
  });

  it('a rival under realism: its fitted set`s life span unknown(realism)', () => {
    const rival = realismHidden(carState({ id: carId(1), tyres: { actualCompound: ACTUAL.medium, visualCompound: 'medium', age: 4 } }));
    const out = calc.compute(withModelValues(modelView([{ id: 0 }, rival])));
    expect(carOf(out, 1).fittedLifeSpanLaps).toEqual(unknown('realism'));
  });

  it('an empty set list is no sets received (the game always sends a car`s sets): fresh sets and the life span notReceived, never 0 (C3)', () => {
    const car = carOf(calc.compute(withModelValues(modelView([{ id: 0, sets: liveSets([]) }]))), 0);
    for (const c of NOISE_COMPOUNDS) expect(car.freshSets[c], c).toEqual(unknown('notReceived'));
    expect(car.fittedLifeSpanLaps).toEqual(unknown('notReceived'));
  });
});

describe('the behaviour table (C44)', () => {
  it('the unit exports TYRE_MODEL_BEHAVIOUR over the sub-machines it reads', async () => {
    const index = (await import('../../src/tyre-model/index.ts')) as Record<string, unknown>;
    const table = index['TYRE_MODEL_BEHAVIOUR'] as Record<string, unknown> | undefined;
    expect(table).toBeDefined();
    const read = tyreModelCalculator.reads.flatMap((r) => (typeof r === 'string' && r.startsWith('spans:') ? [r.slice('spans:'.length)] : []));
    expect(Object.keys(table ?? {}).sort()).toEqual([...read].sort());
  });

  it('a car whose status is absent has no entry; a retired one keeps its terms', () => {
    const view = (kind: string) => {
      const v = withModelValues(modelView([{ id: 0 }]));
      const byMachine = { ...v.situation.byMachine, 'car-status': [{ ...v.situation.byMachine['car-status']![0]!, kind }] };
      return { ...v, situation: { ...v.situation, byMachine } } as EngineView;
    };
    expect(calc.compute(view('absent'))[carId(0)]).toBeUndefined();
    expect(calc.compute(view('retired'))[carId(0)]).toBeDefined();
    expect(calc.compute(view('competing'))[carId(0)]).toBeDefined();
  });
});
