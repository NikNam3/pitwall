// Shared setup of the simulator switch's strategy-input tests (Task D; R92; reviews A5, B3, B13; C39, C41, C43): the
// refined and round calculators as of a view (`REFINED_AS_OF`, Task Q), and those outputs with a planted move, so a test
// sees which outputs (and which of their values, `live` or `next`) reach the starting point's point values.
import type { Known } from '@pitwall/domain';
import { asOfNow, runAsOf, type AsOfView, type CalculatorId, type EngineView } from '@pitwall/engine/readers';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';

/** The refined and round calculators' outputs as of `view` (`REFINED_AS_OF`, run on its as-of view with no output). */
export function refinedOutputsOf(view: EngineView | AsOfView): Map<CalculatorId, unknown> {
  const asOf: AsOfView = 'live' in view ? asOfNow(view) : view;
  return new Map(runAsOf(REFINED_AS_OF, { ...asOf, outputs: new Map() }));
}

/** A profile value as a refined output holds it: its value (`Known`) and the rest kept as they are. */
type Held = { value: Known<number> } & Record<string, unknown>;
/** A refined output's value as these tests read it: per profile and key its value, for `live` and for `next`. */
type Refined = Record<'live' | 'next', Record<string, Record<string, Held>>> & Record<string, unknown>;

/**
 * `outputs` with every known value of every `refined:` output's `target` values (`live`: the race's; `next`: the next
 * session's, planning's) times `factor`, the other target as it was: a planted move the point values follow only when
 * the builder reads that target from the outputs it is given.
 */
export function movedRefined(outputs: ReadonlyMap<CalculatorId, unknown>, target: 'live' | 'next', factor: number): Map<CalculatorId, unknown> {
  const out = new Map(outputs);
  for (const [id, o] of outputs) {
    if (!id.startsWith('refined:')) continue;
    const k = o as Known<Refined>;
    if (!k.known) continue;
    const moved = Object.fromEntries(
      Object.entries(k.value[target]).map(([profile, byKey]) => [
        profile,
        Object.fromEntries(Object.entries(byKey).map(([key, v]) => [key, v.value.known ? { ...v, value: { ...v.value, value: v.value.value * factor } } : v])),
      ]),
    );
    out.set(id, { ...k, value: { ...k.value, [target]: moved } });
  }
  return out;
}
