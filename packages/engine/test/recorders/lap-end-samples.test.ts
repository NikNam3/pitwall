// Lap-end samples (spec 3.3, A.1): wear, ERS and damage at the lap end, the lap's channel ranges and damageChange events.
import { describe, expect, it } from 'vitest';
import { known, unknown, type RaceEvent } from '@pitwall/domain';
import { initialState, SessionRunner, step, type EngineState, type Frame, type StepOutput } from '../../src/index.ts';
import type { LogWriter } from '../../src/log/types.ts';
import { emptySituation } from '../../src/situations/situation.ts';
import { RECORDERS } from '../../src/step/step.ts';
import { buildPacket, ScenarioBuilder, type FrameDraft } from '../builders/index.ts';
import { initFor, runScenario } from '../support/run.ts';
import { after, runAll, STEP, timeline } from '../support/runner.ts';

const car0 = (d: FrameDraft) => d.lapData.lapData[0]!;
/** A frame every 30 s: a lap of three frames spans 90 s on the race clock, the lap time the game reports for it. */
const FRAME_MS = 30_000;
const val = <T>(v: T) => expect.objectContaining({ known: true, value: v });
const NO = (reason: string) => expect.objectContaining({ known: false, reason });
/** Frames 0–2 are lap 1, frame 3 completes it (lap 2 begins), frame 4 is lap 2. */
const complete = (d: FrameDraft) => { if (d.index >= 3) Object.assign(car0(d), { currentLapNum: 2, lastLapTimeInMs: 90_000 }); };

describe('lap end samples', () => {
  // The protocol order is RL, RR, FL, FR.
  it('lap end samples wear per corner from the completing frame', () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      if (d.index === 2) d.add('carDamage', { carDamageData: { 0: { tyresWear: [9, 9, 9, 9] } } });
      if (d.index === 3) d.add('carDamage', { carDamageData: { 0: { tyresWear: [1, 2, 3, 4] } } });
      if (d.index === 4) d.add('carDamage', { carDamageData: { 0: { tyresWear: [50, 50, 50, 50] } } });
    }));
    const [lap] = st.history.laps;
    expect(lap!.wearAtEndPct).toEqual({ rl: val(1), rr: val(2), fl: val(3), fr: val(4) });
  });

  it('ers deployed is the value before the per-lap reset', () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      const s = d.status.carStatusData[0]!;
      if (d.index === 1) Object.assign(s, { ersDeployedThisLap: 1_000_000, ersHarvestedThisLapMguk: 400_000, ersHarvestedThisLapMguh: 100_000 });
      if (d.index === 2) Object.assign(s, { ersDeployedThisLap: 3_500_000, ersHarvestedThisLapMguk: 1_000_000, ersHarvestedThisLapMguh: 500_000 });
      // the game resets the per-lap counters at the line; the store is a level and carries on
      if (d.index === 3) Object.assign(s, { ersStoreEnergy: 2_000_000, ersDeployedThisLap: 0, ersHarvestedThisLapMguk: 0, ersHarvestedThisLapMguh: 0 });
    }));
    const [lap] = st.history.laps;
    expect([lap!.ersDeployedJ, lap!.ersHarvestedJ, lap!.ersStoreAtEndJ]).toEqual([val(3_500_000), val(1_500_000), val(2_000_000)]);
  });

  it('a rival hidden by realism has unknown(\'realism\') samples', () => {
    const frames = new ScenarioBuilder({ cars: 6, stepMs: FRAME_MS }).frames(5, (d) => {
      d.add('carDamage');
      if (d.index >= 3) Object.assign(d.lapData.lapData[3]!, { currentLapNum: 2, lastLapTimeInMs: 90_000 });
    }).build();
    const st = initialState({ ...initFor(frames), realism: true });
    for (const f of frames) step(st, f);
    const lap = st.history.laps.find((l) => l.carId === 3)!;
    const R = NO('realism');
    const corners = <T>(v: T) => ({ fl: v, fr: v, rl: v, rr: v });
    expect(lap).toMatchObject({ wearAtEndPct: corners(R), ersStoreAtEndJ: R, ersDeployedJ: R, ersHarvestedJ: R, damageAtEnd: R });
    expect(lap.channelRange).toEqual({ tyres: corners({ surfaceC: R, carcassC: R, pressurePsi: R }), brakesC: corners(R), engineC: R });
  });

  it('confirmed record keeps the provisional samples', () => {
    const history = { carIdx: 0, numLaps: 2, lapHistoryData: [
      { lapTimeInMs: 90_000, sector1TimeMs: 30_000, sector2TimeMs: 30_000, sector3TimeMs: 30_000, lapValidBitFlags: 0b1111 }, { lapValidBitFlags: 0b1111 }] };
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      if (d.index === 3) d.add('carDamage', { carDamageData: { 0: { tyresWear: [1, 2, 3, 4], frontLeftWingDamage: 7 } } });
      if (d.index === 3) Object.assign(d.status.carStatusData[0]!, { ersStoreEnergy: 2_000_000 });
      if (d.index === 2) Object.assign(d.status.carStatusData[0]!, { ersDeployedThisLap: 3_500_000 });
      if (d.index === 4) d.add('sessionHistory', history);
    }));
    const [provisional, confirmed] = st.history.laps;
    expect([provisional!.status, confirmed!.status]).toEqual(['provisional', 'confirmed']);
    expect(provisional!.wearAtEndPct.fl).toEqual(val(3));
    const samples = (l: typeof provisional) => ({ wear: l!.wearAtEndPct, store: l!.ersStoreAtEndJ, deployed: l!.ersDeployedJ, harvested: l!.ersHarvestedJ,
      damage: l!.damageAtEnd, range: l!.channelRange });
    expect(samples(confirmed)).toEqual(samples(provisional));
  });

  it('channelRange holds the min and max surface temperature of the lap\'s frames', () => {
    // Front-left surface per frame 0–4: 80, 95, 70 (lap 1), 85 (the completing frame, after the line: lap 2), 200 (lap 2).
    const surface = [80, 95, 70, 85, 200];
    const pressure = [23, 24, 22, 23, 30];
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      const t = d.telemetry.carTelemetryData[0]!;
      Object.assign(t, { tyresSurfaceTemperature: [60, 60, surface[d.index]!, 60], tyresPressure: [21, 21, pressure[d.index]!, 21],
        brakesTemperature: [400, 400, 400 + d.index * 100, 400], engineTemperature: 100 + (d.index % 2) * 10 });
    }));
    const range = st.history.laps[0]!.channelRange;
    expect(range.tyres.fl.surfaceC).toEqual(val({ min: 70, max: 95 }));
    expect(range.tyres.fl.pressurePsi).toEqual(val({ min: 22, max: 24 }));
    expect(range.tyres.rl.surfaceC).toEqual(val({ min: 60, max: 60 }));
    expect(range.brakesC.fl).toEqual(val({ min: 400, max: 600 }));
    expect(range.engineC).toEqual(val({ min: 100, max: 110 }));
  });

  it('a channel no frame of the lap had is unknown in channelRange', () => {
    // A surface-only session (tyreTemperature 0) has no carcass temperature.
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).session({ tyreTemperature: 0 }).frames(5, complete));
    expect(st.history.laps[0]!.channelRange.tyres.fl.carcassC.known).toBe(false);
  });
});

// SP4.3c Task 9: the game's tyre sets at the lap end and the lap's carcass mean (C8, C10, C23).
describe('lap end tyre sets and carcass mean', () => {
  /** Tyre Sets data of one set (packet fields): wear, fitted flag and life differ per set so order and fields show. */
  const setData = (actualTyreCompound: number, visualTyreCompound: number, wear: number, fitted: number, lifeSpan: number) =>
    ({ actualTyreCompound, visualTyreCompound, wear, available: 1, fitted, recommendedSession: 15, lifeSpan, usableLife: lifeSpan + 2, lapDeltaTime: -150 });
  const tyreSetsOf = (fittedIdx: number, data: Record<number, ReturnType<typeof setData>>) => ({ carIdx: 0, fittedIdx, tyreSetData: data });
  const corners = <T>(v: T) => ({ fl: v, fr: v, rl: v, rr: v });

  it('a lap end records every set as the live state has it at the lap end: the game order, every field, the fitted flag', () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      // an earlier packet during the lap; the completing frame's packet is the one the record carries
      if (d.index === 1) d.add('tyreSets', tyreSetsOf(0, { 0: setData(18, 16, 1, 1, 20) }));
      if (d.index === 3) d.add('tyreSets', tyreSetsOf(2, { 0: setData(18, 16, 40, 0, 20), 1: setData(17, 17, 0, 0, 30), 2: setData(16, 18, 12, 1, 40) }));
    }));
    const { tyreSets } = st.history.laps[0]!;
    expect(tyreSets.known).toBe(true);
    if (!tyreSets.known) return;
    const live = st.cars[0]!.tyres.sets;
    expect(live.known && tyreSets.value).toEqual(live.known && live.value.sets);
    expect(tyreSets.value).toHaveLength(20);
    expect(tyreSets.value.slice(0, 3)).toEqual([
      { actualCompound: 'C3', visualCompound: 'soft', wearPct: 40, available: true, fitted: false, recommendedSession: 15, lifeSpanLaps: 20, usableLifeLaps: 22, lapDeltaMs: -150 },
      { actualCompound: 'C4', visualCompound: 'medium', wearPct: 0, available: true, fitted: false, recommendedSession: 15, lifeSpanLaps: 30, usableLifeLaps: 32, lapDeltaMs: -150 },
      { actualCompound: 'C5', visualCompound: 'hard', wearPct: 12, available: true, fitted: true, recommendedSession: 15, lifeSpanLaps: 40, usableLifeLaps: 42, lapDeltaMs: -150 },
    ]);
  });

  it("a rival hidden by realism has unknown('realism') sets and carcass mean", () => {
    const frames = new ScenarioBuilder({ cars: 6, stepMs: FRAME_MS }).frames(5, (d) => {
      d.add('carDamage');
      d.add('tyreSets', { carIdx: 3, fittedIdx: 0, tyreSetData: { 0: setData(18, 16, 5, 1, 20) } });
      if (d.index >= 3) Object.assign(d.lapData.lapData[3]!, { currentLapNum: 2, lastLapTimeInMs: 90_000 });
    }).build();
    const st = initialState({ ...initFor(frames), realism: true });
    for (const f of frames) step(st, f);
    const lap = st.history.laps.find((l) => l.carId === 3)!;
    expect(lap.tyreSets).toEqual(NO('realism'));
    expect(lap.carcassMeanC).toEqual(corners(NO('realism')));
  });

  it("the carcass mean is the mean of the lap's carcass samples per corner; the completing frame belongs to the next lap", () => {
    // Inner temperature per frame 0–4 (protocol order RL, RR, FL, FR): lap 1 is frames 0–2; frames 3–4 (200) are lap 2.
    const inner = [[90, 80, 100, 70], [93, 80, 103, 72], [96, 80, 106, 74], [200, 200, 200, 200], [200, 200, 200, 200]];
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      Object.assign(d.telemetry.carTelemetryData[0]!, { tyresInnerTemperature: inner[d.index]! });
    }));
    expect(st.history.laps[0]!.carcassMeanC).toEqual({ rl: val(93), rr: val(80), fl: val(103), fr: val(72) });
  });

  it("a lap the engine joined after its start has the carcass mean of the samples it saw, and the sets as at the lap end", () => {
    // joined at 1200 m of lap 1: frames 0–2 are what the engine saw of it
    const inner = [[90, 90, 90, 90], [100, 100, 100, 100], [110, 110, 110, 110], [200, 200, 200, 200]];
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(4, (d) => {
      complete(d);
      if (d.index === 0) Object.assign(car0(d), { lapDistance: 1_200, currentLapTimeInMs: 20_000 });
      Object.assign(d.telemetry.carTelemetryData[0]!, { tyresInnerTemperature: inner[d.index]! });
      if (d.index === 3) d.add('tyreSets', tyreSetsOf(0, { 0: setData(18, 16, 30, 1, 20) }));
    }));
    const lap = st.history.laps.find((l) => l.lapNumber === 1)!;
    expect(lap.carcassMeanC).toEqual(corners(val(100)));
    expect(lap.tyreSets.known && lap.tyreSets.value[0]).toMatchObject({ wearPct: 30, fitted: true });
  });

  it("surface only (no carcass temperature from the game): the carcass mean is unknown('notApplicable')", () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).session({ tyreTemperature: 0 }).frames(5, complete));
    expect(st.history.laps[0]!.carcassMeanC).toEqual(corners(NO('notApplicable')));
  });

  it("a corner with no carcass sample in the lap is unknown('insufficientData'), even when the completing frame has one", () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      if (d.index < 3) d.drop('telemetry');
      else Object.assign(d.telemetry.carTelemetryData[0]!, { tyresInnerTemperature: [100, 100, 100, 100] });
    }));
    expect(st.history.laps[0]!.carcassMeanC).toEqual(corners(NO('insufficientData')));
  });

  it('a car whose sets never arrived has its live reason: notReceived', () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, complete));
    expect(st.history.laps[0]!.tyreSets).toEqual(NO('notReceived'));
  });

  it('the confirmed record keeps the provisional sets and carcass mean', () => {
    const history = { carIdx: 0, numLaps: 2, lapHistoryData: [
      { lapTimeInMs: 90_000, sector1TimeMs: 30_000, sector2TimeMs: 30_000, sector3TimeMs: 30_000, lapValidBitFlags: 0b1111 }, { lapValidBitFlags: 0b1111 }] };
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(5, (d) => {
      complete(d);
      Object.assign(d.telemetry.carTelemetryData[0]!, { tyresInnerTemperature: d.index < 3 ? [90, 90, 100, 100] : [200, 200, 200, 200] });
      if (d.index === 3) d.add('tyreSets', tyreSetsOf(0, { 0: setData(18, 16, 30, 1, 20) }));
      if (d.index === 4) {
        d.add('tyreSets', tyreSetsOf(0, { 0: setData(18, 16, 60, 1, 20) }));
        d.add('sessionHistory', history);
      }
    }));
    const [provisional, confirmed] = st.history.laps;
    expect([provisional!.status, confirmed!.status]).toEqual(['provisional', 'confirmed']);
    expect(provisional!.carcassMeanC.fl).toEqual(val(100));
    expect(provisional!.tyreSets.known && provisional!.tyreSets.value[0]!.wearPct).toBe(30);
    expect([confirmed!.tyreSets, confirmed!.carcassMeanC]).toEqual([provisional!.tyreSets, provisional!.carcassMeanC]);
  });
});

describe('damageChange events', () => {
  const wing = (pct: number) => (d: FrameDraft) => { d.add('carDamage', { carDamageData: { 0: { frontLeftWingDamage: pct } } }); };

  /** Runs one car whose front-left wing reads `plan[i]` % in frame i. */
  const wingPlan = (plan: number[]) => runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(plan.length, (d) => wing(plan[d.index]!)(d)));
  /** The damageChange of frame `i` of `frames`: at its time, describing its frame number `i + 1` (C26). */
  const wingChange = (frames: readonly Frame[], i: number, fromPct: number, toPct: number) =>
    ({ at: frames[i]!.sessionTime, kind: 'damageChange', carId: 0, params: { part: 'frontLeftWingPct', fromPct, toPct }, frame: i + 1 });

  it('a front-left wing rise from 0 to 12 % appends one damageChange event', () => {
    const { st, frames, results } = wingPlan([0, 12]);
    expect(st.history.events).toEqual([wingChange(frames, 1, 0, 12)]);
    expect(results.map((r) => r.changed.has('events'))).toEqual([false, true]);
  });

  it('a fall of the front-left wing from 12 to 0 % (a repair) appends a damageChange with fromPct above toPct', () => {
    const { st, frames, results } = wingPlan([0, 12, 0]);
    expect(st.history.events).toEqual([wingChange(frames, 1, 0, 12), wingChange(frames, 2, 12, 0)]);
    expect(results.map((r) => r.changed.has('events'))).toEqual([false, true, true]);
  });

  it('a reading equal to the previous one appends no event', () => {
    const { st, frames, results } = wingPlan([0, 7, 7, 7]);
    expect(st.history.events).toEqual([wingChange(frames, 1, 0, 7)]);
    expect(results.map((r) => r.changed.has('events'))).toEqual([false, true, false, false]);
  });

  it("a car's first reading only sets the baseline: a wing already at 30 % is no event, the next change counts from 30", () => {
    const { st, frames } = wingPlan([30, 30, 40]);
    expect(st.history.events).toEqual([wingChange(frames, 2, 30, 40)]);
  });

  it('every rising part is one event of its own, named as in DamageParts', () => {
    const { st } = runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(2, (d) => {
      d.add('carDamage', { carDamageData: { 0: d.index === 0 ? {} : { gearBoxDamage: 5, engineDamage: 8 } } });
    }));
    const params = st.history.events.filter((e) => e.kind === 'damageChange').map((e) => e.params);
    expect(params).toEqual(expect.arrayContaining([{ part: 'gearboxPct', fromPct: 0, toPct: 5 }, { part: 'enginePct', fromPct: 0, toPct: 8 }]));
    expect(params).toHaveLength(2);
  });

  /**
   * A state whose car 0 has a baseline of all parts at 0 %, and the events recorder (it appends the damageChange events)
   * applied at 9 s with or without a Car Damage reading: a reading is a car whose condition Car Damage updated at that
   * time (`updatedAt.damage`), since a recorder reads the live state, not the frame (C10).
   */
  const baseline = () => runScenario(new ScenarioBuilder({ cars: 1, stepMs: FRAME_MS }).frames(1, wing(0))).st;
  const AT = 9000;
  /** Appends to the state's log as the engine's writer does (only the log's own tests import `log/log.ts`, C28). */
  const writerOf = (st: EngineState): LogWriter => ({
    append: (list, fact) => {
      const facts = (st.log as unknown as Record<string, unknown[]>)[list]!;
      facts.push(fact);
      return { list, index: facts.length - 1 };
    },
    lengths: () => { throw new Error('not used'); },
  });
  const record = (st: EngineState, damage: boolean) => {
    const recorder = RECORDERS.find((r) => r.id === 'events')!;
    if (damage) st.cars[0]!.updatedAt.damage = AT;
    const input = { at: AT, frameId: 999, live: { ...st, frameEvents: [] }, situation: emptySituation(), frameNumber: 2 };
    const out: StepOutput = { changed: new Set(), corrections: [] };
    st.open.recorders['events'] = recorder.apply(input, st.open.recorders['events'], writerOf(st), out);
  };
  const wingAt = (st: ReturnType<typeof baseline>, pct: number) => {
    const { bodywork } = st.cars[0]!.condition;
    if (bodywork.known) st.cars[0]!.condition.bodywork = known({ ...bodywork.value, frontLeftWingPct: pct }, AT);
  };
  const damageEventsOf = (st: ReturnType<typeof baseline>) => st.log.events.filter((e) => e.kind === 'damageChange');

  it('a frame without Car Damage is no reading (only Car Damage changes the condition)', () => {
    const st = baseline();
    wingAt(st, 30);
    record(st, false);
    expect(damageEventsOf(st)).toEqual([]);
  });

  // The baseline staying as it was (formerly also read from `open.damage`) shows in the event of the next full reading.
  it('a reading with an unknown part is none: no event, and the baseline stays as it was', () => {
    const st = baseline();
    const { powerUnit } = st.cars[0]!.condition;
    wingAt(st, 30);
    st.cars[0]!.condition.powerUnit = unknown('restricted');
    record(st, true);
    expect(damageEventsOf(st)).toEqual([]);
    st.cars[0]!.condition.powerUnit = powerUnit;
    record(st, true);
    expect(damageEventsOf(st).map((e) => e.params)).toEqual([{ part: 'frontLeftWingPct', fromPct: 0, toPct: 30 }]);
  });

  it('a flashback voids damageChange events like every other event', () => {
    const withDamage = (frames: ReturnType<typeof timeline>, at: number, pct: number) =>
      frames.map((f, i) => (i === 0 ? { ...f, damage: buildPacket('carDamage') } : i === at
        ? { ...f, damage: buildPacket('carDamage', { carDamageData: { 0: { frontLeftWingDamage: pct } } }) } : f));
    // original: wing rises to 12 at frame 250; the game goes back to frame 200; the fork has a rise to 5 at frame 300
    const original = () => withDamage(timeline(300, [100, 250]), 250, 12);
    const fork = () => withDamage(timeline(400, [100, 330]), 300, 5);
    const damageEvents = (events: readonly RaceEvent[]) => events.filter((e) => e.kind === 'damageChange').map((e) => [e.at, e.params]);
    const a = new SessionRunner(initFor(original()));
    runAll(a, original());
    expect(damageEvents(a.state.history.events)).toEqual([[250 * STEP, { part: 'frontLeftWingPct', fromPct: 0, toPct: 12 }]]);
    runAll(a, after(fork(), 201, 300));
    expect(damageEvents(a.state.history.events)).toEqual([[300 * STEP, { part: 'frontLeftWingPct', fromPct: 0, toPct: 5 }]]);
  });
});
