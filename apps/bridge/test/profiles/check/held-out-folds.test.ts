// The held-out check's folds (task CHECKSPEED; plan 2 `:558`, review G2; math §8.1, §13; C2, C62a, C86):
// - the oracle: `heldOutChain`'s rows equal a from-scratch `runChain` per fold (every estimator in chain order over the
//   training sessions, statistics through the cache), row for row, within float tolerance; over several rounds, rounds
//   of one, an open round, a per-setting estimator and an estimator reading an upstream one;
// - the oracle over list statistics whose `subtract` removes only their last entries (the shared `dropTail`, as the
//   real registry's: the spec's property is only `subtract(combine(a, b), b) = a`, math :460, C86), the held-out
//   session in the middle of the combine order: no throw (the Euler smoke run's fold-2 crash, 2026-11-29);
// - the counted work: statistics measured once whatever the folds; each estimator's `estimate` runs once per fold and
//   stage (plus the full run); a fold combines its training sessions' statistics from scratch (CHECKSPEED fold fix);
// - session values only for the estimators some `levelReads` names (user 2026-11-28 Q3), in the full run and every fold;
// - the folds on worker threads (`profiles check --threads`): identical results at 1 and 3 threads; equal to the
//   in-process check's (which the oracle pins).
// Each fold takes its own secants (Q1 a); a leave-session fold shares nothing with its round's others (Q2 a).
// Synthetic sessions only (C84).
import { beforeAll, describe, expect, it } from 'vitest';
import { isPerRaceLength, type EntryKey, type ProfileId, type ProfileValue, type RaceLength, type ValueRef } from '@pitwall/domain';
import { chainOrder, type Estimator, type EstimatorId, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { heldName, heldOutChain, heldOutChainOnThreads, type HeldOutChainResult } from '../../../src/profiles/check/held-out.ts';
import { isHumanProfile, runChain, STAGES, statOf, type ChainInput, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { chainInput } from '../learn/support.ts';
import { toys, world } from './fold-world.ts';
import { newSessionStart, PIT_TOL, scoreOf } from './held-oracle.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The oracle: a from-scratch `runChain` per fold, the rows as `HeldOutRow` defines them

type OracleRow = { held: string; profile: ProfileId; key: EntryKey; role: string; predicted: ProfileValue; measured: number; z: number | null; pit: number | null; rl: RaceLength | 'unknown' };

/** Every value an observation holds by profile and entry (a block's as its marginals). */
function observed(o: ReturnType<Estimator<unknown>['observe']>): { profile: ProfileId; key: EntryKey; obs: Observation }[] {
  const split = (ref: ValueRef) => {
    const at = ref.indexOf('|');
    return { profile: ref.slice(0, at), key: ref.slice(at + 1) };
  };
  const out = Object.entries(o.values).map(([ref, obs]) => ({ ...split(ref as ValueRef), obs }));
  for (const b of o.blocks) {
    b.refs.forEach((ref, i) => out.push({ ...split(ref), obs: { kind: 'normal', value: b.values[i] as number, variance: b.covariance[i]?.[i] as number, df: b.df, sensitivities: {} } }));
  }
  return out;
}

const roleOf = (p: ProfileId): string => (p.startsWith('driver:ai:') ? 'ai' : p.startsWith('driver:person:') ? 'human' : 'none');

/**
 * The definition the check must keep: per held-out unit, `runChain` over every other session (none with no closed
 * training session); each held-out session's own value `observe(stat, fold's reads)` per stage; a row where the fold
 * predicts the value (at the session's setting for a per-setting entry), predicted = its new session's start (D1,
 * `newSessionStart`), z = (measured − predicted) / √(total² + variance), the PIT under that predictive (`scoreOf`).
 */
function oracle(input: ChainInput, leave: 'session' | 'round'): { rows: Map<EstimatorId, OracleRow[]>; skipped: Map<EstimatorId, number>; folds: number; fitted: ProfileValues } {
  const seen = new Set<string>();
  const once = input.sessions.filter((s) => !seen.has(heldName(s.ref)) && seen.add(heldName(s.ref)) !== undefined);
  const order = chainOrder(input.estimators);
  const units = new Map<string, ChainSession[]>();
  for (const s of once) {
    const name = leave === 'session' ? heldName(s.ref) : s.round;
    units.set(name, [...(units.get(name) ?? []), s]);
  }
  const byKey = new Map(input.entries.map((d) => [d.key, d]));
  const rows = new Map<EstimatorId, OracleRow[]>(order.map((e) => [e.id, []]));
  const skipped = new Map<EstimatorId, number>(order.map((e) => [e.id, 0]));
  for (const [held, members] of units) {
    const training = once.filter((s) => !members.includes(s));
    const fold = training.some((s) => !s.open) ? runChain({ ...input, sessions: training }) : undefined;
    const read: ReadValue = (p, k) => fold?.values[p]?.[k] ?? input.declared(p, k);
    for (const m of members) {
      const rl = m.slice.settings.raceLength;
      for (const e of order) {
        for (const stage of STAGES) {
          const stat = statOf(e, m, stage, input);
          if (stat === undefined) continue;
          for (const { profile, key, obs } of observed(e.observe(stat, read, input.ctx))) {
            if (!e.entries.includes(key) || (stage === 'human') !== isHumanProfile(profile)) continue;
            const d = byKey.get(key);
            const at = d !== undefined && isPerRaceLength(d) && rl !== 'unknown' ? `${key}#${rl}` : key;
            // predicted: the new session's start (D1, FIXRUN5; ported: it was the fold's learned value)
            const start = newSessionStart(input, fold, profile, at, d);
            if (start === undefined || obs.kind !== 'normal') {
              skipped.set(e.id, (skipped.get(e.id) ?? 0) + 1);
              continue;
            }
            const predicted = start.predicted;
            const score = scoreOf(start, obs.value, obs.variance);
            const z = score.z.known ? score.z.value : null;
            const pit = score.pit.known ? score.pit.value : null;
            rows.get(e.id)?.push({ held, profile, key, role: roleOf(profile), predicted, measured: obs.value, z, pit, rl });
          }
        }
      }
    }
  }
  return { rows, skipped, folds: units.size, fitted: runChain({ ...input, sessions: once }).values };
}

const rowKey = (r: { held: string; profile: ProfileId; key: EntryKey; measured: number }): string => `${r.held}|${r.profile}|${r.key}|${r.measured.toFixed(9)}`;
const sorted = <T extends { held: string; profile: ProfileId; key: EntryKey; measured: number }>(rs: readonly T[]): T[] => [...rs].sort((a, b) => (rowKey(a) < rowKey(b) ? -1 : rowKey(a) > rowKey(b) ? 1 : 0));

/** `a` equals `b` within a relative tolerance (folds by `subtract` may sum in another order). */
const close = (a: number, b: number, label: string): void => {
  const tol = 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(tol);
};

const measuredOf = (r: HeldOutChainResult['byEstimator'][string]['perHeldOut'][number]): number => (r.measured.known ? r.measured.value : Number.NaN);

/** The check's rows beside the oracle's, estimator by estimator, matched by unit, profile, key and measured value. */
function pairs(result: HeldOutChainResult, want: ReturnType<typeof oracle>) {
  const out: { id: EstimatorId; got: HeldOutChainResult['byEstimator'][string]['perHeldOut'][number]; exp: OracleRow }[] = [];
  for (const [id, exp] of want.rows) {
    const got = result.byEstimator[id]?.perHeldOut ?? [];
    expect(got.length, `${id}: rows`).toBe(exp.length);
    const g = sorted(got.map((r) => ({ ...r, measured: measuredOf(r), row: r })));
    const x = sorted(exp);
    g.forEach((r, i) => {
      const e = x[i] as OracleRow;
      expect([r.held, r.profile, r.key, r.role], `${id} row ${i}`).toEqual([e.held, e.profile, e.key, e.role]);
      close(r.measured, e.measured, `${id} ${rowKey(e)} measured`);
      out.push({ id, got: r.row, exp: e });
    });
  }
  return out;
}

const CASES = [
  { leave: 'session' as const, withReads: false, person: true },
  { leave: 'round' as const, withReads: false, person: true },
  { leave: 'session' as const, withReads: true, person: true },
  { leave: 'round' as const, withReads: true, person: true },
];

describe('heldOutChain: the oracle (CHECKSPEED; plan 2 :558)', () => {
  for (const c of CASES) {
    const label = `leave ${c.leave}${c.withReads ? ', a downstream read' : ''}`;

    it(`check --all's rows equal a from-scratch runChain per fold: units, profiles, keys, measured and predicted values (${label})`, () => {
      const input = chainInput({ ...toys({ withReads: c.withReads }), sessions: world(4, 2, { person: c.person }) });
      const want = oracle(input, c.leave);
      const result = heldOutChain(input, c.leave);
      expect(result.folds).toBe(want.folds);
      for (const [id, n] of want.skipped) expect(result.byEstimator[id]?.skipped, `${id}: skipped`).toBe(n);
      for (const { id, got, exp } of pairs(result, want)) {
        expect(got.predicted.value.known, `${id} ${rowKey(exp)}`).toBe(exp.predicted.value.known);
        if (got.predicted.value.known && exp.predicted.value.known) close(got.predicted.value.value, exp.predicted.value.value, `${id} ${rowKey(exp)} predicted`);
        close(got.predicted.own, exp.predicted.own, `${id} ${rowKey(exp)} own`);
      }
      // a per-setting estimator's rows at both settings, a round of one's rows and the open round's rows (predicted, never learned from)
      const track = result.byEstimator['toy-track'];
      expect(track?.byRaceLength.full.n).toBeGreaterThan(0);
      expect(track?.byRaceLength.short.n).toBeGreaterThan(0);
      const held = new Set(Object.values(result.byEstimator).flatMap((r) => r.perHeldOut.map((row) => row.held)));
      expect([...held].some((h) => c.leave === 'round' ? h === 'one0' : h === heldName({ sessionUid: '1500', weekendId: 'w1' }))).toBe(true);
      expect([...held].some((h) => c.leave === 'round' ? h === 'open' : h === heldName({ sessionUid: '1900', weekendId: 'w1' }))).toBe(true);
      // every estimator's fitted values are the full run's
      for (const id of Object.keys(result.byEstimator)) {
        for (const [profile, byKey] of Object.entries(result.byEstimator[id]?.fitted ?? {})) {
          for (const [key, v] of Object.entries(byKey)) {
            const w = want.fitted[profile]?.[key];
            expect(w, `${id} fitted ${profile}|${key}`).toBeDefined();
            if (v.value.known && w?.value.known) close(v.value.value, w.value.value, `${id} fitted ${profile}|${key}`);
          }
        }
      }
    });

    // The totals rest on the fold's sensitivities (math §8.1: `chainCovariance` over the learned layer); whether a fold
    // takes its own secants is the task report's open question, so this part of the oracle stays as today's.
    it(`check --all's rows equal a from-scratch runChain per fold: totals and z (the fold's own sensitivities) (${label})`, () => {
      const input = chainInput({ ...toys({ withReads: c.withReads }), sessions: world(4, 2, { person: c.person }) });
      const want = oracle(input, c.leave);
      const result = heldOutChain(input, c.leave);
      for (const { id, got, exp } of pairs(result, want)) {
        close(got.predicted.total, exp.predicted.total, `${id} ${rowKey(exp)} total`);
        expect(got.z.known, `${id} ${rowKey(exp)} z known`).toBe(exp.z !== null);
        if (got.z.known && exp.z !== null) close(got.z.value, exp.z, `${id} ${rowKey(exp)} z`);
        // the PIT under the new session's predictive (D1)
        expect(got.pit?.known, `${id} ${rowKey(exp)} pit known`).toBe(exp.pit !== null);
        if (got.pit?.known === true && exp.pit !== null) expect(Math.abs(got.pit.value - exp.pit), `${id} ${rowKey(exp)} pit`).toBeLessThanOrEqual(PIT_TOL);
      }
      for (const id of Object.keys(result.byEstimator)) {
        const mine = want.rows.get(id) ?? [];
        expect(result.byEstimator[id]?.n, `${id}: n`).toBe(mine.filter((r) => r.z !== null).length);
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// List statistics that subtract only from the tail (the Euler smoke run's fold-2 crash, 2026-11-29)

describe('heldOutChain over list statistics whose subtract removes only their last entries (CHECKSPEED fold fix; math :460, C86)', () => {
  it('the premise: the tail toys throw on subtracting a session that is not the last one combined, as the real list statistics do', () => {
    const input = chainInput({ ...toys({ withReads: false, tail: true }), sessions: world(2, 0, { person: false }) });
    const e = input.estimators[0] as Estimator<unknown>;
    const [a, b, c] = input.sessions.slice(0, 3).map((s) => statOf(e, s, 'ai', input));
    const whole = e.combine(e.combine(a, b), c);
    expect(() => e.subtract(whole, b)).toThrow(/does not end with/);
    expect(e.subtract(whole, c)).toEqual(e.combine(a, b));
  });

  for (const c of CASES) {
    const label = `leave ${c.leave}${c.withReads ? ', a downstream read' : ''}`;
    it(`check --all over tail-only subtracts, the held-out unit in the middle of the combine order: no throw, rows equal a from-scratch runChain per fold (${label})`, () => {
      const input = chainInput({ ...toys({ withReads: c.withReads, tail: true }), sessions: world(4, 2, { person: c.person }) });
      // the oracle never subtracts: every fold a from-scratch runChain over its training sessions
      const want = oracle(input, c.leave);
      // every session (round) is held out once, so whatever the combine order most folds hold out a unit in its middle
      const result = heldOutChain(input, c.leave);
      expect(result.folds).toBe(want.folds);
      for (const [id, n] of want.skipped) expect(result.byEstimator[id]?.skipped, `${id}: skipped`).toBe(n);
      for (const { id, got, exp } of pairs(result, want)) {
        expect(got.predicted.value.known, `${id} ${rowKey(exp)}`).toBe(exp.predicted.value.known);
        if (got.predicted.value.known && exp.predicted.value.known) close(got.predicted.value.value, exp.predicted.value.value, `${id} ${rowKey(exp)} predicted`);
        close(got.predicted.own, exp.predicted.own, `${id} ${rowKey(exp)} own`);
        close(got.predicted.total, exp.predicted.total, `${id} ${rowKey(exp)} total`);
        expect(got.z.known, `${id} ${rowKey(exp)} z known`).toBe(exp.z !== null);
        if (got.z.known && exp.z !== null) close(got.z.value, exp.z, `${id} ${rowKey(exp)} z`);
      }
      for (const id of Object.keys(result.byEstimator)) {
        for (const [profile, byKey] of Object.entries(result.byEstimator[id]?.fitted ?? {})) {
          for (const [key, v] of Object.entries(byKey)) {
            const w = want.fitted[profile]?.[key];
            expect(w, `${id} fitted ${profile}|${key}`).toBeDefined();
            if (v.value.known && w?.value.known) close(v.value.value, w.value.value, `${id} fitted ${profile}|${key}`);
          }
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The counted work

/** Each estimator with its every call counted (the toys' own bodies unchanged). */
function counted(estimators: readonly Estimator<unknown>[]) {
  const counts = new Map<EstimatorId, Record<'measure' | 'combine' | 'subtract' | 'discount' | 'estimate' | 'estimateGroup', number>>();
  const wrapped = estimators.map((e): Estimator<unknown> => {
    const c = { measure: 0, combine: 0, subtract: 0, discount: 0, estimate: 0, estimateGroup: 0 };
    counts.set(e.id, c);
    const estimateGroup = e.estimateGroup;
    return {
      ...e,
      measure: (slice, ctx) => {
        c.measure += 1;
        return e.measure(slice, ctx);
      },
      combine: (a, b) => {
        c.combine += 1;
        return e.combine(a, b);
      },
      subtract: (a, b) => {
        c.subtract += 1;
        return e.subtract(a, b);
      },
      discount: (s, f) => {
        c.discount += 1;
        return e.discount(s, f);
      },
      estimate: (s, prior, read, ctx) => {
        c.estimate += 1;
        return e.estimate(s, prior, read, ctx);
      },
      ...(estimateGroup !== undefined && {
        estimateGroup: (s: unknown, read: ReadValue, taus: Record<ValueRef, { round: number; session: number }>, ctx: Parameters<NonNullable<Estimator<unknown>['estimateGroup']>>[3]) => {
          c.estimateGroup += 1;
          return estimateGroup.call(e, s, read, taus, ctx);
        },
      }),
    };
  });
  return { wrapped, counts };
}

/** One check over `n` two-session rounds and `n / 2` rounds of one, no person and no read (no secant: the open question stays out of the count). */
function countedCheck(n: number, leave: 'session' | 'round') {
  const key = `${n}/${leave}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const out = countedCheckOnce(n, leave);
  memo.set(key, out);
  return out;
}
const memo = new Map<string, ReturnType<typeof countedCheckOnce>>();

/** The two world sizes (two-session rounds): the larger has twice the sessions less one (one open round each). */
const SIZES = [4, 8] as const;

function countedCheckOnce(n: number, leave: 'session' | 'round') {
  const t = toys({ withReads: false });
  const { wrapped, counts } = counted(t.estimators);
  const sessions = world(n, n / 2, { person: false });
  const result = heldOutChain(chainInput({ estimators: wrapped, entries: t.entries, sessions }), leave);
  return { result, counts, sessions };
}

describe('heldOutChain: the counted work (CHECKSPEED; plan 2 :558: statistics once, only estimate reruns)', () => {
  for (const leave of ['session', 'round'] as const) {
    // each check once, shared by the tests below
    beforeAll(() => {
      for (const n of SIZES) countedCheck(n, leave);
    });

    it(`statistics are measured once per session and stage, whatever the folds (leave ${leave})`, () => {
      const { counts, sessions } = countedCheck(SIZES[0], leave);
      // no person: every session has AI frames only, so one statistic per session
      for (const [id, c] of counts) expect(c.measure, id).toBe(sessions.length);
    });

    it(`each estimator's estimate runs once per fold and once for the full run, independent of the folds' sessions (leave ${leave})`, () => {
      // bound (:558 "per fold only estimate reruns"): a fold is one estimate per estimator, stage with data and group;
      // here one stage (AI) and one group each; a per-setting estimator's estimateGroup once per setting with data
      for (const n of SIZES) {
        const { counts, result } = countedCheck(n, leave);
        const foldsWithTraining = result.folds; // every unit leaves closed training sessions in this world
        for (const id of ['toy-pop', 'toy-car', 'toy-pace']) expect(counts.get(id)?.estimate, `${id} n=${n}`).toBeLessThanOrEqual(foldsWithTraining + 1);
        expect(counts.get('toy-track')?.estimateGroup, `toy-track n=${n}`).toBeLessThanOrEqual(2 * (foldsWithTraining + 1));
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Session values only where read (user 2026-11-28 Q3)

/**
 * The world with a downstream toy whose `levelReads` name the drivers (`toy-lvl`): the drivers' session values are read;
 * `toy-lvl`'s own (kind 1) and the track's (kind 1, per setting) by no estimator. No person: one stage, so each session
 * is observed once as a held-out session.
 */
function levelWorld() {
  const t = toys({ withReads: false, levelReader: true });
  const sessions = world(4, 2, { person: false });
  return { t, sessions, input: chainInput({ estimators: t.estimators, entries: t.entries, sessions }) };
}

/** The `observe` calls `id` got. */
const observes = (log: ReturnType<typeof toys>['log'], id: EstimatorId): number => log.filter((c) => c.est === id && c.fn === 'observe').length;

/** The entries `bySession` holds a session value of, over every session. */
const sessionValueKeys = (bySession: Record<string, ProfileValues>): Set<EntryKey> =>
  new Set(Object.values(bySession).flatMap((byProfile) => Object.values(byProfile).flatMap((byKey) => Object.keys(byKey))));

describe('session values only for the estimators some levelReads names (CHECKSPEED; user 2026-11-28 Q3)', () => {
  it('a full run computes session values only of the estimators a levelReads names: the drivers, not the track nor the level reader', () => {
    const { input } = levelWorld();
    const keys = sessionValueKeys(runChain(input).bySession);
    expect(keys.has('toy.pace'), 'toy-pace: named by toy-lvl\'s levelReads').toBe(true);
    for (const k of keys) expect(k.startsWith('toy.lvl') || k.startsWith('toy.track'), `a session value of ${k}, read by no estimator`).toBe(false);
  });

  for (const leave of ['session', 'round'] as const) {
    it(`no fold computes a session value of an estimator nobody's levelReads names: its only observes are the held-out sessions' (leave ${leave})`, () => {
      const { t, sessions, input } = levelWorld();
      heldOutChain(input, leave);
      // bound: every session is held out exactly once and observed once (one stage, AI frames only); a session value
      // would observe each training session of each fold and of the full run on top
      expect(observes(t.log, 'toy-lvl'), 'toy-lvl: observes').toBe(sessions.length);
      // the control: the drivers' session values are read, so each fold and the full run observe their sessions too
      expect(observes(t.log, 'toy-pace'), 'toy-pace: observes').toBeGreaterThan(sessions.length);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The folds on worker threads (`profiles check --threads`; user 2026-11-28 Q3)

/** The module a fold worker imports: the oracle's world (`chainWork`). */
const FOLD_WORLD = new URL('./fold-world.ts', import.meta.url).href;

/** `x` without any learning date (`learnedAt`), the one field two runs of the same work may differ in. */
function undated(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(undated);
  if (x === null || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'learnedAt').map(([k, v]) => [k, undated(v)]));
}

describe('heldOutChainOnThreads: the folds on worker threads (CHECKSPEED; user 2026-11-28 Q3)', () => {
  for (const c of CASES.filter((x) => x.withReads)) {
    // split (Euler job 22903931: the joint test took 5.7 s > 5 s): the oracle's tests pin the in-process check; these
    // pin threads = threads and threads = in-process
    it(`the check's result at 1 and 3 threads is identical, row for row and in order (leave ${c.leave}, a downstream read)`, async () => {
      const sessions = world(4, 2, { person: c.person });
      const work = { moduleHref: FOLD_WORLD, args: { withReads: c.withReads } };
      const one = await heldOutChainOnThreads({ work, sessions, leave: c.leave, threads: 1 });
      const three = await heldOutChainOnThreads({ work, sessions, leave: c.leave, threads: 3 });
      // deep equal, not within a tolerance: the same sums in the same order on any thread
      expect(undated(three)).toEqual(undated(one));
    });

    it(`the check's result on worker threads equals the in-process check's, which the oracle pins (leave ${c.leave}, a downstream read)`, async () => {
      const sessions = world(4, 2, { person: c.person });
      const work = { moduleHref: FOLD_WORLD, args: { withReads: c.withReads } };
      const three = await heldOutChainOnThreads({ work, sessions, leave: c.leave, threads: 3 });
      expect(undated(three)).toEqual(undated(heldOutChain(chainInput({ ...toys({ withReads: c.withReads }), sessions }), c.leave)));
    });
  }
});
