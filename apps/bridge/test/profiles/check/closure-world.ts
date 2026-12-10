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

// ---------------------------------------------------------------------------------------------------------------------
// FIXRUN5 lane CHECK (run5 revision §2.1, §2.2, §2.4; D6, D7, D14): the run5 terms planted (`terms`), each a test's
// value (never a research number): the standing start (`race-start.*`, R82), the neutralised laps (`race-hazard.*`,
// R83: every car runs in the queue, 10 ms behind the car ahead, so every SC lap is a queue lap at T_s · scPaceFactor and
// every VSC lap at T_s · vscPaceFactor), the stops (the lane losses per condition, the in-lap share, every stop level at
// one time so the mixture's mean is that time whatever the odds, R87), and slot `SC_STOPPER`'s stop under the SC (its
// in- and out-lap the SC's laps 20 and 21, D7).

/** The planted standing start (R82): lap 1's extra at grid slot 1, per slot behind it, lap 2's extra (every driver's own 0). */
export const START = { lap1Ms: 2_000, gridSlopeMs: 400, lap2Ms: 800 } as const;
/** The planted neutralised pace (R83): the SC queue's and the VSC's factors of T_s, the closing pace, the queue gap. */
export const NEUTRAL = { scPaceFactor: 1.4, vscPaceFactor: 1.3, scDeltaFactor: 1.15, scQueueGapMs: 10 } as const;
/** The planted stops (R86, R87): the lane loss per condition, the in-lap share, the one stationary time of every level. */
export const STOP = { green: 20_000, vsc: 15_000, sc: 12_000, inLapShare: 0.3, stationaryMs: 2_500 } as const;
/** The slot that stops under the SC (in-lap 20, out-lap 21). */
export const SC_STOPPER = 1;

/**
 * The planted values the declared defaults leave as they are: the track's τs and its evolution 0 (every setting); with
 * `terms` the run5 terms, without them the standing start 0 (`race-start.*`; every driver's own term is declared 0).
 */
function overrides(o: ClosureWorldArgs = {}): Record<ValueRef, ProfileValue> {
  const out: Record<ValueRef, ProfileValue> = {
    [ref(LEVEL_TRACK, `${BASE_KEY}.tauRound`)]: pv(o.tau?.round ?? TAU_ROUND, 1e-6),
    [ref(LEVEL_TRACK, `${BASE_KEY}.tauSession`)]: pv(o.tau?.session ?? TAU_SESSION, 1e-6),
  };
  const plant = (profile: ProfileId, key: EntryKey, value: number): void => {
    for (const k of [key, ...RACE_LENGTHS.map((rl) => `${key}#${rl}`)]) out[ref(profile, k)] = pv(value, 1e-9);
  };
  plant(LEVEL_TRACK, 'track-evolution.evolution', 0);
  if (o.terms !== true) {
    // no standing start in the races (`raceSlice` simulates none without `terms`): the model's start terms planted at 0,
    // so the start windows' terms stay exact (supervisor ruling, FIXRUN5 fix round 3)
    plant(LEVEL_TRACK, 'race-start.lap1Ms', 0);
    plant(LEVEL_TRACK, 'race-start.lap2Ms', 0);
    plant('track:population', 'race-start.gridSlopeMs', 0);
  }
  if (o.terms === true) {
    plant(LEVEL_TRACK, 'race-start.lap1Ms', START.lap1Ms);
    plant(LEVEL_TRACK, 'race-start.lap2Ms', START.lap2Ms);
    plant('track:population', 'race-start.gridSlopeMs', START.gridSlopeMs);
    for (const [k, v] of Object.entries(NEUTRAL)) plant(LEVEL_TRACK, `race-hazard.${k}`, v);
    plant(LEVEL_TRACK, 'pit-loss.laneMs.green', STOP.green);
    plant(LEVEL_TRACK, 'pit-loss.laneMs.vsc', STOP.vsc);
    plant(LEVEL_TRACK, 'pit-loss.laneMs.sc', STOP.sc);
    plant(LEVEL_TRACK, 'pit-loss.inLapShare', STOP.inLapShare);
    for (const i of [1, 2, 3]) plant(LEVEL_TRACK, `pit-stop.levelMs.${i}`, STOP.stationaryMs);
    plant(LEVEL_TRACK, 'pit-stop.levelJitterMs', 20);
  }
  return out;
}

/**
 * The declared defaults with the planted overrides (`declaredOf`'s reads: a planted value, else the bridge's
 * `declaredValue` of an entry the profile holds), each value read once. The track files are built once, not per read
 * (`declaredOf` builds them on every read: most of the world's build; task CTSLOW).
 */
function declaredWorld(entries: readonly EntryDeclaration[], o: ClosureWorldArgs = {}): ReadValue {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const planted = overrides(o);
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
 * `toy-base`: per AI lap of a clean lap (no stop, no neutralisation, no race lap 1 or 2) T = (lap − the formula at T =
 * 0) / (its slope in T), the other terms the planted ones; pooled with the known noise, shrunk toward its declared
 * default (a root).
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
        // a race's laps 1–2 hold the standing start (FIXRUN5, R82), which the toy's formula does not
        if (race && l.lapNumber <= 2) continue;
        const slot = l.carId as number;
        const frames = slice.roleFrames.find((r) => (r.car as number) === slot);
        if (frames === undefined || !covers(l.frame as number, frames.ai)) continue;
        // the lap's state from its own record (`stateOf`'s, whatever lap the car stopped on)
        const known_ = (k: { known: boolean; value?: number }): number => (k.known ? (k.value as number) : Number.NaN);
        const state = { ...stateOf(l.lapNumber, slot, race), setAgeLaps: l.tyreAgeAtStart, wearPct: known_(l.wearAtStartPct.fl), fuelKg: known_(l.fuelAtStartKg) };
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
export type ClosureWorldArgs = {
  baseKind?: EntryDeclaration['kind'];
  guardThreads?: boolean;
  /** The run5 terms planted in the model and the races (FIXRUN5; see `START`, `NEUTRAL`, `STOP`, `SC_STOPPER`). */
  terms?: boolean;
  /** Round `round`'s race's laps from `fromLap` on run `gap` (a fraction of T) above its round's level (D6: a level change within the race). */
  jump?: { round: string; fromLap: number; gap: number };
  /** The track's planted τs of T (fractions of T; default `TAU_ROUND`, `TAU_SESSION`). */
  tau?: { round: number; session: number };
};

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
  const declared = declaredWorld(entries, o);
  const values = modelValues(entries, declared);
  const terms = o.terms === true;
  const jump = o.jump;
  const sessions: ChainSession[] = rounds.flatMap((r, i) =>
    (['practice', 'race'] as const).map((kind, j) => {
      const slice = raceSlice({
        uid: `${r.round}-${kind}`,
        kind,
        round: r.round,
        seed: 11 + 2 * i + j,
        values: (slot) => ({ ...values(slot), baseMs: r.levelMs }),
        ...(jump !== undefined && kind === 'race' && r.round === jump.round && { lapShift: (n: number) => (n >= jump.fromLap ? jump.gap : 0) }),
        ...(terms && {
          // the standing start at each car's grid slot (`raceSlice`'s default: slot + 1), every driver's own term 0
          startMs: (n: number, slot: number) => (n === 1 ? START.lap1Ms + START.gridSlopeMs * slot : START.lap2Ms),
          // a neutralised lap: T_s times the queue's or the VSC's factor (every car in the queue)
          neutralisedMs: (_n: number, _slot: number, k: 'SC' | 'VSC', v: LapValues) => v.baseMs * (k === 'SC' ? NEUTRAL.scPaceFactor : NEUTRAL.vscPaceFactor),
          stopLap: (slot: number) => (slot === SC_STOPPER ? 20 : 10 + slot),
          stopOf: (_slot: number, condition: 'green' | 'vsc' | 'sc') => ({ laneMs: STOP[condition], stationaryMs: STOP.stationaryMs, inLapShare: STOP.inLapShare }),
        }),
      });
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
