// The closure check's folds (race model Plan 2 Task X1; task CLOSURELEVEL; C62a "In a run"; FIXRUN5 D6): `profiles
// closure`'s work over the sessions it read, leave-round-out.
import { closure, learnedModel, windowsOf, type ClosureRow } from '@pitwall/analysis';
import { unknown, type EntryKey, type ProfileId, type SessionRef } from '@pitwall/domain';
import { chainOrder, type DeepReadonly, type ProfileValues, type SessionSlice } from '@pitwall/engine/readers';
import { heldAsOfName, runChain, sessionName, STAGES, statOf, type ChainInput, type ChainSession, type StatsCache } from '../learn/chain.ts';
import { foldPlan, rssMb, startFoldThreads, type FoldDone, type FoldUnit, type FoldWork } from './held-out.ts';

/** One held session's closure: its slice and its rows. */
export type ClosureSession = { slice: DeepReadonly<SessionSlice>; rows: ClosureRow[] };

/** Per session (by `sessionName`), the frames its windows start at: what its values are read as of (D6). */
export type AsOfFrames = Readonly<Record<string, readonly number[]>>;

/**
 * The frames `closure` reads a session's values as of (D6): for each window of a lap it predicts, the session's last
 * checkpoint (frame 0, the frame after the leader's crossing of each lap) at or before the window's start, ascending.
 * Asked of `closure` itself (its `values` records them), so the frames are exactly those its rows read.
 */
export function asOfFramesOf(slice: DeepReadonly<SessionSlice>): number[] {
  const frames = new Set<number>();
  closure(
    slice,
    (_car, _role, _compound, asOf) => {
      if (asOf !== undefined) frames.add(asOf);
      return unknown('notApplicable');
    },
    () => unknown('notApplicable'),
    windowsOf(slice.projection),
  );
  return [...frames].sort((a, b) => a - b);
}

/** Every session's as-of frames (D6), by `sessionName`. */
const asOfOf = (once: readonly ChainSession[]): AsOfFrames => Object.fromEntries(once.map((s) => [sessionName(s.ref), asOfFramesOf(s.slice)]));

/**
 * `profiles closure`'s folds (X1; CLOSURELEVEL; D6): the sessions once (by `sessionName`); per round (in order of first
 * appearance), M7a's chain on every other round's sessions, then each of the round's sessions (in order) closed window
 * by window against `learnedModel` on the fold's values (X1: leave-round-out), the level nuisance excepted (user
 * 2026-12-01, option a): each value of an estimator `levels` names (the CLI's: `session-levels.levels` only, user
 * 2026-12-01: the closure holds the base lap time's level, never driver-pace's offset or the pass difficulty) at the held
 * session's own session value as of each window's start (`runChain`'s `sessionValues`, `RunOptions.held` and
 * `heldAsOf`: from its round's sessions that started before it and its own laps before the window, CHECKEARLY, R88, D6;
 * as of the session's last checkpoint at or before the window's start, `asOfFramesOf`),
 * every other value at the fold's learned value, else declared, so a window's own terms never absorb its residual and
 * no window reads its own or a later lap's level (out of sample).
 */
export function closureFolds(sessions: readonly ChainSession[], chain: Omit<ChainInput, 'sessions' | 'stats'>, stats: StatsCache, levels: readonly string[]): ClosureSession[] {
  const plan = foldPlan(sessions, 'round');
  const input: ChainInput = { ...chain, sessions: plan.once, stats };
  const asOf = asOfOf(plan.once);
  return plan.units.flatMap((unit) => closureRows(chain, plan.once, unit, closureFoldReads(input, plan.once, unit, levels, asOf)));
}

/**
 * The values a closure fold's rows read (CLOSURETHREADS), what a fold thread answers (it holds no projection): the
 * fold's learned values, and per held session (by `sessionName`) its own session value of each value of an estimator
 * `levels` names (`heldValueOf`'s, the first in its order), also as of each of its window starts (by `heldAsOfName`,
 * D6); none when no closed session trains the fold.
 */
export type ClosureFoldReads = { values: ProfileValues; held: Record<string, ProfileValues> };

/**
 * One closure fold's chain (`unit` the held round): `runChain` on every other session of `once`, the round's sessions
 * held, each also as of its window starts `asOf` names (D6); its reads (`ClosureFoldReads`).
 */
export function closureFoldReads(input: ChainInput, once: readonly ChainSession[], unit: FoldUnit, levels: readonly string[], asOf: AsOfFrames = {}): ClosureFoldReads | undefined {
  const inUnit = new Set(unit.members);
  const members = once.filter((s) => inUnit.has(sessionName(s.ref)));
  const training = once.filter((s) => !inUnit.has(sessionName(s.ref)));
  if (!training.some((s) => !s.open)) return undefined;
  const heldAsOf = Object.fromEntries(members.map((m) => [sessionName(m.ref), asOf[sessionName(m.ref)] ?? []]));
  const fold = runChain({ ...input, sessions: training }, { held: members, listing: once, heldAsOf });
  const held: Record<string, ProfileValues> = {};
  for (const m of members) {
    const name = sessionName(m.ref);
    for (const at of [name, ...(heldAsOf[name] ?? []).map((frame) => heldAsOfName(name, frame))]) {
      const own: ProfileValues = {};
      // `heldValueOf`'s order: the human stage, then the AI stage, each estimator in turn; the first value found wins
      for (const stage of ['human', 'ai'] as const) {
        for (const [id, byName] of Object.entries(fold.held?.[stage] ?? {})) {
          if (!levels.includes(id)) continue;
          for (const [profile, byKey] of Object.entries(byName[at] ?? {})) {
            for (const [key, v] of Object.entries(byKey)) {
              const values = (own[profile] ??= {});
              if (values[key] === undefined) values[key] = v;
            }
          }
        }
      }
      held[at] = own;
    }
  }
  return { values: fold.values, held };
}

/**
 * The held round's sessions closed (in `once`'s order) window by window against `learnedModel` on the fold's reads: each
 * read the held session's own value of a `levels` estimator as of the window's start (D6; a lap in no window: as of the
 * session's end), else the fold's learned value, else the declared default.
 */
function closureRows(chain: Omit<ChainInput, 'sessions' | 'stats'>, once: readonly ChainSession[], unit: FoldUnit, reads: ClosureFoldReads | undefined): ClosureSession[] {
  const inUnit = new Set(unit.members);
  const keys = chain.entries.map((e) => e.key);
  return once
    .filter((s) => inUnit.has(sessionName(s.ref)))
    .map((m) => {
      const name = sessionName(m.ref);
      const readOn = (own: ProfileValues | undefined) => (profile: ProfileId, key: EntryKey) =>
        (reads === undefined ? undefined : (own?.[profile]?.[key] ?? reads.values[profile]?.[key])) ?? chain.declared(profile, key);
      // the refs a held session's own values hold, at its end or as of any window start: the values read as of a frame
      const refs = new Map<string, readonly [ProfileId, EntryKey]>();
      for (const [at, own] of Object.entries(reads?.held ?? {})) {
        if (at !== name && !at.startsWith(`${name}@`)) continue;
        for (const [profile, byKey] of Object.entries(own)) for (const key of Object.keys(byKey)) refs.set(`${profile}|${key}`, [profile, key]);
      }
      const asOf = (frame: number | undefined) => readOn(reads?.held[frame === undefined ? name : heldAsOfName(name, frame)]);
      const model = learnedModel(m.slice, readOn(reads?.held[name]), keys, { refs: [...refs.values()], read: asOf });
      return { slice: m.slice, rows: closure(m.slice, model.values, model.stop, windowsOf(m.slice.projection)) };
    });
}

/**
 * A held session as of a window start (D6), as `runChain` cuts it (`chain.ts`'s `heldAsOf`, which a fold thread runs on
 * an empty projection): the facts describing frames before `frame`, the spans opened before it, under the ref whose
 * `sessionName` is `heldAsOfName`. Its statistics are measured here and handed to the fold threads.
 */
function asOfCopy(s: ChainSession, frame: number): ChainSession {
  const ref: SessionRef = { sessionUid: s.ref.sessionUid, weekendId: `${s.ref.weekendId}@${frame}` };
  const cut: Record<string, unknown> = {};
  for (const [list, entries] of Object.entries(s.slice.projection)) {
    if (list === 'appendedAt') cut[list] = {};
    else if (list === 'spans')
      cut[list] = Object.fromEntries(Object.entries(entries as Record<string, readonly { startFrame: number }[]>).map(([m, spans]) => [m, spans.filter((x) => x.startFrame < frame)]));
    else if (Array.isArray(entries)) cut[list] = (entries as readonly { frame?: unknown }[]).filter((x) => typeof x.frame !== 'number' || x.frame < frame);
    else cut[list] = entries;
  }
  return { ...s, ref, slice: { ...s.slice, ref, projection: cut } as unknown as DeepReadonly<SessionSlice> };
}

/** `closureFoldsOnThreads`' input (CLOSURETHREADS): the chain, what each fold thread builds it from, the sessions, the level estimators, the thread count (≥ 1), the first `maxFolds` rounds only, each finished fold. */
export type ClosureThreadsOptions = {
  chain: Omit<ChainInput, 'sessions' | 'stats'>;
  /** What each fold thread builds its chain from; needed with more than one thread. */
  work?: FoldWork;
  sessions: readonly ChainSession[];
  levels: readonly string[];
  threads: number;
  /** Only the first n rounds in `closureFolds`' order. */
  maxFolds?: number;
  /** Each finished fold: its index in fold order, the folds of the whole closure, its round, seconds, RSS, thread. */
  onFold?: (done: FoldDone) => void;
};

/** The closure's sessions (in `closureFolds`' order), the folds run, the folds of the whole closure. */
export type ClosureThreadsResult = { sessions: ClosureSession[]; foldsRun: number; foldsTotal: number };

/**
 * `closureFolds` with its folds on `threads` worker threads (CLOSURETHREADS; 1: in this thread), the check's pool
 * (`startFoldThreads`, `fold-worker.ts`): the same sessions and rows, in the same order, at any thread count and
 * completion order. Every statistic measured once, here, and handed over, the held sessions' copies as of each window
 * start too (D6); a thread gets no projection, runs each fold's chain and answers its reads (`closureFoldReads`); the
 * rows are built here.
 */
export async function closureFoldsOnThreads(o: ClosureThreadsOptions): Promise<ClosureThreadsResult> {
  const stats = new Map<string, unknown>();
  const plan = foldPlan(o.sessions, 'round');
  const input: ChainInput = { ...o.chain, sessions: plan.once, stats: { get: (k) => stats.get(k), set: (k, v) => void stats.set(k, v) } };
  const units = plan.units.slice(0, Math.min(o.maxFolds ?? plan.units.length, plan.units.length));
  if (o.threads > 1 && o.work === undefined) throw new Error('closureFoldsOnThreads: more than one thread needs the work each thread builds its chain from');
  const pool = o.threads > 1 && units.length > 0 ? await startFoldThreads(o.work as FoldWork, Math.min(o.threads, units.length)) : undefined;
  try {
    const asOf = asOfOf(plan.once);
    let reads: (ClosureFoldReads | undefined)[];
    if (pool === undefined) {
      reads = units.map((unit, index) => {
        const t = performance.now();
        const r = closureFoldReads(input, plan.once, unit, o.levels, asOf);
        o.onFold?.({ index, of: plan.units.length, held: unit.held, seconds: (performance.now() - t) / 1000, rssMb: rssMb(), thread: 1 });
        return r;
      });
    } else {
      // every statistic a fold reads, measured here once (a thread never measures: it gets no projection); a held
      // session's copies as of its window starts are observed by the estimators some estimator reads the levels of
      const order = chainOrder(input.estimators);
      for (const s of plan.once) for (const e of order) for (const stage of STAGES) statOf(e, s, stage, input);
      const levelRead = new Set(input.estimators.flatMap((e) => e.levelReads ?? []));
      const observers = order.filter((e) => levelRead.has(e.id));
      for (const s of plan.once)
        for (const frame of asOf[sessionName(s.ref)] ?? []) {
          const copy = asOfCopy(s, frame);
          for (const e of observers) for (const stage of STAGES) statOf(e, copy, stage, input);
        }
      const onFold = o.onFold;
      reads = await pool.run<ClosureFoldReads | undefined>(
        { once: plan.once, stats: [...stats] },
        units,
        { kind: 'closure', levels: o.levels, asOf },
        onFold === undefined ? undefined : (done) => onFold({ ...done, of: plan.units.length }),
      );
    }
    const sessions = units.flatMap((unit, i) => closureRows(o.chain, plan.once, unit, reads[i]));
    return { sessions, foldsRun: units.length, foldsTotal: plan.units.length };
  } finally {
    await pool?.close();
  }
}
