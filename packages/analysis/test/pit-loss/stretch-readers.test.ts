// The whole stop's pit-exit stretch end before the race's first stop (simulator switch Task J; R94; C3, C41, C43, C62a):
// crossover's payback and strategy-overview's loss read `pit-loss.stretchEnd`'s refined live value (through
// `pit-loss-refined`, declared in their reads), so on a race with declared profiles and no stop yet both are known; a
// stretch end the run snapshot holds unknown makes them unknown (C3). Built races on the committed track 26, whose track
// file holds no `defaults.pitStretchEndFraction`: its declared default is the research seed (R94). Every case runs
// through the guarded view (C41).
import { carId, known, unknown, type ActualCompound, type Crossover, type LapRecord, type ProfileId, type RivalStops, type StrategyOverview } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../test-support/builders/index.ts';
import { crossoverCalculator } from '../../src/crossover/calculator.ts';
import { GAPS } from '../../src/gaps/index.ts';
import { PIT_LOSS_REFINED } from '../../src/pit-loss/refined.ts';
import { RIVAL_STOPS } from '../../src/rival-stops/index.ts';
import { strategyOverviewCalculator } from '../../src/strategy-overview/calculator.ts';
import { TRACK_WETNESS } from '../../src/track-wetness/index.ts';
import { carsFor, run, viewOf } from '../gaps/race.ts';
import { fieldCrossings, type Field } from '../rejoin/field.ts';
import { STOP_TRACK, withStopModel, type Plant } from '../rejoin/stop-model.ts';
import { guardedQuick, RACE, situatedView } from '../situated.ts';
import { STRETCH_END_KEY } from './stretch-support.ts';

const US = 0;

/** The stretch end the run snapshot holds unknown (C3): every reader of the whole stop is unknown with it. */
const noStretchEnd: Plant = (profile, key, v) => (profile === STOP_TRACK && key === STRETCH_END_KEY ? { ...v, value: unknown('notApplicable') } : v);

describe("the declared run snapshot's stretch end (R94)", () => {
  it('track 26 (its file holds none) and the track population: the research seed 0.10 ± 0.08, known', () => {
    const view = withStopModel(situatedView({ phase: RACE }));
    if (!view.profiles.known) throw new Error('no profiles');
    for (const profile of [STOP_TRACK, 'track:population'] as ProfileId[]) {
      const v = view.profiles.value.values[profile]?.[STRETCH_END_KEY];
      expect(v?.value, profile).toMatchObject({ known: true, value: 0.1 });
      expect(v?.total, profile).toBeCloseTo(0.08, 9);
    }
  });
});

describe("crossover's payback before the first stop (R94)", () => {
  const calc = guardedQuick(crossoverCalculator);

  /** Lap `n` of car `car` in `ms` on `compound`, completed at `n · 100 000 + car · 100`. */
  const L = (car: number, n: number, ms: number, compound: ActualCompound = 'C3'): LapRecord => {
    const completedAt = n * 100_000 + car * 100;
    return lap({ carId: carId(car), lapNumber: n, lapTimeMs: ms, actualCompound: compound, completedAt, frame: completedAt });
  };
  /** We run inters at 99 800 on lap 12, the slicks' lap 12 median is 97 800: a switch pays back. No car has stopped. */
  const LAPS = (): LapRecord[] =>
    [L(1, 11, 91_500), L(2, 11, 92_000), L(3, 11, 92_500), L(US, 12, 99_800, 'inter'), L(1, 12, 97_700), L(2, 12, 97_800), L(3, 12, 97_900)].sort((a, b) => a.completedAt - b.completedAt);
  const wetness = {
    byLap: [],
    state: known({ wetnessMs: 0, sdMs: 300 }, 0),
    wet: known(false, 0),
    dryRefMs: unknown('insufficientData'),
    dryRefSource: { kind: 'session', sessionShare: 1, parts: 'slick laps' },
    slickScale: unknown('insufficientData'),
  };
  const viewWith = (plant?: Plant): EngineView =>
    withStopModel(situatedView({ phase: RACE, history: { laps: LAPS(), spans: {} }, outputs: new Map<string, unknown>([[TRACK_WETNESS, wetness]]) }), {
      human: [US],
      ...(plant !== undefined && { plant }),
    });
  const ours = (v: EngineView): Crossover => {
    const out = calc.compute(v)[carId(US)];
    if (out === undefined) throw new Error('no crossover for our car');
    return out;
  };

  it('reads the unit refined values (C41)', () => {
    expect(crossoverCalculator.reads).toContainEqual({ calculator: PIT_LOSS_REFINED });
  });

  it('known with no stop in the race: the stretch end is the profile entry, not a measure of the race', () => {
    const view = viewWith();
    expect(view.history.pitStops).toHaveLength(0);
    const payback = ours(view).payback;
    expect(payback.known, payback.known ? '' : payback.reason).toBe(true);
  });

  it('the stretch end unknown in the run snapshot: the payback unknown (C3)', () => {
    expect(ours(viewWith(noStretchEnd)).payback.known).toBe(false);
  });
});

describe("strategy-overview's loss before the first stop (R94)", () => {
  const calc = guardedQuick(strategyOverviewCalculator);
  /** Our car and two rivals within a stop; nobody has stopped. */
  const FIELD: Field = { 1: 0, 0: 10_000, 2: 20_000 };
  const NOW = 230_000;
  const viewWith = (plant?: Plant): EngineView => {
    const ms = fieldCrossings(FIELD, NOW);
    const base = viewOf(ms, { cars: carsFor(ms), playerCar: US });
    const withUpstream: EngineView = { ...base, outputs: new Map<string, unknown>([[GAPS, run(base)], [RIVAL_STOPS, {} as RivalStops]]) };
    return withStopModel(withUpstream, { human: [US], ...(plant !== undefined && { plant }) });
  };
  const ours = (v: EngineView): StrategyOverview => {
    const o = calc.compute(v).cars[carId(US)];
    if (o === undefined) throw new Error('no overview of our car');
    return o;
  };

  it('reads the unit refined values (C41)', () => {
    expect(strategyOverviewCalculator.reads).toContainEqual({ calculator: PIT_LOSS_REFINED });
  });

  it('known with no stop in the race', () => {
    const view = viewWith();
    expect(view.history.pitStops).toHaveLength(0);
    const loss = ours(view).lossMs;
    expect(loss.known, loss.known ? '' : loss.reason).toBe(true);
  });

  it('the stretch end unknown in the run snapshot: the loss unknown (C3)', () => {
    expect(ours(viewWith(noStretchEnd)).lossMs.known).toBe(false);
  });
});
