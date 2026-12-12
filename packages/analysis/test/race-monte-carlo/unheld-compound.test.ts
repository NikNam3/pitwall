// A rival's next compound is its odds' and the compound rule's, whatever the race model holds values of (the user's
// ruling 2026-12-12, answer (a); simulator switch Task TU; C3, C43). Ported from the group {C, D, T} fix round's test
// (review A8), whose rule (a compound without values passed over as one without a chance) is deleted: a type the race
// model holds no values for is missing data, never "no chance", and whatever needs its values is
// `unknown('notReceived')` (the strategy job's `../strategy/missing-values.test.ts`). The rivals' filter decides nothing
// from the model's values. Hand-built starting points with the rivals' plans (`./rival-plan.ts`, as
// `rival-plain-policy.test.ts`).
import { type LapModelParams, type NoiseCompound, type StartingPoint } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { rivalNextCompound } from '../../src/race-monte-carlo/index.ts';
import { LAP_MODEL, startingPoint } from '../race-forecast/start.ts';
import { withRivalPlans, type PlannedStart } from './rival-plan.ts';

/** Compound offsets and wetness slopes under which a wet track makes the inter, then the wet, faster than a slick. */
const MODEL: LapModelParams = {
  ...LAP_MODEL,
  compoundOffsetMs: { soft: -500, medium: 0, hard: 500, inter: 5_000, wet: 9_000 },
  wetnessMsPerMs: { slick: 1, inter: 0.5, wet: 0.25 },
};

const LAP = 4;
const TOTAL = 30;
const MID = 12;

/** `start` with `compounds` without values: no car's model holds lap values or wear of them. */
function without<S extends StartingPoint>(start: S, compounds: readonly NoiseCompound[]): S {
  const model = start.model!;
  const drop = <T>(r: Record<NoiseCompound, T | null>): Record<NoiseCompound, T | null> => ({ ...r, ...Object.fromEntries(compounds.map((c) => [c, null])) });
  return { ...start, model: { ...model, cars: model.cars.map((m) => (m === null ? null : { ...m, lap: drop(m.lap), wear: drop(m.wear) })) } };
}

/**
 * Leader on lap 4 of 30. Slot 0: ours (it has sets). Slot 1: on mediums, window 12, owes a stop, odds all hard. Slot 2:
 * on softs, owes a stop, window 12, odds 70 % hard, 30 % medium. Slot 3: on mediums, owes nothing, no stop before the
 * flag. Slot 4: on mediums, owes a stop, window 12, no odds.
 */
function field(): PlannedStart {
  const start = startingPoint({
    lap: LAP,
    lapsTotal: TOTAL,
    ours: [0],
    lapModel: MODEL,
    cars: [{ gapMs: 0 }, { gapMs: 3_000 }, { gapMs: 6_000, compound: 'soft' }, { gapMs: 9_000 }, { gapMs: 12_000 }],
  });
  return withRivalPlans(start, {
    1: { window: [MID, MID, MID], owesStop: true, odds: { hard: 1 } },
    2: { window: [MID, MID, MID], owesStop: true, odds: { hard: 0.7, medium: 0.3 } },
    3: { window: [TOTAL, TOTAL, TOTAL], owesStop: false },
    4: { window: [MID, MID, MID], owesStop: true },
  });
}

describe("a rival's next compound is decided without the race model's values (user ruling 2026-12-12; C3)", () => {
  it('the same next compound whether or not the model holds values of it', () => {
    const held = field();
    const unheld = without(held, ['hard']);
    for (const k of [1, 2, 3, 4]) expect(rivalNextCompound(unheld, k), `slot ${k}`).toBe(rivalNextCompound(held, k));
    // the precondition: the odds and the compound rule name the hard
    expect(rivalNextCompound(unheld, 1)).toBe('hard');
    expect(rivalNextCompound(unheld, 2)).toBe('hard');
  });
});
