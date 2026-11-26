// `driver-pace-refined` (race model Plan 2 E11 on M8; math §3, §3.2; R24a, R30, R35, R45; C31, C33, C39, C41, C43,
// C62a): the one owner of `driver-pace`'s refined values, the union of its estimators' `refined:<id>` outputs.
// `driver-pace.offset` is kind 1 (a driver role's term): with no basis and no live data each driver role's value is its
// learned value, its spread the whole term's (R45: the car driven now included) widened by its round and session τ;
// its τs and the populations pass through unchanged. This practice's own laps move its session value.
import { describe, expect, it } from 'vitest';
import { known, type Association, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import {
  DRIVER_PACE_ESTIMATORS,
  DRIVER_PACE_LEVEL_CALCULATORS,
  DRIVER_PACE_LIVE,
  DRIVER_PACE_REFINED,
  driverPaceRefinedCalculator,
  refinedCalculator,
  refinedId,
  roundCalculator,
  roundId,
  type DriverPaceRefined,
} from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { learned } from '../shared/refine/support.ts';
import {
  AI_POPULATION,
  aiDriverOf,
  basisOf,
  CAR_OFFSET,
  DRIVER_DEFAULTS,
  driverSession,
  driverValues,
  KEY,
  LIVE,
  merged,
  num,
  personOf,
  storedOf,
  TAU_ROUND,
  TAU_SESSION,
  TEAMS,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;

// the unit's own list (its reads are other units'; the chain order over every feature is M7a's; E11 Q1 a)
const ESTIMATORS = (): AnyEstimator[] => [...(DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[])];

/** The slot a person drives in the live practice (team 3's first car). */
const HUMAN = [6];
const AI_SLOTS = Array.from({ length: 20 }, (_, s) => s).filter((s) => !HUMAN.includes(s));
const DRIVERS: readonly ProfileId[] = [...AI_SLOTS.map(aiDriverOf), personOf(6)];

/** Each driver role's learned offset, total spread and τs (pctLap; this file's own numbers); each car's learned offset and own spread. */
const L = { total: 0.0012, tauRound: 0.0015, tauSession: 0.002, car: 0.0008 };
const learnedOffset = (d: ProfileId): number => (d === personOf(6) ? 0.004 : 0.0002 * (Number(d.split(':').at(-1)) - 10));

const LEARNED: ProfileValues = {
  ...Object.fromEntries(DRIVERS.map((d) => [d, { [KEY]: learned(learnedOffset(d), L.total), [TAU_ROUND]: learned(L.tauRound, 0), [TAU_SESSION]: learned(L.tauSession, 0) }])),
  ...Object.fromEntries(TEAMS.map((t, i) => [t, { [CAR_OFFSET]: learned(0.001 * (i - 4.5), L.car) }])),
};
const VALUES: ProfileValues = merged(driverValues({ persons: [personOf(6)] }), LEARNED);

/** The live practice: twenty cars, the person in slot 6, every driver at its learned offset, slot 0 1 % slower (what a moving value follows). */
const LIVE_SLICE = driverSession({ ref: 'live', kind: 'practice', rng: createRng(7), offsets: {}, human: HUMAN, laps: 12, dev: (s) => (s === 0 ? 0.01 : 0) });
const ASSOCIATION = LIVE_SLICE.association as Association;

/** Three stored practices of the round, the same field. */
const BASIS = [1, 2, 3].map((i) => storedOf(driverSession({ ref: `b${i}`, kind: 'practice', rng: createRng(100 + i), offsets: {}, human: HUMAN }), `b${i}`));

/** This practice's view: its laps up to `upTo`, the profiles, the basis (`basis`). */
const practiceView = (o: { laps?: boolean; upTo?: number; basis?: boolean; delta?: EngineView['delta']; values?: ProfileValues } = {}): EngineView => {
  const laps = o.laps === false ? [] : LIVE_SLICE.projection.laps.filter((l) => o.upTo === undefined || l.lapNumber <= o.upTo);
  const view = engineView({
    history: { ...LIVE_SLICE.projection, laps, stints: o.laps === false ? [] : LIVE_SLICE.projection.stints } as never,
    session: { settings: { raceLength: 'unknown', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 1 } },
    situation: { weekendPhase: { kind: 'practice', format: 'p1', segment: undefined }, byMachine: {} } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: o.values ?? VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, basis: o.basis === true ? basisOf(BASIS) : undefined };
};

/** Every round and refined calculator in chain order, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<DriverPaceRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), refinedCalculator(e, { live: DRIVER_PACE_LIVE }).compute({ ...view, outputs }));
  }
  const out = driverPaceRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`driver-pace-refined unknown: ${out.reason}`);
  return out.value;
};

describe('driver-pace-refined (M8: unitRefinedCalculator over the unit’s estimators)', () => {
  it("live tags: the estimator table's row (laps)", () => {
    expect(DRIVER_PACE_LIVE).toEqual(expect.arrayContaining([...LIVE]));
  });

  it("reads each estimator's refined output and the decisions", () => {
    expect(driverPaceRefinedCalculator.id).toBe(DRIVER_PACE_REFINED);
    expect(ESTIMATORS().map((e) => e.id)).toContain('driver-pace.offset');
    expect(driverPaceRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it("registers each estimator's round and refined calculator (DRIVER_PACE_LEVEL_CALCULATORS)", () => {
    const ids = DRIVER_PACE_LEVEL_CALCULATORS.map((c) => c.id);
    expect(ESTIMATORS().length).toBeGreaterThan(0);
    for (const e of ESTIMATORS()) {
      expect(ids).toContain(roundId(e.id));
      expect(ids).toContain(refinedId(e.id));
    }
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1; R35, R45: the whole term’s spread, its car included); its τs and the populations unchanged', () => {
    expect(ESTIMATORS().length).toBeGreaterThan(0);
    const out = runUnit(practiceView({ laps: false }));
    // a practice at difficulty 90: the term holds the driver's offset and its car's (race mode only in a race, the difficulty term 0 at 90)
    const widened = Math.sqrt(L.total ** 2 + L.car ** 2 + L.tauRound ** 2 + L.tauSession ** 2);
    for (const d of DRIVERS) {
      const v = out.byProfile[d]?.[KEY];
      expect(num(v), d).toBeCloseTo(learnedOffset(d), 9);
      expect(Math.abs((v?.total ?? 0) / widened - 1), `${d}: total ${v?.total}, widened ${widened}`).toBeLessThan(0.02);
      for (const k of [TAU_ROUND, TAU_SESSION]) expect(out.byProfile[d]?.[k], `${d} ${k}`).toEqual(VALUES[d]?.[k]);
    }
    for (const p of [AI_POPULATION, DRIVER_DEFAULTS]) {
      for (const [k, v] of Object.entries(VALUES[p] ?? {})) {
        if (!k.startsWith('driver-pace.')) continue;
        const got = out.byProfile[p]?.[k];
        if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
      }
    }
  });

  it("this practice's laps move its drivers' session values: slot 0's AI driver, 1 % slower than learned, rises toward its laps", () => {
    const none = runUnit(practiceView({ laps: false }));
    const live = runUnit(practiceView());
    const d = aiDriverOf(0);
    expect(num(live.byProfile[d]?.[KEY]) - num(none.byProfile[d]?.[KEY])).toBeGreaterThan(0.004);
    expect((live.byProfile[d]?.[KEY] as ProfileValue).total).toBeLessThan((none.byProfile[d]?.[KEY] as ProfileValue).total);
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    expect(ESTIMATORS().length).toBeGreaterThan(0);
    const full = practiceView({ basis: true });
    const kept = practiceView({ basis: true, upTo: 5 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 5_500, at: 5 * 90_000 } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  // batch 5's lesson (B5FIX; C41): with profiles, each registered calculator reads only what it declares
  it('each registered calculator reads only what it declares, with profiles and a basis (C41: the guarded view does not throw)', () => {
    const view = practiceView({ basis: true });
    let outputs = new Map(view.outputs);
    expect(DRIVER_PACE_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:')).length).toBeGreaterThan(0);
    for (const calc of DRIVER_PACE_LEVEL_CALCULATORS) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = calc.compute(guarded) as { known: boolean };
      expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
    const guarded = guardedView({ ...view, outputs }, driverPaceRefinedCalculator.reads, { unit: driverPaceRefinedCalculator.id });
    expect(driverPaceRefinedCalculator.compute(guarded).known).toBe(true);
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...practiceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(driverPaceRefinedCalculator.compute(view).known).toBe(false);
  });
});
