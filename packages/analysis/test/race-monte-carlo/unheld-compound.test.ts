// A rival's compound choices never name a compound the race model holds no values for (simulator switch, group
// {C, D, T} fix round; review A8: such a compound is never offered to a policy; C3). `rivalNextCompound` (the odds'
// likeliest, else the compound rule's), the type switch (the game's delta, else the lap model's first-faster type) and
// so `rivalPlainPolicy` and the Monte Carlo's scenario rivals choose among the compounds every car's model holds: a
// compound without values is passed over as one without a chance. Hand-built starting points with the rivals' plans
// (`./rival-plan.ts`, as `rival-plain-policy.test.ts`).
import { known, type LapModelParams, type NoiseCompound, type Policy, type StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { drawnScenario, rivalNextCompound, type WeatherLap } from '../../src/race-monte-carlo/index.ts';
import { rivalPlainPolicy } from '../../src/race-monte-carlo/rivals.ts';
import { LAP_MODEL, startingPoint } from '../race-forecast/start.ts';
import { withRivalPlans, type PlannedStart } from './rival-plan.ts';
import { mcInput, NO_STOP } from './support.ts';

/** Compound offsets and wetness slopes under which a wet track makes the inter, then the wet, faster than a slick. */
const MODEL: LapModelParams = {
  ...LAP_MODEL,
  compoundOffsetMs: { soft: -500, medium: 0, hard: 500, inter: 5_000, wet: 9_000 },
  wetnessMsPerMs: { slick: 1, inter: 0.5, wet: 0.25 },
};

const LAP = 4;
const TOTAL = 30;
const MID = 12;

/** `start` with `compounds` unheld: no car's model holds lap values or wear of them (review A8). */
function without<S extends StartingPoint>(start: S, compounds: readonly NoiseCompound[]): S {
  const model = start.model!;
  const drop = <T>(r: Record<NoiseCompound, T | null>): Record<NoiseCompound, T | null> => ({ ...r, ...Object.fromEntries(compounds.map((c) => [c, null])) });
  return { ...start, model: { ...model, cars: model.cars.map((m) => (m === null ? null : { ...m, lap: drop(m.lap), wear: drop(m.wear) })) } };
}

/** The compounds car slot `k`'s model holds lap values of. */
const heldBy = (start: StartingPoint, k: number): NoiseCompound[] =>
  Object.entries(start.model!.cars[k]!.lap)
    .filter(([, v]) => v !== null)
    .map(([c]) => c as NoiseCompound);

/**
 * Leader on lap 4 of 30. Slot 0: ours (it has sets). Slot 1: on mediums, window 12, owes a stop, odds all hard, its
 * inter delta below 0 on lap 4 (a switch to inters). Slot 2: on softs, owes a stop, window 12, odds 70 % hard, 30 %
 * medium. Slot 3: on mediums, owes nothing, no stop before the flag. Slot 4: on mediums, owes a stop, window 12, no odds.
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
    1: { window: [MID, MID, MID], owesStop: true, odds: { hard: 1 }, switchAt: { lap: LAP, to: 'inter' } },
    2: { window: [MID, MID, MID], owesStop: true, odds: { hard: 0.7, medium: 0.3 } },
    3: { window: [TOTAL, TOTAL, TOTAL], owesStop: false },
    4: { window: [MID, MID, MID], owesStop: true },
  });
}

/** A world over laps `LAP` … `TOTAL`: wetness 0 until `fromLap`, then `wetnessMs`. */
function world(fromLap: number, wetnessMs: number): WeatherLap[] {
  return Array.from({ length: TOTAL - LAP + 1 }, (_, i) => {
    const lap = LAP + i;
    return { lap, rain: lap >= fromLap, wetnessMs: lap >= fromLap ? wetnessMs : 0 };
  });
}

/** Every stop of `policy` lands on a compound car slot `k` holds values of. */
function expectHeld(start: StartingPoint, k: number, policy: Policy | undefined, what: string): void {
  const held = heldBy(start, k);
  for (const s of policy?.stops ?? []) expect(held, `${what}: slot ${k} stops onto ${s.compound}`).toContain(s.compound);
}

describe('a rival never boxes onto a compound the race model holds no values for (review A8; C3)', () => {
  it("rivalNextCompound: the odds' likeliest held compound; without one, the compound rule among the held ones", () => {
    const start = without(field(), ['hard']);
    for (const k of [1, 2, 4]) expect(heldBy(start, k), `slot ${k}`).toContain(rivalNextCompound(start, k));
    // odds 70 % hard (unheld), 30 % medium: the medium
    expect(rivalNextCompound(start, 2)).toBe('medium');
    // owing the second dry compound on mediums, the hard unheld: the other held dry compound
    expect(rivalNextCompound(start, 4)).toBe('soft');
  });

  it('the type switch: never onto an unheld inter or wet, whether the game\'s delta or the lap model calls it', () => {
    for (const unheld of [['inter'], ['inter', 'wet']] as const) {
      const start = without(field(), unheld);
      for (const k of [1, 2, 3, 4]) {
        for (const w of [null, world(8, 12_000), world(8, 40_000)]) expectHeld(start, k, rivalPlainPolicy(start, k, w), `${unheld.join('+')} unheld`);
      }
    }
  });

  it("the Monte Carlo's scenario rivals, under a forecast of rain: every stop onto a held compound", () => {
    const wet: StartingPoint = { ...field(), weather: known({ byLap: Array.from({ length: TOTAL - LAP + 1 }, (_, i) => ({ lap: LAP + i, rainPct: 100 })), accuracy: 'perfect' }, 0) };
    const start = without(wet, ['hard', 'inter']);
    for (let id = 1; id <= 20; id++) {
      const { rivals } = drawnScenario(mcInput(start, { 0: [NO_STOP] }), createRng(5), id);
      for (const k of [1, 2, 3, 4]) expectHeld(start, k, rivals[k], `scenario ${id}`);
    }
  });
});
