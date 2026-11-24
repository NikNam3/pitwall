// The held-out check's report (race model Plan 1 Task M11): the held-out numbers, each learned value beside its
// entry's expected value (what our research found; the from-neutral check must rediscover it), and, with `--against`,
// today's numbers beside the check's. Pure.
import { known, unknown, type EntryDeclaration, type EntryKey, type Known, type ProfileId } from '@pitwall/domain';
import type { EstimatorId } from '@pitwall/engine/readers';
import type { SliceDataError } from '../slices.ts';
import type { HeldOutResult, HeldOutRow } from './held-out.ts';

/** An entry's expected value (`EntryDeclaration.expected`). */
export type Expected = NonNullable<EntryDeclaration['expected']>;

/** One learned value (`fitted`) beside its entry's expected value; `diff` = learned − expected (unknown without either). */
export type CheckReportValue = { profile: ProfileId; key: EntryKey; learned: Known<number>; total: number; expected: Expected | null; diff: Known<number> };

/** Today's numbers of the same check (`--against <file>`), where one exists. */
export type TodaysNumbers = { meanAbs?: number; coverage80?: number };

/** A number of the check beside today's; `now` unknown without a held-out value (C3). */
export type Against = { today: number; now: Known<number> };

export type CheckReport = {
  estimator: EstimatorId;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  n: number;
  /** `unknown('insufficientData')` without a held-out value (`n` = 0, C3). */
  meanAbs: Known<number>;
  /** `unknown('insufficientData')` without a held-out value (`n` = 0, C3). */
  coverage80: Known<number>;
  /** Held-out values of profiles whose only data is in the held-out unit: not predicted, not counted in `n`. */
  skipped: number;
  values: CheckReportValue[];
  /** `null` without `--against`; else each of today's numbers the file gives beside the check's. */
  against: { meanAbs?: Against; coverage80?: Against } | null;
  perHeldOut: HeldOutRow[];
  /** The held-out numbers by role (handoff §7a) and by race-length setting (R50, R56), as `heldOut` gives them. */
  byRole: HeldOutResult['byRole'];
  byRaceLength: HeldOutResult['byRaceLength'];
  /** The sessions read with a data error (R75: a sprint and its grand prix with different settings), each listed. */
  dataErrors: SliceDataError[];
};

export type ReportOptions = {
  estimator: EstimatorId;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  expectedOf: (key: EntryKey) => Expected | undefined;
  against?: TodaysNumbers;
  /** `readStoredSlices`' data errors; none when not given. */
  dataErrors?: readonly SliceDataError[];
};

/** `learned − expected`; unknown without an expected value or with an unknown learned one. */
function diffOf(learned: Known<number>, expected: Expected | null): Known<number> {
  if (expected === null) return unknown('notApplicable');
  if (!learned.known) return learned;
  return known(learned.value - expected.value, 0);
}

/** The report of a held-out check. */
export function checkReport(result: HeldOutResult, o: ReportOptions): CheckReport {
  const values: CheckReportValue[] = Object.entries(result.fitted).flatMap(([profile, entries]) =>
    Object.entries(entries).map(([key, value]): CheckReportValue => {
      const expected = o.expectedOf(key) ?? null;
      return { profile, key, learned: value.value, total: value.total, expected, diff: diffOf(value.value, expected) };
    }),
  );
  const against =
    o.against === undefined
      ? null
      : {
          ...(o.against.meanAbs !== undefined && { meanAbs: { today: o.against.meanAbs, now: result.meanAbs } }),
          ...(o.against.coverage80 !== undefined && { coverage80: { today: o.against.coverage80, now: result.coverage80 } }),
        };
  return {
    estimator: o.estimator,
    leave: o.leave,
    fromNeutral: o.fromNeutral,
    n: result.n,
    meanAbs: result.meanAbs,
    coverage80: result.coverage80,
    skipped: result.skipped,
    values,
    against,
    perHeldOut: result.perHeldOut,
    byRole: result.byRole,
    byRaceLength: result.byRaceLength,
    dataErrors: [...(o.dataErrors ?? [])],
  };
}

const num = (x: number, digits = 4): string => (Number.isFinite(x) ? x.toFixed(digits) : '—');
const knownText = (v: Known<number>, digits = 4): string => (v.known ? num(v.value, digits) : `unknown (${v.reason})`);

/** The report as the CLI prints it. */
export function reportText(report: CheckReport): string {
  const lines = [
    `pitwall profiles check ${report.estimator}  leave one ${report.leave} out${report.fromNeutral ? '  from neutral' : ''}`,
    `held-out values ${report.n}  meanAbs ${knownText(report.meanAbs)}  coverage80 ${knownText(report.coverage80, 3)}  skipped ${report.skipped}`,
  ];
  if (report.against !== null) {
    if (report.against.meanAbs !== undefined) lines.push(`  meanAbs     today ${num(report.against.meanAbs.today)}  now ${knownText(report.against.meanAbs.now)}`);
    if (report.against.coverage80 !== undefined) lines.push(`  coverage80  today ${num(report.against.coverage80.today, 3)}  now ${knownText(report.against.coverage80.now, 3)}`);
  }
  const part = (name: string, s: CheckReport['byRole']['ai']): string => `  ${name}  n ${s.n}  meanAbs ${knownText(s.meanAbs)}  coverage80 ${knownText(s.coverage80, 3)}`;
  lines.push('by role:', ...(['ai', 'human', 'none'] as const).map((role) => part(role, report.byRole[role])));
  const settings = Object.entries(report.byRaceLength).filter(([, s]) => s.n > 0);
  lines.push(`by race-length setting:${settings.length === 0 ? ' none' : ''}`, ...settings.map(([setting, s]) => part(setting, s)));
  if (report.dataErrors.length > 0) {
    lines.push(`data errors (${report.dataErrors.length}; their setting unknown):`, ...report.dataErrors.map((e) => `  ${e.ref.sessionUid}/${e.ref.weekendId}  ${e.error}`));
  }
  lines.push('', report.values.length === 0 ? 'no learned values' : 'learned values (profile  key  learned ± total  expected  learned − expected):');
  for (const v of report.values) {
    const expected = v.expected === null ? 'none' : `${num(v.expected.value)}${v.expected.spread === undefined ? '' : ` ± ${num(v.expected.spread)}`} (${v.expected.source})`;
    lines.push(`  ${v.profile}  ${v.key}  ${knownText(v.learned)} ± ${num(v.total)}  ${expected}  ${knownText(v.diff)}`);
  }
  return lines.join('\n');
}
