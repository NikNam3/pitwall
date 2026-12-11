// Shared by the job feature tests (`strategy`, `sc-call`; simulator switch Task T, review B2, R92): the feature of a
// name, the calculators a job feature needs, and the run snapshot a replay of a recording without a snapshot sidecar
// enters (`declaredRunOf`, the run `withDeclaredProfiles` resolves). A job reads the race model's refined outputs (C39, C41; Task D's `startOf`), so the
// scheduler gets every calculator the feature's calculators and jobs read, transitively, from the shipped features,
// in place of a hand-kept upstream list.
import type { CalculatorId, Calculator, Dependency, EngineView } from '@pitwall/engine/readers';
import type { SchedulerInput } from '@pitwall/engine';
import { declaredRunOf } from '../../../../../test-support/builders/declared-profiles.ts';
import type { Feature } from '../../../src/features/feature.ts';
import { FEATURES } from '../../../src/features/index.generated.ts';

export function featureOf(name: string): Feature {
  const f = FEATURES.find((x) => x.name === name);
  if (f === undefined) throw new Error(`no ${name} feature in the generated feature index`);
  return f;
}

const calculatorReads = (reads: readonly Dependency[]): CalculatorId[] => reads.flatMap((r) => (typeof r === 'object' ? [r.calculator] : []));

/**
 * The calculators of `feature` and every calculator they and its jobs read, transitively, as the shipped features
 * register them (one per id).
 */
export function calculatorsFor(feature: Feature): Calculator[] {
  const byId = new Map<CalculatorId, Calculator>();
  for (const f of FEATURES) for (const c of f.calculators) if (!byId.has(c.id)) byId.set(c.id, c);
  const out = new Map<CalculatorId, Calculator>();
  const queue: CalculatorId[] = [...feature.calculators.map((c) => c.id), ...(feature.jobs ?? []).flatMap((j) => calculatorReads(j.reads))];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (out.has(id)) continue;
    const calc = feature.calculators.find((c) => c.id === id) ?? byId.get(id);
    if (calc === undefined) throw new Error(`no shipped feature registers the calculator ${id}`);
    out.set(id, calc);
    queue.push(...calculatorReads(calc.reads));
  }
  return [...out.values()];
}

/** The run's snapshots of `view`'s slots with every key its declared default (R92: a recording without a snapshot sidecar). */
export const declaredProfilesOf = (view: EngineView): SchedulerInput['profiles'] => declaredRunOf(view);
