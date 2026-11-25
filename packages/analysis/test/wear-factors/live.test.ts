// `wear-factors-live` (race model Plan 2 E12 round 4; C26, C30, C31.3, C41, C43, C44; M8 `liveFrom`): the unit's
// incremental live-statistic calculator. Stepped frame by frame through a race (each view's delta from the one before,
// through its guarded view, C41) its output equals the output from scratch at every frame, also across a rewind into
// another timeline (C31.3, C30); every refined calculator of the unit reads this session through it (`liveFrom`), and its
// statistic equals `measure` of the live slice at every frame of a race (C43: one wear rule). The race holds every case
// where a lap's place in the statistic changes after the lap: a confirmed lap superseding its provisional (C25), a car
// handing over from its AI to a person (its spans opening and closing, C26), an AI car on an inter whose lap makes the
// laps it overlaps not dry (R19), rain that makes every later lap not dry, and a car realism hides (C8).
import {
  carDriverSpans,
  carId,
  known,
  SPAN_DECLARATIONS,
  type Association,
  type FrameNumber,
  type LapRecord,
  type OpenSpan,
  type Span,
  type WeatherRecord,
} from '@pitwall/domain';
import type { Calculator, EngineView, HistoryDelta, IncrementalCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { history } from '../../../../test-support/builders/index.ts';
import { closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { guarded } from '../../../engine/test/support/scheduler.ts';
import { liveSlice, refinedCalculator } from '../../src/shared/refine/index.ts';
import * as unit from '../../src/wear-factors/index.ts';
import { WEAR_FACTORS_LIVE_ID, wearFactorsLiveCalculator, wearLiveStatistic } from '../../src/wear-factors/live.ts';
import { WEAR_FACTORS_ESTIMATORS } from '../../src/wear-factors/estimators.ts';
import { WEAR_FACTORS_LEVEL_CALCULATORS, WEAR_FACTORS_REFINED_SPEC } from '../../src/wear-factors/refined.ts';
import { deltaOf } from '../mistakes/race.ts';
import { refineView } from '../shared/refine/support.ts';
import { CALCULATORS } from '../units.ts';
import { CTX, projectionOf, weatherOf, type SessionCar } from './support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The race: 7 cars, 8 laps; car `s`'s lap `n` completes on frame 100 n + s (support.ts' geometry); time = frame

const LAPS = 8;
/** The race's end: every span closes here. */
const END = 1_000;
/** Car 3 hands over from its AI to a person on this frame (in its lap 5). */
const HANDOVER = 450;
const PERSON = 'driver:person:p1';
/** Car 1's lap 3 is provisional on frame 301 and confirmed (another wear) on this frame (C25). */
const CONFIRMED_AT = 360;
/** Car 5 (AI) runs its lap 4 on an inter (compound 7): the laps it overlaps are not dry (R19). */
const INTER = { slot: 5, lap: 4 } as const;
/** Before the rewind it rains from this frame on: no lap after it is dry. */
const RAIN_AT = 720;
/** The rewind: from this frame back to that one (C27, C30). */
const REWIND_FROM = 780;
const REWIND_TO = 650;

/** Each car: its slot, its compound; car 6's wear and sets realism hides (C8). */
const CARS: readonly { slot: number; compound: number; hidden?: boolean }[] = [
  { slot: 0, compound: 16 },
  { slot: 1, compound: 16 },
  { slot: 2, compound: 17 },
  { slot: 3, compound: 16 },
  { slot: 4, compound: 18 },
  { slot: 5, compound: 17 },
  { slot: 6, compound: 16, hidden: true },
];

const ASSOCIATION: Association = {
  track: 'track:3',
  car: CARS.map((c) => `car:${c.slot}`),
  tyre: { 7: 'tyre:7', 16: 'tyre:16', 17: 'tyre:17', 18: 'tyre:18' },
  aiDriver: CARS.map((c) => `driver:ai:${100 + c.slot}`),
  humanDriver: CARS.map((c) => (c.slot === 3 ? PERSON : null)),
};

/** A timeline: `before` (the run before the rewind), `after` (the one after it: other wear from lap 7, no rain). */
type Timeline = 'before' | 'after';

/** Car `slot`'s wear ratio on lap `n` against the game's rate. */
const ratioOf = (slot: number, n: number, timeline: Timeline): number => (1 + 0.03 * (((slot * 3 + n) % 5) - 2)) * (timeline === 'after' && n >= 7 ? 1.15 : 1);

/** One lap record and the frame it was appended on (its own frame, but a confirmed lap's: later, C26). */
type Appended = { lap: LapRecord; appendedOn: number };
type Race = { laps: readonly Appended[]; weather: readonly WeatherRecord[]; spans: readonly Span[] };

const lapsOf = (car: SessionCar): LapRecord[] => projectionOf([car]).laps;

const span = (slot: number, kind: 'ai' | 'human', id: number, from: number, to: number): Span => ({
  machine: carDriverSpans.machine,
  id,
  carId: carId(slot),
  kind,
  start: from * 900,
  end: to * 900,
  confirmed: true,
  detail: undefined,
  startFrame: from as FrameNumber,
  endFrame: to as FrameNumber,
});

function raceOf(timeline: Timeline): Race {
  const appended: Appended[] = [];
  for (const c of CARS) {
    const car = (compound: number, factor = 1): SessionCar => ({
      slot: c.slot,
      role: 'ai',
      driver: `driver:ai:${100 + c.slot}`,
      compound,
      ratios: Array.from({ length: LAPS }, (_, i) => factor * ratioOf(c.slot, i + 1, timeline)),
      ...(c.hidden === true && { hidden: true }),
    });
    const laps = lapsOf(car(c.compound));
    const inter = c.slot === INTER.slot ? lapsOf(car(7)) : [];
    laps.forEach((l, i) => {
      if (c.slot === INTER.slot && l.lapNumber === INTER.lap) {
        appended.push({ lap: inter[i] as LapRecord, appendedOn: l.frame });
        return;
      }
      if (c.slot === 1 && l.lapNumber === 3) {
        appended.push({ lap: { ...l, status: 'provisional' }, appendedOn: l.frame });
        return;
      }
      appended.push({ lap: { ...l, status: 'confirmed' }, appendedOn: l.frame });
    });
  }
  // the confirmed lap 3 of car 1: another wear, describing its provisional's frame, appended later (C25, C26)
  const confirmed = lapsOf({ slot: 1, role: 'ai', driver: 'driver:ai:101', compound: 16, ratios: Array.from({ length: 3 }, () => 1.2) })[2] as LapRecord;
  appended.push({ lap: { ...confirmed, status: 'confirmed' }, appendedOn: CONFIRMED_AT });
  // the log's order: by the frame each was appended on (a stable sort keeps a frame's records in car order)
  appended.sort((a, b) => a.appendedOn - b.appendedOn);
  const provisional = appended.findIndex((a) => a.lap.carId === carId(1) && a.lap.lapNumber === 3 && a.lap.status === 'provisional');
  const laps = appended.map((a) => (a.appendedOn === CONFIRMED_AT ? { ...a, lap: { ...a.lap, supersedes: { list: 'laps' as const, index: provisional } } } : a));
  const clear = weatherOf(false);
  const rain: WeatherRecord = { frame: RAIN_AT as FrameNumber, at: RAIN_AT * 900, weather: known('lightRain', RAIN_AT * 900), trackTempC: known(28, 0), airTempC: known(21, 0) };
  const spans = CARS.flatMap((c) => (c.slot === 3 ? [span(3, 'ai', 0, 0, HANDOVER), span(3, 'human', 0, HANDOVER, END)] : [span(c.slot, 'ai', 0, 0, END)]));
  return { laps, weather: timeline === 'before' ? [...clear, rain] : clear, spans };
}

const BEFORE = raceOf('before');
const AFTER = raceOf('after');

/**
 * The race's view at `t` as the engine hands it on: the laps appended by `t` in the log's order, the weather recorded
 * by `t`, the car-driver spans closed by `t` in the projection and the others open (C20), the profiles' association.
 */
function viewAt(race: Race, t: number, o: { delta?: HistoryDelta; kind?: 'race' | 'practice'; equalCars?: boolean } = {}): EngineView {
  const closed: Span[] = [];
  const open: OpenSpan[] = [];
  for (const s of race.spans) {
    if (s.startFrame > t) continue;
    if (s.endFrame <= t) closed.push(s);
    else {
      const { end: _end, endFrame: _endFrame, ...rest } = s;
      open.push(rest as OpenSpan);
    }
  }
  const v = refineView({ kind: o.kind ?? 'race', assoc: ASSOCIATION, values: {}, open, ...(o.delta !== undefined && { delta: o.delta }) });
  const view: EngineView = {
    ...v,
    history: history({ laps: race.laps.filter((a) => a.appendedOn <= t).map((a) => a.lap), weather: race.weather.filter((w) => w.frame <= t), spans: { [carDriverSpans.machine]: closed } }),
    sessionTime: t,
  } as EngineView;
  if (o.equalCars !== true) return view;
  const s = view.live.session;
  return { ...view, live: { ...view.live, session: { ...s, settings: { ...s.settings, equalCarPerformance: true } } } };
}

/** Every frame of the race from `from` to `to`: each lap's append, each weather record's, the handover and the end. */
const framesOf = (race: Race, from = 0, to = END): number[] => {
  const all = new Set<number>([...race.laps.map((a) => a.appendedOn), ...race.weather.map((w) => w.frame), HANDOVER, END]);
  return [...all].filter((f) => f >= from && f <= to).sort((a, b) => a - b);
};

// ---------------------------------------------------------------------------------------------------------------------
// The calculator

/** The calculator through its guarded view (C41): built on first use, so a missing calculator fails each test, not the file. */
const calc = (): IncrementalCalculator<unknown, unknown> => guarded(wearFactorsLiveCalculator as Calculator) as IncrementalCalculator<unknown, unknown>;

/** The output from scratch: `init` over the view, then `output` on it, as on a fresh run. */
const fromScratch = (view: EngineView): unknown => {
  const c = calc();
  return c.output(c.init(view), view);
};

/** One stretch of a run: the race's views at `times`; `rewound`: its first view comes from a flashback (C27, C30). */
type Stretch = { race: Race; times: readonly number[]; rewound?: boolean };

/** `init` on the first view, then `update` with each next view's delta; at every step the output equals the output from scratch (C31.3). */
function expectSteps(stretches: readonly Stretch[]): void {
  const c = calc();
  const first = stretches[0] as Stretch;
  let prev = viewAt(first.race, first.times[0] as number);
  let acc = c.init(prev);
  stretches.forEach((stretch, k) => {
    stretch.times.forEach((t, i) => {
      if (k === 0 && i === 0) return;
      const delta = deltaOf(prev, viewAt(stretch.race, t), i === 0 && stretch.rewound === true ? t : undefined);
      const view = viewAt(stretch.race, t, { delta });
      acc = c.update(acc, delta, view);
      const got = c.output(acc, view);
      const want = fromScratch(view);
      if (!closeTo(got, want)) expect(got, `stretch ${k} at frame ${t}`).toEqual(want);
      prev = view;
    });
  });
}

/** The unit's one statistic (C43): every estimator of the unit measures it. */
const measure = (view: EngineView): unknown => (WEAR_FACTORS_ESTIMATORS[0] as (typeof WEAR_FACTORS_ESTIMATORS)[number]).measure(liveSlice(view), { ...CTX, config: view.config });

describe('the race exercises every late change of a lap (the fixture)', () => {
  it("measure counts car 0's lap 4 before car 5's inter lap that overlaps it, not at the race's end, and none of its laps after the rain", () => {
    // (`dryLaps` reads the AI frames of the car on the inter from the projection's car-driver spans: it drops the lap
    // once that car's span is closed; the lap leaves the statistic after it was in either way)
    type Stat = readonly { cars: readonly { slot: number; laps: readonly number[] }[] }[];
    const lapsOfCar0 = (t: number): readonly number[] => ((measure(viewAt(BEFORE, t)) as Stat)[0]?.cars ?? []).filter((c) => c.slot === 0).flatMap((c) => c.laps);
    const interOn = 100 * INTER.lap + INTER.slot;
    expect(lapsOfCar0(interOn - 1)).toContain(INTER.lap);
    expect(lapsOfCar0(END)).not.toContain(INTER.lap);
    expect(lapsOfCar0(END)).not.toContain(8);
    expect(lapsOfCar0(END)).toContain(7);
  });

  it("measure takes car 3's laps for its AI before the handover and for the person after it, and none of the hidden car's", () => {
    type Stat = readonly { cars: readonly { slot: number; driver: string; laps: readonly number[] }[] }[];
    const cars = (measure(viewAt(BEFORE, END)) as Stat)[0]?.cars ?? [];
    expect(cars.filter((c) => c.slot === 3).map((c) => c.driver)).toEqual(['driver:ai:103', PERSON]);
    expect(cars.some((c) => c.slot === 6)).toBe(false);
  });
});

describe('wear-factors-live: an incremental calculator (E12 round 4; C31)', () => {
  it('is incremental, under its own id, and the package exports it for its feature to register (C63)', () => {
    expect(wearFactorsLiveCalculator.kind).toBe('incremental');
    expect(wearFactorsLiveCalculator.id).toBe(WEAR_FACTORS_LIVE_ID);
    expect(WEAR_FACTORS_LIVE_ID).toBe('wear-factors-live');
    expect((unit as Record<string, unknown>).wearFactorsLiveCalculator).toBe(wearFactorsLiveCalculator);
    expect(CALCULATORS.map((c) => c.id)).toContain(WEAR_FACTORS_LIVE_ID);
  });

  it('stepped through a race, at every frame its output equals the output from scratch (C31.3)', () => {
    expectSteps([{ race: BEFORE, times: framesOf(BEFORE) }]);
  }, 300_000);

  it('across a rewind into another timeline, at every frame, the rewind’s included, its output equals the output from scratch (C31.3, C30)', () => {
    // the two timelines agree up to the rewind's target
    expect(viewAt(AFTER, REWIND_TO).history).toEqual(viewAt(BEFORE, REWIND_TO).history);
    expectSteps([
      { race: BEFORE, times: framesOf(BEFORE, 0, REWIND_FROM) },
      { race: AFTER, times: framesOf(AFTER, REWIND_TO), rewound: true },
    ]);
    // and the timeline after the rewind is not the one before it
    expect(fromScratch(viewAt(AFTER, END))).not.toEqual(fromScratch(viewAt(BEFORE, END)));
  }, 300_000);

  it('every sub-machine it reads has a row for each of its kinds in the folder’s behaviour table (C44)', () => {
    const machines = wearFactorsLiveCalculator.reads.flatMap((r) => (typeof r === 'string' && r.startsWith('spans:') ? [r.slice('spans:'.length)] : []));
    const table = (unit as Record<string, unknown>).WEAR_FACTORS_BEHAVIOUR as Record<string, Record<string, unknown>> | undefined;
    for (const machine of machines) {
      const kinds = SPAN_DECLARATIONS.find((d) => d.machine === machine)?.kinds ?? [];
      for (const kind of kinds) expect(Object.hasOwn(table?.[machine] ?? {}, kind), `WEAR_FACTORS_BEHAVIOUR: ${machine} ${kind}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// One wear rule (C43; M8 `liveFrom`): the live statistic from the calculator's output = measure of the live slice

describe('every refined calculator reads this session through wear-factors-live (liveFrom; C41, C43)', () => {
  it("the unit's refined spec reads this session from wear-factors-live", () => {
    expect(WEAR_FACTORS_REFINED_SPEC.liveFrom.unit).toBe(WEAR_FACTORS_LIVE_ID);
    expect(WEAR_FACTORS_REFINED_SPEC.liveFrom.statistic).toBe(wearLiveStatistic);
  });

  it('each refined calculator of the unit declares wear-factors-live among its reads (C41)', () => {
    const refined = WEAR_FACTORS_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:'));
    expect(refined.length).toBe(WEAR_FACTORS_ESTIMATORS.length);
    for (const c of refined) expect(c.reads, c.id).toContainEqual({ calculator: WEAR_FACTORS_LIVE_ID });
    for (const e of WEAR_FACTORS_ESTIMATORS) expect(refinedCalculator(e, WEAR_FACTORS_REFINED_SPEC).reads, e.id).toContainEqual({ calculator: WEAR_FACTORS_LIVE_ID });
  });

  const expectPin = (race: Race, o: { kind?: 'race' | 'practice'; equalCars?: boolean } = {}): void => {
    for (const t of framesOf(race)) {
      const view = viewAt(race, t, o);
      const live = wearLiveStatistic(fromScratch(view), liveSlice(view));
      const measured = measure(view);
      if (!closeTo(live, measured)) throw new Error(`at frame ${t}: the live statistic ${JSON.stringify(live)} differs from measure ${JSON.stringify(measured)}`);
    }
  };

  it('statistic(the output, the live slice) equals measure(the live slice) at every frame of a race', () => {
    expectPin(BEFORE);
  }, 300_000);

  it('… and of the other timeline, and of a practice', () => {
    expectPin(AFTER);
    expectPin(BEFORE, { kind: 'practice' });
  }, 300_000);

  it('… and of an equal-car race, where both are empty (E12 Q2 (c))', () => {
    expectPin(BEFORE, { equalCars: true });
    expect(wearLiveStatistic(fromScratch(viewAt(BEFORE, END, { equalCars: true })), liveSlice(viewAt(BEFORE, END, { equalCars: true })))).toEqual([]);
  }, 300_000);

  it("the statistic follows the association the live slice gives, not the one the output was folded with: car 3's person renamed", () => {
    const view = viewAt(BEFORE, END);
    const out = fromScratch(view);
    const renamed = { ...ASSOCIATION, humanDriver: ASSOCIATION.humanDriver.map((d) => (d === PERSON ? 'driver:person:p2' : d)) };
    const slice = { ...liveSlice(view), association: renamed };
    type Stat = readonly { cars: readonly { slot: number; driver: string }[] }[];
    const drivers = (wearLiveStatistic(out, slice) as Stat)[0]?.cars.filter((c) => c.slot === 3).map((c) => c.driver);
    expect(drivers).toEqual(['driver:ai:103', 'driver:person:p2']);
  });

  it('the compounds the statistic holds are the slicks the race ran (the inter lap teaches nothing, R31)', () => {
    type Stat = readonly { cars: readonly { compound: number }[] }[];
    const view = viewAt(BEFORE, END);
    const compounds = new Set(((wearLiveStatistic(fromScratch(view), liveSlice(view)) as Stat)[0]?.cars ?? []).map((c) => c.compound));
    expect(compounds).toEqual(new Set([16, 17, 18]));
  });
});
