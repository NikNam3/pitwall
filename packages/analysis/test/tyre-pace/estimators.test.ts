// E3 (race model Plan 2; design §8, math §3.2 "Wear within a stint", §7.1, §7.5; R16, R23, R31, R57, R61, R68, R80;
// C3, C8, C31, C62a, C86): `tyre-pace`'s three estimators, every value kind 3 (a game statement or what one fixes: no
// level, never refined):
// - `fresh-offset` → `tyre-pace.freshOffset`: the game's `lapDeltaTime` between new sets, against C3 (C3 = 0 exactly,
//   zero point `tyre-c3-0`); no lap rule applies (R23);
// - `loss-curve` → `tyre-pace.lossCurve.<knot>`: the game's stated loss of the fitted set (against a new set of its
//   compound) by its wear %, a piecewise-linear table at 3 … 30 % (R80; the last slope above 30 %, user Q7 A);
// - `loss-scale` → `tyre-pace.lossScale` (per race-length setting, R68): the measured over the stated loss, from dry,
//   clean, AI-driven laps outside warm-up windows of cars on different set ages in the same laps of a race (research
//   27's method; reads the learned curve; subtracts the learned fuel effect).
// Every estimator passes `checkEstimator`; the row's own tests pin what each measurement takes.
import { describe, expect, it } from 'vitest';
import { unknown, type EntryKey, type ParentRef, type ProfileId, type ProfileKind } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { ALL_ENTRIES, TYRE_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import { checkEstimator, closeTo } from '../../../engine/test/support/estimator-properties.ts';
import {
  aiSeats,
  C3,
  catalogueKeys,
  CODE,
  CTX,
  curveOf,
  curveSession,
  curveValues,
  CURVE_KEYS,
  FRESH_OFFSET,
  freshSession,
  FUEL_EFFECT,
  genSession,
  HARD_ALLOCATION,
  IDS,
  INTER,
  KNOTS,
  LOSS_SCALE,
  merged,
  noDataSlice,
  num,
  OFFSET,
  pick,
  PLANTED_SCALE,
  ref,
  scaleRace,
  simulateCurve,
  simulateFresh,
  simulateScale,
  statistics,
  TRACKS,
  tyreOf,
  tyreValues,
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

/** The data-only estimate of one setting group (R68: what M7a's settingPool pools; kind 3, so no τs). */
const groupOver = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], values: Readonly<ProfileValues> = valuesFor(e.id)) => {
  if (e.estimateGroup === undefined) throw new Error(`${e.id}: no estimateGroup`);
  return e.estimateGroup(statOf(e, slices), lookup(values), {}, CTX).values;
};

const ROWS = [
  { id: IDS.freshOffset, key: FRESH_OFFSET, simulate: simulateFresh, gen: genSession.freshOffset, reads: [] as string[], perSetting: false },
  { id: IDS.lossCurve, key: CURVE_KEYS[0] as EntryKey, simulate: simulateCurve, gen: genSession.lossCurve, reads: [] as string[], perSetting: false },
  { id: IDS.lossScale, key: LOSS_SCALE, simulate: simulateScale, gen: genSession.lossScale, reads: [IDS.lossCurve], perSetting: true },
] as const;

const E = (id: string): AnyEstimator => pick(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[] | undefined, id);

describe('tyre-pace estimators: the declaration (P0 catalogue, R80; entry-keys §1, §3; design §8)', () => {
  it('holds exactly the three estimators of the row: fresh-offset, loss-curve, loss-scale', () => {
    expect([...((TYRE_PACE_ESTIMATORS as readonly AnyEstimator[] | undefined) ?? [])].map((e) => e.id).sort()).toEqual(Object.values(IDS).sort());
  });

  for (const row of ROWS) {
    it(`${row.id}: entries as the catalogue's, quick, version 1, unit tyre-pace, reads ${row.reads.length === 0 ? 'none' : row.reads.join(', ')}, no levelReads`, () => {
      const e = E(row.id);
      const catalogue = catalogueKeys(row.id);
      expect(e.unit).toBe('tyre-pace');
      expect(e.kind).toBe('quick');
      expect(e.version).toBe(1);
      expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
      expect([...e.reads]).toEqual(row.reads);
      expect(e.levelReads ?? []).toEqual([]);
      expect(e.entries).toContain(row.key);
      for (const k of e.entries) expect(catalogue).toContain(k);
      for (const k of catalogue.filter((c) => !c.includes('#'))) expect(e.entries).toContain(k);
    });

    it(`${row.id}: parents exactly entry-keys §3 (a slick toward the tyre population's same key; inter, wet and the population roots: no slick parent)`, () => {
      const e = E(row.id);
      const expected: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> = {};
      for (const d of ALL_ENTRIES.filter((x) => x.estimator === row.id && !x.key.includes('#'))) {
        expected[d.key] = d.scope === 'each' ? { slick: { profile: 'tyre:population', key: d.key }, inter: null, wet: null, tyrePopulation: null } : { tyrePopulation: null };
      }
      expect(e.parents).toEqual(expected);
    });

    it(`${row.id}: tyre values are unweighted (R16): discount is the identity`, () => {
      const e = E(row.id);
      const s = e.measure(row.simulate(createRng(3)).sessions[0]!, CTX);
      expect(closeTo(e.discount(s, 0.25), s)).toBe(true);
    });
  }

  it('the curve has one key per knot 3, 6, 9, 12, 15, 20, 30 % (R80); the curve is 0 at 0 % (no key)', () => {
    expect(E(IDS.lossCurve).entries.filter((k) => !k.endsWith('.tauBetween'))).toEqual(KNOTS.map((k) => `tyre-pace.lossCurve.${k}`));
  });

  it('loss-scale reads the curve and subtracts the learned fuel effect (R44; research 27: 30 ms/kg × fuel against the field); the scale is per setting: estimateGroup (R68)', () => {
    const e = E(IDS.lossScale);
    expect(e.subtracts ?? []).toContain(FUEL_EFFECT);
    expect(typeof e.estimateGroup).toBe('function');
  });
});

describe('tyre-pace estimators: checkEstimator (C86; M8 observe properties)', () => {
  for (const row of ROWS) {
    it(`${row.id} passes checkEstimator, recovering the planted ${row.id === IDS.freshOffset ? 'offsets against C3' : row.id === IDS.lossCurve ? 'S-shaped curves' : 'scale 1.3'}`, () => {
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

describe('fresh-offset: the game’s lapDeltaTime between new sets, against C3 (math §7.1, §7.5; R23)', () => {
  const e = (): AnyEstimator => E(IDS.freshOffset);
  /** Eight sessions stating the planted offsets exactly. */
  const exact = (o: { hidden?: boolean; rain?: boolean; kind?: 'practice' | 'qualifying' | 'race'; offsets?: Readonly<Record<number, number>> } = {}) =>
    TRACKS.map(({ track, tMs }, i) =>
      freshSession({ ref: `exact-${i}`, track, tMs, allocation: i % 2 === 0 ? HARD_ALLOCATION : [CODE.C3, CODE.C4, CODE.C5], offsets: o.offsets ?? OFFSET, ...(o.hidden !== undefined && { hidden: o.hidden }), ...(o.rain !== undefined && { rain: o.rain }), ...(o.kind !== undefined && { kind: o.kind }) }),
    );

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

  it('only the new sets count: the fitted set’s own stated loss moves no offset', () => {
    const a = estimateOver(e(), exact());
    const worn = TRACKS.map(({ track, tMs }, i) => {
      const s = freshSession({ ref: `exact-${i}`, track, tMs, allocation: i % 2 === 0 ? HARD_ALLOCATION : [CODE.C3, CODE.C4, CODE.C5], offsets: OFFSET });
      // every set's delta against the fitted one moves by the same 900 ms: the fitted set states 900 ms more loss
      const laps = s.projection.laps.map((l) => (l.tyreSets.known ? { ...l, tyreSets: { ...l.tyreSets, value: l.tyreSets.value.map((x) => (x.fitted ? x : { ...x, lapDeltaMs: x.lapDeltaMs - 900 })) } } : l));
      return { ...s, projection: { ...s.projection, laps } } as DeepReadonly<SessionSlice>;
    });
    const b = estimateOver(e(), worn);
    for (const k of [CODE.C2, CODE.C3, CODE.C4, CODE.C5]) expect(closeTo(b[tyreOf(k)]?.[FRESH_OFFSET], a[tyreOf(k)]?.[FRESH_OFFSET], 1e-6), String(k)).toBe(true);
  });

  it('inter and wet never move (R31, R57: deferred by profile; no slick parent): stated +5 % and +9 %, they keep their declared defaults', () => {
    const declared = tyreValues();
    const out = estimateOver(e(), exact({ offsets: { ...OFFSET, [CODE.inter]: 0.05, [CODE.wet]: 0.09 } }));
    for (const p of [INTER, WET]) {
      const v = out[p]?.[FRESH_OFFSET];
      if (v === undefined) continue;
      expect(num(v), p).toBe(num(declared[p]?.[FRESH_OFFSET]));
      expect(v.total, p).toBe(declared[p]?.[FRESH_OFFSET]?.total);
    }
  });

  it('sets realism hides teach nothing, never read around (C8): a session with every set hidden changes no estimate', () => {
    const base = exact();
    const a = estimateOver(e(), base);
    const b = estimateOver(e(), [...base, ...exact({ hidden: true }).map((s, i) => ({ ...s, ref: { sessionUid: `hidden-${i}`, weekendId: `w-hidden-${i}` } }) as DeepReadonly<SessionSlice>)]);
    for (const k of [CODE.C2, CODE.C4, CODE.C5]) expect(closeTo(b[tyreOf(k)]?.[FRESH_OFFSET], a[tyreOf(k)]?.[FRESH_OFFSET]), String(k)).toBe(true);
  });

  it('no lap rule applies (R23: stated without a lap): a session in rain states the same offsets as a dry one', () => {
    const dry = estimateOver(e(), exact());
    const wet = estimateOver(e(), exact({ rain: true }));
    for (const k of [CODE.C2, CODE.C4, CODE.C5]) expect(closeTo(wet[tyreOf(k)]?.[FRESH_OFFSET], dry[tyreOf(k)]?.[FRESH_OFFSET]), String(k)).toBe(true);
  });

  it('practice, qualifying and race teach it (teaches)', () => {
    const prior = num(tyreValues()[tyreOf(CODE.C4)]?.[FRESH_OFFSET]);
    for (const kind of ['practice', 'qualifying', 'race'] as const) {
      const out = estimateOver(e(), exact({ kind }));
      expect(Math.abs(num(out[tyreOf(CODE.C4)]?.[FRESH_OFFSET]) - prior), kind).toBeGreaterThan(0.004);
    }
  });
});

describe('loss-curve: the game’s stated loss against wear %, a table per compound (R80, research 27 §1’s stated loss)', () => {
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
      const planted = curveOf(code);
      got.forEach((y, i) => expect(Math.abs(y / (planted[i] as number) - 1), `${code} at ${KNOTS[i]} %`).toBeLessThan(0.03));
      const at = (k: number): number => (k === 0 ? 0 : (got[KNOTS.indexOf(k as (typeof KNOTS)[number])] as number));
      const slope = (a: number, b: number): number => (at(b) - at(a)) / (b - a);
      expect(slope(6, 12), String(code)).toBeGreaterThan(2 * slope(0, 6));
      expect(slope(12, 30), String(code)).toBeLessThan(slope(6, 12));
    }
  });

  it('only the fitted set against a new set of its own compound counts: new sets of other compounds move no knot', () => {
    const a = estimateOver(e(), exact());
    const b = estimateOver(e(), exact({ othersMs: -777 }));
    for (const code of [CODE.C3, CODE.C4]) for (const k of CURVE_KEYS) expect(closeTo(b[tyreOf(code)]?.[k], a[tyreOf(code)]?.[k]), `${code} ${k}`).toBe(true);
  });

  it('sets realism hides teach nothing (C8)', () => {
    const base = exact();
    const a = estimateOver(e(), base);
    const hidden = exact({ hidden: true }).map((s, i) => ({ ...s, ref: { sessionUid: `hidden-${i}`, weekendId: `w-hidden-${i}` } }) as DeepReadonly<SessionSlice>);
    const b = estimateOver(e(), [...base, ...hidden]);
    for (const code of [CODE.C3, CODE.C4]) for (const k of CURVE_KEYS) expect(closeTo(b[tyreOf(code)]?.[k], a[tyreOf(code)]?.[k]), `${code} ${k}`).toBe(true);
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
      for (const k of CURVE_KEYS) {
        const v = out[p]?.[k];
        if (v === undefined) continue;
        expect(num(v), `${p} ${k}`).toBe(num(declared[p]?.[k]));
      }
    }
  });
});

describe('loss-scale: the measured over the stated tyre loss, cars on different set ages in the same laps (R80, R38; research 27’s method)', () => {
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

  it("the stated loss is the learned curve's (reads loss-curve): halving the read curve doubles the data-only scale", () => {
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

  it('warm-up windows, in-laps and out-laps teach nothing (warmupWindow, cleanLap): 5 s more on each of them moves no scale', () => {
    const a = estimateOver(e(), races(61, 4));
    // a set's laps 1 and 2 (set age 0 and 1) and the stop's in-lap and out-lap: laps 1, 2, pitLap, pitLap + 1, pitLap + 2
    const disturbed = races(61, 4, { extra: (car, l) => (l <= 2 || (l >= 8 + car && l <= 8 + car + 2) ? 5000 : 0) });
    same(a, estimateOver(e(), disturbed));
  });

  it('neutralised laps teach nothing (shared/neutralised.ts via cleanLap): laps 14–16 under SC, 20 s slower, move no scale', () => {
    const a = estimateOver(e(), races(71, 4));
    const sc = races(71, 4, { scShare: (_, l) => (l >= 14 && l <= 16 ? 1 : 0), extra: (_, l) => (l >= 14 && l <= 16 ? 20_000 : 0) });
    same(a, estimateOver(e(), sc));
  });

  it('invalid laps teach nothing (cleanLap)', () => {
    const a = estimateOver(e(), races(73, 4));
    const invalid = races(73, 4, { invalid: (car, l) => car === 3 && l > 20, extra: (car, l) => (car === 3 && l > 20 ? 4000 : 0) });
    same(a, estimateOver(e(), invalid));
  });

  it("AI-driven laps only (R80: a person's laps teach it only in the human stage, never here): a person's laps 3 s slower on worn sets move no scale", () => {
    const seats: Seat[] = [...aiSeats(9), { human: 'driver:person:p1', car: 'car:4' }];
    const a = estimateOver(e(), races(81, 4, { seats }));
    const b = estimateOver(e(), races(81, 4, { seats, extra: (car, l) => (car === 9 ? 100 * l : 0) }));
    same(a, b);
  });

  it('a wet session teaches nothing (dryLap): a race in rain changes no scale', () => {
    const base = races(91, 4);
    const a = estimateOver(e(), base);
    const wet = races(92, 2, { rain: true, scale: () => 3 });
    same(a, estimateOver(e(), [...base, ...wet]));
  });

  it('a qualifying teaches nothing (teaches: practice, race)', () => {
    const base = races(93, 4);
    const a = estimateOver(e(), base);
    same(a, estimateOver(e(), [...base, ...races(94, 1, { kind: 'qualifying', scale: () => 3 })]));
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
    const pop = estimateOver(e(), races(97, 4))['tyre:population']?.[LOSS_SCALE];
    expect(pop).toBeDefined();
    // tyre:16 (C5) is named by the soft allocation but never run in these races
    expect(num(out[tyreOf(CODE.C5)]?.[LOSS_SCALE])).toBeCloseTo(num(pop), 9);
  });
});
