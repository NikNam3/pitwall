// E13 (race model Plan 2; M8's refinement; math §3, §3.2; R24a, R30, R31, R35, R57, R62, R68; C31, C39, C41, C43): the
// refined values of `wear-terms`' entries. `wear-terms-refined` is M8's `unitRefinedCalculator` over the SC and VSC
// estimators; each estimator runs through M8's round and refined calculators. Only the kind-1 neutralised factors of
// the compounds the roles name move (in logs); the τs, the deferred drying and heat terms and the population pass
// through.
import type { EntryKey, Known, LapRecord, ProfileId, ProfileValue, Span } from '@pitwall/domain';
import type { DeepReadonly, EngineView, ProfileValues, QuickCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { WEAR_TERMS_ESTIMATORS } from '../../src/wear-terms/estimators.ts';
import * as REFINED from '../../src/wear-terms/refined.ts';
import { WEAR_TERMS_REFINED, wearTermsRefinedCalculator, type WearTermsRefined } from '../../src/wear-terms/refined.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { driverSpan, fromScratch, learned, merged, refineView } from '../shared/refine/support.ts';
import { DRYING, FIELD, FRAMES_PER_LAP, HEAT, IDS, SC, VSC, assocOf, carLaps, declaredValues, periodSpans, weatherOf, withFactors, type Period } from './support.ts';

const NU = 1000;
const tFactor = NU / (NU - 2);

/** tyre:18's learned values at the full setting: each moving factor and its τs, learned under ν 1000 (R25a); the rest declared. */
const LEARNED = {
  [`${SC}#full`]: { value: 0.36, total: 0.05, tauRound: 0.1, tauSession: 0.15 },
  [`${VSC}#full`]: { value: 0.3, total: 0.08, tauRound: 0.12, tauSession: 0.2 },
} as const;

/** The read factors all 1 (the live laps are drawn against them): the green prediction is 70/usableLife. */
const ONES = { tyre: { 17: 1, 18: 1 }, corr: { 17: 1, 18: 1 }, driver: Object.fromEntries(FIELD.map((c) => [c.slot, 1])) };

const VALUES: ProfileValues = merged(withFactors(declaredValues(), ONES), {
  'tyre:18': Object.fromEntries(
    Object.entries(LEARNED).flatMap(([key, l]) => [
      [key, learned(l.value, l.total, { nu: NU })],
      [`${key}.tauRound`, learned(l.tauRound, 0, { nu: NU })],
      [`${key}.tauSession`, learned(l.tauSession, 0, { nu: NU })],
    ]),
  ),
});

/** `FIELD` whose neutralised laps wear `ratio` × the green prediction. */
const field = (ratio: number) => FIELD.map((c) => ({ ...c, ratio: () => ratio }));

/** A live full-length race on track 3: `laps` laps of `FIELD`, these periods (closed, in the projection), dry. */
const raceView = (o: { laps: number; periods?: Period[]; ratio?: number; delta?: EngineView['delta'] }): EngineView => {
  const periods = o.periods ?? [];
  const laps: LapRecord[] = FIELD.flatMap((_, i) => carLaps(field(o.ratio ?? 1)[i]!, o.laps, periods, ONES)).sort((a, b) => a.frame - b.frame);
  const roles: Span[] = FIELD.map((c, i) => driverSpan(c.slot, 'ai', 0, (o.laps + 2) * FRAMES_PER_LAP, i));
  const view = refineView({
    kind: 'race',
    raceLength: 'full',
    laps,
    spans: roles,
    assoc: assocOf('track:3', FIELD),
    values: VALUES,
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, history: { ...view.history, weather: weatherOf(false), spans: { ...view.history.spans, 'session-phase-race': periodSpans(periods) } } };
};

/** Every estimator's round and refined calculators (the unit's exported ones), then `wear-terms-refined`, as the scheduler hands them on. */
const refined = (view: EngineView): DeepReadonly<WearTermsRefined> => {
  let outputs = new Map(view.outputs);
  for (const e of WEAR_TERMS_ESTIMATORS) {
    const round = roundCalculator(e).compute({ ...view, outputs });
    outputs = new Map([...outputs, [roundId(e.id), round]]);
    const live = fromScratch(refinedOf(e.id), { ...view, outputs });
    outputs = new Map([...outputs, [refinedId(e.id), live]]);
  }
  const out = wearTermsRefinedCalculator.compute({ ...view, outputs }) as Known<DeepReadonly<WearTermsRefined>>;
  if (!out.known) throw new Error(`wear-terms-refined unknown: ${out.reason}`);
  return out.value;
};

/** The unit's exported refined calculators (`refined:<id>`), by export name. */
const EXPORTED: ReadonlyArray<[string, QuickCalculator<unknown>]> = (Object.entries(REFINED) as [string, unknown][]).filter(
  (entry): entry is [string, QuickCalculator<unknown>] => typeof entry[1] === 'object' && entry[1] !== null && 'id' in entry[1] && String((entry[1] as { id: unknown }).id).startsWith('refined:'),
);

/** The unit's exported refined calculator of estimator `id` (its declared live tags, C41). */
const refinedOf = (id: string): QuickCalculator<unknown> => {
  const found = EXPORTED.find(([, c]) => c.id === refinedId(id));
  if (found === undefined) throw new Error(`wear-terms/refined.ts exports no refined calculator of ${id}`);
  return found[1];
};

const at = (out: DeepReadonly<WearTermsRefined>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in wear-terms-refined`);
  return v;
};
const num = (v: DeepReadonly<ProfileValue>): number => (v.value.known ? v.value.value : Number.NaN);

describe('wear-terms-refined (M8 unitRefinedCalculator over the SC and VSC estimators)', () => {
  it("exports a round and a refined calculator per estimator, and reads each estimator's refined calculator", () => {
    expect(wearTermsRefinedCalculator.id).toBe(WEAR_TERMS_REFINED);
    for (const id of Object.values(IDS)) {
      expect(wearTermsRefinedCalculator.reads).toContainEqual({ calculator: refinedId(id) });
      expect(refinedOf(id).id).toBe(refinedId(id));
      expect(Object.values(REFINED).some((c) => typeof c === 'object' && c !== null && (c as { id?: unknown }).id === roundId(id))).toBe(true);
    }
  });

  it("each refined calculator runs on the row's live tag `laps` (and only what its measure reads besides, C41)", () => {
    for (const id of Object.values(IDS)) {
      const live = refinedCalculator(WEAR_TERMS_ESTIMATORS.find((e) => e.id === id)!, { live: ['laps'] });
      for (const r of live.reads) expect(refinedOf(id).reads).toContainEqual(r);
    }
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1)', () => {
    const out = refined(raceView({ laps: 0 }));
    for (const [key, l] of Object.entries(LEARNED)) {
      const v = at(out, 'tyre:18', key);
      // in logs: x · √((t / x)² + τ_W² + τ_S² · ν / (ν − 2)) back in the entry's unit
      const expected = l.value * Math.sqrt((l.total / l.value) ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);
      expect(num(v)).toBeCloseTo(l.value, 9);
      expect(v.total / expected).toBeCloseTo(1, 6);
    }
  });

  it('with no basis and no live data the kind-3 values, the deferred drying and heat terms and the population pass through unchanged', () => {
    const out = refined(raceView({ laps: 0 }));
    for (const key of [`${SC}#full.tauRound`, `${SC}#full.tauSession`, `${VSC}#full.tauRound`, DRYING, HEAT]) {
      const v = out.byProfile['tyre:18']?.[key];
      if (v !== undefined) expect(v).toEqual(VALUES['tyre:18']?.[key]);
    }
    for (const key of [SC, VSC, `${SC}.tauBetween`, `${VSC}.raceLengthBetween`, DRYING, HEAT]) {
      const v = out.byProfile['tyre:population']?.[key];
      if (v !== undefined) expect(v).toEqual(VALUES['tyre:population']?.[key]);
    }
  });

  it("a live full race's SC laps wearing 0.8 × green move this session's full-setting SC factor of compound 18 up; the VSC's, with no VSC lap, stays (R68)", () => {
    const out = refined(raceView({ laps: 15, periods: [{ kind: 'SC', fromLap: 4, laps: 4 }], ratio: 0.8 }));
    expect(num(at(out, 'tyre:18', `${SC}#full`))).toBeGreaterThan(LEARNED[`${SC}#full`].value);
    expect(num(at(out, 'tyre:18', `${VSC}#full`))).toBeCloseTo(LEARNED[`${VSC}#full`].value, 9);
  });

  it('a sliver of SC under 2 s on every lap is green: nothing moves', () => {
    const out = refined(raceView({ laps: 15, periods: [{ kind: 'SC', fromLap: 2, laps: 12, share: 1500 / 90_000 }], ratio: 0.8 }));
    expect(num(at(out, 'tyre:18', `${SC}#full`))).toBeCloseTo(LEARNED[`${SC}#full`].value, 9);
  });

  it('refined = from scratch after a rewind', () => {
    const periods: Period[] = [{ kind: 'SC', fromLap: 3, laps: 3 }];
    const rewound = raceView({
      laps: 8,
      periods,
      ratio: 0.5,
      delta: { before: { laps: 120 }, after: { laps: 48 }, rewound: { frameId: 800, at: 800 * 900 } } as unknown as EngineView['delta'],
    });
    const fresh = raceView({ laps: 8, periods, ratio: 0.5 });
    expect(refined(rewound)).toEqual(refined(fresh));
  });

  // batch-5 lesson (2) (C41): with profiles, laps, weather, car-driver and session-phase spans in the view, each of the
  // unit's exported refined calculators reads only what it declares
  for (const id of Object.values(IDS)) {
    it(`refined:${id}: reads only what it declares, with profiles (C41: the guarded view does not throw)`, () => {
      const view = raceView({ laps: 10, periods: [{ kind: id === IDS.sc ? 'SC' : 'VSC', fromLap: 3, laps: 2 }], ratio: 0.5 });
      const e = WEAR_TERMS_ESTIMATORS.find((x) => x.id === id);
      if (e === undefined) throw new Error(`no estimator ${id}`);
      const calc = refinedOf(id);
      const roundOut = roundCalculator(e).compute(view);
      const guarded = guardedView({ ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) }, calc.reads, { unit: calc.id });
      expect((fromScratch(calc, guarded) as Known<unknown>).known).toBe(true);
    });
  }

  it('no profiles: wear-terms-refined is unknown (C3)', () => {
    const view = { ...raceView({ laps: 0 }), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(wearTermsRefinedCalculator.compute(view).known).toBe(false);
  });
});
