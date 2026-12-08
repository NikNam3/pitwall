// E3 (race model Plan 2, test round 2; design §8, math §3.2 "Wear within a stint", §7.1, §7.5; R16, R23, R31, R44, R57,
// R60, R61, R62, R68, R80; the user's Q9 A, Q10 B; rulings Q1 B, Q4 A, Q5 A, Q6 A, Q7 A; C3, C8, C31, C62a, C86):
// `tyre-pace`'s four estimators:
// - `fresh-offset` → `tyre-pace.freshOffset` (kind 3) and `.freshOffset.spread` (kind 3, Q9 A): the game's
//   `lapDeltaTime` between new sets, against C3 (C3 = 0 exactly, zero point `tyre-c3-0`), as a fraction of the read T
//   (`session-levels.base` of the session's track; ruling E11 Q2 b, TRULE); the spread between sessions learned with it;
// - `loss-curve` → `tyre-pace.lossCurve.<knot>` (kind 3) and `.lossCurve.spread` (kind 3, a log factor on the whole
//   curve, Q9 A): the game's stated loss of the fitted set (against a new set of its compound) by its wear %, a
//   piecewise-linear table at 3 … 30 % (R80; the last slope above 30 %, Q7 A);
// - `field-lap-noise` → `tyre-pace.fieldLapNoiseMs` (kind 1, a track value, R84): the retired `lap-noise`'s per-role
//   statistic (one clean dry lap's scatter around its state's prediction within a race), pooled over the race's AI
//   roles as the lap-count-weighted mean of their log scatters;
// - `driver-lap-noise` → `tyre-pace.driverLapNoiseFactor` (kind 1, a driver value, R84): a driver role's scatter ÷ the
//   field's session value (`levelReads`); a role's lap noise = field × factor (`driverLapNoiseMs`), loss-scale's fit noise;
// - `loss-scale` → `tyre-pace.lossScale` (kind 1 by Q10 B, per race-length setting, R68; races only, Q5 A): the measured
//   over the stated loss, from dry, clean, AI-driven laps outside warm-up windows of cars on different set ages in the
//   same laps of a race (research 27's method; reads the learned curve and lap noise; subtracts the learned fuel effect).
// `tyre-pace.lossPerPct` keeps no estimator until Plan 3 (Q6 A). Every estimator passes `checkEstimator`; the row's own
// tests pin what each measurement takes.
import { describe, expect, it } from 'vitest';
import { unknown, type EntryKey, type ProfileId } from '@pitwall/domain';
import { chainOrder, createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, TYRE_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import {
  AI_DRIVERS,
  aiSeats,
  BASE,
  baseValues,
  C3,
  catalogueKeys,
  CODE,
  CTX,
  curveOf,
  curveSession,
  curveValues,
  CURVE_KEYS,
  CURVE_SPREAD,
  docParents,
  FRESH_OFFSET,
  FRESH_SPREAD,
  freshSession,
  FUEL_EFFECT,
  genSession,
  HARD_ALLOCATION,
  IDS,
  INTER,
  KNOTS,
  DRIVER_LAP_NOISE,
  FIELD_LAP_NOISE,
  lapNoiseValues,
  plantedFieldNoise,
  SCALE_TRACK,
  LOSS_SCALE,
  merged,
  noDataSlice,
  noiseRace,
  normal,
  num,
  OFFSET,
  pick,
  plantedNoise,
  PLANTED_SCALE,
  ref,
  scaleRace,
  simulateCurve,
  simulateFresh,
  simulateNoise,
  simulateScale,
  statistics,
  TRACKS,
  tyreOf,
  tyreValues,
  unitValues,
  valuesFor,
  WET,
  type Seat,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const statOf = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[]): unknown => slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);

/** The estimate over `slices` with `values` (default the estimator's: `valuesFor`) read as prior and read values. */
const estimateOver = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues> = valuesFor(e.id)): ProfileValues => {
  const read = lookup(values);
  return e.estimate(statOf(e, slices), read, read, CTX);
};

/** The data-only estimate of one setting group (R68: what M7a's settingPool pools). */
const groupOver = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues> = valuesFor(e.id)) => {
  if (e.estimateGroup === undefined) throw new Error(`${e.id}: no estimateGroup`);
  return e.estimateGroup(statOf(e, slices), lookup(values), {}, CTX).values;
};

/** One session's observations (`observe` over its statistic) with `values` read. */
const observed = (e: AnyEstimator, slice: DeepReadonly<SessionSlice>, values: Readonly<ProfileValues> = valuesFor(e.id)) => e.observe(e.measure(slice, CTX), lookup(values), CTX).values;

/** The variance of the one normal observation of `profile`'s `key` (pooled or a setting's copy, R68) in `obs`. */
const varianceOf = (obs: ReturnType<typeof observed>, profile: ProfileId, key: EntryKey): number => {
  const hits = Object.entries(obs).filter(([r]) => r === `${profile}|${key}` || r.startsWith(`${profile}|${key}#`));
  const normal = hits.map(([, o]) => o).find((o) => o?.kind === 'normal');
  if (normal?.kind !== 'normal') throw new Error(`no normal observation of ${profile}|${key}: ${hits.map(([r]) => r).join(', ')}`);
  return normal.variance;
};

const ROWS = [
  { id: IDS.freshOffset, key: FRESH_OFFSET, simulate: (rng: Parameters<typeof simulateFresh>[0]) => simulateFresh(rng), gen: genSession.freshOffset, reads: [] as string[], tyre: true },
  { id: IDS.lossCurve, key: CURVE_KEYS[0] as EntryKey, simulate: (rng: Parameters<typeof simulateCurve>[0]) => simulateCurve(rng), gen: genSession.lossCurve, reads: [] as string[], tyre: true },
  // the noise estimators' reads beyond the field: open question of test round 2 (what its state's prediction reads); not pinned here
  { id: IDS.fieldLapNoise, key: FIELD_LAP_NOISE, simulate: simulateNoise(IDS.fieldLapNoise), gen: genSession.fieldLapNoise, reads: undefined, tyre: false },
  { id: IDS.driverLapNoise, key: DRIVER_LAP_NOISE, simulate: simulateNoise(IDS.driverLapNoise), gen: genSession.driverLapNoise, reads: undefined, tyre: false },
  { id: IDS.lossScale, key: LOSS_SCALE, simulate: simulateScale, gen: genSession.lossScale, reads: [IDS.fieldLapNoise, IDS.driverLapNoise, IDS.lossCurve], tyre: true },
] as const;

/** R84: driver-lap-noise reads the field's session value (levelReads, R40's direction; R88); every other estimator none. */
const LEVEL_READS: Readonly<Record<string, readonly string[]>> = { [IDS.driverLapNoise]: [IDS.fieldLapNoise] };

const E = (id: string): AnyEstimator => pick(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[] | undefined, id);

describe('tyre-pace estimators: the declaration (P0 catalogue, R80, Q9 A, Q10 B; entry-keys §1, §3; design §8)', () => {
  it('holds exactly the five estimators of the row: fresh-offset, loss-curve, field-lap-noise, driver-lap-noise, loss-scale (lossPerPct none until Plan 3, Q6 A; lap-noise retired, R84)', () => {
    expect([...((TYRE_PACE_ESTIMATORS as readonly AnyEstimator[] | undefined) ?? [])].map((e) => e.id).sort()).toEqual(Object.values(IDS).sort());
  });

  for (const row of ROWS) {
    it(`${row.id}: entries as the catalogue's, quick, version ≥ 2 (D16), unit tyre-pace${row.reads === undefined ? '' : `, reads ${row.reads.length === 0 ? 'none' : row.reads.join(', ')}`}, levelReads ${(LEVEL_READS[row.id] ?? []).join(', ') || 'none'}`, () => {
      const e = E(row.id);
      const catalogue = catalogueKeys(row.id);
      expect(e.unit).toBe('tyre-pace');
      expect(e.kind).toBe('quick');
      // D16: the lap noise's measure moved into the field and driver estimators, so tyre-pace's statistics cache is stale
      expect(e.version).toBeGreaterThanOrEqual(2);
      expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
      if (row.reads !== undefined) expect([...e.reads].sort()).toEqual([...row.reads].sort());
      expect([...(e.levelReads ?? [])]).toEqual([...(LEVEL_READS[row.id] ?? [])]);
      expect(e.entries).toContain(row.key);
      for (const k of e.entries) expect(catalogue).toContain(k);
      for (const k of catalogue.filter((c) => !c.includes('#'))) expect(e.entries).toContain(k);
    });

    it(`${row.id}: parents exactly entry-keys §3`, () => {
      expect(E(row.id).parents).toEqual(docParents(row.id));
    });

    if (row.tyre) {
      it(`${row.id}: tyre values are unweighted (R16): discount is the identity`, () => {
        const e = E(row.id);
        const s = e.measure(row.simulate(createRng(3)).sessions[0]!, CTX);
        expect(closeTo(e.discount(s, 0.25), s)).toBe(true);
      });
    }
  }

  it('fresh-offset learns the offset and its spread between sessions (Q9 A); loss-curve the knots and the curve spread', () => {
    expect(E(IDS.freshOffset).entries).toEqual(expect.arrayContaining([FRESH_OFFSET, FRESH_SPREAD]));
    expect(E(IDS.lossCurve).entries).toEqual(expect.arrayContaining([...CURVE_KEYS, CURVE_SPREAD]));
  });

  it('the curve has one key per knot 3, 6, 9, 12, 15, 20, 30 % (R80); the curve is 0 at 0 % (no key)', () => {
    expect(E(IDS.lossCurve).entries.filter((k) => /^tyre-pace\.lossCurve\.\d+$/.test(k))).toEqual(KNOTS.map((k) => `tyre-pace.lossCurve.${k}`));
  });

  it('loss-scale reads the curve and the lap noise (field and driver factor, R84), subtracts the learned fuel effect (R44; research 27: γ × fuel against the field); the scale is per setting: estimateGroup (R68)', () => {
    const e = E(IDS.lossScale);
    expect(e.reads).toEqual(expect.arrayContaining([IDS.lossCurve, IDS.fieldLapNoise, IDS.driverLapNoise]));
    expect(e.subtracts ?? []).toContain(FUEL_EFFECT);
    expect(typeof e.estimateGroup).toBe('function');
  });

  it('chain order: field-lap-noise before driver-lap-noise (R84), both and loss-curve before loss-scale (Q10 B: lap noise first among its reads)', () => {
    const order = chainOrder(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id);
    expect(order.indexOf(IDS.fieldLapNoise)).toBeLessThan(order.indexOf(IDS.driverLapNoise));
    expect(order.indexOf(IDS.driverLapNoise)).toBeLessThan(order.indexOf(IDS.lossScale));
    expect(order.indexOf(IDS.lossCurve)).toBeLessThan(order.indexOf(IDS.lossScale));
  });
});

describe('tyre-pace estimators: checkEstimator (C86; M8 observe properties)', () => {
  const planted: Record<string, string> = {
    [IDS.freshOffset]: 'offsets against C3 and their spread between sessions',
    [IDS.lossCurve]: 'S-shaped curves and the curve spread',
    [IDS.fieldLapNoise]: "the field's pooled lap scatter (the geometric mean of 60 … 420 ms)",
    [IDS.driverLapNoise]: "each AI driver's lap scatter against the field's",
    [IDS.lossScale]: 'scale 1.3',
  };
  for (const row of ROWS) {
    it(`${row.id} passes checkEstimator, recovering the planted ${planted[row.id]}`, () => {
      const e = E(row.id);
      checkEstimator(e, {
        gen: statistics(e, row.gen),
        simulate: row.simulate,
        noData: (profile) => {
          const slice = noDataSlice(profile);
          return slice === null ? e.empty : e.measure(slice, CTX);
        },
        values: valuesFor(row.id),
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        ctx: CTX,
      });
    }, 600_000);
  }
});

describe('fresh-offset: the game’s lapDeltaTime between new sets, against C3 (math §7.1, §7.5; R23; Q1 B, Q9 A)', () => {
  const e = (): AnyEstimator => E(IDS.freshOffset);
  /** Eight sessions stating the planted offsets exactly. */
  const exact = (o: { hidden?: boolean; rain?: boolean; kind?: 'practice' | 'qualifying' | 'race'; offsets?: Readonly<Record<number, number>>; slowMs?: (car: number, lap: number) => number } = {}) =>
    TRACKS.map(({ track, tMs }, i) =>
      freshSession({
        ref: `exact-${i}`,
        track,
        tMs,
        allocation: i % 2 === 0 ? HARD_ALLOCATION : [CODE.C3, CODE.C4, CODE.C5],
        offsets: o.offsets ?? OFFSET,
        ...(o.hidden !== undefined && { hidden: o.hidden }),
        ...(o.rain !== undefined && { rain: o.rain }),
        ...(o.kind !== undefined && { kind: o.kind }),
        ...(o.slowMs !== undefined && { slowMs: o.slowMs }),
      }),
    );
  const sameOffsets = (a: ProfileValues, b: ProfileValues, tol = 1e-9): void => {
    for (const k of [CODE.C2, CODE.C3, CODE.C4, CODE.C5]) expect(closeTo(b[tyreOf(k)]?.[FRESH_OFFSET], a[tyreOf(k)]?.[FRESH_OFFSET], tol), String(k)).toBe(true);
  };

  it('C3 stays 0 exactly (zero point tyre-c3-0): its value is 0 after any sessions', () => {
    for (const seed of [1, 2, 3]) {
      const out = estimateOver(e(), simulateFresh(createRng(seed)).sessions);
      expect(out[C3]?.[FRESH_OFFSET], `seed ${seed}`).toBeDefined();
      expect(num(out[C3]?.[FRESH_OFFSET]), `seed ${seed}`).toBe(0);
    }
  });

  it('a C4 stated 0.55 % faster and a C2 0.75 % slower than C3 on new sets learn about −0.55 % and +0.75 % of the lap', () => {
    const out = estimateOver(e(), exact());
    expect(num(out[tyreOf(CODE.C4)]?.[FRESH_OFFSET])).toBeCloseTo(OFFSET[CODE.C4] as number, 3);
    expect(num(out[tyreOf(CODE.C2)]?.[FRESH_OFFSET])).toBeCloseTo(OFFSET[CODE.C2] as number, 3);
    expect(num(out[tyreOf(CODE.C5)]?.[FRESH_OFFSET])).toBeCloseTo(OFFSET[CODE.C5] as number, 3);
  });

  it('divides by the read T, session-levels.base (TRULE; ruling E11 Q2 b), never a lap time: a snapshot T 5 % above every track’s scales every offset by 1 / 1.05', () => {
    const at = new Map(TRACKS.map(({ track, tMs }) => [track, tMs]));
    const out = estimateOver(e(), exact(), merged(unitValues(), baseValues((track) => 1.05 * (at.get(track) as number))));
    for (const k of [CODE.C2, CODE.C4, CODE.C5]) {
      const v = num(out[tyreOf(k)]?.[FRESH_OFFSET]);
      expect(Math.abs(v - (OFFSET[k] as number) / 1.05), `${k}: ${v}`).toBeLessThanOrEqual(1e-5);
    }
  });

  it('the planted offsets come back where every session’s median clean lap sits 4 % above T (every lap 4 % slower): within 5e-5 (the stated deltas are whole ms, TRULE ruling Q2 a), well below the T / median effect (≈ 2e-4 at C4), and as where the median is T', () => {
    const slow = TRACKS.map(({ track, tMs }, i) =>
      freshSession({ ref: `exact-${i}`, track, tMs, allocation: i % 2 === 0 ? HARD_ALLOCATION : [CODE.C3, CODE.C4, CODE.C5], offsets: OFFSET, slowMs: () => 0.04 * tMs }),
    );
    const out = estimateOver(e(), slow);
    const usual = estimateOver(e(), exact());
    for (const k of [CODE.C2, CODE.C4, CODE.C5]) {
      const v = num(out[tyreOf(k)]?.[FRESH_OFFSET]);
      expect(Math.abs(v - (OFFSET[k] as number)), `${k}: ${v}`).toBeLessThanOrEqual(5e-5);
      expect(Math.abs(v - num(usual[tyreOf(k)]?.[FRESH_OFFSET])), `${k}`).toBeLessThanOrEqual(1e-9);
    }
  });

  it('a session whose track has no session-levels.base teaches nothing (C3; never a fallback to the median): added with offsets five times the planted ones, it moves no offset', () => {
    const wild = Object.fromEntries(Object.entries(OFFSET).map(([k, x]) => [k, 5 * x]));
    const lost = freshSession({ ref: 'no-base', track: 'track:77', tMs: 80_000, allocation: HARD_ALLOCATION, offsets: wild });
    sameOffsets(estimateOver(e(), [...exact(), lost]), estimateOver(e(), exact()));
  });

  it('every session without a base: each slick but C3 keeps its declared parent value (C3, C86)', () => {
    const declared = tyreValues();
    const out = estimateOver(e(), exact(), unitValues());
    for (const k of [CODE.C2, CODE.C4, CODE.C5]) expect(num(out[tyreOf(k)]?.[FRESH_OFFSET]), String(k)).toBeCloseTo(num(declared[tyreOf(k)]?.[FRESH_OFFSET]), 12);
  });

  it('the read T appears in each learned offset’s sensitivities: one per session’s track, ∂ value / ∂ T matching the finite difference (the statements fixed, the snapshot’s T moved ± 20 ms)', () => {
    const values = valuesFor(IDS.freshOffset);
    const out = estimateOver(e(), exact(), values);
    const { track, tMs } = TRACKS[1]!;
    const moved = (d: number): ProfileValues => merged(values, { [track]: { [BASE]: pv(tMs + d, 50) } });
    const up = estimateOver(e(), exact(), moved(20));
    const down = estimateOver(e(), exact(), moved(-20));
    for (const k of [CODE.C4, CODE.C5]) {
      const v = out[tyreOf(k)]?.[FRESH_OFFSET];
      for (const t of TRACKS) expect(Object.keys(v?.sensitivities ?? {}), `${k}`).toContain(`${t.track}|${BASE}`);
      const s = v?.sensitivities[`${track}|${BASE}`] ?? 0;
      const fd = (num(up[tyreOf(k)]?.[FRESH_OFFSET]) - num(down[tyreOf(k)]?.[FRESH_OFFSET])) / 40;
      expect(fd, `${k}: the offset moves with T`).not.toBe(0);
      expect(Math.abs(s - fd), `${k}: ${s} vs ${fd}`).toBeLessThanOrEqual(0.05 * Math.abs(fd));
    }
  });

  it('reads the T through subtracts (as driver-pace and car-pace do: no ordering edge, so no cycle with session-levels, which subtracts the fresh offset)', () => {
    expect(e().subtracts ?? []).toContain(BASE);
    expect(e().reads).toEqual([]);
  });

  it('how it isolates the value names the read T (session-levels.base), never the median lap', () => {
    expect(e().isolatedBy).toMatch(/session-levels\.base/);
    expect(e().isolatedBy).not.toMatch(/median/);
  });

  it('no lap time enters the statement: three clean laps 30 s slower move no offset', () => {
    const a = estimateOver(e(), exact());
    const slow = (car: number, lap: number): number => ((car === 0 && (lap === 2 || lap === 3)) || (car === 1 && lap === 4) ? 30_000 : 0);
    sameOffsets(a, estimateOver(e(), exact({ slowMs: slow })), 1e-6);
  });

  it('only the new sets count: the fitted set’s own stated loss moves no offset', () => {
    const a = estimateOver(e(), exact());
    const worn = TRACKS.map(({ track, tMs }, i) => {
      const s = freshSession({ ref: `exact-${i}`, track, tMs, allocation: i % 2 === 0 ? HARD_ALLOCATION : [CODE.C3, CODE.C4, CODE.C5], offsets: OFFSET });
      // every set's delta against the fitted one moves by the same 900 ms: the fitted set states 900 ms more loss
      const laps = s.projection.laps.map((l) => (l.tyreSets.known ? { ...l, tyreSets: { ...l.tyreSets, value: l.tyreSets.value.map((x) => (x.fitted ? x : { ...x, lapDeltaMs: x.lapDeltaMs - 900 })) } } : l));
      return { ...s, projection: { ...s.projection, laps } } as DeepReadonly<SessionSlice>;
    });
    sameOffsets(a, estimateOver(e(), worn), 1e-6);
  });

  it('inter and wet never move (R31, R57: deferred by profile; no slick parent): stated +5 % and +9 %, they keep their declared defaults', () => {
    const declared = tyreValues();
    const out = estimateOver(e(), exact({ offsets: { ...OFFSET, [CODE.inter]: 0.05, [CODE.wet]: 0.09 } }));
    for (const p of [INTER, WET]) {
      for (const key of [FRESH_OFFSET, FRESH_SPREAD]) {
        const v = out[p]?.[key];
        if (v === undefined) continue;
        expect(num(v), `${p} ${key}`).toBe(num(declared[p]?.[key]));
        expect(v.total, `${p} ${key}`).toBe(declared[p]?.[key]?.total);
      }
    }
  });

  it('sets realism hides teach nothing, never read around (C8): a session with every set hidden changes no estimate', () => {
    const base = exact();
    const a = estimateOver(e(), base);
    const b = estimateOver(e(), [...base, ...exact({ hidden: true }).map((s, i) => ({ ...s, ref: { sessionUid: `hidden-${i}`, weekendId: `w-hidden-${i}` } }) as DeepReadonly<SessionSlice>)]);
    for (const k of [CODE.C2, CODE.C4, CODE.C5]) for (const key of [FRESH_OFFSET, FRESH_SPREAD]) expect(closeTo(b[tyreOf(k)]?.[key], a[tyreOf(k)]?.[key]), `${k} ${key}`).toBe(true);
  });

  it('no lap rule applies to the statement (R23): a session in rain states the same offsets as a dry one', () => {
    sameOffsets(estimateOver(e(), exact()), estimateOver(e(), exact({ rain: true })));
  });

  it('practice, qualifying and race teach it (teaches)', () => {
    const prior = num(tyreValues()[tyreOf(CODE.C4)]?.[FRESH_OFFSET]);
    for (const kind of ['practice', 'qualifying', 'race'] as const) {
      const out = estimateOver(e(), exact({ kind }));
      expect(Math.abs(num(out[tyreOf(CODE.C4)]?.[FRESH_OFFSET]) - prior), kind).toBeGreaterThan(0.004);
    }
  });

  it('a planted spread between sessions comes back as freshOffset.spread (Q9 A): 0.4 % against 0.04 % over 24 sessions', () => {
    const spreadOf = (scatter: number): number => num(estimateOver(e(), simulateFresh(createRng(17), { scatter, n: 24 }).sessions)[tyreOf(CODE.C4)]?.[FRESH_SPREAD]);
    const wide = spreadOf(0.004);
    const narrow = spreadOf(0.0004);
    expect(Math.abs(wide / 0.004 - 1)).toBeLessThan(0.35);
    expect(wide).toBeGreaterThan(3 * narrow);
  }, 120_000);
});

describe('loss-curve: the game’s stated loss against wear %, a table per compound (R80, research 27 §1’s stated loss; Q9 A)', () => {
  const e = (): AnyEstimator => E(IDS.lossCurve);
  /** Eight races on C3 and C4 at the planted curves exactly (factor 1). */
  const exact = (o: { hidden?: boolean; rain?: boolean; kind?: 'practice' | 'qualifying' | 'race'; othersMs?: number } = {}) =>
    TRACKS.map(({ track, tMs }, i) =>
      curveSession({ ref: `curve-exact-${i}`, track, tMs, allocation: HARD_ALLOCATION, codes: [CODE.C3, CODE.C3, CODE.C4, CODE.C4], factor: 1, ...(o.hidden !== undefined && { hidden: o.hidden }), ...(o.rain !== undefined && { rain: o.rain }), ...(o.kind !== undefined && { kind: o.kind }), ...(o.othersMs !== undefined && { othersMs: o.othersMs }) }),
    );
  const knotsOf = (out: ProfileValues, p: ProfileId): number[] => CURVE_KEYS.map((k) => num(out[p]?.[k]));

  it("the curve keeps the game's S-shape: each knot within 3 % of the planted S-curve, steeper between 6 and 12 % than below 6 % and above 12 %", () => {
    const out = estimateOver(e(), exact());
    for (const code of [CODE.C3, CODE.C4]) {
      const got = knotsOf(out, tyreOf(code));
      const plantedCurve = curveOf(code);
      got.forEach((y, i) => expect(Math.abs(y / (plantedCurve[i] as number) - 1), `${code} at ${KNOTS[i]} %`).toBeLessThan(0.03));
      const at = (k: number): number => (k === 0 ? 0 : (got[KNOTS.indexOf(k as (typeof KNOTS)[number])] as number));
      const slope = (a: number, b: number): number => (at(b) - at(a)) / (b - a);
      expect(slope(6, 12), String(code)).toBeGreaterThan(2 * slope(0, 6));
      expect(slope(12, 30), String(code)).toBeLessThan(slope(6, 12));
    }
  });

  it('only the fitted set against a new set of its own compound counts: new sets of other compounds move no knot', () => {
    const a = estimateOver(e(), exact());
    const b = estimateOver(e(), exact({ othersMs: -777 }));
    for (const code of [CODE.C3, CODE.C4]) for (const k of [...CURVE_KEYS, CURVE_SPREAD]) expect(closeTo(b[tyreOf(code)]?.[k], a[tyreOf(code)]?.[k]), `${code} ${k}`).toBe(true);
  });

  it('sets realism hides teach nothing (C8)', () => {
    const base = exact();
    const a = estimateOver(e(), base);
    const hidden = exact({ hidden: true }).map((s, i) => ({ ...s, ref: { sessionUid: `hidden-${i}`, weekendId: `w-hidden-${i}` } }) as DeepReadonly<SessionSlice>);
    const b = estimateOver(e(), [...base, ...hidden]);
    for (const code of [CODE.C3, CODE.C4]) for (const k of [...CURVE_KEYS, CURVE_SPREAD]) expect(closeTo(b[tyreOf(code)]?.[k], a[tyreOf(code)]?.[k]), `${code} ${k}`).toBe(true);
  });

  it('no lap rule applies (R23): a session in rain states the same curve as a dry one', () => {
    const dry = estimateOver(e(), exact());
    const wet = estimateOver(e(), exact({ rain: true }));
    for (const code of [CODE.C3, CODE.C4]) for (const k of CURVE_KEYS) expect(closeTo(wet[tyreOf(code)]?.[k], dry[tyreOf(code)]?.[k]), `${code} ${k}`).toBe(true);
  });

  it('practice and race teach it, qualifying not (teaches: practice, race)', () => {
    const prior = tyreValues();
    const c3 = (out: ProfileValues): number => num(out[C3]?.[CURVE_KEYS[3] as EntryKey]);
    expect(Math.abs(c3(estimateOver(e(), exact({ kind: 'practice' }))) - c3(prior))).toBeGreaterThan(100);
    expect(Math.abs(c3(estimateOver(e(), exact({ kind: 'race' }))) - c3(prior))).toBeGreaterThan(100);
    const quali = estimateOver(e(), exact({ kind: 'qualifying' }));
    expect(closeTo(quali[C3]?.[CURVE_KEYS[3] as EntryKey], estimateOver(e(), [])[C3]?.[CURVE_KEYS[3] as EntryKey])).toBe(true);
  });

  it('inter and wet never move (R31, R57)', () => {
    const declared = tyreValues();
    const sessions = TRACKS.map(({ track, tMs }, i) => curveSession({ ref: `inter-${i}`, track, tMs, allocation: HARD_ALLOCATION, codes: [CODE.inter, CODE.wet, CODE.C3], factor: 1, curves: () => curveOf(CODE.C2) }));
    const out = estimateOver(e(), sessions);
    for (const p of [INTER, WET]) {
      for (const k of [...CURVE_KEYS, CURVE_SPREAD]) {
        const v = out[p]?.[k];
        if (v === undefined) continue;
        expect(num(v), `${p} ${k}`).toBe(num(declared[p]?.[k]));
      }
    }
  });

  it('a planted spread between sessions comes back as lossCurve.spread (Q9 A: a log factor on the whole curve): 0.2 against 0.02 over 24 sessions', () => {
    const spreadOf = (scatter: number): number => num(estimateOver(e(), simulateCurve(createRng(19), { scatter, n: 24 }).sessions)[C3]?.[CURVE_SPREAD]);
    const wide = spreadOf(0.2);
    const narrow = spreadOf(0.02);
    expect(Math.abs(wide / 0.2 - 1)).toBeLessThan(0.35);
    expect(wide).toBeGreaterThan(3 * narrow);
  }, 120_000);
});

// R84: the retired `lap-noise`'s tests, ported to `driver-lap-noise` (C82): a driver role's scatter is now its factor
// against the field's session value, read at the planted field (`noiseStateValues`), so each planted scatter is
// `plantedNoise(car) / plantedFieldNoise()`.
describe("driver-lap-noise: one clean dry AI lap's scatter around its state's prediction within a race, against the field's (Q10 B; R62, R60, R84)", () => {
  const e = (): AnyEstimator => E(IDS.driverLapNoise);
  const LAP_NOISE = DRIVER_LAP_NOISE;
  const FIELD = plantedFieldNoise();
  const races = (seed: number, n = 4, o: Omit<Parameters<typeof noiseRace>[0], 'ref' | 'rng'> = {}) => {
    const rng = createRng(seed);
    return Array.from({ length: n }, (_, i) => noiseRace({ ref: `n${seed}-${i}`, rng, ...o }));
  };
  const noiseOf = (out: ProfileValues, d: ProfileId): number => num(out[d]?.[LAP_NOISE]);
  const same = (a: ProfileValues, b: ProfileValues, drivers: readonly ProfileId[] = AI_DRIVERS): void => {
    for (const d of drivers) expect(closeTo(b[d]?.[LAP_NOISE], a[d]?.[LAP_NOISE], 1e-9), d).toBe(true);
  };

  /** Each AI driver's one normal observation of its lap-noise factor in each of `slices`, with its planted value. */
  const perRace = (slices: readonly DeepReadonly<SessionSlice>[]) =>
    slices.flatMap((race) => {
      const obs = observed(e(), race);
      return AI_DRIVERS.map((d, c) => ({ d, planted: plantedNoise(c) / FIELD, o: obs[ref(d, LAP_NOISE)] }));
    });

  it("each race's observation of each AI driver's planted scatter (60 … 420 ms) lies within 2 reported spreads in ≥ 90 % of draws (as checkEstimator's observe recovery; feasible GLS, ruling Q1)", () => {
    const all = perRace(races(101, 12));
    const hits = all.filter(({ planted, o }) => o?.kind === 'normal' && Math.abs(o.value - planted) <= 2 * Math.sqrt(o.variance)).length;
    expect(hits, `${hits} of ${all.length}`).toBeGreaterThanOrEqual(0.9 * all.length);
  }, 120_000);

  it('the reported spread matches the real scatter (ruling Q1: REML df correction, variance from the fit’s information): mean z² of the per-race observations within [0.7, 1.4]', () => {
    const all = perRace(races(102, 12));
    // a driver whose REML maximum lies at variance 0 (no interior estimate) observes nothing in that race (ruling Q1:
    // < 1 residual df); the z² is over the observations that exist, and at least 90 % of driver-races observe (E3 Q1 a)
    const present = all.flatMap(({ planted, o }) => (o?.kind === 'normal' ? [{ planted, o }] : []));
    expect(present.length / all.length).toBeGreaterThanOrEqual(0.9);
    const z2 = present.map(({ planted, o }) => (o.value - planted) ** 2 / o.variance);
    const mean = z2.reduce((a, b) => a + b, 0) / z2.length;
    expect(mean).toBeGreaterThanOrEqual(0.7);
    expect(mean).toBeLessThanOrEqual(1.4);
  }, 120_000);

  it('the estimate keeps the planted order: the 420 ms driver learns more than 3 × the 60 ms one', () => {
    const out = estimateOver(e(), races(101));
    expect(noiseOf(out, AI_DRIVERS[9]!)).toBeGreaterThan(3 * noiseOf(out, AI_DRIVERS[0]!));
  });

  it('a driver with < 1 residual degree of freedom observes nothing in that race, and the others are unchanged by its laps (ruling Q1)', () => {
    // car 9's one clean lap: lap 5 (set age 4, no warm-up, no pit lap); its car effect leaves it no residual df
    const oneLap = (extraMs: number) => races(117, 1, { invalid: (car, l) => car === 9 && l !== 5, extra: (car, l) => (car === 9 && l === 5 ? extraMs : 0) })[0]!;
    const none = races(117, 1, { invalid: (car) => car === 9 })[0]!;
    const a = observed(e(), oneLap(0));
    const b = observed(e(), oneLap(7000));
    const c = observed(e(), none);
    const lone = AI_DRIVERS[9]!;
    for (const obs of [a, b]) expect(Object.keys(obs).filter((r) => r.startsWith(`${lone}|`))).toEqual([]);
    for (const d of AI_DRIVERS.slice(0, 9)) {
      const o = a[ref(d, LAP_NOISE)];
      expect(o?.kind, d).toBe('normal');
      for (const other of [b, c]) {
        const p = other[ref(d, LAP_NOISE)];
        if (o?.kind !== 'normal' || p?.kind !== 'normal') throw new Error(`${d}: no normal observation`);
        expect(p.value, d).toBeCloseTo(o.value, 6);
        expect(p.variance, d).toBeCloseTo(o.variance, 6);
      }
    }
  });

  it("observe reports the observation's sensitivity to the learned curve's knots (R44, ruling Q1; checkEstimator checks it against finite differences)", () => {
    const [race] = races(119, 1);
    const obs = observed(e(), race!);
    const o = obs[ref(AI_DRIVERS[4]!, LAP_NOISE)];
    if (o?.kind !== 'normal') throw new Error('no normal observation');
    const knots = Object.entries(o.sensitivities).filter(([r, s]) => CURVE_KEYS.some((k) => r === ref(C3, k) || r === ref(tyreOf(CODE.C4), k)) && s !== 0);
    expect(knots.length).toBeGreaterThan(0);
  });

  it('a driver with no laps is its parent ± its spread: the zero point ai-lap-noise-1 (R61, R63, R84)', () => {
    const values = valuesFor(IDS.driverLapNoise);
    const out = estimateOver(e(), [...races(103), noDataSlice('driver:ai:77')!], values);
    expect(num(out['driver:ai:77']?.[LAP_NOISE])).toBeCloseTo(1, 9);
  });

  it('kind 1 (R62): each driver with laps gets its own round and session τ of the lap noise', () => {
    const out = estimateOver(e(), races(105));
    for (const d of [AI_DRIVERS[0]!, AI_DRIVERS[5]!]) {
      expect(num(out[d]?.[`${LAP_NOISE}.tauRound`]), d).toBeGreaterThan(0);
      expect(num(out[d]?.[`${LAP_NOISE}.tauSession`]), d).toBeGreaterThan(0);
    }
  });

  it('races only (teaches): a practice and a qualifying with 3 s scatter change no lap noise', () => {
    const base = races(107);
    const a = estimateOver(e(), base);
    for (const kind of ['practice', 'qualifying'] as const) same(a, estimateOver(e(), [...base, ...races(108, 1, { kind, noiseOf: () => 3000 })]));
  });

  it('a wet race teaches nothing (dry laps only): a race in rain with 3 s scatter changes no lap noise', () => {
    const base = races(109);
    same(estimateOver(e(), base), estimateOver(e(), [...base, ...races(110, 1, { rain: true, noiseOf: () => 3000 })]));
  });

  it('neutralised, invalid, in-laps and out-laps teach nothing (cleanLap): 20 s more on each of them moves no lap noise', () => {
    // the base race marks the same laps neutralised and invalid, without the added seconds (as the hidden-wear tests do)
    const marks = { scShare: (_: number, l: number) => (l >= 14 && l <= 16 ? 1 : 0), invalid: (car: number, l: number) => car === 3 && l > 22 };
    const a = estimateOver(e(), races(111, 4, marks));
    const pit = (car: number, l: number): boolean => l === 8 + car || l === 9 + car;
    const disturbed = races(111, 4, {
      ...marks,
      extra: (car, l) => ((l >= 14 && l <= 16) || (car === 3 && l > 22) || pit(car, l) ? 20_000 : 0),
    });
    same(a, estimateOver(e(), disturbed));
  });

  it('wear realism hides is skipped, never read around (C8): a car whose wear is hidden, its laps 3 s scattered, moves no other driver', () => {
    const hide = (slices: readonly DeepReadonly<SessionSlice>[]): DeepReadonly<SessionSlice>[] =>
      slices.map((s) => {
        const hidden = { fl: unknown('realism'), fr: unknown('realism'), rl: unknown('realism'), rr: unknown('realism') };
        const laps = s.projection.laps.map((l) => (l.carId === 5 ? { ...l, wearAtStartPct: hidden, wearAtEndPct: hidden } : l));
        return { ...s, projection: { ...s.projection, laps } } as DeepReadonly<SessionSlice>;
      });
    const a = estimateOver(e(), hide(races(113)));
    const b = estimateOver(e(), hide(races(113, 4, { noiseOf: (car) => (car === 5 ? 3000 : plantedNoise(car)) })));
    same(a, b);
  });

  it("a person's laps never move an AI value (R44, R60: the cut): the person's laps 2 s scattered change no AI driver's and no AI population value", () => {
    const seats: Seat[] = [...aiSeats(9), { human: 'driver:person:p1', car: 'car:4' }];
    const values = merged(valuesFor(IDS.driverLapNoise), lapNoiseValues(500, undefined, ['driver:person:p1']));
    const a = estimateOver(e(), races(115, 4, { seats }), values);
    const b = estimateOver(e(), races(115, 4, { seats, noiseOf: (car) => (car === 9 ? 2000 : plantedNoise(car)) }), values);
    const ai = [...AI_DRIVERS.slice(0, 9), 'driver:ai-population'];
    for (const p of ai) {
      const keys = Object.keys(a[p] ?? {});
      expect(keys.length, p).toBeGreaterThan(0);
      for (const k of keys) expect(closeTo(b[p]?.[k], a[p]?.[k]), `${p} ${k}`).toBe(true);
    }
  });
});

describe('loss-scale: the measured over the stated tyre loss, cars on different set ages in the same laps (R80, R38; research 27’s method; Q10 B)', () => {
  const e = (): AnyEstimator => E(IDS.lossScale);
  const races = (seed: number, n = 6, o: Omit<Parameters<typeof scaleRace>[0], 'ref' | 'rng'> = {}) => {
    const rng = createRng(seed);
    return Array.from({ length: n }, (_, i) => scaleRace({ ref: `r${seed}-${i}`, rng, ...o }));
  };
  const scaleOf = (out: ProfileValues, code: number): number => num(out[tyreOf(code)]?.[LOSS_SCALE]);
  const same = (a: ProfileValues, b: ProfileValues): void => {
    for (const code of [CODE.C3, CODE.C4]) expect(closeTo(b[tyreOf(code)]?.[LOSS_SCALE], a[tyreOf(code)]?.[LOSS_SCALE], 1e-9), String(code)).toBe(true);
  };

  it('a planted scale 1.3 is recovered on C3 and C4 (the mean error over three draws of six races < 0.06)', () => {
    const errors = [21, 22, 23].flatMap((seed) => {
      const out = estimateOver(e(), races(seed));
      return [CODE.C3, CODE.C4].map((code) => Math.abs(scaleOf(out, code) - PLANTED_SCALE));
    });
    expect(errors.reduce((a, b) => a + b, 0) / errors.length).toBeLessThan(0.06);
  });

  it('a planted scale per compound comes back per compound (R80 (a) A): C3 1.5, C4 1.1', () => {
    const out = estimateOver(e(), races(31, 8, { scale: (code) => (code === CODE.C3 ? 1.5 : 1.1) }));
    expect(scaleOf(out, CODE.C3)).toBeGreaterThan(scaleOf(out, CODE.C4) + 0.2);
  });

  it("the stated loss is the learned curve's (reads loss-curve, through lossCurveAtMs): halving the read curve doubles the data-only scale", () => {
    const slices = races(41, 4);
    const full = groupOver(e(), slices);
    const half = groupOver(e(), slices, merged(valuesFor(IDS.lossScale), curveValues((code) => curveOf(code).map((y) => y / 2))));
    for (const code of [CODE.C3, CODE.C4]) {
      const r = ref(tyreOf(code), LOSS_SCALE);
      expect(full[r]?.value, String(code)).toBeDefined();
      expect((half[r]?.value ?? Number.NaN) / (full[r]?.value ?? Number.NaN), String(code)).toBeCloseTo(2, 4);
    }
  });

  it('estimateGroup gives the data-only scale near the planted 1.3 (R68: one setting group, no parent)', () => {
    const g = groupOver(e(), races(51, 6));
    for (const code of [CODE.C3, CODE.C4]) {
      const v = g[ref(tyreOf(code), LOSS_SCALE)];
      expect(v, String(code)).toBeDefined();
      expect(Math.abs((v?.value ?? Number.NaN) - PLANTED_SCALE), String(code)).toBeLessThan(3 * (v?.se ?? 0) + 0.02);
    }
  });

  it("the learned lap noise is the fit's noise (Q10 B): a wide learned lap noise widens loss-scale's observation, a narrow one narrows it", () => {
    const [race] = races(55, 1);
    const at = (ms: number): number => varianceOf(observed(e(), race!, merged(valuesFor(IDS.lossScale), lapNoiseValues(ms))), C3, LOSS_SCALE);
    const narrow = at(100);
    const wide = at(400);
    expect(wide).toBeGreaterThan(4 * narrow);
    expect(at(200)).toBeGreaterThan(narrow);
    expect(at(200)).toBeLessThan(wide);
  });

  it('warm-up windows, in-laps and out-laps teach nothing (warmupWindow, cleanLap): 5 s more on each of them moves no scale', () => {
    const a = estimateOver(e(), races(61, 4));
    // a set's laps 1 and 2 (set age 0 and 1) and the stop's in-lap and out-lap: laps 1, 2, pitLap, pitLap + 1, pitLap + 2
    const disturbed = races(61, 4, { extra: (car, l) => (l <= 2 || (l >= 8 + car && l <= 8 + car + 2) ? 5000 : 0) });
    same(a, estimateOver(e(), disturbed));
  });

  it('neutralised laps teach nothing (shared/neutralised.ts via cleanLap): laps 14–16 under SC, 20 s slower, move no scale', () => {
    // the base race marks the same laps neutralised, without the added seconds
    const scShare = (_: number, l: number): number => (l >= 14 && l <= 16 ? 1 : 0);
    const a = estimateOver(e(), races(71, 4, { scShare }));
    const sc = races(71, 4, { scShare, extra: (_, l) => (l >= 14 && l <= 16 ? 20_000 : 0) });
    same(a, estimateOver(e(), sc));
  });

  it('invalid laps teach nothing (cleanLap)', () => {
    // the base race marks the same laps invalid, without the added seconds
    const isInvalid = (car: number, l: number): boolean => car === 3 && l > 20;
    const a = estimateOver(e(), races(73, 4, { invalid: isInvalid }));
    const invalid = races(73, 4, { invalid: isInvalid, extra: (car, l) => (car === 3 && l > 20 ? 4000 : 0) });
    same(a, estimateOver(e(), invalid));
  });

  it("AI-driven laps only (R80: a person's laps teach it only in the human stage, never here): a person's laps 3 s slower on worn sets move no scale", () => {
    const seats: Seat[] = [...aiSeats(9), { human: 'driver:person:p1', car: 'car:4' }];
    const values = merged(valuesFor(IDS.lossScale), lapNoiseValues(120, undefined, ['driver:person:p1']));
    const a = estimateOver(e(), races(81, 4, { seats }), values);
    const b = estimateOver(e(), races(81, 4, { seats, extra: (car, l) => (car === 9 ? 100 * l : 0) }), values);
    same(a, b);
  });

  it('a wet session teaches nothing (dryLap): a race in rain changes no scale', () => {
    const base = races(91, 4);
    const a = estimateOver(e(), base);
    const wet = races(92, 2, { rain: true, scale: () => 3 });
    same(a, estimateOver(e(), [...base, ...wet]));
  });

  it('races only (teaches, Q5 A: the measurement is within a race): a practice and a qualifying teach nothing', () => {
    const base = races(93, 4);
    const a = estimateOver(e(), base);
    for (const kind of ['practice', 'qualifying'] as const) same(a, estimateOver(e(), [...base, ...races(94, 1, { kind, scale: () => 3 })]));
  });

  it('wear realism hides is skipped, never read around (C8): a car whose wear is hidden, 3 s slower on worn sets, moves no scale', () => {
    const hide = (slices: readonly DeepReadonly<SessionSlice>[]): DeepReadonly<SessionSlice>[] =>
      slices.map((s) => {
        const hidden = { fl: unknown('realism'), fr: unknown('realism'), rl: unknown('realism'), rr: unknown('realism') };
        const laps = s.projection.laps.map((l) => (l.carId === 5 ? { ...l, wearAtStartPct: hidden, wearAtEndPct: hidden } : l));
        return { ...s, projection: { ...s.projection, laps } } as DeepReadonly<SessionSlice>;
      });
    const a = estimateOver(e(), hide(races(95, 4)));
    const b = estimateOver(e(), hide(races(95, 4, { extra: (car, l) => (car === 5 ? 100 * l : 0) })));
    same(a, b);
  });

  it('C3 and C4 both pulled toward the tyre population (R61): a compound with no race data is its parent', () => {
    const out = estimateOver(e(), races(97, 4));
    const pop = out['tyre:population']?.[LOSS_SCALE];
    expect(pop).toBeDefined();
    // tyre:16 (C5) is named by the soft allocation but never run in these races
    expect(num(out[tyreOf(CODE.C5)]?.[LOSS_SCALE])).toBeCloseTo(num(pop), 9);
  });

  it('kind 1 (Q10 B): C3 and C4 each get their own round and session τ of the scale', () => {
    const out = estimateOver(e(), races(99, 4));
    for (const code of [CODE.C3, CODE.C4]) {
      expect(num(out[tyreOf(code)]?.[`${LOSS_SCALE}.tauRound`]), String(code)).toBeGreaterThan(0);
      expect(num(out[tyreOf(code)]?.[`${LOSS_SCALE}.tauSession`]), String(code)).toBeGreaterThan(0);
    }
  });

  it("a planted race-to-race spread comes back as the scale's session τ (Q10 B): 0.3 against 0.03 on the log scale, 14 sprint weekends of two races", () => {
    const tauOf = (tau: number): number => {
      const rng = createRng(4243);
      const slices = Array.from({ length: 14 }, (_, w) =>
        (['sprint', 'race'] as const).map((r) => {
          const own = new Map<number, number>([CODE.C3, CODE.C4].map((k) => [k, Math.min(2.9, PLANTED_SCALE * Math.exp(tau * normal(rng)))]));
          return scaleRace({ ref: `w${w}-${r}`, weekend: `w${w}`, rng, noiseMs: 40, scale: (code) => own.get(code) ?? PLANTED_SCALE });
        }),
      ).flat();
      return num(estimateOver(e(), slices, merged(valuesFor(IDS.lossScale), lapNoiseValues(40)))[C3]?.[`${LOSS_SCALE}.tauSession`]);
    };
    const wide = tauOf(0.3);
    const narrow = tauOf(0.03);
    expect(Math.abs(wide / 0.3 - 1)).toBeLessThan(0.4);
    expect(wide).toBeGreaterThan(2 * narrow);
  }, 300_000);
});
