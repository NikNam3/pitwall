// `race-start-refined` (race model run5 revision §2.1, R82, R88; math §3, §3.2; C31, C33, C39, C41, C43, C62a "In a
// run"): the one owner of `race-start`'s refined values, the union of its three estimators' `refined:<id>` outputs
// (`unitRefinedCalculator`), each estimator through its round calculator (`round:<id>`, the basis) and its refined
// calculator (`refined:<id>`, this race). Kind 1: the track's `lap1Ms` and `lap2Ms` and each driver role's `driverMs`
// start from their learned values widened by their round and session levels, and this race's laps 1–2 move them (from
// lap 2 on: lap 1 done moves `lap1Ms` and `driverMs`, lap 2 done `lap2Ms`), observed against the race's own E and each
// driver role's race-day level at their session values (the upstream `session-levels.levels` and `driver-pace.offset`,
// not on this base: planted as their round and refined outputs, `levelsOutputs`; R88). The slope (kind 2), the τs and
// the populations pass through unchanged. The planted and learned numbers are this file's own.
import { describe, expect, it } from 'vitest';
import { known, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import {
  RACE_START_ESTIMATORS,
  RACE_START_LEVEL_CALCULATORS,
  RACE_START_LIVE,
  RACE_START_REFINED,
  raceStartRefinedCalculator,
  refinedCalculator,
  refinedId,
  roundCalculator,
  roundId,
  type RaceStartRefined,
} from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, NU_NORMAL } from '../shared/refine/support.ts';
import {
  AI_DRIVERS,
  AI_POPULATION,
  aiDriverOf,
  DRIVER_DEFAULTS,
  DRIVER_PACE_ID,
  IDS,
  KEYS,
  LEVELS_ID,
  levelsOutputs,
  merged,
  num,
  START,
  startRace,
  startValues,
  TRACK_POPULATION,
  type RaceOptions,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;
const ESTIMATORS = (): AnyEstimator[] => [...(RACE_START_ESTIMATORS as readonly AnyEstimator[])];

const T = 90_000;
const TRACK: ProfileId = 'track:3';

/** The kind-1 values' learned value, total and τs (ms levels): this file's own numbers. */
const LEARNED_TRACK = { value: 0, total: 1_000, tauRound: 300, tauSession: 400 } as const;
const LEARNED_DRIVER = { value: 0, total: 300, tauRound: 150, tauSession: 200 } as const;
/** The learned slope (kind 2, on the track population): at the planted value, so lap 1's intercept is what moves. */
const LEARNED_SLOPE = { value: START.gridSlopeMs, total: 10 } as const;
const tFactor = NU_NORMAL / (NU_NORMAL - 2);
/** An ms level's widening: √(total² + τ_W² + τ_S² · ν / (ν − 2)). */
const widened = (l: { total: number; tauRound: number; tauSession: number }): number => Math.sqrt(l.total ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);

/**
 * Each car's own start on lap 1 (ms): this file's own. Every one at least 600 ms from 0, well above the lap noise
 * (150 ms), so one lap identifies its sign in any seed; alternating in sign, so they sum to 0 (the track's lap 1 stays
 * the planted one).
 */
const OWN = (c: number): number => (c % 2 === 0 ? -1 : 1) * (600 + 150 * Math.floor(c / 2));

/** `key` at `l` with its τs (and, on a population, their between spreads). */
const levelled = (key: EntryKey, l: { value: number; total: number; tauRound: number; tauSession: number }, population = false): Record<EntryKey, ProfileValue> => ({
  [key]: learned(l.value, l.total),
  [`${key}.tauRound`]: learned(l.tauRound, 30),
  [`${key}.tauSession`]: learned(l.tauSession, 30),
  ...(population && { [`${key}.tauBetween`]: learned(l.total, 100) }),
});

/** The learned `race-start` values: track 3 and its population, every AI driver, the AI population, driver defaults. */
const learnedValues = (): ProfileValues => ({
  [TRACK]: { ...levelled(KEYS.lap1, LEARNED_TRACK), ...levelled(KEYS.lap2, LEARNED_TRACK) },
  [TRACK_POPULATION]: { ...levelled(KEYS.lap1, LEARNED_TRACK, true), ...levelled(KEYS.lap2, LEARNED_TRACK, true), [KEYS.slope]: learned(LEARNED_SLOPE.value, LEARNED_SLOPE.total) },
  ...Object.fromEntries(AI_DRIVERS.map((d) => [d, levelled(KEYS.driver, LEARNED_DRIVER)])),
  [AI_POPULATION]: levelled(KEYS.driver, LEARNED_DRIVER, true),
  [DRIVER_DEFAULTS]: levelled(KEYS.driver, LEARNED_DRIVER, true),
});
const VALUES: ProfileValues = merged(startValues(), learnedValues());

/** This race: ten AI cars on track 3 at T `tMs`, the planted start (each car its own `OWN` on lap 1). */
const liveSlice = (o: Partial<RaceOptions> = {}) => startRace({ ref: 'live', rng: createRng(7), driverMs: OWN, ...o });

/**
 * This race's view: its laps up to lap `upTo` (its grid facts from lights out on), the profiles, the upstream levels'
 * outputs with T's session value `levelT` (default the race's T) and every driver's push pace at 0.
 */
const raceView = (o: { upTo?: number; values?: ProfileValues; tMs?: number; levelT?: number; delta?: EngineView['delta'] } = {}): EngineView => {
  const slice = liveSlice({ ...(o.tMs !== undefined && { tMs: o.tMs }) });
  const p = slice.projection;
  const upTo = o.upTo ?? Infinity;
  const view = engineView({
    history: { ...p, laps: p.laps.filter((l) => l.lapNumber <= upTo) } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 } },
    profiles: known({ snapshot: 'S', association: slice.association as never, values: o.values ?? VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  const outputs = new Map<string, unknown>([...view.outputs, ...levelsOutputs(TRACK, o.levelT ?? o.tMs ?? T)]);
  return { ...view, outputs };
};

/** The round and refined calculator of each estimator in chain order, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<RaceStartRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: RACE_START_LIVE }), { ...view, outputs }));
  }
  const out = raceStartRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`race-start-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<RaceStartRefined>, p: ProfileId, k: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[p]?.[k];
  if (v === undefined) throw new Error(`no ${p}|${k} in race-start-refined`);
  return v;
};

/** Every τ, population and slope value of `values` among the unit's keys: what never moves. */
const fixedOf = (values: ProfileValues): [ProfileId, EntryKey, ProfileValue][] =>
  Object.entries(values).flatMap(([p, byKey]) =>
    Object.entries(byKey)
      .filter(([k]) => k.startsWith('race-start.') && (k.includes('.tau') || k === KEYS.slope || p === TRACK_POPULATION || p === AI_POPULATION || p === DRIVER_DEFAULTS))
      .map(([k, v]) => [p, k, v] as [ProfileId, EntryKey, ProfileValue]),
  );

const expectUnits = (): void => expect(ESTIMATORS().map((e) => e.id)).toEqual([IDS.lap1, IDS.lap2, IDS.driver]);

describe('race-start-refined (unitRefinedCalculator over lap1, lap2, driver)', () => {
  it('reads each estimator’s refined output and the decisions; its id is race-start-refined', () => {
    expectUnits();
    expect(raceStartRefinedCalculator.id).toBe(RACE_START_REFINED);
    expect(raceStartRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it('live tags: the laps and the grid facts, and what measure reads beyond them (the weather, the car-location and car-driver spans)', () => {
    expect(RACE_START_LIVE).toEqual(expect.arrayContaining(['laps', 'grid', 'weather', 'spans:car-location', 'spans:car-driver']));
  });

  it('registers each estimator’s round and refined calculator (RACE_START_LEVEL_CALCULATORS) in chain order, each refined one reading E’s and the driver levels’ session values (R88)', () => {
    expectUnits();
    const ids = RACE_START_LEVEL_CALCULATORS.map((c) => c.id);
    expect(ids).toEqual(ESTIMATORS().flatMap((e) => [roundId(e.id), refinedId(e.id)]));
    for (const e of ESTIMATORS()) {
      const refined = RACE_START_LEVEL_CALCULATORS.find((c) => c.id === refinedId(e.id));
      expect(refined?.reads, e.id).toEqual(expect.arrayContaining([{ calculator: refinedId(LEVELS_ID) }, { calculator: refinedId(DRIVER_PACE_ID) }]));
      const cadence = refined?.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], e.id).toEqual(expect.arrayContaining([...RACE_START_LIVE]));
    }
  });

  it('before lap 1 ends the refined value is the learned value widened by its levels (kind 1): the track’s lap1Ms and lap2Ms, each AI driver’s driverMs', () => {
    expectUnits();
    const out = runUnit(raceView({ upTo: 0 }));
    for (const key of [KEYS.lap1, KEYS.lap2]) {
      const v = at(out, TRACK, key);
      expect(num(v), key).toBeCloseTo(LEARNED_TRACK.value, 6);
      expect(v.total / widened(LEARNED_TRACK), `${key}: total ${v.total}`).toBeCloseTo(1, 4);
    }
    for (const d of AI_DRIVERS) {
      const v = at(out, d, KEYS.driver);
      expect(num(v), d).toBeCloseTo(LEARNED_DRIVER.value, 6);
      expect(v.total / widened(LEARNED_DRIVER), `${d}: total ${v.total}`).toBeCloseTo(1, 4);
    }
  });

  it('the slope (kind 2), the τs and the populations pass through unchanged, with or without laps', () => {
    expectUnits();
    const fixed = fixedOf(VALUES);
    expect(fixed.length).toBeGreaterThan(20);
    for (const view of [raceView({ upTo: 0 }), raceView({ upTo: 1 }), raceView()]) {
      const out = runUnit(view);
      for (const [p, k, v] of fixed) {
        const got = out.byProfile[p]?.[k];
        if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
      }
    }
  });

  it('lap 1 done (from lap 2 on): the track’s lap1Ms moves toward the planted lap 1 at slot 1, within 2 reported spreads; lap2Ms stays as learned', () => {
    expectUnits();
    const before = runUnit(raceView({ upTo: 0 }));
    const out = runUnit(raceView({ upTo: 1 }));
    const l1 = at(out, TRACK, KEYS.lap1);
    expect((num(l1) - LEARNED_TRACK.value) / (START.lap1Ms - LEARNED_TRACK.value), `lap1 ${num(l1)} toward ${START.lap1Ms}`).toBeGreaterThan(0.5);
    expect(Math.abs(num(l1) - START.lap1Ms), `lap1 ${num(l1)}`).toBeLessThanOrEqual(2 * l1.total);
    expect(l1.total).toBeLessThan(at(before, TRACK, KEYS.lap1).total);
    expect(at(out, TRACK, KEYS.lap2)).toEqual(at(before, TRACK, KEYS.lap2));
  });

  // lap 2's bound is 3 reported spreads, as the estimator tests': one race's lap-2 noise mean lands beyond 2 spreads in
  // about 1 seed in 20 (a probe over 24 seeds: z mean 0.25 ± 0.22, sd 1.07), this file's seed among them.
  it('lap 2 done: the track’s lap2Ms moves toward the planted lap 2, within 3 reported spreads', () => {
    expectUnits();
    const out = runUnit(raceView({ upTo: 2 }));
    const l2 = at(out, TRACK, KEYS.lap2);
    expect((num(l2) - LEARNED_TRACK.value) / (START.lap2Ms - LEARNED_TRACK.value), `lap2 ${num(l2)} toward ${START.lap2Ms}`).toBeGreaterThan(0.5);
    expect(Math.abs(num(l2) - START.lap2Ms), `lap2 ${num(l2)}`).toBeLessThanOrEqual(3 * l2.total);
  });

  it('lap 1 done: each AI driver’s driverMs moves toward its own planted start, within 2 reported spreads; laps after lap 1 move it no further', () => {
    expectUnits();
    const out = runUnit(raceView({ upTo: 1 }));
    const later = runUnit(raceView());
    for (let c = 0; c < AI_DRIVERS.length; c++) {
      const d = aiDriverOf(c);
      const v = at(out, d, KEYS.driver);
      expect(Math.sign(num(v)), `${d}: ${num(v)} toward ${OWN(c)}`).toBe(Math.sign(OWN(c)));
      expect(Math.abs(num(v) - OWN(c)), `${d}: ${num(v)}`).toBeLessThanOrEqual(2 * v.total + 50);
      expect(num(at(later, d, KEYS.driver)), d).toBeCloseTo(num(v), 6);
    }
  });

  it('laps 1–2 read E’s session value from the upstream levels (R88): the race 0.5 % slow with the levels at 90.45 s is no start; the levels at 90 s instead raise lap1Ms and lap2Ms', () => {
    expectUnits();
    const tS = T * 1.005;
    const right = runUnit(raceView({ tMs: tS, levelT: tS }));
    const stale = runUnit(raceView({ tMs: tS, levelT: T }));
    // lap 2 within 3 reported spreads, as the test above
    for (const [key, planted, spreads] of [[KEYS.lap1, START.lap1Ms, 2], [KEYS.lap2, START.lap2Ms, 3]] as const) {
      const r = at(right, TRACK, key);
      expect(Math.abs(num(r) - planted), `${key} at E's session value: ${num(r)}`).toBeLessThanOrEqual(spreads * r.total);
      expect(num(at(stale, TRACK, key)) - num(r), key).toBeGreaterThan(200);
    }
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    expectUnits();
    const full = raceView();
    const kept = raceView({ upTo: 1 });
    const rewound = raceView({
      upTo: 1,
      delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 1_000, at: 100_000 } } as unknown as EngineView['delta'],
    });
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  it('each registered calculator reads only what it declares, with profiles (C41: the guarded view does not throw)', () => {
    const view = raceView();
    let outputs = new Map(view.outputs);
    expect(RACE_START_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:')).length).toBe(3);
    for (const calc of RACE_START_LEVEL_CALCULATORS) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = fromScratch(calc, guarded) as { known: boolean };
      expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
    const guarded = guardedView({ ...view, outputs }, raceStartRefinedCalculator.reads, { unit: raceStartRefinedCalculator.id });
    expect(raceStartRefinedCalculator.compute(guarded).known).toBe(true);
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...raceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(raceStartRefinedCalculator.compute(view).known).toBe(false);
  });
});
