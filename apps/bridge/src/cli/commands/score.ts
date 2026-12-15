import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { FORECAST_SCORE } from '@pitwall/analysis';
import type { ServerMessage, TopicName } from '@pitwall/contracts';
import {
  sessionUidString,
  unknown,
  type Association,
  type EntryKey,
  type ForecastScoreReport,
  type Known,
  type ProfileId,
  type ProfileValue,
  type RunSnapshots,
  type ScoreTable,
  type SessionRef,
  type Summary,
} from '@pitwall/domain';
import type { Estimator, EstimatorId } from '@pitwall/engine/readers';
import { decode, PacketId, peekHeader } from '@pitwall/protocol';
import { recordingDecisions } from '../../pipeline/decision-sidecars.ts';
import type { FeedPipeline } from '../../pipeline/feed-pipeline.ts';
import { finalAssociation } from '../../profiles/association/association.ts';
import { readCorrection } from '../../profiles/association/corrections.ts';
import { holds } from '../../profiles/defaults.ts';
import { memoryStatsCache, runChain, type ChainInput } from '../../profiles/learn/chain.ts';
import type { StoredSlice } from '../../profiles/slices.ts';
import { buildSnapshot, decodedSnapshots, readRunSnapshotsFile, type RecordedSnapshot } from '../../profiles/snapshot/index.ts';
import { recordedSnapshotOf } from '../../profiles/snapshot/recorded.ts';
import { PwrecParser } from '../../pwrec/parser.ts';
import { loadFeatureConfig, recordingConfig, type FeatureConfig } from '../../feature-config.ts';
import { FEATURES } from '../../features/index.generated.ts';
import type { Logger } from '../../log.ts';
import { StartupError } from '../../startup-error.ts';
import { cliLogger, dataRoot, EXIT_INTERRUPTED, type CliIo } from '../io.ts';
import { GatedSource, gatedFeatures, JobGate } from '../job-gate.ts';
import { RECORDING_FEED, recordingHub, recordingPipeline, runToEnd } from '../process-recording.ts';
import { UsageError } from '../usage.ts';
import { cliStoredSlices, excludeListOf, excludingSlices, findEstimator, overStored, wholeNumber } from './profiles.ts';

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
  casesBeforeDecision?: number;
  drawnUnknown?: number;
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
    ...(report.casesBeforeDecision !== undefined && { casesBeforeDecision: report.casesBeforeDecision }),
    ...(report.drawnUnknown !== undefined && { drawnUnknown: report.drawnUnknown }),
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
  // the forecast cases whose drawn races were unknown (`predictiveRaces` > 0; A24): no samples
  lines.push(`drawnUnknown ${report.drawnUnknown ?? 0}`);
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
  /** `--exclude <file>` (with `--leave-out-learn`): the listed sessions left out of the learning, as if not stored. */
  exclude?: string;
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
export async function scoreSnapshot(i: ScoreSnapshotInput): Promise<RecordedSnapshot> {
  const { flags, recorded } = i;
  if (flags.profiles !== undefined && flags.leaveOutLearn === true) throw new UsageError('score takes --profiles or --leave-out-learn, not both');
  // every named estimator registered, before anything is read
  for (const id of flags.defaults ?? []) findEstimator(id, i.estimators);
  const named = new Set<EstimatorId>(flags.defaults ?? []);
  const ref = await recordingSessionRef(i.path);
  const correction = ref === null ? null : readCorrection(i.dataDir, ref);
  // the recording's own start association (its snapshot sidecar's start; without one, the slots' at the run)
  const own = recorded.sidecar === null ? undefined : recorded.sidecar.snapshots[recorded.sidecar.start]?.start;

  let sidecar = recorded.sidecar;
  let replaced = false;
  if (flags.profiles !== undefined) {
    sidecar = givenSnapshots(flags.profiles, recorded);
    replaced = true;
  } else if (flags.leaveOutLearn === true) {
    sidecar = await leftOutSnapshots(i, ref, own);
    replaced = true;
  }
  if (sidecar !== null && named.size > 0) sidecar = withDefaults(sidecar, named, recorded);
  // the replacing snapshots stay in force to the end: a recorded `snapshotChosen` names one of the replaced sidecar
  if (sidecar !== null && replaced) sidecar = inForceToTheEnd(sidecar, i.path);

  const out: RecordedSnapshot = { ...recorded, sidecar };
  // the session's final association (C62c): its correction over the recording's own start, never a given file's
  if (replaced || correction !== null) out.association = (fromSlots) => finalAssociation(own ?? fromSlots, [], correction);
  return out;
}

/** The session uid and weekend id of the recording's first Session packet (as storage keys its session); `null` without one. */
async function recordingSessionRef(path: string): Promise<SessionRef | null> {
  const parser = new PwrecParser();
  const stream = createReadStream(path).pipe(createGunzip());
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      for (const record of parser.push(chunk)) {
        const header = peekHeader(record.payload);
        if (header === undefined || header.packetId !== PacketId.session || header.sessionUid === 0n) continue;
        const decoded = decode(record.payload);
        if (decoded.ok && decoded.packet.packetId === PacketId.session) {
          return { sessionUid: sessionUidString(header.sessionUid), weekendId: String(decoded.packet.weekendLinkIdentifier) };
        }
      }
    }
  } catch (error) {
    throw new StartupError(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    stream.destroy();
  }
  return null;
}

/**
 * `--profiles <file>`: the file's `RunSnapshots` (`readRunSnapshotsFile`; a bad file is a startup error), each snapshot
 * decoded against today's entries (a malformed one is a startup error), entering where the recording's slots are known
 * (`startAt` null, as M5 enters a snapshot), never at the file's `startAt` (review G5).
 */
function givenSnapshots(path: string, recorded: RecordedSnapshot): RunSnapshots {
  const read = readRunSnapshotsFile(path);
  if (!read.ok) throw new StartupError(read.error);
  try {
    return { ...decodedSnapshots(read.snapshots, recorded.entries, recorded.declared), startAt: null };
  } catch (error) {
    throw new StartupError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const sameRef = (a: SessionRef, b: SessionRef): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;

/**
 * `--leave-out-learn` (design §16; R44; review G5): M7a's chain over every stored session of every other round (its
 * practice and qualifying included; the chain learns from complete rounds only), never the recording's own round, its
 * statistics in memory (C47); one snapshot of the learned values, entering where the slots are known.
 */
async function leftOutSnapshots(i: ScoreSnapshotInput, ref: SessionRef | null, own: Association | undefined): Promise<RunSnapshots> {
  if (i.learn === undefined) throw new Error('scoreSnapshot: --leave-out-learn needs the stored sessions');
  if (ref === null) throw new StartupError(`${i.path} holds no Session packet: its round, which --leave-out-learn leaves out, is unknown`);
  const sessions = await i.learn.sessions();
  const mine = sessions.find((s) => sameRef(s.ref, ref));
  if (mine === undefined) {
    throw new StartupError(`the session of ${i.path} (${ref.sessionUid}/${ref.weekendId}) is not stored complete and current: its round, which --leave-out-learn leaves out, is unknown${i.flags.exclude === undefined ? '' : ` (--exclude ${i.flags.exclude} may list it)`}`);
  }
  const others = sessions.filter((s) => s.round !== mine.round);
  const values = others.length === 0 ? {} : runChain({ ...i.learn.chain, estimators: i.estimators, sessions: others, stats: memoryStatsCache() }).values;
  const snapshot = buildSnapshot(values as Record<ProfileId, Record<EntryKey, ProfileValue>>, own ?? (mine.slice.association as Association));
  return { start: snapshot.fingerprint, startAt: null, snapshots: { [snapshot.fingerprint]: snapshot } };
}

/** `--defaults`: every value of the named estimators' entries back to its declared default, in every snapshot and profile. */
function withDefaults(sidecar: RunSnapshots, named: ReadonlySet<EstimatorId>, recorded: RecordedSnapshot): RunSnapshots {
  const entries = recorded.entries.filter((e) => named.has(e.estimator));
  const snapshots = Object.fromEntries(
    Object.entries(sidecar.snapshots).map(([fp, snapshot]) => {
      const values = Object.fromEntries(
        Object.entries(snapshot.values).map(([id, byKey]) => {
          const reset = { ...byKey };
          for (const e of entries) if (holds(e, id)) reset[e.key] = recorded.declared(id, e.key);
          return [id, reset];
        }),
      );
      return [fp, { ...snapshot, values }];
    }),
  );
  return { ...sidecar, snapshots };
}

/**
 * The replacing snapshots in force to the end (supervisor ruling a): every snapshot a recorded `snapshotChosen` names
 * is the replacing start snapshot, so the decision changes nothing.
 */
function inForceToTheEnd(sidecar: RunSnapshots, path: string): RunSnapshots {
  const start = sidecar.snapshots[sidecar.start];
  if (start === undefined) return sidecar;
  const snapshots = { ...sidecar.snapshots };
  for (const { decision } of recordingDecisions(path).decisions) {
    if (decision.kind === 'snapshotChosen') snapshots[decision.snapshot] ??= start;
  }
  return { ...sidecar, snapshots };
}

/**
 * `--leave-out-learn`'s snapshot inputs (`scoreSnapshot`): the stored sessions and chain input as `profiles learn` reads
 * them (`overStored`, `cliStoredSlices`; C61 "one rebuild service"); the database is closed after. Without a database:
 * the exit code `overStored` gives.
 */
async function leaveOutLearnSnapshot(io: CliIo, input: ScoreSnapshotInput): Promise<RecordedSnapshot | number> {
  const out: { snapshot?: RecordedSnapshot } = {};
  const exclude = excludeListOf(input.flags.exclude);
  const code = await overStored({ fromNeutral: false }, io, async ({ slices: stored, chain: { estimators, ...chain } }) => {
    const { slices } = await excludingSlices(stored, exclude);
    out.snapshot = await scoreSnapshot({ ...input, estimators, learn: { sessions: async () => (await cliStoredSlices(slices)).sessions, chain } });
    return 0;
  });
  return out.snapshot ?? code;
}

/** `pitwall score`'s profile flags as parsed: `--defaults` a comma-separated list of estimator ids. */
export function scoreFlags(values: { profiles?: string | undefined; defaults?: string | undefined; 'leave-out-learn'?: boolean | undefined; exclude?: string | undefined }): ScoreProfiles {
  if (values.exclude !== undefined && values['leave-out-learn'] !== true) throw new UsageError('score takes --exclude only with --leave-out-learn');
  const defaults = values.defaults?.split(',').map((id) => id.trim());
  if (defaults !== undefined && defaults.some((id) => id === '')) throw new UsageError(`--defaults is a comma-separated list of estimator ids, got "${values.defaults}"`);
  return {
    ...(values.profiles !== undefined && { profiles: values.profiles }),
    ...(defaults !== undefined && { defaults }),
    ...(values['leave-out-learn'] === true && { leaveOutLearn: true }),
    ...(values.exclude !== undefined && { exclude: values.exclude }),
  };
}

/**
 * The config score runs `path` with: the recording's own (`recordingConfig`), with `--predictive-races`'
 * `predictiveRaces` in its place for this call only (C47). A new object: the sidecar and `config.json` stay as they are.
 */
export function scoreConfig(path: string, dataDir: string, predictiveRaces: number | undefined, log: Logger): FeatureConfig {
  const recorded = recordingConfig(path, FEATURES, loadFeatureConfig(dataDir, FEATURES), log);
  return predictiveRaces === undefined ? recorded : { ...recorded, [FORECAST_SCORE]: { ...recorded[FORECAST_SCORE], predictiveRaces } };
}

/**
 * `pitwall score <recording> [--json <file>] [--compare <old.json>]` (SP4.3a spec 7.2): reprocesses the recording as
 * `pitwall reprocess` does, its sidecars included (R27, C38), with `forecastScore.report` subscribed, waits for the job
 * result of the final leader lap and prints one table per experiment and per forecast horizon and basis, AI and human
 * apart, and under each sliced table its breakdown (race-model Plan 1 Task F4). A run whose last job run was cancelled
 * prints the latest report it received (R50); one without any job result prints the all-zero report (R33), exit 0
 * either way. Its last line counts the forecast cases whose drawn races were unknown (`drawnUnknown`, simulator switch
 * S2). `--json` writes the whole report (breakdown, coverage, PIT and the counts of cases left out included), every
 * table without its cases;
 * `--compare` prints each number beside the old one with its change. `--profiles`, `--defaults` and `--leave-out-learn`
 * choose the profiles it runs on (`scoreSnapshot`, M10), `--exclude` leaves sessions out of that learning and
 * `--predictive-races` sets the drawn races per forecast case (`scoreConfig`); the session's final association applies. Stores nothing (C32,
 * C47): no session files, nothing beside the recording or under the data dir (only `--leave-out-learn`'s read of the
 * stored sessions makes a stale one current, never beside a bridge, C61).
 */
export async function run(
  positionals: string[],
  values: { json?: string | undefined; compare?: string | undefined; profiles?: string | undefined; defaults?: string | undefined; 'leave-out-learn'?: boolean | undefined; exclude?: string | undefined; 'predictive-races'?: string | undefined },
  io: CliIo,
): Promise<number> {
  const path = positionals[0];
  if (path === undefined) throw new UsageError('score needs a recording file');
  const flags = scoreFlags(values);
  const predictiveRaces = values['predictive-races'] === undefined ? undefined : wholeNumber('--predictive-races', values['predictive-races']);
  const old = values.compare === undefined ? undefined : readOld(values.compare);
  const log = cliLogger(io, 'warn');
  const root = dataRoot(io.env);
  const config = scoreConfig(path, root, predictiveRaces, log);
  const estimators = FEATURES.flatMap((f) => f.estimators ?? []);
  const input: ScoreSnapshotInput = { path, flags, recorded: recordedSnapshotOf(path, log), dataDir: root, estimators };
  const recordedSnapshot = flags.leaveOutLearn === true ? await leaveOutLearnSnapshot(io, input) : await scoreSnapshot(input);
  if (typeof recordedSnapshot === 'number') return recordedSnapshot;

  const gate = new JobGate();
  let latest: { report: Report } | { failed: true } | undefined;
  let pipeline: FeedPipeline | undefined = undefined;
  // Every call is an hour after the one before: the hub never throttles this only subscriber, each result goes out at once.
  let clock = 0;
  const hub = recordingHub(() => pipeline, () => (clock += 3_600_000));
  pipeline = recordingPipeline({ path, hub, log, config, features: gatedFeatures(FEATURES, FORECAST_SCORE, gate), source: new GatedSource(path, gate), recordedSnapshot });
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
