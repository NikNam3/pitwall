// `rival-stops` (SP4.3a spec 5.3; plan Task 11): per rival the next stop's window, the next compound's odds and whether
// it owes a stop. R1 and R2 run on one generated race (Task 7's generator, built once in `beforeAll`), the rows on
// builder views; R4 runs it through its guarded view (C41). The rows hand the unit `tyre-life`'s output, and also
// `session-remaining`'s, so the laps left reach it however its "as of" form reads them (see the task report).
import {
  carId,
  known,
  unknown,
  type CarState,
  type Known,
  type LapRecord,
  type OpenSpan,
  type PitStopRecord,
  type Policy,
  type RivalStop,
  type StintRecord,
  type TyreSet,
  type NoiseCompound,
} from '@pitwall/domain';
import { asOfNow, projectionAsOf, projectionLengths, type EngineView, type MembershipSource } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEGRADATION } from '../../src/degradation/index.ts';
import { forecastPolicies } from '../../src/forecast-score/index.ts';
import { degradationCalculator } from '../../src/degradation/calculator.ts';
import { RIVAL_STOPS, RIVAL_STOPS_CONFIG, rivalStopsAsOf, type RivalStopsOutput } from '../../src/rival-stops/index.ts';
import { rivalStopsCalculator as unguarded } from '../../src/rival-stops/calculator.ts';
import { SESSION_REMAINING, type SessionRemaining } from '../../src/session-remaining/index.ts';
import { sessionRemainingCalculator } from '../../src/session-remaining/calculator.ts';
import { GAPS } from '../../src/gaps/index.ts';
import { gapsOf } from '../gaps/output.ts';
import { TYRE_LIFE, type TyreLife, type TyreLifeOutput } from '../../src/tyre-life/index.ts';
import { tyreLifeCalculator } from '../../src/tyre-life/calculator.ts';
import { TRACK_WETNESS } from '../../src/track-wetness/index.ts';
import { trackWetnessCalculator } from '../../src/track-wetness/calculator.ts';
import { TYRE_MODEL, tyreModelCalculator } from '../../src/tyre-model/index.ts';
import type { TyreModelCar, TyreModelOutput } from '@pitwall/domain';
import { declaredModelOf, generatorWear, onModel, plainModelCar, withGameSets, type DeclaredModel } from '../tyre-model/support.ts';
import { startingPoint } from '../race-forecast/start.ts';
import { startOfStops } from '../race-monte-carlo/rival-plan.ts';
import { carState, lap } from '../../../../test-support/builders/index.ts';
import type { BuilderRace } from '../../../../test-support/builders/long-race.ts';
import { generateRace, GENERATOR_DEFAULTS, type GeneratorParams } from '../../../../test-support/race-generator/index.ts';
import { UndeclaredReadError } from '../../../engine/test/support/guarded-input.ts';
import { engineShaped } from '../engine-shaped.ts';
import { guardedQuick, NONE, openSpan, PRACTICE, RACE, situatedView } from '../situated.ts';
import { behaviourExport, CALCULATORS, loadUnitFolders } from '../units.ts';

/**
 * The calculator as the rows run it. Its guarded view (C41) has its own test below (R4) besides the generic one: the
 * rows stay unguarded so each fails on its own behaviour.
 */
const rivalStops = unguarded;

const SPREAD = RIVAL_STOPS_CONFIG.defaults.noPeerSpreadLaps;
const TOTAL_LAPS = 50;

// ---------------------------------------------------------------------------------------------------------------------
// The generated race (R1, R2): 8 cars on mediums, each stopping once for hards at tyre age 18 ± 2.

/** The in laps of the field, car by car: after the fifth stop (laps 16, 17, 18, 18, 18) the peers' median age is 18. */
const STOP_LAPS = [16, 17, 18, 18, 18, 19, 20, 20];
/**
 * Ported in SP4.3b Task 7 (F3, overdue windows spread past the current lap): R1's runner was car 7, whose mediums are
 * older than every peer's stop age when five peers have stopped (overdue), so its window collapsed onto the lap it is on
 * and the old assertion read the defect. Car 8 is added (hards, then mediums from lap 7: 12 laps old then, not
 * overdue) as R1's runner, its wear 2.5 times the compound's so its mediums do not last to the flag (no `toFlag`).
 */
const PARAMS: GeneratorParams = {
  ...GENERATOR_DEFAULTS,
  cars: STOP_LAPS.length + 1,
  laps: 24,
  field: [
    ...STOP_LAPS.map((stopLap, i) => ({ ...GENERATOR_DEFAULTS.field[i]!, human: false, stops: [{ lap: stopLap, compound: 'hard' as const }], startCompound: 'medium' as const })),
    { ...GENERATOR_DEFAULTS.field[STOP_LAPS.length]!, human: false, wearFactor: 2.5, stops: [{ lap: 6, compound: 'medium' }], startCompound: 'hard' },
  ],
};

/**
 * The race model's values `tyre-model` reads (simulator switch Task G; R92): the race's empty run snapshot with the
 * generator's wear rates planted (`generatorWear`: each car's `wearFactor` its driver's factor) on the game's sets, once per race.
 */
const models = new WeakMap<BuilderRace, DeclaredModel>();
function modelOf(race: BuilderRace): DeclaredModel {
  let m = models.get(race);
  if (m === undefined) {
    const last = withGameSets(race.viewAt(race.lastFrame));
    m = declaredModelOf(last, generatorWear(last, PARAMS));
    models.set(race, m);
  }
  return m;
}

/** The upstream units' outputs at frame `frame`, as the scheduled run has them then: `gaps` (for `session-remaining`, SP4.3c Task 6), `degradation`, `tyre-life`, `session-remaining`. */
function upstreamAt(race: BuilderRace, frame: number): Map<string, unknown> {
  const outputs = new Map<string, unknown>();
  outputs.set(GAPS, gapsOf(race.viewAt(frame, { outputs })));
  outputs.set(DEGRADATION, degradationCalculator.compute(race.viewAt(frame, { outputs })));
  // SP4.3c Task 12: tyre-life reads tyre-model (its rates and limit), rival-stops reads both
  outputs.set(TRACK_WETNESS, trackWetnessCalculator.compute(race.viewAt(frame, { outputs })));
  // simulator switch Task G: tyre-model reads the race model's values (the generator's wear rates on the game's sets)
  outputs.set(TYRE_MODEL, tyreModelCalculator.compute(onModel(withGameSets(race.viewAt(frame, { outputs })), modelOf(race))));
  outputs.set(TYRE_LIFE, tyreLifeCalculator.compute(race.viewAt(frame, { outputs })));
  outputs.set(SESSION_REMAINING, sessionRemainingCalculator.compute(race.viewAt(frame, { outputs })));
  return outputs;
}

/**
 * The race's last view as a source the projection module can cut (`projectionAsOf`): the generator's views keep no
 * append frames, so each entry's is the first frame whose view holds it (every list only grows in a generated race).
 */
function cutSource(race: BuilderRace): MembershipSource {
  const appendedAt: Record<string, number[]> = {};
  for (let frame = 1; frame <= race.lastFrame; frame++) {
    const lengths = projectionLengths(race.viewAt(frame).history);
    for (const [list, n] of Object.entries(lengths)) {
      const frames = (appendedAt[list] ??= []);
      while (frames.length < (n ?? 0)) frames.push(frame);
    }
  }
  const last = race.viewAt(race.lastFrame);
  return { history: { ...last.history, appendedAt }, situation: last.situation };
}

/** The leader's crossing frames: the first frame of each of its laps. */
const crossingFrames = (race: BuilderRace): number[] =>
  Array.from({ length: race.laps }, (_, i) => race.framesOfLap(i + 1)[0]).filter((f): f is number => f !== undefined);

let race: BuilderRace;
let source: MembershipSource;

beforeAll(() => {
  race = generateRace(PARAMS, 11).race;
  source = cutSource(race);
});

describe('rival-stops on a generated race', () => {
  it('R1 recovers the generator\'s parameters within its noise: a medium runner\'s window mid within 1 lap of 18 after five peers stopped', () => {
    // the first leader crossing on which five medium stints are in the projection (ported, Task 7 F3: car 8's hard stint
    // is in it too)
    const mediums = (f: number): number => race.viewAt(f).history.stints.filter((s) => s.visualCompound === 'medium').length;
    const frame = crossingFrames(race).find((f) => mediums(f) >= 5);
    expect(frame).toBeDefined();
    const view = race.viewAt(frame!, { outputs: upstreamAt(race, frame!) });
    // car 8 runs the mediums it fitted after lap 6 and has not stopped off them (ported, Task 7 F3: car 7 was overdue)
    const runner = carId(8);
    expect(view.history.stints.filter((s) => s.carId === runner).map((s) => s.visualCompound)).toEqual(['hard']);
    const stop = rivalStops.compute(view)[runner]!;
    expect(stop.basis).toBe('peers');
    expect(stop.window.known).toBe(true);
    if (!stop.window.known) return;
    const { lowLap, midLap, highLap } = stop.window.value;
    // the set's age at the window's mid lap: its age at the end of its newest lap, plus the laps from there to the mid
    const newest = view.history.laps.filter((l) => l.carId === runner).reduce((a, b) => (b.lapNumber > a.lapNumber ? b : a));
    const ageAtMid = newest.tyreAgeAtStart + 1 + midLap - newest.lapNumber;
    expect(Math.abs(ageAtMid - 18)).toBeLessThanOrEqual(1);
    expect(lowLap).toBeLessThanOrEqual(midLap);
    expect(midLap).toBeLessThanOrEqual(highLap);
  });

  it('the cut source gives the generator\'s projection at every leader crossing (the helper R2 rests on)', () => {
    for (const frame of crossingFrames(race)) {
      const cut = projectionAsOf(source, frame).history;
      const view = race.viewAt(frame).history;
      expect(cut.laps).toEqual(view.laps);
      expect(cut.stints).toEqual(view.stints);
      expect(cut.pitStops).toEqual(view.pitStops);
    }
  });

  it('R2 as of frame N equals the scheduled run at every leader crossing frame', () => {
    const frames = crossingFrames(race);
    expect(frames.length).toBe(PARAMS.laps);
    for (const frame of frames) {
      const outputs = upstreamAt(race, frame);
      const view = race.viewAt(frame, { outputs });
      const cut = projectionAsOf(source, frame);
      const asOf = rivalStopsAsOf({ ...asOfNow(view), history: cut.history, situation: cut.situation, frame, outputs });
      expect(asOf, `frame ${frame}`).toEqual(unguarded.compute(view));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Builder views (rows 2-6, R3).

const K = <T>(value: T): Known<T> => known(value, 0);

/**
 * A car's tyre outputs (ported in SP4.3c Task 12): `tyre-life`'s set (`lapsToLimit`, every corner the same) and
 * `tyre-model`'s car (each compound's fresh-set life `fresh`; its fresh sets `freshSets`, hidden by default as a rival's
 * are under realism, C8).
 */
type Life = { set: TyreLife; model: TyreModelCar };
function life(lapsToLimit: number, fresh: Partial<Record<NoiseCompound, number>>, freshSets: Partial<Record<NoiseCompound, number>> | Known<number> = unknown('realism')): Life {
  const corner = { wearPct: K(10), ratePctPerLap: K(2), lapsToLimit: K(lapsToLimit) };
  return {
    set: { corners: { fl: corner, fr: corner, rl: corner, rr: corner }, lapsToLimit: K(lapsToLimit), limitPct: 70, gameLifeSpanLaps: unknown('notReceived') },
    model: plainModelCar({ lives: fresh, freshSets }),
  };
}

const ACTUAL = { soft: 'C3', medium: 'C2', hard: 'C1', inter: 'inter', wet: 'wet' } as const;

/** One car's race so far: its stints (first lap and compound each; the last one runs on), `completed` laps, its stops between them. */
type CarRace = { car: number; stints: { from: number; compound: NoiseCompound }[]; completed: number; rule?: 'required' | 'waived'; life: Life; sets?: TyreSet[] };

/** The car's laps 1..completed, each on the set of its stint (tyre age at start counting from the stint's first lap). */
function lapsOf(r: CarRace): LapRecord[] {
  return Array.from({ length: r.completed }, (_, i) => {
    const n = i + 1;
    const stint = r.stints.findLast((s) => s.from <= n)!;
    const next = r.stints.find((s) => s.from > n);
    return lap({
      carId: carId(r.car),
      lapNumber: n,
      completedAt: n * 90_000 + r.car * 100,
      visualCompound: stint.compound,
      actualCompound: ACTUAL[stint.compound],
      tyreAgeAtStart: n - stint.from,
      inLap: next !== undefined && next.from === n + 1,
      outLap: n > 1 && stint.from === n,
      positionAtEnd: r.car + 1,
      frame: n * 20 + r.car,
    });
  });
}

/** The car's closed stints (each ended by a stop) and its pit stops. */
function stopsOf(r: CarRace): { stints: StintRecord[]; pitStops: PitStopRecord[] } {
  const stints: StintRecord[] = [];
  const pitStops: PitStopRecord[] = [];
  r.stints.slice(1).forEach((next, i) => {
    const before = r.stints[i]!;
    const inLap = next.from - 1;
    const exit = inLap * 90_000 + 25_000;
    stints.push({ carId: carId(r.car), firstLap: before.from, lastLap: inLap, actualCompound: ACTUAL[before.compound], visualCompound: before.compound, tyreAgeAtFitting: 0, frame: inLap * 20 + 10 });
    pitStops.push({ carId: carId(r.car), lap: inLap, pitLaneEntry: exit - 22_000, pitLaneExit: exit, pitLaneTimeMs: 22_000, stationaryTimeMs: 2_500, flag: 'green', penaltyServed: false, frame: inLap * 20 + 10 });
  });
  return { stints, pitStops };
}

const byFrame = <T extends { frame: number }>(list: T[]): T[] => [...list].sort((a, b) => a.frame - b.frame);

/** The race view of `cars`: their laps, stints and stops in the projection, their compound-rule and car-driver spans open, `tyre-life`'s output and the laps left. */
function raceView(cars: CarRace[], o: { phase?: typeof RACE; shaped?: boolean } = {}): EngineView {
  const laps = byFrame(cars.flatMap(lapsOf));
  const stops = cars.map(stopsOf);
  const leaderLaps = Math.max(...cars.map((c) => c.completed));
  const states: CarState[] = cars.map((r) => {
    const stint = r.stints.at(-1)!;
    return carState({
      id: carId(r.car),
      timing: { lap: r.completed + 1, position: r.car + 1 },
      tyres: {
        visualCompound: stint.compound,
        actualCompound: ACTUAL[stint.compound],
        age: r.completed + 1 - stint.from,
        ...(r.sets && { sets: known({ sets: r.sets, fittedIdx: r.sets.findIndex((s) => s.fitted) }, 0) }),
      },
    });
  });
  const spans: OpenSpan[] = cars.flatMap((r) => [openSpan('compound-rule', r.rule ?? 'required', { car: r.car }), openSpan('car-driver', 'ai', { car: r.car })]);
  const tyreLife: TyreLifeOutput = Object.fromEntries(cars.map((r) => [carId(r.car), r.life.set]));
  const tyreModel: TyreModelOutput = Object.fromEntries(cars.map((r) => [carId(r.car), r.life.model]));
  const remaining: SessionRemaining = { basis: 'laps', lapsLeft: K(TOTAL_LAPS - leaderLaps), timeLeftMs: unknown('notApplicable') };
  return situatedView({
    phase: o.phase ?? RACE,
    cars: states,
    session: { totalLaps: TOTAL_LAPS },
    sessionTime: (leaderLaps + 0.1) * 90_000,
    history: {
      laps: o.shaped ? engineShaped(laps) : laps,
      stints: byFrame(stops.flatMap((s) => s.stints)),
      pitStops: byFrame(stops.flatMap((s) => s.pitStops)),
    },
    spans,
    outputs: new Map<string, unknown>([
      [TYRE_LIFE, tyreLife],
      [TYRE_MODEL, tyreModel],
      [SESSION_REMAINING, remaining],
    ]),
  });
}

/**
 * The plain forecast's policies (forecast-score's `forecastPolicies`) on a starting point of `cars` slots that carries
 * `stops` as forecast-field maps them (`startOfStops`), the leader on lap `completed + 1` of `TOTAL_LAPS` (ported in
 * SP4.3c Task 18, O9: the policies are the one rival plain policy over the starting point).
 */
const plainPolicies = (stops: RivalStopsOutput, cars: number, completed: number): Policy[] =>
  forecastPolicies(startOfStops(startingPoint({ lap: completed + 1, lapsTotal: TOTAL_LAPS, cars: Array.from({ length: cars }, () => ({})) }), stops));

const stopOf = (out: RivalStopsOutput, car: number): RivalStop => {
  const stop = out[carId(car)];
  expect(stop, `car ${car} has an entry`).toBeDefined();
  return stop!;
};

/** The odds above 0, by compound. */
const oddsOf = (stop: RivalStop): Record<string, number> => {
  expect(stop.nextCompound.known).toBe(true);
  if (!stop.nextCompound.known) return {};
  return Object.fromEntries(Object.entries(stop.nextCompound.value).filter(([, p]) => (p ?? 0) > 0)) as Record<string, number>;
};

const MEDIUM_FROM_1 = [{ from: 1, compound: 'medium' as const }];

describe('rival-stops rows', () => {
  it('row 2: before any peer stop the window is tyre-life\'s predicted life ± noPeerSpreadLaps, basis tyreLife', () => {
    // three cars on fresh mediums from lap 1, 5 laps done; each set reaches its limit at the end of lap 20 (15 laps from
    // the end of lap 5, a fresh medium's life 20 laps)
    const cars = [0, 1, 2].map((car): CarRace => ({ car, stints: MEDIUM_FROM_1, completed: 5, life: life(15, { medium: 20, hard: 30, soft: 12 }) }));
    const out = rivalStops.compute(raceView(cars));
    for (const car of [0, 1, 2]) {
      const stop = stopOf(out, car);
      expect(stop.basis).toBe('tyreLife');
      expect(stop.window).toMatchObject({ known: true, value: { lowLap: 20 - SPREAD, midLap: 20, highLap: 20 + SPREAD, toFlag: false } });
      expect(stop.owesStop).toMatchObject({ known: true, value: true });
    }
  });

  it('row 3: a car owing no stop and with life to the flag gets toFlag, basis noStop', () => {
    // both stopped at the end of lap 20, medium to hard (compound rule waived), 40 laps done of 50: car 0's hards last
    // 25 more laps (to the flag), car 1's only 5 (a fresh hard's life 25 laps from lap 21: its in lap 45)
    const twoStints = [{ from: 1, compound: 'medium' as const }, { from: 21, compound: 'hard' as const }];
    const out = rivalStops.compute(
      raceView([
        { car: 0, stints: twoStints, completed: 40, rule: 'waived', life: life(25, { medium: 20, hard: 45 }) },
        { car: 1, stints: twoStints, completed: 40, rule: 'waived', life: life(5, { medium: 20, hard: 25 }) },
      ]),
    );
    const toFlag = stopOf(out, 0);
    expect(toFlag.owesStop).toMatchObject({ known: true, value: false });
    expect(toFlag.basis).toBe('noStop');
    expect(toFlag.window).toMatchObject({ known: true, value: { toFlag: true, highLap: TOTAL_LAPS } });
    // owing no stop is not enough: a set that does not last to the flag still needs a stop
    const short = stopOf(out, 1);
    expect(short.owesStop).toMatchObject({ known: true, value: false });
    expect(short.basis).not.toBe('noStop');
    expect(short.window).toMatchObject({ known: true, value: { toFlag: false, midLap: 45 } });
  });

  it('row 4: a car out of sets gets toFlag', () => {
    // car 0 (ours: its sets are known) owes its stop and its mediums last 10 more laps, but no other set is left to fit:
    // tyre-model counts no fresh set of any compound (ported in SP4.3c Task 12: availability is tyre-model's `freshSets`)
    const out = rivalStops.compute(
      raceView([
        { car: 0, stints: MEDIUM_FROM_1, completed: 10, life: life(10, { medium: 20, hard: 30 }, {}) },
        { car: 1, stints: MEDIUM_FROM_1, completed: 10, life: life(10, { medium: 20, hard: 30 }) },
      ]),
    );
    expect(stopOf(out, 0).window).toMatchObject({ known: true, value: { toFlag: true, highLap: TOTAL_LAPS } });
    // the same car with sets of unknown count (a rival under realism) keeps its window
    expect(stopOf(out, 1).window).toMatchObject({ known: true, value: { toFlag: false, midLap: 20 } });
  });

  it("row 10b (SP4.3c Task 12): the next compound's odds follow tyre-model's freshSets, with no read of the tyres sets", () => {
    // car 0 on its first mediums, no peer stop: without counts the unused dry compounds evenly (soft, hard); with
    // freshSets soft 0, hard 2 only the hard
    const counted = rivalStops.compute(raceView([{ car: 0, stints: MEDIUM_FROM_1, completed: 5, life: life(15, { medium: 20, hard: 30, soft: 12 }, { hard: 2, medium: 1 }) }]));
    expect(oddsOf(stopOf(counted, 0))).toEqual({ hard: 1 });
    const hidden = rivalStops.compute(raceView([{ car: 0, stints: MEDIUM_FROM_1, completed: 5, life: life(15, { medium: 20, hard: 30, soft: 12 }) }]));
    expect(oddsOf(stopOf(hidden, 0))).toEqual({ soft: 0.5, hard: 0.5 });
  });

  it('row 5: the window is capped by the laps left', () => {
    // 40 laps done of 50, no peer stop, the mediums reach their limit at the end of lap 52: 48 .. 52 .. 56, capped at 50
    const out = rivalStops.compute(raceView([{ car: 0, stints: MEDIUM_FROM_1, completed: 40, life: life(12, { medium: 52, hard: 60 }) }]));
    const stop = stopOf(out, 0);
    expect(stop.basis).toBe('tyreLife');
    expect(stop.window).toMatchObject({ known: true, value: { lowLap: 52 - SPREAD, midLap: TOTAL_LAPS, highLap: TOTAL_LAPS } });
  });

  describe('row 6: next-compound odds from this race\'s peers\' choices, else the compound rule\'s required types', () => {
    it('from the peers\' choices: three of four peers fitted hards, one softs', () => {
      const peer = (car: number, compound: NoiseCompound): CarRace => ({
        car,
        stints: [{ from: 1, compound: 'medium' }, { from: 19, compound }],
        completed: 20,
        rule: 'waived',
        life: life(20, { medium: 18, hard: 30, soft: 12 }),
      });
      const out = rivalStops.compute(
        raceView([
          { car: 0, stints: MEDIUM_FROM_1, completed: 20, life: life(2, { medium: 22, hard: 30, soft: 12 }) },
          peer(1, 'hard'),
          peer(2, 'hard'),
          peer(3, 'hard'),
          peer(4, 'soft'),
        ]),
      );
      expect(oddsOf(stopOf(out, 0))).toEqual({ hard: 0.75, soft: 0.25 });
    });

    it('before any peer stop: the dry compounds the compound rule still requires, evenly', () => {
      const out = rivalStops.compute(
        raceView([
          { car: 0, stints: MEDIUM_FROM_1, completed: 5, life: life(15, { medium: 20, hard: 30, soft: 12 }) },
          { car: 1, stints: [{ from: 1, compound: 'soft' }], completed: 5, life: life(7, { medium: 20, hard: 30, soft: 12 }) },
        ]),
      );
      expect(oddsOf(stopOf(out, 0))).toEqual({ soft: 0.5, hard: 0.5 });
      expect(oddsOf(stopOf(out, 1))).toEqual({ medium: 0.5, hard: 0.5 });
    });

    it('the odds sum to 1', () => {
      const out = rivalStops.compute(raceView([{ car: 0, stints: MEDIUM_FROM_1, completed: 5, life: life(15, { medium: 20 }) }]));
      const odds = oddsOf(stopOf(out, 0));
      expect(Object.values(odds).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    });
  });

  it('notApplicable outside the race phase (weekend-phase row)', () => {
    // ported in SP4.3d2 Task 6: qualifying has its own row (`byStartCompound`, `qualifying.test.ts`)
    for (const phase of [PRACTICE, NONE]) {
      const out = rivalStops.compute(raceView([{ car: 0, stints: MEDIUM_FROM_1, completed: 5, life: life(15, { medium: 20 }) }], { phase: phase as typeof RACE }));
      const stop = stopOf(out, 0);
      expect(stop.window, phase.kind).toEqual(unknown('notApplicable'));
      expect(stop.nextCompound, phase.kind).toEqual(unknown('notApplicable'));
      expect(stop.owesStop, phase.kind).toEqual(unknown('notApplicable'));
    }
  });

  it('R3 rewind: after a flashback the output equals a run without the undone frames (C33)', () => {
    // engine-shaped laps (provisional, then confirmed); car 1 stops at the end of lap 18; a flashback to lap 16 undoes it
    const at = (completed: number): CarRace[] => [
      { car: 0, stints: MEDIUM_FROM_1, completed, life: life(20 - completed, { medium: 20, hard: 30 }) },
      { car: 1, stints: completed > 18 ? [{ from: 1, compound: 'medium' }, { from: 19, compound: 'hard' }] : MEDIUM_FROM_1, completed, rule: completed > 18 ? 'waived' : 'required', life: life(20 - completed, { medium: 20, hard: 30 }) },
    ];
    const full = raceView(at(20), { shaped: true });
    expect(stopOf(rivalStops.compute(full), 0).basis).toBe('peers');
    const never = raceView(at(16), { shaped: true });
    const rewound: EngineView = { ...never, delta: { before: projectionLengths(full.history), after: projectionLengths(never.history), rewound: { frameId: 16 * 20, at: never.live.sessionTime } } };
    const out = rivalStops.compute(rewound);
    expect(out).toEqual(rivalStops.compute(never));
    expect(stopOf(out, 0).basis).toBe('tyreLife');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// SP4.3b Task 7 (F3): an overdue car's window spreads past the current lap. A car that has completed lap n is on lap
// n + 1 (the forecast's start lap); its next lap is n + 2. It is overdue when its window's high lap, by the peers' stop
// ages or tyre-life, falls before its next lap.

/** The overdue scenario at `completed` laps: car 0 on its first mediums; cars 1-3 stopped off mediums at ages 16, 17, 18 (in laps 16-18), onto hards. */
function overdueField(completed: number, extra: CarRace[] = []): CarRace[] {
  const peer = (car: number, inLap: number): CarRace => ({
    car,
    stints: [{ from: 1, compound: 'medium' }, { from: inLap + 1, compound: 'hard' }],
    completed,
    rule: 'waived',
    life: life(10, { medium: 18, hard: 30 }),
  });
  return [{ car: 0, stints: MEDIUM_FROM_1, completed, life: life(0, { medium: 18, hard: 30 }) }, peer(1, 16), peer(2, 17), peer(3, 18), ...extra];
}

describe('rival-stops: overdue windows (SP4.3b Task 7, F3)', () => {
  it('the overdue spread defaults: mid +2 laps, high +5 laps (pitwall estimate)', () => {
    expect(RIVAL_STOPS_CONFIG.defaults).toMatchObject({ overdueMidLaps: 2, overdueSpreadLaps: 5 });
  });

  it('an overdue car\'s window spreads past the current lap: low next lap, mid +2, high +5', () => {
    // 25 laps done (on lap 26, next lap 27); the peers' highest stop age 18 puts the high lap at 18, before lap 27
    const out = rivalStops.compute(raceView(overdueField(25)));
    const stop = stopOf(out, 0);
    expect(stop.basis).toBe('peers');
    expect(stop.window).toMatchObject({ known: true, value: { lowLap: 27, midLap: 29, highLap: 32, toFlag: false } });
  });

  it('the spread is capped at the flag', () => {
    // 46 laps done of 50 (next lap 48): 48 .. 50 .. 53, capped at 50
    const stop = stopOf(rivalStops.compute(raceView(overdueField(46))), 0);
    expect(stop.basis).toBe('peers');
    expect(stop.window).toMatchObject({ known: true, value: { lowLap: 48, midLap: TOTAL_LAPS, highLap: TOTAL_LAPS, toFlag: false } });
  });

  it('a car that has just stopped is not overdue and gets no stop on the next lap', () => {
    // car 4 stops off its mediums at the end of lap 20 (age 20, past every peer's), onto hards whose life is 20 laps
    const stopped = (completed: number): CarRace => ({ car: 4, stints: [{ from: 1, compound: 'medium' }, { from: 21, compound: 'hard' }], completed, rule: 'waived', life: life(20, { medium: 18, hard: 21 }) });
    // its in lap done (its stint closed, the new set not yet in the projection), then its out lap done
    for (const completed of [20, 21]) {
      const stop = stopOf(rivalStops.compute(raceView(overdueField(completed, [stopped(completed)]))), 4);
      const nextLap = completed + 2;
      if (stop.window.known) expect(stop.window.value.lowLap, `${completed} laps done`).toBeGreaterThan(nextLap);
    }
    // on its out lap's end its hards are 1 lap old: the window is tyre-life's, about lap 41
    const out = stopOf(rivalStops.compute(raceView(overdueField(21, [stopped(21)]))), 4);
    expect(out.window).toMatchObject({ known: true, value: { toFlag: false } });
  });

  it('a plain forecast at an overdue car\'s lap does not stop it on the start lap', () => {
    // the plain forecast's policies (forecast-score's `forecastPolicies`, one stop on the window's mid lap) without the
    // start-lap work-around (no `onLap`, 4.3a F7): the overdue car on lap 26 stops at the end of a later lap
    const stops = rivalStops.compute(raceView(overdueField(25)));
    const policy = plainPolicies(stops, 4, 25)[0]!;
    expect(policy.stops).toHaveLength(1);
    expect(policy.stops[0]!.lap).toBeGreaterThan(26);
  });

  it('rewind: output equals a run without the undone frames (C33)', () => {
    // car 5 stops off its mediums at the end of lap 27 (age 27); a flashback to lap 25 undoes it
    const car5 = (completed: number): CarRace => ({
      car: 5,
      stints: completed > 27 ? [{ from: 1, compound: 'medium' }, { from: 28, compound: 'hard' }] : MEDIUM_FROM_1,
      completed,
      rule: completed > 27 ? 'waived' : 'required',
      life: life(10, { medium: 18, hard: 30 }),
    });
    const full = raceView(overdueField(30, [car5(30)]), { shaped: true });
    const never = raceView(overdueField(25, [car5(25)]), { shaped: true });
    const rewound: EngineView = { ...never, delta: { before: projectionLengths(full.history), after: projectionLengths(never.history), rewound: { frameId: 25 * 20, at: never.live.sessionTime } } };
    const out = rivalStops.compute(rewound);
    expect(out).toEqual(rivalStops.compute(never));
    // and the run without the undone frames spreads car 0's overdue window: 27 .. 29 .. 32
    expect(stopOf(out, 0).window).toMatchObject({ known: true, value: { lowLap: 27, midLap: 29, highLap: 32 } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// SP4.3b Task 11d (U9 Q1 A, phantom rival stops). The compound-rule sub-machine holds `required` for the whole dry race
// (the rule applies); whether a car met it by running two dry compounds is the shared helper's judgement (C43), so the
// rows below give every car `required`, as the machine does. An overdue window is taken once the peers' median stop age
// has passed, not only their highest.

/** A car that ran softs on laps 1-12, then mediums: two dry compounds, the rule still `required` by the machine. */
const SOFT_THEN_MEDIUM = [{ from: 1, compound: 'soft' as const }, { from: 13, compound: 'medium' as const }];
const MEDIUM_THEN_HARD = (inLap: number) => [{ from: 1, compound: 'medium' as const }, { from: inLap + 1, compound: 'hard' as const }];

describe('rival-stops: the compound rule met and the median overdue (SP4.3b Task 11d)', () => {
  it('row 1: a car that has run soft then medium does not owe a stop: its window is toFlag (or tyre-life\'s), not a stop', () => {
    // 30 laps done of 50: car 0's mediums last 25 more laps (to the flag), car 1's only 5 (its limit at the end of lap 35)
    const out = rivalStops.compute(
      raceView([
        { car: 0, stints: SOFT_THEN_MEDIUM, completed: 30, rule: 'required', life: life(25, { soft: 12, medium: 40, hard: 45 }) },
        { car: 1, stints: SOFT_THEN_MEDIUM, completed: 30, rule: 'required', life: life(5, { soft: 12, medium: 22, hard: 45 }) },
      ]),
    );
    const lasts = stopOf(out, 0);
    expect(lasts.owesStop).toMatchObject({ known: true, value: false });
    expect(lasts.basis).toBe('noStop');
    expect(lasts.window).toMatchObject({ known: true, value: { toFlag: true, highLap: TOTAL_LAPS } });
    // a set that does not last still needs a stop, by tyre-life (no peer has stopped off mediums)
    const short = stopOf(out, 1);
    expect(short.owesStop).toMatchObject({ known: true, value: false });
    expect(short.basis).toBe('tyreLife');
    expect(short.window).toMatchObject({ known: true, value: { toFlag: false, midLap: 35 } });
  });

  it('row 2: a car on its first dry compound with the rule required owes a stop', () => {
    // its mediums would last to the flag (25 more laps from lap 30), but the rule is not met: no toFlag
    const out = rivalStops.compute(raceView([{ car: 0, stints: MEDIUM_FROM_1, completed: 30, rule: 'required', life: life(25, { medium: 55, hard: 45 }) }]));
    const stop = stopOf(out, 0);
    expect(stop.owesStop).toMatchObject({ known: true, value: true });
    expect(stop.basis).not.toBe('noStop');
    expect(stop.window).toMatchObject({ known: true, value: { toFlag: false } });
    // a car with only inters behind it (fitted before the lights out, the rule still required) owes its stop too
    const inter = stopOf(rivalStops.compute(raceView([{ car: 0, stints: [{ from: 1, compound: 'inter' }, { from: 6, compound: 'medium' }], completed: 30, rule: 'required', life: life(25, { medium: 55 }) }])), 0);
    expect(inter.owesStop).toMatchObject({ known: true, value: true });
    expect(inter.window).toMatchObject({ known: true, value: { toFlag: false } });
  });

  it('row 3: a car whose peers\' median age has passed but the high age has not gets the overdue window (next lap, +2, +5), not a stop at the end of the current lap', () => {
    // car 0 ran mediums on laps 1-10 and fresh mediums from lap 11 (one dry compound: it owes its stop); 30 laps done, on
    // lap 31, next lap 32, its mediums 20 laps old. The peers stopped off mediums at ages 8, 10 and 24: the median (10)
    // put the stop at lap 20, passed; the high (24) puts it at lap 34, not passed.
    const peer = (car: number, inLap: number): CarRace => ({ car, stints: MEDIUM_THEN_HARD(inLap), completed: 30, rule: 'required', life: life(20, { medium: 18, hard: 45 }) });
    const out = rivalStops.compute(
      raceView([
        { car: 0, stints: [{ from: 1, compound: 'medium' }, { from: 11, compound: 'medium' }], completed: 30, rule: 'required', life: life(0, { medium: 18, hard: 45 }) },
        peer(1, 8),
        peer(2, 10),
        peer(3, 24),
      ]),
    );
    const stop = stopOf(out, 0);
    expect(stop.owesStop).toMatchObject({ known: true, value: true });
    expect(stop.basis).toBe('peers');
    const next = 32;
    const { overdueMidLaps, overdueSpreadLaps } = RIVAL_STOPS_CONFIG.defaults;
    expect(stop.window).toMatchObject({ known: true, value: { lowLap: next, midLap: next + overdueMidLaps, highLap: next + overdueSpreadLaps, toFlag: false } });
  });

  it('row 4: a car two laps into a new set is not boxed again', () => {
    // car 4 stopped off its mediums at the end of lap 20 onto hards; 22 laps done, on lap 23, its hards 2 laps old and
    // lasting to the flag. Two peers stopped off hards after 1 lap (the median age 1, passed), one after 20 laps.
    const shortHard = (car: number): CarRace => ({ car, stints: [{ from: 1, compound: 'hard' }, { from: 2, compound: 'medium' }], completed: 22, rule: 'required', life: life(10, { medium: 30, hard: 45 }) });
    const view = raceView([
      shortHard(1),
      shortHard(2),
      { car: 3, stints: [{ from: 1, compound: 'hard' }, { from: 21, compound: 'medium' }], completed: 22, rule: 'required', life: life(25, { medium: 30, hard: 45 }) },
      { car: 4, stints: MEDIUM_THEN_HARD(20), completed: 22, rule: 'required', life: life(30, { medium: 20, hard: 45 }) },
    ]);
    const stop = stopOf(rivalStops.compute(view), 4);
    expect(stop.owesStop).toMatchObject({ known: true, value: false });
    expect(stop.basis).toBe('noStop');
    expect(stop.window).toMatchObject({ known: true, value: { toFlag: true, highLap: TOTAL_LAPS } });
    // the plain forecast (forecast-score's policies) does not stop it
    expect(plainPolicies(rivalStops.compute(view), 5, 22)[4]!.stops).toEqual([]);
  });

  it('row 6: a plain forecast over a builder race where every car has met the rule predicts no further stops', () => {
    // six cars, each on mediums to its in lap (18 .. 23), then hards lasting to the flag; 30 laps done of 50
    const cars = [18, 19, 20, 21, 22, 23].map((inLap, car): CarRace => ({ car, stints: MEDIUM_THEN_HARD(inLap), completed: 30, rule: 'required', life: life(22, { medium: 20, hard: 45 }) }));
    const stops = rivalStops.compute(raceView(cars));
    for (const car of cars.keys()) expect(stopOf(stops, car).owesStop, `car ${car}`).toMatchObject({ known: true, value: false });
    const policies = plainPolicies(stops, cars.length, 30);
    expect(policies.map((p) => p.stops)).toEqual(cars.map(() => []));
  });

  it('R1 rewind: after a flashback undoing a car\'s second compound, the output equals a run without the undone frames (C33)', () => {
    // car 1 stops off its mediums at the end of lap 27 onto hards; a flashback to lap 25 undoes it. Car 0 met the rule.
    const at = (completed: number): CarRace[] => [
      { car: 0, stints: SOFT_THEN_MEDIUM, completed, rule: 'required', life: life(50 - completed, { soft: 12, medium: 40, hard: 45 }) },
      { car: 1, stints: completed > 27 ? MEDIUM_THEN_HARD(27) : MEDIUM_FROM_1, completed, rule: 'required', life: life(50 - completed, { medium: 55, hard: 45 }) },
    ];
    const full = raceView(at(30), { shaped: true });
    expect(stopOf(rivalStops.compute(full), 1).owesStop).toMatchObject({ known: true, value: false });
    const never = raceView(at(25), { shaped: true });
    const rewound: EngineView = { ...never, delta: { before: projectionLengths(full.history), after: projectionLengths(never.history), rewound: { frameId: 25 * 20, at: never.live.sessionTime } } };
    const out = rivalStops.compute(rewound);
    expect(out).toEqual(rivalStops.compute(never));
    // without the undone stop car 1 owes it again; car 0 still runs to the flag
    expect(stopOf(out, 1).owesStop).toMatchObject({ known: true, value: true });
    expect(stopOf(out, 0).window).toMatchObject({ known: true, value: { toFlag: true } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// SP4.3c Task 18 (O5, research 22 §1.7): a car's tyre-type switch is the lap `tyre-model`'s `typeDeltaMs` of another
// type (the best fresh set of that type against the fitted set) is below 0: the AI switches on that lap. A car that
// has completed lap n is on lap n + 1; it switches at the end of it, onto the type whose delta is lowest. A delta of
// the car's own type (a fresher set of the same type) is no switch; a delta not known gives no switch (unknown: the
// simulator's lap-model fallback, O5).

/** `l` with `tyre-model`'s type deltas `deltas` (ms; a type not given unknown). */
function withDeltas(l: Life, deltas: Partial<Record<'slick' | 'inter' | 'wet', number>>): Life {
  const of = (t: 'slick' | 'inter' | 'wet'): Known<number> => (deltas[t] === undefined ? unknown('notReceived') : K(deltas[t]));
  return { ...l, model: { ...l.model, typeDeltaMs: { slick: of('slick'), inter: of('inter'), wet: of('wet') } } };
}

describe("rival-stops: the tyre-type switch from the game's delta (SP4.3c Task 18, O5)", () => {
  const mediums = (car: number, deltas: Partial<Record<'slick' | 'inter' | 'wet', number>>): CarRace => ({
    car,
    stints: MEDIUM_FROM_1,
    completed: 3,
    life: withDeltas(life(17, { medium: 20, hard: 30, soft: 12 }), deltas),
  });

  it('a rival whose inter delta turns −300 ms on lap 4 switches on lap 4, onto the inter', () => {
    // 3 laps done: on lap 4. Car 0's fresh inter reads −300 ms against its fitted mediums (its wet −100: the inter is lower)
    const out = rivalStops.compute(raceView([mediums(0, { inter: -300, wet: -100 }), mediums(1, { inter: 300, wet: 2_500 })]));
    const stop = stopOf(out, 0);
    expect(stop.switchLap).toMatchObject({ known: true, value: 4 });
    expect(stop.switchTo).toMatchObject({ known: true, value: 'inter' });
    // car 1's other types read above 0: no switch
    expect(stopOf(out, 1).switchLap.known).toBe(false);
    expect(stopOf(out, 1).switchTo.known).toBe(false);
  });

  it("a car on inters switches to slicks when the slick delta turns negative; its own type's delta is no switch", () => {
    const inters = (car: number, deltas: Partial<Record<'slick' | 'inter' | 'wet', number>>): CarRace => ({
      car,
      stints: [{ from: 1, compound: 'inter' }],
      completed: 7,
      life: withDeltas(life(17, { medium: 20, hard: 30, inter: 25 }), deltas),
    });
    const out = rivalStops.compute(raceView([inters(0, { slick: -500, wet: 3_000 }), inters(1, { slick: 1_600, inter: -200, wet: 3_000 })]));
    expect(stopOf(out, 0).switchLap).toMatchObject({ known: true, value: 8 });
    expect(stopOf(out, 0).switchTo).toMatchObject({ known: true, value: 'slick' });
    // car 1: a fresher inter reads −200 ms against its fitted inters; the slick +1.6 s (Silverstone, research 22 §1.8)
    expect(stopOf(out, 1).switchLap.known).toBe(false);
  });

  it('without a known delta there is no switch from the game (the lap model decides in the simulator)', () => {
    const out = rivalStops.compute(raceView([mediums(0, {})]));
    expect(stopOf(out, 0).switchLap.known).toBe(false);
    expect(stopOf(out, 0).switchTo.known).toBe(false);
    // the window and odds stay as before
    expect(stopOf(out, 0).window.known).toBe(true);
  });
});

describe('rival-stops in the generic tests (R4: C41, C44)', () => {
  it('the package registers it: a quick calculator on lapCompleted, picked up by the guarded-view test', () => {
    const calc = CALCULATORS.find((c) => c.id === RIVAL_STOPS);
    expect(calc).toBeDefined();
    expect(calc).toMatchObject({ kind: 'quick', cadence: 'lapCompleted' });
    expect(calc?.reads).toEqual(expect.arrayContaining(['stints', 'pitStops', 'laps', 'spans:compound-rule', 'spans:car-driver', 'spans:car-status', 'spans:weekend-phase', { calculator: TYRE_LIFE }, { calculator: TYRE_MODEL }]));
  });

  it('it computes through its guarded view: no read it does not declare (C41)', () => {
    const view = raceView([
      { car: 0, stints: MEDIUM_FROM_1, completed: 20, life: life(2, { medium: 22, hard: 30 }) },
      { car: 1, stints: [{ from: 1, compound: 'medium' }, { from: 19, compound: 'hard' }], completed: 20, rule: 'waived', life: life(20, { medium: 18, hard: 30 }) },
    ]);
    expect(() => guardedQuick(unguarded).compute(view)).not.toThrow(UndeclaredReadError);
    expect(guardedQuick(unguarded).compute(view)).toEqual(unguarded.compute(view));
  });

  it('its index exports a behaviour table over every sub-machine it reads, picked up by the completeness test', async () => {
    const folder = (await loadUnitFolders()).find((f) => f.unit === RIVAL_STOPS);
    expect(folder?.table, behaviourExport(RIVAL_STOPS)).toBeDefined();
    expect(Object.keys(folder?.table ?? {}).sort()).toEqual(['car-driver', 'car-status', 'compound-rule', 'weekend-phase']);
  });
});
