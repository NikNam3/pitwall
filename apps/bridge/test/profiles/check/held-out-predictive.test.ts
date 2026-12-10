// The held-out check scores a row against the new session's predictive (FIXRUN5 lane CHECK; run5 revision §6 D1, D13;
// math §3.1, §13; R35; C86): a row's predicted value is R35's new-session start (`sessionValue(learned, termVar, the
// fold's τs at the held setting, [], 'new')`) on the level's scale; the observation's variance convolved with that
// Student-t predictive (ν); `coverage80` = the share of rows whose PIT lies in [0.1, 0.9]; beside it the per-session
// (cluster) coverage (D13).
// The planted world: one track, single-race rounds, eight AI drivers; each driver's session level varies around its
// planted offset by the model's own levels: a Student-t draw with ν the hyper's and scale τ_S (its variance
// τ_S² · ν / (ν − 2), as `sessionValue` widens), plus a normal round level of spread τ_R (here small); the τs declared
// at their planted values. With the τ predictive the coverage is ≈ 0.8; with the parameter spread alone (today) it is far too low.
// Synthetic sessions only (C84). Tests never pin a research value: every number here is planted.
import { known, LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import type { Estimator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../../../../packages/engine/src/util/rng.ts';
import { heldOutChain, Z80, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import type { ChainInput, ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, declaredOf, entry, laps, ref, toy, toySession, withGenerated } from '../learn/support.ts';
import { inside80 } from './held-oracle.ts';

const KEY: EntryKey = 'toy.pace';
const DRIVERS = 10;
const SESSIONS = 60;
const LAPS_PER_CAR = 6;
/** The planted τs (ms): every session its own round; the round level small, the session level a t of scale τ_S. */
const TAU = { tauRound: 1, tauSession: 25 } as const;
const NU = LEARN_HYPER_DEFAULTS.nu;
/** The toy's assumed lap noise (`toy`'s default σ). */
const SIGMA = 10;

const driverOf = (k: number): ProfileId => `driver:ai:${k + 1}`;
const offsetOf = (k: number): number => 10 * (k - DRIVERS / 2);

const gaussOf = (next: () => number): number => Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());

/** A Student-t draw with ν (integer) degrees of freedom and scale `scale`. */
function tDraw(next: () => number, nu: number, scale: number): number {
  let chi = 0;
  for (let i = 0; i < nu; i++) chi += gaussOf(next) ** 2;
  return (gaussOf(next) / Math.sqrt(chi / nu)) * scale;
}

/** The planted world: `SESSIONS` single-race rounds, every driver at its offset plus its round's and session's levels. */
function world(seed = 5): ChainSession[] {
  const rng = createRng(seed);
  const out: ChainSession[] = [];
  for (let s = 0; s < SESSIONS; s++) {
    const level = (): number => TAU.tauRound * gaussOf(rng.next) + tDraw(rng.next, NU, TAU.tauSession);
    const slots = Array.from({ length: DRIVERS }, (_, k) => ({ ai: driverOf(k), car: `car:${k}`, laps: laps(LAPS_PER_CAR, 1000 + offsetOf(k) + level(), 1) }));
    out.push(toySession({ uid: 100 + s, kind: 'race', round: `r${s}`, daysOld: s, slots }));
  }
  return out;
}

/** The chain input: the driver toy (kind 1), its τs declared at the planted values for every driver and the AI population. */
export function input(): ChainInput {
  const estimators = [toy({ id: 'toy-pace', key: KEY, who: 'driver', log: [] })] as Estimator<unknown>[];
  const entries = withGenerated([entry(KEY, 'driver', { estimator: 'toy-pace', kind: 1, range: [-400, 400] })]);
  const plain = declaredOf(entries);
  const override: Record<ValueRef, ProfileValue> = {};
  for (const p of [...Array.from({ length: DRIVERS }, (_, k) => driverOf(k)), AI_POP])
    for (const [suffix, v] of Object.entries(TAU)) {
      const d = plain(p, `${KEY}.${suffix}`);
      if (d !== undefined) override[ref(p, `${KEY}.${suffix}`)] = { ...d, value: known(v, 0) };
    }
  expect(Object.keys(override).length, 'the τs are declared somewhere the check reads them').toBeGreaterThan(0);
  return chainInput({ estimators, entries, sessions: world(), declared: declaredOf(entries, override) });
}

const valueOf = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);

describe('heldOutChain: a row is scored against the new session\'s predictive (D1)', () => {
  const result = heldOutChain(input(), 'session');
  const r = result.byEstimator['toy-pace'];
  const rows = (r?.perHeldOut ?? []).filter((x) => x.key === KEY);

  it('every driver of every held session has a row with a known PIT in [0, 1]', () => {
    expect(rows.length).toBe(DRIVERS * SESSIONS);
    for (const row of rows) {
      expect(row.pit?.known, `${row.held} ${row.profile} pit known`).toBe(true);
      const pit = valueOf(row.pit as HeldOutRow['z']);
      expect(pit).toBeGreaterThanOrEqual(0);
      expect(pit).toBeLessThanOrEqual(1);
    }
  });

  it("each row's predicted spread is the new session's: wider than the parameter spread by the round and session τ", () => {
    for (const row of rows) expect(row.predicted.total, `${row.held} ${row.profile}`).toBeGreaterThan(TAU.tauSession);
  });

  it('coverage80 is the share of rows whose PIT lies in [0.1, 0.9] (not |z| ≤ Z80)', () => {
    const inside = rows.filter((x) => inside80(valueOf(x.pit as HeldOutRow['z']))).length;
    expect(r?.coverage80).toEqual(known(expect.closeTo(inside / rows.length, 12) as number, 0));
  });

  it('with the τ predictive the coverage is ≈ 0.8', () => {
    const c = valueOf(r?.coverage80 ?? { known: false });
    expect(c, `coverage80 ${c}`).toBeGreaterThan(0.7);
    expect(c, `coverage80 ${c}`).toBeLessThan(0.9);
  });

  it('the premise: scored against the parameter spread alone (today) the same rows cover far too little', () => {
    const fitted = r?.fitted ?? {};
    const plain = rows.filter((x) => {
      const learned = fitted[x.profile]?.[KEY];
      const spread = Math.sqrt((learned?.total ?? 0) ** 2 + SIGMA ** 2 / LAPS_PER_CAR);
      return Math.abs(valueOf(x.measured) - valueOf(x.predicted.value)) <= Z80 * spread;
    }).length;
    expect(plain / rows.length).toBeLessThan(0.45);
  });

  it('beside it the per-session (cluster) coverage: one cluster per held session, its mean share ≈ 0.8, a standard error from the sessions (D13)', () => {
    expect(r?.clusters).toBe(SESSIONS);
    const byHeld = new Map<string, HeldOutRow[]>();
    for (const row of rows) byHeld.set(row.held, [...(byHeld.get(row.held) ?? []), row]);
    const shares = [...byHeld.values()].map((xs) => xs.filter((x) => inside80(valueOf(x.pit as HeldOutRow['z']))).length / xs.length);
    const mean = shares.reduce((a, b) => a + b, 0) / shares.length;
    const sd = Math.sqrt(shares.reduce((a, b) => a + (b - mean) ** 2, 0) / (shares.length - 1));
    expect(r?.clusterCoverage80).toEqual(known(expect.closeTo(mean, 12) as number, 0));
    expect(r?.clusterSe).toEqual(known(expect.closeTo(sd / Math.sqrt(shares.length), 12) as number, 0));
    expect(mean).toBeGreaterThan(0.7);
    expect(mean).toBeLessThan(0.9);
  });
});
