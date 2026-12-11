// `car-pace-refined` (race model Plan 2 E7 on M8; math §3.2; R24a, R30; C31, C33, C39, C41, C43, C62a): the one owner of
// `car-pace`'s refined values, the union of its estimator's `refined:car-pace.offset` output. `car-pace.offset` is kind
// 2 (inside the driver role's pace term, R45): no level of its own, so no basis and no live laps move it; every car's
// value (and the car population's) passes through as the run snapshot holds it.
import { describe, expect, it } from 'vitest';
import { known, type Association, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues, type StoredSession } from '@pitwall/engine/readers';
import { CAR_PACE_ESTIMATORS, CAR_PACE_LEVEL_CALCULATORS, CAR_PACE_LIVE, CAR_PACE_REFINED, carPaceRefinedCalculator, refinedCalculator, refinedId, roundCalculator, roundId, type CarPaceRefined } from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned } from '../shared/refine/support.ts';
import { basisOf, CAR_POPULATION, carValues, KEY, LIVE, merged, MY_TEAM, pushSession, storedOf, TAU_BETWEEN, TEAMS } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = (): AnyEstimator[] => [...(CAR_PACE_ESTIMATORS as readonly AnyEstimator[])];

/** Each car's learned offset (this file's own numbers, mean 0 over the ten teams), My Team's, the population's. */
const LEARNED: ProfileValues = {
  ...Object.fromEntries(TEAMS.map((t, i) => [t, { [KEY]: learned(0.001 * (i - 4.5), 0.0008) }])),
  [MY_TEAM]: { [KEY]: learned(-0.002, 0.002) },
  [CAR_POPULATION]: { [KEY]: learned(0, 0.015), [TAU_BETWEEN]: learned(0.002, 0.0005) },
};
const VALUES: ProfileValues = merged(carValues(), LEARNED);

/** The live practice: twenty AI cars and My Team's two, team 0 1 % faster than its learned value (what a moving value would follow). */
const OFFSETS: Record<ProfileId, number> = { ...Object.fromEntries(TEAMS.map((t, i) => [t, 0.001 * (i - 4.5)])), [MY_TEAM]: -0.002, 'car:0': -0.0145 };
const LIVE_SLICE = pushSession({ ref: 'live', kind: 'practice', rng: createRng(7), offsets: OFFSETS, myTeam: true, laps: 12 });
const ASSOCIATION = LIVE_SLICE.association as Association;

/** Three stored practices of the round, the same field, team 0 as fast as live. */
const BASIS: StoredSession[] = [1, 2, 3].map((i) => storedOf(pushSession({ ref: `b${i}`, kind: 'practice', rng: createRng(100 + i), offsets: OFFSETS, myTeam: true }), `b${i}`));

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

/** The round and refined calculator of each estimator, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<CarPaceRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: CAR_PACE_LIVE }), { ...view, outputs }));
  }
  const out = carPaceRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`car-pace-refined unknown: ${out.reason}`);
  return out.value;
};

/** Every car-pace value of `values`, by profile and key. */
const ownValues = (values: ProfileValues): [ProfileId, EntryKey, ProfileValue][] =>
  Object.entries(values).flatMap(([p, byKey]) => Object.entries(byKey).filter(([k]) => k.startsWith('car-pace.')).map(([k, v]) => [p, k, v] as [ProfileId, EntryKey, ProfileValue]));

/** Every car value of the snapshot passes through `out` unchanged (a value `out` holds equals the snapshot's), every car the association names present. */
const passesThrough = (out: DeepReadonly<CarPaceRefined>): void => {
  for (const car of [...TEAMS, MY_TEAM]) expect(out.byProfile[car]?.[KEY], car).toEqual(VALUES[car]?.[KEY]);
  for (const [p, k, v] of ownValues(VALUES)) {
    const got = out.byProfile[p]?.[k];
    if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
  }
};

describe('car-pace-refined (M8: unitRefinedCalculator over the car block)', () => {
  it("live tags: the estimator table's row (laps)", () => {
    expect(CAR_PACE_LIVE).toEqual(expect.arrayContaining([...LIVE]));
  });

  it("reads its estimator's refined output and the decisions", () => {
    expect(carPaceRefinedCalculator.id).toBe(CAR_PACE_REFINED);
    expect(ESTIMATORS().length).toBe(1);
    expect(carPaceRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it("registers its estimator's round and refined calculator (CAR_PACE_LEVEL_CALCULATORS)", () => {
    const ids = CAR_PACE_LEVEL_CALCULATORS.map((c) => c.id);
    expect(ESTIMATORS().length).toBe(1);
    for (const e of ESTIMATORS()) {
      expect(ids).toContain(roundId(e.id));
      expect(ids).toContain(refinedId(e.id));
    }
  });

  it('with no basis and no live data every car value is unchanged (kind 2): the ten teams, My Team, the car population', () => {
    expect(ESTIMATORS().length).toBe(1);
    passesThrough(runUnit(practiceView({ laps: false })));
  });

  it('no level, never refined: this practice’s laps and a basis of three stored practices, team 0 1 % faster than learned, move no car value (R24a, R30)', () => {
    expect(ESTIMATORS().length).toBe(1);
    passesThrough(runUnit(practiceView()));
    passesThrough(runUnit(practiceView({ basis: true })));
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    expect(ESTIMATORS().length).toBe(1);
    const full = practiceView({ basis: true });
    const kept = practiceView({ basis: true, upTo: 5 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 5_500, at: 5 * 90_000 } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  // batch 5's lesson (B5FIX; C41): with profiles, each registered calculator reads only what it declares
  it('each registered calculator reads only what it declares, with profiles and a basis (C41: the guarded view does not throw)', () => {
    const view = practiceView({ basis: true });
    let outputs = new Map(view.outputs);
    expect(CAR_PACE_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:')).length).toBe(1);
    for (const calc of CAR_PACE_LEVEL_CALCULATORS) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = fromScratch(calc, guarded) as { known: boolean };
      expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
    const guarded = guardedView({ ...view, outputs }, carPaceRefinedCalculator.reads, { unit: carPaceRefinedCalculator.id });
    expect(carPaceRefinedCalculator.compute(guarded).known).toBe(true);
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...practiceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(carPaceRefinedCalculator.compute(view).known).toBe(false);
  });
});
