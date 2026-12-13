// A compound no car holds a set of (the user's ruling 2026-12-12, TU; simulator switch Task GN; C3, C43, C62c): holding a
// set is a fact about the sets, and a compound without one is unavailable: no terms, no stop onto it, never a reason for
// the whole starting point to be unknown. The race model is the one owner of a compound's wear (R90; since Task G
// `tyre-model` reads the same values): where no set in view and no recorded lap shows the compound, the model holds no
// wear of it (`model.cars[k].wear[c]` null, no laps to the limit). Where something needs its values (a rival's odds give
// it a chance), TU's check answers `unknown('notReceived')` (`./missing-values.test.ts` for a type our car holds).
// The small generator race of `./support.ts` at the leader's lap 4, our cars' sets `SETS` without the soft; the generated
// rivals show no set and no lap records one, so no car holds a soft set.
import { NOISE_COMPOUNDS, tyreIndex, unknown, type StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { hasCompoundValues } from '../../src/race-forecast/field.ts';
import { hasStopAhead, rivalCompounds } from '../../src/race-monte-carlo/index.ts';
import { prepareStrategy, runStrategy, type StrategyInput } from '../../src/strategy/index.ts';
import { once, OURS, RACE, SETS, viewAt } from './support.ts';

const LAP = 4;
const SEED = 2_025;
const SOFT = NOISE_COMPOUNDS.indexOf('soft');

/** Our cars' sets without a soft. */
const NO_SOFT = SETS.filter((s) => s.visualCompound !== 'soft');

/** The view at the leader's lap `LAP` with our cars holding no soft set. */
const VIEW = once(() => viewAt(RACE(), LAP, { sets: Object.fromEntries(OURS.map((c) => [c, NO_SOFT])) }));

/** The prepared input; built once. */
const INPUT = once(() => prepareStrategy(VIEW()));

/** The prepared input's starting point; the test fails with its reason where it is unknown. */
function startOf(input: StrategyInput): StartingPoint {
  if (!input.start.known) throw new Error(`the starting point: unknown (${input.start.reason})`);
  return input.start.value;
}

/** The job's output on `input`, as the worker computes it (a structured clone, C51). */
const run = (input: StrategyInput) => runStrategy(structuredClone(input), createRng(SEED));

/** The stop window planted for a rival: a few laps ahead of the leader's lap, well before the flag. */
const WINDOW = { low: LAP + 3, mid: LAP + 4, high: LAP + 5 };

/**
 * `input` with every car whose rival compounds hold a soft given the next-compound odds medium and hard alone (so
 * nobody needs the soft); with `rival` ≥ 0, that car's stop window `WINDOW` and the odds `odds` (so it needs them).
 */
function planted(input: StrategyInput, rival: number, odds: Partial<Record<(typeof NOISE_COMPOUNDS)[number], number>>): StrategyInput {
  const start = startOf(input);
  const dry = { medium: 0.5, hard: 0.5 };
  const nextOdds = start.nextOdds.map((o, k) => (k === rival ? odds : rivalCompounds(start, k).includes('soft') ? dry : o));
  const at = (a: Int16Array, v: number): Int16Array => a.map((x, k) => (k === rival ? v : x));
  const value: StartingPoint =
    rival < 0 ? { ...start, nextOdds } : { ...start, nextOdds, stopLow: at(start.stopLow, WINDOW.low), stopMid: at(start.stopMid, WINDOW.mid), stopHigh: at(start.stopHigh, WINDOW.high) };
  if (rival >= 0) expect(hasStopAhead(value, rival), 'the precondition: the rival has a stop ahead').toBe(true);
  return { ...input, start: { ...input.start, value } } as StrategyInput;
}

/** The first rival (not ours) running. */
function rivalOf(start: StartingPoint): number {
  const ours = new Set<number>(OURS);
  const k = Array.from({ length: start.cars }, (_, i) => i).find((i) => !ours.has(i) && start.retired[i] === 0);
  if (k === undefined) throw new Error('the precondition: a running rival');
  return k;
}

describe('a compound no car holds a set of is unavailable, never a reason for the starting point to be unknown (user ruling 2026-12-12, TU; C3, C43)', { timeout: 120_000 }, () => {
  it('the precondition: no car holds a soft set and no lap records one', () => {
    const view = VIEW();
    for (const c of view.live.cars) {
      if (!c.tyres.sets.known) continue;
      expect(c.tyres.sets.value.sets.some((s) => s.visualCompound === 'soft'), `car ${c.id}`).toBe(false);
    }
    for (const l of view.history.laps) {
      expect(l.visualCompound, `car ${l.carId}'s lap ${l.lapNumber}`).not.toBe('soft');
      if (l.tyreSets?.known === true) expect(l.tyreSets.value.some((s) => s.visualCompound === 'soft'), `car ${l.carId}'s lap ${l.lapNumber}: its sets`).toBe(false);
    }
  });

  it("the starting point is known; the soft has no terms in any car's model and no laps to the limit; our sets hold none", () => {
    const start = startOf(INPUT());
    let running = 0;
    for (let k = 0; k < start.cars; k++) {
      if (start.retired[k] === 1 || start.model?.cars[k] == null) continue;
      running++;
      expect(hasCompoundValues(start.model, k, 'soft'), `car ${k}: no soft values`).toBe(false);
      expect(start.model.cars[k]?.wear.soft, `car ${k}: no soft wear`).toBeNull();
      expect(start.tyre.lapsToLimit[tyreIndex(k, SOFT)], `car ${k}: no fresh soft's laps to the limit`).toBe(-1);
      // the compound each car runs is built as before
      const own = NOISE_COMPOUNDS[start.compound[k] as number]!;
      expect(hasCompoundValues(start.model, k, own), `car ${k}: its ${own}'s values`).toBe(true);
    }
    expect(running, 'the precondition: running cars with a model').toBeGreaterThan(0);
    for (const car of OURS) expect((start.sets[car] ?? []).map((s) => s.compound), `car ${car}: its sets`).not.toContain('soft');
  });

  it("nobody needing the soft: our cars' plans are known and none stops onto it", () => {
    const input = planted(INPUT(), -1, {});
    const start = startOf(input);
    for (let k = 0; k < start.cars; k++) expect(rivalCompounds(start, k), `the precondition: car ${k} fits no soft`).not.toContain('soft');
    const out = run(input);
    for (const car of OURS) {
      const own = out[car];
      expect(own?.known, `car ${car}: ${JSON.stringify(own)}`).toBe(true);
      if (own?.known !== true) continue;
      expect(own.value.rows.length, `car ${car}: rows`).toBeGreaterThan(0);
      for (const row of own.value.rows) {
        expect(row.policy.startCompound, `car ${car}: a row's start`).not.toBe('soft');
        expect(row.policy.stops.map((s) => s.compound), `car ${car}: a row's stops`).not.toContain('soft');
      }
    }
  });

  it("a rival whose next-compound odds give the soft a chance: our cars' plans are unknown('notReceived')", () => {
    const input = INPUT();
    const out = run(planted(input, rivalOf(startOf(input)), { medium: 0.5, soft: 0.5 }));
    for (const car of OURS) expect(out[car], `car ${car}`).toEqual(unknown('notReceived'));
  });
});
