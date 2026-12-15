// Shared by the job feature tests (`strategy`, `sc-call`, `undercut`, `pit-sweep`; simulator switch Task T, review B2,
// R92): the feature of a name, the calculators a job feature needs, the run snapshot a replay of a recording without a
// snapshot sidecar enters (`declaredRunOf`, the run `withDeclaredProfiles` resolves), and the job's input on one view as
// the scheduler prepares it (`preparedOn`). A job reads the race model's refined outputs (C39, C41; Task D's `startOf`),
// so the scheduler gets every calculator the feature's calculators and jobs read, transitively, from the shipped
// features, in place of a hand-kept upstream list.
import type { TopicName } from '@pitwall/contracts';
import type { CalculatorId, Calculator, Dependency, EngineView } from '@pitwall/engine/readers';
import { CalculatorRegistry, Scheduler, type SchedulerInput } from '@pitwall/engine';
import { declaredRunOf } from '../../../../../test-support/builders/declared-profiles.ts';
import { NO_DRIVERS, NO_PRIORS } from '../../../../../test-support/builders/index.ts';
import type { Feature } from '../../../src/features/feature.ts';
import { FEATURES } from '../../../src/features/index.generated.ts';
import { FeedJobs, jobCalculatorId } from '../../../src/jobs/feed-jobs.ts';
import { demandOf } from '../../../src/pipeline/demand.ts';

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

/**
 * `view` with each open `neutralised` race session-phase span that has no car in its detail given the detail the machine writes
 * when a safety car is deployed at its start (the analysis supports set the span's kind only; the units the scheduler
 * runs read its car).
 */
export function deployedSc(view: EngineView): EngineView {
  const machine = 'session-phase-race';
  const spans = view.situation.byMachine[machine];
  if (spans === undefined) return view;
  const detailed = spans.map((s) => (s.kind === 'neutralised' && (s.detail as { car?: unknown } | null | undefined)?.car === undefined ? { ...s, detail: { car: 'SC', stages: [{ stage: 'deployed', at: s.start }] } } : s));
  return { ...view, situation: { ...view.situation, byMachine: { ...view.situation.byMachine, [machine]: detailed } } } as EngineView;
}

/**
 * The input of `feature`'s one job on `view` as a feed's scheduler prepares it when `topic` is newly subscribed (C49:
 * the trigger and every unit it reads run at once against the view): `view`'s situation, history and config, no priors
 * snapshot, the run snapshot `declaredProfilesOf` gives; the outputs the scheduler computes itself (every calculator
 * `calculatorsFor` names). No job is started.
 */
export async function preparedOn(feature: Feature, topic: TopicName, view: EngineView): Promise<unknown> {
  const [job, ...more] = feature.jobs ?? [];
  if (job === undefined || more.length > 0) throw new Error(`the ${feature.name} feature declares one job`);
  const jobs = new FeedJobs([feature], () => {});
  try {
    const registry = CalculatorRegistry.build([...calculatorsFor(feature), ...jobs.calculators]);
    const scheduler = new Scheduler(registry);
    scheduler.setNeeded(demandOf([feature], registry)(new Set([topic])));
    const { outputs: _outputs, priors: _priors, drivers: _drivers, profiles: _profiles, ...rest } = view;
    const lists = ['laps', 'stints', 'pitStops', 'miniSectors', 'events', 'penalties', 'decisions', 'clock', 'weather'];
    const machines = new Set([...Object.keys(view.history.spans), ...Object.keys(view.situation.byMachine)]);
    const changed = new Set([...lists, ...[...machines].map((m) => `spans:${m}`)]) as unknown as SchedulerInput['changed'];
    const result = scheduler.run({ ...rest, priors: NO_PRIORS, drivers: NO_DRIVERS, profiles: declaredProfilesOf(view), changed });
    if (result.errors.length > 0) throw new Error(`the scheduler's pass failed: ${result.errors.map((e) => `${e.id}: ${String((e.error as Error | undefined)?.stack ?? e.error)}`).join('; ')}`);
    const trigger = jobCalculatorId(job.id);
    if (!result.ran.includes(trigger)) throw new Error(`the trigger ${trigger} did not run`);
    return structuredClone(result.outputs.get(trigger));
  } finally {
    await jobs.close();
  }
}
