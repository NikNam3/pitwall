// The held-out check's report (FIXRUN5 lane CHECK; run5 revision §6 D1, D12, D13; C86):
// - coverage80 counts a row inside its 80 % interval by its PIT (in [0.1, 0.9]), not by |z| ≤ Z80 (D1);
// - beside the row coverage a per-session (cluster) coverage: per held-out unit the share of its scored rows inside, their
//   mean, and its standard error from the units (sample standard deviation / √units; unknown below two) (D13), in the
//   whole result and in each split;
// - an estimator's `fitted` holds the values of its own entry set (the entries whose declaration names it), so
//   `session-levels.base.tauSession`, learned by `session-levels.tau-session`, is that estimator's and not
//   `session-levels.levels`' (D12);
// - a population driver profile's rows are labelled by their stage: `driver:ai-population` 'ai', `driver:defaults'
//   'human' (D12; today both 'none').
// Synthetic rows and sessions only (C84).
import { known, unknown, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import type { Estimator, Observation, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { assembleFolds, heldOutChain, type FoldRows, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import type { ChainResult } from '../../../src/profiles/learn/chain.ts';
import { chainInput, entry, PERSON, withGenerated } from '../learn/support.ts';
import { toys, world } from './fold-world.ts';

/** A stand-in estimator: only its id and entries matter to `assembleFolds`. */
const est = (id: string, entries: readonly EntryKey[]): Estimator<unknown> => ({ id, entries, reads: [] }) as unknown as Estimator<unknown>;

const row = (held: string, z: number, pit: number, o: Partial<HeldOutRow> = {}): HeldOutRow => ({
  held,
  profile: 'driver:ai:1',
  key: 'toy.a',
  role: 'ai',
  predicted: pv(100, 1),
  measured: known(100 + z, 0),
  z: known(z, 0),
  pit: known(pit, 0),
  ...o,
});

const noRun = { values: {} } as unknown as ChainResult;

describe('the summary: coverage by PIT and the per-session (cluster) coverage (D1, D13)', () => {
  // unit a: 3 rows, 2 inside; unit b: 2 rows, 2 inside; unit c: 1 row, 0 inside; a row of unit b without a PIT
  const rows: HeldOutRow[] = [
    row('a', 0.1, 0.5),
    row('a', 0.2, 0.3),
    // |z| small but its PIT outside: outside
    row('a', 0.3, 0.95),
    row('b', -0.5, 0.15),
    row('b', 2.5, 0.85, { role: 'human', profile: PERSON }),
    // |z| large but its PIT inside: inside (a heavy-tailed predictive)
    row('c', 0.05, 0.02),
  ];
  const folds: FoldRows[] = [{ e: { rows, settings: ['full', 'full', 'full', 'short', 'short', 'short'], skipped: 0 } }];
  const input = { estimators: [est('e', ['toy.a'])], entries: [entry('toy.a', 'driver', { estimator: 'e' })] };
  const result = assembleFolds(input, noRun, folds, 3).byEstimator['e'];

  it('coverage80 = the share of rows whose PIT lies in [0.1, 0.9]', () => {
    expect(result?.n).toBe(6);
    expect(result?.coverage80).toEqual(known(4 / 6, 0));
  });

  it('clusters = the held-out units with a scored row; clusterCoverage80 = the mean of their shares inside; clusterSe = their sample sd / √units', () => {
    const shares = [2 / 3, 1, 0];
    const mean = (2 / 3 + 1 + 0) / 3;
    const sd = Math.sqrt(shares.reduce((a, s) => a + (s - mean) ** 2, 0) / 2);
    expect(result?.clusters).toBe(3);
    expect(result?.clusterCoverage80).toEqual(known(expect.closeTo(mean, 12) as number, 0));
    expect(result?.clusterSe).toEqual(known(expect.closeTo(sd / Math.sqrt(3), 12) as number, 0));
  });

  it('each split carries its own: by role (ai: units a, b, c; human: unit b alone, its standard error unknown)', () => {
    const ai = result?.byRole.ai;
    expect(ai?.clusters).toBe(3);
    expect(ai?.clusterCoverage80).toEqual(known(expect.closeTo((2 / 3 + 1 + 0) / 3, 12) as number, 0));
    const human = result?.byRole.human;
    expect(human?.clusters).toBe(1);
    expect(human?.clusterCoverage80).toEqual(known(1, 0));
    expect(human?.clusterSe?.known).toBe(false);
  });

  it('by race-length setting: full holds unit a, short units b and c', () => {
    expect(result?.byRaceLength.full.clusters).toBe(1);
    expect(result?.byRaceLength.full.clusterCoverage80).toEqual(known(expect.closeTo(2 / 3, 12) as number, 0));
    expect(result?.byRaceLength.short.clusters).toBe(2);
    expect(result?.byRaceLength.short.coverage80).toEqual(known(expect.closeTo(2 / 3, 12) as number, 0));
  });

  it('no scored row: clusters 0, the cluster coverage and its error unknown (C3)', () => {
    const empty = assembleFolds(input, noRun, [{ e: { rows: [], settings: [], skipped: 0 } }], 1).byEstimator['e'];
    expect(empty?.clusters).toBe(0);
    expect(empty?.clusterCoverage80?.known).toBe(false);
    expect(empty?.clusterSe?.known).toBe(false);
    expect(empty?.coverage80).toEqual(unknown('insufficientData'));
  });
});

describe("an estimator's fitted values are its own entry set (D12)", () => {
  // `toy-a` owns `toy.a` (kind 1) and its generated round level; `toy-tau` owns `toy.a.tauSession`, as
  // `session-levels.tau-session` owns `session-levels.base.tauSession`
  const base = withGenerated([entry('toy.a', 'track', { estimator: 'toy-a', kind: 1 })]);
  const entries = base.map((e) => (e.key === 'toy.a.tauSession' ? { ...e, estimator: 'toy-tau' } : e));
  const values: ProfileValues = { 'track:3': { 'toy.a': pv(1, 1), 'toy.a.tauRound': pv(2, 1), 'toy.a.tauSession': pv(3, 1) } };
  const full = { values } as unknown as ChainResult;
  const result = assembleFolds({ estimators: [est('toy-a', ['toy.a']), est('toy-tau', ['toy.a.tauSession'])], entries }, full, [], 0);

  it('the premise: the entries name toy-tau for toy.a.tauSession', () => {
    expect(entries.find((e) => e.key === 'toy.a.tauSession')?.estimator).toBe('toy-tau');
    expect(entries.find((e) => e.key === 'toy.a.tauRound')?.estimator).toBe('toy-a');
  });

  it('toy.a.tauSession is filed under toy-tau, never under toy-a', () => {
    expect(Object.keys(result.byEstimator['toy-tau']?.fitted['track:3'] ?? {})).toEqual(['toy.a.tauSession']);
    expect(Object.keys(result.byEstimator['toy-a']?.fitted['track:3'] ?? {}).sort()).toEqual(['toy.a', 'toy.a.tauRound']);
  });
});

/** `e` with every value of profile `from` renamed `to`: its estimate's and its observation's. */
function renamed(e: Estimator<unknown>, from: ProfileId, to: ProfileId): Estimator<unknown> {
  const swap = (r: string): string => (r.startsWith(`${from}|`) ? `${to}|${r.slice(from.length + 1)}` : r);
  return {
    ...e,
    estimate: (s, prior, read, ctx) => {
      const out = e.estimate(s, prior, read, ctx);
      const v = out[from];
      if (v === undefined) return out;
      const { [from]: _gone, ...rest } = out;
      return { ...rest, [to]: v as Record<EntryKey, ProfileValue> };
    },
    observe: (s, read, ctx) => {
      const o = e.observe(s, read, ctx);
      return { values: Object.fromEntries(Object.entries(o.values).map(([r, x]) => [swap(r), x])) as Record<ValueRef, Observation>, blocks: o.blocks };
    },
  };
}

describe('population driver rows are labelled by their stage (D12)', () => {
  const t = toys({ withReads: false });
  // the driver toy's person rows stand for driver defaults' (the human stage's population profile)
  const estimators = t.estimators.map((e) => (e.id === 'toy-pace' ? renamed(e, PERSON, 'driver:defaults') : e));
  const result = heldOutChain(chainInput({ estimators, entries: t.entries, sessions: world(4, 2, { person: true }) }), 'session');
  const all = Object.values(result.byEstimator).flatMap((r) => r.perHeldOut);

  it("driver:ai-population's rows are the AI stage's: role 'ai'", () => {
    const pop = all.filter((r) => r.profile === 'driver:ai-population');
    expect(pop.length).toBeGreaterThan(0);
    for (const r of pop) expect(r.role, `${r.held} ${r.key}`).toBe('ai');
  });

  it("driver:defaults' rows are the human stage's: role 'human'", () => {
    const defaults = all.filter((r) => r.profile === 'driver:defaults');
    expect(defaults.length).toBeGreaterThan(0);
    for (const r of defaults) expect(r.role, `${r.held} ${r.key}`).toBe('human');
  });

  it("every other profile keeps its role: an AI driver's 'ai', a track's and a car's 'none'", () => {
    for (const r of all) {
      if (r.profile.startsWith('driver:ai:')) expect(r.role).toBe('ai');
      if (r.profile.startsWith('track:') || r.profile.startsWith('car:')) expect(r.role).toBe('none');
    }
  });
});
