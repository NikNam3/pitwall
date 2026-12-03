// An AI-driven lap's fuel, online and offline (contract C3, C8, C10, C11, C27, C33, C47, C90; AIFUEL round 2, user
// decision 2026-12-02, option a; OFFAIFUEL, user decision 2026-12-03, option a): in an online session the game's Car
// Status fuel of an AI car is its tank on some feeds and not on others, per feed and per car (25 Nov: it rises back to
// about 110 kg again and again; online practice: placeholders); offline it goes wrong too (the 20 Nov track-31 practice:
// AI fuel rising over laps, 8 kg burns). No per-reading threshold tells them apart; a per-lap judgement does. So step 1
// writes every car's fuel as received (MEASUREQ round 2's step-1 rule removed), and the laps recorder judges each
// AI-driven lap, whether the session is networked (Session `networkGame` 1) or not (0): its `fuelAtStartKg` and
// `fuelAtEndKg` are known only if the lap is plausible, else both `unknown('notReceived')`. Plausible: start and end
// known, start >= end, start - end at most the largest burn of any lap; a racing lap (neither in lap nor out lap, no SC
// or VSC share) burns at least a minimum; in a race, the lap starts at the previous lap's end of the same car (within a
// tolerance) where that lap was recorded. Human-driven laps keep their fuel as received. The thresholds are the
// recorder's constants (C47, C90); the readings here lie far from any of them: a plausible lap burns 1.8 kg, a bad one
// rises by 5 kg, burns 20 kg, or (a racing lap) burns 0.1 kg; a broken chain is 5 kg apart. The previous lap's end is
// the recorder's own open state (C10, C11), restored by a flashback like every open state (C27, C33).
import { describe, expect, it } from 'vitest';
import { known, unknown, type LapRecord } from '@pitwall/domain';
import { SessionRunner, type DeepReadonly, type Frame } from '../../src/index.ts';
import { RECORDERS } from '../../src/step/step.ts';
import { situationOf } from '../../src/situations/run.ts';
import { ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { gridStart, lap as lapOf, LIGHTS_OUT, run, script } from '../situations/script.ts';
import { inOrder } from '../support/module-order.ts';
import { initFor, runFrames } from '../support/run.ts';
import { after, runAll, STEP, undoneTick } from '../support/runner.ts';

const NOT_RECEIVED = unknown('notReceived');
/** Frames per lap, 16 ms apart: a lap spans 800 ms on the race clock, the time the game reports for it. */
const F = 50;
const LAP_MS = F * STEP;
/** Car 0 the player, car 2 another human (public telemetry), car 1 the AI. */
const CARS = 3;
const PLAYER = 0;
const AI = 1;
const HUMAN_RIVAL = 2;
const HUMANS = [PLAYER, HUMAN_RIVAL] as const;
/** A plausible lap's burn, kg. */
const BURN = 1.8;
/** A burn no lap explains (the 25 Nov feed's jump from about 110 kg down to a plausible reading). */
const HUGE = 20;
/** A racing lap's burn too small for any car (a reading that stands still). */
const TINY = 0.1;
/** A rise over a lap: the tank refills only in a garage, never on a race lap. */
const RISE = -5;

/** A lap's plan: its burn (negative = the reading rises), an in lap (the pit entry on it, the next lap the out lap). */
type LapPlan = { burn?: number; pit?: true };
type Plans = Partial<Record<number, Array<LapPlan | undefined>>>;
type Race = { networkGame?: 0 | 1; laps?: number; plans?: Plans; sc?: Partial<Record<number, 1 | 2>> };

const burnOf = (plan: LapPlan | undefined): number => plan?.burn ?? BURN;
/** Car `car`'s reading on frame `k`: its lap's start minus the share of its lap's burn its frames so far took. */
const fuelAt = (car: number, k: number, plans: Plans): number => {
  const plan = plans[car] ?? [];
  const i = Math.floor(k / F);
  let kg = 100 - 10 * car;
  for (let j = 0; j < i; j++) kg -= burnOf(plan[j]);
  return kg - burnOf(plan[i]) * ((k % F) / F);
};
/** LapData `pitStatus` of car `car` on frame `k`: the pit entry on the last 10 frames of an in lap, the box early in the next lap. */
const pitStatusAt = (car: number, k: number, plans: Plans): number => {
  const plan = plans[car] ?? [];
  const i = Math.floor(k / F), w = k % F;
  if (plan[i]?.pit && w >= 40) return 1;
  if (i > 0 && plan[i - 1]?.pit && w < 10) return w < 5 ? 1 : 2;
  return 0;
};

/**
 * A race under way from the first frame (every lap timer 30 s in), `laps` laps of `F` frames, every car crossing the
 * line together; lap 1 is joined mid-lap (not seen from its start). `sc[lap]`: the safety car (1) or the VSC (2) from
 * frame 20 of that lap to its end. One frame past the last lap's line, so every lap is recorded.
 */
const raceFramesOf = ({ networkGame = 1, laps = 5, plans = {}, sc = {} }: Race = {}): Frame[] => {
  const b = new ScenarioBuilder({ cars: CARS, stepMs: STEP }).session({ networkGame })
    .participants({ participants: { [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } });
  let status = 0;
  for (let k = 0; k <= laps * F; k++) {
    const lap = Math.floor(k / F) + 1;
    const want = k % F >= 20 ? (sc[lap] ?? 0) : 0;
    if (want !== status) b.session({ networkGame, safetyCarStatus: want });
    status = want;
    b.frame((d) => {
      for (let car = 0; car < CARS; car++) {
        d.status.carStatusData[car]!.fuelInTank = fuelAt(car, k, plans);
        Object.assign(d.lapData.lapData[car]!, { currentLapNum: lap, lastLapTimeInMs: LAP_MS, currentLapTimeInMs: 30_000, lapDistance: 100 + 10 * (k % F), pitStatus: pitStatusAt(car, k, plans) });
      }
    });
  }
  return b.build();
};

type Laps = ReadonlyArray<DeepReadonly<LapRecord>>;
const lapsOf = (frames: Frame[]): Laps => runFrames(frames).st.history.laps;
/** Car `car`'s provisional lap `n`. */
const lapN = (laps: Laps, car: number, n: number) => laps.find((l) => l.carId === car && l.lapNumber === n && l.status === 'provisional')!;
/** Car `car`'s lap `n` as the readings the scenario gave (f32, as the decoder reads them), on its start and end frames. */
const asReceived = (frames: Frame[], car: number, n: number, plans: Plans = {}) => ({
  fuelAtStartKg: known(Math.fround(fuelAt(car, (n - 1) * F, plans)), frames[(n - 1) * F]!.sessionTime),
  fuelAtEndKg: known(Math.fround(fuelAt(car, n * F, plans)), frames[n * F]!.sessionTime),
});
const withheld = { fuelAtStartKg: NOT_RECEIVED, fuelAtEndKg: NOT_RECEIVED };
const fuelOfLap = (l: DeepReadonly<LapRecord>) => ({ fuelAtStartKg: l.fuelAtStartKg, fuelAtEndKg: l.fuelAtEndKg });
/** Car `car`'s laps `from..to` (provisional) as `[lap number, fuel at start, fuel at end]`. */
const fuelRows = (laps: Laps, car: number, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => [from + i, fuelOfLap(lapN(laps, car, from + i))]);
const receivedRows = (frames: Frame[], car: number, from: number, to: number, plans: Plans = {}) =>
  Array.from({ length: to - from + 1 }, (_, i) => [from + i, asReceived(frames, car, from + i, plans)]);

/** Car `car`'s plan with lap `n` (1-based) as `lap`. */
const lapAs = (car: number, n: number, lap: LapPlan): Plans => ({ [car]: Array.from({ length: n }, (_, i) => (i === n - 1 ? lap : undefined)) });

/** The two kinds of session the judgement applies to alike. */
const SESSIONS = [['a networked session', 1], ['an offline session', 0]] as const;

describe.each(SESSIONS)('laps: an AI-driven lap\'s fuel in %s', (_, networkGame) => {
  const raceFrames = (race: Race = {}) => raceFramesOf({ networkGame, ...race });

  describe('the scenario', () => {
    it(`has networkGame ${networkGame}; car 1 is AI-driven, cars 0 and 2 human-driven; each car has a provisional record of laps 1 to 5`, () => {
      const frames = raceFrames();
      expect(frames[0]!.session?.networkGame).toBe(networkGame);
      expect(frames[0]!.participants?.participants.slice(0, CARS).map((p) => p.aiControlled)).toEqual([0, 1, 0]);
      const laps = lapsOf(frames);
      for (let car = 0; car < CARS; car++) expect([car, laps.filter((l) => l.carId === car).map((l) => [l.lapNumber, l.status])]).toEqual([car, [1, 2, 3, 4, 5].map((n) => [n, 'provisional'])]);
    });

    it('laps 2 to 5 are racing laps seen from their start (neither in lap nor out lap, no SC or VSC share)', () => {
      const laps = lapsOf(raceFrames());
      for (let n = 2; n <= 5; n++) expect([n, lapN(laps, AI, n)]).toEqual([n, expect.objectContaining({ inLap: false, outLap: false, scShare: 0, vscShare: 0 })]);
    });
  });

  it('a plausible burn on every lap: the AI car\'s laps 2-5 keep their fuel at start and end as received', () => {
    const frames = raceFrames();
    expect(fuelRows(lapsOf(frames), AI, 2, 5)).toEqual(receivedRows(frames, AI, 2, 5));
  });

  it('a lap the engine joined mid-way (its fuel at start unknown): its fuel at end is unknown(notReceived) too', () => {
    expect(fuelOfLap(lapN(lapsOf(raceFrames()), AI, 1))).toEqual(withheld);
  });

  it.each([
    ['rises over the lap', RISE],
    ['burns more than any lap', HUGE],
    ['burns less than any racing lap', TINY],
  ])('a lap whose fuel %s: both its readings unknown(notReceived); the laps around it, judged on their own, keep theirs', (_, burn) => {
    const plans = lapAs(AI, 3, { burn });
    const frames = raceFrames({ plans });
    const laps = lapsOf(frames);
    expect(fuelOfLap(lapN(laps, AI, 3))).toEqual(withheld);
    expect([...fuelRows(laps, AI, 2, 2), ...fuelRows(laps, AI, 4, 5)]).toEqual([...receivedRows(frames, AI, 2, 2, plans), ...receivedRows(frames, AI, 4, 5, plans)]);
  });

  it('an in lap and the out lap after it are exempt from the minimum: burning 0.1 kg each, they keep their fuel', () => {
    const plans: Plans = { [AI]: [undefined, undefined, { burn: TINY, pit: true }, { burn: TINY }] };
    const frames = raceFrames({ plans });
    const laps = lapsOf(frames);
    expect([lapN(laps, AI, 3).inLap, lapN(laps, AI, 4).outLap]).toEqual([true, true]);
    expect(fuelRows(laps, AI, 3, 4)).toEqual(receivedRows(frames, AI, 3, 4, plans));
  });

  it.each([
    ['the safety car', 1, 'scShare'],
    ['the VSC', 2, 'vscShare'],
  ] as const)('a lap partly under %s is exempt from the minimum: burning 0.1 kg, it keeps its fuel', (_, status, field) => {
    const plans = lapAs(AI, 3, { burn: TINY });
    const frames = raceFrames({ plans, sc: { 3: status } });
    const laps = lapsOf(frames);
    expect(lapN(laps, AI, 3)[field]).toBeGreaterThan(0);
    expect(fuelRows(laps, AI, 3, 3)).toEqual(receivedRows(frames, AI, 3, 3, plans));
  });

  it('an exempt lap is still judged by the rest: an in lap whose fuel rises, or a lap under the safety car burning 20 kg, gets both readings unknown(notReceived)', () => {
    const inLap = lapsOf(raceFrames({ plans: lapAs(AI, 3, { burn: RISE, pit: true }) }));
    expect(lapN(inLap, AI, 3).inLap).toBe(true);
    expect(fuelOfLap(lapN(inLap, AI, 3))).toEqual(withheld);
    const underSc = lapsOf(raceFrames({ plans: lapAs(AI, 3, { burn: HUGE }), sc: { 3: 1 } }));
    expect(lapN(underSc, AI, 3).scShare).toBeGreaterThan(0);
    expect(fuelOfLap(lapN(underSc, AI, 3))).toEqual(withheld);
  });

  it('human-driven laps keep their fuel as received, rises, huge and tiny burns included (the player\'s and the other human\'s)', () => {
    const bad = [undefined, { burn: RISE }, { burn: HUGE }, { burn: TINY }];
    const plans: Plans = { [PLAYER]: bad, [HUMAN_RIVAL]: bad };
    const frames = raceFrames({ plans });
    const laps = lapsOf(frames);
    for (const car of HUMANS) expect([car, fuelRows(laps, car, 2, 4)]).toEqual([car, receivedRows(frames, car, 2, 4, plans)]);
  });

  it('a human-driven lap the engine joined mid-way keeps its fuel at end as received', () => {
    const frames = raceFrames();
    expect(lapN(lapsOf(frames), PLAYER, 1).fuelAtEndKg).toEqual(asReceived(frames, PLAYER, 1).fuelAtEndKg);
  });

  it('a rise, a huge and a tiny burn on laps 2-4: each of them both readings unknown(notReceived); lap 5, plausible, as received', () => {
    const plans: Plans = { [AI]: [undefined, { burn: RISE }, { burn: HUGE }, { burn: TINY }] };
    const frames = raceFrames({ plans });
    const laps = lapsOf(frames);
    expect(fuelRows(laps, AI, 2, 4)).toEqual([2, 3, 4].map((n) => [n, withheld]));
    expect(fuelRows(laps, AI, 5, 5)).toEqual(receivedRows(frames, AI, 5, 5, plans));
  });

  it('Session History\'s confirmed version of each lap carries its provisional\'s fuel: unknown(notReceived) for the bad lap, as received for the good ones', () => {
    const plans = lapAs(AI, 3, { burn: RISE });
    const entry = { lapTimeInMs: LAP_MS, sector1TimeMs: 260, sector2TimeMs: 270, sector3TimeMs: 270, lapValidBitFlags: 0b1111 };
    // the race with Session History listing car 1's laps 1-4 (lap 5 its open lap) on the frame after lap 5's line
    const frames = raceFramesWithHistory({ networkGame, plans }, { carIdx: AI, numLaps: 5, lapHistoryData: [entry, entry, entry, entry, { lapValidBitFlags: 0b1111 }] });
    const laps = lapsOf(frames);
    const confirmed = (n: number) => laps.find((l) => l.carId === AI && l.lapNumber === n && l.status === 'confirmed')!;
    expect(fuelOfLap(confirmed(3))).toEqual(withheld);
    expect([2, 4].map((n) => [n, fuelOfLap(confirmed(n))])).toEqual([...receivedRows(frames, AI, 2, 2, plans), ...receivedRows(frames, AI, 4, 4, plans)]);
  });

  it('whatever order the recorders run in (here reversed, C11)', () => {
    const frames = raceFrames({ plans: { [AI]: [undefined, { burn: RISE }, undefined, { burn: TINY }] } });
    const forward = lapsOf(frames);
    const reversed = inOrder(RECORDERS, [...RECORDERS].reverse(), () => lapsOf(frames));
    expect(reversed).toEqual(forward);
    expect([2, 4].map((n) => fuelOfLap(lapN(reversed, AI, n)))).toEqual([withheld, withheld]);
    expect(lapN(reversed, AI, 3).fuelAtEndKg.known).toBe(true);
  });
});

/** `raceFrames` with a Session History packet `history` on one more frame after the last lap's line. */
function raceFramesWithHistory(race: Race, history: Record<string, unknown>): Frame[] {
  const laps = race.laps ?? 5;
  const plans = race.plans ?? {};
  const b = new ScenarioBuilder({ cars: CARS, stepMs: STEP }).session({ networkGame: race.networkGame ?? 1 })
    .participants({ participants: { [HUMAN_RIVAL]: { aiControlled: 0, networkId: 3 } } });
  for (let k = 0; k <= laps * F + 1; k++) {
    const lap = Math.min(Math.floor(k / F), laps) + 1;
    b.frame((d) => {
      for (let car = 0; car < CARS; car++) {
        d.status.carStatusData[car]!.fuelInTank = fuelAt(car, Math.min(k, laps * F), plans);
        Object.assign(d.lapData.lapData[car]!, { currentLapNum: lap, lastLapTimeInMs: LAP_MS, currentLapTimeInMs: 30_000, lapDistance: 100 + 10 * (k % F), pitStatus: pitStatusAt(car, k, plans) });
      }
      if (k === laps * F + 1) d.add('sessionHistory', history);
    });
  }
  return b.build();
}

// The race's chain: a lap starts where the car's previous lap ended. The recorder reads both on one frame at a crossing;
// they differ where a lap starts on another frame than the previous one ended: at the race start every car's lap starts
// over (lights out, `restartLaps`), after the lap the grid saw. Car 1 (AI) drives its lap 1 on the grid, burning 1.8 kg
// to the line on grid frame 30 (a plausible lap whichever way it is judged), then its lap 2 starts at lights out from a
// reading `gridDrop` below lap 1's end (the drop on the lights-out frame, after lap 1's line) and burns 1.8 kg to its line 50 race frames later.
describe('laps: an AI-driven race lap that does not start at the previous lap\'s end', () => {
  const GRID_LINE = 30;
  const gridCar = (i: number, gridDrop: number) => (d: FrameDraft) => {
    lapOf(d, AI, { currentLapNum: i < GRID_LINE ? 1 : 2, lastLapTimeInMs: 0 });
    d.status.carStatusData[AI]!.fuelInTank = i < GRID_LINE ? 80 - (BURN * i) / GRID_LINE : i < LIGHTS_OUT ? 80 - BURN : 80 - BURN - gridDrop;
  };
  const chained = (gridDrop: number, networkGame: 0 | 1 = 1) => script(gridStart(F + 5, (k) => ({
    cars: (d) => {
      lapOf(d, AI, { currentLapNum: k < F ? 2 : 3, lastLapTimeInMs: LAP_MS, currentLapTimeInMs: 30_000 });
      d.status.carStatusData[AI]!.fuelInTank = 80 - BURN - gridDrop - (BURN * Math.min(k, F)) / F;
    },
  })).map((beat, i) => (i > LIGHTS_OUT ? beat : { ...beat, cars: gridCar(i, gridDrop) })), { session: { networkGame } });
  const lapsOfRun = (frames: Frame[]) => run(frames).runner.state.history.laps;
  /** Lap 2's readings as received: lap 1's end less `gridDrop` at lights out, 1.8 kg less at its line. */
  const lap2Received = (gridDrop: number) => [Math.fround(80 - BURN - gridDrop), Math.fround(80 - 2 * BURN - gridDrop)];
  const lap2Kg = (laps: Laps) => {
    const l = lapN(laps, AI, 2);
    return [l.fuelAtStartKg.known ? l.fuelAtStartKg.value : l.fuelAtStartKg, l.fuelAtEndKg.known ? l.fuelAtEndKg.value : l.fuelAtEndKg];
  };

  it('the scenario: the grid records car 1\'s lap 1 (its end on grid frame 30, as received), lap 2 is a racing lap from lights out', () => {
    const laps = lapsOfRun(chained(0));
    expect(laps.filter((l) => l.carId === AI).map((l) => [l.lapNumber, l.status])).toEqual([[1, 'provisional'], [2, 'provisional']]);
    expect(lapN(laps, AI, 1).fuelAtEndKg).toEqual(expect.objectContaining({ value: Math.fround(80 - BURN) }));
    expect(lapN(laps, AI, 2)).toEqual(expect.objectContaining({ inLap: false, outLap: false, scShare: 0, vscShare: 0 }));
  });

  it('lap 2 starting at lap 1\'s end keeps its fuel as received', () => {
    expect(lap2Kg(lapsOfRun(chained(0)))).toEqual(lap2Received(0));
  });

  it('lap 2 starting 5 kg below lap 1\'s end: both its readings unknown(notReceived), though it burns 1.8 kg', () => {
    expect(fuelOfLap(lapN(lapsOfRun(chained(5)), AI, 2))).toEqual(withheld);
  });

  it('offline (networkGame 0) the same: lap 2 starting at lap 1\'s end keeps its fuel as received; 5 kg below it, both its readings unknown(notReceived)', () => {
    expect(lap2Kg(lapsOfRun(chained(0, 0)))).toEqual(lap2Received(0));
    expect(fuelOfLap(lapN(lapsOfRun(chained(5, 0)), AI, 2))).toEqual(withheld);
  });

  it('the race is racing at the end (lights out opened it)', () => {
    const { runner } = run(chained(0));
    expect(situationOf(runner.state).byMachine['session-phase-race']?.map((s) => s.kind)).toEqual(['racing']);
  });
});

describe.each(SESSIONS)('a flashback to before a bad lap in %s (C27, C33)', (_, networkGame) => {
  // original: car 1's lap 3 (frames 100-149) rises by 5 kg, its line at frame 150; the run goes on to frame 199. The game
  // flashes back to frame 110; in the new timeline (frames 111..250) every lap of car 1 burns 1.8 kg.
  const raceFrames = (race: Race = {}) => raceFramesOf({ networkGame, ...race });
  const plans = lapAs(AI, 3, { burn: RISE });
  const original = raceFrames({ plans, laps: 4 }).slice(0, 200);
  const fork = raceFrames({ laps: 5 });
  const continuation = [undoneTick(original.at(-1)!, 110), ...after(fork, 111, 201)];
  const lapsState = (runner: SessionRunner) => ({ laps: runner.state.history.laps, own: runner.state.open.recorders['laps'] });

  it('the scenario: before the flashback car 1\'s lap 3 is recorded with both readings unknown(notReceived)', () => {
    const runner = new SessionRunner(initFor(original));
    runAll(runner, original);
    expect(fuelOfLap(lapN(runner.state.history.laps, AI, 3))).toEqual(withheld);
  });

  it('after the rewind car 1\'s lap 3 keeps its fuel, and the laps and the recorder\'s own state equal a run that never had the undone frames', () => {
    const rewound = new SessionRunner(initFor(original));
    runAll(rewound, original);
    runAll(rewound, continuation);
    const straight = new SessionRunner(initFor(fork));
    runAll(straight, fork);
    expect(lapsState(rewound)).toEqual(lapsState(straight));
    expect(fuelRows(rewound.state.history.laps, AI, 2, 5)).toEqual(receivedRows(fork, AI, 2, 5));
  });

  it('a flashback into a good timeline\'s lap 3 whose new timeline rises: lap 3 unknown(notReceived), equal to that straight run', () => {
    const good = raceFrames({ laps: 4 }).slice(0, 200);
    const badFork = raceFrames({ plans, laps: 5 });
    const rewound = new SessionRunner(initFor(good));
    runAll(rewound, good);
    runAll(rewound, [undoneTick(good.at(-1)!, 110), ...after(badFork, 111, 201)]);
    const straight = new SessionRunner(initFor(badFork));
    runAll(straight, badFork);
    expect(lapsState(rewound)).toEqual(lapsState(straight));
    expect(fuelOfLap(lapN(rewound.state.history.laps, AI, 3))).toEqual(withheld);
  });
});

// A practice refuel between runs: the AI car 1 drives its timed lap 2 (1.8 kg), comes in on lap 3, is refuelled in the
// garage (its fuel rises by 21.6 kg), leaves and drives its out lap; the game does not advance the lap number through
// the garage, so lap 3 restarts at the line where the out lap ends (laps-garage-restart) and burns 1.8 kg. The rise lies
// between the two lap records, on no lap: both timed laps are plausible and keep their fuel. The race chain does not
// apply: the session is no race (no `session-phase-race` span open), so lap 3 starting 20 kg above lap 2's end is no
// broken chain. Practice or qualifying on a 5000 m track, one frame every 30 s; car 0, the player, drives the same rows.
// Pit status 0 none, 1 pitting; driver status 0 garage, 1 flying, 2 in lap, 3 out lap.
const NO_RACE = [['practice', 1], ['qualifying', 5]] as const;
describe.each(NO_RACE.flatMap(([phase, sessionType]) => SESSIONS.map(([session, networkGame]) => [phase, session, sessionType, networkGame] as const)))('laps: an AI car refuelled in its garage between %s runs in %s', (_, __, sessionType, networkGame) => {
  type Row = [lap: number, distanceM: number, lapTimeMs: number, pitStatus: number, driverStatus: number];
  const ROWS: readonly Row[] = [
    [1, 4_900, 88_000, 0, 1],  // 0  the engine joins at the end of lap 1
    [2, 5, 100, 0, 1],         // 1  line: lap 2 begins
    [2, 2_500, 45_000, 0, 1],  // 2
    [2, 4_900, 89_000, 0, 1],  // 3
    [3, 5, 100, 0, 1],         // 4  line: lap 2 done, lap 3 begins
    [3, 2_500, 45_000, 0, 2],  // 5  in lap
    [3, 4_950, 85_000, 1, 2],  // 6  pit entry
    [3, 40, 87_000, 1, 2],     // 7  the pit lane passes the line: the distance wraps, the lap number stays
    [3, 60, 88_000, 1, 0],     // 8  in the garage
    [3, 60, 89_000, 1, 0],     // 9  in the garage, refuelled
    [3, 60, 90_000, 1, 3],     // 10 leaves the garage
    [3, 69, 97_000, 0, 3],     // 11 pit exit
    [3, 2_500, 130_000, 0, 3], // 12 out lap
    [3, 4_950, 175_000, 0, 3], // 13 out lap, just before the line
    [3, 3, 50, 0, 3],          // 14 the line: the timed lap 3 starts
    [3, 2_500, 45_000, 0, 1],  // 15 timed lap
    [3, 4_900, 89_000, 0, 1],  // 16 timed lap
    [4, 5, 100, 0, 1],         // 17 line: lap 3 done
    [4, 2_500, 45_000, 0, 1],  // 18
  ];
  const REFUEL = 9, LAP2 = [1, 4] as const, LAP3 = [14, 17] as const;
  /** 0.6 kg a frame on track before the garage (1.8 kg a timed lap); 50 kg from the refuel, 0.6 kg a frame again from the pit exit. */
  const fuelAt = (i: number) => (i < REFUEL ? 30.6 - 0.6 * i : 50 - 0.6 * Math.max(0, i - 11));
  const frames = new ScenarioBuilder({ cars: 2, stepMs: 30_000 }).session({ sessionType, networkGame }).frames(ROWS.length, (d) => {
    const [lap, lapDistance, currentLapTimeInMs, pitStatus, driverStatus] = ROWS[d.index]!;
    for (let car = 0; car < 2; car++) {
      Object.assign(d.lapData.lapData[car]!, { currentLapNum: lap, lapDistance, currentLapTimeInMs, pitStatus, driverStatus, lastLapTimeInMs: 90_000 });
      d.status.carStatusData[car]!.fuelInTank = fuelAt(d.index);
    }
  }).build();
  const received = ([from, to]: readonly [number, number]) => ({
    fuelAtStartKg: known(Math.fround(fuelAt(from)), frames[from]!.sessionTime),
    fuelAtEndKg: known(Math.fround(fuelAt(to)), frames[to]!.sessionTime),
  });

  it('the scenario: car 1 is AI-driven; it records its laps 1 to 3 (lap 3 from the restart), lap 3 neither in lap nor out lap; its fuel rises in the garage', () => {
    expect(frames[0]!.participants?.participants.slice(0, 2).map((p) => p.aiControlled)).toEqual([0, 1]);
    const laps = lapsOf(frames).filter((l) => l.carId === AI);
    expect(laps.map((l) => [l.lapNumber, l.status])).toEqual([[1, 'provisional'], [2, 'provisional'], [3, 'provisional']]);
    expect(lapN(laps, AI, 3)).toEqual(expect.objectContaining({ inLap: false, outLap: false, scShare: 0, vscShare: 0 }));
    expect(fuelAt(REFUEL) - fuelAt(REFUEL - 1)).toBeGreaterThan(20);
  });

  it('the session is no race: no session-phase-race span is open on any frame', () => {
    const raceSpans = frames.map((_, i) => situationOf(runFrames(frames.slice(0, i + 1)).st).byMachine['session-phase-race'] ?? []);
    expect(raceSpans.filter((s) => s.length > 0)).toEqual([]);
  });

  it('the timed lap before the refuel and the restarted timed lap after it keep their fuel at start and end as received', () => {
    const laps = lapsOf(frames);
    expect([2, 3].map((n) => [n, fuelOfLap(lapN(laps, AI, n))])).toEqual([[2, received(LAP2)], [3, received(LAP3)]]);
  });

  it('the player\'s laps 2 and 3 alike', () => {
    const laps = lapsOf(frames);
    expect([2, 3].map((n) => [n, fuelOfLap(lapN(laps, PLAYER, n))])).toEqual([[2, received(LAP2)], [3, received(LAP3)]]);
  });
});
