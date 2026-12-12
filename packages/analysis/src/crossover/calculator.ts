// `crossover` (spec 3.4, B8, B9): for each of our cars, the field's green-lap medians per tyre type and lap number, the
// dry reference, the 110 % line, our %, the first car on another type faster than us in a sector, and the laps a switch
// takes to pay back: our whole green stop (simulator switch Task F; C43: `stop-cost`'s values through `stopLapsMs`
// against the green laps) over the lap gain. Quick (C31). Race only (C14): in every other weekend phase every field is
// `notApplicable`.
import {
  currentLaps,
  known,
  ourCars,
  tyreTypeOf,
  unknown,
  type CarId,
  type Crossover,
  type CrossoverLap,
  type EstimateSource,
  type FirstFaster,
  type Known,
  type LapRecord,
  type Ms,
  type NoiseCompound,
  type TrackWetness,
  type TyreType,
} from '@pitwall/domain';
import { membershipOf, openSpansOf, type DeepReadonly, type EngineView, type QuickCalculator } from '@pitwall/engine/readers';
import { isPaceLap, LAP_CLASSES_CONFIG, type LapClassOptions } from '../lap-classes/index.ts';
import { laneSourceOf, laneSourceReads } from '../pit-loss/lane-source.ts';
import { noiseCompound, stretchEndFractionOf, wholeStopReads, wholeStopsOf } from '../stop-cost/whole-stop.ts';
import { TRACK_WETNESS } from '../track-wetness/index.ts';
import { behaviourFor } from '../shared/behaviour.ts';
import { median } from '../shared/stats.ts';
import { CROSSOVER_BEHAVIOUR, phaseRow, type CrossoverEffect } from './behaviour.ts';
import { CROSSOVER_CONFIG } from './config.ts';
import { CROSSOVER, type CrossoverOutput } from './index.ts';

type Lap = DeepReadonly<LapRecord>;

/** A green lap with its tyre type. */
type TypedLap = { lap: Lap; type: TyreType };

const TYPES: readonly TyreType[] = ['slick', 'inter', 'wet'];
/** Each sector with its index in `sectorTimesMs`. */
const SECTORS = [
  [1, 0],
  [2, 1],
  [3, 2],
] as const;
const SESSION_PHASE = 'session-phase-race';

const NOT_APPLICABLE: Crossover = {
  ourType: unknown('notApplicable'),
  byLap: [],
  dryRefMs: unknown('notApplicable'),
  line110Ms: unknown('notApplicable'),
  ourPct: unknown('notApplicable'),
  firstFaster: unknown('notApplicable'),
  payback: unknown('notApplicable'),
};

/** Completion order: by the frame a lap describes (its crossing, C26), then its completion time. */
const byCompletion = (a: Lap, b: Lap): number => a.frame - b.frame || a.completedAt - b.completedAt;

/**
 * Whether laps can carry an excluded kind in their membership: some span of the race's session phase, closed or open,
 * has an excluded row. Without one no lap's membership needs looking up.
 */
function anyExcludedSpan(view: EngineView): boolean {
  const rows = CROSSOVER_BEHAVIOUR[SESSION_PHASE] ?? {};
  const excluded = (kind: string): boolean => rows[kind]?.excluded === true;
  return (view.history.spans[SESSION_PHASE] ?? []).some((s) => excluded(s.kind)) || openSpansOf(view, SESSION_PHASE).some((s) => excluded(s.kind));
}

/** The green laps (spec 3.4): current (C25), `forPace` (`lap-classes`, C43), no excluded row in their membership (C26), with a type. */
function greenLaps(view: EngineView, classes: LapClassOptions): TypedLap[] {
  const rows = CROSSOVER_BEHAVIOUR[SESSION_PHASE] ?? {};
  const checkMembership = anyExcludedSpan(view);
  const green: TypedLap[] = [];
  for (const lap of currentLaps(view.history.laps as LapRecord[])) {
    const type = tyreTypeOf(lap.actualCompound);
    if (type === undefined || !isPaceLap(lap, classes)) continue;
    if (checkMembership) {
      const span = membershipOf(view, lap)[SESSION_PHASE];
      if (span !== undefined && rows[span.kind]?.excluded === true) continue;
    }
    green.push({ lap, type });
  }
  return green.sort((a, b) => byCompletion(a.lap, b.lap));
}

/** The median of `laps` (integer ms, C4), known since the newest one's completion; `insufficientData` below `minCars`. */
function medianOf(laps: readonly Lap[], minCars: number): Known<Ms> {
  const lapMs = median(laps.map((l) => l.lapTimeMs));
  if (lapMs === undefined || laps.length < minCars) return unknown('insufficientData');
  const at = laps.reduce((t, l) => Math.max(t, l.completedAt), 0);
  return known(Math.round(lapMs), at);
}

/** Per lap number with a green lap, ascending, the median of each type's green laps. */
function byLapOf(green: readonly TypedLap[], minCars: number): CrossoverLap[] {
  const groups = new Map<number, Record<TyreType, Lap[]>>();
  for (const { lap, type } of green) {
    let group = groups.get(lap.lapNumber);
    if (group === undefined) groups.set(lap.lapNumber, (group = { slick: [], inter: [], wet: [] }));
    group[type].push(lap);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([lapNumber, group]) => ({
      lapNumber,
      medianMs: { slick: medianOf(group.slick, minCars), inter: medianOf(group.inter, minCars), wet: medianOf(group.wet, minCars) },
    }));
}

/** A type's latest known median with its lap number: the one of the highest lap number that has it. */
function latestMedianOf(byLap: readonly CrossoverLap[], type: TyreType): { lapNumber: number; medianMs: Extract<Known<Ms>, { known: true }> } | undefined {
  for (const row of [...byLap].reverse()) {
    const m = row.medianMs[type];
    if (m.known) return { lapNumber: row.lapNumber, medianMs: m };
  }
  return undefined;
}

/**
 * The compound a switch to `type` fits (the whole stop's new set): the compound most of the type's green laps of lap
 * `lapNumber` (the ones its median is of) ran, the first of them in completion order on a tie; an inter or wet type is
 * its own compound.
 */
function targetCompoundOf(green: readonly TypedLap[], type: TyreType, lapNumber: number): NoiseCompound | undefined {
  const counts = new Map<NoiseCompound, number>();
  for (const { lap, type: t } of green) {
    if (t !== type || lap.lapNumber !== lapNumber) continue;
    const c = noiseCompound(lap.visualCompound);
    if (c !== undefined) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: NoiseCompound | undefined;
  for (const [c, n] of counts) if (best === undefined || n > (counts.get(best) ?? 0)) best = c;
  return best;
}

/**
 * The first rival lap (completion order) on a type other than `ourType` whose sector beats our car's same sector on our
 * green lap of `ourType` of the same lap number (B9: our laps on an earlier type are not compared).
 */
function firstFasterOf(car: CarId, ourType: TyreType, green: readonly TypedLap[]): Known<FirstFaster> {
  const ours = new Map<number, Lap>();
  for (const { lap, type } of green) if (lap.carId === car && type === ourType) ours.set(lap.lapNumber, lap);
  for (const { lap, type } of green) {
    if (lap.carId === car || type === ourType) continue;
    const our = ours.get(lap.lapNumber);
    if (our === undefined) continue;
    for (const [sector, i] of SECTORS) {
      if (lap.sectorTimesMs[i] < our.sectorTimesMs[i]) {
        return known({ carId: lap.carId, type, sector, lapNumber: lap.lapNumber }, Math.max(lap.completedAt, our.completedAt));
      }
    }
  }
  return unknown('notApplicable');
}

/** Our car's crossover from the session's green laps and medians. */
function crossoverOf(view: EngineView, car: CarId, green: readonly TypedLap[], byLap: CrossoverLap[], dryRefMs: Known<Ms>, line110: number, payback: PaybackCtx): Crossover {
  const ownLaps = currentLaps(view.history.laps as LapRecord[])
    .filter((l) => l.carId === car)
    .sort(byCompletion);
  let ourType: Known<TyreType> = unknown('insufficientData');
  for (const lap of ownLaps.reverse()) {
    const type = tyreTypeOf(lap.actualCompound);
    if (type !== undefined) {
      ourType = known(type, lap.completedAt);
      break;
    }
  }

  const line110Ms: Known<Ms> = dryRefMs.known ? known(Math.round(dryRefMs.value * line110), dryRefMs.at) : dryRefMs;

  let latest: Lap | undefined;
  for (const { lap } of green) if (lap.carId === car) latest = lap;
  const ourPct: Known<number> = !dryRefMs.known
    ? dryRefMs
    : latest === undefined
      ? unknown('insufficientData')
      : known((latest.lapTimeMs / dryRefMs.value) * 100, Math.max(latest.completedAt, dryRefMs.at));

  const firstFaster: Known<FirstFaster> = ourType.known ? firstFasterOf(car, ourType.value, green) : unknown('insufficientData');

  return { ourType, byLap, dryRefMs, line110Ms, ourPct, firstFaster, payback: paybackOf(car, ourType, latest, green, byLap, payback) };
}

/** What the payback reads besides the laps: our cars' whole green stops and the stretch's end, each read once a frame. */
type PaybackCtx = { wholeStop: ReturnType<typeof wholeStopsOf>; stretchEnd: () => Known<number>; source: () => EstimateSource };

/**
 * Our whole green stop onto the faster type (simulator switch Task F; ruling Q1 b; C43: `stop-cost`'s values through
 * `stopLapsMs` against the green laps, its new set a fresh one of the target compound) over (our latest green lap − the
 * fastest other type's latest median); its source the green lane value's (review A15). `notApplicable` if none is faster.
 */
function paybackOf(car: CarId, ourType: Known<TyreType>, latest: Lap | undefined, green: readonly TypedLap[], byLap: readonly CrossoverLap[], ctx: PaybackCtx): Crossover['payback'] {
  if (!ourType.known || latest === undefined) return unknown('insufficientData');
  let fastest: { type: TyreType; lapNumber: number; medianMs: Extract<Known<Ms>, { known: true }> } | undefined;
  for (const type of TYPES) {
    if (type === ourType.value) continue;
    const m = latestMedianOf(byLap, type);
    if (m !== undefined && (fastest === undefined || m.medianMs.value < fastest.medianMs.value)) fastest = { type, ...m };
  }
  if (fastest === undefined || fastest.medianMs.value >= latest.lapTimeMs) return unknown('notApplicable');
  const compound = targetCompoundOf(green, fastest.type, fastest.lapNumber);
  if (compound === undefined) return unknown('insufficientData');
  const lossMs = ctx.wholeStop(car, compound, ctx.stretchEnd());
  if (!lossMs.known) return lossMs;
  const at = Math.max(lossMs.at, latest.completedAt, fastest.medianMs.at);
  return known({ laps: lossMs.value / (latest.lapTimeMs - fastest.medianMs.value), lossSource: ctx.source() }, at);
}

export const crossoverCalculator: QuickCalculator<CrossoverOutput> = {
  id: CROSSOVER,
  kind: 'quick',
  reads: ['laps', 'identity', ...wholeStopReads, ...laneSourceReads, { calculator: TRACK_WETNESS }, 'spans:weekend-phase', 'spans:session-phase-race'],
  cadence: 'frame',
  compute: (view): CrossoverOutput => {
    // the session's row (the weekend phase), over the grid's (C14: a pending phase reads as the race)
    const session: CrossoverEffect = Object.assign(
      {},
      phaseRow('pending'),
      ...behaviourFor({ 'weekend-phase': CROSSOVER_BEHAVIOUR['weekend-phase'] ?? {} }, view),
    );
    const cars = ourCars(view.live);
    const out: CrossoverOutput = {};
    if (session.notApplicable === true) {
      for (const car of cars) out[car] = NOT_APPLICABLE;
      return out;
    }
    const { minCars, line110 } = CROSSOVER_CONFIG.read(view);
    const green = greenLaps(view, { isRace: session.isRace === true, ...LAP_CLASSES_CONFIG.read(view) });
    const byLap = byLapOf(green, minCars);
    // the one dry reference is track-wetness's (O3, B3); without its output there is none yet (C3)
    const dryRefMs = (view.outputs.get(TRACK_WETNESS) as DeepReadonly<TrackWetness> | undefined)?.dryRefMs ?? unknown('insufficientData');
    // the whole stop's parts, each read once a frame and only when a payback needs them
    let stretchEnd: Known<number> | undefined;
    let source: EstimateSource | undefined;
    const payback: PaybackCtx = {
      wholeStop: wholeStopsOf(view),
      stretchEnd: () => (stretchEnd ??= stretchEndFractionOf(view)),
      source: () => (source ??= laneSourceOf(view, 'green')),
    };
    for (const car of cars) out[car] = crossoverOf(view, car, green, byLap, dryRefMs, line110, payback);
    return out;
  },
};
