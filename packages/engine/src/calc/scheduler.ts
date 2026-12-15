import { unknown, type GameSettings, type Insight, type ProfileSnapshot, type RunPriors, type RunSnapshots, type SessionTime } from '@pitwall/domain';
import type { HistoryDelta } from '../log/types.ts';
import type { Snapshotable } from '../runner/snapshotable.ts';
import type { ChangeTag } from '../step/types.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import { deepFreeze } from '../util/deep-freeze.ts';
import { InsightBook, type InsightBookState } from './insight-book.ts';
import { priorsOf } from './priors.ts';
import { profilesOf } from './run-snapshot.ts';
import { driversOf } from './profiles.ts';
import { RegistryError, type CalculatorRegistry } from './registry.ts';
import { isJobTrigger, type Cadence, type Calculator, type CalculatorId, type ChangeTrigger, type EngineView, type InsightChange } from './types.ts';

/**
 * What the scheduler is given per frame: an `EngineView` without the calculator outputs, which it keeps itself, with
 * the run's priors (C62a: the session-start snapshot and every picked one) instead of the view's snapshot, which it
 * picks from the projection's decisions, and with the run's profile snapshot (C62c; `null` without one) instead of the
 * view's per-slot profiles, which it builds with `driversOf`, and with the run's snapshots (C62a: the snapshot sidecar;
 * `null` without one) instead of the view's snapshot in force, which it picks with `profilesOf`.
 */
export type SchedulerInput = Omit<EngineView, 'outputs' | 'priors' | 'drivers' | 'profiles'> & {
  priors: DeepReadonly<RunPriors>;
  drivers: DeepReadonly<ProfileSnapshot> | null;
  profiles: DeepReadonly<RunSnapshots> | null;
};

export type SchedulerResult = {
  /** The calculators that ran successfully, in registry order. */
  ran: CalculatorId[];
  /** The outputs of every calculator that last ran successfully, including those from earlier frames. */
  outputs: ReadonlyMap<CalculatorId, unknown>;
  errors: Array<{ id: CalculatorId; error: unknown }>;
  insights: InsightChange[];
};

/** What happened since a calculator last ran successfully. */
type Pending = { changed: Set<ChangeTag>; delta: HistoryDelta };

type Slot = {
  lastRunAt: SessionTime | undefined;
  pending: Pending | undefined;
  /** Calculators this one reads that ran since it last ran successfully: like a change tag, they stay until it runs. */
  ranDependencies: Set<CalculatorId>;
  /** Boxed because an accumulator or output may legitimately be `undefined`. */
  acc: { value: unknown } | undefined;
  prevOutput: { value: unknown } | undefined;
  /** The session's game settings at the last successful run, kept for an `onChange` cadence on `sessionSettings` only. */
  settingsAtRun: DeepReadonly<GameSettings> | undefined;
  /** The basis (`basisKey`) and the profiles in force (`profilesKey`) at the last successful run (race model M8, review B1). */
  basisAtRun: string | undefined;
  profilesAtRun: string | undefined;
};

type Entry = { calc: Calculator; slot: Slot };

type Evaluation = { acc: Slot['acc']; output: unknown; raised: Insight[] | undefined };

const freshSlot = (): Slot => ({
  lastRunAt: undefined,
  pending: undefined,
  ranDependencies: new Set(),
  acc: undefined,
  prevOutput: undefined,
  settingsAtRun: undefined,
  basisAtRun: undefined,
  profilesAtRun: undefined,
});

type Rewound = NonNullable<HistoryDelta['rewound']>;

/** The earlier of two rewind targets: everything after it changed since a calculator last ran (Task 2 review F2). */
const earlier = (a: Rewound | undefined, b: Rewound | undefined): Rewound | undefined => {
  if (a === undefined || b === undefined) return a ?? b;
  return b.at < a.at || (b.at === a.at && b.frameId < a.frameId) ? b : a;
};

/** What one frame changed: its change tags and the projection's delta. */
type Change = { changed: ReadonlySet<ChangeTag>; delta: HistoryDelta };

/** Adds a frame to what is pending: the oldest `before`, the newest `after`, rewound if any frame was (to the earliest target). */
const absorb = (pending: Pending | undefined, change: Change): Pending => {
  if (pending === undefined) return { changed: new Set(change.changed), delta: change.delta };
  for (const tag of change.changed) pending.changed.add(tag);
  const rewound = earlier(pending.delta.rewound, change.delta.rewound);
  pending.delta = { before: pending.delta.before, after: change.delta.after, ...(rewound && { rewound }) };
  return pending;
};

/** A copy `absorb` cannot change: it adds to `changed` and replaces `delta`. */
const copyPending = (pending: Pending | undefined): Pending | undefined => pending && { changed: new Set(pending.changed), delta: pending.delta };

/** A calculator's slot as a snapshot keeps it: no accumulator (a rewind rebuilds it with `init`, C30), the previous output shared. */
type SlotBookkeeping = Pick<Slot, 'lastRunAt' | 'pending' | 'ranDependencies' | 'prevOutput' | 'settingsAtRun' | 'basisAtRun' | 'profilesAtRun'>;

/**
 * What the scheduler knows of the frames it ran on (`Scheduler.snapshot`): per calculator its last run, what is pending
 * and its previous output; the last outputs, the active insights and the failed calculators. Outputs are shared, not
 * copied: no unit changes an output after returning it (`freezeOutputs` makes one that does fail).
 */
export type SchedulerBookkeeping = {
  slots: ReadonlyMap<CalculatorId, SlotBookkeeping>;
  outputs: ReadonlyMap<CalculatorId, unknown>;
  insights: InsightBookState;
  failed: ReadonlySet<CalculatorId>;
};


/**
 * Whether the crossings pending since a calculator last ran, `[before, after)` of the `crossings` list, hold one of our
 * cars' (the player's or the teammate's, from the input's live state): only the new entries are read, never the list.
 */
const hasOurCrossing = (input: SchedulerInput, pending: Pending): boolean => {
  const { before, after } = pending.delta;
  const { playerCar, teammateCar } = input.live;
  const crossings = input.history.crossings;
  for (let i = before.crossings ?? 0; i < (after.crossings ?? 0); i += 1) {
    const car = crossings[i]?.carId;
    if (car !== undefined && (car === playerCar || car === teammateCar)) return true;
  }
  return false;
};

/**
 * Whether the lap records pending since a calculator last ran, `[before, after)` of the `laps` list, hold the leader's
 * (`positionAtEnd` 1): only the new entries are read, never the list.
 */
const hasLeaderLap = (input: SchedulerInput, pending: Pending): boolean => {
  const { before, after } = pending.delta;
  const laps = input.history.laps;
  for (let i = before.laps ?? 0; i < (after.laps ?? 0); i += 1) if (laps[i]?.positionAtEnd === 1) return true;
  return false;
};

/**
 * Whether the lap records pending since a calculator last ran, `[before, after)` of the `laps` list, hold one of our
 * cars' (the player's or the teammate's, from the input's live state), of any status: only the new entries are read.
 */
const hasOurLap = (input: SchedulerInput, pending: Pending): boolean => {
  const { before, after } = pending.delta;
  const { playerCar, teammateCar } = input.live;
  const laps = input.history.laps;
  for (let i = before.laps ?? 0; i < (after.laps ?? 0); i += 1) {
    const car = laps[i]?.carId;
    if (car !== undefined && (car === playerCar || car === teammateCar)) return true;
  }
  return false;
};

/** Whether two game settings differ in any field (every field is a plain value). */
const settingsDiffer = (a: DeepReadonly<GameSettings>, b: DeepReadonly<GameSettings>): boolean =>
  (Object.keys(a) as (keyof GameSettings)[]).some((key) => a[key] !== b[key]);

/** Whether the cadence runs on a change of the session's game settings (so the slot keeps the settings it last ran on). */
const watchesSettings = (cadence: Cadence): boolean => typeof cadence === 'object' && 'onChange' in cadence && cadence.onChange.includes('sessionSettings');

/** What the `basis` and `profiles` triggers compare between passes (race model M8, review B1). */
type PassKeys = { basis: string; profiles: string };

/** The basis in the input as a key: the sessions it names and the stored sessions loaded for it (none: `''`). */
const basisKey = (basis: SchedulerInput['basis']): string =>
  basis === undefined ? '' : JSON.stringify([basis.basis, basis.sessions.map((s) => `${s.sessionUid}@${s.weekendId}`)]);

/** The profiles in force as a key: the run snapshot's fingerprint and the association (none: `''`). */
const profilesKey = (profiles: EngineView['profiles']): string => {
  if (!profiles.known) return '';
  let key = PROFILES_KEYS.get(profiles.value);
  if (key === undefined) PROFILES_KEYS.set(profiles.value, (key = JSON.stringify([profiles.value.snapshot, profiles.value.association])));
  return key;
};
/** Each profiles view's key, made once (`profilesOf` hands the same view while snapshot and association stay). */
const PROFILES_KEYS = new WeakMap<object, string>();

/** Whether the basis or the profiles in force differ from those at the calculator's last run. */
const triggerChanged = (trigger: 'basis' | 'profiles', slot: Slot, keys: PassKeys): boolean =>
  trigger === 'basis' ? slot.basisAtRun !== keys.basis : slot.profilesAtRun !== keys.profiles;

/** The `basis` and `profiles` triggers of a cadence. */
const passTriggers = (cadence: Cadence): ('basis' | 'profiles')[] =>
  typeof cadence === 'object' && 'onChange' in cadence ? cadence.onChange.filter((t): t is 'basis' | 'profiles' => t === 'basis' || t === 'profiles') : [];

/** Whether a change `trigger` of an `onChange` cadence happened since the calculator's last run. */
const hasChange = (trigger: ChangeTrigger, slot: Slot, pending: Pending, input: SchedulerInput, keys: PassKeys): boolean => {
  if (trigger === 'leaderLap') return hasLeaderLap(input, pending);
  if (trigger === 'ourLap') return hasOurLap(input, pending);
  if (trigger === 'sessionSettings') {
    return pending.changed.has('session') && (slot.settingsAtRun === undefined || settingsDiffer(slot.settingsAtRun, input.live.session.settings));
  }
  if (trigger === 'basis' || trigger === 'profiles') return triggerChanged(trigger, slot, keys);
  return pending.changed.has(trigger);
};

/**
 * Whether a calculator's cadence asks for a run, given its slot and when it last ran. A rewind alone asks for none (C30:
 * a stateless reader does nothing on it): what is pending is what the frames since the last run on the current
 * timeline changed (`Scheduler.sinceRestore`), so a unit runs where a run without the undone frames runs it (C33).
 */
const isDue = (cadence: Cadence, lastRunAt: SessionTime, slot: Slot, pending: Pending, input: SchedulerInput, keys: PassKeys): boolean => {
  const now = input.live.sessionTime;
  if (cadence === 'frame') return true;
  const { before, after } = pending.delta;
  if (typeof cadence === 'object') {
    const rateDue = (hz: number | undefined): boolean => hz !== undefined && (now < lastRunAt || now - lastRunAt >= 1000 / hz);
    if (!('onChange' in cadence)) return rateDue(cadence.hz);
    return cadence.onChange.some((trigger) => hasChange(trigger, slot, pending, input, keys)) || rateDue(cadence.hz);
  }
  switch (cadence) {
    case 'lapCompleted':
      return (after.laps ?? 0) > (before.laps ?? 0);
    case 'pitStop':
      return (after.pitStops ?? 0) > (before.pitStops ?? 0);
    case 'sessionChange':
      return pending.changed.has('session');
    case 'ourCrossing':
      return hasOurCrossing(input, pending);
    case 'leaderLap':
      return hasLeaderLap(input, pending);
  }
};

/** Whether what the calculator reads changed since its last run; a `basis` or `profiles` trigger that fired counts whatever it reads (M8). */
const isAffected = (calc: Calculator, slot: Slot, pending: Pending, keys: PassKeys): boolean =>
  passTriggers(calc.cadence).some((t) => triggerChanged(t, slot, keys)) ||
  calc.reads.some((read) => {
    if (read === 'feed') return true;
    // Fixed for the run (C62c): the profiles never change, so they never make a unit run again.
    if (read === 'drivers') return false;
    return typeof read === 'object' ? slot.ranDependencies.has(read.calculator) : pending.changed.has(read);
  });

/**
 * Wraps each call of a calculator (`compute`, `init`, `update`, `output`) and returns the call's result. The engine
 * reads no clock itself: a caller that wants timings measures inside the hook.
 */
export type OnCalculatorRun = <T>(id: CalculatorId, run: () => T) => T;

export type SchedulerOptions = {
  onCalculatorRun?: OnCalculatorRun;
  /**
   * Freezes every output deep once its calculator returned it, so a unit that changes an output afterwards throws (and
   * is reported as a calculator error): the bookkeeping's snapshots share the outputs (C27). For test runs; off by default.
   */
  freezeOutputs?: boolean;
};

const direct: OnCalculatorRun = (_id, run) => run();

/** Computes without touching the slot, so a throw leaves the calculator as it was. */
const evaluate = (calc: Calculator, slot: Slot, view: EngineView, hook: OnCalculatorRun): Evaluation => {
  let acc: Slot['acc'];
  let output: unknown;
  if (calc.kind === 'quick') {
    output = hook(calc.id, () => calc.compute(view));
  } else {
    const next = hook(calc.id, () =>
      slot.acc === undefined || view.delta.rewound !== undefined ? calc.init(view) : calc.update(slot.acc.value, view.delta, view),
    );
    acc = { value: next };
    output = hook(calc.id, () => calc.output(next, view));
  }
  return { acc, output, raised: calc.insights?.(output, slot.prevOutput?.value, view) };
};

const calculatorError = (id: CalculatorId, error: unknown, input: SchedulerInput): Insight => ({
  key: `system.calculatorError:${id}`,
  severity: 'advisory',
  category: 'system',
  feedId: input.live.feedId,
  kind: 'system.calculatorError',
  params: { calculatorId: id, message: error instanceof Error ? error.message : String(error) },
  raisedAt: input.live.sessionTime,
});

/**
 * Runs the needed calculators on each frame, in dependency order, when they are due and affected (spec 7.3).
 * A calculator that throws is reported, not propagated: its dependents are skipped and the rest run on.
 */
export class Scheduler implements Snapshotable<SchedulerBookkeeping> {
  readonly #registry: CalculatorRegistry;
  readonly #entries: readonly Entry[];
  readonly #slots: ReadonlyMap<CalculatorId, Slot>;
  readonly #outputs = new Map<CalculatorId, unknown>();
  readonly #book = new InsightBook();
  /** Calculators whose last attempt threw, or that were skipped because a dependency did; cleared when they succeed. */
  readonly #failed = new Set<CalculatorId>();
  readonly #hook: OnCalculatorRun;
  readonly #freezeOutputs: boolean;
  #needed: ReadonlySet<CalculatorId> = new Set();
  /** The runner's word on the rewound frame it hands out next (`sinceRestore`), until that frame's pass takes it. */
  #sinceRestore: Change | undefined;

  constructor(registry: CalculatorRegistry, opts: SchedulerOptions = {}) {
    this.#registry = registry;
    this.#hook = opts.onCalculatorRun ?? direct;
    this.#freezeOutputs = opts.freezeOutputs === true;
    this.#entries = registry.order.map((calc) => ({ calc, slot: freshSlot() }));
    this.#slots = new Map(this.#entries.map(({ calc, slot }) => [calc.id, slot]));
  }

  get activeInsights(): Insight[] {
    return this.#book.active;
  }

  /**
   * Only these calculators and the ones they read, transitively, run. Returns the calculators needed now that were
   * not before, in registry order. Throws `RegistryError` for an unknown id.
   */
  setNeeded(ids: Iterable<CalculatorId>): CalculatorId[] {
    const needed = this.withDependencies(ids);
    const before = this.#needed;
    this.#needed = needed;
    return this.#registry.order.map((calc) => calc.id).filter((id) => needed.has(id) && !before.has(id));
  }

  /** These calculators and the ones they read, transitively. Throws `RegistryError` for an unknown id. */
  withDependencies(ids: Iterable<CalculatorId>): Set<CalculatorId> {
    const found = new Set<CalculatorId>();
    const visit = (id: CalculatorId): void => {
      if (found.has(id)) return;
      const calc = this.#registry.get(id);
      if (calc === undefined) throw new RegistryError('unknownDependency', [id], `unknown calculator "${id}"`);
      found.add(id);
      for (const read of calc.reads) if (typeof read === 'object') visit(read.calculator);
    };
    for (const id of ids) visit(id);
    return found;
  }

  /** The bookkeeping now (C27); later runs leave it as it is. */
  snapshot(): SchedulerBookkeeping {
    const slots = new Map<CalculatorId, SlotBookkeeping>();
    for (const { calc, slot } of this.#entries) {
      const { lastRunAt, pending, ranDependencies, prevOutput, settingsAtRun, basisAtRun, profilesAtRun } = slot;
      slots.set(calc.id, { lastRunAt, pending: copyPending(pending), ranDependencies: new Set(ranDependencies), prevOutput, settingsAtRun, basisAtRun, profilesAtRun });
    }
    return { slots, outputs: new Map(this.#outputs), insights: this.#book.snapshot(), failed: new Set(this.#failed) };
  }

  /**
   * Puts the bookkeeping of `s` back. The accumulators stay as they are: the rewind that restores a snapshot reaches
   * every calculator as `delta.rewound`, and `init` rebuilds them (C30).
   */
  restore(s: SchedulerBookkeeping): void {
    this.#sinceRestore = undefined;
    for (const { calc, slot } of this.#entries) {
      const saved = s.slots.get(calc.id);
      if (saved === undefined) continue;
      slot.lastRunAt = saved.lastRunAt;
      slot.pending = copyPending(saved.pending);
      slot.ranDependencies = new Set(saved.ranDependencies);
      slot.prevOutput = saved.prevOutput;
      slot.settingsAtRun = saved.settingsAtRun;
      slot.basisAtRun = saved.basisAtRun;
      slot.profilesAtRun = saved.profilesAtRun;
    }
    this.#outputs.clear();
    for (const [id, output] of s.outputs) this.#outputs.set(id, output);
    this.#book.restore(s.insights);
    this.#failed.clear();
    for (const id of s.failed) this.#failed.add(id);
  }

  /**
   * The runner's word on a rewound frame (C27, C30, C33), right before it hands out its result: what that frame changed
   * since the bookkeeping `restore` put back (its own change tags; the projection from its lengths after the replay, with
   * the void fact's target as `rewound`). The pass whose `delta.rewound` is that target takes it in place of the input's
   * `changed` and `delta`, which are relative to the last result handed out (every tag; the lengths the undone frames
   * moved): so a unit runs there only where a run without the undone frames runs it, and an accumulator is rebuilt by
   * `init` when its unit next runs (the pending delta stays `rewound`, C31.5).
   */
  sinceRestore(change: Change): void {
    this.#sinceRestore = change;
  }

  /** Forgets accumulators, previous outputs and run times, so every needed calculator starts over. Outputs stay. */
  reset(): void {
    for (const { slot } of this.#entries) Object.assign(slot, freshSlot());
    this.#failed.clear();
    this.#sinceRestore = undefined;
  }

  /**
   * One pass over the needed calculators, in dependency order. With `only`, the other calculators are left untouched:
   * they neither run nor note what they missed (for a pass that adds nothing, like a demand change between frames).
   * With `force` (R78's planning pass; race model M8, review O1, P1), exactly the given calculators run, in dependency
   * order, whether needed, due or affected or not; one that reads a calculator that failed is still skipped (C48).
   */
  run(input: SchedulerInput, opts: { only?: ReadonlySet<CalculatorId>; force?: Iterable<CalculatorId> } = {}): SchedulerResult {
    const now = input.live.sessionTime;
    const ran = new Set<CalculatorId>();
    const errors: SchedulerResult['errors'] = [];
    const insights: InsightChange[] = [];
    // Once per pass (C62a): the snapshot the projection's decisions name, else the session-start one.
    const priors = priorsOf(input.history.decisions, input.priors);
    // Once per pass (C62c): per car slot its linked driver's profile from the run's snapshot.
    const drivers = driversOf(input.drivers, input.live.cars.length);
    // Once per pass (C39, C62a, C62c): the run snapshot in force and the association the decisions give; none without the run's snapshots.
    const profiles = input.profiles === null ? unknown('notApplicable') : profilesOf(input.history.decisions, input.profiles);
    const keys: PassKeys = { basis: basisKey(input.basis), profiles: profilesKey(profiles) };
    const force = opts.force === undefined ? undefined : new Set(opts.force);
    // A rewound frame's pass: what the frame changed since the restored bookkeeping, as the runner told (`sinceRestore`).
    const since = this.#sinceRestore;
    const rewoundFrame = since !== undefined && input.delta.rewound !== undefined && input.delta.rewound === since.delta.rewound;
    if (rewoundFrame) this.#sinceRestore = undefined;
    const change: Change = rewoundFrame ? since : input;

    for (const { calc, slot } of this.#entries) {
      if (opts.only !== undefined && !opts.only.has(calc.id)) continue;
      // Every calculator keeps track of what it missed, needed or not, so an accumulator never skips history.
      const pending = absorb(slot.pending, change);
      slot.pending = pending;
      if (force !== undefined ? !force.has(calc.id) : !this.#needed.has(calc.id)) continue;
      if (calc.reads.some((read) => typeof read === 'object' && this.#failed.has(read.calculator))) {
        this.#failed.add(calc.id);
        continue;
      }
      if (force === undefined) {
        // a job's trigger is due on a rewind (C30: every running job cancelled and re-triggered); a calculator is not
        const due = slot.lastRunAt === undefined || (isJobTrigger(calc.id) && pending.delta.rewound !== undefined) || isDue(calc.cadence, slot.lastRunAt, slot, pending, input, keys);
        if (!due || (slot.lastRunAt !== undefined && !isAffected(calc, slot, pending, keys))) continue;
      }

      const view: EngineView = {
        live: input.live,
        situation: input.situation,
        history: input.history,
        delta: pending.delta,
        changed: pending.changed,
        basis: input.basis,
        config: input.config,
        priors,
        track: input.track,
        drivers,
        profiles,
        feed: input.feed,
        outputs: this.#outputs,
      };
      let evaluation: Evaluation;
      try {
        evaluation = evaluate(calc, slot, view, this.#hook);
        if (this.#freezeOutputs) deepFreeze(evaluation.output); // a subtree an earlier output froze is skipped (deepFreeze)
      } catch (error) {
        this.#outputs.delete(calc.id);
        this.#failed.add(calc.id);
        errors.push({ id: calc.id, error });
        insights.push(...this.#book.apply(`error:${calc.id}`, [calculatorError(calc.id, error, input)], now));
        continue;
      }
      slot.acc = evaluation.acc;
      slot.prevOutput = { value: evaluation.output };
      slot.lastRunAt = now;
      if (watchesSettings(calc.cadence)) slot.settingsAtRun = { ...input.live.session.settings };
      slot.basisAtRun = keys.basis;
      slot.profilesAtRun = keys.profiles;
      slot.pending = undefined;
      slot.ranDependencies.clear();
      this.#outputs.set(calc.id, evaluation.output);
      this.#failed.delete(calc.id);
      ran.add(calc.id);
      for (const dependent of this.#registry.dependentsOf(calc.id)) this.#slots.get(dependent)?.ranDependencies.add(calc.id);
      insights.push(...this.#book.apply(`error:${calc.id}`, [], now));
      if (evaluation.raised !== undefined) insights.push(...this.#book.apply(`calc:${calc.id}`, evaluation.raised, now));
    }
    return { ran: [...ran], outputs: new Map(this.#outputs), errors, insights };
  }
}
