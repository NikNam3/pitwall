// E13 (race model Plan 2; math §2.2, §3.2, §7; R31, R44, R57, R61, R62, R68; C8, C31, C62a, C86): `wear-terms`'
// estimators. The SC and VSC wear factors (`wear-terms.neutralised.sc|vsc`, kind 1, a field term per actual compound,
// levels in logs) are each a session's wear on its SC or VSC laps against the green prediction (the read
// `wear-factors.*` values), linear in logs per session and pooled through `perSessionPooled`; drying and heat stay
// deferred (R31, R57). Every estimator passes `checkEstimator` (C86, M8's observe properties included); the row's own
// tests pin which laps teach and against what.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { EntryKey, ParentRef, ProfileKind } from '@pitwall/domain';
import type { Estimator, ProfileValues } from '@pitwall/engine/readers';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/index.ts';
import { WEAR_TERMS_ESTIMATORS } from '../../src/wear-terms/estimators.ts';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import {
  CTX,
  DRYING,
  FIELD,
  HEAT,
  IDS,
  LAP_MS,
  LAP_NOISE,
  PERSON,
  SC,
  VSC,
  WEAR_FACTOR_ESTIMATORS,
  aiDriverOf,
  catalogueKeys,
  declaredValues,
  lookup,
  noDataSlice,
  normalOf,
  observed,
  pick,
  raceSlice,
  simulateNeutralised,
  withFactors,
  withValues,
  type CarSpec,
  type Factors,
  type Period,
} from './support.ts';

const ROWS = [
  { id: IDS.sc, key: SC, kind: 'SC' as const, other: VSC },
  { id: IDS.vsc, key: VSC, kind: 'VSC' as const, other: SC },
] as const;

/** `FIELD` with each car's neutralised laps wearing `ratio` × its green prediction. */
const fieldAt = (ratio: number, cars: readonly CarSpec[] = FIELD): CarSpec[] => cars.map((c) => ({ ...c, ratio: () => ratio }));

/** Arbitrary sessions as `measure` makes them: races and practices, up to two SC or VSC periods, cars on 17 or 18, some hidden or human. */
const genOf = (e: Estimator<unknown>): fc.Arbitrary<unknown> => {
  let n = 0;
  return fc
    .record({
      kind: fc.constantFrom('race' as const, 'race' as const, 'practice' as const),
      laps: fc.integer({ min: 0, max: 14 }),
      weekend: fc.constantFrom('w1', 'w2', 'w3'),
      rain: fc.boolean(),
      cars: fc.array(
        fc.record({ code: fc.constantFrom(17, 18), ratio: fc.double({ min: 0.1, max: 1.2, noNaN: true }), hidden: fc.boolean(), human: fc.boolean() }),
        { minLength: 1, maxLength: 4 },
      ),
      periods: fc.array(fc.record({ kind: fc.constantFrom('SC' as const, 'VSC' as const), laps: fc.integer({ min: 1, max: 3 }), share: fc.constantFrom(1, 1, 0.5, 0.01) }), { maxLength: 2 }),
    })
    .map((r) => {
      const periods: Period[] = r.periods.map((p, i) => ({ ...p, fromLap: i * 5 + 2 }));
      const cars: CarSpec[] = r.cars.map((c, slot) => ({ slot, code: c.code, hidden: c.hidden, role: c.human ? 'human' : 'ai', ratio: () => c.ratio }));
      return e.measure(raceSlice({ uid: `g${n++}`, weekend: r.weekend, laps: Math.max(r.laps, 5 * periods.length + 1), cars, periods, kind: r.kind, rain: r.rain }), CTX);
    });
};

describe('wear-terms estimators: the declaration (P0 catalogue, entry-keys §3, design §8)', () => {
  it("holds exactly the row's two estimators, SC and VSC split (F8: one estimator per condition); drying and heat have none (R31)", () => {
    expect([...(WEAR_TERMS_ESTIMATORS ?? [])].map((e) => e.id).sort()).toEqual(Object.values(IDS).sort());
    for (const e of WEAR_TERMS_ESTIMATORS) {
      expect(e.entries).not.toContain(DRYING);
      expect(e.entries).not.toContain(HEAT);
      expect(e.blockBecause).toBeUndefined();
    }
  });

  for (const row of ROWS) {
    it(`${row.id}: entries as the catalogue's, quick, version 1, unit wear-terms, reads every wear-factors estimator, no levelReads`, () => {
      const e = pick(WEAR_TERMS_ESTIMATORS, row.id);
      const catalogue = catalogueKeys(row.id);
      expect(e.unit).toBe('wear-terms');
      expect(e.kind).toBe('quick');
      expect(e.version).toBe(1);
      expect(e.isolatedBy.length).toBeGreaterThan(0);
      for (const id of WEAR_FACTOR_ESTIMATORS) expect(e.reads).toContain(id);
      for (const id of e.reads) expect(id.startsWith('wear-factors.')).toBe(true);
      expect(e.levelReads ?? []).toEqual([]);
      expect(e.entries).toContain(row.key);
      expect(e.entries).not.toContain(row.other);
      for (const k of e.entries) expect(catalogue).toContain(k);
      for (const k of catalogue.filter((c) => !c.includes('#'))) expect(e.entries).toContain(k);
    });

    it(`${row.id}: parents exactly entry-keys §3 (a slick toward the tyre population's same key; inter and wet roots; their τs toward the population's)`, () => {
      const e = pick(WEAR_TERMS_ESTIMATORS, row.id);
      const pop = (key: EntryKey): ParentRef => ({ profile: 'tyre:population', key });
      const expected: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> = {};
      for (const d of ALL_ENTRIES.filter((x) => x.estimator === row.id && !x.key.includes('#'))) {
        if (d.scope !== 'each') expected[d.key] = { tyrePopulation: null };
        else if (d.key === row.key) expected[d.key] = { slick: pop(d.key), inter: null, wet: null, tyrePopulation: null };
        else expected[d.key] = { slick: pop(d.key), inter: pop(d.key), wet: pop(d.key), tyrePopulation: null };
      }
      expect(e.parents).toEqual(expected);
    });

    it(`${row.id}: declares estimateGroup (R68: ${row.key} is per race-length setting)`, () => {
      expect(typeof pick(WEAR_TERMS_ESTIMATORS, row.id).estimateGroup).toBe('function');
    });
  }
});

describe('wear-terms estimators: checkEstimator (C86; M8 observe properties)', () => {
  for (const row of ROWS) {
    it(`${row.id} passes checkEstimator, recovering planted ${row.key} per compound and each race's session value`, () => {
      const e = pick(WEAR_TERMS_ESTIMATORS, row.id);
      checkEstimator(e, {
        gen: genOf(e),
        simulate: simulateNeutralised(row.key, row.kind),
        // a compound: a green race on it; the population (no session is on it): no data at all
        noData: (profile) => (profile === 'tyre:population' ? e.empty : e.measure(noDataSlice(profile), CTX)),
        values: declaredValues(),
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
      });
    }, 600_000);
  }
});

/** The read factors the laps were built at (tyre factor 1; supervisor port, E13 request 1: the declared wear-factors.tyre is 0.64). */
const FACTOR_1 = withFactors(declaredValues(), { tyre: { 17: 1, 18: 1 }, corr: {}, driver: {} });

describe('wear-terms estimators: which laps teach (lap-classes, shared/neutralised.ts, dryLap; R31, C8)', () => {
  for (const row of ROWS) {
    const E = () => pick(WEAR_TERMS_ESTIMATORS, row.id);
    const whole: Period = { kind: row.kind, fromLap: 6, laps: 3 };

    it(`${row.kind}: a race whose ${row.kind} laps wear 0.4 × the green prediction observes 0.4 on each compound, in the entry's unit (a factor; review F2)`, () => {
      const slice = raceSlice({ uid: 'r1', laps: 15, cars: fieldAt(0.4), periods: [whole] });
      for (const tyre of ['tyre:17', 'tyre:18']) expect(normalOf(observed(E(), [slice], tyre, row.key, FACTOR_1)).value).toBeCloseTo(0.4, 6);
    });

    it(`${row.kind}: < 2 s neutralised is green: a lap with a 1.5 s ${row.kind} sliver teaches no ${row.kind} value`, () => {
      const sliver: Period = { kind: row.kind, fromLap: 6, laps: 3, share: 1500 / LAP_MS };
      const alone = raceSlice({ uid: 's1', laps: 15, cars: fieldAt(0.4), periods: [sliver] });
      expect(observed(E(), [alone], 'tyre:18', row.key)).toBeUndefined();
      // beside whole laps: the sliver laps change nothing
      const withWhole = raceSlice({ uid: 's2', laps: 15, cars: fieldAt(0.4), periods: [whole, { ...sliver, fromLap: 11 }] });
      const wholeOnly = raceSlice({ uid: 's3', laps: 15, cars: fieldAt(0.4), periods: [whole] });
      expect(normalOf(observed(E(), [withWhole], 'tyre:18', row.key))).toEqual(normalOf(observed(E(), [wholeOnly], 'tyre:18', row.key)));
    });

    it(`${row.kind}: a lap with 2.5 s of ${row.kind} is neutralised (lap-classes' 2 s rule): it teaches a ${row.kind} value`, () => {
      const slice = raceSlice({ uid: 'p1', laps: 15, cars: fieldAt(0.4), periods: [{ kind: row.kind, fromLap: 6, laps: 3, share: 2500 / LAP_MS }] });
      expect(observed(E(), [slice], 'tyre:18', row.key)).toBeDefined();
    });

    it(`${row.kind}: never teaches the other kind's factor; a race without any period teaches none`, () => {
      const other: Period = { kind: row.kind === 'SC' ? 'VSC' : 'SC', fromLap: 6, laps: 3 };
      expect(observed(E(), [raceSlice({ uid: 'o1', laps: 15, cars: fieldAt(0.4), periods: [other] })], 'tyre:18', row.key)).toBeUndefined();
      expect(observed(E(), [raceSlice({ uid: 'o2', laps: 15, cars: fieldAt(0.4) })], 'tyre:18', row.key)).toBeUndefined();
    });

    it(`${row.kind}: a practice or qualifying teaches nothing (teaches: race)`, () => {
      for (const kind of ['practice', 'qualifying'] as const) {
        const slice = raceSlice({ uid: `k-${kind}`, laps: 15, cars: fieldAt(0.4), periods: [whole], kind });
        expect(observed(E(), [slice], 'tyre:18', row.key)).toBeUndefined();
      }
    });

    it(`${row.kind}: a wet lap teaches no slick value (dryLap: rain in the weather list)`, () => {
      const slice = raceSlice({ uid: 'w1', laps: 15, cars: fieldAt(0.4), periods: [whole], rain: true });
      expect(observed(E(), [slice], 'tyre:18', row.key)).toBeUndefined();
    });

    it(`${row.kind}: the wear is the mean of the four corners: a car's laps observe the ratio of their mean wear`, () => {
      // the neutralised laps' corners wear 2, 0.4, 0.7 and 0.9 × their mean (support's NEUTRALISED_CORNERS): any one
      // corner (the worst: 0.8) against the green prediction misses 0.4; only their mean recovers it
      const slice = raceSlice({ uid: 'm1', laps: 15, cars: fieldAt(0.4), periods: [whole] });
      expect(normalOf(observed(E(), [slice], 'tyre:17', row.key, FACTOR_1)).value).toBeCloseTo(0.4, 6);
    });

    it(`${row.kind}: a car whose wear realism hides is skipped, never read around (C8)`, () => {
      const hidden = raceSlice({ uid: 'h1', laps: 15, cars: [...fieldAt(0.4), { slot: 6, code: 18, hidden: true, ratio: () => 1.2 }], periods: [whole] });
      const without = raceSlice({ uid: 'h2', laps: 15, cars: fieldAt(0.4), periods: [whole] });
      expect(normalOf(observed(E(), [hidden], 'tyre:18', row.key))).toEqual(normalOf(observed(E(), [without], 'tyre:18', row.key)));
      // only hidden cars: nothing to observe
      expect(observed(E(), [raceSlice({ uid: 'h3', laps: 15, cars: [{ slot: 0, code: 18, hidden: true }], periods: [whole] })], 'tyre:18', row.key)).toBeUndefined();
    });

    it(`${row.kind}: inter and wet teach nothing (isDeferred by profile: tyre:7, tyre:8 never move, R31, R57)`, () => {
      const cars: CarSpec[] = [0, 1, 2].map((slot) => ({ slot, code: slot === 2 ? 8 : 7, ratio: () => 0.4 }));
      const slice = raceSlice({ uid: 'i1', laps: 15, cars, periods: [whole] });
      expect(observed(E(), [slice], 'tyre:7', row.key)).toBeUndefined();
      expect(observed(E(), [slice], 'tyre:8', row.key)).toBeUndefined();
      const values = declaredValues();
      const out = E().estimate(E().measure(slice, CTX), lookup(values), lookup(values), CTX);
      for (const tyre of ['tyre:7', 'tyre:8']) {
        const v = out[tyre]?.[row.key];
        if (v !== undefined) expect(v.value).toEqual(values[tyre]?.[row.key]?.value);
      }
    });
  }
});

describe('wear-terms estimators: against the green prediction (math §2.2; reads wear-factors.*, R44)', () => {
  for (const row of ROWS) {
    const E = () => pick(WEAR_TERMS_ESTIMATORS, row.id);
    const whole: Period = { kind: row.kind, fromLap: 6, laps: 3 };
    const f: Factors = { tyre: { 17: 0.6, 18: 0.7 }, corr: { 17: 1.05, 18: 0.95 }, driver: { 0: 1.02, 1: 0.98, 2: 1, 3: 1.04, 4: 0.96, 5: 1 } };

    it(`${row.kind}: with the read factors planted, a field wearing 0.4 × its green prediction observes 0.4`, () => {
      const slice = raceSlice({ uid: 'f1', laps: 15, cars: fieldAt(0.4), periods: [whole], factors: f });
      const values = withFactors(declaredValues(), f);
      for (const tyre of ['tyre:17', 'tyre:18']) expect(normalOf(observed(E(), [slice], tyre, row.key, values)).value).toBeCloseTo(0.4, 6);
    });

    it(`${row.kind}: a read tyre factor twice as large halves the observation (the prediction moves, the data does not)`, () => {
      const slice = raceSlice({ uid: 'f2', laps: 15, cars: fieldAt(0.4), periods: [whole], factors: f });
      const at = withFactors(declaredValues(), f);
      const doubled = withValues(at, 'wear-factors.tyre', { 'tyre:18': 1.4 });
      const base = normalOf(observed(E(), [slice], 'tyre:18', row.key, at)).value;
      expect(normalOf(observed(E(), [slice], 'tyre:18', row.key, doubled)).value / base).toBeCloseTo(0.5, 6);
    });

    it(`${row.kind}: each lap is against its own driver's factor: one driver's wider factor moves its own laps only`, () => {
      // car 0 alone on compound 18: its driver factor halved doubles the observation of 18; 17's stays
      const cars = fieldAt(0.4, [{ slot: 0, code: 18 }, { slot: 1, code: 17 }]);
      const slice = raceSlice({ uid: 'f3', laps: 15, cars, periods: [whole], factors: f });
      const at = withFactors(declaredValues(), f);
      const moved = withValues(at, 'wear-factors.driver', { [aiDriverOf(0)]: 0.51 });
      expect(normalOf(observed(E(), [slice], 'tyre:18', row.key, moved)).value / normalOf(observed(E(), [slice], 'tyre:18', row.key, at)).value).toBeCloseTo(1.02 / 0.51, 6);
      expect(normalOf(observed(E(), [slice], 'tyre:17', row.key, moved))).toEqual(normalOf(observed(E(), [slice], 'tyre:17', row.key, at)));
    });

    it(`${row.kind}: observe reports its sensitivity to the read tyre factor (math §8.1)`, () => {
      const slice = raceSlice({ uid: 'f4', laps: 15, cars: fieldAt(0.4), periods: [whole], factors: f });
      const o = observed(E(), [slice], 'tyre:18', row.key, withFactors(declaredValues(), f));
      const sens = Object.entries(o?.sensitivities ?? {}).filter(([r]) => r.startsWith('tyre:18|wear-factors.tyre'));
      expect(sens.length).toBeGreaterThan(0);
      for (const [, s] of sens) expect(s).toBeLessThan(0);
    });

    it(`${row.kind}: a wider learned lap noise gives a wider observation (${LAP_NOISE}; batch-5 ruling: a noise is a learned entry)`, () => {
      const slice = raceSlice({ uid: 'n1', laps: 15, cars: fieldAt(0.4), periods: [whole] });
      const narrow = normalOf(observed(E(), [slice], 'tyre:18', row.key, declaredValues(undefined, 0.03)));
      const wide = normalOf(observed(E(), [slice], 'tyre:18', row.key, declaredValues(undefined, 0.12)));
      expect(wide.value).toBeCloseTo(narrow.value, 9);
      expect(wide.variance).toBeGreaterThan(narrow.variance);
    });
  }
});

describe('wear-terms estimators: the cut (R44, R60: a person never moves a shared value)', () => {
  for (const row of ROWS) {
    it(`${row.kind}: a person's ${row.kind} wear moves no tyre value in learning`, () => {
      const e = pick(WEAR_TERMS_ESTIMATORS, row.id);
      const whole: Period = { kind: row.kind, fromLap: 6, laps: 3 };
      const ai = raceSlice({ uid: 'c1', laps: 15, cars: fieldAt(0.4), periods: [whole] });
      const person: CarSpec = { slot: 6, code: 18, role: 'human', ratio: () => 1.2 };
      const mixed = raceSlice({ uid: 'c1', laps: 15, cars: [...fieldAt(0.4), person], periods: [whole] });
      const values: ProfileValues = declaredValues();
      const of = (slice: typeof ai) => e.estimate(e.measure(slice, CTX), lookup(values), lookup(values), CTX);
      const a = of(ai);
      const m = of(mixed);
      for (const tyre of ['tyre:17', 'tyre:18', 'tyre:population']) expect(m[tyre]?.[row.key]).toEqual(a[tyre]?.[row.key]);
      expect(PERSON.startsWith('driver:person:')).toBe(true);
    });
  }
});

describe('wear-terms estimators: drying and heat stay deferred (R31, R57)', () => {
  it('no estimate holds a drying or heat value, so neither ever moves', () => {
    const values = declaredValues();
    for (const e of WEAR_TERMS_ESTIMATORS) {
      const slice = raceSlice({ uid: 'd1', laps: 15, cars: fieldAt(0.4), periods: [{ kind: 'SC', fromLap: 4, laps: 2 }, { kind: 'VSC', fromLap: 9, laps: 2 }] });
      const out = e.estimate(e.measure(slice, CTX), lookup(values), lookup(values), CTX);
      for (const byKey of Object.values(out)) for (const key of Object.keys(byKey)) expect(key.startsWith(DRYING) || key.startsWith(HEAT)).toBe(false);
      const obs = e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
      for (const r of Object.keys(obs)) expect(r.includes(DRYING) || r.includes(HEAT)).toBe(false);
    }
  });
});
