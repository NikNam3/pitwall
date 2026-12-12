// `sc-call` when our car holds a set of a tyre type the race model holds no values for (the user's ruling 2026-12-12,
// answer (a); simulator switch Task TU; C3): the best call might box onto that set, so every option of every block is
// `unknown('notReceived')`, with that reason, never "no set"; once the type's role is named (its values arrive) the call
// is known again. The green view of `./support.ts` with the player holding a new inter set besides `SETS` (the empty run
// snapshot's start association names the inter, C62c); the unnamed case takes the inter's tyre role out of the
// association (`withoutTyreRole`), after `withScCall` (which enters the empty snapshot itself).
import { ActualCompound, unknown } from '@pitwall/domain';
import { createRng, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { SC_CALL } from '../../src/sc-call/index.ts';
import { run, type ScCallInput } from '../../src/sc-call/job.ts';
import { guardedQuick } from '../situated.ts';
import { INTER_SET, once, SETS, withoutTyreRole } from '../strategy/support.ts';
import { JOB_UNITS } from '../units.ts';
import { callOf, GREEN, KNOWN_FIELDS, LAP, PLAYER, scViewAt } from './support.ts';

const SEED = 1_808_224_301;

/** The job's `prepare` as the bridge's trigger calculator runs it, through its guarded view (C41). */
const prepare = (() => {
  const unit = JOB_UNITS.find((u) => u.id === SC_CALL);
  if (unit === undefined) throw new Error('sc-call is no job unit');
  const guarded = guardedQuick(unit);
  return (view: EngineView): ScCallInput => guarded.compute(view) as ScCallInput;
})();

/** The player's call on `view`, as the worker computes it (a structured clone of the input, C51). */
const callOn = (view: EngineView) => callOf(run(structuredClone(prepare(view)), createRng(SEED)), PLAYER);

const NAMED = once(() => scViewAt(GREEN(), LAP, { sets: { [PLAYER]: [...SETS, INTER_SET] } }));
const UNNAMED = once(() => withoutTyreRole(NAMED(), ActualCompound.inter));

describe("sc-call: our car's set of a type without values (user ruling 2026-12-12; C3)", { timeout: 120_000 }, () => {
  it("every option of every block is unknown('notReceived')", () => {
    const call = callOn(UNNAMED());
    expect(call.blocks.length, 'the precondition: blocks shown').toBeGreaterThan(0);
    for (const block of call.blocks) {
      for (const option of block.options) {
        for (const field of KNOWN_FIELDS) expect(option[field], `${block.condition}: ${option.answer}.${field}`).toEqual(unknown('notReceived'));
      }
    }
  });

  it("once the inter's role is named, a known expected position for staying out", () => {
    const call = callOn(NAMED());
    expect(call.blocks.length).toBeGreaterThan(0);
    for (const block of call.blocks) {
      const stay = block.options.find((o) => o.answer === 'stay');
      expect(stay?.ePos.known, `${block.condition}: stay`).toBe(true);
    }
  });
});
