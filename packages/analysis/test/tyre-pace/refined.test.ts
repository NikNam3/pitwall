// `tyre-pace-refined` (race model Plan 2 E3 on M8, test round 2; math §3, §3.2; R24a, R30, R35, R57, R68, R80; the
// user's Q10 B; C31, C33, C39, C41, C43, C62a): the one owner of `tyre-pace`'s refined values, the union of its four
// estimators' `refined:<id>` outputs. Kind 1 (Q10 B): `tyre-pace.lossScale` (per race-length setting: in a full race its
// `#full` copy, R68) of each slick the association names, and `tyre-pace.lapNoiseMs` of each driver role it names; they
// start from their learned value widened by their round and session levels (log levels: `levelUnit` dimensionless) and
// this race's laps move them. Kind 3 (the fresh offset, the curve, their spreads, every τ) and the populations pass
// through unchanged; the inter and wet never move (R57).
import { describe, expect, it } from 'vitest';
import { known, type Association, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { chainOrder, createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId, TYRE_PACE_ESTIMATORS, TYRE_PACE_LEVEL_CALCULATORS, TYRE_PACE_LIVE, TYRE_PACE_REFINED, tyrePaceRefinedCalculator, type TyrePaceRefined } from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, NU_NORMAL } from '../shared/refine/support.ts';
import {
  AI_DRIVERS,
  C3,
  CODE,
  CURVE_KEYS,
  CURVE_SPREAD,
  curveOf,
  FRESH_OFFSET,
  FRESH_SPREAD,
  fuelValues,
  INTER,
  DRIVER_LAP_NOISE,
  FIELD_LAP_NOISE,
  LIVE,
  LOSS_SCALE,
  merged,
  num,
  OFFSET,
  RACE_LENGTHS,
  scaleRace,
  SCALE_TRACK,
  SLICKS,
  tyreOf,
  unitValues,
  WET,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = (): AnyEstimator[] => chainOrder(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[]);

/** The live race's association: ten AI cars, the soft allocation's compounds plus the inter and the wet. */
const ASSOCIATION: Association = {
  track: SCALE_TRACK,
  car: Array.from({ length: 10 }, (_, c) => `car:${Math.floor(c / 2)}`),
  tyre: { [CODE.C3]: tyreOf(CODE.C3), [CODE.C4]: tyreOf(CODE.C4), [CODE.C5]: tyreOf(CODE.C5), [CODE.inter]: tyreOf(CODE.inter), [CODE.wet]: tyreOf(CODE.wet) },
  aiDriver: [...AI_DRIVERS],
  humanDriver: Array.from({ length: 10 }, () => null),
};
/** The slicks the association names. */
const NAMED_SLICKS: readonly ProfileId[] = [CODE.C3, CODE.C4, CODE.C5].map(tyreOf);

/** The kind-1 values' learned value, total and τs (log levels). */
const SCALE = { value: 1.3, total: 0.08, tauRound: 0.1, tauSession: 0.15 } as const;
/** R84: each AI driver's learned lap-noise factor against the field, and track 3's learned field lap noise (ms). */
const NOISE = { value: 1.2, total: 0.15, tauRound: 0.1, tauSession: 0.2 } as const;
const FIELD_NOISE = { value: 100, total: 12, tauRound: 0.1, tauSession: 0.2 } as const;
const LAP_NOISE = DRIVER_LAP_NOISE;
const tFactor = NU_NORMAL / (NU_NORMAL - 2);
/** A log level's widening: x · √((t / x)² + τ_W² + τ_S² · ν / (ν − 2)), in the entry's unit. */
const widened = (l: { value: number; total: number; tauRound: number; tauSession: number }): number => l.value * Math.sqrt((l.total / l.value) ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);

/** Each slick's learned values: its offset and spread, its curve and spread, its scale (pooled and every setting's copy, with their τs); each AI driver's lap noise and τs. */
const valuesWith = (scale: { value: number; total: number; tauRound: number; tauSession: number } = SCALE): ProfileValues => {
  const own: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const code of SLICKS) {
    const byKey: Record<EntryKey, ProfileValue> = {};
    byKey[FRESH_OFFSET] = code === CODE.C3 ? learned(0, 0) : learned(OFFSET[code] as number, 0.001);
    byKey[FRESH_SPREAD] = learned(0.002, 0.0005);
    CURVE_KEYS.forEach((k, i) => (byKey[k] = learned(curveOf(code)[i] as number, 20)));
    byKey[CURVE_SPREAD] = learned(0.08, 0.02);
    for (const key of [LOSS_SCALE, ...RACE_LENGTHS.map((rl) => `${LOSS_SCALE}#${rl}`)]) {
      byKey[key] = learned(scale.value, scale.total);
      byKey[`${key}.tauRound`] = learned(scale.tauRound, 0);
      byKey[`${key}.tauSession`] = learned(scale.tauSession, 0);
    }
    own[tyreOf(code)] = byKey;
  }
  for (const d of AI_DRIVERS) own[d] = { [LAP_NOISE]: learned(NOISE.value, NOISE.total), [`${LAP_NOISE}.tauRound`]: learned(NOISE.tauRound, 0), [`${LAP_NOISE}.tauSession`]: learned(NOISE.tauSession, 0) };
  own[SCALE_TRACK] = {
    [FIELD_LAP_NOISE]: learned(FIELD_NOISE.value, FIELD_NOISE.total),
    [`${FIELD_LAP_NOISE}.tauRound`]: learned(FIELD_NOISE.tauRound, 0),
    [`${FIELD_LAP_NOISE}.tauSession`]: learned(FIELD_NOISE.tauSession, 0),
  };
  return merged(unitValues(), fuelValues(), own);
};
const VALUES = valuesWith();

/** This race's view: its laps (a simulated race's projection, planted scale `scale`), the profiles, no basis (C39). */
const raceView = (o: { laps?: boolean; delta?: EngineView['delta']; upTo?: number; values?: ProfileValues; scale?: number } = {}): EngineView => {
  const slice = scaleRace({ ref: 'live', rng: createRng(7), ...(o.scale !== undefined && { scale: () => o.scale as number }) });
  const laps = o.laps === false ? [] : slice.projection.laps.filter((l) => o.upTo === undefined || l.lapNumber <= o.upTo);
  const stints = o.laps === false ? [] : slice.projection.stints;
  const view = engineView({
    history: { ...slice.projection, laps, stints } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: {} } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: o.values ?? VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, basis: undefined };
};

/** Every round and refined calculator in chain order, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<TyrePaceRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: TYRE_PACE_LIVE }), { ...view, outputs }));
  }
  const out = tyrePaceRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`tyre-pace-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<TyrePaceRefined>, p: ProfileId, k: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[p]?.[k];
  if (v === undefined) throw new Error(`no ${p}|${k} in tyre-pace-refined`);
  return v;
};

/** The kind-3 values of the estimators' entries in `values`, by profile: every τ, the offset, the curve and their spreads. */
const kind3Of = (values: ProfileValues): [ProfileId, EntryKey, ProfileValue][] =>
  Object.entries(values).flatMap(([p, byKey]) =>
    Object.entries(byKey)
      .filter(([k]) => k.startsWith('tyre-pace.') && (k.includes('.tau') || k.startsWith(FRESH_OFFSET) || k.startsWith('tyre-pace.lossCurve.')))
      .map(([k, v]) => [p, k, v] as [ProfileId, EntryKey, ProfileValue]),
  );

describe('tyre-pace-refined (M8: unitRefinedCalculator over the four estimators)', () => {
  it("live tags: the estimator table's row (laps)", () => {
    expect([...TYRE_PACE_LIVE]).toEqual([...LIVE]);
  });

  it("reads each estimator's refined output and the decisions", () => {
    expect(tyrePaceRefinedCalculator.id).toBe(TYRE_PACE_REFINED);
    expect(tyrePaceRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it("registers every estimator's round and refined calculator, in chain order (TYRE_PACE_LEVEL_CALCULATORS)", () => {
    const ids = TYRE_PACE_LEVEL_CALCULATORS.map((c) => c.id);
    for (const e of ESTIMATORS()) {
      expect(ids).toContain(roundId(e.id));
      expect(ids).toContain(refinedId(e.id));
    }
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1: the slicks’ full-setting scale, the drivers’ lap noise)', () => {
    const out = runUnit(raceView({ laps: false }));
    for (const p of NAMED_SLICKS) {
      const v = at(out, p, `${LOSS_SCALE}#full`);
      expect(num(v), p).toBeCloseTo(SCALE.value, 6);
      expect(v.total / widened(SCALE), `${p}: total ${v.total}`).toBeCloseTo(1, 4);
    }
    for (const d of AI_DRIVERS) {
      const v = at(out, d, LAP_NOISE);
      expect(num(v), d).toBeCloseTo(NOISE.value, 6);
      expect(v.total / widened(NOISE), `${d}: total ${v.total}`).toBeCloseTo(1, 4);
    }
    // R84: the field's lap noise of the race's track is kind 1 too
    const f = at(out, SCALE_TRACK, FIELD_LAP_NOISE);
    expect(num(f)).toBeCloseTo(FIELD_NOISE.value, 6);
    expect(f.total / widened(FIELD_NOISE), `field: total ${f.total}`).toBeCloseTo(1, 4);
  });

  it("this race's laps move the field's lap noise and each driver's factor (R84: the field entry's session level and each driver entry's level)", () => {
    const none = runUnit(raceView({ laps: false }));
    const moved = runUnit(raceView());
    expect(num(at(moved, SCALE_TRACK, FIELD_LAP_NOISE))).not.toBeCloseTo(num(at(none, SCALE_TRACK, FIELD_LAP_NOISE)), 3);
    const shifted = AI_DRIVERS.filter((d) => Math.abs(num(at(moved, d, LAP_NOISE)) - num(at(none, d, LAP_NOISE))) > 1e-3);
    expect(shifted.length).toBeGreaterThan(0);
  });

  it('with no basis and no live data the kind-3 values (offsets, curves, their spreads, every τ) and the populations pass through unchanged', () => {
    const out = runUnit(raceView({ laps: false }));
    const owned = kind3Of(VALUES);
    expect(owned.length).toBeGreaterThan(30);
    const named = new Set<ProfileId>([...NAMED_SLICKS, ...AI_DRIVERS]);
    for (const [p, k, v] of owned) {
      const got = out.byProfile[p]?.[k];
      if (named.has(p)) expect(got, `${p} ${k}`).toEqual(v);
      else if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
    }
    for (const p of ['tyre:population', 'driver:ai-population', 'driver:defaults']) {
      for (const [k, v] of Object.entries(VALUES[p] ?? {})) {
        const got = out.byProfile[p]?.[k];
        if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
      }
    }
  });

  it("this race's laps move the scale toward what they show (kind 1, Q10 B): learned 1.0, the race at 1.6, the full-setting scale of C3 and C4 rises", () => {
    const values = valuesWith({ value: 1, total: 0.05, tauRound: 0.1, tauSession: 0.15 });
    const none = runUnit(raceView({ laps: false, values }));
    const moved = runUnit(raceView({ values, scale: 1.6 }));
    for (const code of [CODE.C3, CODE.C4]) {
      const p = tyreOf(code);
      expect(num(at(moved, p, `${LOSS_SCALE}#full`)), p).toBeGreaterThan(num(at(none, p, `${LOSS_SCALE}#full`)) + 0.05);
    }
  });

  it("this race's laps move no kind-3 value: the offsets, the curves and their spreads stay the snapshot's (R24a, R30)", () => {
    const out = runUnit(raceView());
    for (const [p, k, v] of kind3Of(VALUES)) {
      const got = out.byProfile[p]?.[k];
      if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
    }
  });

  it('the inter and the wet never move (R57: deferred by profile), with or without laps', () => {
    for (const view of [raceView({ laps: false }), raceView()]) {
      const out = runUnit(view);
      for (const p of [INTER, WET]) for (const [k, v] of Object.entries(VALUES[p] ?? {})) {
        const got = out.byProfile[p]?.[k];
        if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
      }
    }
  });

  it('C3 stays 0 exactly in the run', () => {
    expect(num(runUnit(raceView()).byProfile[C3]?.[FRESH_OFFSET])).toBe(0);
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    const full = raceView();
    const kept = raceView({ upTo: 15 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 15_500, at: 15 * 90_000 } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  // lessons of batch 5 (B5FIX; C41): with profiles, each registered refined calculator reads only what it declares
  // (every projection list and machine its measure reads through liveSlice)
  it('each refined calculator reads only what it declares, with profiles (C41: the guarded view does not throw)', () => {
    const view = raceView();
    let outputs = new Map(view.outputs);
    const refined = TYRE_PACE_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:'));
    expect(refined.length).toBe(ESTIMATORS().length);
    for (const calc of TYRE_PACE_LEVEL_CALCULATORS) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = fromScratch(calc, guarded) as { known: boolean };
      if (calc.id.startsWith('refined:')) expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...raceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(tyrePaceRefinedCalculator.compute(view).known).toBe(false);
  });
});
