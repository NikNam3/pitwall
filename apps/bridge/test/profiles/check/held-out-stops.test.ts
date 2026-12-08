// The held-out check scores the stop mixture's stops (FIXRUN5 lane CHECK; run5 revision §2.4, §5; R87; math §8.2;
// C86): an estimator whose observation is `categorical` (each held race's stops, each drawn from one of three levels by
// log-odds against the last, `joint` the session values of those odds) gets a row per stop, scored by the PIT of the
// predictive mixture: the level chances from the fold's odds at the new session's start (mixed over the odds' round and
// session τ, Student-t, ν; plus the observation's `offsets`), against the stop's level as its posterior gives it.
// The open question of the report (how a stop row reads the stop's stationary time) leaves the row's layout open; this
// test asks only what every answer gives: one scored row per held stop, a PIT in [0, 1], and coverage80 ≈ 0.8 in a
// planted world where each race's odds shift by the model's own levels.
// The planted world: one track, single-race rounds of 20 routine stops each; three levels far apart (jitter ≪ the
// gaps); the track's odds plus the race's shift (a Student-t of scale τ_S per odds entry) give each stop's chances.
// Synthetic sessions only (C84); every number planted.
import { known, LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileValue, type ValueRef } from '@pitwall/domain';
import type { CategoricalObservation, DeepReadonly, Estimator, Observation, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../../../../packages/engine/src/util/rng.ts';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { heldName, heldOutChain, type HeldOutRow } from '../../../src/profiles/check/held-out.ts';
import type { ChainInput, ChainSession } from '../../../src/profiles/learn/chain.ts';
import { chainInput, declaredOf, entry, ref, TRACK, toySession, withGenerated } from '../learn/support.ts';
import { inside80 } from './held-oracle.ts';

const ID = 'toy-stops';
const ODDS: readonly EntryKey[] = ['toy.odds.1', 'toy.odds.2'];
const LEVELS = [2000, 2400, 2800] as const;
const JITTER = 20;
/** The planted track odds of levels 1 and 2 against level 3. */
const PLANTED = [-1.0, -0.5] as const;
const TAU = { tauRound: 0.01, tauSession: 0.8 } as const;
const NU = LEARN_HYPER_DEFAULTS.nu;
const SESSIONS = 60;
const STOPS = 20;

const gaussOf = (next: () => number): number => Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
function tDraw(next: () => number, nu: number, scale: number): number {
  let chi = 0;
  for (let i = 0; i < nu; i++) chi += gaussOf(next) ** 2;
  return (gaussOf(next) / Math.sqrt(chi / nu)) * scale;
}
const softmax = (eta: readonly number[]): number[] => {
  const e = [...eta, 0].map((x) => Math.exp(x));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};

/** A race's stops: each a slot with one lap, its time the stop's stationary time. */
function world(seed = 13): ChainSession[] {
  const rng = createRng(seed);
  const out: ChainSession[] = [];
  for (let s = 0; s < SESSIONS; s++) {
    const shift = PLANTED.map(() => TAU.tauRound * gaussOf(rng.next) + tDraw(rng.next, NU, TAU.tauSession));
    const p = softmax(PLANTED.map((x, j) => x + (shift[j] as number)));
    const slots = Array.from({ length: STOPS }, (_, k) => {
      const u = rng.next();
      const level = u < (p[0] as number) ? 0 : u < (p[0] as number) + (p[1] as number) ? 1 : 2;
      return { ai: `driver:ai:${k + 1}`, car: `car:${k}`, laps: [LEVELS[level] + JITTER * gaussOf(rng.next)] };
    });
    out.push(toySession({ uid: 700 + s, kind: 'race', round: `s${s}`, daysOld: s, slots }));
  }
  return out;
}

/** One race's stops: its name and each stop's stationary time. */
type StopStat = readonly { name: string; ys: readonly number[] }[];

/** Each stop's posterior over the levels given its time (a flat prior; the planted level times and jitter). */
const posteriorOf = (y: number): number[] => {
  const l = LEVELS.map((m) => Math.exp(-0.5 * ((y - m) / JITTER) ** 2));
  const s = l.reduce((a, b) => a + b, 0);
  return l.map((x) => x / s);
};

/** The toy stop-odds estimator: the track's odds of levels 1 and 2 against 3 from the pooled level counts; its observation categorical. */
function stopsToy(): Estimator<StopStat> {
  const counts = (s: StopStat): number[] => {
    const n = [0, 0, 0];
    for (const x of s) for (const y of x.ys) posteriorOf(y).forEach((q, i) => (n[i] = (n[i] as number) + q));
    return n;
  };
  return {
    id: ID,
    unit: 'toy',
    entries: ODDS,
    isolatedBy: "the stops' levels",
    reads: [],
    kind: 'quick',
    version: 1,
    parents: Object.fromEntries(ODDS.map((k) => [k, {}])),
    measure: (slice: DeepReadonly<SessionSlice>) => [{ name: heldName(slice.ref), ys: slice.projection.laps.map((l) => l.lapTimeMs as number) }],
    empty: [],
    combine: (a, b) => [...a, ...b],
    subtract: (a, b) => {
      const drop = new Set(b.map((x) => x.name));
      return a.filter((x) => !drop.has(x.name));
    },
    discount: (s) => s,
    estimate: (s) => {
      const n = counts(s);
      if (n.every((x) => x === 0)) return {};
      const ref3 = (n[2] as number) + 0.5;
      const out: ProfileValues = { [TRACK]: {} };
      ODDS.forEach((k, j) => {
        const nj = (n[j] as number) + 0.5;
        (out[TRACK] as Record<EntryKey, ProfileValue>)[k] = pv(Math.log(nj / ref3), Math.sqrt(1 / nj + 1 / ref3));
      });
      return out;
    },
    fromValue: () => [],
    observe: (s) => {
      const ys = s.flatMap((x) => x.ys);
      if (ys.length === 0) return { values: {}, blocks: [] };
      const joint = ODDS.map((k) => ref(TRACK, k));
      const obs: CategoricalObservation = { kind: 'categorical', levels: 3, joint, posteriors: ys.map(posteriorOf), offsets: ys.map(() => [0, 0]), sensitivities: {} };
      return { values: Object.fromEntries(joint.map((r) => [r, obs])) as Record<ValueRef, Observation>, blocks: [] };
    },
  };
}

export function stopsInput(): ChainInput {
  const entries = withGenerated(ODDS.map((key) => entry(key, 'track', { estimator: ID, kind: 1, unit: 'logOdds', range: [-6, 6] })));
  const plain = declaredOf(entries);
  const override: Record<ValueRef, ProfileValue> = {};
  for (const p of [TRACK, 'track:population'])
    for (const key of ODDS)
      for (const [suffix, v] of Object.entries(TAU)) {
        const d = plain(p, `${key}.${suffix}`);
        if (d !== undefined) override[ref(p, `${key}.${suffix}`)] = { ...d, value: known(v, 0) };
      }
  expect(Object.keys(override).length, 'the τs are declared somewhere the check reads them').toBeGreaterThan(0);
  return chainInput({ estimators: [stopsToy() as Estimator<unknown>], entries, sessions: world(), declared: declaredOf(entries, override) });
}

const valueOf = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);

describe('heldOutChain: the stop mixture\'s categorical observations give a scored row per stop (R87)', () => {
  const result = heldOutChain(stopsInput(), 'session');
  const r = result.byEstimator[ID];
  const rows = (r?.perHeldOut ?? []).filter((x) => x.profile === TRACK);

  it('one row per held stop, under a key of the observation\'s joint odds; none skipped', () => {
    expect(rows.length).toBe(SESSIONS * STOPS);
    for (const row of rows) expect(ODDS, `${row.held} ${row.key}`).toContain(row.key);
    const perRace = new Map<string, number>();
    for (const row of rows) perRace.set(row.held, (perRace.get(row.held) ?? 0) + 1);
    expect([...perRace.values()].every((n) => n === STOPS)).toBe(true);
    expect(r?.skipped).toBe(0);
  });

  it('each row a known PIT in [0, 1]; the same check twice the same PITs (a seeded generator, C2)', () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.pit?.known, `${row.held}`).toBe(true);
      const u = valueOf(row.pit as HeldOutRow['z']);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
    }
    const again = (heldOutChain(stopsInput(), 'session').byEstimator[ID]?.perHeldOut ?? []).filter((x) => x.profile === TRACK);
    expect(again.map((x) => x.pit)).toEqual(rows.map((x) => x.pit));
  });

  it("coverage80 ≈ 0.8: the level chances from the fold's odds, mixed over the race's shift (τ, ν)", () => {
    const inside = rows.filter((x) => inside80(valueOf(x.pit as HeldOutRow['z']))).length / Math.max(rows.length, 1);
    expect(r?.coverage80).toEqual(known(expect.closeTo(inside, 12) as number, 0));
    expect(inside).toBeGreaterThan(0.7);
    expect(inside).toBeLessThan(0.9);
  });
});
