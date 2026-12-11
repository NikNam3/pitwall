// `tyre-warmup-refined` (race model Plan 2 E10 on M8; math §3, §3.2; R24a, R30, R35, R38, R40, R57; C31, C33, C39, C41,
// C43, C62a): the one owner of `tyre-warmup`'s refined values, the union of its two estimators' `refined:<id>` outputs.
// Kind 1, the field's level per compound: each slick the association names starts from its learned `tyre-warmup.lap1`
// and `.lap2` widened by its round and session levels (ms levels) and this session's laps (a set's first two laps,
// after a stop only the out-lap outside the stretch) move them, observed against E's session value (the upstream
// `session-levels.levels`, not on this base: planted as its round and refined outputs, `levelsOutputs`). The τs and the
// populations pass through unchanged; the inter and wet never move (R57).
import { describe, expect, it } from 'vitest';
import { known, type Association, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues, type StoredSession } from '@pitwall/engine/readers';
import {
  refinedCalculator,
  refinedId,
  roundCalculator,
  roundId,
  TYRE_WARMUP_ESTIMATORS,
  TYRE_WARMUP_LEVEL_CALCULATORS,
  TYRE_WARMUP_LIVE,
  TYRE_WARMUP_REFINED,
  tyreWarmupRefinedCalculator,
  type TyreWarmupRefined,
} from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, NU_NORMAL } from '../shared/refine/support.ts';
import { basisOf, IDS, INTER, KEYS, LAPS, LEVELS_ID, levelsOutputs, LIVE, merged, num, SLICKS, storedOf, tyreOf, TYRE_POPULATION, WARM, warmSession, warmValues, WET, type Code, type Lap, type Warm } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = (): AnyEstimator[] => [...(TYRE_WARMUP_ESTIMATORS as readonly AnyEstimator[])];

/** The kind-1 values' learned value, total and τs (ms levels): this file's own numbers. */
const LEARNED_LEVEL = { value: 0, total: 300, tauRound: 150, tauSession: 200 } as const;
const tFactor = NU_NORMAL / (NU_NORMAL - 2);
/** An ms level's widening: √(total² + τ_W² + τ_S² · ν / (ν − 2)). */
const widened = (l: { total: number; tauRound: number; tauSession: number }): number => Math.sqrt(l.total ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);

/** Every compound's (slicks, inter, wet) and the population's learned warm-up and τs. */
const learnedValues = (l: { value: number; total: number; tauRound: number; tauSession: number } = LEARNED_LEVEL): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const p of [...SLICKS.map(tyreOf), INTER, WET, TYRE_POPULATION]) {
    const byKey: Record<EntryKey, ProfileValue> = {};
    for (const lap of LAPS) {
      byKey[KEYS[lap]] = learned(l.value, l.total);
      byKey[`${KEYS[lap]}.tauRound`] = learned(l.tauRound, 30);
      byKey[`${KEYS[lap]}.tauSession`] = learned(l.tauSession, 30);
      if (p === TYRE_POPULATION) {
        byKey[`${KEYS[lap]}.tauBetween`] = learned(250, 50);
        byKey[`${KEYS[lap]}.tauRound.tauBetween`] = learned(0.4, 0.1);
        byKey[`${KEYS[lap]}.tauSession.tauBetween`] = learned(0.4, 0.1);
      }
    }
    out[p] = byKey;
  }
  return out;
};
const VALUES: ProfileValues = merged(warmValues(), learnedValues());

const T = 90_000;

/** This practice: ten AI cars on track 3, the planted warm-up (or `warm`), the field at T `tMs`. */
const liveSlice = (o: { tMs?: number; warm?: Warm } = {}) => warmSession({ ref: 'live', kind: 'practice', tMs: o.tMs ?? T, rng: createRng(7), ...(o.warm !== undefined && { warm: o.warm }) });
const ASSOCIATION = liveSlice().association as Association;

/** Three stored practices of the round on track 3 (E at 0), the planted warm-up. */
const BASIS: StoredSession[] = [1, 2, 3].map((i) => storedOf(warmSession({ ref: `b${i}`, kind: 'practice', rng: createRng(100 + i) }), `b${i}`));

/**
 * This practice's view: its laps (and their crossings, stints, stops) up to lap `upTo`, the profiles, the basis
 * (`basis`), the upstream levels' outputs with T's session value `levelT` (default the field's T).
 */
const practiceView = (o: { laps?: boolean; upTo?: number; basis?: boolean; values?: ProfileValues; tMs?: number; levelT?: number; warm?: Warm } = {}): EngineView => {
  const slice = liveSlice({ ...(o.tMs !== undefined && { tMs: o.tMs }), ...(o.warm !== undefined && { warm: o.warm }) });
  const p = slice.projection;
  const upTo = o.laps === false ? 0 : (o.upTo ?? Infinity);
  const view = engineView({
    history: {
      ...p,
      laps: p.laps.filter((l) => l.lapNumber <= upTo),
      crossings: p.crossings.filter((c) => c.lap <= upTo),
      stints: p.stints.filter((s) => s.firstLap <= upTo),
      pitStops: p.pitStops.filter((s) => s.lap < upTo),
    } as never,
    session: { settings: { raceLength: 'unknown', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 1 } },
    situation: { weekendPhase: { kind: 'practice', format: 'p1', segment: undefined }, byMachine: {} } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: o.values ?? VALUES }, 0),
  });
  const outputs = new Map<string, unknown>([...view.outputs, ...levelsOutputs('track:3', o.levelT ?? o.tMs ?? T)]);
  return { ...view, outputs, basis: o.basis === true ? basisOf(BASIS) : undefined };
};

/** The round and refined calculator of each estimator, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<TyreWarmupRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: TYRE_WARMUP_LIVE }), { ...view, outputs }));
  }
  const out = tyreWarmupRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`tyre-warmup-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<TyreWarmupRefined>, p: ProfileId, k: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[p]?.[k];
  if (v === undefined) throw new Error(`no ${p}|${k} in tyre-warmup-refined`);
  return v;
};

const planted = (code: Code, lap: Lap): number => WARM[code]?.[lap === 'lap1' ? 0 : 1] ?? 0;

/** Every τ and population value of `values` among the unit's keys: what never moves. */
const fixedOf = (values: ProfileValues): [ProfileId, EntryKey, ProfileValue][] =>
  Object.entries(values).flatMap(([p, byKey]) =>
    Object.entries(byKey)
      .filter(([k]) => k.startsWith('tyre-warmup.') && (k.includes('.tau') || p === TYRE_POPULATION || p === INTER || p === WET))
      .map(([k, v]) => [p, k, v] as [ProfileId, EntryKey, ProfileValue]),
  );

describe('tyre-warmup-refined (M8: unitRefinedCalculator over lap-1 and lap-2)', () => {
  it("live tags: the estimator table's row (laps, miniSectors)", () => {
    expect(TYRE_WARMUP_LIVE).toEqual(expect.arrayContaining([...LIVE]));
  });

  it("reads each estimator's refined output and the decisions", () => {
    expect(tyreWarmupRefinedCalculator.id).toBe(TYRE_WARMUP_REFINED);
    expect(ESTIMATORS().map((e) => e.id).sort()).toEqual([IDS.lap1, IDS.lap2].sort());
    expect(tyreWarmupRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it("registers each estimator's round and refined calculator (TYRE_WARMUP_LEVEL_CALCULATORS), each refined one reading E's session value (refined:session-levels.levels, R40)", () => {
    const ids = TYRE_WARMUP_LEVEL_CALCULATORS.map((c) => c.id);
    expect(ESTIMATORS().length).toBe(2);
    for (const e of ESTIMATORS()) {
      expect(ids).toContain(roundId(e.id));
      expect(ids).toContain(refinedId(e.id));
      const refined = TYRE_WARMUP_LEVEL_CALCULATORS.find((c) => c.id === refinedId(e.id));
      expect(refined?.reads, e.id).toEqual(expect.arrayContaining([{ calculator: refinedId(LEVELS_ID) }]));
    }
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1): each named slick’s lap 1 and lap 2', () => {
    expect(ESTIMATORS().length).toBe(2);
    const out = runUnit(practiceView({ laps: false }));
    for (const code of SLICKS) {
      for (const lap of LAPS) {
        const v = at(out, tyreOf(code), KEYS[lap]);
        expect(num(v), `${code} ${lap}`).toBeCloseTo(LEARNED_LEVEL.value, 6);
        expect(v.total / widened(LEARNED_LEVEL), `${code} ${lap}: total ${v.total}`).toBeCloseTo(1, 4);
      }
    }
  });

  it('with or without laps the τs, the population and the inter and wet (R57) pass through unchanged', () => {
    expect(ESTIMATORS().length).toBe(2);
    const fixed = fixedOf(VALUES);
    expect(fixed.length).toBeGreaterThan(20);
    for (const view of [practiceView({ laps: false }), practiceView(), practiceView({ basis: true })]) {
      const out = runUnit(view);
      for (const [p, k, v] of fixed) {
        const got = out.byProfile[p]?.[k];
        if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
      }
    }
  });

  it("this practice's laps move each slick toward what they show: learned 0, every slick toward its planted warm-up, within 2 reported spreads of it", () => {
    expect(ESTIMATORS().length).toBe(2);
    const out = runUnit(practiceView());
    for (const code of SLICKS) {
      for (const lap of LAPS) {
        const target = planted(code, lap);
        const v = at(out, tyreOf(code), KEYS[lap]);
        const moved = num(v);
        // a cell of a few laps is noisy (E10 Q2): toward the planted value, and within 2 reported spreads of it
        expect((moved - LEARNED_LEVEL.value) / (target - LEARNED_LEVEL.value), `${code} ${lap}: ${moved} toward ${target}`).toBeGreaterThan(0);
        expect(Math.abs(moved - target), `${code} ${lap}: ${moved} within 2 spreads of ${target}`).toBeLessThanOrEqual(2 * (v?.total ?? 0));
      }
    }
  });

  it("laps 1–2 read E's session value from the upstream levels: the field 0.5 % slow with the levels at 90.45 s is no warm-up; the levels at 90 s instead raise every slick", () => {
    expect(ESTIMATORS().length).toBe(2);
    const tS = T * 1.005;
    const none: Warm = () => [0, 0];
    const right = runUnit(practiceView({ tMs: tS, levelT: tS, warm: none }));
    const stale = runUnit(practiceView({ tMs: tS, levelT: T, warm: none }));
    for (const code of SLICKS) {
      for (const lap of LAPS) {
        const r = num(at(right, tyreOf(code), KEYS[lap]));
        const s = num(at(stale, tyreOf(code), KEYS[lap]));
        expect(Math.abs(r), `${code} ${lap} at E's session value: ${r}`).toBeLessThan(150);
        expect(s - r, `${code} ${lap}: ${s} vs ${r}`).toBeGreaterThan(200);
      }
    }
  });

  it('a basis of three stored practices of the round moves the round level: with no live laps, every slick’s lap 1 rises toward the planted warm-up', () => {
    expect(ESTIMATORS().length).toBe(2);
    const without = runUnit(practiceView({ laps: false }));
    const withBasis = runUnit(practiceView({ laps: false, basis: true }));
    for (const code of SLICKS) {
      const moved = num(at(withBasis, tyreOf(code), KEYS.lap1)) - num(at(without, tyreOf(code), KEYS.lap1));
      expect(moved / planted(code, 'lap1'), `${code}: ${moved}`).toBeGreaterThan(0.2);
    }
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    expect(ESTIMATORS().length).toBe(2);
    const full = practiceView({ basis: true });
    const kept = practiceView({ basis: true, upTo: 6 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 5_500, at: 6 * 90_000 } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  // batch 5's lesson (B5FIX; C41): with profiles, each registered calculator reads only what it declares (every
  // projection list and machine its measure reads through liveSlice: laps, crossings, stints, stops, weather)
  it('each registered calculator reads only what it declares, with profiles and a basis (C41: the guarded view does not throw)', () => {
    const view = practiceView({ basis: true });
    let outputs = new Map(view.outputs);
    expect(TYRE_WARMUP_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:')).length).toBe(2);
    for (const calc of TYRE_WARMUP_LEVEL_CALCULATORS) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = fromScratch(calc, guarded) as { known: boolean };
      expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
    const guarded = guardedView({ ...view, outputs }, tyreWarmupRefinedCalculator.reads, { unit: tyreWarmupRefinedCalculator.id });
    expect(tyreWarmupRefinedCalculator.compute(guarded).known).toBe(true);
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...practiceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(tyreWarmupRefinedCalculator.compute(view).known).toBe(false);
  });
});
