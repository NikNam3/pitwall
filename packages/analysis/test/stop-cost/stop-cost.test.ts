// `stop-cost` (race model Plan 2 Task C2; math §2.4; R41, R41b; C39, C43): a pit stop's cost per car and condition, for
// the car's driver role at the frame (the open car-driver span, C17, C26), read from the refined outputs of `pit-loss`
// and `pit-stop` (`<unit>-refined`, F8's `{ byProfile }`) per role through `profileFor` (C39). Fixture refined outputs
// (C84); no profile file is read.
//
// What each StopCost field reads (entry keys; math §2.4):
// - laneMs        `pit-loss.laneMs.<condition>` of the track (green, vsc, sc);
// - inLapShare    `pit-loss.inLapShare` of the track;
// - stationary    the stop-level mixture (R87): the track's `pit-stop.levelMs.<i>` and `.levelJitterMs`, the level
//                 probabilities the softmax of the track's `pit-stop.levelOdds.<i>` + the car's driver role's
//                 `pit-stop.driverLevelOdds.<i>` against level 3 (an unassigned human: `driver:defaults`, C62c);
// - releaseGapMs  `pit-stop.releaseGapMs` of that profile.
// `pit-stop.repairMs` enters no stop: none's policy says repair in Plan 2 (R41b).
import { carId, known, unknown, type Association, type CarId, type EntryKey, type FrameNumber, type Known, type ProfileId, type ProfileValue, type ProfilesView, type StopCost, type StopTimeMixture } from '@pitwall/domain';
import { asOfNow, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { carState, engineView, RACING } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import type { SetValues } from '../../src/lap-model/from-profiles.ts';
import { PIT_LOSS_REFINED } from '../../src/pit-loss/refined.ts';
import { PIT_STOP_REFINED } from '../../src/pit-stop/refined.ts';
import type { RefinedValues } from '../../src/shared/entries/refined.ts';
import { rolesOf } from '../../src/shared/model-values/index.ts';
import type { LapValues } from '../../src/shared/lap-formula/index.ts';
import { doubleStackWaitMs, STOP_COST, stopCostCalculator, stopCostOverLaps } from '../../src/stop-cost/index.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';

/** A profile value (a learned value's shape; the spreads are not read here). */
const pv = (value: number): ProfileValue => ({
  value: known(value, 0),
  total: 0,
  own: 0,
  df: 10,
  spreadKind: 'parameter',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
});

/**
 * The cars: slot 3 an AI driver now (its human drove frames 10–99, a handover; the AI from frame 100, open); slot 4 a
 * person (open human span); slot 5 a human unassigned (reads `driver:defaults`); slot 6 no car-driver span.
 */
const AI_CAR = carId(3);
const HUMAN_CAR = carId(4);
const UNASSIGNED = carId(5);
const NO_ROLE = carId(6);
const TRACK = 'track:15';
const ASSOCIATION: Association = {
  track: TRACK,
  car: [null, null, null, 'car:5', 'car:5', 'car:7', 'car:7'],
  tyre: { 18: 'tyre:18' },
  aiDriver: [null, null, null, 'driver:ai:9', 'driver:ai:12', 'driver:ai:14', 'driver:ai:15'],
  humanDriver: [null, null, null, 'driver:person:dr', 'driver:person:asym', null, null],
};

type Values = Record<ProfileId, Record<EntryKey, ProfileValue>>;
const values = (o: Record<ProfileId, Record<EntryKey, number>>): Values =>
  Object.fromEntries(Object.entries(o).map(([p, kv]) => [p, Object.fromEntries(Object.entries(kv).map(([k, v]) => [k, pv(v)]))]));

const LANE = { green: 16_500, vsc: 19_100, sc: 16_300 } as const;
const SHARE = 0.4;

/** The track's refined stop mixture (R87): three level times, the jitter, its odds of levels 1 and 2 against level 3. */
const LEVELS = [2480, 2910, 3340] as const;
const JITTER = 22;
const TRACK_ODDS = [-1.0, -0.5] as const;
/** Each driver role's refined odds relative to the track's. */
const ROLE_ODDS: Record<ProfileId, readonly [number, number]> = {
  'driver:ai:9': [0.3, -0.2],
  'driver:ai:12': [0, 0],
  'driver:ai:14': [-0.4, 0.1],
  'driver:person:dr': [4, 0.5],
  'driver:person:asym': [3, 1],
  'driver:defaults': [2, 0],
};
const oddsOf = (driver: ProfileId): Record<EntryKey, number> => ({ 'pit-stop.driverLevelOdds.1': ROLE_ODDS[driver]![0], 'pit-stop.driverLevelOdds.2': ROLE_ODDS[driver]![1] });

/** Level probabilities from log-odds against level 3: softmax of `[...logOdds, 0]`. */
const softmax = (logOdds: readonly number[]): number[] => {
  const e = [...logOdds, 0].map((x) => Math.exp(x));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};
/** The mixture's probabilities for `driver`: the track's odds + the role's (the track's refined odds hold the race's shift). */
const probabilitiesFor = (driver: ProfileId): number[] => softmax(TRACK_ODDS.map((t, i) => t + (ROLE_ODDS[driver]![i] as number)));

/** The refined outputs by unit (each one's own entries). Every driver's repair time is large, so a cost holding it shows. */
const REFINED: Record<string, Values> = {
  [PIT_LOSS_REFINED]: values({
    [TRACK]: { 'pit-loss.laneMs.green': LANE.green, 'pit-loss.laneMs.vsc': LANE.vsc, 'pit-loss.laneMs.sc': LANE.sc, 'pit-loss.inLapShare': SHARE },
  }),
  [PIT_STOP_REFINED]: values({
    [TRACK]: {
      'pit-stop.levelMs.1': LEVELS[0],
      'pit-stop.levelMs.2': LEVELS[1],
      'pit-stop.levelMs.3': LEVELS[2],
      'pit-stop.levelJitterMs': JITTER,
      'pit-stop.levelOdds.1': TRACK_ODDS[0],
      'pit-stop.levelOdds.2': TRACK_ODDS[1],
    },
    'driver:ai:9': { ...oddsOf('driver:ai:9'), 'pit-stop.repairMs': 5200, 'pit-stop.releaseGapMs': 2000 },
    'driver:ai:12': { ...oddsOf('driver:ai:12'), 'pit-stop.repairMs': 5200, 'pit-stop.releaseGapMs': 2100 },
    'driver:ai:14': { ...oddsOf('driver:ai:14'), 'pit-stop.repairMs': 5200, 'pit-stop.releaseGapMs': 2200 },
    'driver:person:dr': { ...oddsOf('driver:person:dr'), 'pit-stop.repairMs': 9000, 'pit-stop.releaseGapMs': 1400 },
    'driver:person:asym': { ...oddsOf('driver:person:asym'), 'pit-stop.repairMs': 9000, 'pit-stop.releaseGapMs': 1500 },
    'driver:defaults': { ...oddsOf('driver:defaults'), 'pit-stop.repairMs': 9000, 'pit-stop.releaseGapMs': 1800 },
  }),
};

/** The run snapshot's values: the learned values without the levels; each differs from its refined one. */
const SNAPSHOT: Values = values({
  [TRACK]: {
    'pit-loss.laneMs.green': 20_000,
    'pit-loss.laneMs.vsc': 12_000,
    'pit-loss.laneMs.sc': 9_000,
    'pit-loss.inLapShare': 0.5,
    'pit-stop.levelMs.1': 2000,
    'pit-stop.levelMs.2': 2400,
    'pit-stop.levelMs.3': 3000,
    'pit-stop.levelJitterMs': 200,
    'pit-stop.levelOdds.1': 2,
    'pit-stop.levelOdds.2': 2,
  },
  'driver:ai:9': { 'pit-stop.driverLevelOdds.1': -3, 'pit-stop.driverLevelOdds.2': 3, 'pit-stop.releaseGapMs': 1000 },
  'driver:person:asym': { 'pit-stop.driverLevelOdds.1': -3, 'pit-stop.driverLevelOdds.2': 3, 'pit-stop.releaseGapMs': 1000 },
  'driver:defaults': { 'pit-stop.driverLevelOdds.1': -3, 'pit-stop.driverLevelOdds.2': 3, 'pit-stop.releaseGapMs': 1000 },
});

const PROFILES: ProfilesView = { snapshot: 'snap', association: ASSOCIATION, values: SNAPSHOT };

/** A car-driver span of `car`: `[start, end)`, open without `end` (C26). */
const span = (car: CarId, id: number, kind: 'ai' | 'human', start: number, end?: number) => ({
  machine: 'car-driver',
  id,
  carId: car,
  kind,
  start: start * 10,
  confirmed: true,
  detail: null,
  startFrame: start as FrameNumber,
  ...(end !== undefined && { end: end * 10, endFrame: end as FrameNumber }),
});

/** The unit aggregates (`<unit>-refined`), `over` replacing a unit's. */
const aggregates = (over: Record<string, unknown> = {}): Map<string, unknown> =>
  new Map<string, unknown>([...Object.entries(REFINED).map(([id, byProfile]): [string, unknown] => [id, known<RefinedValues>({ byProfile }, 0)]), ...Object.entries(over)]);

/**
 * The refined outputs as the scheduler hands them over (`view.outputs`): the unit aggregates and every model
 * estimator's `refined:<id>` output beside them (simulator switch Task B), `over` replacing a unit's.
 */
const outputs = (over: Record<string, unknown> = {}): Map<string, unknown> => withEstimatorOutputs(aggregates(over));

function view({ out = outputs(), profiles = known(PROFILES, 0) }: { out?: Map<string, unknown>; profiles?: EngineView['profiles'] } = {}): EngineView {
  return engineView({
    cars: [AI_CAR, HUMAN_CAR, UNASSIGNED, NO_ROLE].map((id) => carState({ id })),
    history: { spans: { 'car-driver': [span(AI_CAR, 0, 'human', 10, 100)] } } as never,
    situation: {
      ...RACING,
      byMachine: { 'car-driver': [span(AI_CAR, 1, 'ai', 100), span(HUMAN_CAR, 0, 'human', 10), span(UNASSIGNED, 0, 'human', 10)] },
    } as never,
    outputs: out,
    profiles,
  });
}

const known$ = <T>(k: { known: boolean; value?: T }): T => {
  expect(k.known, 'known').toBe(true);
  return k.value as T;
};

type Costs = Readonly<Record<number, Readonly<Record<'green' | 'vsc' | 'sc', StopCost>>>>;
const costs = (v: EngineView = view()): Costs => known$<Costs>(stopCostCalculator.compute(v));
const costOf = (car: CarId, condition: 'green' | 'vsc' | 'sc' = 'green', v?: EngineView): StopCost => {
  const c = costs(v)[car]?.[condition];
  expect(c, `car ${car} ${condition}`).toBeDefined();
  return c!;
};
/** A one-level mixture: every level at `ms`, all the chance on level 3. */
const oneLevel = (ms: number, jitterMs: number): Known<StopTimeMixture> => known({ levelMs: [ms, ms, ms], probabilities: [0, 0, 1], jitterMs }, 0);
/** The stop's mixture (known). */
const mixtureOf = (c: StopCost): StopTimeMixture => known$<StopTimeMixture>(c.stationary);
/** `actual` equals `expected` element by element to 12 places. */
const expectCloseAll = (actual: readonly number[], expected: readonly number[], what: string): void => {
  expect(actual.length, what).toBe(expected.length);
  actual.forEach((a, i) => expect(a, `${what} [${i}]`).toBeCloseTo(expected[i] as number, 12));
};

describe('stop-cost: the calculator (C42: no topic)', () => {
  it('is the unit `stop-cost`', () => {
    expect(stopCostCalculator.id).toBe(STOP_COST);
    expect(STOP_COST).toBe('stop-cost');
  });

  it("the stationary time is the track's stop mixture (R87): its three level times and jitter, the stopping role's level probabilities", () => {
    for (const [car, driver] of [
      [AI_CAR, 'driver:ai:9'],
      [HUMAN_CAR, 'driver:person:asym'],
    ] as const) {
      const m = mixtureOf(costOf(car));
      expect([...m.levelMs], driver).toEqual([...LEVELS]);
      expect(m.jitterMs, driver).toBe(JITTER);
      expectCloseAll(m.probabilities, probabilitiesFor(driver), driver);
      expect(m.probabilities.reduce((a, b) => a + b, 0), driver).toBeCloseTo(1, 12);
    }
  });

  it('a human and an AI car in one session differ by their roles’ odds only: the person’s stops likelier at level 1', () => {
    const human = mixtureOf(costOf(HUMAN_CAR));
    const ai = mixtureOf(costOf(AI_CAR));
    expect([...human.levelMs]).toEqual([...ai.levelMs]);
    expect(human.probabilities[0]).toBeGreaterThan(ai.probabilities[0]);
    // the gap this file's odds imply (the person's level-1 chance about 0.74, the AI driver's about 0.25)
    const implied = (probabilitiesFor('driver:person:asym')[0] as number) - (probabilitiesFor('driver:ai:9')[0] as number);
    expect(implied).toBeGreaterThan(0.4);
    expect(human.probabilities[0] - ai.probabilities[0]).toBeCloseTo(implied, 12);
  });

  it('the role is the one at the frame: after a handover the AI’s, never the human who drove before', () => {
    expectCloseAll(mixtureOf(costOf(AI_CAR)).probabilities, probabilitiesFor('driver:ai:9'), 'AI car');
    expect(known$(costOf(AI_CAR).releaseGapMs)).toBe(2000);
  });

  it('an unassigned human reads driver:defaults (C62c)', () => {
    expectCloseAll(mixtureOf(costOf(UNASSIGNED)).probabilities, probabilitiesFor('driver:defaults'), 'unassigned');
    expect(known$(costOf(UNASSIGNED).releaseGapMs)).toBe(1800);
  });

  it('the release gap is the role’s own', () => {
    expect(known$(costOf(HUMAN_CAR).releaseGapMs)).toBe(1500);
  });

  it('SC stops use the SC lane loss; each condition its own lane loss, the track’s in-lap share', () => {
    for (const condition of ['green', 'vsc', 'sc'] as const) {
      for (const car of [AI_CAR, HUMAN_CAR, UNASSIGNED]) {
        const c = costOf(car, condition);
        expect(known$(c.laneMs), `${car} ${condition}`).toBe(LANE[condition]);
        expect(known$(c.inLapShare)).toBeCloseTo(SHARE, 12);
      }
    }
    expect(known$(costOf(AI_CAR, 'sc').laneMs)).toBe(16_300);
  });

  it('the stationary time and release gap do not depend on the condition', () => {
    for (const car of [AI_CAR, HUMAN_CAR]) {
      const green = costOf(car, 'green');
      for (const condition of ['vsc', 'sc'] as const) {
        expect(costOf(car, condition).stationary).toEqual(green.stationary);
        expect(costOf(car, condition).releaseGapMs).toEqual(green.releaseGapMs);
      }
    }
  });

  it('reads the refined values, never the run snapshot’s (C43: the levels are inside them)', () => {
    expect(known$(costOf(AI_CAR).laneMs)).toBe(16_500); // the snapshot holds 20 000
    expect([...mixtureOf(costOf(AI_CAR)).levelMs]).toEqual([...LEVELS]); // the snapshot holds 2000, 2400, 3000
    expect(mixtureOf(costOf(AI_CAR)).jitterMs).toBe(JITTER); // the snapshot holds 200
    expectCloseAll(mixtureOf(costOf(AI_CAR)).probabilities, probabilitiesFor('driver:ai:9'), 'AI car'); // the snapshot's odds differ
    expect(known$(costOf(AI_CAR).inLapShare)).toBeCloseTo(0.4, 12); // the snapshot holds 0.5
  });

  it('the spread is a number, never negative', () => {
    for (const car of [AI_CAR, HUMAN_CAR, UNASSIGNED]) for (const condition of ['green', 'vsc', 'sc'] as const) { const s = costOf(car, condition).stationary; expect(s.known).toBe(true); if (s.known) expect(s.value.jitterMs).toBeGreaterThanOrEqual(0); }
  });

  it('reads only what it declares (C41): the profiles, the car-driver spans, the refined outputs', () => {
    const reads = stopCostCalculator.reads;
    expect(reads).toContain('decisions');
    expect(reads).toContain('spans:car-driver');
    const guarded = known$<Costs>(stopCostCalculator.compute(guardedView(view(), reads, { unit: STOP_COST })));
    expect([...mixtureOf(guarded[AI_CAR]!.green).levelMs]).toEqual([...LEVELS]);
    expect(known$(guarded[HUMAN_CAR]!.sc.laneMs)).toBe(16_300);
  });
});

describe('no forecast stop carries repairMs (R41b)', () => {
  it('a StopCost has no repair term', () => {
    const c = costOf(HUMAN_CAR);
    expect(Object.keys(c).sort()).toEqual(['inLapShare', 'laneMs', 'releaseGapMs', 'stationary']);
  });

  it('a driver’s repair time changes no cost', () => {
    const stops = REFINED[PIT_STOP_REFINED]!;
    const byProfile = Object.fromEntries(Object.entries(stops).map(([p, kv]) => [p, { ...kv, 'pit-stop.repairMs': pv(19_000) }]));
    const moved = view({ out: outputs({ [PIT_STOP_REFINED]: known({ byProfile }, 0) }) });
    for (const car of [AI_CAR, HUMAN_CAR, UNASSIGNED]) expect(costs(moved)[car]).toEqual(costs()[car]);
  });
});

describe('unknown → unknown (C3)', () => {
  it('no run snapshot: the output is unknown', () => {
    expect(stopCostCalculator.compute(view({ profiles: unknown('notApplicable') })).known).toBe(false);
  });

  it('a car without a car-driver span reads the role rolesOf gives (AI by default): its AI driver, never learned here, so stationary and release gap unknown, the track’s terms known', () => {
    const roles = rolesOf(asOfNow(view()));
    expect(roles.known && roles.value.cars[NO_ROLE]).toMatchObject({ role: 'ai', ai: 'driver:ai:15' });
    const c = costOf(NO_ROLE);
    expect(c.stationary.known).toBe(false);
    expect(c.releaseGapMs.known).toBe(false);
    expect(known$(c.laneMs)).toBe(LANE.green);
  });

  it('pit-loss’s refined output unknown: lane loss and in-lap share unknown', () => {
    const c = costOf(AI_CAR, 'green', view({ out: outputs({ [PIT_LOSS_REFINED]: unknown('notApplicable') }) }));
    expect(c.laneMs.known).toBe(false);
    expect(c.inLapShare.known).toBe(false);
    expect([...mixtureOf(c).levelMs]).toEqual([...LEVELS]);
  });

  it('pit-stop’s refined output missing: stationary time and release gap unknown', () => {
    const agg = aggregates();
    agg.delete(PIT_STOP_REFINED);
    const c = costOf(HUMAN_CAR, 'green', view({ out: withEstimatorOutputs(agg) }));
    expect(c.stationary.known).toBe(false);
    expect(c.releaseGapMs.known).toBe(false);
    expect(known$(c.laneMs)).toBe(LANE.green);
  });

  it('a value the mixture reads unknown: a level time, the jitter, a track odd or the role’s odd', () => {
    const stops = REFINED[PIT_STOP_REFINED]!;
    const missing = { ...pv(0), value: unknown('insufficientData') };
    for (const [profile, key] of [
      [TRACK, 'pit-stop.levelMs.2'],
      [TRACK, 'pit-stop.levelJitterMs'],
      [TRACK, 'pit-stop.levelOdds.1'],
      ['driver:ai:9', 'pit-stop.driverLevelOdds.2'],
    ] as const) {
      const byProfile = { ...stops, [profile]: { ...stops[profile], [key]: missing } };
      const c = costOf(AI_CAR, 'green', view({ out: outputs({ [PIT_STOP_REFINED]: known({ byProfile }, 0) }) }));
      expect(c.stationary.known, `${profile} ${key}`).toBe(false);
    }
  });
});

/** A StopCost by hand (the AI role, green). */
const COST: StopCost = { laneMs: known(16_500, 0), stationary: oneLevel(3320, 250), releaseGapMs: known(2000, 0), inLapShare: known(0.4, 0) };

describe('doubleStackWaitMs: max(0, first car’s box exit + releaseGap − this car’s box arrival) (math §2.4)', () => {
  it('a lone stop (the team’s other car not in the box) waits none', () => {
    expect(known$(doubleStackWaitMs(COST, 50_000, null))).toBe(0);
  });

  it('a double stack: the first car leaves at 50 s, this car arrives at 51 s, release gap 2 s → 1 s', () => {
    expect(known$(doubleStackWaitMs(COST, 51_000, 50_000))).toBe(1000);
  });

  it('this car arriving after the first car’s exit + the gap waits none (never negative)', () => {
    expect(known$(doubleStackWaitMs(COST, 52_000, 50_000))).toBe(0);
    expect(known$(doubleStackWaitMs(COST, 60_000, 50_000))).toBe(0);
  });

  it('this car arriving before the first car’s exit waits for the exit and the gap', () => {
    expect(known$(doubleStackWaitMs(COST, 48_500, 50_000))).toBe(3500);
  });

  it('the gap is the StopCost’s own (the role’s)', () => {
    expect(known$(doubleStackWaitMs({ ...COST, releaseGapMs: known(1500, 0) }, 51_000, 50_000))).toBe(500);
  });

  it('a double stack with an unknown release gap: unknown; a lone stop needs none', () => {
    const gapUnknown = { ...COST, releaseGapMs: unknown('notApplicable') };
    expect(doubleStackWaitMs(gapUnknown, 51_000, 50_000).known).toBe(false);
    expect(known$(doubleStackWaitMs(gapUnknown, 51_000, null))).toBe(0);
  });
});

/** Lap values (the AI role's, by hand). */
const LAP: LapValues = {
  baseMs: 96_600,
  fieldLevel: 0,
  evolution: -0.00005,
  car: 0.005,
  driver: 0.0037,
  difficulty: -0.0009,
  raceMode: 0.036,
  freshOffset: 0.001,
  lossCurveMs: [135, 270, 405, 540, 675, 900, 1350], // a straight 45 ms per % (R80: scale × curve)
  lossScale: 1.3,
  warmupMs: [-1200, -51],
  fuelEffectMsPerKg: 20,
};
/** A set without tyre terms: no fresh offset, no warm-up. */
const PLAIN: SetValues = { freshOffset: 0, warmupMs: [0, 0] };

type OverLaps = { inLapMs: number; outLapMs: number; totalMs: number };
/** The stop over its laps; the pit-exit stretch ends at `f` of the lap (default: at the line, so no fresh offset outside it). */
const over = (c: StopCost = COST, newSet: SetValues = PLAIN, wait = 0, oldSet: SetValues = PLAIN, f = 1): OverLaps =>
  known$<OverLaps>(stopCostOverLaps(c, LAP, oldSet, newSet, wait, known(f, 0)));

describe('stopCostOverLaps: the stop over its in-lap and out-lap (math §2.4)', () => {
  it('the in-lap and out-lap parts sum to the total', () => {
    for (const [newSet, wait] of [[PLAIN, 0], [{ freshOffset: -0.006, warmupMs: [900, 300] }, 1200]] as const) {
      const r = over(COST, newSet, wait);
      expect(r.inLapMs + r.outLapMs).toBeCloseTo(r.totalMs, 6);
    }
  });

  it('without tyre terms the total is lane loss + stationary time + wait', () => {
    expect(over().totalMs).toBeCloseTo(16_500 + 3320, 6);
    expect(over(COST, PLAIN, 1000).totalMs).toBeCloseTo(16_500 + 3320 + 1000, 6);
  });

  it('a double stack adds the wait, a lone stop none', () => {
    const lone = over(COST, PLAIN, 0).totalMs;
    expect(over(COST, PLAIN, 1000).totalMs - lone).toBeCloseTo(1000, 6);
    expect(over(COST, PLAIN, 3500).totalMs - lone).toBeCloseTo(3500, 6);
  });

  it('the in-lap share splits the lane loss at the timing line', () => {
    const more = { ...COST, laneMs: known(18_500, 0) };
    expect(over(more).inLapMs - over().inLapMs).toBeCloseTo(0.4 * 2000, 6);
    expect(over(more).outLapMs - over().outLapMs).toBeCloseTo(0.6 * 2000, 6);
  });

  it('SC stops use the SC lane loss: the SC cost differs from the green one by the lane losses’ difference', () => {
    const sc = { ...COST, laneMs: known(16_300, 0) };
    expect(over(sc).totalMs - over().totalMs).toBeCloseTo(16_300 - 16_500, 6);
  });

  it('the new set’s lap-1 warm-up is on the out-lap, whole; its lap-2 warm-up on neither lap', () => {
    const lap1 = over(COST, { freshOffset: 0, warmupMs: [900, 0] });
    expect(lap1.outLapMs - over().outLapMs).toBeCloseTo(900, 6);
    expect(lap1.inLapMs - over().inLapMs).toBeCloseTo(0, 6);
    const lap2 = over(COST, { freshOffset: 0, warmupMs: [0, 300] });
    expect(lap2.totalMs - over().totalMs).toBeCloseTo(0, 6);
  });

  it('the tyre part is the lap path’s only: the stationary time and release gap are not scaled by the lap', () => {
    const slower = { ...COST, stationary: oneLevel(4320, 250) };
    expect(over(slower).totalMs - over().totalMs).toBeCloseTo(1000, 6);
  });

  it('a three-level mixture adds its mean stationary time Σ p_i · level_i to the out-lap (R87)', () => {
    const mixture: Known<StopTimeMixture> = known({ levelMs: [2500, 2900, 3330], probabilities: [0.2, 0.3, 0.5], jitterMs: 20 }, 0);
    const r = over({ ...COST, stationary: mixture });
    expect(r.totalMs).toBeCloseTo(16_500 + 0.2 * 2500 + 0.3 * 2900 + 0.5 * 3330, 6);
  });

  it('unknown → unknown (C3)', () => {
    for (const field of ['laneMs', 'stationary', 'inLapShare'] as const) {
      expect(stopCostOverLaps({ ...COST, [field]: unknown('notApplicable') }, LAP, PLAIN, PLAIN, 0, known(1, 0)).known, field).toBe(false);
    }
  });

  it('the new set’s fresh offset adds (1 − f)·T·freshOffset to the out-lap and nothing to the in-lap', () => {
    const fresh: SetValues = { freshOffset: -0.006, warmupMs: [0, 0] };
    for (const f of [0, 0.3, 0.85, 1]) {
      const plain = over(COST, PLAIN, 0, PLAIN, f);
      const r = over(COST, fresh, 0, PLAIN, f);
      expect(r.outLapMs - plain.outLapMs, `f = ${f}`).toBeCloseTo((1 - f) * LAP.baseMs * fresh.freshOffset, 6);
      expect(r.inLapMs - plain.inLapMs, `f = ${f}`).toBeCloseTo(0, 6);
    }
  });

  it('an unknown stretch end gives an unknown out-lap and total (C3)', () => {
    const fresh: SetValues = { freshOffset: -0.006, warmupMs: [900, 300] };
    for (const newSet of [PLAIN, fresh]) {
      const r = stopCostOverLaps(COST, LAP, PLAIN, newSet, 0, unknown('notApplicable'));
      expect(r).toEqual(unknown('notApplicable'));
    }
  });
});

// The stop's parts, one owner (R87; C43; FIXRUN5 review finding 1): `stopCostOverLaps` returns the parts it sums, so no
// reader recomputes the mixture's mean or derives the remainder by subtraction: the in-lap's lane part, the out-lap's
// lane part, the stationary part (the mixture's mean Σ p_i · level_i plus the wait) and the out-lap's remainder (the new
// set's tyre part outside the pit-exit stretch).
type Parts = OverLaps & { inLapLaneMs: number; outLapLaneMs: number; stationaryMs: number; remainderMs: number };
const partsOf = (c: StopCost, newSet: SetValues, wait: number, f: number): Parts => known$<Parts>(stopCostOverLaps(c, LAP, PLAIN, newSet, wait, known(f, 0)));

describe('stopCostOverLaps: the stop’s parts (R87; C43)', () => {
  const MIXTURE: Known<StopTimeMixture> = known({ levelMs: [2400, 2950, 3410], probabilities: [0.15, 0.25, 0.6], jitterMs: 30 }, 0);
  const MIXED: StopCost = { ...COST, stationary: MIXTURE };
  const FRESH: SetValues = { freshOffset: -0.004, warmupMs: [700, 250] };
  const CASES = [
    { c: COST, newSet: PLAIN, wait: 0, f: 1 },
    { c: MIXED, newSet: PLAIN, wait: 1300, f: 1 },
    { c: MIXED, newSet: FRESH, wait: 0, f: 0.35 },
    { c: { ...MIXED, laneMs: known(19_200, 0), inLapShare: known(0.27, 0) }, newSet: FRESH, wait: 800, f: 0.8 },
  ] as const;

  it('the parts add up: the in-lap is its lane part; the out-lap its lane part + the stationary part + the remainder', () => {
    for (const { c, newSet, wait, f } of CASES) {
      const r = partsOf(c, newSet, wait, f);
      expect(r.inLapLaneMs).toBeCloseTo(r.inLapMs, 6);
      expect(r.outLapLaneMs + r.stationaryMs + r.remainderMs).toBeCloseTo(r.outLapMs, 6);
      expect(r.inLapLaneMs + r.outLapLaneMs + r.stationaryMs + r.remainderMs).toBeCloseTo(r.totalMs, 6);
    }
  });

  it('the lane parts split the lane loss by the in-lap share', () => {
    const r = partsOf({ ...MIXED, laneMs: known(19_200, 0), inLapShare: known(0.27, 0) }, PLAIN, 0, 1);
    expect(r.inLapLaneMs).toBeCloseTo(0.27 * 19_200, 6);
    expect(r.outLapLaneMs).toBeCloseTo(0.73 * 19_200, 6);
  });

  it('the stationary part is the mixture’s mean Σ p_i · level_i plus the wait', () => {
    const mean = 0.15 * 2400 + 0.25 * 2950 + 0.6 * 3410;
    for (const wait of [0, 1300]) expect(partsOf(MIXED, PLAIN, wait, 1).stationaryMs, `wait ${wait}`).toBeCloseTo(mean + wait, 6);
    // one level: its level
    expect(partsOf(COST, PLAIN, 0, 1).stationaryMs).toBeCloseTo(3320, 6);
  });

  it('the remainder is the new set’s tyre part outside the stretch: its lap-1 warm-up whole + (1 − f) · T · freshOffset; none without tyre terms', () => {
    expect(partsOf(MIXED, PLAIN, 900, 1).remainderMs).toBeCloseTo(0, 6);
    for (const f of [0, 0.35, 1]) expect(partsOf(MIXED, FRESH, 0, f).remainderMs, `f ${f}`).toBeCloseTo(700 + (1 - f) * LAP.baseMs * FRESH.freshOffset, 6);
  });
});
