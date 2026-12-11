// `pit-losses` (spec 4.3, 4.4, 5; simulator switch Task F, review B17): the analysis that publishes `pitLosses.track`
// (C42, C56). Per condition the stop of the player car's driver role as `stop-cost` gives it (C43: the lane loss, the
// in-lap share and the stop mixture's mean stationary time; no blend of its own) with the lane value's source (its
// resolution in the `profile` variant, review A15), and the observed stops as `pit-loss` gives them (each stop's loss
// and use, each condition's median stationary time and the stops it rests on). Every test computes through the guarded
// view (C41). Guarded-view and behaviour-table completeness (C41, C44) come from the generic registry tests.
import { carId, unknown, type Known, type LapRecord, type Ms, type PitCondition, type PitStopRecord, type StopCosts, type StopTimeMixture } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { engineView, history, lap } from '../../../../test-support/builders/index.ts';
import { pitLossCalculator } from '../../src/pit-loss/calculator.ts';
import { PIT_LOSS, type PitLossOutput } from '../../src/pit-loss/index.ts';
import { pitLossesCalculator } from '../../src/pit-losses/calculator.ts';
import { PIT_LOSSES, type PitLossesOutput } from '../../src/pit-losses/index.ts';
import { STOP_COST } from '../../src/stop-cost/index.ts';
import { LANE_RESOLUTIONS, laneSources, MIXTURE, stopCosts, type CarStop } from '../rejoin/field.ts';

const CONDITIONS: readonly PitCondition[] = ['green', 'vsc', 'sc'];

/** `compute` through the guarded view: a read the analysis does not declare throws (C41). */
const compute = (view: EngineView): PitLossesOutput => pitLossesCalculator.compute(guardedView(view, pitLossesCalculator.reads, { unit: PIT_LOSSES })) as PitLossesOutput;

/** A mixture's mean stationary time: Σ p_i · level_i (by hand). */
const meanOf = (m: StopTimeMixture): number => m.levelMs.reduce((s, level, i) => s + (m.probabilities[i] ?? 0) * level, 0);

/** A person's mixture: mostly the quick level (R87). */
const PERSON: StopTimeMixture = { levelMs: [2_400, 2_800, 3_400], probabilities: [0.75, 0.125, 0.125], jitterMs: 30 };

/** The player car (a person) and an AI car, each its own stop: other losses, other mixtures. */
const STOPS: Record<number, CarStop> = {
  0: { losses: { green: 21_000, vsc: 14_000, sc: 11_000 }, mixture: PERSON },
  3: { losses: { green: 23_000, vsc: 15_500, sc: 12_500 }, mixture: MIXTURE },
};

/** A stop of car `car` on lap `n` with its reference laps (80 000 ms) and its in-lap and out-lap (the TUM loss `lossMs`). */
const stopWith = (car: number, n: number, o: { lossMs?: Ms; stationaryMs?: Ms; flag?: PitStopRecord['flag'] } = {}): { laps: LapRecord[]; stop: PitStopRecord } => {
  const lossMs = o.lossMs ?? 24_000;
  const L = (lapNumber: number, lapTimeMs: Ms, over: Partial<LapRecord> = {}) => lap({ carId: carId(car), lapNumber, lapTimeMs, frame: lapNumber * 100, ...over });
  const neutralised = o.flag === 'vsc' ? { vscShare: 0.5 } : o.flag === 'sc' ? { scShare: 0.5 } : {};
  return {
    laps: [L(n - 3, 80_000), L(n - 2, 80_000), L(n - 1, 80_000), L(n, 92_000, { inLap: true, ...neutralised }), L(n + 1, 68_000 + lossMs, { outLap: true, ...neutralised })],
    stop: {
      carId: carId(car),
      lap: n,
      pitLaneEntry: n * 90_000 - 5_000,
      pitLaneExit: n * 90_000 + 15_000,
      pitLaneTimeMs: 20_000,
      stationaryTimeMs: o.stationaryMs ?? 2_500,
      flag: o.flag ?? 'green',
      penaltyServed: false,
      frame: n * 100 + 50,
    },
  };
};

/** The session's stops: two green stops (cars 4 and 9) and a VSC stop (car 2). */
const SESSION_STOPS = () => [stopWith(4, 10, { lossMs: 24_000, stationaryMs: 2_400 }), stopWith(9, 12, { lossMs: 25_500, stationaryMs: 2_600 }), stopWith(2, 15, { lossMs: 13_000, flag: 'vsc' })];

/**
 * The view `pit-losses` sees: the session's stops in the projection, `pit-loss`'s output over them (its own calculator),
 * `stop-cost`'s output (`STOPS`, the rest of the field the default stop), the lane values' sources and the profiles.
 */
function viewOf(o: { playerCar?: number; stops?: { laps: LapRecord[]; stop: PitStopRecord }[]; stopCost?: Known<StopCosts> } = {}): { view: EngineView; pitLoss: PitLossOutput } {
  const stops = o.stops ?? SESSION_STOPS();
  const base = engineView({ history: history({ laps: stops.flatMap((s) => s.laps), pitStops: stops.map((s) => s.stop) }), playerCar: o.playerCar ?? 0 });
  const pitLoss = pitLossCalculator.compute(base) as PitLossOutput;
  const sources = laneSources();
  const cars = base.live.cars.map((c) => c.id as number);
  const view: EngineView = {
    ...base,
    profiles: sources.profiles,
    outputs: new Map<string, unknown>([[PIT_LOSS, pitLoss], [STOP_COST, o.stopCost ?? stopCosts(cars, {}, STOPS)], ...sources.outputs]),
  };
  return { view, pitLoss };
}

const valueOf = <T>(k: { known: true; value: T } | { known: false; reason: string }): T => {
  if (!k.known) throw new Error(`unknown: ${k.reason}`);
  return k.value;
};

describe('pit-losses', () => {
  it('reads stop-cost and pit-loss (C41, C43)', () => {
    expect(pitLossesCalculator.reads).toEqual(expect.arrayContaining([{ calculator: STOP_COST }, { calculator: PIT_LOSS }]));
  });

  it("per condition the player car's stop: stop-cost's lane loss and in-lap share, its mixture's mean stationary time (B17)", () => {
    const { view } = viewOf();
    const out = compute(view);
    const ours = STOPS[0]!;
    for (const c of CONDITIONS) {
      const row = out.conditions[c];
      expect(valueOf(row.laneMs!), c).toBeCloseTo((ours.losses![c] as number) - meanOf(PERSON), 6);
      expect(row.inLapShare, c).toMatchObject({ known: true, value: 0.3 });
      expect(valueOf(row.stationaryMeanMs!), c).toBeCloseTo(meanOf(PERSON), 6);
    }
  });

  it("another player car: its own driver role's stop (an AI car's mixture), not the first car's", () => {
    const out = compute(viewOf({ playerCar: 3 }).view);
    const theirs = STOPS[3]!;
    for (const c of CONDITIONS) {
      expect(valueOf(out.conditions[c].laneMs!), c).toBeCloseTo((theirs.losses![c] as number) - meanOf(MIXTURE), 6);
      expect(valueOf(out.conditions[c].stationaryMeanMs!), c).toBeCloseTo(meanOf(MIXTURE), 6);
    }
  });

  it("the observed stops as pit-loss gives them: every stop in lap order, each condition's median stationary time and counted stops", () => {
    const { view, pitLoss } = viewOf();
    const out = compute(view);
    expect(out.stops).toEqual(pitLoss.stops);
    expect(out.stops.map((s) => [s.carId, s.lap, s.condition])).toEqual([
      [carId(4), 10, 'green'],
      [carId(9), 12, 'green'],
      [carId(2), 15, 'vsc'],
    ]);
    for (const c of CONDITIONS) {
      expect(out.conditions[c].stationaryMedianMs, c).toEqual(pitLoss.conditions[c].stationaryMedianMs);
      expect(out.conditions[c].sessionStops, c).toBe(pitLoss.conditions[c].sessionStops);
    }
    expect(out.conditions.green.sessionStops).toBe(2);
    expect(out.conditions.vsc.sessionStops).toBe(1);
    expect(out.conditions.sc.sessionStops).toBe(0);
  });

  it('no stop yet: no observed stop, every condition still the stop of the player car', () => {
    const out = compute(viewOf({ stops: [] }).view);
    expect(out.stops).toEqual([]);
    for (const c of CONDITIONS) {
      expect(out.conditions[c].sessionStops, c).toBe(0);
      expect(out.conditions[c].laneMs?.known, c).toBe(true);
    }
  });

  it("each condition's source: the lane value's resolution in the profile variant (review A15)", () => {
    const out = compute(viewOf().view);
    for (const c of CONDITIONS) expect(out.conditions[c].source, c).toMatchObject({ kind: 'profile', value: LANE_RESOLUTIONS[c] });
  });

  it("stop-cost unknown (no profiles yet): the stop's values carry the reason (C3), the observed stops stay", () => {
    const { view, pitLoss } = viewOf({ stopCost: unknown('notApplicable') });
    const out = compute(view);
    for (const c of CONDITIONS) {
      expect(out.conditions[c].laneMs, c).toEqual(unknown('notApplicable'));
      expect(out.conditions[c].stationaryMeanMs, c).toEqual(unknown('notApplicable'));
      expect(out.conditions[c].inLapShare, c).toEqual(unknown('notApplicable'));
    }
    expect(out.stops).toEqual(pitLoss.stops);
  });

  it('a stop cost known for some cars only: the player car without one reads its reason', () => {
    const cars = viewOf().view.live.cars.map((c) => c.id as number);
    const others = stopCosts(cars.filter((c) => c !== 0), {}, STOPS);
    const out = compute(viewOf({ stopCost: others }).view);
    expect(out.conditions.green.laneMs?.known).toBe(false);
    expect(compute(viewOf({ playerCar: 3, stopCost: others }).view).conditions.green.laneMs?.known).toBe(true);
  });
});
