// The held-out check's folds (task CHECKSPEED; plan 2 `:558`, review G2; math §8.1, §13; C2, C62a, C86):
// - the oracle: `heldOutChain`'s rows equal a from-scratch `runChain` per fold (every estimator in chain order over the
//   training sessions, statistics through the cache), row for row, within float tolerance; over several rounds, rounds
//   of one, an open round, a per-setting estimator and an estimator reading an upstream one;
// - the counted work: statistics measured once whatever the folds; a fold is the full combine less the held-out
//   sessions (`subtract`), so the combines and age weights a whole check makes grow with the sessions, not with
//   folds × sessions; each estimator's `estimate` runs once per fold and stage (plus the full run).
// Synthetic sessions only (C84).
import { beforeAll, describe, expect, it } from 'vitest';
import { isPerRaceLength, type EntryKey, type ProfileId, type ProfileValue, type RaceLength, type ValueRef } from '@pitwall/domain';
import { chainOrder, type Estimator, type EstimatorId, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { heldName, heldOutChain, type HeldOutChainResult } from '../../../src/profiles/check/held-out.ts';
import { isHumanProfile, runChain, STAGES, statOf, type ChainInput, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, entry, field, TRACK, toy, toySession, type SessionReadValue, type ToyLog } from '../learn/support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The world

/** The track's pooled value as a driver toy reads it (an upstream read, so the fold's secants and totals matter). */
const minusTrack = (read: SessionReadValue): number => {
  const v = read(TRACK, 'toy.track');
  return v !== undefined && v.value.known ? v.value.value - 1000 : 0;
};

/**
 * Four toys in chain order: the AI driver population, the track per race-length setting (kind 1, R68), the car, and the
 * drivers (kind 1) reading the track (`withReads`) and the population.
 */
function toys(o: { withReads: boolean }) {
  const log: ToyLog = [];
  return {
    estimators: [
      toy({ id: 'toy-pop', key: 'toy.pop', who: 'aiPopulation', log }),
      toy({ id: 'toy-track', key: 'toy.track', who: 'track', log, perSetting: true, discount: 'identity' }),
      toy({ id: 'toy-car', key: 'toy.car', who: 'car', log, discount: 'identity' }),
      toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, reads: ['toy-pop', 'toy-track'], ...(o.withReads && { minus: minusTrack }) }),
    ] as Estimator<unknown>[],
    entries: [
      entry('toy.pop', 'driver', { estimator: 'toy-pop', holder: AI_POP }),
      entry('toy.track', 'track', { estimator: 'toy-track', kind: 1, conditions: ['raceLength'] }),
      entry('toy.car', 'car', { estimator: 'toy-car' }),
      entry('toy.pace', 'driver', { estimator: 'toy-pace', kind: 1 }),
    ],
  };
}

/**
 * `n` rounds of a practice and a race (settings full and short in turn), `ones` rounds of a single race, and one open
 * round (a race of it not stored complete: predicted, never learned from); every session a different age, the newest a
 * race of round 0; a person in every other round.
 */
function world(n: number, ones: number, o: { person: boolean }): ChainSession[] {
  const out: ChainSession[] = [];
  for (let r = 0; r < n; r += 1) {
    const rl: RaceLength = r % 2 === 0 ? 'full' : 'short';
    const person = o.person && r % 2 === 1 ? 1060 + r : null;
    out.push(
      toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, raceLength: rl, daysOld: 7 * r + 3, slots: field({ base: 1000 + 4 * r, wobble: 2, person }) }),
      toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, raceLength: rl, daysOld: 7 * r, slots: field({ base: 1005 + 4 * r, wobble: 2, person }) }),
    );
  }
  for (let k = 0; k < ones; k += 1) {
    out.push(toySession({ uid: 500 + k, kind: 'race', round: `one${k}`, raceLength: 'full', daysOld: 11 * k + 5, slots: field({ base: 990 + 3 * k, wobble: 2 }) }));
  }
  out.push(toySession({ uid: 900, kind: 'race', round: 'open', open: true, raceLength: 'full', daysOld: 1, slots: field({ base: 1010, wobble: 2 }) }));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The oracle: a from-scratch `runChain` per fold, the rows as `HeldOutRow` defines them

type OracleRow = { held: string; profile: ProfileId; key: EntryKey; role: string; predicted: ProfileValue; measured: number; z: number | null; rl: RaceLength | 'unknown' };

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
 * predicts the value (at the session's setting for a per-setting entry), z = (measured − predicted) / √(total² + variance).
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
            const predicted = fold?.values[profile]?.[at];
            if (predicted === undefined || obs.kind !== 'normal') {
              skipped.set(e.id, (skipped.get(e.id) ?? 0) + 1);
              continue;
            }
            const spread = Math.sqrt(predicted.total ** 2 + obs.variance);
            const z = predicted.value.known && spread > 0 ? (obs.value - predicted.value.value) / spread : null;
            rows.get(e.id)?.push({ held, profile, key, role: roleOf(profile), predicted, measured: obs.value, z, rl });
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
      }
      for (const id of Object.keys(result.byEstimator)) {
        const mine = want.rows.get(id) ?? [];
        expect(result.byEstimator[id]?.n, `${id}: n`).toBe(mine.filter((r) => r.z !== null).length);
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

describe('heldOutChain: the counted work (CHECKSPEED; plan 2 :558: statistics once, a fold a subtract, only estimate reruns)', () => {
  for (const leave of ['session', 'round'] as const) {
    // each check once, shared by the tests below (a from-scratch fold makes the larger one slow: what this task fixes)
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

    it(`a fold is the full combine less the held-out sessions: combines and age weights grow with the sessions, not folds × sessions (leave ${leave})`, () => {
      // bound: the full run combines and weights each session once per estimator and group; a fold subtracts its held-out
      // sessions (one subtract, their own combine) and reweights only when it holds the run's newest session (the age
      // reference, R26), one fold of all; so doubling the sessions (and the folds) at most doubles the work (+ 25 %
      // slack), where a from-scratch fold quadruples it
      const small = countedCheck(SIZES[0], leave);
      const large = countedCheck(SIZES[1], leave);
      expect(large.sessions.length).toBe(2 * small.sessions.length - 1);
      for (const id of small.counts.keys()) {
        const s = small.counts.get(id) as Record<string, number>;
        const l = large.counts.get(id) as Record<string, number>;
        const work = (c: Record<string, number>) => (c.combine ?? 0) + (c.subtract ?? 0);
        expect(work(l) / work(s), `${id}: combine + subtract, ${work(s)} → ${work(l)}`).toBeLessThanOrEqual(2.5);
        expect((l.discount ?? 0) / (s.discount ?? 1), `${id}: discount, ${s.discount} → ${l.discount}`).toBeLessThanOrEqual(2.5);
      }
    });
  }
});
