// Each view-taking reader stays a wrapper over its builder on the view's point values (simulator switch Task B; C43: one
// owner per value): `lapValuesOf`, `wearRateFromProfiles`, `imperfectionFromProfiles`, `passCurveFromProfiles`,
// `stopCostCalculator` and `raceHazardFromProfiles` give what `lapValuesFrom`, `wearRateFrom`, `imperfectionFrom`,
// `passLevelFrom`, `stopCostFrom` and `hazardTableFrom` give on `modelValuesOf(pointValuesOf(view, rolesOf(view),
// 'live'))`. One generic test over the pairs, on a 20-car race whose refined outputs hold distinct values per profile and
// key (the declared run snapshot, each value moved by its own factor). An inter or wet lap is the medium's (R92): the
// old readers' inter and wet paths are not paired.
import { ActualCompound, carId, known, type CarId, type EntryKey, type Known, type ModelContext, type ModelRoles, type NoiseCompound, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { asOfNow, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { imperfectionFrom, imperfectionFromProfiles } from '../../../src/driver-noise/from-profiles.ts';
import { lapValuesFrom, lapValuesOf, type DriverRole } from '../../../src/lap-model/from-profiles.ts';
import { hazardTableFrom, raceHazardFromProfiles } from '../../../src/race-hazard/from-profiles.ts';
import { passCurveFromProfiles, passLevelFrom } from '../../../src/race-interaction/from-profiles.ts';
import { modelValuesOf, pointValuesOf, type ModelValues } from '../../../src/shared/model-values/index.ts';
import { stopCostCalculator, stopCostFrom } from '../../../src/stop-cost/index.ts';
import { usableLifeOf, wearRateFrom, wearRateFromProfiles } from '../../../src/tyre-model/from-profiles.ts';
import { contextOf, declaredRaceView, HUMAN_SLOT, known$, rolesOfView, tyreCode, withRefinedOutputs } from './support.ts';

/** A factor in [0.9, 1.1) per profile and key, so no two values coincide by accident. */
const factorOf = (profile: ProfileId, key: EntryKey): number => {
  let h = 2166136261;
  for (const ch of `${profile}|${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return 0.9 + (h % 2000) / 10_000;
};

const moved = (profile: ProfileId, key: EntryKey, v: ProfileValue): ProfileValue => (v.value.known ? { ...v, value: known(v.value.value * factorOf(profile, key), v.value.at) } : v);

const VIEW: EngineView = withRefinedOutputs(declaredRaceView(), moved);
const ROLES: ModelRoles = rolesOfView(VIEW);
const M: ModelValues = modelValuesOf(known$(pointValuesOf(asOfNow(VIEW), ROLES, 'live'), 'points'));

/** The context's usable lives from `usableLifeOf` (the owner the context reads, review B10), for `car`. */
const contextFor = (car: CarId): ModelContext => {
  const asOf = asOfNow(VIEW);
  const life = (c: NoiseCompound): number | null => {
    const l = usableLifeOf(asOf, car, c);
    return l.known ? l.value : null;
  };
  return contextOf(VIEW, { usableLifeLaps: { soft: life('soft'), medium: life('medium'), hard: life('hard'), inter: life('inter'), wet: life('wet') } });
};

const SLICK_OF: Readonly<Record<'soft' | 'medium' | 'hard', ActualCompound>> = { soft: ActualCompound.C4, medium: ActualCompound.C3, hard: ActualCompound.C2 };

/** The cars the pairs run on: two AI cars (on different compounds) and the person. */
const CARS: readonly CarId[] = [carId(0), carId(7), carId(HUMAN_SLOT)];
/** The driver roles a car has a profile for: an AI car both (its human role unassigned: driver defaults), the person's car its human role only. */
const rolesOfCar = (car: CarId): readonly DriverRole[] => (car === HUMAN_SLOT ? ['human'] : ['ai', 'human']);

/** A pair: what the view reader gives, what the builder gives on the view's point values, both as one comparable Known. */
type Pair = { name: string; cases: { what: string; wrapper: () => Known<unknown>; from: () => Known<unknown> }[] };

const k = <T, U>(x: Known<T>, f: (v: T) => U): Known<U> => (x.known ? known(f(x.value), x.at) : x);

const PAIRS: readonly Pair[] = [
  {
    name: 'lapValuesOf ↔ lapValuesFrom',
    cases: CARS.flatMap((car) =>
      rolesOfCar(car).flatMap((role) =>
        (['soft', 'medium', 'hard'] as const).map((c) => ({
          what: `car ${car} ${role} ${c}`,
          wrapper: () => lapValuesOf(VIEW, car, role, SLICK_OF[c]),
          from: () => lapValuesFrom(M, ROLES, car, role, c),
        })),
      ),
    ),
  },
  {
    name: 'wearRateFromProfiles ↔ wearRateFrom (green, and SC and VSC by the neutralised factors)',
    cases: CARS.flatMap((car) =>
      (['soft', 'medium', 'hard'] as const).flatMap((c) =>
        (['green', 'sc', 'vsc'] as const).map((condition) => ({
          what: `car ${car} ${c} ${condition}`,
          wrapper: () => k(wearRateFromProfiles(VIEW, car, tyreCode(ROLES, c), condition), (w) => w.ratePct),
          from: () => k(wearRateFrom(M, ROLES, contextFor(car), car, c), (w) => w.ratePct * (condition === 'sc' ? w.scFactor : condition === 'vsc' ? w.vscFactor : 1)),
        })),
      ),
    ),
  },
  {
    name: 'imperfectionFromProfiles ↔ imperfectionFrom',
    cases: CARS.map((car) => ({
      what: `car ${car}`,
      wrapper: () =>
        k(imperfectionFromProfiles(VIEW, car), (i) => ({
          scale: known$(i.scale),
          shape: known$(i.shape),
          bigRatePerLap: known$(i.bigRatePerLap),
          bigSizeMs: known$(i.bigSize.medianMs),
          retireRatePerLap: known$(i.retireRatePerLap),
        })),
      from: () => k(imperfectionFrom(M, ROLES, car), ({ scale, shape, bigRatePerLap, bigSizeMs, retireRatePerLap }) => ({ scale, shape, bigRatePerLap, bigSizeMs, retireRatePerLap })),
    })),
  },
  {
    name: 'passCurveFromProfiles ↔ passLevelFrom (level = −passDifficulty + the follower\'s racecraft)',
    cases: CARS.map((follower) => ({
      what: `follower ${follower}`,
      wrapper: () => k(passCurveFromProfiles(VIEW, { follower, leader: carId(1) }), (c) => c.level),
      from: () => k(passLevelFrom(M, ROLES, follower), (p) => -p.passDifficulty + p.racecraft),
    })),
  },
  {
    name: 'stopCostCalculator ↔ stopCostFrom',
    cases: CARS.flatMap((car) =>
      (['green', 'vsc', 'sc'] as const).map((condition) => ({
        what: `car ${car} ${condition}`,
        wrapper: () => k(stopCostCalculator.compute(VIEW), (costs) => valuesOfCost(costs[car]?.[condition])),
        from: () => k(stopCostFrom(M, ROLES, car, condition), (c) => valuesOfCost(c)),
      })),
    ),
  },
  {
    name: 'raceHazardFromProfiles ↔ hazardTableFrom (from lap 1, the lobby at standard)',
    cases: [
      {
        what: 'the race from lap 1',
        wrapper: () => k(raceHazardFromProfiles(asOfNow(VIEW), 'live'), (h) => ({ byLap: h.byLap, durationLaps: h.durationLaps })),
        from: () => k(hazardTableFrom(M, ROLES, contextFor(carId(0))), (h) => ({ byLap: h.byLap, durationLaps: h.durationLaps })),
      },
    ],
  },
];

/** A stop cost's values (each `Known` unwrapped), for comparing the calculator's with the builder's. */
function valuesOfCost(c: { laneMs: Known<number>; inLapShare: Known<number>; releaseGapMs: Known<number>; stationary: Known<unknown> } | undefined): unknown {
  if (c === undefined) return undefined;
  const v = (x: Known<unknown>): unknown => (x.known ? x.value : `unknown:${x.reason}`);
  return { laneMs: v(c.laneMs), inLapShare: v(c.inLapShare), releaseGapMs: v(c.releaseGapMs), stationary: v(c.stationary) };
}

/** `a` and `b` equal, numbers to 1e-9 relative. */
function expectClose(a: unknown, b: unknown, path: string): void {
  if (typeof a === 'number' && typeof b === 'number') {
    expect(Math.abs(a - b), `${path}: ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
    return;
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    expect(a, path).toEqual(b);
    return;
  }
  expect(Object.keys(a).sort(), path).toEqual(Object.keys(b).sort());
  for (const key of Object.keys(a)) expectClose((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`);
}

describe('each view wrapper equals its builder on the view\'s point values (C43; simulator switch Task B)', () => {
  it.each(PAIRS.map((p) => [p.name, p] as const))('%s', (_name, pair) => {
    let knownCases = 0;
    for (const c of pair.cases) {
      const wrapper = c.wrapper();
      const from = c.from();
      expect(from.known, `${c.what}: known`).toBe(wrapper.known);
      if (!wrapper.known || !from.known) continue;
      knownCases++;
      expectClose(wrapper.value, from.value, c.what);
    }
    // the race's values are all known: every case compares numbers, none passes by both being unknown
    expect(knownCases).toBe(pair.cases.length);
  });
});
