// `forecast-score`'s tables (SP4.3a spec 7.1): scored cases, per driver type their number, mean absolute error and
// bias. No targets (S2). The breakdown (race-model Plan 1 Task F4; design §13): every sliced row split by what was
// known of the car at the case's predict frame, the coverage of the forecast's intervals and its PIT histogram.
import {
  currentLaps,
  known,
  unknown,
  type BreakdownRow,
  type CarId,
  type CaseSlices,
  type CoverageRow,
  type FrameNumber,
  type LapRecord,
  type PitRow,
  type PitStopRecord,
  type Predictive,
  type ScoreCase,
  type ScoreTable,
  type SessionTime,
  type SliceKey,
} from '@pitwall/domain';
import type { DeepReadonly, EngineView } from '@pitwall/engine/readers';
import { neutralisationsOverlapping } from '../shared/neutralised.ts';

/** The summary of one driver type's cases; without a case its mean and bias are not known (C3). */
export function summary(cases: readonly ScoreCase[], at: SessionTime): ScoreTable['ai'] {
  const n = cases.length;
  if (n === 0) return { n, meanAbs: unknown('insufficientData'), bias: unknown('insufficientData') };
  let abs = 0;
  let sum = 0;
  for (const c of cases) {
    abs += Math.abs(c.error);
    sum += c.error;
  }
  return { n, meanAbs: known(abs / n, at), bias: known(sum / n, at) };
}

/** A table of `cases`, split AI and human; `at` is when its newest fact was recorded. */
export function scoreTable(name: string, unit: ScoreTable['unit'], cases: ScoreCase[], at: SessionTime): ScoreTable {
  return {
    name,
    unit,
    ai: summary(cases.filter((c) => c.driver === 'ai'), at),
    human: summary(cases.filter((c) => c.driver === 'human'), at),
    cases,
  };
}

/** One scored case: `error` = actual − predicted. */
export const scored = (c: Omit<ScoreCase, 'error'>): ScoreCase => ({ ...c, error: c.actual - c.predicted });

// ---------------------------------------------------------------------------------------------------------------------
// The slices

/** Every slice of the breakdown, in the order its lines are listed. */
export const SLICE_KEYS: readonly SliceKey[] = ['lapOfRace', 'lapsSinceStop', 'compound', 'driver', 'neutralised'];

/** The bucket of a lap of the race: `1-5`, `6-15`, `16-30`, `31+`. */
export function lapOfRaceBucket(lap: number): '1-5' | '6-15' | '16-30' | '31+' {
  if (lap <= 5) return '1-5';
  if (lap <= 15) return '6-15';
  if (lap <= 30) return '16-30';
  return '31+';
}

/** The bucket of the laps since the last stop: `0` (the in-lap), `1` (the out-lap), `2`, `3-5`, `6-15`, `16+`. */
export function lapsSinceStopBucket(laps: number): '0' | '1' | '2' | '3-5' | '6-15' | '16+' {
  if (laps <= 0) return '0';
  if (laps === 1) return '1';
  if (laps === 2) return '2';
  if (laps <= 5) return '3-5';
  if (laps <= 15) return '6-15';
  return '16+';
}

/** What the slices read: the projection's laps, stops and spans and, for a running session, the open spans. */
export type SliceSource = {
  history: Pick<EngineView['history'], 'laps' | 'pitStops' | 'spans'>;
  situation?: Pick<EngineView['situation'], 'byMachine'>;
};

/** The name a slot's driver goes by in the breakdown: its driver name, `car <id>` when it has none. */
const driverName = (names: readonly string[], car: CarId): string => {
  const name = names[car];
  return name === undefined || name === '' ? `car ${car}` : name;
};

/**
 * The slicer of `source`: a case's slices from only what was known of the car at its predict frame (design §13), read
 * once per source. Of the car's newest lap record at the frame (a record describes its crossing, C26): `lapOfRace` its
 * lap number's bucket, `compound` its actual compound; `lapsSinceStop` its lap number less the lap of the car's last
 * stop known then (a pit stop record of the frame or before, a penalty stop none; the newest record's own in-lap
 * counts unless a known record of that stop says penalty; the race start counts as a stop on lap 0); `driver` the
 * slot's name (`names`); `neutralised` whether a neutralisation (SC, VSC, red flag) covers the frame (C26).
 */
export function slicer(source: SliceSource, names: readonly string[]): (car: CarId, frame: FrameNumber) => CaseSlices {
  const lapsOf: DeepReadonly<LapRecord>[][] = [];
  for (const l of currentLaps(source.history.laps as readonly LapRecord[])) (lapsOf[l.carId] ??= []).push(l);
  const stopsOf: DeepReadonly<PitStopRecord>[][] = [];
  for (const s of source.history.pitStops) (stopsOf[s.carId] ??= []).push(s);
  const neutralisedAt = new Map<FrameNumber, boolean>();
  const neutralised = (frame: FrameNumber): boolean => {
    let n = neutralisedAt.get(frame);
    if (n === undefined) {
      n = neutralisationsOverlapping(source, frame, frame + 1).length > 0;
      neutralisedAt.set(frame, n);
    }
    return n;
  };
  return (car, frame) => {
    let newest: DeepReadonly<LapRecord> | undefined;
    for (const l of lapsOf[car] ?? []) if (l.frame <= frame && (newest === undefined || l.lapNumber > newest.lapNumber)) newest = l;
    const lap = newest?.lapNumber ?? 0;
    const known = (stopsOf[car] ?? []).filter((s) => s.frame <= frame && s.lap <= lap);
    let lastStop = 0;
    for (const s of known) if (!s.penaltyServed && s.lap > lastStop) lastStop = s.lap;
    if (newest?.inLap === true && !known.some((s) => s.lap === lap && s.penaltyServed)) lastStop = lap;
    return {
      lapOfRace: lapOfRaceBucket(lap),
      lapsSinceStop: lapsSinceStopBucket(lap - lastStop),
      compound: newest?.actualCompound ?? 'unknown',
      driver: driverName(names, car),
      neutralised: neutralised(frame) ? 'yes' : 'no',
    };
  };
}

/** Car `car`'s slices at `frame` (`slicer`'s, for one case). */
export const slicesAt = (source: SliceSource, car: CarId, frame: FrameNumber, names: readonly string[]): CaseSlices => slicer(source, names)(car, frame);

// ---------------------------------------------------------------------------------------------------------------------
// The rows

/**
 * The breakdown of row `row` (horizon `horizon`, `null` for an experiment): per slice, one line per value its cases
 * have (in the order they first appear), each the summary per driver type of exactly the cases of that value. No case,
 * no line.
 */
export function breakdownRows(row: string, horizon: number | null, cases: readonly ScoreCase[], at: SessionTime): BreakdownRow[] {
  const rows: BreakdownRow[] = [];
  for (const slice of SLICE_KEYS) {
    const byValue = new Map<string, ScoreCase[]>();
    for (const c of cases) {
      const value = c.slices[slice];
      const of = byValue.get(value);
      if (of === undefined) byValue.set(value, [c]);
      else of.push(c);
    }
    for (const [value, of] of byValue) {
      rows.push({ row, horizon, slice, value, ai: summary(of.filter((c) => c.driver === 'ai'), at), human: summary(of.filter((c) => c.driver === 'human'), at) });
    }
  }
  return rows;
}

/** The `p` quantile of sorted samples (linear between the order statistics, the samples' own at 0 and 1). */
function quantile(sorted: readonly number[], p: number): number {
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const a = sorted[lo] as number;
  const b = sorted[Math.min(lo + 1, sorted.length - 1)] as number;
  return a + (h - lo) * (b - a);
}

/**
 * The predictive distribution of `samples` (one per drawn race, at least one) against `actual`: the PIT (the share of
 * samples below the actual, ties counted half) and the central 50 % and 90 % intervals.
 */
export function predictiveOf(samples: readonly number[], actual: number): Predictive {
  const sorted = [...samples].sort((a, b) => a - b);
  let below = 0;
  for (const s of sorted) below += s < actual ? 1 : s === actual ? 0.5 : 0;
  return {
    pit: below / sorted.length,
    interval50: [quantile(sorted, 0.25), quantile(sorted, 0.75)],
    interval90: [quantile(sorted, 0.05), quantile(sorted, 0.95)],
  };
}

/** The cases whose forecast has samples. */
const withSamples = (cases: readonly ScoreCase[]) => cases.filter((c): c is ScoreCase & { predictive: Predictive } => c.predictive !== undefined);

/** The central intervals of the coverage, by level. */
const LEVELS = [
  { level: 0.5, interval: 'interval50' },
  { level: 0.9, interval: 'interval90' },
] as const;

/**
 * The coverage of row `row`: of its cases whose forecast has samples, per level (0.5, 0.9) and driver type how many and
 * how many have their actual inside the central interval of that level, bounds included. No case with samples, no line.
 */
export function coverageRows(row: string, horizon: number | null, cases: readonly ScoreCase[]): CoverageRow[] {
  const sampled = withSamples(cases);
  if (sampled.length === 0) return [];
  return LEVELS.map(({ level, interval }) => {
    const count = (driver: ScoreCase['driver']) => {
      const of = sampled.filter((c) => c.driver === driver);
      const covered = of.filter((c) => {
        const [low, high] = c.predictive[interval];
        return low <= c.actual && c.actual <= high;
      }).length;
      return { n: of.length, covered };
    };
    return { row, horizon, level, ai: count('ai'), human: count('human') };
  });
}

/** The number of bins of a PIT histogram. */
const PIT_BINS = 10;

/** The PIT histogram of row `row`: its cases with samples in 10 bins of width 0.1, a PIT of 1 in the last; none without such a case. */
export function pitRow(row: string, cases: readonly ScoreCase[]): PitRow | undefined {
  const sampled = withSamples(cases);
  if (sampled.length === 0) return undefined;
  const bins = new Array<number>(PIT_BINS).fill(0);
  for (const c of sampled) {
    const bin = Math.min(PIT_BINS - 1, Math.max(0, Math.floor(c.predictive.pit * PIT_BINS)));
    bins[bin] = (bins[bin] ?? 0) + 1;
  }
  return { row, bins };
}
