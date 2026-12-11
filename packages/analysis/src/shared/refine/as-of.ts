// The refined and round calculators as of a frame (simulator switch Task Q; user B1 a; reviews N3, N4; C31, C33, C39,
// C41, C62, C62a, C62c): every per-estimator round and refined calculator (`round:<id>`, `refined:<id>`), every unit
// aggregate (`<unit>-refined`) and the three `liveFrom` units their refined calculators read (`mistakes`,
// `wear-factors-live`, `race-interaction-zones`), as as-of units of the shape `FORECAST_UNITS` uses (`{ id, reads,
// asOf }`), run by `runAsOf` over an `AsOfView` (the projection cut at the frame, the run snapshot in force there, the
// basis, `fixed` for the session's settings). Each form is its live calculator's computation:
//  - a round, refined or aggregate calculator of `shared/refine` is its registered form (`asOfFormOf`): the live
//    `compute` is that form as of the current frame;
//  - a `liveFrom` unit is its own as-of form (`init` over the cut projection, then `output`);
//  - any other aggregate reads only the profiles and the outputs (its reads: `decisions` and calculators, C41), so its
//    `compute` runs on a view holding those alone.
// Pure, so a rewind needs nothing (C31, C33).
import type { AsOfFold, AsOfUnit, AsOfView, Calculator, CalculatorId, Dependency, EngineView } from '@pitwall/engine/readers';
import * as carPace from '../../car-pace/refined.ts';
import * as driverPace from '../../driver-pace/refined.ts';
import * as fuel from '../../fuel/refined.ts';
import * as imperfection from '../../imperfection/refined.ts';
import * as incidentRates from '../../incident-rates/refined.ts';
import { mistakesAsOf, mistakesCalculator } from '../../mistakes/calculator.ts';
import * as pitLoss from '../../pit-loss/refined.ts';
import * as pitStop from '../../pit-stop/refined.ts';
import * as raceHazard from '../../race-hazard/refined.ts';
import * as raceInteraction from '../../race-interaction/refined.ts';
import { raceInteractionZonesAsOf, raceInteractionZonesCalculator } from '../../race-interaction/zones-calculator.ts';
import * as raceStart from '../../race-start/refined.ts';
import * as sessionLevels from '../../session-levels/refined.ts';
import * as trackEvolution from '../../track-evolution/refined.ts';
import * as tyrePace from '../../tyre-pace/refined.ts';
import * as tyreWarmup from '../../tyre-warmup/refined.ts';
import { wearFactorsLiveAsOf, wearFactorsLiveCalculator } from '../../wear-factors/live.ts';
import * as wearFactors from '../../wear-factors/refined.ts';
import * as wearTerms from '../../wear-terms/refined.ts';
import { asOfFormOf } from './index.ts';

/**
 * The owner units' refinement modules with estimators: each exports its round and refined calculators and its
 * `<unit>-refined` (the skeleton-only units, `ratings`, `track-wetness`, `wet-pace`, refine nothing).
 */
const UNITS: readonly Record<string, unknown>[] = [
  carPace,
  driverPace,
  fuel,
  imperfection,
  incidentRates,
  pitLoss,
  pitStop,
  raceHazard,
  raceInteraction,
  raceStart,
  sessionLevels,
  trackEvolution,
  tyrePace,
  tyreWarmup,
  wearFactors,
  wearTerms,
];

/** The `liveFrom` units with their as-of forms (review N3). */
const LIVE_FROM: readonly { calc: Calculator; asOf: (view: AsOfView) => unknown }[] = [
  { calc: mistakesCalculator as unknown as Calculator, asOf: mistakesAsOf },
  { calc: wearFactorsLiveCalculator as Calculator, asOf: wearFactorsLiveAsOf },
  { calc: raceInteractionZonesCalculator as Calculator, asOf: raceInteractionZonesAsOf },
];

const isCalculator = (v: unknown): v is Calculator => typeof v === 'object' && v !== null && 'id' in v && 'kind' in v && 'reads' in v && (v.kind === 'quick' || v.kind === 'incremental');

/** A round or refined calculator, or a unit aggregate over refined outputs (a `<unit>-refined` reading `refined:<id>`; a skeleton reading none refines nothing). */
const isRefinement = (c: Calculator): boolean =>
  c.id.startsWith('round:') || c.id.startsWith('refined:') || (c.id.endsWith('-refined') && c.reads.some((r) => calculatorRead(r)?.startsWith('refined:') === true));

/** Every exported value of a module, each exported list's members included (the units export their level calculators as lists). */
const exported = (m: Record<string, unknown>): unknown[] => Object.values(m).flatMap((v) => (Array.isArray(v) ? (v as unknown[]) : [v]));

const calculatorRead = (r: Dependency): CalculatorId | null => (typeof r === 'object' ? r.calculator : null);

/** A view holding the profiles, the outputs and the config alone: what a calculator reading only `decisions` and calculators reads (C41). */
const profilesAndOutputs = (view: AsOfView): EngineView => {
  const none = (field: string): never => {
    throw new Error(`refined as-of: an aggregate read ${field}, which its reads do not declare (C41)`);
  };
  return {
    get profiles() { return view.profiles; },
    get outputs() { return view.outputs; },
    get config() { return view.config; },
    get live() { return none('live'); },
    get situation() { return none('situation'); },
    get history() { return none('history'); },
    get delta() { return none('delta'); },
    get changed() { return none('changed'); },
    get basis() { return none('basis'); },
    get priors() { return none('priors'); },
    get track() { return none('track'); },
    get drivers() { return none('drivers'); },
    get feed() { return none('feed'); },
  };
};

/** Whether a calculator reads only the profiles (`decisions`) and other calculators' outputs. */
const readsProfilesAndOutputs = (c: Calculator): boolean => c.reads.every((r) => r === 'decisions' || calculatorRead(r) !== null);

/** A calculator's as-of form (see the file header); throws for one the set cannot form. */
const formOf = (c: Calculator): ((view: AsOfView) => unknown) => {
  const registered = asOfFormOf(c);
  if (registered !== undefined) return registered;
  const liveFrom = LIVE_FROM.find((u) => u.calc.id === c.id);
  if (liveFrom !== undefined) return liveFrom.asOf;
  if (c.kind === 'quick' && readsProfilesAndOutputs(c)) return (view) => c.compute(profilesAndOutputs(view));
  throw new Error(`refined as-of: no as-of form of ${c.id}`);
};

/** The calculators of the set by id: every round, refined and aggregate calculator of the units and the `liveFrom` units. */
const CALCULATORS: ReadonlyMap<CalculatorId, Calculator> = new Map(
  [...UNITS.flatMap(exported).filter(isCalculator).filter(isRefinement), ...LIVE_FROM.map((u) => u.calc)].map((c) => [c.id, c]),
);

/** The set's calculators, each after every one it reads (C41); throws on a read outside the set or a cycle. */
const inDependencyOrder = (calcs: ReadonlyMap<CalculatorId, Calculator>): Calculator[] => {
  const order: Calculator[] = [];
  const state = new Map<CalculatorId, 'visiting' | 'done'>();
  const visit = (c: Calculator): void => {
    const s = state.get(c.id);
    if (s === 'done') return;
    if (s === 'visiting') throw new Error(`refined as-of: the reads form a cycle at ${c.id}`);
    state.set(c.id, 'visiting');
    for (const r of c.reads) {
      const id = calculatorRead(r);
      if (id === null) continue;
      const up = calcs.get(id);
      if (up === undefined) throw new Error(`refined as-of: ${c.id} reads ${id}, outside the set`);
      visit(up);
    }
    state.set(c.id, 'done');
    order.push(c);
  };
  for (const c of calcs.values()) visit(c);
  return order;
};

/**
 * An incremental calculator's as-of fold (simulator switch Task I; C31): its own `init`, `update` and `output` over the
 * as-of view. The `liveFrom` units read of the view only what an as-of view holds (the projection, the situation, the
 * config, the track file), so their as-of form is `output` of `init` (see `LIVE_FROM`); undefined for a quick one.
 */
const foldOf = (c: Calculator): AsOfFold | undefined => {
  if (c.kind !== 'incremental') return undefined;
  const engine = (view: AsOfView): EngineView => view as unknown as EngineView;
  return {
    init: (view) => c.init(engine(view)),
    update: (acc, delta, view) => c.update(acc, delta, engine(view)),
    output: (acc, view) => c.output(acc, engine(view)),
  };
};

/**
 * Every refined, round and aggregate calculator the race model reads and the three `liveFrom` units (`mistakes`,
 * `wear-factors-live`, `race-interaction-zones`), as as-of units (`{ id, reads, asOf }`, as `FORECAST_UNITS`), in
 * dependency order; each as-of form shares its live calculator's computation and equals its output at the frame. An
 * incremental one also carries its fold, which `runAsOfSeries` folds frame by frame.
 */
export const REFINED_AS_OF: readonly AsOfUnit[] = inDependencyOrder(CALCULATORS).map((c) => {
  const fold = foldOf(c);
  return { id: c.id, reads: c.reads, asOf: formOf(c), ...(fold !== undefined && { fold }) };
});

/** The frame-independent ones of `REFINED_AS_OF`: the round outputs (computed once per run snapshot and basis). */
export const ROUND_AS_OF: readonly CalculatorId[] = REFINED_AS_OF.map((u) => u.id).filter((id) => id.startsWith('round:'));

/** Every list, span machine and output `REFINED_AS_OF`'s units read (each once; the set's own outputs excepted). */
export const refinedAsOfReads: Dependency[] = (() => {
  const inSet = new Set(REFINED_AS_OF.map((u) => u.id));
  const out: Dependency[] = [];
  const seen = new Set<string>();
  for (const u of REFINED_AS_OF) {
    for (const r of u.reads) {
      const id = calculatorRead(r);
      if (id !== null && inSet.has(id)) continue;
      const key = id === null ? `tag:${r as string}` : `calculator:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
  }
  return out;
})();
