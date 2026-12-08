// The change tags a step-1 module reports (the scheduler picks calculators by them) and the session and tyre-set fields
// that the main tests leave at their defaults.
import { describe, expect, it } from 'vitest';
import { carId, type FeedId } from '@pitwall/domain';
import { ALL_CHANGE_TAGS, CHANGE_TAGS, initialState, situationOf, step, type ChangeTag, type EngineState, type Frame, type StepOutput } from '../../src/index.ts';
import { carsInSessionOf } from '../../src/situations/car-status/in-session.ts';
import type { StateUpdate } from '../../src/step/state-update/types.ts';
import { STATE_UPDATE } from '../../src/step/step.ts';
import { buildPacket, ScenarioBuilder } from '../builders/index.ts';
import { initFor } from '../support/run.ts';

/** The optional packet fields of a frame: what a test keeps or removes to say "a frame with only these packets". */
const PACKETS = ['motion', 'lapData', 'telemetry', 'status', 'motionEx', 'session', 'damage', 'setups', 'participants'] as const;
type PacketField = (typeof PACKETS)[number] | 'tyreSets';

/** One frame that carries every packet, so any step-1 module has something to read. */
const fullFrame = (): Frame =>
  new ScenarioBuilder({ cars: 2 }).frames(1, (d) => {
    d.add('carDamage');
    d.add('carSetups');
    d.add('tyreSets', { carIdx: 0 });
  }).build()[0]!;

/** The frame with only the named packets. */
const only = (frame: Frame, keep: readonly PacketField[]): Frame => {
  const bare: Frame = { ...frame, sessionHistory: [], tyreSets: keep.includes('tyreSets') ? frame.tyreSets : [], events: [] };
  for (const field of PACKETS) {
    if (keep.includes(field)) continue;
    Reflect.deleteProperty(bare, field);
  }
  return bare;
};

/** The step-1 module with this id (`STATE_UPDATE`). */
const updateOf = (id: string): StateUpdate => {
  const update = STATE_UPDATE.find((m) => m.id === id);
  if (!update) throw new Error(`no step-1 module ${id}`);
  return update;
};
const applySession = updateOf('session');
const applyIdentity = updateOf('identity');
const applyTiming = updateOf('timing');
const applyTyres = updateOf('tyres');
const applyEnergy = updateOf('energy');
const applyCondition = updateOf('condition');
const applyDynamics = updateOf('dynamics');
const applyOwnCar = updateOf('ownCar');

/** The tags `update` reports for `frame`, on a state that already took the full frame (so the player's own car exists). */
const tagsOf = (update: StateUpdate, keep: readonly PacketField[]): ChangeTag[] => {
  const full = fullFrame();
  const st = initialState(initFor([full]));
  step(st, full);
  const out: StepOutput = { changed: new Set(), corrections: [] };
  update.apply(only(full, keep), st, st.signals, out);
  return [...out.changed].sort();
};

describe('change tags', () => {
  it('are the domain areas, the fact lists, the clock’s list and its spans, then the registered sub-machines’ spans (C40), in this order', () => {
    expect(CHANGE_TAGS).toEqual([
      'session', 'identity', 'timing', 'tyres', 'energy', 'condition', 'dynamics', 'ownCar',
      // `penalties`: the penalty records' list (Task 21, C40: one tag per fact list)
      'laps', 'stints', 'pitStops', 'events', 'miniSectors', 'penalties',
      // `decisions`: the decisions the user committed (SP4.1a, C40, C76)
      'decisions',
      // `weather`: the weather records' list (race model Plan 2 P0, W1's recorder; C40)
      'weather',
      // `grid`: the race's grid records at lights out (run5 revision §2.1, R82; C40)
      'grid',
      'clock', 'spans:clock',
      'spans:car-activity-practice', 'spans:car-activity-qualifying', 'spans:car-activity-race', 'spans:car-driver', 'spans:car-flags', 'spans:car-location',
      'spans:car-status', 'spans:compound-rule', 'spans:lap-validity', 'spans:penalties',
      'spans:race-control-practice', 'spans:race-control-qualifying', 'spans:race-control-race', 'spans:session-phase-practice',
      'spans:session-phase-qualifying', 'spans:session-phase-race',
      'spans:warnings', 'spans:weekend-phase', 'spans:zone-flags',
    ]);
  });
  it('ALL_CHANGE_TAGS is every tag once', () => {
    expect([...ALL_CHANGE_TAGS].sort()).toEqual([...CHANGE_TAGS].sort());
    expect(new Set(ALL_CHANGE_TAGS).size).toBe(CHANGE_TAGS.length);
  });
});

describe('step-1 modules: each tags its own area, only when it wrote something', () => {
  it.each([
    ['applySession', applySession, ['session'], ['session']],
    ['applyIdentity', applyIdentity, ['participants'], ['identity']],
    ['applyTiming (LapData)', applyTiming, ['lapData'], ['timing']],
    ['applyTyres (compound and age from Car Status)', applyTyres, ['status'], ['tyres']],
    ['applyTyres (temperatures and pressures from Car Telemetry)', applyTyres, ['telemetry'], ['tyres']],
    ['applyTyres (wear, damage and blisters from Car Damage)', applyTyres, ['damage'], ['tyres']],
    ['applyTyres (Tyre Sets)', applyTyres, ['tyreSets'], ['tyres']],
    ['applyEnergy', applyEnergy, ['status'], ['energy']],
    ['applyCondition (Car Damage)', applyCondition, ['damage'], ['condition']],
    ['applyCondition (brake and engine temperatures from Car Telemetry)', applyCondition, ['telemetry'], ['condition']],
    ['applyDynamics (Car Telemetry)', applyDynamics, ['telemetry'], ['dynamics']],
    ['applyDynamics (Motion)', applyDynamics, ['motion'], ['dynamics']],
    ['applyDynamics (limits from Car Status)', applyDynamics, ['status'], ['dynamics']],
    ['applyOwnCar (MotionEx)', applyOwnCar, ['motionEx'], ['ownCar']],
    ['applyOwnCar (setup)', applyOwnCar, ['setups'], ['ownCar']],
    ['applyOwnCar (brake bias from Car Status)', applyOwnCar, ['status'], ['ownCar']],
  ] as const)('%s', (_, update, keep, expected) => {
    expect(tagsOf(update, keep)).toEqual([...expected]);
  });

  it.each([
    ['applySession', applySession],
    ['applyIdentity', applyIdentity],
    ['applyTiming', applyTiming],
    ['applyTyres', applyTyres],
    ['applyEnergy', applyEnergy],
    ['applyCondition', applyCondition],
    ['applyDynamics', applyDynamics],
    ['applyOwnCar', applyOwnCar],
  ] as const)('%s adds no tag for a frame without its packets', (_, update) => {
    expect(tagsOf(update, [])).toEqual([]);
  });

  it('a step-1 module ignores the packets of the other areas', () => {
    expect(tagsOf(applyEnergy, ['lapData', 'motion', 'telemetry', 'motionEx', 'damage', 'setups', 'tyreSets'])).toEqual([]);
    expect(tagsOf(applyTiming, ['motion', 'telemetry', 'motionEx', 'damage', 'setups', 'tyreSets'])).toEqual([]);
    expect(tagsOf(applyTyres, ['lapData', 'motion', 'motionEx', 'setups'])).toEqual([]);
    expect(tagsOf(applyCondition, ['lapData', 'motion', 'status', 'motionEx', 'setups', 'tyreSets'])).toEqual([]);
    expect(tagsOf(applyDynamics, ['lapData', 'motionEx', 'damage', 'setups', 'tyreSets'])).toEqual([]);
    expect(tagsOf(applyOwnCar, ['lapData', 'motion', 'telemetry', 'damage', 'tyreSets'])).toEqual([]);
  });
});

describe('step: the tags of a whole frame', () => {
  const tagsOfStep = (keep: readonly PacketField[]): ChangeTag[] => {
    const full = fullFrame();
    const st = initialState(initFor([full]));
    step(st, full);
    return [...step(st, only(full, keep)).changed].sort();
  };

  it('a frame without packets sets no tag', () => {
    expect(tagsOfStep([])).toEqual([]);
  });
  // Task 24: the FIA flag, timing's only Car Status field, is a signal; Car Status feeds no timing value
  it('Car Status alone tags every area it feeds', () => {
    expect(tagsOfStep(['status'])).toEqual(['dynamics', 'energy', 'ownCar', 'tyres']);
  });
  it('Car Telemetry alone tags tyres, condition and dynamics', () => {
    expect(tagsOfStep(['telemetry'])).toEqual(['condition', 'dynamics', 'tyres']);
  });
  it('Car Damage alone tags tyres and condition', () => {
    expect(tagsOfStep(['damage'])).toEqual(['condition', 'tyres']);
  });
  it('Motion alone tags dynamics', () => {
    expect(tagsOfStep(['motion'])).toEqual(['dynamics']);
  });
  it('LapData alone tags timing', () => {
    expect(tagsOfStep(['lapData'])).toEqual(['timing']);
  });
  it('MotionEx and Car Setups alone tag ownCar', () => {
    expect(tagsOfStep(['motionEx', 'setups'])).toEqual(['ownCar']);
  });
  it('Session and Participants alone tag session and identity', () => {
    expect(tagsOfStep(['session', 'participants'])).toEqual(['identity', 'session']);
  });
});

describe('tyre sets', () => {
  it('available and fitted are read as flags, not as constants', () => {
    const frame = new ScenarioBuilder({ cars: 2 }).frames(1, (d) => {
      d.add('tyreSets', { carIdx: 0, fittedIdx: 1, tyreSetData: { 0: { available: 1, fitted: 0 }, 1: { available: 0, fitted: 1 } } });
    }).build()[0]!;
    const st = initialState(initFor([frame]));
    step(st, frame);
    const sets = st.cars[0]!.tyres.sets;
    expect(sets.known && sets.value.sets.slice(0, 2).map((s) => [s.available, s.fitted])).toEqual([[true, false], [false, true]]);
  });
});

describe('session fields', () => {
  // the session and the signals as the initial state maps them from the packet
  const initial = (o: Parameters<typeof buildPacket<'session'>>[1]) => initialState({ feedId: 'test' as FeedId, sessionUid: 1n, session: buildPacket('session', o) });
  const state = (o: Parameters<typeof buildPacket<'session'>>[1]) => initial(o).session;

  it('the on/off switches read as booleans, both ways', () => {
    const on = state({ pitLaneTyreSim: 0, parcFermeRules: 1, equalCarPerformance: 1, formationLap: 1, networkGame: 1 });
    const off = state({ pitLaneTyreSim: 1, parcFermeRules: 0, equalCarPerformance: 0, formationLap: 0, networkGame: 0 });
    expect([on.settings.pitLaneTyreSim, on.settings.parcFerme, on.settings.equalCarPerformance, on.settings.formationLap, on.networkGame]).toEqual([true, true, true, true, true]);
    expect([off.settings.pitLaneTyreSim, off.settings.parcFerme, off.settings.equalCarPerformance, off.settings.formationLap, off.networkGame]).toEqual([false, false, false, false, false]);
  });
  it('the pit window', () => {
    expect(state({ pitStopWindowIdealLap: 18, pitStopWindowLatestLap: 24, pitStopRejoinPosition: 7 }).pitWindow).toEqual({ idealLap: 18, latestLap: 24, rejoinPosition: 7 });
  });
  // Task 24 (C13): the weekend structure is a signal: `state.signals`
  it('the weekend structure is as long as the number of sessions in the weekend', () => {
    expect(initial({ numSessionsInWeekend: 3, weekendStructure: { 0: 1, 1: 8, 2: 15, 3: 16, 4: 17 } }).signals.session.weekendStructure).toEqual([1, 8, 15]);
  });
});

/** Whether each of the first `n` slots holds a car of the session: car-status's decision (C43), no longer `car.active` (Task 24). */
const inSession = (st: EngineState, n: number): boolean[] => {
  const cars = carsInSessionOf(situationOf(st).byMachine['car-status']);
  return Array.from({ length: n }, (_, i) => cars.includes(carId(i)));
};

describe('step: which cars are in the session', () => {
  const run = (arrange: (b: ScenarioBuilder) => ScenarioBuilder) => {
    const frames = arrange(new ScenarioBuilder({ cars: 3 }).frames(1, () => {})).build();
    const st = initialState({ feedId: 'test' as FeedId, sessionUid: frames[0]!.sessionUid, session: frames[0]!.session! });
    const results = frames.map((f) => step(st, f));
    return { st, results };
  };

  it('a frame with only Participants (no LapData, no Car Status) refreshes who is in the session', () => {
    const { st, results } = run((b) => b.participants({ numActiveCars: 2 }).frames(1, (d) => { d.drop('lapData'); d.drop('status'); }));
    expect([results[1]!.changed.has('identity'), results[1]!.changed.has('timing')]).toEqual([true, false]);
    expect(inSession(st, 3)).toEqual([true, true, false]);
  });
  it('a frame with only LapData refreshes who is in the session', () => {
    const { st, results } = run((b) => b.frames(1, (d) => { d.lapData.lapData[1]!.resultStatus = 0; }));
    expect([results[1]!.changed.has('identity'), results[1]!.changed.has('timing')]).toEqual([false, true]);
    expect(inSession(st, 3)).toEqual([true, false, true]);
  });
});
