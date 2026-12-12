// A tyre type the race model holds no values for is missing data, never "no set of it" (the user's ruling 2026-12-12,
// answer (a); simulator switch Task TU; C3, C43, C62c): while no tyre role names the type (before the association
// decision that names a late type, Task TB), `model.cars[k].lap[c]` and `.wear[c]` are null; whatever needs them is
// `unknown('notReceived')` with that reason, and nothing is dropped.
//  - Our car holding a set of such a type: the best plan might use it, so the DP's solution and every plan result for
//    that car are `unknown('notReceived')`; the set stays in the starting point (holding is the sets' fact).
//  - A rival whose next-compound odds give such a type a chance above 0: the Monte Carlo forecast is
//    `unknown('notReceived')` for every car of ours it plays.
//  - Once the type's role is named (its values arrive), both are known again.
// The small generator race of `./support.ts` at the leader's lap 4 (every stop ahead), the player holding a new inter set
// besides `SETS` (so the empty run snapshot's start association names the inter, C62c); the unnamed case is the same
// view with the inter's tyre role taken out of the association (`withoutTyreRole`). The rival case plants a rival's stop
// window and odds in the prepared starting point and takes the inter set out of our sets, so only the rival needs the
// inter.
import { ActualCompound, unknown, type CarId, type StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { hasStopAhead } from '../../src/race-monte-carlo/index.ts';
import { prepareStrategy, runStrategy, type StrategyInput } from '../../src/strategy/index.ts';
import { INTER_SET, once, OURS, PLAYER, RACE, SETS, TEAMMATE, viewAt, withoutTyreRole } from './support.ts';

const LAP = 4;
const SEED = 2_025;

/** The view with the player's inter set, its role named (the inter's values in the race model). */
const NAMED = once(() => viewAt(RACE(), LAP, { sets: { [PLAYER]: [...SETS, INTER_SET] } }));
/** The same view before the inter's role is named: the race model holds no inter values. */
const UNNAMED = once(() => withoutTyreRole(NAMED(), ActualCompound.inter));

const NOT_RECEIVED = unknown('notReceived');

/** The prepared input's starting point; the test fails with its reason where it is unknown. */
function startOf(input: StrategyInput): StartingPoint {
  if (!input.start.known) throw new Error(`the starting point: unknown (${input.start.reason})`);
  return input.start.value;
}

/** Whether car `car`'s sets in `start` hold an inter. */
const holdsInter = (start: StartingPoint, car: CarId): boolean => (start.sets[car] ?? []).some((s) => s.compound === 'inter');

/** The job's output on `input`, as the worker computes it (a structured clone, C51). */
const run = (input: StrategyInput) => runStrategy(structuredClone(input), createRng(SEED));

/** The stop window planted for the rival: a few laps ahead of the leader's lap, well before the flag. */
const WINDOW = { low: LAP + 3, mid: LAP + 4, high: LAP + 5 };

/**
 * `input` with our cars' inter sets taken out (so only the rival needs the inter's values) and, for `rival`, its stop
 * window `WINDOW` and its next-compound odds `odds`; `odds` null leaves every rival as it is.
 */
function planted(input: StrategyInput, rival: number, odds: StartingPoint['nextOdds'][number]): StrategyInput {
  const start = startOf(input);
  const sets: StartingPoint['sets'] = Object.fromEntries(Object.entries(start.sets).map(([car, own]) => [car, (own ?? []).filter((s) => s.compound !== 'inter')]));
  if (odds === null) return { ...input, start: { ...input.start, value: { ...start, sets } } } as StrategyInput;
  const at = (a: Int16Array, v: number): Int16Array => a.map((x, k) => (k === rival ? v : x));
  const value: StartingPoint = {
    ...start,
    sets,
    stopLow: at(start.stopLow, WINDOW.low),
    stopMid: at(start.stopMid, WINDOW.mid),
    stopHigh: at(start.stopHigh, WINDOW.high),
    nextOdds: start.nextOdds.map((o, k) => (k === rival ? odds : o)),
  };
  expect(hasStopAhead(value, rival), 'the precondition: the rival has a stop ahead').toBe(true);
  return { ...input, start: { ...input.start, value } } as StrategyInput;
}

/** The first rival (not ours) running. */
function rivalOf(start: StartingPoint): number {
  const ours = new Set<number>(OURS);
  const k = Array.from({ length: start.cars }, (_, i) => i).find((i) => !ours.has(i) && start.retired[i] === 0);
  if (k === undefined) throw new Error('the precondition: a running rival');
  return k;
}

describe('a tyre type the race model holds no values for is missing data, never "no set" (user ruling 2026-12-12; C3)', { timeout: 120_000 }, () => {
  it("our car holds a set of it: the set stays in the starting point, the car's plans are unknown('notReceived'); the teammate's are not", () => {
    const input = prepareStrategy(UNNAMED());
    const start = startOf(input);
    expect(start.model?.cars[PLAYER]?.lap.inter, 'the precondition: no inter values').toBeNull();
    expect(holdsInter(start, PLAYER), 'the inter set is kept').toBe(true);
    const out = run(input);
    expect(out[PLAYER]).toEqual(NOT_RECEIVED);
    expect(out[TEAMMATE]?.known, 'the teammate holds no inter set').toBe(true);
  });

  it("once the inter's role is named, the car's plans are known again", () => {
    const input = prepareStrategy(NAMED());
    const start = startOf(input);
    expect(start.model?.cars[PLAYER]?.lap.inter, "the inter's values").not.toBeNull();
    expect(holdsInter(start, PLAYER)).toBe(true);
    const out = run(input);
    for (const car of OURS) expect(out[car]?.known, `car ${car}`).toBe(true);
  });

  it("a rival whose next-compound odds give it a chance: the forecast is unknown('notReceived') for our cars; known once the role is named", () => {
    const unnamed = prepareStrategy(UNNAMED());
    const rival = rivalOf(startOf(unnamed));
    const odds = { medium: 0.5, inter: 0.5 };
    const out = run(planted(unnamed, rival, odds));
    for (const car of OURS) expect(out[car], `car ${car}`).toEqual(NOT_RECEIVED);

    const named = prepareStrategy(NAMED());
    const known = run(planted(named, rival, odds));
    for (const car of OURS) expect(known[car]?.known, `car ${car}, the role named`).toBe(true);
  });

  it('nobody needing the type: the missing values change nothing (the forecast is known)', () => {
    const out = run(planted(prepareStrategy(UNNAMED()), -1, null));
    for (const car of OURS) expect(out[car]?.known, `car ${car}`).toBe(true);
  });
});
