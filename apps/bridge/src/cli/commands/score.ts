import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FORECAST_SCORE } from '@pitwall/analysis';
import type { ServerMessage, TopicName } from '@pitwall/contracts';
import { unknown, type ForecastScoreReport, type Known, type ScoreTable, type Summary } from '@pitwall/domain';
import type { Estimator, EstimatorId } from '@pitwall/engine/readers';
import type { ChainInput } from '../../profiles/learn/chain.ts';
import type { StoredSlice } from '../../profiles/slices.ts';
import type { RecordedSnapshot } from '../../profiles/snapshot/index.ts';
import { loadFeatureConfig, recordingConfig } from '../../feature-config.ts';
import { FEATURES } from '../../features/index.generated.ts';
import type { FeedPipeline } from '../../pipeline/feed-pipeline.ts';
import { StartupError } from '../../startup-error.ts';
import { cliLogger, EXIT_INTERRUPTED, type CliIo } from '../io.ts';
import { GatedSource, gatedFeatures, JobGate } from '../job-gate.ts';
import { RECORDING_FEED, recordingHub, recordingPipeline, runToEnd } from '../process-recording.ts';
import { UsageError } from '../usage.ts';

const TOPIC: TopicName = 'forecastScore.report';
const CLIENT = 'pitwall-score';
const SUBSCRIPTION = 'report';

type Report = ForecastScoreReport;
type Forecast = Report['forecasts'][number];
/** A table as `--json` writes it and `--compare` reads it: without its cases. */
type Table = Omit<ScoreTable, 'cases'>;
type JsonReport = {
  experiments: Record<keyof Report['experiments'], Table>;
  forecasts: (Omit<Forecast, 'lapTime' | 'position' | 'baselinePosition'> & Record<ForecastTable, Table>)[];
  breakdown: Report['breakdown'];
  coverage: Report['coverage'];
  pit: Report['pit'];
};
/**
 * An old report of `--compare` may come from before the CRPS (SP4.3b1 Task 22) or before the like-for-like scores
 * (Task 27): its forecasts without `crps` or `sameCases`.
 */
type OldReport = {
  experiments?: Partial<JsonReport['experiments']>;
  forecasts?: (Omit<JsonReport['forecasts'][number], 'crps' | 'sameCases'> & { crps?: Forecast['crps']; sameCases?: Forecast['sameCases'] })[];
};

const EXPERIMENTS = ['rejoin', 'undercut', 'scStop'] as const;
const FORECAST_TABLES = ['lapTime', 'position', 'baselinePosition'] as const;
type ForecastTable = (typeof FORECAST_TABLES)[number];
/** The horizons and bases of the report printed when the job delivered nothing (R33): the job's defaults. */
const HORIZONS: readonly Forecast['horizon'][] = [1, 3, 5, 10];
const BASES: readonly Forecast['basis'][] = ['wear', 'age'];

/** The data dir's root as `dataDir` resolves it, without creating anything (the command stores nothing, C32). */
export function dataRoot(env: CliIo['env']): string {
  return env['PITWALL_DATA_DIR'] || join(env['HOME'] ?? homedir(), '.local', 'share', 'pitwall');
}

/** The report of a run that delivered no job result (R33): every count 0, every mean unknown. */
function emptyReport(): Report {
  const none = (bias: 'insufficientData' | 'notApplicable'): Summary => ({ n: 0, meanAbs: unknown('insufficientData'), bias: unknown(bias) });
  const noCrps = (): Forecast['crps'] => ({ ai: none('notApplicable'), human: none('notApplicable') });
  const noPoint = (): Forecast['crps'] => ({ ai: none('insufficientData'), human: none('insufficientData') });
  const empty = (name: string, unit: ScoreTable['unit']): ScoreTable => {
    const none: Summary = { n: 0, meanAbs: unknown('insufficientData'), bias: unknown('insufficientData') };
    return { name, unit, ai: none, human: { ...none }, cases: [] };
  };
  return {
    experiments: { rejoin: empty('rejoin', 'places'), undercut: empty('undercut', 'ms'), scStop: empty('scStop', 'ms') },
    forecasts: HORIZONS.flatMap((horizon) =>
      BASES.map((basis) => ({
        horizon,
        basis,
        lapTime: empty(`h${horizon}.${basis}.lapTime`, 'ms'),
        position: empty(`h${horizon}.${basis}.position`, 'places'),
        baselinePosition: empty(`h${horizon}.${basis}.baselinePosition`, 'places'),
        crps: noCrps(),
        sameCases: { crps: noCrps(), position: noPoint(), baseline: noPoint() },
      })),
    ),
    breakdown: [],
    coverage: [],
    pit: [],
  };
}

const withoutCases = ({ cases: _cases, ...table }: ScoreTable): Table => table;

/** The report as `--json` writes it: the whole report, every table without its cases. */
function jsonReport(report: Report): JsonReport {
  return {
    experiments: { rejoin: withoutCases(report.experiments.rejoin), undercut: withoutCases(report.experiments.undercut), scStop: withoutCases(report.experiments.scStop) },
    forecasts: report.forecasts.map((f) => ({
      horizon: f.horizon,
      basis: f.basis,
      lapTime: withoutCases(f.lapTime),
      position: withoutCases(f.position),
      baselinePosition: withoutCases(f.baselinePosition),
      crps: f.crps,
      sameCases: f.sameCases,
    })),
    breakdown: report.breakdown,
    coverage: report.coverage,
    pit: report.pit,
  };
}

/** A number of a table: whole ms, places to two decimals. */
const formatValue = (value: number, unit: Table['unit']): string => (unit === 'ms' ? String(Math.round(value)) : value.toFixed(2));
const formatChange = (change: number, unit: Table['unit']): string => {
  const text = formatValue(change, unit);
  if (Number(text) === 0) return formatValue(0, unit); // never "-0.00"
  return change > 0 ? `+${text}` : text;
};
const formatKnown = (value: Known<number>, unit: Table['unit']): string => (value.known ? formatValue(value.value, unit) : 'unknown');

/** A count, with `--compare` its old value and change. */
function countText(n: number, old: Summary | undefined): string {
  if (old === undefined) return `n ${n}`;
  const change = n - old.n;
  return `n ${n} (was ${old.n}, ${change > 0 ? `+${change}` : String(change)})`;
}

/** A mean, with `--compare` its old value and change. */
function knownText(value: Known<number>, old: Known<number> | undefined, unit: Table['unit']): string {
  const now = formatKnown(value, unit);
  if (old === undefined) return now;
  if (!value.known || !old.known) return `${now} (was ${formatKnown(old, unit)})`;
  return `${now} (was ${formatKnown(old, unit)}, ${formatChange(value.value - old.value, unit)})`;
}

/** One table: its heading, then one line per driver type with its count, mean absolute error and bias. */
function tableLines(heading: string, table: Table, old: Table | undefined): string[] {
  const line = (driver: 'ai' | 'human') => {
    const s = table[driver];
    const o = old?.[driver];
    return `  ${driver.padEnd(5)} ${countText(s.n, o)}  mean abs ${knownText(s.meanAbs, o?.meanAbs, table.unit)}  bias ${knownText(s.bias, o?.bias, table.unit)}`;
  };
  return [`${heading} (${table.unit})`, line('ai'), line('human')];
}

/**
 * The CRPS of a horizon and basis: its heading, one line per driver type with its count and mean score, then per
 * driver type the like-for-like line (Task 27): on the cases with both scores, the count, the CRPS and the point
 * forecast's and the baseline's ("gaps stay") mean absolute position error.
 */
function crpsLines(heading: string, crps: Forecast['crps'], same: Forecast['sameCases'], old: { crps?: Forecast['crps']; sameCases?: Forecast['sameCases'] } | undefined): string[] {
  const line = (driver: 'ai' | 'human') => {
    const s = crps[driver];
    const o = old?.crps?.[driver];
    return `  ${driver.padEnd(5)} ${countText(s.n, o)}  mean ${knownText(s.meanAbs, o?.meanAbs, 'places')}`;
  };
  const sameLine = (driver: 'ai' | 'human') => {
    const o = old?.sameCases;
    const mean = (part: keyof Forecast['sameCases']) => knownText(same[part][driver].meanAbs, o?.[part][driver].meanAbs, 'places');
    return `  same ${driver.padEnd(5)} ${countText(same.crps[driver].n, o?.crps[driver])}  crps ${mean('crps')}  point ${mean('position')}  gaps stay ${mean('baseline')}`;
  };
  return [`${heading} (places)`, line('ai'), line('human'), sameLine('ai'), sameLine('human')];
}

/**
 * The breakdown of a sliced table (race-model Plan 1 Task F4), indented under its driver lines: one line per slice
 * value with each driver type's count, mean absolute error and bias; where its forecast has samples, the coverage of
 * the 50 % and 90 % intervals (covered / n per driver type) and the PIT histogram's 10 bins.
 */
function breakdownLines(report: JsonReport, table: Table): string[] {
  const summaryText = (s: Summary) => `n ${s.n} mean abs ${formatKnown(s.meanAbs, table.unit)} bias ${formatKnown(s.bias, table.unit)}`;
  const lines = report.breakdown
    .filter((r) => r.row === table.name)
    .map((r) => `    ${r.slice} ${r.value}  ai ${summaryText(r.ai)}  human ${summaryText(r.human)}`);
  for (const c of report.coverage.filter((r) => r.row === table.name)) {
    lines.push(`    coverage ${Math.round(c.level * 100)} %  ai ${c.ai.covered}/${c.ai.n}  human ${c.human.covered}/${c.human.n}`);
  }
  for (const p of report.pit.filter((r) => r.row === table.name)) lines.push(`    pit ${p.bins.join(' ')}`);
  return lines;
}

/**
 * Every table of the report: the experiments, then per horizon and basis the forecast's three and its CRPS; under each
 * sliced table (the experiments, every forecast's lap time and position) its breakdown.
 */
function reportLines(report: JsonReport, old: OldReport | undefined): string[] {
  const lines: string[] = [];
  for (const name of EXPERIMENTS) {
    lines.push(...tableLines(name, report.experiments[name], old?.experiments?.[name]));
    lines.push(...breakdownLines(report, report.experiments[name]));
  }
  for (const f of report.forecasts) {
    const was = old?.forecasts?.find((o) => o.horizon === f.horizon && o.basis === f.basis);
    for (const kind of FORECAST_TABLES) {
      lines.push(...tableLines(`h${f.horizon} ${f.basis} ${kind}`, f[kind], was?.[kind]));
      if (kind !== 'baselinePosition') lines.push(...breakdownLines(report, f[kind]));
    }
    lines.push(...crpsLines(`h${f.horizon} ${f.basis} crps`, f.crps, f.sameCases, was));
  }
  return lines;
}

/** The old report of `--compare`. */
function readOld(file: string): OldReport {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as OldReport;
  } catch (error) {
    throw new StartupError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Scoring with given profiles (race model Plan 2 Task M10; design §16; C47's diagnostic rule)

/** The flags of `pitwall score` that choose the profiles it scores with (M10). */
export type ScoreProfiles = {
  /** `--profiles <snapshots.json>`: a `RunSnapshots` file in place of the recording's snapshot sidecar. */
  profiles?: string;
  /** `--defaults <estimatorId>[,…]`: the named estimators' entries back to their declared defaults. */
  defaults?: readonly EstimatorId[];
  /** `--leave-out-learn`: M7a's chain over every session of every other complete round, then scored with that snapshot. */
  leaveOutLearn?: boolean;
};

/**
 * What `scoreSnapshot` reads: the recording, its flags, the recording's snapshot inputs as a reprocess reads them
 * (`recordedSnapshotOf(path)`), the data dir its session's correction is read from (its final association, C62c), the
 * registered estimators (`--defaults` names them, `--leave-out-learn` runs them) and, for `--leave-out-learn`, the stored
 * sessions (`cliStoredSlices`) and the chain's other inputs.
 */
export type ScoreSnapshotInput = {
  path: string;
  flags: ScoreProfiles;
  recorded: RecordedSnapshot;
  dataDir: string;
  estimators: readonly Estimator<unknown>[];
  learn?: { sessions: () => Promise<readonly StoredSlice[]>; chain: Omit<ChainInput, 'sessions' | 'stats' | 'estimators'> };
};

/**
 * The snapshot inputs score's run gets in place of the recording's (`FeedPipelineOptions.recordedSnapshot`; M10): the
 * profiles the flags choose, entering at the record the recording's slots are known, with the session's final
 * association. Writes nothing.
 */
export async function scoreSnapshot(_i: ScoreSnapshotInput): Promise<RecordedSnapshot> {
  throw new Error('M10: scoreSnapshot is the implement phase\'s');
}

/**
 * `pitwall score <recording> [--json <file>] [--compare <old.json>]` (SP4.3a spec 7.2): reprocesses the recording as
 * `pitwall reprocess` does, its sidecars included (R27, C38), with `forecastScore.report` subscribed, waits for the job
 * result of the final leader lap and prints one table per experiment and per forecast horizon and basis, AI and human
 * apart, and under each sliced table its breakdown (race-model Plan 1 Task F4). A run whose last job run was cancelled
 * prints the latest report it received (R50); one without any job result prints the all-zero report (R33), exit 0
 * either way. `--json` writes the whole report (breakdown, coverage and PIT included), every table without its cases;
 * `--compare` prints each number beside the old one with its change. Stores nothing (C32): no database, no session
 * files, nothing under the data dir.
 */
export async function run(positionals: string[], values: { json?: string | undefined; compare?: string | undefined }, io: CliIo): Promise<number> {
  const path = positionals[0];
  if (path === undefined) throw new UsageError('score needs a recording file');
  const old = values.compare === undefined ? undefined : readOld(values.compare);
  const log = cliLogger(io, 'warn');
  const config = recordingConfig(path, FEATURES, loadFeatureConfig(dataRoot(io.env), FEATURES), log);

  const gate = new JobGate();
  let latest: { report: Report } | { failed: true } | undefined;
  let pipeline: FeedPipeline | undefined = undefined;
  // Every call is an hour after the one before: the hub never throttles this only subscriber, each result goes out at once.
  let clock = 0;
  const hub = recordingHub(() => pipeline, () => (clock += 3_600_000));
  pipeline = recordingPipeline({ path, hub, log, config, features: gatedFeatures(FEATURES, FORECAST_SCORE, gate), source: new GatedSource(path, gate) });
  hub.addClient(CLIENT, {
    send: (message: ServerMessage) => {
      if (message.type === 'update' || (message.type === 'snapshot' && message.value !== undefined)) {
        latest = { report: (message.value as { value: Report }).value };
      } else if (message.type === 'topicStatus' && message.status === 'errored') {
        latest = { failed: true };
      }
      gate.ended();
    },
    bufferedAmount: () => 0,
  });
  hub.subscribe({ clientId: CLIENT, id: SUBSCRIPTION, topic: TOPIC, params: {}, feedId: RECORDING_FEED });

  try {
    await runToEnd(pipeline, path, io.signal);
  } catch (error) {
    if (!io.signal.aborted) throw error;
    io.err('pitwall: interrupted');
    return EXIT_INTERRUPTED;
  } finally {
    gate.close();
  }
  if (latest !== undefined && 'failed' in latest) {
    io.err('pitwall: the forecast-score job failed (see the log above)');
    return 1;
  }
  const report = jsonReport(latest?.report ?? emptyReport());
  for (const line of reportLines(report, old)) io.out(line);
  if (values.json !== undefined) {
    try {
      writeFileSync(values.json, `${JSON.stringify(report, null, 2)}\n`);
    } catch (error) {
      throw new StartupError(`cannot write ${values.json}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return 0;
}
