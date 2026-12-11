// The refined calculators are incremental (simulator switch Task I; user 2026-12-11: replace, never add a path; contract
// C30, C31, C33, C41, C62a, C87): every `refined:<id>` the analysis package exports is an `IncrementalCalculator` whose
// accumulator is this session's statistic, folded fact by fact (its open pieces, a stint or stop not yet closed, kept
// until they close), holding no other unit's output and no profile (C31.2: an association decision re-keys nothing it
// holds); its output equals `init` over the projection then `output` at every frame (C31.3), after a merged delta (the
// scheduler's, for a unit not run every frame) and after a rewind (C30, C33); its incremental reads per frame do not
// grow with the race (C31.1). The as-of form folds too (`runAsOfSeries`). One test per property over every refined
// calculator (C87 style). The long race (70 laps, 20 cars, one stop per car, a safety car) with the declared run
// snapshot and two basis sessions; real data only as committed segments replayed by the engine (C84).
import { carId, feedId, type FrameNumber, type LapRecord, type OpenSpan } from '@pitwall/domain';
import { SessionRunner, SessionTracker, type StepResult } from '@pitwall/engine';
import { asOfNow, projectionAsOf, runAsOf, type AsOfView, type Calculator, type CalculatorId, type EngineView, type IncrementalCalculator } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { runAsOfSeries } from '../../../../engine/src/calc/as-of.ts';
import { countReads } from '../../../../engine/test/support/scheduler.ts';
import { segmentPackets } from '../../../../../test-support/segments.ts';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { committedTrack, COVERED, LIVE, LONG_RACE_TRACK, liveOrder, livePass, longRaceView, race, replaySegment, viewOfStep, type Replay, type Sample } from './as-of-support.ts';

/** Every refined calculator the analysis package exports (the registry the bridge's features register). */
const REFINED: readonly Calculator[] = [...LIVE.values()].filter((c) => c.id.startsWith('refined:'));

/** The live calculators the refined ones need, in dependency order (the round, upstream refined and `liveFrom` units included). */
const ORDER = liveOrder(COVERED);

/** A refined calculator as an incremental one; throws, naming it, where it is not. */
const incremental = (calc: Calculator): IncrementalCalculator<unknown, unknown> => {
  if (calc.kind !== 'incremental') throw new Error(`${calc.id} is ${calc.kind}, not incremental`);
  return calc;
};

/** Every refined calculator as an incremental one (throws for the first that is not). */
const refinedIncremental = (): void => {
  for (const c of REFINED) incremental(c);
};

/**
 * The outputs an accumulator is made and folded with: none (C31.2: it holds no round output, no other unit's output);
 * any read throws, naming the output read.
 */
class NoOutputs extends Map<CalculatorId, unknown> {
  override get(id: CalculatorId): never {
    throw new Error(`an accumulator read the output of ${id}: it holds no other unit's output (C31.2)`);
  }
  override has(id: CalculatorId): never {
    throw new Error(`an accumulator read the output of ${id}: it holds no other unit's output (C31.2)`);
  }
}
const NO_OUTPUTS: ReadonlyMap<CalculatorId, unknown> = new NoOutputs();

/** The incremental units of `ORDER`'s pass: each one's accumulator, made by `init` and folded by `update`, as the scheduler does (C30: `init` again on a rewind). */
class Accumulators {
  readonly #accs = new Map<CalculatorId, unknown>();

  /** Folds `view` (its delta since the view before) into every incremental unit's accumulator; `init` on the first view and on a rewind. */
  step(view: EngineView): void {
    const v = { ...view, outputs: NO_OUTPUTS };
    for (const calc of ORDER) {
      if (calc.kind !== 'incremental') continue;
      const acc = this.#accs.has(calc.id) && view.delta.rewound === undefined ? calc.update(this.#accs.get(calc.id), view.delta, v) : calc.init(v);
      this.#accs.set(calc.id, acc);
    }
  }

  /** The run's pass on `view`: every quick unit computed, every incremental unit's `output` of its accumulator. */
  pass(view: EngineView): Map<CalculatorId, unknown> {
    const outputs = new Map<CalculatorId, unknown>(view.outputs);
    for (const calc of ORDER) {
      const v = { ...view, outputs };
      outputs.set(calc.id, calc.kind === 'quick' ? calc.compute(v) : calc.output(this.#accs.get(calc.id), v));
    }
    return outputs;
  }
}

/** The refined ids whose incremental output differs from the from-scratch one (`livePass`: `init`, then `output`), each with the frame. */
const mismatches = (incrementalPass: ReadonlyMap<CalculatorId, unknown>, scratchPass: ReadonlyMap<CalculatorId, unknown>, label: string): string[] =>
  REFINED.flatMap((c) => {
    try {
      expect(incrementalPass.get(c.id)).toEqual(scratchPass.get(c.id));
      return [];
    } catch {
      return [`${c.id} ${label}`];
    }
  });

// ---------------------------------------------------------------------------------------------------------------------
// The long race

/** The declared run snapshot and the basis of the long race, the same at every frame (fixed for the run, C62a; every compound's tyre role named). */
const RUN = longRaceView(race.lastFrame);

/** The long race's view after `frame` (its delta from `from`, default the frame before), with the run's snapshot, basis and track file. */
const viewAt = (frame: FrameNumber, from?: FrameNumber): EngineView => {
  const v = race.viewAt(frame, from === undefined ? {} : { from });
  return { ...v, live: { ...v.live, session: { ...v.live.session, trackId: LONG_RACE_TRACK } }, track: RUN.track, profiles: RUN.profiles, basis: RUN.basis };
};

const framesOfLaps = (from: number, to: number): FrameNumber[] => Array.from({ length: to - from + 1 }, (_, i) => race.framesOfLap(from + i)).flat();

const openOf = (view: EngineView, machine: string, car: number, kind: string): OpenSpan | undefined =>
  (view.situation.byMachine[machine] ?? []).find((s) => s.carId === carId(car) && s.kind === kind) as OpenSpan | undefined;

/** Car 0 stops at the end of lap 15 (`long-race.ts`): the frames of its stop's laps. */
const STOP_FRAMES = framesOfLaps(15, 17);

/** A frame while car 0 is in the pit lane (mid-stop). */
const PIT = STOP_FRAMES.find((f) => openOf(race.viewAt(f), 'car-location', 0, 'pitLane') !== undefined) as FrameNumber;

/** The frame car 0's in-lap is recorded provisional and its confirmed record is not yet appended (C25: it supersedes the provisional a frame later). */
const PROVISIONAL = STOP_FRAMES.find((f) => {
  const own = (race.viewAt(f).history.laps as readonly LapRecord[]).filter((l) => l.carId === carId(0) && l.lapNumber === 15);
  return own.length === 1 && own[0]!.status === 'provisional';
}) as FrameNumber;

/** A frame in the middle of car 0's out-lap, back on track (its new stint open, mid-stint). */
const OUT_LAP = (() => {
  const out = STOP_FRAMES.filter((f) => openOf(race.viewAt(f), 'car-activity-race', 0, 'outLap') !== undefined && openOf(race.viewAt(f), 'car-location', 0, 'track') !== undefined);
  return out[Math.floor(out.length / 2)] as FrameNumber;
})();

/** A frame under the safety car (the race's session phase neutralised). */
const SC = framesOfLaps(30, 33).find((f) => (race.viewAt(f).situation.byMachine['session-phase-race'] ?? []).some((s) => s.kind === 'neutralised')) as FrameNumber;

const EARLY = race.framesOfLap(2)[3] as FrameNumber;
/** The first frame of lap 14, reached from lap 3 by one delta spanning ten laps (a unit the scheduler ran on none of them). */
const JUMPED = race.framesOfLap(14)[0] as FrameNumber;
/** The first frame of lap 55, reached from lap 45 by one delta. */
const JUMPED_LATE = race.framesOfLap(55)[0] as FrameNumber;
const LAST = race.framesOfLap(70).at(-1) as FrameNumber;

/** The walk: every frame of laps 1–3, 14–18, 29–35 and 69–70 one by one; between them one delta each (laps 4–13, 19–28, 36–44, 46–54, 56–68). */
const STEPS: FrameNumber[] = [...framesOfLaps(1, 3), ...framesOfLaps(14, 18), ...framesOfLaps(29, 35), race.framesOfLap(45)[0]!, JUMPED_LATE, ...framesOfLaps(69, 70)];

const SAMPLES: ReadonlySet<FrameNumber> = new Set([EARLY, JUMPED, PIT, PROVISIONAL, OUT_LAP, SC, JUMPED_LATE, LAST]);

/** The run snapshot with two AI drivers' profiles swapped in the association (an association decision, C62c, C76). */
const SWAPPED: EngineView['profiles'] = (() => {
  const p = RUN.profiles;
  if (!p.known) throw new Error('no profiles in the long race view');
  const ai = [...p.value.association.aiDriver];
  [ai[0], ai[1]] = [ai[1]!, ai[0]!];
  return { ...p, value: { ...p.value, association: { ...p.value.association, aiDriver: ai } } } as EngineView['profiles'];
})();

type Seen = { incremental: Map<CalculatorId, unknown>; scratch: Map<CalculatorId, unknown> };
type Walk = { at: Map<FrameNumber, Seen>; swapped: Seen; unswappedScratch: Map<CalculatorId, unknown> };

let walked: Walk | undefined;

/** The walk over `STEPS` (once for the file): at each sample the run's pass and the from-scratch pass, at the last also with the swapped association. */
const walk = (): Walk => {
  if (walked !== undefined) return walked;
  refinedIncremental();
  const accs = new Accumulators();
  const at = new Map<FrameNumber, Seen>();
  let swapped: Seen | undefined;
  let unswappedScratch: Map<CalculatorId, unknown> | undefined;
  STEPS.forEach((frame, i) => {
    const view = viewAt(frame, i === 0 ? undefined : STEPS[i - 1]);
    accs.step(view);
    if (!SAMPLES.has(frame)) return;
    at.set(frame, { incremental: accs.pass(view), scratch: livePass(ORDER, view) });
    if (frame === LAST) {
      const other = { ...view, profiles: SWAPPED };
      swapped = { incremental: accs.pass(other), scratch: livePass(ORDER, other) };
      unswappedScratch = at.get(frame)!.scratch;
    }
  });
  walked = { at, swapped: swapped!, unswappedScratch: unswappedScratch! };
  return walked;
};

const expectSame = (frame: FrameNumber, label: string): void => {
  const seen = walk().at.get(frame);
  expect(seen, `${label}: frame ${frame} sampled`).toBeDefined();
  expect(mismatches(seen!.incremental, seen!.scratch, `at frame ${frame} (${label})`)).toEqual([]);
};

describe('every refined calculator is incremental (C31, C87)', () => {
  it('the registry holds refined calculators', () => {
    expect(REFINED.length).toBeGreaterThan(0);
  });

  it("each is kind 'incremental'", () => {
    expect(REFINED.filter((c) => c.kind !== 'incremental').map((c) => c.id)).toEqual([]);
  });

  it('the long race has the frames the split cases need', () => {
    expect([PIT, PROVISIONAL, OUT_LAP, SC].every((f) => typeof f === 'number')).toBe(true);
    expect(new Set(STEPS).size).toBe(STEPS.length);
    expect(STEPS.every((f, i) => i === 0 || f > STEPS[i - 1]!)).toBe(true);
    for (const f of SAMPLES) expect(STEPS, `sample ${f}`).toContain(f);
  });
});

describe('on the long race with the declared snapshot and a basis: incremental = from scratch (C31.3)', () => {
  it('at every sampled frame, each refined output equals init over the projection then output', () => {
    const { at } = walk();
    expect(at.size).toBe(SAMPLES.size);
    const all = [...at].flatMap(([frame, seen]) => mismatches(seen.incremental, seen.scratch, `at frame ${frame}`));
    expect(all).toEqual([]);
  }, 600_000);

  it('the refined outputs are known there (the walk compares values, not unknowns)', () => {
    const seen = walk().at.get(LAST)!;
    expect(REFINED.filter((c) => (seen.scratch.get(c.id) as { known?: boolean } | undefined)?.known !== true).map((c) => c.id)).toEqual([]);
  }, 600_000);

  it('after one delta spanning ten laps (the scheduler merges what a unit missed)', () => {
    expectSame(JUMPED, 'merged delta, laps 4–13');
    expectSame(JUMPED_LATE, 'merged delta, laps 46–54');
  }, 600_000);
});

describe('the statistic split at the cut frame (rule 2): the open piece as from scratch', () => {
  it('a car mid-stop: in the pit lane at the cut frame', () => {
    expectSame(PIT, 'car 0 in the pit lane');
  }, 600_000);

  it("a car's lap provisional at the cut frame, its confirmed record not yet appended (C25)", () => {
    expectSame(PROVISIONAL, "car 0's in-lap provisional");
  }, 600_000);

  it('a car mid out-lap, its new stint open (mid-stint)', () => {
    expectSame(OUT_LAP, "car 0's out-lap");
  }, 600_000);

  it('under the safety car: a lap whose neutralisation is still open', () => {
    expectSame(SC, 'safety car');
  }, 600_000);
});

describe('the accumulator holds no profile (C31.2, C62c)', () => {
  it('after an association change, its output equals from scratch under the new association', () => {
    const { swapped, unswappedScratch } = walk();
    // the change moves refined outputs, so the comparison is not empty
    expect(REFINED.some((c) => JSON.stringify(swapped.scratch.get(c.id)) !== JSON.stringify(unswappedScratch.get(c.id)))).toBe(true);
    expect(mismatches(swapped.incremental, swapped.scratch, 'at the last frame, two AI drivers swapped')).toEqual([]);
  }, 600_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Rewinds: a committed segment replayed by the engine

/** Flashbacks on lap 7: three passes through the window (`fixtures/index.json`). */
const FLASHBACK = 'race-singapore-wet-flashback.pwrec.gz';

type Rewound = { rewinds: number; compared: number; mismatched: string[] };

/**
 * Replays `file` frame by frame (`SessionTracker`, `SessionRunner`), each step's view folded into the accumulators as
 * the scheduler folds them (`init` again on a rewind, C30); after each rewind, on the step that rewound, a few steps after
 * and every 15th step, the run's pass is compared with the from-scratch pass on the same view.
 */
async function replayWithRewinds(file: string): Promise<Rewound> {
  refinedIncremental();
  const tracker = new SessionTracker({ feedId: feedId(file) });
  const events = (await segmentPackets(file)).flatMap(({ packet, receivedAtMs }) => tracker.push(packet, receivedAtMs));
  const all = [...events, ...tracker.end()].flatMap((e) => (e.type === 'frame' ? [e.frame] : []));
  const first = all.find((f) => f.session !== undefined);
  if (first?.session === undefined) throw new Error(`${file}: no frame carried a session`);
  const frames = all.slice(all.indexOf(first));
  const runner = new SessionRunner({ feedId: feedId(file), sessionUid: first.sessionUid, session: first.session });
  const track = committedTrack(first.session.trackId);
  const accs = new Accumulators();
  const out: Rewound = { rewinds: 0, compared: 0, mismatched: [] };
  let sinceRewind = Infinity;
  let i = 0;
  for (const f of frames) {
    runner.apply(f, (r: StepResult) => {
      const view = viewOfStep(r, track);
      accs.step(view);
      if (r.delta.rewound !== undefined) {
        out.rewinds++;
        sinceRewind = 0;
      }
      if (out.rewinds > 0 && (sinceRewind <= 3 || i % 15 === 0)) {
        out.compared++;
        out.mismatched.push(...mismatches(accs.pass(view), livePass(ORDER, view), `at step ${i} (frame ${r.state.frameNumber}), ${out.rewinds} rewinds`));
      }
      sinceRewind++;
    });
    i++;
  }
  return out;
}

describe(`after a rewind: ${FLASHBACK} replayed with the declared snapshot (C30, C33)`, () => {
  it('each refined output equals from scratch over the projection, so a run that never had the undone frames', async () => {
    const r = await replayWithRewinds(FLASHBACK);
    expect(r.rewinds).toBeGreaterThan(0);
    expect(r.compared).toBeGreaterThan(r.rewinds);
    expect(r.mismatched).toEqual([]);
  }, 600_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// C31.1: the entries read per frame

/** The laps C31.1 compares. */
const EARLY_LAP = 7;
const LATE_LAP = 70;

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Per lap, the outputs the refined calculators read (the run's pass at the frame before the lap; from scratch, computed once). */
const outputsBefore = new Map<number, Map<CalculatorId, unknown>>();
const outputsOfLap = (lap: number): Map<CalculatorId, unknown> => {
  let o = outputsBefore.get(lap);
  if (o === undefined) outputsBefore.set(lap, (o = livePass(ORDER, viewAt((race.framesOfLap(lap)[0]! - 1) as FrameNumber))));
  return o;
};

/**
 * The projection entries `calc` reads per frame of `lap` incrementally, averaged over the lap's frames (C31.1; counted,
 * never timed, through the counting view without the guard as `test/work.ts` counts): its accumulator made on the frame
 * before the lap, each frame's delta folded (`update`) and its `output` given.
 */
const incrementalReads = (calc: IncrementalCalculator<unknown, unknown>, lap: number): number => {
  const frames = race.framesOfLap(lap);
  const before = (frames[0]! - 1) as FrameNumber;
  const outputs = outputsOfLap(lap);
  let acc = calc.init({ ...viewAt(before), outputs: NO_OUTPUTS });
  return mean(
    frames.map((f) =>
      countReads(
        calc as Calculator,
        { ...viewAt(f), outputs },
        (v) => {
          acc = calc.update(acc, v.delta, { ...v, outputs: NO_OUTPUTS });
          return calc.output(acc, v);
        },
        { guarded: false },
      ),
    ),
  );
};

describe(`C31.1: a refined calculator's incremental reads per frame at lap ${LATE_LAP} are at most twice those at lap ${EARLY_LAP}`, () => {
  for (const calc of REFINED) {
    it(calc.id, () => {
      const inc = incremental(calc);
      const early = incrementalReads(inc, EARLY_LAP);
      const late = incrementalReads(inc, LATE_LAP);
      expect(late, `incremental: ${early} entries a frame at lap ${EARLY_LAP}`).toBeLessThanOrEqual(2 * early);
    }, 600_000);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The as-of form folds: `runAsOfSeries`

/** A full lap's worth of a 20-car race at its line crossing into lap 10 (`fixtures/index.json`). */
const LAP10 = 'race-zandvoort-lap10.pwrec.gz';

/** `view` as an as-of view of the sample's frame (as `refined-as-of.test.ts` cuts it). */
const asOfAt = (view: EngineView, s: Sample): AsOfView => {
  const cut = projectionAsOf({ history: view.history, situation: view.situation }, s.frame);
  return { ...asOfNow(view), history: cut.history, situation: cut.situation, frame: s.frame, at: s.at, profiles: s.profiles, outputs: new Map() };
};

describe(`the as-of form of an incremental unit folds: ${LAP10} replayed with the declared snapshot`, () => {
  let replay: Replay;
  beforeAll(async () => {
    replay = await replaySegment(LAP10, ORDER, (i, n) => i === Math.floor(n / 4) || i === Math.floor(n / 2) || i === n - 1);
  }, 600_000);

  it('every unit of REFINED_AS_OF whose live calculator is incremental carries its fold', () => {
    const missing = REFINED_AS_OF.filter((u) => LIVE.get(u.id)?.kind === 'incremental' || u.id.startsWith('refined:')).filter((u) => u.fold === undefined);
    expect(missing.map((u) => u.id)).toEqual([]);
  });

  it('runAsOfSeries over the sampled frames equals runAsOf at each', () => {
    expect(replay.samples.length).toBe(3);
    const series = runAsOfSeries(REFINED_AS_OF, asOfNow(replay.final), replay.samples.map((s) => ({ frame: s.frame, at: s.at, profiles: s.profiles })));
    replay.samples.forEach((s, i) => {
      const one = runAsOf(REFINED_AS_OF, asOfAt(replay.final, s));
      for (const u of REFINED_AS_OF) expect(series[i]?.get(u.id), `${u.id} as of frame ${s.frame}`).toEqual(one.get(u.id));
    });
  }, 600_000);
});
