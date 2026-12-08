// E15 (race model Plan 2; math §2.6, §3.2, §8.2; R43, R61, R62, R68; C18, C31, C62a, C86): `race-hazard`'s four
// estimators. The SC and VSC hazards count each period's start over the race's laps (levels on the log-rate through
// `rateLevel`); their durations are each period's laps, robust per session and pooled through `perSessionPooled`.
// Every estimator passes `checkEstimator` (C86, M8's observe properties included); the row's own tests pin what a
// period is and what a session teaches.
import fc from 'fast-check';
import { ZERO_POINTS, ALL_ENTRIES } from '../../src/index.ts';
import { describe, expect, it } from 'vitest';
import type { Estimator, Observation, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import type { EntryKey, ParentRef, ProfileId, ProfileKind } from '@pitwall/domain';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import { RACE_HAZARD_ESTIMATORS } from '../../src/race-hazard/estimators.ts';
import {
  CTX,
  IDS,
  SC,
  SC_LAPS,
  SC_NOISE,
  SIM_TRACKS,
  VSC,
  VSC_LAPS,
  VSC_NOISE,
  catalogueKeys,
  declaredValues,
  framesOf,
  noDataSlice,
  normal,
  periodSpan,
  pick,
  poisson,
  raceSlice,
  ref,
  simulateDuration,
  simulateRate,
  simulateScatter,
  withValues,
  type Period,
} from './estimator-support.ts';
import { createRng } from '../../../engine/src/util/rng.ts';
import { neutralisation } from '../../../../test-support/builders/index.ts';

const VALUES = declaredValues(SIM_TRACKS);
const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The observation of `profile`'s `key` in `observe(measure(slice))`, if any, `read` over `values` (default: the declared ones). */
const observed = (
  e: Estimator<unknown>,
  slices: Parameters<Estimator<unknown>['measure']>[0][],
  profile: ProfileId,
  key: EntryKey,
  read: ProfileValues = declaredValues([profile]),
): Observation | undefined => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  const values = e.observe(s, lookup(read), CTX).values;
  const r = ref(profile, key);
  return Object.hasOwn(values, r) ? values[r] : undefined;
};

/** A count observation's events and exposure (absent: none). */
const countsOf = (o: Observation | undefined): { events: number; exposure: number } => {
  if (o === undefined) return { events: 0, exposure: 0 };
  if (o.kind !== 'counts') throw new Error(`a count entry observed as ${o.kind}`);
  return { events: o.events, exposure: o.exposure };
};

/** Arbitrary sessions as `measure` makes them: races and practices on two tracks, up to three SC or VSC periods, confirmed or not. */
const genOf = (e: Estimator<unknown>): fc.Arbitrary<unknown> => {
  let n = 0;
  return fc
    .record({
      track: fc.constantFrom('track:1', 'track:2'),
      kind: fc.constantFrom('race' as const, 'race' as const, 'practice' as const),
      laps: fc.integer({ min: 0, max: 30 }),
      weekend: fc.constantFrom('w1', 'w2', 'w3'),
      periods: fc.array(fc.record({ kind: fc.constantFrom('SC' as const, 'VSC' as const), laps: fc.integer({ min: 1, max: 4 }), confirmed: fc.boolean() }), { maxLength: 3 }),
    })
    .map((r) => {
      const periods: Period[] = r.periods.map((p, i) => ({ ...p, fromLap: i * 6 + 1 }));
      const laps = Math.max(r.laps, 6 * periods.length);
      return e.measure(raceSlice({ uid: `g${n++}`, weekend: r.weekend, track: r.track, laps, periods, kind: r.kind }), CTX);
    });
};

// Q4 A: each duration estimator reads its scatter's estimator (its robust family's noise scale); the rest read nothing
const ROWS = [
  { id: IDS.sc, key: SC, simulate: simulateRate(SC, 'SC'), perSetting: true, reads: [] },
  { id: IDS.vsc, key: VSC, simulate: simulateRate(VSC, 'VSC'), perSetting: true, reads: [] },
  { id: IDS.scLaps, key: SC_LAPS, simulate: simulateDuration(SC_LAPS, SC_NOISE, 'SC'), perSetting: false, reads: [IDS.scNoise] },
  { id: IDS.vscLaps, key: VSC_LAPS, simulate: simulateDuration(VSC_LAPS, VSC_NOISE, 'VSC'), perSetting: false, reads: [IDS.vscNoise] },
  { id: IDS.scNoise, key: SC_NOISE, simulate: simulateScatter(SC_NOISE, 'SC'), perSetting: false, reads: [] },
  { id: IDS.vscNoise, key: VSC_NOISE, simulate: simulateScatter(VSC_NOISE, 'VSC'), perSetting: false, reads: [] },
] as const;

describe('race-hazard estimators: the declaration (P0 catalogue, entry-keys §3, design §8)', () => {
  it('holds exactly the six estimators of the row and Q4 A (the two scatters) and R83’s four (run5 revision §2.2: `pace.test.ts`)', () => {
    const r83 = ['race-hazard.sc-pace', 'race-hazard.sc-delta', 'race-hazard.sc-queue', 'race-hazard.vsc-pace'];
    expect([...(RACE_HAZARD_ESTIMATORS ?? [])].map((e) => e.id).sort()).toEqual([...Object.values(IDS), ...r83].sort());
  });

  for (const row of ROWS) {
    it(`${row.id}: entries as the catalogue's, quick, version 1, unit race-hazard, reads ${row.reads.length === 0 ? 'none' : row.reads.join(', ')}, no levelReads`, () => {
      const e = pick(RACE_HAZARD_ESTIMATORS, row.id);
      const catalogue = catalogueKeys(row.id);
      expect(e.unit).toBe('race-hazard');
      expect(e.kind).toBe('quick');
      expect(e.version).toBe(1);
      expect(e.isolatedBy.length).toBeGreaterThan(0);
      expect([...e.reads]).toEqual([...row.reads]);
      expect(e.levelReads ?? []).toEqual([]);
      expect(e.entries).toContain(row.key);
      for (const k of e.entries) expect(catalogue).toContain(k);
      for (const k of catalogue.filter((c) => !c.includes('#'))) expect(e.entries).toContain(k);
    });

    it(`${row.id}: parents exactly entry-keys §3 (each track toward the track population's same key; the population a root)`, () => {
      const e = pick(RACE_HAZARD_ESTIMATORS, row.id);
      const expected: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> = {};
      for (const d of ALL_ENTRIES.filter((x) => x.estimator === row.id && !x.key.includes('#'))) {
        expected[d.key] = d.scope === 'each' ? { track: { profile: 'track:population', key: d.key }, trackPopulation: null } : { trackPopulation: null };
      }
      expect(e.parents).toEqual(expected);
    });
  }

  it('the per-setting hazards declare estimateGroup (R68); the durations, with no per-setting entry, need none', () => {
    expect(typeof pick(RACE_HAZARD_ESTIMATORS, IDS.sc).estimateGroup).toBe('function');
    expect(typeof pick(RACE_HAZARD_ESTIMATORS, IDS.vsc).estimateGroup).toBe('function');
  });
});

describe('race-hazard estimators: checkEstimator (C86; M8 observe properties)', () => {
  for (const row of ROWS) {
    it(`${row.id} passes checkEstimator, recovering planted ${row.key} per track${row.perSetting ? ' and each race’s session rate' : ''}`, () => {
      const e = pick(RACE_HAZARD_ESTIMATORS, row.id);
      checkEstimator(e, {
        gen: genOf(e),
        simulate: row.simulate,
        // a track: a race on it with no lap run; the population (no session is on it): no data at all
        noData: (profile) => (profile === 'track:population' ? e.empty : e.measure(noDataSlice(profile), CTX)),
        values: VALUES,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
      });
    }, 600_000);
  }
});

describe('race-hazard estimators: what a period is (C18, C26; shared/neutralised.ts)', () => {
  const SCE = () => pick(RACE_HAZARD_ESTIMATORS, IDS.sc);
  const VSCE = () => pick(RACE_HAZARD_ESTIMATORS, IDS.vsc);

  it('counts each SC start over the race laps: two SCs in a 30-lap race are 2 events over 30 laps', () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, periods: [{ kind: 'SC', fromLap: 5, laps: 3 }, { kind: 'SC', fromLap: 20, laps: 2 }] });
    expect(countsOf(observed(SCE(), [slice], 'track:3', SC))).toEqual({ events: 2, exposure: 30 });
    expect(countsOf(observed(VSCE(), [slice], 'track:3', VSC))).toEqual({ events: 0, exposure: 30 });
  });

  it('a VSC turning into an SC counts one of each', () => {
    // the VSC over laps 5–6 closes on the frame the SC opens (neutralised → neutralised), the SC runs to lap 9
    const vsc = framesOf({ fromLap: 5, laps: 2 });
    const sc = { startFrame: vsc.endFrame, endFrame: framesOf({ fromLap: 7, laps: 3 }).endFrame };
    const spans = [periodSpan('VSC', vsc.startFrame, vsc.endFrame, 0), periodSpan('SC', sc.startFrame, sc.endFrame, 1)];
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, spans });
    expect(countsOf(observed(SCE(), [slice], 'track:3', SC))).toEqual({ events: 1, exposure: 30 });
    expect(countsOf(observed(VSCE(), [slice], 'track:3', VSC))).toEqual({ events: 1, exposure: 30 });
  });

  it('an SC never confirmed is no SC (C18)', () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, periods: [{ kind: 'SC', fromLap: 5, laps: 2, confirmed: false }] });
    expect(countsOf(observed(SCE(), [slice], 'track:3', SC)).events).toBe(0);
    expect(observed(pick(RACE_HAZARD_ESTIMATORS, IDS.scLaps), [slice], 'track:3', SC_LAPS)).toBeUndefined();
  });

  it('a red flag is neither an SC nor a VSC', () => {
    const red = neutralisation({ kind: 'red', start: 900 * 401, end: 900 * 699, startFrame: 401, endFrame: 699 });
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, spans: [red] });
    expect(countsOf(observed(SCE(), [slice], 'track:3', SC)).events).toBe(0);
    expect(countsOf(observed(VSCE(), [slice], 'track:3', VSC)).events).toBe(0);
  });

  it('a practice or qualifying teaches no hazard and no duration (teaches: race)', () => {
    for (const kind of ['practice', 'qualifying'] as const) {
      const slice = raceSlice({ uid: `p-${kind}`, track: 'track:3', laps: 20, kind });
      expect(countsOf(observed(SCE(), [slice], 'track:3', SC))).toEqual({ events: 0, exposure: 0 });
      expect(countsOf(observed(VSCE(), [slice], 'track:3', VSC))).toEqual({ events: 0, exposure: 0 });
      expect(observed(pick(RACE_HAZARD_ESTIMATORS, IDS.scLaps), [slice], 'track:3', SC_LAPS)).toBeUndefined();
    }
  });

  it("a 3-lap SC observes 3 laps of SC duration, a 2-lap VSC 2 laps of VSC duration, in the entry's unit (review F2)", () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, periods: [{ kind: 'SC', fromLap: 5, laps: 3 }, { kind: 'VSC', fromLap: 20, laps: 2 }] });
    const sc = observed(pick(RACE_HAZARD_ESTIMATORS, IDS.scLaps), [slice], 'track:3', SC_LAPS);
    const vsc = observed(pick(RACE_HAZARD_ESTIMATORS, IDS.vscLaps), [slice], 'track:3', VSC_LAPS);
    expect(sc?.kind).toBe('normal');
    expect(vsc?.kind).toBe('normal');
    expect(sc?.kind === 'normal' ? sc.value : Number.NaN).toBeCloseTo(3, 1);
    expect(vsc?.kind === 'normal' ? vsc.value : Number.NaN).toBeCloseTo(2, 1);
  });

  it('a race without a period observes no duration', () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30 });
    expect(observed(pick(RACE_HAZARD_ESTIMATORS, IDS.scLaps), [slice], 'track:3', SC_LAPS)).toBeUndefined();
    expect(observed(pick(RACE_HAZARD_ESTIMATORS, IDS.vscLaps), [slice], 'track:3', VSC_LAPS)).toBeUndefined();
  });
});

describe("race-hazard estimators: a duration's noise scale is the read scatter (Q4 A; robust family, R62)", () => {
  const SCL = () => pick(RACE_HAZARD_ESTIMATORS, IDS.scLaps);
  const VSCL = () => pick(RACE_HAZARD_ESTIMATORS, IDS.vscLaps);
  /** track:3's declared values with its scatter `noise` of `key`. */
  const readWith = (key: EntryKey, noise: number): ProfileValues => withValues(declaredValues(['track:3']), key, { 'track:3': noise });
  const normalOf = (o: Observation | undefined): { value: number; variance: number } => {
    if (o === undefined || o.kind !== 'normal') throw new Error(`a duration observed as ${o?.kind ?? 'nothing'}`);
    return { value: o.value, variance: o.variance };
  };

  it("two agreeing 3-lap SCs observe 3 laps with variance noise² / 2 at the read scatter's scale", () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, periods: [{ kind: 'SC', fromLap: 5, laps: 3 }, { kind: 'SC', fromLap: 20, laps: 3 }] });
    for (const noise of [0.5, 1, 2]) {
      const o = normalOf(observed(SCL(), [slice], 'track:3', SC_LAPS, readWith(SC_NOISE, noise)));
      expect(o.value).toBeCloseTo(3, 6);
      expect(o.variance / (noise * noise / 2)).toBeCloseTo(1, 6);
    }
  });

  it('a VSC duration reads the VSC scatter, never the SC one', () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, periods: [{ kind: 'VSC', fromLap: 5, laps: 2 }] });
    const base = normalOf(observed(VSCL(), [slice], 'track:3', VSC_LAPS, readWith(VSC_NOISE, 1)));
    const scMoved = normalOf(observed(VSCL(), [slice], 'track:3', VSC_LAPS, withValues(readWith(VSC_NOISE, 1), SC_NOISE, { 'track:3': 3 })));
    expect(base.variance / 1).toBeCloseTo(1, 6);
    expect(scMoved).toEqual(base);
  });

  it("an outlying period is held down at a small read scatter and counts fully at a large one (Huber at the noise's scale)", () => {
    // three 3-lap SCs and one 10-lap SC: their mean 4.75
    const periods: Period[] = [3, 3, 3, 10].map((laps, i) => ({ kind: 'SC', fromLap: i * 12 + 1, laps }));
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 50, periods });
    const tight = normalOf(observed(SCL(), [slice], 'track:3', SC_LAPS, readWith(SC_NOISE, 0.5)));
    const wide = normalOf(observed(SCL(), [slice], 'track:3', SC_LAPS, readWith(SC_NOISE, 5)));
    expect(tight.value).toBeLessThan(3.5);
    expect(wide.value).toBeCloseTo(4.75, 6);
  });

  it("observe's sensitivity to the read scatter is reported (math §8.1): the outlier's pull moves with it", () => {
    const periods: Period[] = [3, 3, 3, 10].map((laps, i) => ({ kind: 'SC', fromLap: i * 12 + 1, laps }));
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 50, periods });
    const o = observed(SCL(), [slice], 'track:3', SC_LAPS, readWith(SC_NOISE, 0.5));
    expect(o?.sensitivities[ref('track:3', SC_NOISE)] ?? 0).toBeGreaterThan(0);
  });
});

describe("race-hazard estimators: a duration's scatter (Q4 A; the pattern of σ_stop, math §8.3, R62)", () => {
  const SCN = () => pick(RACE_HAZARD_ESTIMATORS, IDS.scNoise);
  const VSCN = () => pick(RACE_HAZARD_ESTIMATORS, IDS.vscNoise);
  const scatterOf = (o: Observation | undefined): number => {
    if (o === undefined || o.kind !== 'normal') throw new Error(`a scatter observed as ${o?.kind ?? 'nothing'}`);
    return o.value;
  };
  const scs = (laps: readonly number[]): Period[] => laps.map((l, i) => ({ kind: 'SC', fromLap: i * 10 + 1, laps: l }));

  it("a session's periods scattered twice as wide observe a scatter twice as large, in laps (review F2)", () => {
    const narrow = raceSlice({ uid: 'a', track: 'track:3', laps: 50, periods: scs([3, 4, 5, 4]) });
    const wide = raceSlice({ uid: 'b', track: 'track:3', laps: 50, periods: scs([2, 4, 6, 4]) });
    const n = scatterOf(observed(SCN(), [narrow], 'track:3', SC_NOISE));
    const w = scatterOf(observed(SCN(), [wide], 'track:3', SC_NOISE));
    expect(n).toBeGreaterThan(0);
    expect(w / n).toBeCloseTo(2, 6);
  });

  it('a session with one period of a kind teaches no scatter of it', () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 30, periods: [{ kind: 'SC', fromLap: 5, laps: 3 }, { kind: 'VSC', fromLap: 15, laps: 2 }, { kind: 'VSC', fromLap: 22, laps: 3 }] });
    expect(observed(SCN(), [slice], 'track:3', SC_NOISE)).toBeUndefined();
    expect(scatterOf(observed(VSCN(), [slice], 'track:3', VSC_NOISE))).toBeGreaterThan(0);
  });

  it("an SC's scatter never counts VSCs, a VSC's never SCs", () => {
    const slice = raceSlice({ uid: 'r1', track: 'track:3', laps: 50, periods: [...scs([3, 5]), { kind: 'VSC', fromLap: 30, laps: 1 }, { kind: 'VSC', fromLap: 40, laps: 1 }] });
    const alone = raceSlice({ uid: 'r2', track: 'track:3', laps: 50, periods: scs([3, 5]) });
    expect(scatterOf(observed(SCN(), [slice], 'track:3', SC_NOISE))).toBeCloseTo(scatterOf(observed(SCN(), [alone], 'track:3', SC_NOISE)), 9);
  });

  it('a practice or qualifying, an unconfirmed SC and a period cut short teach no scatter', () => {
    for (const kind of ['practice', 'qualifying'] as const) {
      const slice = raceSlice({ uid: `p-${kind}`, track: 'track:3', laps: 30, periods: scs([2, 4]), kind });
      expect(observed(SCN(), [slice], 'track:3', SC_NOISE)).toBeUndefined();
    }
    const unconfirmed = raceSlice({ uid: 'u', track: 'track:3', laps: 30, periods: [{ kind: 'SC', fromLap: 1, laps: 2 }, { kind: 'SC', fromLap: 11, laps: 4, confirmed: false }] });
    expect(observed(SCN(), [unconfirmed], 'track:3', SC_NOISE)).toBeUndefined();
    // the first SC turns into a red flag (ruling Q2: it gives no duration), so one duration is left
    const first = framesOf({ fromLap: 2, laps: 3 });
    const second = framesOf({ fromLap: 15, laps: 3 });
    const red = neutralisation({ kind: 'red', start: first.endFrame * 900, end: 699 * 900, startFrame: first.endFrame, endFrame: 699, id: 1 });
    const spans = [periodSpan('SC', first.startFrame, first.endFrame, 0), red, periodSpan('SC', second.startFrame, second.endFrame, 2)];
    const cut = raceSlice({ uid: 'c', track: 'track:3', laps: 30, spans });
    expect(observed(SCN(), [cut], 'track:3', SC_NOISE)).toBeUndefined();
  });
});

describe('race-hazard estimators: levels (R43, R61)', () => {
  it('an overdispersed track gets a wider session level', () => {
    // two tracks at 0.05 SCs per lap, 30 rounds of two 60-lap races each (a sprint weekend: the session level is
    // identified within a round); track 1 Poisson, track 2 with each race's log-rate off by N(0, 1)
    const e = pick(RACE_HAZARD_ESTIMATORS, IDS.sc);
    const rng = createRng(4242);
    let s = e.empty;
    for (const [track, tau] of [['track:1', 0], ['track:2', 1]] as const) {
      for (let w = 0; w < 30; w++) {
        for (let r = 0; r < 2; r++) {
          const theta = 0.05 * Math.exp(tau * normal(rng));
          const n = Math.min(poisson(rng, 60 * theta), 14);
          const periods: Period[] = Array.from({ length: n }, (_, i) => ({ kind: 'SC', fromLap: i * 4 + 1, laps: 2 }));
          s = e.combine(s, e.measure(raceSlice({ uid: `${track}-${w}-${r}`, weekend: `${track}-w${w}`, track, laps: 60, periods }), CTX));
        }
      }
    }
    const values = declaredValues(['track:1', 'track:2']);
    const out = e.estimate(s, lookup(values), lookup(values), CTX);
    const tauOf = (track: ProfileId): number => {
      const v = out[track]?.[`${SC}.tauSession`];
      if (v === undefined || !v.value.known) throw new Error(`no ${SC}.tauSession for ${track}`);
      return v.value.value;
    };
    expect(tauOf('track:2')).toBeGreaterThan(1.5 * tauOf('track:1'));
  }, 120_000);
});

describe('race-hazard estimators: per setting (R68; estimateGroup)', () => {
  for (const id of [IDS.sc, IDS.vsc]) {
    it(`${id}: estimateGroup returns each race's counts over its laps`, () => {
      const e = pick(RACE_HAZARD_ESTIMATORS, id);
      const key = id === IDS.sc ? SC : VSC;
      const kind = id === IDS.sc ? 'SC' : 'VSC';
      const slices = [
        raceSlice({ uid: 'a', track: 'track:3', laps: 50, periods: [{ kind, fromLap: 10, laps: 2 }] }),
        raceSlice({ uid: 'b', track: 'track:3', laps: 40, periods: [{ kind, fromLap: 5, laps: 2 }, { kind, fromLap: 25, laps: 2 }] }),
      ];
      const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
      const values = declaredValues(['track:3']);
      const out = e.estimateGroup?.(s, lookup(values), { [ref('track:3', key)]: { round: 0.25, session: 0.25 } }, CTX);
      const rates = out?.rates[ref('track:3', key)] ?? [];
      expect([...rates].sort((x, y) => x.exposure - y.exposure)).toEqual([
        { events: 2, exposure: 40, weight: 1 },
        { events: 1, exposure: 50, weight: 1 },
      ]);
    });
  }
});
