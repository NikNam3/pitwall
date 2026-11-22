// The held-out check's report (race model Plan 1 Task M11): the held-out numbers, each learned value beside its
// entry's expected value (what our research found; the from-neutral check must rediscover it), and, with `--against`,
// today's numbers beside the check's. Pure. Stub of the test phase.
import type { EntryDeclaration, EntryKey, Known, ProfileId } from '@pitwall/domain';
import type { EstimatorId } from '@pitwall/engine/readers';
import type { HeldOutResult, HeldOutRow } from './held-out.ts';

/** An entry's expected value (`EntryDeclaration.expected`). */
export type Expected = NonNullable<EntryDeclaration['expected']>;

/** One learned value (`fitted`) beside its entry's expected value; `diff` = learned − expected (unknown without either). */
export type CheckReportValue = { profile: ProfileId; key: EntryKey; learned: Known<number>; total: number; expected: Expected | null; diff: Known<number> };

/** Today's numbers of the same check (`--against <file>`), where one exists. */
export type TodaysNumbers = { meanAbs?: number; coverage80?: number };

/** A number of the check beside today's. */
export type Against = { today: number; now: number };

export type CheckReport = {
  estimator: EstimatorId;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  n: number;
  meanAbs: number;
  coverage80: number;
  values: CheckReportValue[];
  /** `null` without `--against`; else each of today's numbers the file gives beside the check's. */
  against: { meanAbs?: Against; coverage80?: Against } | null;
  perHeldOut: HeldOutRow[];
};

export type ReportOptions = {
  estimator: EstimatorId;
  leave: 'session' | 'round';
  fromNeutral: boolean;
  expectedOf: (key: EntryKey) => Expected | undefined;
  against?: TodaysNumbers;
};

/** The report of a held-out check. */
export function checkReport(result: HeldOutResult, o: ReportOptions): CheckReport {
  void result;
  void o;
  throw new Error('not implemented');
}

/** The report as the CLI prints it. */
export function reportText(report: CheckReport): string {
  void report;
  throw new Error('not implemented');
}
