// The closure check's level world (task CLOSURELEVEL; plan 2 Task X1; C62a "In a run", C84: synthetic sessions only):
// rounds of a practice and a race on one track, each session simulated by the closure's own support (`raceSlice`: every
// lap the lap formula at its state plus seeded noise) with every value but the track's base lap T the model's own
// (`learnedModel` on the declared defaults), so the closure's terms are exact but T. One estimator learns T (`toy-base`,
// owning `session-levels.base`, kind 1, as the real entry declares it): each AI lap's T recovered from its lap time by
// the lap formula's other terms, pooled with known noise. The track's τs are planted (a wide round level, a narrow
// session level: rounds differ, a round's sessions do not), and its evolution 0 (session progress enters no lap).
import { workerData } from 'node:worker_threads';
import { ALL_ENTRIES, lapFormulaMs, learnedModel, type LapValues } from '@pitwall/analysis';
import { carId, LEARN_HYPER_DEFAULTS, RACE_LENGTHS, type EntryDeclaration, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { HUMAN_SLOT, raceSlice, stateOf, T_MS } from '../../../../../packages/analysis/test/shared/closure/support.ts';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { declaredValue, holds } from '../../../src/profiles/defaults.ts';
import type { ChainInput, ChainSession } from '../../../src/profiles/learn/chain.ts';
import { CTX, ref } from '../learn/support.ts';
import { RATINGS, trackFiles } from '../support.ts';

/** The world's track (`raceSlice`'s). */
export const LEVEL_TRACK: ProfileId = 'track:26';
export const BASE_KEY: EntryKey = 'session-levels.base';
/** The planted lap noise (ms; `raceSlice`'s default). */
export const NOISE_MS = 40;
/** The planted round level's and session level's spreads (fractions of T, within the entries' range). */
export const TAU_ROUND = 0.02;
export const TAU_SESSION = 0.0005;

/** The estimator that learns T: `session-levels.base`'s, here a toy's. */
export const BASE_ID = 'toy-base';

/** Every declared entry, `session-levels.base` owned by `toy-base`, of `kind` (default its own, 1). */
export function levelEntries(kind?: EntryDeclaration['kind']): readonly EntryDeclaration[] {
  return ALL_ENTRIES.map((e) => (e.key === BASE_KEY ? { ...e, estimator: BASE_ID, ...(kind !== undefined && { kind }) } : e));
}

/** The planted values the declared defaults leave as they are: the track's τs and its evolution 0 (every setting). */
function overrides(): Record<ValueRef, ProfileValue> {
  const out: Record<ValueRef, ProfileValue> = {
    [ref(LEVEL_TRACK, `${BASE_KEY}.tauRound`)]: pv(TAU_ROUND, 1e-6),
    [ref(LEVEL_TRACK, `${BASE_KEY}.tauSession`)]: pv(TAU_SESSION, 1e-6),
  };
  for (const k of ['track-evolution.evolution', ...RACE_LENGTHS.map((rl) => `track-evolution.evolution#${rl}`)]) out[ref(LEVEL_TRACK, k)] = pv(0, 1e-9);
  return out;
}

/**
 * The declared defaults with the planted overrides (`declaredOf`'s reads: a planted value, else the bridge's
 * `declaredValue` of an entry the profile holds), each value read once. The track files are built once, not per read
 * (`declaredOf` builds them on every read: most of the world's build; task CTSLOW).
 */
function declaredWorld(entries: readonly EntryDeclaration[]): ReadValue {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const planted = overrides();
  const sources = { tracks: trackFiles(), ratings: RATINGS };
  const memo = new Map<ValueRef, ProfileValue | undefined>();
  return (profile, key) => {
    const r = ref(profile, key);
    if (!memo.has(r)) {
      const e = byKey.get(key);
      memo.set(r, planted[r] ?? (e === undefined || !holds(e, profile) ? undefined : declaredValue(e, profile, sources)));
    }
    return memo.get(r);
  };
}

/**
 * Each slot's values as the closure's model gives them on the declared defaults (T aside). The model is built at the
 * first call: a fold thread, which measures nothing, never builds it.
 */
function modelValues(entries: readonly EntryDeclaration[], declared: ReadValue): (slot: number) => LapValues {
  let model: ReturnType<typeof learnedModel> | undefined;
  const bySlot = new Map<number, LapValues>();
  return (slot) => {
    let v = bySlot.get(slot);
    if (v === undefined) {
      model ??= learnedModel(raceSlice({ uid: 'skeleton' }), declared, entries.map((e) => e.key));
      const k = model.values(carId(slot), slot === HUMAN_SLOT ? 'human' : 'ai', 'C3');
      if (!k.known) throw new Error(`the model holds no values of slot ${slot}: ${k.reason}`);
      v = k.value;
      bySlot.set(slot, v);
    }
    return v;
  };
}

/** One session's T statistic: its name, its track, its AI laps' recovered T (count, sum). */
type BaseStat = readonly { name: string; track: ProfileId; n: number; sum: number }[];

/** Whether `frame` lies in one of `ranges`. */
const covers = (frame: number, ranges: readonly { from: number; to?: number }[]): boolean => ranges.some((r) => frame >= r.from && (r.to === undefined || frame < r.to));

/**
 * `toy-base`: per AI lap of a clean lap (no stop, no neutralisation) T = (lap − the formula at T = 0) / (its slope in
 * T), the other terms the planted ones; pooled with the known noise, shrunk toward its declared default (a root).
 */
function baseEstimator(values: (slot: number) => LapValues): Estimator<BaseStat> {
  const pooled = (s: BaseStat, p: ProfileId) => {
    let n = 0;
    let sum = 0;
    for (const x of s) {
      if (x.track !== p) continue;
      n += x.n;
      sum += x.sum;
    }
    return { n, sum };
  };
  const tracks = (s: BaseStat): ProfileId[] => [...new Set(s.filter((x) => x.n > 0).map((x) => x.track))].sort();
  return {
    id: BASE_ID,
    unit: 'toy',
    entries: [BASE_KEY],
    isolatedBy: 'each AI lap less the planted other terms',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: { [BASE_KEY]: {} },
    measure: (slice: DeepReadonly<SessionSlice>) => {
      let n = 0;
      let sum = 0;
      const race = slice.kind === 'race';
      for (const l of slice.projection.laps) {
        if (l.inLap || l.outLap || l.scShare > 0 || l.vscShare > 0) continue;
        const slot = l.carId as number;
        const frames = slice.roleFrames.find((r) => (r.car as number) === slot);
        if (frames === undefined || !covers(l.frame as number, frames.ai)) continue;
        const state = stateOf(l.lapNumber, slot, race);
        const v = values(slot);
        const at0 = lapFormulaMs({ ...v, baseMs: 0 }, state);
        const slope = lapFormulaMs({ ...v, baseMs: 1 }, state) - at0;
        n += 1;
        sum += (l.lapTimeMs - at0) / slope;
      }
      return [{ name: `${slice.ref.sessionUid}/${slice.ref.weekendId}`, track: slice.association.track, n, sum }];
    },
    empty: [],
    combine: (a, b) => [...a, ...b],
    subtract: (a, b) => {
      const drop = new Set(b.map((x) => x.name));
      return a.filter((x) => !drop.has(x.name));
    },
    // a track value: unweighted (R16)
    discount: (s) => s,
    estimate: (s, prior) => {
      const out: ProfileValues = {};
      for (const p of tracks(s)) {
        const { n, sum } = pooled(s, p);
        const pr = prior(p, BASE_KEY);
        const mu = pr !== undefined && pr.value.known ? pr.value.value : T_MS;
        const V = pr === undefined ? 1e12 : Math.max(pr.total, 1e-9) ** 2;
        const precision = 1 / V + n / NOISE_MS ** 2;
        out[p] = { [BASE_KEY]: pv((mu / V + sum / NOISE_MS ** 2) / precision, 1 / Math.sqrt(precision)) };
      }
      return out;
    },
    fromValue: () => [],
    observe: (s) => {
      const values_: Record<ValueRef, Observation> = {};
      for (const p of tracks(s)) {
        const { n, sum } = pooled(s, p);
        values_[ref(p, BASE_KEY)] = { kind: 'normal', value: sum / n, variance: NOISE_MS ** 2 / n, df: Math.max(n - 1, 1), sensitivities: {} };
      }
      return { values: values_, blocks: [] };
    },
  };
}

/**
 * `toy-level-reader`: an estimator with no entries of its own that reads `toy-base` through `levelReads`, as the
 * registry's warm-up and pace estimators read `session-levels.levels`: what makes the chain compute session values of
 * T (training and held sessions alike; CHECKLEVEL, CLOSURELEVEL as ruled (a): only the level nuisance).
 */
function levelReader(): Estimator<never[]> {
  return {
    id: 'toy-level-reader',
    unit: 'toy',
    entries: [],
    isolatedBy: 'nothing: it only reads the level',
    reads: [BASE_ID],
    levelReads: [BASE_ID],
    kind: 'quick',
    version: 1,
    parents: {},
    measure: () => [],
    empty: [],
    combine: () => [],
    subtract: () => [],
    discount: (s) => s,
    estimate: () => ({}),
    fromValue: () => [],
    observe: () => ({ values: {}, blocks: [] }),
  };
}

/**
 * The world's chain options: `session-levels.base`'s kind (default its own, 1); with `guardThreads` each estimator's
 * `measure` throws inside a fold thread (`fold-worker.ts`, its `workerData.foldWorker`), so a statistic a thread
 * measured instead of reading it from the handed-over ones fails the run (CLOSURETHREADS).
 */
export type ClosureWorldArgs = { baseKind?: EntryDeclaration['kind']; guardThreads?: boolean };

/** Whether this module runs inside a fold thread (`fold-worker.ts` starts each with `workerData.foldWorker`). */
const inFoldThread = (): boolean => (workerData as { foldWorker?: unknown } | null)?.foldWorker === true;

/** `e` whose `measure` throws in a fold thread: a thread gets no projection and measures nothing (CLOSURETHREADS). */
function guarded(e: Estimator<unknown>): Estimator<unknown> {
  return {
    ...e,
    measure: (slice, ctx) => {
      if (inFoldThread()) throw new Error(`closure world: ${e.id} measured a statistic in a fold thread`);
      return e.measure(slice, ctx);
    },
  };
}

/** A round of the world: its name and its sessions' base lap T (ms). */
export type WorldRound = { round: string; levelMs: number };

/**
 * The world's sessions and the chain's input: per round a practice and a race (each its own seed), every value but T
 * the model's own, T the round's; `baseKind`: `session-levels.base`'s kind (default its own, 1).
 */
export function closureWorld(rounds: readonly WorldRound[], o: ClosureWorldArgs = {}): { sessions: ChainSession[]; chain: Omit<ChainInput, 'sessions' | 'stats'> } {
  const entries = levelEntries(o.baseKind);
  const declared = declaredWorld(entries);
  const values = modelValues(entries, declared);
  const sessions: ChainSession[] = rounds.flatMap((r, i) =>
    (['practice', 'race'] as const).map((kind, j) => {
      const slice = raceSlice({ uid: `${r.round}-${kind}`, kind, round: r.round, seed: 11 + 2 * i + j, values: (slot) => ({ ...values(slot), baseMs: r.levelMs }) });
      return { ref: slice.ref, slice, round: r.round, open: false, gameVersion: null };
    }),
  );
  return {
    sessions,
    chain: {
      estimators: [baseEstimator(values) as Estimator<unknown>, levelReader() as Estimator<unknown>].map((e) => (o.guardThreads === true ? guarded(e) : e)),
      hyper: LEARN_HYPER_DEFAULTS,
      excluded: () => false,
      declared,
      ctx: CTX,
      entries,
      rulesVersion: 'rules-test',
    },
  };
}

/**
 * What a fold worker thread builds (`FoldWork.moduleHref`'s export; CLOSURETHREADS): the world's chain input of `args`,
 * without its sessions (handed over as data) and its statistics cache; the same as `closureWorld(rounds, args).chain`.
 */
export function chainWork(args: ClosureWorldArgs): Omit<ChainInput, 'sessions' | 'stats'> {
  return closureWorld([], args).chain;
}
