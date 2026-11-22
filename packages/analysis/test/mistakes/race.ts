// Test races for `mistakes` (F6): mini-sector crossings in the engine's convention, with the lap records, events and
// spans that classify them. Boundary `s` of lap `L` is the crossing (L, s); segment 0 is the start/finish line at the
// START of lap L, so the crossing that completes lap L is (L + 1, 0). Mini-sector `s` of lap L runs from (L, s) to
// (L, s + 1), or to (L + 1, 0) for s = 49. Every crossing, lap record, event and span describes the frame numbered by
// its time (`frame = at`), so frames and times agree (C26). Every test runs the calculator through its guarded view
// (C41), so a read it does not declare throws.
import {
  carId,
  MINI_SECTORS,
  type CarId,
  type LapRecord,
  type MachineId,
  type MiniSectorCrossing,
  type MiniSectorLoss,
  type MistakesOutput,
  type OpenSpan,
  type RaceEvent,
  type Span,
} from '@pitwall/domain';
import { projectionLengths, type EngineView, type HistoryDelta, type IncrementalCalculator } from '@pitwall/engine/readers';
import { guarded } from '../../../engine/test/support/scheduler.ts';
import { engineView, lap as lapRecord } from '../../../../test-support/builders/index.ts';
import { mistakesCalculator } from '../../src/mistakes/calculator.ts';

export const PACE_MS = 90_000;
/** One mini-sector at 90 s a lap. */
export const SEGMENT_MS = PACE_MS / MINI_SECTORS;
/** Cars 30 s apart: no car is within the traffic gap (1 s) of another unless a test puts it there. */
export const APART_MS = 30_000;

/** A delay of `ms` in mini-sector `segment` of lap `lap`: every later boundary of the car moves by `ms`. */
export type Delay = { lap: number; segment: number; ms: number };

/**
 * One car's run: it crosses (1, 0) at `startAt` and drives `laps` laps, lap `n` taking `paceOf(n)` (90 s by default,
 * a multiple of 50 ms so every segment is a whole ms) plus its delays; `lapOver(n)` overrides fields of lap `n`'s record.
 */
export type CarRun = {
  car: number;
  startAt: number;
  laps: number;
  paceOf?: (lap: number) => number;
  delays?: readonly Delay[];
  lapOver?: (lap: number) => Partial<LapRecord>;
};

const progressOf = (lap: number, segment: number): number => (lap - 1) * MINI_SECTORS + segment;

/** When the car crosses boundary (lap, segment): its start, the paces of the laps before, the segments before, the delays before. */
export function boundaryAt(run: CarRun, lap: number, segment: number): number {
  const paceOf = run.paceOf ?? (() => PACE_MS);
  let at = run.startAt;
  for (let n = 1; n < lap; n++) at += paceOf(n);
  at += (segment * paceOf(lap)) / MINI_SECTORS;
  const p = progressOf(lap, segment);
  for (const d of run.delays ?? []) if (progressOf(d.lap, d.segment) < p) at += d.ms;
  return at;
}

/** The car's crossings (1, 0) .. (laps, 49) and the closing (laps + 1, 0). */
export function crossingsOf(run: CarRun): MiniSectorCrossing[] {
  const list: MiniSectorCrossing[] = [];
  for (let lap = 1; lap <= run.laps + 1; lap++) {
    for (let segment = 0; segment < MINI_SECTORS; segment++) {
      if (lap === run.laps + 1 && segment > 0) break;
      const at = boundaryAt(run, lap, segment);
      list.push({ carId: carId(run.car), lap, segment, at, frame: at });
    }
  }
  return list;
}

/** The car's confirmed lap records 1..laps, each completed (and describing the frame) at its closing crossing. */
export function lapsOf(run: CarRun): LapRecord[] {
  return Array.from({ length: run.laps }, (_, i) => {
    const n = i + 1;
    const start = boundaryAt(run, n, 0);
    const end = boundaryAt(run, n + 1, 0);
    return lapRecord({ carId: carId(run.car), lapNumber: n, lapTimeMs: end - start, completedAt: end, frame: end, ...run.lapOver?.(n) });
  });
}

/** One step of a car's, a zone's or the session's contiguous spans of one sub-machine: its kind from `at` (its frame). */
export type SpanStep = { kind: string; at: number; detail?: unknown; confirmed?: boolean; joinedAt?: boolean };

/**
 * The contiguous spans of `machine` (C9, C26) of car `car` (or zone `zone`, or the session when both are absent): each
 * step opens at its `at`, on the frame numbered by it, and closes when the next one opens; the last one closes at `end`
 * or stays open. Span ids count from 0.
 */
export function chain(machine: MachineId, owner: { car?: number; zone?: number }, steps: readonly SpanStep[], end?: number): Array<Span | OpenSpan> {
  return steps.map((step, id) => {
    const closeAt = steps[id + 1]?.at ?? end;
    const open: OpenSpan = {
      machine,
      id,
      kind: step.kind,
      start: step.at,
      confirmed: step.confirmed ?? true,
      detail: step.detail,
      startFrame: step.at,
      ...(owner.car !== undefined && { carId: carId(owner.car) }),
      ...(owner.zone !== undefined && { zone: owner.zone }),
      ...(step.joinedAt === true && { joinedAt: true as const }),
    };
    return closeAt === undefined ? open : { ...open, end: closeAt, endFrame: closeAt };
  });
}

/** A car's car-location spans: on track from 0 (the engine joined there), then these steps. */
export const location = (car: number, steps: readonly SpanStep[] = []): Array<Span | OpenSpan> =>
  chain('car-location', { car }, [{ kind: 'track', at: 0, joinedAt: true }, ...steps]);

/** A car's car-status spans: competing from 0 (the engine joined so). */
export const status = (car: number): Array<Span | OpenSpan> => chain('car-status', { car }, [{ kind: 'competing', at: 0, joinedAt: true }]);

/** The race's session phase: racing from 0, then these steps (a `neutralised` step's detail: `scDetail`). */
export const sessionPhase = (steps: readonly SpanStep[] = []): Array<Span | OpenSpan> =>
  chain('session-phase-race', {}, [{ kind: 'racing', at: 0, joinedAt: true }, ...steps]);

/** The detail of a `neutralised` span: an SC (or VSC) deployed at `at`. */
export const scDetail = (at: number, car: 'SC' | 'VSC' = 'SC') => ({ car, stages: [{ stage: 'deployed', at }] });

/** A marshal zone's flags: green from 0, then these steps; every span's detail is the zone's start on the lap (`ZoneFlagDetail`). */
export const zoneFlags = (zone: number, startFraction: number, steps: readonly SpanStep[] = []): Array<Span | OpenSpan> =>
  chain(
    'zone-flags',
    { zone },
    [{ kind: 'green', at: 0, joinedAt: true }, ...steps].map((s) => ({ ...s, detail: { startFraction } })),
  );

/** The span is closed: it has its end frame (C20). */
export const isClosedSpan = (span: Span | OpenSpan): span is Span => 'endFrame' in span;

export type RaceInput = {
  runs: readonly CarRun[];
  events?: readonly RaceEvent[];
  /** Spans beyond each car's location and status and the session's racing phase: closed in the projection, open in the situation (C20). */
  spans?: ReadonlyArray<Span | OpenSpan>;
  /** The session-phase spans in place of `sessionPhase()`. */
  phases?: ReadonlyArray<Span | OpenSpan>;
  /** Each car's car-location spans in place of `location(car)`. */
  locations?: Readonly<Record<number, ReadonlyArray<Span | OpenSpan>>>;
  /** The `mistakes` config section. */
  config?: Record<string, number | boolean>;
  /** The `damage` config section (its jump grouping: `jumpPct`, `jumpWindowMs`). */
  damageConfig?: Record<string, number | boolean>;
};

/** Every fact and span of the race, the history of its whole run. */
export type Race = { crossings: MiniSectorCrossing[]; laps: LapRecord[]; events: RaceEvent[]; spans: Array<Span | OpenSpan>; input: RaceInput };

export function raceOf(input: RaceInput): Race {
  const { runs, events = [], spans = [], phases = sessionPhase(), locations = {} } = input;
  const crossings = runs.flatMap(crossingsOf).sort((a, b) => a.at - b.at || a.carId - b.carId);
  const laps = runs.flatMap(lapsOf).sort((a, b) => a.completedAt - b.completedAt || a.carId - b.carId);
  const all = [...phases, ...runs.flatMap((r) => [...(locations[r.car] ?? location(r.car)), ...status(r.car)]), ...spans];
  return { crossings, laps, events: [...events].sort((a, b) => a.at - b.at), spans: all, input };
}

/** The last time anything of the race happens: its last crossing. */
export const endOf = (race: Race): number => race.crossings.at(-1)?.at ?? 0;

/**
 * The race's view at session time `t` (default: its end): the crossings, laps and events up to `t`, each span opened by
 * then (one closing after `t` still open), the closed ones in the projection by machine in closing order, the open ones
 * in the situation (C20); a grand prix race, everything new.
 */
export function viewAt(race: Race, t = endOf(race), delta?: HistoryDelta): EngineView {
  const closed: Record<MachineId, Span[]> = {};
  const byMachine: Record<MachineId, OpenSpan[]> = {
    'weekend-phase': [{ machine: 'weekend-phase', id: 0, kind: 'race', start: 0, confirmed: true, detail: { format: 'grandPrix' }, startFrame: 0 }],
  };
  for (const span of race.spans) {
    if (span.start > t) continue;
    if (isClosedSpan(span) && span.end <= t) (closed[span.machine] ??= []).push(span);
    else {
      const { end: _end, endFrame: _endFrame, ...open } = span as Span;
      (byMachine[span.machine] ??= []).push(open);
    }
  }
  for (const list of Object.values(closed)) list.sort((a, b) => a.endFrame - b.endFrame);
  return engineView({
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine },
    history: {
      crossings: race.crossings.filter((c) => c.at <= t),
      laps: race.laps.filter((l) => l.completedAt <= t),
      events: race.events.filter((e) => e.at <= t),
      spans: closed,
    },
    config: { mistakes: race.input.config ?? {}, damage: race.input.damageConfig ?? {} },
    sessionTime: t,
    ...(delta !== undefined && { delta }),
  });
}

/** The delta from one view's projection to the next one's; `rewound` when the next one came from a flashback (C30). */
export const deltaOf = (from: EngineView, to: EngineView, rewound?: number): HistoryDelta => ({
  before: projectionLengths(from.history),
  after: projectionLengths(to.history),
  ...(rewound !== undefined && { rewound: { frameId: rewound, at: rewound } }),
});

/** The calculator through its guarded view (C41): built on first use, so a missing calculator fails each test, not the file. */
export const calc = (): IncrementalCalculator<unknown, MistakesOutput> => guarded(mistakesCalculator) as typeof mistakesCalculator;

/** The output from scratch: `init` over the view, then `output` on it, as on a fresh run. */
export const runAt = (view: EngineView): MistakesOutput => {
  const c = calc();
  return c.output(c.init(view), view);
};

/** The race's output from scratch at `t` (default: its end). */
export const run = (race: Race, t?: number): MistakesOutput => runAt(viewAt(race, t));

/** The entry of car `car`'s mini-sector `segment` of lap `lap`, if it has one. */
export const entryOf = (out: MistakesOutput, car: number, lap: number, segment: number): MiniSectorLoss | undefined =>
  (out.byCar[car] ?? []).find((e) => e.lap === lap && e.segment === segment);

/** Car `car`'s entries of lap `lap`. */
export const entriesOfLap = (out: MistakesOutput, car: number, lap: number): MiniSectorLoss[] => (out.byCar[car] ?? []).filter((e) => e.lap === lap);

/** The `id` as a car id. */
export const car = (id: number): CarId => carId(id);
