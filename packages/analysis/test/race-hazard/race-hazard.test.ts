// `race-hazard` (SP4.3b spec §5.2, plan 4.3b1 Task 16; C3, C14, C41, C44, C47, C62b): per remaining lap the chance an
// SC and a VSC starts on it, from the track file's hazard by race fraction (ruling R22), scaled by the lobby's SC setting;
// the duration pmfs; and the neutralisation out now with the pmf of its laps left. Rows 1 to 6 and 9 of the brief, and
// R1 (rewind). Every output is computed both ways, the scheduled run and the as-of form, through the guarded view
// (`hazardOf`, C41).
//
// The views are built by hand: the leader (car 0) completes lap i on frame 100 i, a second car (car 1, position 2) on
// frame 100 i + 10, so a span opened or closed on frame 100 i + 50 lies inside the leader's lap i + 1. A neutralisation
// has run k laps when the leader crossed the line k times since the frame it opened on.
import { carId, known, unknown, type LapRecord, type OpenSpan, type Span, type WeekendPhase } from '@pitwall/domain';
import { ALL_CHANGE_TAGS, asOfNow, CalculatorRegistry, type ChangeTag, type EngineView, type HistoryDelta } from '@pitwall/engine/readers';
import { Scheduler } from '@pitwall/engine';
import { describe, expect, it } from 'vitest';
import { engineView, lap, neutralisation, openNeutralisation, phaseSpans, RACE_PHASES, RACING } from '../../../../test-support/builders/index.ts';
import { generateRace, GENERATOR_DEFAULTS, type GeneratorCar } from '../../../../test-support/race-generator/index.ts';
import { LIVE_AREA_FIELDS } from '../../../engine/test/support/guarded-input.ts';
import { guarded } from '../../../engine/test/support/scheduler.ts';
import { RACE_HAZARD, RACE_HAZARD_CONFIG, type RaceHazardOutput } from '../../src/race-hazard/index.ts';
import {
  chanceOn,
  conditioned,
  expectDurations,
  expectPmf,
  fileRefined,
  HAZARD,
  hazardAsOf,
  hazardOf,
  inputOfView,
  meanLaps,
  raceHazardCalculator,
  READS,
  refinedStandIns,
  TRACK,
  trackWith,
  withHazardProfiles,
  withLobby,
  type Refined,
} from './support.ts';
import { GAPS, type GapsOutput } from '../../src/gaps/index.ts';
import { gapsCalculator } from '../../src/gaps/calculator.ts';
import { gapsOutput, orderOf } from '../gaps/output.ts';

type Level = 'off' | 'reduced' | 'standard' | 'increased';

/**
 * The change tags the runner hands with `view` (C40; `SessionRunner`): every tag on the first frame (no `before`) and on
 * a rewind; else every live area (the cars move on every frame), the tag of each list that grew (`crossings`:
 * `miniSectors`; a span list `spans:<id>` itself) and `spans:<id>` of each sub-machine whose open spans changed since
 * `before`, the frame before's view.
 */
function changeTagsOf(view: EngineView, before: EngineView | undefined): Set<ChangeTag> {
  if (before === undefined || view.delta.rewound !== undefined) return new Set(ALL_CHANGE_TAGS);
  const tags = new Set<ChangeTag>(Object.keys(LIVE_AREA_FIELDS) as ChangeTag[]);
  const { before: was, after: now } = view.delta;
  for (const [list, length] of Object.entries(now) as [keyof typeof now, number | undefined][]) {
    if ((length ?? 0) > (was[list] ?? 0)) tags.add((list === 'crossings' ? 'miniSectors' : list) as ChangeTag);
  }
  const machines = new Set([...Object.keys(view.situation.byMachine), ...Object.keys(before.situation.byMachine)]);
  for (const machine of machines) {
    const open = (v: EngineView): string => JSON.stringify((v.situation.byMachine as Record<string, unknown>)[machine] ?? []);
    if (open(view) !== open(before)) tags.add(`spans:${machine}` as ChangeTag);
  }
  return tags;
}

/** The leader's (car 0) laps 1..n, each on frame 100 i, and a second car's (position 2) on frame 100 i + 10, in frame order. */
const leaderLaps = (n: number): LapRecord[] =>
  Array.from({ length: n }, (_, k) => k + 1).flatMap((i) => [
    lap({ carId: carId(0), lapNumber: i, positionAtEnd: 1, frame: 100 * i, completedAt: 90_000 * i }),
    lap({ carId: carId(1), lapNumber: i, positionAtEnd: 2, frame: 100 * i + 10, completedAt: 90_000 * i + 900 }),
  ]);

/** A session-phase span of `kind` open since `startFrame`. */
const openPhase = (kind: string, startFrame = 0, detail: unknown = undefined): OpenSpan => ({
  machine: RACE_PHASES,
  id: 0,
  kind,
  start: startFrame * 900,
  confirmed: true,
  detail,
  startFrame,
});

type ViewOver = {
  /** Laps the leader has completed. */
  done?: number;
  total?: number;
  level?: Level;
  /** The open session-phase span; default `racing` since frame 0. */
  open?: OpenSpan;
  closed?: Span[];
  weekendPhase?: WeekendPhase;
  track?: EngineView['track'];
  config?: EngineView['config'];
};

/**
 * The leader's progress at frame `frame` in the views' model (it completes lap i on frame 100 i): `frame / 100` laps
 * completed plus the part of the current one, on `gaps`' x (completed laps + mini-sectors / 50).
 */
const progressAt = (frame: number): number => frame / 100;

/** A neutralisation span's phase on `gaps`' x (`GapsOutput.phases`): an SC or VSC by its car, a suspension `red`; other kinds none. */
function phaseOf(span: OpenSpan | Span): GapsOutput['phases'] {
  if ('endFrame' in span && !span.confirmed) return [];
  const kind = span.kind === 'suspended' ? 'red' : span.kind === 'neutralised' ? ((span.detail as { car: 'SC' | 'VSC' }).car) : undefined;
  if (kind === undefined) return [];
  return [
    {
      kind,
      fromLap: progressAt(span.startFrame),
      toLap: 'endFrame' in span ? known(progressAt(span.endFrame), span.end) : unknown('notApplicable'),
      span: { machine: span.machine, id: span.id },
    },
  ];
}

/**
 * `gaps`' output for these views (SP4.3c Task 6, O10): the leader (car 0) ahead of car 1, its progress now lap `done + 1`
 * just begun (as the session time 1 s after its line crossing), and the neutralisations as phases on its progress.
 */
const gapsFor = (done: number, spans: readonly (OpenSpan | Span)[]): GapsOutput =>
  gapsOutput({
    intervals: orderOf([carId(0), carId(1)]),
    leaderProgress: known({ lap: done + 1, fraction: 0.01 }, 90_000 * done + 1_000),
    phases: spans.flatMap(phaseOf),
  });

/** A race view: the leader has completed `done` laps of `total`, the lobby's SC setting is `level`. */
function view({ done = 0, total = 44, level = 'standard', open = openPhase('racing'), closed = [], weekendPhase, track = TRACK, config = {} }: ViewOver = {}): EngineView {
  const situation = weekendPhase === undefined ? RACING : { ...RACING, weekendPhase };
  const { spans, situation: withOpen } = phaseSpans(closed, open, situation);
  return engineView({
    history: { laps: leaderLaps(done), spans },
    situation: withOpen,
    session: { totalLaps: total, settings: { safetyCar: level } },
    track,
    config,
    sessionTime: 90_000 * done + 1_000,
    outputs: new Map([[GAPS, gapsFor(done, [...closed, open])]]),
  });
}

/** The known value of an output. */
const valueOf = (out: RaceHazardOutput) => {
  if (!out.known) throw new Error(`race-hazard: unknown (${out.reason})`);
  return out.value;
};

/** The output's entry for lap `lap`. */
const entry = (out: RaceHazardOutput, lap: number) => valueOf(out).byLap.find((e) => e.lap === lap);

/** Every remaining lap from `from` to `total` is the table's chance times `factor`. */
function expectTable(out: RaceHazardOutput, from: number, total: number, factor = 1, label = ''): void {
  for (let lap = from; lap <= total; lap++) {
    const e = entry(out, lap);
    expect(e, `${label} lap ${lap}`).toBeDefined();
    expect(e!.sc, `${label} sc on lap ${lap}`).toBeCloseTo(chanceOn(HAZARD, lap, total, 'sc', factor), 12);
    expect(e!.vsc, `${label} vsc on lap ${lap}`).toBeCloseTo(chanceOn(HAZARD, lap, total, 'vsc', factor), 12);
  }
}

/** The output's entry for lap `lap` holds `chances` (within 1e-12). */
function expectEntry(out: RaceHazardOutput, lap: number, chances: { sc: number; vsc: number }): void {
  const e = entry(out, lap);
  expect(e?.lap, `lap ${lap}`).toBe(lap);
  expect(e!.sc, `sc on lap ${lap}`).toBeCloseTo(chances.sc, 12);
  expect(e!.vsc, `vsc on lap ${lap}`).toBeCloseTo(chances.vsc, 12);
}

/** The SC neutralisation detail with these stages. */
const scDetail = (...stages: Array<'deployed' | 'returning'>) => ({ car: 'SC' as const, stages: stages.map((stage, i) => ({ stage, at: 495_000 + i * 1_000 })) });

describe('race-hazard', () => {
  it('byLap: lap 1 from lapOne, later laps from byFraction by race fraction, times the lobby factor', () => {
    // before the start: every lap of the 44, lap 1 from lapOne, lap n from the bin of (n − 0.5) / 44 (ruling R22)
    const start = hazardOf(view());
    expect(valueOf(start).byLap.map((e) => e.lap)).toEqual(Array.from({ length: 44 }, (_, i) => i + 1));
    expect(valueOf(start).lobbyFactor).toBe(1);
    expectEntry(start, 1, HAZARD.lapOne);
    expectTable(start, 1, 44, 1, 'at the start');
    // the bin edge: lap 11 is at 10.5 / 44 = 0.239 (the first bin), lap 12 at 11.5 / 44 = 0.261 (the second)
    expectEntry(start, 11, HAZARD.byFraction[0]!);
    expectEntry(start, 12, HAZARD.byFraction[1]!);
    // the durations are the table's
    expectDurations(valueOf(start).durationLaps, HAZARD.durationLaps);
    expect(valueOf(start).active).toBeNull();

    // the leader has completed 10 laps: the remaining laps are 11 to 44, by the leader's laps (not car 1's)
    const later = hazardOf(view({ done: 10 }));
    expect(valueOf(later).byLap.map((e) => e.lap)).toEqual(Array.from({ length: 34 }, (_, i) => i + 11));
    expectTable(later, 11, 44, 1, 'after lap 10');

    // on the grid, in the formation and under the start lights: the chances from lap 1 (spec §5.2's behaviour table)
    for (const kind of ['grid', 'formation', 'startLights']) {
      const before = hazardOf(view({ open: openPhase(kind) }));
      expect(valueOf(before).byLap.map((e) => e.lap), kind).toEqual(Array.from({ length: 44 }, (_, i) => i + 1));
      expectTable(before, 1, 44, 1, kind);
    }
  });

  // Simulator switch Task H (port of Plan 2 C4's `raceHazardFromProfiles` tests to the calculator): the unit publishes
  // the refined rates of the track role's profile over the file's lap-1 and by-fraction shape (their mean over laps
  // 1..totalLaps the refined rate), and duration pmfs whose means are the refined `scLaps` / `vscLaps`.
  it("the hazard's rates are the refined rates over the file's shape; the durations' means the refined ones", () => {
    const planted: Refined = { sc: 0.03, vsc: 0.004, scLaps: 3.1, vscLaps: 1.7 };
    const own = fileRefined(HAZARD, 44);
    const k = { sc: planted.sc / own.sc, vsc: planted.vsc / own.vsc };
    const start = valueOf(hazardOf(view(), planted));
    expect(start.byLap).toHaveLength(44);
    for (const e of start.byLap) {
      expect(e.sc, `sc on lap ${e.lap}`).toBeCloseTo(k.sc * chanceOn(HAZARD, e.lap, 44, 'sc'), 12);
      expect(e.vsc, `vsc on lap ${e.lap}`).toBeCloseTo(k.vsc * chanceOn(HAZARD, e.lap, 44, 'vsc'), 12);
    }
    const mean = (kind: 'sc' | 'vsc') => start.byLap.reduce((s, e) => s + e[kind], 0) / 44;
    expect(mean('sc')).toBeCloseTo(planted.sc, 12);
    expect(mean('vsc')).toBeCloseTo(planted.vsc, 12);
    expect(meanLaps(start.durationLaps.sc)).toBeCloseTo(planted.scLaps, 9);
    expect(meanLaps(start.durationLaps.vsc)).toBeCloseTo(planted.vscLaps, 9);
    // later in the race the remaining laps keep the same scale (the rate's exposure is every lap of the race)
    const later = hazardOf(view({ done: 10 }), planted);
    for (let lap = 11; lap <= 44; lap++) expectEntry(later, lap, { sc: k.sc * chanceOn(HAZARD, lap, 44, 'sc'), vsc: k.vsc * chanceOn(HAZARD, lap, 44, 'vsc') });
    // the file's absolute numbers do not matter: the file's chances × 3 give the same output
    const tripled = { ...HAZARD, lapOne: { sc: 3 * HAZARD.lapOne.sc, vsc: 3 * HAZARD.lapOne.vsc }, byFraction: HAZARD.byFraction.map((b) => ({ upTo: b.upTo, sc: 3 * b.sc, vsc: 3 * b.vsc })) };
    const onTripled = valueOf(hazardOf(view({ track: trackWith(known({ value: tripled, source: 'test' }, 0)) }), planted));
    onTripled.byLap.forEach((e, i) => {
      expect(e.sc, `sc on lap ${e.lap}`).toBeCloseTo(start.byLap[i]!.sc, 12);
      expect(e.vsc, `vsc on lap ${e.lap}`).toBeCloseTo(start.byLap[i]!.vsc, 12);
    });
  });

  // SP4.3c Task 6 (O10, C43, C25): the leader's lap now is `gaps`' `leaderProgress`, never the unit's own reading of
  // the lap records (a provisional lap and the confirmed one that supersedes it are one lap)
  describe("the leader's lap is gaps' leaderProgress", () => {
    /** A view after the leader's lap 10 whose lap records are `laps` and whose `gaps` says the leader is on lap `lap`. */
    const withRecords = (laps: LapRecord[], lap: number): EngineView => {
      const base = view({ done: 10 });
      return {
        ...base,
        history: { ...base.history, laps },
        outputs: new Map([[GAPS, gapsOutput({ intervals: orderOf([carId(0), carId(1)]), leaderProgress: known({ lap, fraction: 0.01 }, 0) })]]),
      };
    };

    it('a provisional and a confirmed record of the leader\'s lap 10 give one answer: laps 11 to 44 remain', () => {
      const records = leaderLaps(10);
      const provisional: LapRecord = { ...records[records.length - 2]!, status: 'provisional' } as LapRecord;
      const confirmed: LapRecord = { ...records[records.length - 2]!, supersedes: { list: 'laps', index: records.length - 2 } } as LapRecord;
      const onlyProvisional = hazardOf(withRecords([...records.slice(0, -2), provisional], 11));
      const both = hazardOf(withRecords([...records.slice(0, -2), provisional, confirmed], 11));
      expect(valueOf(onlyProvisional).byLap.map((e) => e.lap)).toEqual(Array.from({ length: 34 }, (_, i) => i + 11));
      expect(both).toEqual(onlyProvisional);
    });

    it('the remaining laps follow gaps, not the lap records: records through lap 9, the leader on lap 12, laps 12 to 44 remain', () => {
      const out = hazardOf(withRecords(leaderLaps(9), 12));
      expect(valueOf(out).byLap.map((e) => e.lap)).toEqual(Array.from({ length: 33 }, (_, i) => i + 12));
      expectTable(out, 12, 44, 1, 'the leader on lap 12');
    });
  });

  it('an open neutralised span gives active with the duration pmf conditioned on its laps run; returning ends it this lap', () => {
    // an SC opened in the leader's lap 6 (frame 550)
    const sc = (stages: Array<'deployed' | 'returning'> = ['deployed']) => ({ ...openNeutralisation({ kind: 'SC', start: 495_000, startFrame: 550 }), detail: scDetail(...stages) });
    // no crossing since it opened: it has run 0 laps, the pmf itself
    const fresh = valueOf(hazardOf(view({ done: 5, open: sc() }))).active;
    expect(fresh?.condition).toBe('sc');
    expectPmf(fresh?.remainingLaps, conditioned(HAZARD.durationLaps.sc, 0), 'run 0');
    // two crossings since (laps 6 and 7 completed on frames 600 and 700): run 2, the pmf from index 2 renormalised
    const run2 = valueOf(hazardOf(view({ done: 7, open: sc() }))).active;
    expect(run2?.condition).toBe('sc');
    expectPmf(run2?.remainingLaps, [0.4 / 0.7, 0.3 / 0.7], 'run 2');
    // a VSC that has run one lap
    const vsc = openNeutralisation({ kind: 'VSC', start: 495_000, startFrame: 550 });
    const vscRun1 = valueOf(hazardOf(view({ done: 6, open: vsc }))).active;
    expect(vscRun1?.condition).toBe('vsc');
    expectPmf(vscRun1?.remainingLaps, [0.4 / 0.5, 0.1 / 0.5], 'vsc run 1');
    // returning: it ends this lap
    const returning = valueOf(hazardOf(view({ done: 7, open: sc(['deployed', 'returning']) }))).active;
    expect(returning?.condition).toBe('sc');
    expectPmf(returning?.remainingLaps, [1], 'returning');
    // the durations stay the table's
    expectDurations(valueOf(hazardOf(view({ done: 7, open: sc() }))).durationLaps, HAZARD.durationLaps);
  });

  it('no start on the laps while one is out and the lap after', () => {
    // an SC out since frame 550 (leader's lap 6), the leader on lap 7 (run 1, at most 3 laps left: it ends by lap 9)
    const out = hazardOf(view({ done: 6, open: openNeutralisation({ kind: 'SC', start: 495_000, startFrame: 550 }) }));
    expect(valueOf(out).byLap[0]?.lap).toBe(7);
    // this lap it is out, and the next lap it is either still out or it is the lap after it ended
    expect(entry(out, 7)).toEqual({ lap: 7, sc: 0, vsc: 0 });
    expect(entry(out, 8)).toEqual({ lap: 8, sc: 0, vsc: 0 });
    // past its longest duration and the lap after it, the table's chances
    expectTable(out, 11, 44, 1, 'past the SC');

    // an SC that closed in the leader's current lap 7 (frame 650): laps 7 and 8 no start, the table from lap 9
    const SC_THIS_LAP = neutralisation({ kind: 'SC', start: 315_000, end: 585_000, startFrame: 350, endFrame: 650 });
    const endedNow = hazardOf(view({ done: 6, closed: [SC_THIS_LAP], open: openPhase('racing', 650) }));
    expect(valueOf(endedNow).active).toBeNull();
    expect(entry(endedNow, 7)).toEqual({ lap: 7, sc: 0, vsc: 0 });
    expect(entry(endedNow, 8)).toEqual({ lap: 8, sc: 0, vsc: 0 });
    expectTable(endedNow, 9, 44, 1, 'ended in lap 7');

    // an SC that closed in the leader's lap 6 (frame 550), the leader now on lap 7: lap 7 is the lap after, lap 8 the table's
    const SC_LAST_LAP = neutralisation({ kind: 'SC', start: 225_000, end: 495_000, startFrame: 250, endFrame: 550 });
    const endedBefore = hazardOf(view({ done: 6, closed: [SC_LAST_LAP], open: openPhase('racing', 550) }));
    expect(entry(endedBefore, 7)).toEqual({ lap: 7, sc: 0, vsc: 0 });
    expectTable(endedBefore, 8, 44, 1, 'ended in lap 6');
  });

  // SP4.3c Task 6 fix round (F1, C26): the phases' bounds and the leader's lap now come from `gaps`, one source, and the
  // phase of a neutralisation is the one that names its span (machine and span id), never one matched by time. Each
  // case lists a decoy phase first: another span's, at the same session time; the right one gives values the lap
  // records (`leaderLapAt`) would not, so only `gaps`' phase of that span passes.
  describe("the neutralisation's phase is gaps' phase of its span (by span id)", () => {
    /** `view(over)` with `gaps`' output: the leader on lap `done + 1`, the phases `phases`. */
    const withPhases = (over: ViewOver & { done: number }, phases: GapsOutput['phases']): EngineView => ({
      ...view(over),
      outputs: new Map([[GAPS, gapsOutput({ intervals: orderOf([carId(0), carId(1)]), leaderProgress: known({ lap: over.done + 1, fraction: 0.01 }, 0), phases })]]),
    });

    it('the open one: its laps run count from the phase of its span, not the first open phase listed', () => {
      // an SC open since frame 550 (span id 2), the leader on lap 8 (7 done); gaps places its start at 4.5 (4 laps done
      // then): run 3. A decoy open phase of span 8 at 6.5 (run 1) comes first; the lap records give 5 (run 2).
      const sc = { ...openNeutralisation({ kind: 'SC', start: 495_000, startFrame: 550, id: 2 }), detail: scDetail('deployed') };
      const phases: GapsOutput['phases'] = [
        { kind: 'SC', fromLap: 6.5, toLap: unknown('notApplicable'), span: { machine: RACE_PHASES, id: 8 } },
        { kind: 'SC', fromLap: 4.5, toLap: unknown('notApplicable'), span: { machine: RACE_PHASES, id: 2 } },
      ];
      const active = valueOf(hazardOf(withPhases({ done: 7, open: sc }, phases))).active;
      expect(active?.condition).toBe('sc');
      expectPmf(active?.remainingLaps, conditioned(HAZARD.durationLaps.sc, 3), 'run 3, from the phase of span 2');
    });

    it('the last closed one: its end is the phase of its span, not a phase that ended at the same session time', () => {
      // an SC (span id 4) closed on frame 550 at 495 000, the leader on lap 7 (6 done). gaps ends its phase at 4.5 (in
      // lap 5): laps 5 and 6 blocked, lap 7 on the table's. A decoy phase of span 9 ends at the same session time at 6.5
      // (lap 7, blocking 7 and 8); the lap records give lap 6 (blocking 7).
      const closed = neutralisation({ kind: 'SC', start: 225_000, end: 495_000, startFrame: 250, endFrame: 550, id: 4 });
      const phases: GapsOutput['phases'] = [
        { kind: 'SC', fromLap: 2.5, toLap: known(6.5, 495_000), span: { machine: RACE_PHASES, id: 9 } },
        { kind: 'SC', fromLap: 2.5, toLap: known(4.5, 495_000), span: { machine: RACE_PHASES, id: 4 } },
      ];
      const out = hazardOf(withPhases({ done: 6, closed: [closed], open: openPhase('racing', 550) }, phases));
      expect(valueOf(out).active).toBeNull();
      expectTable(out, 7, 44, 1, 'ended in lap 5 by the phase of span 4');
    });
  });

  // SP4.3c Task 4 (B7, C18): a span closed with `confirmed: false` never was a neutralisation, so it blocks no start;
  // the block follows the last confirmed one (`lastNeutralisation`, shared/neutralised.ts).
  it('B7: after an SC closed `confirmed: false`, the next laps are the table, not blocked', () => {
    // an SC that never was, opened and closed in the leader's lap 7 (frames 620 to 650), the leader still on lap 7
    const NEVER = neutralisation({ kind: 'SC', start: 560_000, end: 563_000, startFrame: 620, endFrame: 650, confirmed: false });
    const out = hazardOf(view({ done: 6, closed: [NEVER], open: openPhase('racing', 650) }));
    expect(valueOf(out).active).toBeNull();
    expectTable(out, 7, 44, 1, 'after an unconfirmed SC');

    // a confirmed SC that closed in lap 4 (frame 350), then the one that never was in lap 7: lap 7 on is the table
    const CONFIRMED = neutralisation({ kind: 'SC', start: 135_000, end: 315_000, startFrame: 150, endFrame: 350 });
    const after = hazardOf(view({ done: 6, closed: [CONFIRMED, NEVER], open: openPhase('racing', 650) }));
    expectTable(after, 7, 44, 1, 'after a confirmed SC in lap 4 and an unconfirmed one in lap 7');
  });

  it('Reduced ×0.5, Increased ×1.5, Off → every chance 0', () => {
    expect(RACE_HAZARD_CONFIG.defaults).toEqual({ reducedFactor: 0.5, increasedFactor: 1.5, scQueueMaxGapMs: 3000, scQueueMaxGapChangeMs: 500 });
    const reduced = hazardOf(view({ level: 'reduced' }));
    expect(valueOf(reduced).lobbyFactor).toBe(0.5);
    expectTable(reduced, 1, 44, 0.5, 'reduced');
    const increased = hazardOf(view({ level: 'increased' }));
    expect(valueOf(increased).lobbyFactor).toBe(1.5);
    expectTable(increased, 1, 44, 1.5, 'increased');
    const off = hazardOf(view({ level: 'off' }));
    expect(valueOf(off).lobbyFactor).toBe(0);
    expect(valueOf(off).byLap).toHaveLength(44);
    expect(valueOf(off).byLap.every((e) => e.sc === 0 && e.vsc === 0)).toBe(true);
    // the durations do not scale
    for (const out of [reduced, increased, off]) expectDurations(valueOf(out).durationLaps, HAZARD.durationLaps);
    // the factors are config (C47): an override is read through view.config
    const overridden = hazardOf(view({ level: 'reduced', config: { [RACE_HAZARD_CONFIG.key]: { reducedFactor: 0.25 } } }));
    expect(valueOf(overridden).lobbyFactor).toBe(0.25);
    expectTable(overridden, 1, 44, 0.25, 'reduced 0.25');
  });

  it('no track file or no hazard → notApplicable; totalLaps unknown → insufficientData', () => {
    expect(hazardOf(view({ track: unknown('notApplicable') }))).toEqual(unknown('notApplicable'));
    expect(hazardOf(view({ track: trackWith(unknown('notApplicable')) }))).toEqual(unknown('notApplicable'));
    // totalLaps not yet received (0 in the live state, C3: never a 0-lap race)
    expect(hazardOf(view({ total: 0 }))).toEqual(unknown('insufficientData'));
    // the as-of form with the session's totalLaps unknown (a stored session without it)
    const now = asOfNow(withHazardProfiles(view()));
    expect(hazardAsOf({ ...now, fixed: { ...now.fixed, totalLaps: unknown('notReceived') } })).toEqual(unknown('insufficientData'));
  });

  it('outside the race phase → notApplicable (C14)', () => {
    // ported in SP4.3d2 Task 6: qualifying has its own row, `fromLapOne` (`qualifying.test.ts`)
    const phases: WeekendPhase[] = [
      { kind: 'pending' },
      { kind: 'none' },
      { kind: 'practice', format: 'practice', segment: 1 },
    ];
    for (const weekendPhase of phases) expect(hazardOf(view({ weekendPhase })), weekendPhase.kind).toEqual(unknown('notApplicable'));
    // the race over or stopped (spec §5.2's behaviour table): suspended, finished, post-session
    for (const kind of ['suspended', 'finished', 'postSession']) {
      expect(hazardOf(view({ done: 20, open: openPhase(kind, 2_050) })), kind).toEqual(unknown('notApplicable'));
    }
  });

  it('runs only on its changes: a frame without a new leader lap, span change, settings change or new run snapshot does not run it', () => {
    const calc = raceHazardCalculator();
    expect(calc.reads).toEqual(expect.arrayContaining([...READS]));
    // `gaps` runs before it (its reads, SP4.3c Task 6), and the refined calculators it reads (stand-ins here, Task H);
    // their own frames never make `race-hazard` run (C41)
    const refined = fileRefined(HAZARD, 44);
    const scheduler = new Scheduler(CalculatorRegistry.build([...refinedStandIns(refined), gapsCalculator, calc].map((c) => guarded(c))), { freezeOutputs: true });
    scheduler.setNeeded([RACE_HAZARD]);
    /** Another run snapshot in force (a snapshot-chosen decision): other values, so the hazard must run again. */
    const other: Refined = { ...refined, sc: 2 * refined.sc };

    // the frames: each the view of a race moment, with the change tags and the delta of that frame
    type Step = { label: string; view: EngineView; changed: ChangeTag[]; laps: [before: number, after: number]; runs: boolean; snapshot?: Refined };
    const at = (v: EngineView, t: number): EngineView => ({ ...v, live: { ...v.live, sessionTime: t } });
    /**
     * The race at one of its moments: `first` the leader has completed 5 laps and car 1 4 (9 laps); `car1` car 1's lap 5
     * appended (10, position 2); `leader` the leader's lap 6 appended after it (11, position 1).
     */
    const racing = (moment: 'first' | 'car1' | 'leader', o: { level?: Level; open?: OpenSpan } = {}): EngineView => {
      const base = view({ done: 5, ...(o.level !== undefined && { level: o.level }), ...(o.open !== undefined && { open: o.open }) });
      const laps = base.history.laps.slice(0, 9);
      if (moment !== 'first') laps.push(base.history.laps[9]!);
      if (moment === 'leader') laps.push(lap({ carId: carId(0), lapNumber: 6, positionAtEnd: 1, frame: 600, completedAt: 540_000 }));
      return { ...base, history: { ...base.history, laps } };
    };
    const sc = openNeutralisation({ kind: 'SC', start: 560_000, startFrame: 640 });
    const steps: Step[] = [
      { label: 'the first frame', view: racing('first'), changed: ['session', 'laps', 'spans:session-phase-race'], laps: [0, 9], runs: true },
      { label: 'a timing-only frame', view: racing('first'), changed: ['timing'], laps: [9, 9], runs: false },
      { label: "car 1's lap, not the leader's", view: racing('car1'), changed: ['timing', 'laps'], laps: [9, 10], runs: false },
      { label: 'a session packet without a settings change', view: racing('car1'), changed: ['session'], laps: [10, 10], runs: false },
      { label: "the leader's lap", view: racing('leader'), changed: ['laps'], laps: [10, 11], runs: true },
      { label: 'an SC span opened', view: racing('leader', { open: sc }), changed: ['spans:session-phase-race'], laps: [11, 11], runs: true },
      { label: 'the lobby setting changed', view: racing('leader', { open: sc, level: 'reduced' }), changed: ['session'], laps: [11, 11], runs: true },
      { label: 'a timing-only frame under the SC', view: racing('leader', { open: sc, level: 'reduced' }), changed: ['timing'], laps: [11, 11], runs: false },
      { label: 'another run snapshot in force', view: racing('leader', { open: sc, level: 'reduced' }), changed: ['decisions'], laps: [11, 11], runs: true, snapshot: other },
      { label: 'a timing-only frame on it', view: racing('leader', { open: sc, level: 'reduced' }), changed: ['timing'], laps: [11, 11], runs: false, snapshot: other },
    ];
    steps.forEach((step, i) => {
      const delta: HistoryDelta = { before: { ...step.view.delta.after, laps: step.laps[0] }, after: { ...step.view.delta.after, laps: step.laps[1] } };
      const v = at({ ...step.view, delta, changed: new Set(step.changed) }, 1_000_000 + 100 * i);
      const input = inputOfView(v, step.snapshot ?? refined);
      const snapshot = step.snapshot === undefined ? input : { ...input, profiles: { ...input.profiles!, start: 'other', snapshots: { other: { ...input.profiles!.snapshots['H']!, fingerprint: 'other' } } } };
      const result = scheduler.run(snapshot);
      expect(result.errors, step.label).toEqual([]);
      expect(result.ran.includes(RACE_HAZARD), step.label).toBe(step.runs);
    });
  });

  it('R1: rewind: output equals a run without the undone frames (C33)', () => {
    // a lone car under a hazard high enough that the undone frames hold neutralisations; back from lap 9 to lap 6. Short
    // laps (30 s, 60 frames): `gaps` runs on every frame (the cars move), the hazard only on the frames that change what it reads
    const car: GeneratorCar = { paceMs: 30_000, human: false, sigmaMs: 0, rho: 0, mistakeRate: 0, mistakeMedianMs: 1_000, mistakeSigmaLog: 0.5, wearFactor: 1, stops: [] };
    const hazard = { ...HAZARD, lapOne: { sc: 0.5, vsc: 0 }, byFraction: [{ upTo: 1, sc: 0.3, vsc: 0.3 }] };
    const track = trackWith(known({ value: hazard, source: 'test' }, 0));
    const { race } = generateRace({ ...GENERATOR_DEFAULTS, cars: 1, field: [car], laps: 12, hazard }, 7);
    /** Frame `frame`'s view after frame `from` (default the frame before), with the change tags the runner hands with it (`changeTagsOf`), so the scheduler runs each unit only on the frames that change what it reads. */
    const viewAt = (frame: number, from?: number): EngineView => {
      const view = withLobby(race.viewAt(frame, from === undefined ? {} : { from }), 'standard', track);
      return { ...view, changed: changeTagsOf(view, frame > 1 ? race.viewAt(frame - 1) : undefined) };
    };
    // the leader's lap-6 crossing: the hazard runs on it in both runs (its leader lap; the rewind), so both outputs are of that frame
    const target = race.framesOfLap(6)[0]!;
    const undone = race.framesOfLap(9)[1]!;
    const refined = fileRefined(hazard, 12);
    const make = () => {
      const s = new Scheduler(CalculatorRegistry.build([...refinedStandIns(refined), gapsCalculator, raceHazardCalculator()].map((c) => guarded(c))), { freezeOutputs: true });
      s.setNeeded([RACE_HAZARD]);
      return s;
    };
    // the run that rewinds: frames 1 to `undone`, then back to `target`
    const rewinding = make();
    for (let f = 1; f <= undone; f++) rewinding.run(inputOfView(viewAt(f)));
    const back = rewinding.run(inputOfView(viewAt(target, undone)));
    expect(back.errors).toEqual([]);
    expect(back.ran).toContain(RACE_HAZARD);
    // the run that never received the undone frames
    const straight = make();
    let last;
    for (let f = 1; f <= target; f++) last = straight.run(inputOfView(viewAt(f)));
    expect(last!.ran).toContain(RACE_HAZARD);
    expect(back.outputs.get(RACE_HAZARD)).toEqual(last!.outputs.get(RACE_HAZARD));
    expect((back.outputs.get(RACE_HAZARD) as RaceHazardOutput).known).toBe(true);
  });
});
