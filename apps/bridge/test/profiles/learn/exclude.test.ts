// `profiles check --all --exclude <file>` and `profiles learn --exclude <file>` (task CHECKSPEED, the exclude list;
// user 2026-11-29; C62a "user picks sessions"; C47): every listed session is left out entirely, as if not chosen in the
// panel: no statistic, no training session, no fold, no basis or round member, no rebuild. So a check (and a learn)
// with the list equals one over a store without those sessions; the report's `meta` gains the excluded count and the
// file's path; a listed session not stored gets one line on the error sink naming it, and the run goes on.
// Synthetic stored sessions written through the storage writer into temporary data dirs the test made (C84).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unknown, type SessionRef } from '@pitwall/domain';
import { checkAll, learnAll, type CheckAllReport, type LearnAllReport } from '../../../src/cli/commands/profiles.ts';
import { CURRENT, lapsAround, storage, TOY_ENTRIES, toys, type Storage } from './bridge-support.ts';
import { chainInput } from './support.ts';

let withAll: Storage;
let without: Storage;
beforeEach(() => {
  withAll = storage();
  without = storage();
});
afterEach(() => {
  withAll.close();
  without.close();
});

const EXCLUDE_FILE = '/check-data/exclude-start-practice.json';

/** The listed sessions: a practice and a race in a kept weekend (so a basis and round member there), a stale race in its own weekend, and one never stored. */
const LISTED: SessionRef[] = [
  { sessionUid: '14', weekendId: 'w1' },
  { sessionUid: '13', weekendId: 'w1' },
  { sessionUid: '41', weekendId: 'w4' },
  { sessionUid: '99', weekendId: 'w9' },
];
const STORED_LISTED = 3;

/**
 * The kept sessions: weekend w1 a practice (11) and a race (12), w2 a race (21), w3 a race (31). With `listed` also the
 * listed ones: in w1 a practice (14) before race 12 and a race (13) after it, both far off the kept pace, and in w4 a
 * stale race (41): a check that reads or rebuilds any of them differs.
 */
function fill(s: Storage, listed: boolean): void {
  s.storeSession({ uid: '11', weekend: 'w1', kind: 'practice', daysOld: 3, laps: [lapsAround(1000), lapsAround(1020)] });
  if (listed) s.storeSession({ uid: '14', weekend: 'w1', kind: 'practice', daysOld: 2, laps: [lapsAround(2500), lapsAround(2600)] });
  s.storeSession({ uid: '12', weekend: 'w1', kind: 'race', daysOld: 1, laps: [lapsAround(1010), lapsAround(1030)] });
  if (listed) s.storeSession({ uid: '13', weekend: 'w1', kind: 'race', daysOld: 0, laps: [lapsAround(3000), lapsAround(3100)] });
  s.storeSession({ uid: '21', weekend: 'w2', kind: 'race', daysOld: 5, laps: [lapsAround(990), lapsAround(1015)] });
  s.storeSession({ uid: '31', weekend: 'w3', kind: 'race', daysOld: 8, laps: [lapsAround(1005), lapsAround(1025)] });
  if (listed) s.storeSession({ uid: '41', weekend: 'w4', kind: 'race', daysOld: 1, stale: true, laps: [lapsAround(4000), lapsAround(4100)] });
}

/** The stored slices' options over `s`; any rebuild asked for fails the run (nothing kept is stale). */
const slicesOf = (s: Storage, err: (line: string) => void) => ({
  repo: s.repo,
  weekendIds: s.repo.weekendIds(),
  track: () => unknown('notApplicable') as never,
  rulesVersion: CURRENT,
  dataDir: s.dataDir,
  rebuild: async (refs: SessionRef[]): Promise<void> => {
    throw new Error(`a rebuild was asked for: ${refs.map((r) => `${r.sessionUid}/${r.weekendId}`).join(', ')}`);
  },
  err,
});

const { sessions: _none, stats: _stats, ...chain } = chainInput({ estimators: toys([]), sessions: [], entries: TOY_ENTRIES });

const check = (s: Storage, leave: 'session' | 'round', exclude?: SessionRef[]) => {
  const errs: string[] = [];
  const report = checkAll({
    slices: slicesOf(s, (l) => errs.push(l)),
    chain,
    leave,
    fromNeutral: false,
    expectedOf: () => undefined,
    ...(exclude !== undefined && { exclude: { file: EXCLUDE_FILE, sessions: exclude } }),
  });
  return { report, errs };
};

const learn = (s: Storage, exclude?: SessionRef[]) => {
  const errs: string[] = [];
  const report = learnAll({
    slices: slicesOf(s, (l) => errs.push(l)),
    chain,
    fromNeutral: false,
    expectedOf: () => undefined,
    ...(exclude !== undefined && { exclude: { file: EXCLUDE_FILE, sessions: exclude } }),
  });
  return { report, errs };
};

/** The report as `verify-smoke.ts` compares it: everything but `meta`. */
const withoutMeta = ({ meta: _meta, ...rest }: CheckAllReport): Omit<CheckAllReport, 'meta'> => rest;

/** The learn report without its run's duration and memory. */
const learned = ({ durationMs: _d, peakRssBytes: _p, ...rest }: LearnAllReport) => rest;

const naming = (lines: readonly string[], ref: SessionRef): string[] => lines.filter((l) => l.includes(`${ref.sessionUid}/${ref.weekendId}`));

describe('checkAll --exclude: as if the listed sessions were not stored', () => {
  for (const leave of ['session', 'round'] as const) {
    it(`leave one ${leave} out: the rows equal those over a store without them; meta counts them and names the file`, async () => {
      fill(withAll, true);
      fill(without, false);
      const excluded = check(withAll, leave, LISTED);
      const reference = check(without, leave);
      const got = await excluded.report;
      const want = await reference.report;
      expect(got.sessions).toBe(4);
      expect(withoutMeta(got)).toEqual(withoutMeta(want));
      expect(got.meta.excluded).toBe(STORED_LISTED);
      expect(got.meta.excludeFile).toBe(EXCLUDE_FILE);
      expect(got.meta.foldsTotal).toBe(want.meta.foldsTotal);
    });
  }

  it('the listed sessions matter: without the list the same store reads them (a stale one asked to be rebuilt)', async () => {
    fill(withAll, true);
    await expect(check(withAll, 'session').report).rejects.toThrow(/rebuild was asked for: 41\/w4/);
  });

  it('a listed session not stored: one line on the error sink naming it, none for the stored ones, the run goes on', async () => {
    fill(withAll, true);
    const { report, errs } = check(withAll, 'session', LISTED);
    await report;
    expect(naming(errs, { sessionUid: '99', weekendId: 'w9' })).toHaveLength(1);
    for (const ref of LISTED.slice(0, STORED_LISTED)) expect(naming(errs, ref), `${ref.sessionUid}/${ref.weekendId}`).toEqual([]);
  });

  it('without --exclude meta says none: excluded 0, no file', async () => {
    fill(without, false);
    const { meta } = await check(without, 'session').report;
    expect(meta.excluded).toBe(0);
    expect(meta.excludeFile).toBeNull();
  });
});

describe('learnAll --exclude: as if the listed sessions were not stored', () => {
  it('the learned values, the sessions read and used equal those over a store without them', async () => {
    fill(withAll, true);
    fill(without, false);
    const got = await learn(withAll, LISTED).report;
    const want = await learn(without).report;
    expect(got.sessions).toBe(4);
    expect(got.values.length).toBeGreaterThan(0);
    expect(learned(got)).toEqual(learned(want));
  });

  it('a listed session not stored: one line naming it, the learn goes on', async () => {
    fill(withAll, true);
    const { report, errs } = learn(withAll, LISTED);
    await report;
    expect(naming(errs, { sessionUid: '99', weekendId: 'w9' })).toHaveLength(1);
  });
});
