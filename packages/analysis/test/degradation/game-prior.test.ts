// `degradation`'s filter prior from the game's tyre sets (SP4.3c Task 12, research 22 §1.6, §2; fix round 2, C43;
// simulator switch Task G ruling Q1 a): ν starts at the game's loss per % of the fitted set, read against the fresh set
// the one shared rule picks (`bestFreshSet` of `shared/tyre-prior.ts`, never a copy in degradation), times the race
// model's mean wear rate on that set (one owner, C43). The rate is planted in the view's empty run snapshot
// (`withModelValues`, `plantedRate`: R92; no profile file, no data dir, C84); a view without profiles starts at the
// config default. The shared module is spied (its real functions run) to see degradation call the pick.
import { known, type LapRecord, type TyreSet } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { degradationCalculator } from '../../src/degradation/calculator.ts';
import { DEGRADATION_CONFIG } from '../../src/degradation/index.ts';
import * as prior from '../../src/shared/tyre-prior.ts';
import { guardedQuick } from '../situated.ts';
import { liveSets, modelView, plantedRate, tyreSet, withModelValues } from '../tyre-model/support.ts';
import { stintLaps } from './support.ts';

/** The real `bestFreshSet`, once the mock factory has loaded the module. */
const shared = vi.hoisted(() => ({ real: undefined as ((...a: unknown[]) => unknown) | undefined }));
/** Calls the real pick. */
const callReal = (...a: unknown[]): unknown => shared.real?.(...a);

vi.mock('../../src/shared/tyre-prior.ts', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  shared.real = actual['bestFreshSet'] as ((...a: unknown[]) => unknown) | undefined;
  return { ...actual, bestFreshSet: vi.fn((...a: unknown[]) => callReal(...a)) };
});

const calc = guardedQuick(degradationCalculator);

/** The fitted set's usable life in laps (the race model's mean rate reads it, math §2.2). */
const LIFE = 28;

/** Laps 1–3 of AI car 0 on a medium C3, every lap carrying `sets` (the game's sets as the lap record holds them). */
function baseWith(sets: TyreSet[]): EngineView {
  const laps: LapRecord[] = stintLaps({ from: 1, to: 3, visual: 'medium', actual: 'C3' }).map((l) => ({ ...l, tyreSets: known(sets, l.completedAt) }));
  return modelView([{ id: 0, compound: 'medium', sets: liveSets(sets) }], { laps });
}

/** `baseWith(sets)` on its empty run snapshot, car 0's mean wear rate on medium planted at `ratePct` % per lap. */
function viewWith(sets: TyreSet[], ratePct: number): EngineView {
  const base = baseWith(sets);
  return withModelValues(base, plantedRate(base, 0, 'medium', ratePct, LIFE));
}

/** The start prior's ν of car 0's first stint. */
const startNu = (view: EngineView): number => {
  const stint = Object.values(calc.compute(view).stints)[0]?.[0];
  if (stint === undefined) throw new Error('no stint');
  return stint.startPrior.nuMsPerLap;
};

/** The spied pick. */
const pick = (): Mock => (prior as unknown as { bestFreshSet: Mock }).bestFreshSet;

/** The fitted medium at 20 % of these tests. */
const fitted = (): TyreSet => tyreSet('medium', { fitted: true, wearPct: 20, usableLifeLaps: LIFE, lapDeltaMs: 0 });

describe('degradation: the game prior = the game`s loss per % × the race model`s mean wear rate (Task G ruling Q1 a, C43)', () => {
  beforeEach(() => {
    pick().mockReset();
    pick().mockImplementation((...a: unknown[]) => callReal(...a));
  });

  it('ν starts at the game`s loss per % (fitted against bestFreshSet`s set) × the planted mean rate; degradation calls bestFreshSet', () => {
    const sets = [
      fitted(),
      // the fastest fresh medium: −1,140 ms → 57 ms/% at 20 %
      tyreSet('medium', { lapDeltaMs: -1_140 }),
      // faster, but no fresh set (worn, unavailable): the shared rule leaves them out
      tyreSet('medium', { wearPct: 3, lapDeltaMs: -3_000 }),
      tyreSet('medium', { available: false, lapDeltaMs: -2_500 }),
      // another compound
      tyreSet('soft', { lapDeltaMs: -4_000 }),
    ];
    expect(startNu(viewWith(sets, 2.4))).toBeCloseTo(57 * 2.4, 6);
    expect(pick()).toHaveBeenCalled();
    // asked for the fitted set's compound over the lap record's sets
    expect(pick().mock.calls.some((c: unknown[]) => c[1] === 'medium' && Array.isArray(c[0]) && (c[0] as unknown[]).length === sets.length)).toBe(true);
  });

  it('ν follows the race model`s rate: another planted rate scales it alike', () => {
    const sets = [fitted(), tyreSet('medium', { lapDeltaMs: -1_140 })];
    expect(startNu(viewWith(sets, 1.5))).toBeCloseTo(57 * 1.5, 6);
    expect(startNu(viewWith(sets, 3.2))).toBeCloseTo(57 * 3.2, 6);
  });

  it('the start follows the shared pick: what bestFreshSet returns is the set the loss is read against', () => {
    const sets = [fitted(), tyreSet('medium', { lapDeltaMs: -1_140 }), tyreSet('medium', { lapDeltaMs: -1_500 })];
    // the real pick: −1,500 → 75 ms/%
    expect(startNu(viewWith(sets, 2.4))).toBeCloseTo(75 * 2.4, 6);
    // the pick made to return the slower set (as tyre-model's rule does with the game's fitted index on the faster
    // one): degradation follows it, so the rule is the shared one alone
    pick().mockImplementation((s: readonly TyreSet[]) => s[1]);
    expect(startNu(viewWith(sets, 2.4))).toBeCloseTo(57 * 2.4, 6);
  });

  it('a view without profiles has no mean rate: ν starts at the config default (C3)', () => {
    const sets = [fitted(), tyreSet('medium', { lapDeltaMs: -1_140 })];
    expect(startNu(baseWith(sets))).toBe(DEGRADATION_CONFIG.defaults.defaultNuMsPerLap);
  });
});
