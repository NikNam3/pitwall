// `mistakes` (F6): per mini-sector per car, the time lost against the car's own reference for that segment (the 20th
// percentile of its times of the segment over its last 5 clean green laps before the segment's lap; a rolling window
// stands in for a state correction, which would read the lap model, C31.2), classified, first match wins:
// `neutralised` (an SC, VSC or red flag, or a yellow in the segment's marshal zone, covering its start frame; one
// opening inside it only with a loss not over `bigLossMs`, D15), `contact` (a collision or a damage jump in the
// segment), `traffic` (within `trafficGapMs` behind another car at its start; never with such a span opening inside
// it, D15), else `own`; `big` over `bigLossMs`. A segment without a reference has no entry (C3), nor one with no racing pace (a pit visit: the behaviour
// table's `excluded`). Incremental (C31): the accumulator folds the projection alone (`fold.ts`); `output` adds what the
// open spans say (C20), and per car and lap the summary of the lap's entries (`lapSummaries`, F6SUM), built in the same
// pass as the entries, so equal to them by construction. A calculator: no topic (C42). Its as-of form (`mistakesAsOf`,
// simulator switch Task Q, review N3) is `init` over the projection cut at a frame, then `output` with the situation then.
import { MINI_SECTORS, type CarId, type LapLossSummary, type MachineId, type MiniSectorLoss, type MistakesOutput, type OpenSpan } from '@pitwall/domain';
import type { AsOfView, DeepReadonly, EngineView, IncrementalCalculator } from '@pitwall/engine/readers';
import { DAMAGE_CONFIG } from '../damage/config.ts';
import {
  covers,
  coversStart,
  emptyMistakes,
  foldMistakes,
  referenceLapsOf,
  rowOf,
  segmentEnd,
  segmentsAround,
  segmentStart,
  SPAN_MACHINES,
  zoneStartOf,
  type FoldConfig,
  type MistakesAcc,
  type Segment,
} from './fold.ts';
import { MISTAKES, MISTAKES_CONFIG } from './index.ts';

export type { MistakesAcc } from './fold.ts';

const ZONE_FLAGS = 'zone-flags';

/** What the calculator reads of a view: the projection, the open spans (C20) and the config; a live or an as-of view. */
type MistakesView = Pick<EngineView, 'history' | 'situation' | 'config'>;

/** A sub-machine's open spans (C20). */
const openSpans = (view: MistakesView, machine: MachineId): readonly DeepReadonly<OpenSpan>[] => view.situation.byMachine[machine] ?? [];

const foldConfigOf = (view: MistakesView): FoldConfig => {
  const { jumpPct, jumpWindowMs } = DAMAGE_CONFIG.read(view);
  return { jumpPct, jumpWindowMs, trafficGapMs: MISTAKES_CONFIG.read(view).trafficGapMs };
};

const init = (view: MistakesView): MistakesAcc => foldMistakes(emptyMistakes(), view, foldConfigOf(view));

/** An open span with an effect on the mini-sectors it covers. */
type OpenEffect = { machine: MachineId; span: DeepReadonly<OpenSpan>; effect: 'neutralised' | 'excluded' };

/** The open spans (C20) whose row has an effect. */
function openEffects(view: MistakesView): OpenEffect[] {
  const list: OpenEffect[] = [];
  for (const machine of SPAN_MACHINES) {
    for (const span of openSpans(view, machine)) {
      const effect = rowOf(machine, span.kind);
      if (effect !== 'measured') list.push({ machine, span, effect });
    }
  }
  return list;
}

/**
 * Where each marshal zone ends on the lap: at the next zone's start, the last one at the line. The zones' starts come
 * from their closed spans (the fold's) and their open ones (every zone has one while the session runs).
 */
function zoneEndsOf(acc: MistakesAcc, view: MistakesView): (zone: number) => number {
  const starts = new Map<number, number>();
  acc.zoneStarts.forEach((start, zone) => starts.set(zone, start));
  for (const span of openSpans(view, ZONE_FLAGS)) {
    const start = zoneStartOf(span);
    if (span.zone !== undefined && start !== undefined) starts.set(span.zone, start);
  }
  const sorted = [...new Set(starts.values())].sort((a, b) => a - b);
  return (zone) => {
    const start = starts.get(zone);
    return start === undefined ? 0 : (sorted.find((s) => s > start) ?? 1);
  };
}

/** What the open spans say of one mini-sector: `masked` a neutralising span opening inside it, not covering its start (D15). */
type Overlay = OpenEffect['effect'] | 'masked';
const OVERLAY_RANK: Record<Overlay, number> = { excluded: 2, neutralised: 1, masked: 0 };

/** Per mini-sector of the car (by index) what the open spans covering it say, `excluded` over `neutralised` over `masked`. */
function openOverlay(car: { segments: readonly Segment[] }, carId: CarId, effects: readonly OpenEffect[], zoneEnd: (zone: number) => number): Map<number, Overlay> {
  const overlay = new Map<number, Overlay>();
  for (const { machine, span, effect } of effects) {
    if (span.carId !== undefined && span.carId !== carId) continue;
    for (const [i, seg] of segmentsAround(car.segments, span.startFrame, Number.POSITIVE_INFINITY)) {
      if (!covers(machine, span, seg)) continue;
      if (span.zone !== undefined) {
        // only the segments of the flagged zone; a zone whose start is unknown places no yellow
        const start = zoneStartOf(span);
        if (start === undefined || !(segmentEnd(seg.segment) > start && segmentStart(seg.segment) < zoneEnd(span.zone))) continue;
      }
      const says: Overlay = effect === 'neutralised' && !coversStart(machine, span, seg) ? 'masked' : effect;
      const had = overlay.get(i);
      if (had === undefined || OVERLAY_RANK[says] > OVERLAY_RANK[had]) overlay.set(i, says);
    }
  }
  return overlay;
}

function output(acc: MistakesAcc, view: MistakesView): MistakesOutput {
  const { bigLossMs } = MISTAKES_CONFIG.read(view);
  const effects = openEffects(view);
  const zoneEnd = zoneEndsOf(acc, view);
  const byCar: MiniSectorLoss[][] = [];
  const referenceLaps: number[] = [];
  const lapSummaries: LapLossSummary[][] = [];
  for (let id = 0; id < acc.cars.length; id++) {
    const carId = id as CarId;
    const car = acc.cars[id];
    const entries: MiniSectorLoss[] = [];
    const summaries: LapLossSummary[] = [];
    const counts: number[] = [];
    byCar.push(entries);
    lapSummaries.push(summaries);
    referenceLaps.push(referenceLapsOf(acc, carId));
    if (car === undefined) continue;
    const overlay = openOverlay(car, carId, effects, zoneEnd);
    const segments = car.segments;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i] as Segment;
      const open = overlay.size === 0 ? undefined : overlay.get(i);
      if (seg.lossMs === null || seg.excluded || open === 'excluded') continue;
      const inZone = (zones: readonly number[]): boolean => zones.length > 0 && zones.some((zone) => segmentStart(seg.segment) < zoneEnd(zone));
      const big = seg.lossMs > bigLossMs;
      // D15: a neutralising span covering its start neutralises it; one opening inside it leaves a big loss own or
      // contact (the car's own incident raised it) and neutralises a small one
      const neutralised = seg.neutralised || inZone(seg.yellowZones) || open === 'neutralised';
      const masked = seg.masked || inZone(seg.maskedZones) || open === 'masked';
      const kind = neutralised || (masked && !big) ? 'neutralised' : seg.contact ? 'contact' : masked ? 'own' : seg.traffic ? 'traffic' : 'own';
      entries.push({ carId, lap: seg.lap, segment: seg.segment, at: seg.endAt, frame: seg.endFrame, lossMs: seg.lossMs, kind, big });
      summarise(summaries, counts, seg.lap, seg.endFrame, kind === 'own' && !big ? seg.lossMs : null);
    }
    // all own only with an entry for every mini-sector of the lap (E18's rule)
    for (let k = 0; k < summaries.length; k++) if (counts[k] !== MINI_SECTORS) (summaries[k] as LapLossSummary).allOwn = false;
  }
  return { byCar, referenceLaps, lapSummaries };
}

/**
 * Adds one entry of lap `lap` (on frame `frame`; `ownMs` its loss when `own` and not big, else `null`) to the car's
 * summaries, `counts` holding each summary's number of entries (F6SUM). A car's entries come in frame order, so lap by
 * lap: an entry of another lap than the last summary's starts a new one.
 */
function summarise(summaries: LapLossSummary[], counts: number[], lap: number, frame: LapLossSummary['firstFrame'], ownMs: number | null): void {
  let last = summaries.at(-1);
  if (last?.lap !== lap) {
    last = { lap, ownLossMs: 0, allOwn: true, firstFrame: frame, lastFrame: frame };
    summaries.push(last);
    counts.push(0);
  }
  counts[counts.length - 1] = (counts.at(-1) as number) + 1;
  if (ownMs === null) last.allOwn = false;
  else last.ownLossMs += ownMs;
  if (frame < last.firstFrame) last.firstFrame = frame;
  if (frame > last.lastFrame) last.lastFrame = frame;
}

/** Per car its mini-sectors' losses against its own reference, by cause (F6). */
export const mistakesCalculator: IncrementalCalculator<MistakesAcc, MistakesOutput> = {
  id: MISTAKES,
  kind: 'incremental',
  reads: ['miniSectors', 'laps', 'events', ...SPAN_MACHINES.map((machine) => `spans:${machine}` as const)],
  // a mini-sector closes about every 1.8 s per car: four runs a second keep every loss current, as `incidents`' do
  cadence: { hz: 4 },
  init,
  // a flashback starts the fold over (C30, C31.5)
  update: (acc, delta, view) => (delta.rewound !== undefined ? init(view) : foldMistakes(acc, view, foldConfigOf(view))),
  output,
};

/**
 * The calculator's output as of the view's frame (simulator switch Task Q, review N3): `init` over the projection cut
 * there, then `output` with the situation then; equal to the run's output at that frame (C31.3). Pure, so a rewind
 * needs nothing (C33).
 */
export const mistakesAsOf = (view: AsOfView): MistakesOutput => output(init(view), view);
