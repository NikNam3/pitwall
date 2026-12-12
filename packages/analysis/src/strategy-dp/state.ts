// `strategy-dp`'s state space and its one backward solve (SP4.3b spec §6; SP4.3c spec §5.4). A state is a lap, a node
// (the set on the car and what is left to do with stops), the laps on the set (the integer tyre age) and the
// neutralisation with its laps left. Two kinds of node graph share the solve:
// - the adaptive graph: a node is the compound on the car and the multiset of compounds fitted so far (so the sets
//   left, the stop count and whether the compound rule is met); every stop may pick any compound with a set left. It
//   gives the closed-loop box-this-lap and continue values and the per-lap table.
// - the plan graph: a node is the compound on the car and the compound sequence still to fit; a stop fits only the
//   sequence's next compound. Each feasible sequence's root gives that plan's expected time.
// The model is the point race model's (`DpInput.model`, math §12: point values, ε at 0; simulator switch Task E): a green
// lap is `lapFormulaMs` on the car's values of the compound on it (on a grid start race laps 1 and 2 with the standing
// start's term at the car's slot, R82); an SC lap the queued neutralised lap and a VSC lap `T · vscPaceFactor`
// (`neutralisedLapMs`, review N7). A stop at lap L boxes at the end of lap L: `stopLapsMs` (reviews A1, B4) on lap L's
// condition's stop values with the mean stationary time of the car's role (R87), its base laps the rows (the in-lap
// lap L's, the out-lap lap L + 1's: on green the formula without the new set's warm-up and fresh offset plus the stop's
// remainder, neutralised the neutralised lap), plus lap L's traffic cost. An SC or VSC and its length are known from
// the lap it starts on; none starts on the lap after one ends. A set's mean wear grows by its compound's rate and the
// fuel falls by the model's burn, each lap × its expected factor over the neutralisation chances (1 green, the model's
// SC or VSC factor; exact for a certain neutralisation; supervisor ruling Q1 a), so the state space holds no wear. A
// solve is of one weather world (`worlds[0]` of its input, `solve.ts`): its wetness and traffic per lap. The stint limit
// (R90, B8): no lap starts on a set past its laps to the limit (`lapsToLimitFrom`, the worst corner; the fitted set at
// least `fromLap`). A set of a compound the model holds no values of is a caller's bug (`assertSetsHeld`; the user's
// ruling 2026-12-12; C3). Pure, no randomness (C2).
import { NOISE_COMPOUNDS, tyreTypeOf, type CarModel, type LapValues, type NoiseCompound } from '@pitwall/domain';
import { lapFormulaMs, type LapState } from '../shared/lap-formula/index.ts';
import { neutralisedLapMs } from '../shared/neutralised-lap/index.ts';
import { lapsToLimitFrom } from '../shared/race-model/index.ts';
import { meanStationaryMs, stopLapsMs, stopPartsMs } from '../stop-cost/index.ts';
import type { DpInput, DpPlan, DpWorld } from './types.ts';

/** At most this many stops from `fromLap` (spec §6, §11.1 `strategy`'s maximum stops). */
export const MAX_STOPS = 3;

/** The dry compounds the compound rule counts (the second dry compound, `compound-rule`). */
export const DRY_COMPOUNDS: readonly NoiseCompound[] = ['soft', 'medium', 'hard'];

const CONDITIONS = ['none', 'sc', 'vsc'] as const;
export const COND_SC = 1;
export const COND_VSC = 2;

/** The neutralisation states at a lap's start: 0 green, 1 green with no start possible, then SC and VSC laps left. */
export const NS_GREEN = 0;
export const NS_NO_START = 1;

/** A play of a solve: its stops where no neutralisation comes and its expected remaining race time. */
export type Play = Pick<DpPlan, 'stops' | 'expectedMs'>;

/** The world a solve's input is of: its first (a solve's input holds that one alone, `solve.ts`); none is a bug (C3). */
export function worldOf(input: DpInput): DpWorld {
  const world = input.worlds[0];
  if (world === undefined) throw new Error('strategy-dp: an input without a weather world');
  return world;
}

/** The car's point model; none is a caller's bug (C3: `dp-input` plans no car without one). */
export function carModelOf(input: DpInput): CarModel {
  const m = input.model.cars[input.car];
  if (m === null || m === undefined) throw new Error(`strategy-dp: car ${input.car} has no race model`);
  return m;
}

/**
 * Throws where the car holds a set of a compound its model holds no lap values or wear of: a caller's bug (C3: exception
 * = bug; the user's ruling 2026-12-12): `dp-input` plans no such car (`notPlannedWhy`: `unknown('notReceived')`).
 */
export function assertSetsHeld(input: DpInput): void {
  const m = carModelOf(input);
  for (const c of NOISE_COMPOUNDS) {
    if (input.sets[c] >= 1 && (m.lap[c] === null || m.wear[c] === null)) throw new Error(`strategy-dp: car ${input.car} holds a set of ${c}, whose values the race model does not hold`);
  }
}

/** The car's lap values on `compound`; none is a bug (C3: the car's compound and every set's are modelled, `assertSetsHeld`). */
function lapValuesOf(m: CarModel, compound: NoiseCompound): LapValues {
  const v = m.lap[compound];
  if (v === null) throw new Error(`strategy-dp: the race model holds no lap values of ${compound}`);
  return v;
}

/**
 * The laps a set may run (the stint limit, R90, B8: `lapsToLimitFrom` on the worst corner): the fitted set's (`null`)
 * from `fromLap` at its mean wear now, at least 1; a new set's from 0; `Infinity` for a set that does not wear.
 */
export function stintLimit(input: DpInput, tyre: NoiseCompound | null): number {
  if (tyre === null) return Math.max(1, Math.floor(lapsToLimitFrom(input.model, input.context, input.car, input.carParams.compound, input.carParams.wearPct)));
  return Math.floor(lapsToLimitFrom(input.model, input.context, input.car, tyre, 0));
}

/** A node: the set on the car (`null` = the set the car is on at `fromLap`) and the stops it can make. */
export type DpNode = {
  tyre: NoiseCompound | null;
  /** The stops it can make: the compound and the node after it. */
  children: { compound: NoiseCompound; node: number }[];
  /** The value past the flag: 0, or `Infinity` where its stops are not all made (or the rule not met). */
  terminal: number;
};

/** The neutralisation states: each one's condition and the state after it. */
export type Layout = {
  ns: number;
  condOf: Int8Array;
  nextOf: Int8Array;
  /** Per condition how many laps-left states the layout holds (`left` 0 … length − 1). */
  lengths: { sc: number; vsc: number };
  /** The state of a lap neutralised by `condition` with `left` laps after it. */
  stateOf: (condition: 'sc' | 'vsc', left: number) => number;
};

export function layoutOf(input: DpInput): Layout {
  const activeLen = input.active?.remaining.length ?? 0;
  const scLen = Math.max(input.hazard.scDur.length, input.active?.condition === 'sc' ? activeLen : 0);
  const vscLen = Math.max(input.hazard.vscDur.length, input.active?.condition === 'vsc' ? activeLen : 0);
  const ns = 2 + scLen + vscLen;
  const condOf = new Int8Array(ns);
  const nextOf = new Int8Array(ns);
  nextOf[NS_GREEN] = NS_GREEN;
  nextOf[NS_NO_START] = NS_GREEN;
  for (let k = 0; k < scLen; k++) {
    condOf[2 + k] = COND_SC;
    nextOf[2 + k] = k === 0 ? NS_NO_START : 2 + k - 1;
  }
  for (let k = 0; k < vscLen; k++) {
    condOf[2 + scLen + k] = COND_VSC;
    nextOf[2 + scLen + k] = k === 0 ? NS_NO_START : 2 + scLen + k - 1;
  }
  return { ns, condOf, nextOf, lengths: { sc: scLen, vsc: vscLen }, stateOf: (condition, left) => (condition === 'sc' ? 2 + left : 2 + scLen + left) };
}

const ruleMet = (input: DpInput, fitted: readonly NoiseCompound[]): boolean =>
  !input.owesSecondCompound || fitted.some((c) => DRY_COMPOUNDS.includes(c) && c !== input.carParams.compound);

const countOf = (fitted: readonly NoiseCompound[], c: NoiseCompound): number => fitted.filter((f) => f === c).length;

/** The adaptive graph from the car's set: node 0 is the root. `rule: false` drops the compound rule. */
export function adaptiveGraph(input: DpInput, rule: boolean): DpNode[] {
  const nodes: DpNode[] = [];
  const byKey = new Map<string, number>();
  const visit =(tyre: NoiseCompound | null, fitted: NoiseCompound[]): number => {
    const key = `${tyre ?? ''}|${NOISE_COMPOUNDS.map((c) => countOf(fitted, c)).join(',')}`;
    const seen = byKey.get(key);
    if (seen !== undefined) return seen;
    const index = nodes.length;
    const node: DpNode = { tyre, children: [], terminal: !rule || ruleMet(input, fitted) ? 0 : Infinity };
    nodes.push(node);
    byKey.set(key, index);
    if (fitted.length < MAX_STOPS) {
      for (const c of NOISE_COMPOUNDS) {
        if (input.sets[c] - countOf(fitted, c) > 0) node.children.push({ compound: c, node: visit(c, [...fitted, c]) });
      }
    }
    return index;
  };
  visit(null, []);
  return nodes;
}

/** Every compound sequence of at most `MAX_STOPS` stops within the sets that meets the rule. */
export function feasibleSequences(input: DpInput): NoiseCompound[][] {
  const out: NoiseCompound[][] = [];
  const left = { ...input.sets };
  const walk = (acc: NoiseCompound[]): void => {
    if (ruleMet(input, acc)) out.push([...acc]);
    if (acc.length === MAX_STOPS) return;
    for (const c of NOISE_COMPOUNDS) {
      if (left[c] <= 0) continue;
      left[c]--;
      acc.push(c);
      walk(acc);
      acc.pop();
      left[c]++;
    }
  };
  walk([]);
  return out;
}

/** The plan graph: one root per sequence (`roots[k]` for `sequences[k]`), the nodes after a stop shared by suffix. */
export function planGraph(sequences: readonly NoiseCompound[][]): { nodes: DpNode[]; roots: number[] } {
  const nodes: DpNode[] = [];
  const byKey = new Map<string, number>();
  const visit = (tyre: NoiseCompound | null, rest: readonly NoiseCompound[]): number => {
    const key = `${tyre ?? ''}|${rest.join('-')}`;
    const seen = byKey.get(key);
    if (seen !== undefined) return seen;
    const index = nodes.length;
    const node: DpNode = { tyre, children: [], terminal: rest.length === 0 ? 0 : Infinity };
    nodes.push(node);
    byKey.set(key, index);
    const [head, ...tail] = rest;
    if (head !== undefined) node.children.push({ compound: head, node: visit(head, tail) });
    return index;
  };
  const roots = sequences.map((s) => visit(null, s));
  return { nodes, roots };
}

/** The laps on the set at lap offset i that a node's states cover: the car's set has i, a new set 0 … i − 1. */
const ageRange = (tyre: NoiseCompound | null, i: number): [number, number] => (tyre === null ? [i, i] : [0, i - 1]);

/** Per lap offset the chance that the lap is an SC lap and a VSC lap (over the hazard and `active`'s pmf). */
export type NeutralChances = { sc: Float64Array; vsc: Float64Array };

/**
 * Per lap offset the chance of an SC and a VSC lap: the layout's states walked forward from `fromLap` (`active`'s laps
 * left, else green), a green state split by the lap's start chances and duration pmfs, as the solve weighs them.
 */
export function neutralChancesOf(input: DpInput, layout: Layout, n: number): NeutralChances {
  const { ns, condOf, nextOf } = layout;
  const { byLap, vscByLap, scDur, vscDur } = input.hazard;
  const scFirst = layout.stateOf('sc', 0);
  const vscFirst = layout.stateOf('vsc', 0);
  const sc = new Float64Array(n);
  const vsc = new Float64Array(n);
  let at = new Float64Array(ns);
  let next = new Float64Array(ns);
  const { active } = input;
  if (active === null) at[NS_GREEN] = 1;
  else active.remaining.forEach((p, k) => {
    if (p > 0) at[layout.stateOf(active.condition, k)] = (at[layout.stateOf(active.condition, k)] ?? 0) + p;
  });
  for (let i = 0; i < n; i++) {
    const g = at[NS_GREEN] ?? 0;
    at[NS_GREEN] = 0;
    if (g > 0) {
      const pSc = byLap[i] ?? 0;
      const pVsc = vscByLap[i] ?? 0;
      if (1 - pSc - pVsc > 0) at[NS_NO_START] = (at[NS_NO_START] ?? 0) + g * (1 - pSc - pVsc);
      scDur.forEach((p, k) => {
        if (pSc * p > 0) at[scFirst + k] = (at[scFirst + k] ?? 0) + g * pSc * p;
      });
      vscDur.forEach((p, k) => {
        if (pVsc * p > 0) at[vscFirst + k] = (at[vscFirst + k] ?? 0) + g * pVsc * p;
      });
    }
    next.fill(0);
    let total = 0;
    let pSc = 0;
    let pVsc = 0;
    for (let s = 1; s < ns; s++) {
      const p = at[s] ?? 0;
      if (!(p > 0)) continue;
      total += p;
      if (condOf[s] === COND_SC) pSc += p;
      else if (condOf[s] === COND_VSC) pVsc += p;
      const to = nextOf[s] ?? NS_GREEN;
      next[to] = (next[to] ?? 0) + p;
    }
    sc[i] = total > 0 ? pSc / total : 0;
    vsc[i] = total > 0 ? pVsc / total : 0;
    [at, next] = [next, at];
  }
  return { sc, vsc };
}

/**
 * Per lap offset i the expected factor sum of the laps before it (`[i]` = Σ over laps 0 … i − 1, `[0]` = 0): a lap's
 * factor 1 green, `f.scFactor` or `f.vscFactor` neutralised, weighed by the lap's chances (supervisor ruling Q1 a).
 */
function factorSums(chances: NeutralChances, f: { scFactor: number; vscFactor: number }, n: number): Float64Array {
  const sums = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const sc = chances.sc[i] ?? 0;
    const vsc = chances.vsc[i] ?? 0;
    sums[i + 1] = (sums[i] ?? 0) + (1 - sc - vsc) + sc * f.scFactor + vsc * f.vscFactor;
  }
  return sums;
}

/** The SC queue's state the DP reads: a queued car (review N7). */
const QUEUED = { gapAheadMs: null, inQueue: true } as const;

/**
 * A set's lap time per condition, lap offset i and laps on the set j (`[(cond * n + i) * n + j]`), on the point model:
 * green `lapFormulaMs` (ε at 0) at the lap's state, a new set's first lap (j 0, a stop's out-lap) without its warm-up and
 * fresh offset plus the stop's remainder (`stopLapsMs`' out-lap base and green share); SC and VSC the neutralised laps.
 */
function lapTable(input: DpInput, n: number, fuel: Float64Array, tyre: NoiseCompound | null, chances: NeutralChances): Float64Array {
  const m = carModelOf(input);
  const p = input.carParams;
  const compound = tyre ?? p.compound;
  const v = lapValuesOf(m, compound);
  const wear = m.wear[compound];
  if (wear === null) throw new Error(`strategy-dp: the race model holds no wear of ${compound}`);
  const worn = factorSums(chances, wear, n);
  // the out-lap's base (`stopLapsMs`): the formula without the new set's warm-up and fresh offset; its remainder on green
  const outBase: LapValues = { ...v, warmupMs: [0, v.warmupMs[1]], freshOffset: 0 };
  const remainderMs = stopPartsMs(m.stop.green, v, v, 0, 0, input.context.stretchEndFraction).remainderMs;
  const scMs = neutralisedLapMs(input.model.neutralised, 'sc', QUEUED);
  const vscMs = neutralisedLapMs(input.model.neutralised, 'vsc', QUEUED);
  const wetness = worldOf(input).wetnessByLap;
  const difficulty = m.role === 'ai' ? input.model.difficulty : null;
  const tyreType = tyreTypeOf(compound);
  const table = new Float64Array(CONDITIONS.length * n * n);
  for (let i = 0; i < n; i++) {
    const lap = input.fromLap + i;
    const s: LapState = { progressLaps: lap - 1, fuelKg: fuel[i] ?? 0, setAgeLaps: 0, wearPct: 0, difficulty, race: true, wetnessMs: wetness[i] ?? 0, tyreType };
    // a grid start's race laps 1 and 2: the standing start's term at the car's slot in place of warm-up (R82)
    if (input.grid && (lap === 1 || lap === 2)) s.raceStart = { lap, slot: m.slot };
    const [jFrom, jTo] = ageRange(tyre, i);
    for (let j = jFrom; j <= jTo; j++) {
      s.wearPct = tyre === null ? p.wearPct + wear.ratePct * (worn[i] ?? 0) : wear.ratePct * ((worn[i] ?? 0) - (worn[i - j] ?? 0));
      s.setAgeLaps = tyre === null ? p.tyreAge + i : j;
      table[i * n + j] = tyre !== null && j === 0 ? lapFormulaMs(outBase, s, m.start, input.model.wet) + remainderMs : lapFormulaMs(v, s, m.start, input.model.wet);
      table[(COND_SC * n + i) * n + j] = scMs;
      table[(COND_VSC * n + i) * n + j] = vscMs;
    }
  }
  return table;
}

/** Per lap offset the fuel at the lap's start: the model's burn per lap × its expected factor (A12 a), never below 0. */
function fuelByLap(input: DpInput, n: number, chances: NeutralChances): Float64Array {
  const { burn } = carModelOf(input);
  const burnt = factorSums(chances, burn, n);
  return Float64Array.from({ length: n }, (_, i) => Math.max(0, input.carParams.fuelKg - burn.kgPerLap * (burnt[i] ?? 0)));
}

/**
 * A stop at the end of lap offset i under condition `cond` (0 green, SC, VSC): `stopLapsMs`' lane loss and the mean
 * stationary time of the car's role's mixture (R87; its base laps and its remainder are the rows, `lapTable`), plus the
 * world's traffic of the lap.
 */
export function stopCostMs(input: DpInput, cond: number, i: number): number {
  const m = carModelOf(input);
  const stop = m.stop[cond === COND_SC ? 'sc' : cond === COND_VSC ? 'vsc' : 'green'];
  const v = lapValuesOf(m, input.carParams.compound);
  const laps = stopLapsMs(stop, 0, 0, 0, v, v, meanStationaryMs(stop.stationary), 0, input.context.stretchEndFraction);
  return laps.inLapMs + laps.outLapMs + (worldOf(input).trafficMsByLap[i] ?? 0);
}

/** A neutralisation starting at a state: its expected value staying out and (where kept) boxing onto the best child. */
export type NeutralValues = { stay: Float64Array; box: Float64Array | null; boxArg: Int8Array | null };

/** What a solve keeps of the neutralised values: none (a re-solve), staying out per node and boxing from `boxFrom` on. */
export type KeepNeutral = { boxFrom: number } | null;

/** What the solve keeps of a node. */
export type SolvedNode = {
  node: DpNode;
  /** Per `(i * n + j) * ns + state` the stop made at the lap's end: −1 none, else the child's index. */
  decisions: Int8Array;
  /** At lap offset 0 per state: the value, the value forced to box (best child) with that child, forced to stay. */
  first: Float64Array;
  firstBox: Float64Array;
  firstBoxArg: Int8Array;
  firstStay: Float64Array;
  /** Per `i * n + j` the values of an SC and a VSC starting on that lap, where the solve keeps them. */
  neutral: { sc: NeutralValues; vsc: NeutralValues } | null;
  /**
   * Per `i * ns + state` the value from lap offset i's start at the node's entry age: the car's set at i laps for the
   * car's set, a new set (0 laps) otherwise; `Infinity` where the node holds no such state (a new set at offset 0).
   */
  entry: Float64Array;
};

/** A solve: its nodes, per tyre its lap times (`[(cond * n + i) * n + j]`, as `lapTable`) and its layout. */
export type GraphSolution = { nodes: SolvedNode[]; lapTimes: ReadonlyMap<NoiseCompound | null, Float64Array>; layout: Layout };

/** A node of a solve; a missing index is a bug (C3). */
export function nodeAt(graph: GraphSolution, index: number): SolvedNode {
  const node = graph.nodes[index];
  if (node === undefined) throw new Error(`strategy-dp: no node ${index}`);
  return node;
}

type Work = { solved: SolvedNode; kids: Work[]; lt: Float64Array; limit: number; cur: Float64Array; next: Float64Array };

/** A neutralisation kind as a lap starting one sees it: its condition, duration pmf and first state. */
export type NeutralKind = { key: 'sc' | 'vsc'; cond: number; dur: Float64Array; first: number };

/** The SC and the VSC kinds of an input in its layout. */
export const neutralKindsOf = (input: DpInput, layout: Layout): readonly NeutralKind[] => [
  { key: 'sc', cond: COND_SC, dur: input.hazard.scDur, first: layout.stateOf('sc', 0) },
  { key: 'vsc', cond: COND_VSC, dur: input.hazard.vscDur, first: layout.stateOf('vsc', 0) },
];

/** The expected value after a lap that starts `kind`, from a node's next-lap values at `offset` (its pmf renormalised). */
export function after(kind: NeutralKind, from: Float64Array, offset: number): number {
  let v = 0;
  let mass = 0;
  for (let k = 0; k < kind.dur.length; k++) {
    const p = kind.dur[k] ?? 0;
    if (p <= 0) continue;
    v += p * (from[offset + (k === 0 ? NS_NO_START : kind.first + k - 1)] ?? Infinity);
    mass += p;
  }
  return mass > 0 ? v / mass : Infinity;
}

/** `after` for one kind with its pmf's states and chances read once: the same sum in the same order. */
function afterOf(kind: NeutralKind): (from: Float64Array, offset: number) => number {
  const states: number[] = [];
  const chances: number[] = [];
  let mass = 0;
  for (let k = 0; k < kind.dur.length; k++) {
    const p = kind.dur[k] ?? 0;
    if (p <= 0) continue;
    states.push(k === 0 ? NS_NO_START : kind.first + k - 1);
    chances.push(p);
    mass += p;
  }
  const m = states.length;
  return (from, offset) => {
    if (!(mass > 0)) return Infinity;
    let v = 0;
    for (let k = 0; k < m; k++) v += (chances[k] ?? 0) * (from[offset + (states[k] ?? 0)] ?? Infinity);
    return v / mass;
  };
}

const neutralValues = (size: number, box: boolean): NeutralValues => ({
  stay: new Float64Array(size).fill(Infinity),
  box: box ? new Float64Array(size).fill(Infinity) : null,
  boxArg: box ? new Int8Array(size).fill(-1) : null,
});

/**
 * Solves `nodes` backward from the flag to `fromLap`; `keep` says which neutralised values it keeps (none by default);
 * `limit: false` drops the 70 % limit.
 */
export function solveGraph(input: DpInput, layout: Layout, nodes: readonly DpNode[], keep: KeepNeutral = null, limit = true): GraphSolution {
  const n = input.totalLaps - input.fromLap + 1;
  const { ns, condOf, nextOf } = layout;
  const chances = neutralChancesOf(input, layout, n);
  const fuel = fuelByLap(input, n, chances);
  const tables = new Map<NoiseCompound | null, Float64Array>();
  const tableOf = (tyre: NoiseCompound | null): Float64Array => {
    const seen = tables.get(tyre);
    if (seen !== undefined) return seen;
    const table = lapTable(input, n, fuel, tyre, chances);
    tables.set(tyre, table);
    return table;
  };
  const stop = (cond: number, i: number): number => stopCostMs(input, cond, i);
  const { byLap, vscByLap, scDur, vscDur } = input.hazard;
  const scState = layout.stateOf('sc', 0);
  const vscState = layout.stateOf('vsc', 0);

  const width = (n + 1) * ns;
  const works: Work[] = nodes.map((node, d) => ({
    solved: {
      node,
      decisions: new Int8Array(n * n * ns).fill(-1),
      first: new Float64Array(ns),
      firstBox: new Float64Array(ns).fill(Infinity),
      firstBoxArg: new Int8Array(ns).fill(-1),
      firstStay: new Float64Array(ns),
      neutral: keep === null ? null : { sc: neutralValues(n * n, d >= keep.boxFrom), vsc: neutralValues(n * n, d >= keep.boxFrom) },
      entry: new Float64Array(n * ns).fill(Infinity),
    },
    kids: [],
    lt: tableOf(node.tyre),
    limit: limit ? stintLimit(input, node.tyre) : Infinity,
    cur: new Float64Array(width),
    next: new Float64Array(width),
  }));
  works.forEach((w) => {
    for (const child of w.solved.node.children) {
      const kid = works[child.node];
      if (kid === undefined) throw new Error(`strategy-dp: no node ${child.node}`);
      w.kids.push(kid);
    }
  });
  const kinds = neutralKindsOf(input, layout).map((kind) => ({ kind, after: afterOf(kind) }));
  // per lap, the best stop of a node: it lands on a new set (age 0) whatever the age it leaves, so it does not depend on
  // the laps on the set; computed once per node and lap, not per age
  const boxBestOf = new Float64Array(ns);
  const boxArgOf = new Int8Array(ns);
  const neutralBoxOf = new Float64Array(kinds.length);
  const neutralArgOf = new Int8Array(kinds.length);
  // per lap the chance of each state at a green lap's start (none, then each SC and VSC length), in the sum's order
  const greenStates = new Int32Array(ns);
  const greenWeights = new Float64Array(ns);

  for (let i = n - 1; i >= 0; i--) {
    const last = i === n - 1;
    const pSc = byLap[i] ?? 0;
    const pVsc = vscByLap[i] ?? 0;
    const pGreen = 1 - pSc - pVsc;
    let greens = 0;
    const weigh = (state: number, p: number): void => {
      if (!(p > 0)) return;
      greenStates[greens] = state;
      greenWeights[greens] = p;
      greens++;
    };
    weigh(NS_NO_START, pGreen);
    for (let k = 0; k < scDur.length; k++) weigh(scState + k, pSc * (scDur[k] ?? 0));
    for (let k = 0; k < vscDur.length; k++) weigh(vscState + k, pVsc * (vscDur[k] ?? 0));
    const stopCost = [stop(0, i), stop(COND_SC, i), stop(COND_VSC, i)];
    for (const w of works) {
      const { solved, kids, lt } = w;
      const { node, decisions, neutral } = solved;
      const self = w.next;
      const out = w.cur;
      const [jFrom, jTo] = ageRange(node.tyre, i);
      boxBestOf.fill(Infinity);
      boxArgOf.fill(-1);
      neutralBoxOf.fill(Infinity);
      neutralArgOf.fill(-1);
      if (!last) {
        for (let s = 1; s < ns; s++) {
          const cost = stopCost[condOf[s] ?? 0] ?? Infinity;
          const nx = nextOf[s] ?? NS_GREEN;
          for (let c = 0; c < kids.length; c++) {
            const v = cost + (kids[c]?.next[nx] ?? Infinity);
            if (v < (boxBestOf[s] ?? Infinity)) {
              boxBestOf[s] = v;
              boxArgOf[s] = c;
            }
          }
        }
        if (neutral !== null) {
          kinds.forEach(({ kind, after: afterKind }, k) => {
            const cost = stopCost[kind.cond] ?? Infinity;
            for (let c = 0; c < kids.length; c++) {
              const kid = kids[c];
              if (kid === undefined) continue;
              const v = cost + afterKind(kid.next, 0);
              if (v < (neutralBoxOf[k] ?? Infinity)) {
                neutralBoxOf[k] = v;
                neutralArgOf[k] = c;
              }
            }
          });
        }
      }
      // the 70 % limit: no lap starts on a set that has run its laps (the car's set: i laps since `fromLap`)
      const jLast = node.tyre === null ? (i < w.limit ? jTo : jFrom - 1) : Math.min(jTo, w.limit - 1);
      if (jLast < jTo) out.fill(Infinity, Math.max(jFrom, jLast + 1) * ns, (jTo + 1) * ns);
      const lapAt = (cond: number): number => (cond * n + i) * n;
      const at0 = lapAt(0);
      const at1 = lapAt(1);
      const at2 = lapAt(2);
      for (let j = jFrom; j <= jLast; j++) {
        const row = j * ns;
        const nextRow = (j + 1) * ns;
        const decided = (i * n + j) * ns;
        for (let s = 1; s < ns; s++) {
          const cond = condOf[s] ?? 0;
          const ms = lt[(cond === 0 ? at0 : cond === 1 ? at1 : at2) + j] ?? Infinity;
          const stay = last ? node.terminal : (self[nextRow + (nextOf[s] ?? NS_GREEN)] ?? Infinity);
          const boxBest = boxBestOf[s] ?? Infinity;
          const boxes = boxBest < stay;
          out[row + s] = ms + (boxes ? boxBest : stay);
          decisions[decided + s] = boxes ? (boxArgOf[s] ?? -1) : -1;
          if (i === 0) {
            solved.firstStay[s] = ms + stay;
            solved.firstBox[s] = ms + boxBest;
            solved.firstBoxArg[s] = boxArgOf[s] ?? -1;
          }
        }
        let green = 0;
        for (let g = 0; g < greens; g++) green += (greenWeights[g] ?? 0) * (out[row + (greenStates[g] ?? 0)] ?? Infinity);
        out[row + NS_GREEN] = green;
        if (neutral === null) continue;
        // an SC or VSC starting this lap, its length by its pmf: staying out and (where kept) boxing onto the best child
        const at = i * n + j;
        for (let k = 0; k < kinds.length; k++) {
          const entry = kinds[k];
          if (entry === undefined) continue;
          const target = neutral[entry.kind.key];
          const ms = lt[(entry.kind.cond === 1 ? at1 : at2) + j] ?? Infinity;
          if (last) {
            target.stay[at] = ms + node.terminal;
            continue;
          }
          target.stay[at] = ms + entry.after(self, nextRow);
          const arg = neutralArgOf[k] ?? -1;
          if (target.box === null || target.boxArg === null || arg < 0) continue;
          target.box[at] = ms + (neutralBoxOf[k] ?? Infinity);
          target.boxArg[at] = arg;
        }
      }
      if (i === 0) solved.first.set(out.subarray(0, ns));
      const jEntry = node.tyre === null ? i : 0;
      if (jEntry >= jFrom && jEntry <= jTo) solved.entry.set(out.subarray(jEntry * ns, (jEntry + 1) * ns), i * ns);
    }
    for (const w of works) [w.cur, w.next] = [w.next, w.cur];
  }
  return { nodes: works.map((w) => w.solved), lapTimes: tables, layout };
}

/** The value at `fromLap` of a solved node, its first lap's action free (`'free'`), forced to box or to stay. */
export function valueAtStart(input: DpInput, layout: Layout, solved: SolvedNode, action: 'free' | 'box' | 'stay'): number {
  const of = action === 'free' ? solved.first : action === 'box' ? solved.firstBox : solved.firstStay;
  const at = (state: number): number => of[state] ?? Infinity;
  const { active } = input;
  if (active !== null) {
    let v = 0;
    active.remaining.forEach((p, k) => {
      if (p > 0) v += p * at(layout.stateOf(active.condition, k));
    });
    return v;
  }
  if (action === 'free') return at(NS_GREEN);
  const { byLap, vscByLap, scDur, vscDur } = input.hazard;
  const pSc = byLap[0] ?? 0;
  const pVsc = vscByLap[0] ?? 0;
  let v = 0;
  if (1 - pSc - pVsc > 0) v += (1 - pSc - pVsc) * at(NS_NO_START);
  scDur.forEach((p, k) => {
    if (pSc * p > 0) v += pSc * p * at(layout.stateOf('sc', k));
  });
  vscDur.forEach((p, k) => {
    if (pVsc * p > 0) v += pVsc * p * at(layout.stateOf('vsc', k));
  });
  return v;
}

/**
 * A node's path where no neutralisation comes (an active one ends on its first possible lap): its stops.
 * `firstAction` forces the action at the end of `fromLap`.
 */
export function greenPath(input: DpInput, layout: Layout, graph: GraphSolution, root: number, firstAction: 'free' | 'box' | 'stay' = 'free'): DpPlan['stops'] {
  let s = NS_NO_START;
  if (input.active !== null) s = layout.stateOf(input.active.condition, Math.max(0, input.active.remaining.findIndex((p) => p > 0)));
  const solved = nodeAt(graph, root);
  if (firstAction === 'free') return pathFrom(input, layout, graph, { index: root, i: 0, j: 0, s });
  const arg = firstAction === 'box' ? (solved.firstBoxArg[s] ?? -1) : -1;
  const at = afterLap(layout, s);
  const child = solved.node.children[arg];
  if (child === undefined) return pathFrom(input, layout, graph, { index: root, i: 1, j: 1, s: at });
  return [{ lap: input.fromLap, compound: child.compound }, ...pathFrom(input, layout, graph, { index: child.node, i: 1, j: 0, s: at })];
}

/** The state of the next lap's start on the path where no neutralisation comes. */
export const afterLap = (layout: Layout, s: number): number => {
  const next = layout.nextOf[s] ?? NS_GREEN;
  return next === NS_GREEN ? NS_NO_START : next;
};

/** A node's path from lap offset `i`, laps on its set `j`, state `s`, where no neutralisation comes: its stops. */
export function pathFrom(input: DpInput, layout: Layout, graph: GraphSolution, from: { index: number; i: number; j: number; s: number }): DpPlan['stops'] {
  const n = input.totalLaps - input.fromLap + 1;
  const stops: DpPlan['stops'] = [];
  let { index, j, s } = from;
  for (let i = from.i; i < n; i++) {
    const solved = nodeAt(graph, index);
    const arg = solved.decisions[(i * n + j) * layout.ns + s] ?? -1;
    s = afterLap(layout, s);
    const child = solved.node.children[arg];
    if (child !== undefined) {
      stops.push({ lap: input.fromLap + i, compound: child.compound });
      index = child.node;
      j = 0;
    } else j = solved.node.tyre === null ? i + 1 : j + 1;
  }
  return stops;
}

/** The feasible plans of a plan-graph solve, best first: per sequence root its expected time, its green path and its root. */
export function plansOf(input: DpInput, layout: Layout, graph: GraphSolution, roots: readonly number[]): (Play & { root: number })[] {
  const plans: (Play & { root: number })[] = [];
  for (const root of roots) {
    const expectedMs = valueAtStart(input, layout, nodeAt(graph, root), 'free');
    if (Number.isFinite(expectedMs)) plans.push({ stops: greenPath(input, layout, graph, root), expectedMs, root });
  }
  return plans.sort((a, b) => a.expectedMs - b.expectedMs);
}
