// The "as of frame N" form of a unit (SP4.3a spec 6.1, plan review P1, P2): what it reads is the projection cut at N
// and the situation at N, with the run's fixed inputs; its scheduled run calls it at the current frame (`asOfNow`).
// `runAsOf` runs several such units in dependency order, so a profile aggregate or the scoreboard can rebuild a past
// frame's outputs.
import { known, unknown, type CarId, type CarKey, type ForecastSample, type FrameNumber, type GameSettings, type Known, type MachineId, type OpenSpan, type RaceLength, type SessionRef, type SessionTime, type Span } from '@pitwall/domain';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import type { LiveState } from '../state/live-state.ts';
import type { HistoryDelta, LogLengths, Projection } from '../log/types.ts';
import { projectionAsOf, projectionLengths, situationAt } from '../log/projection.ts';
import type { Situation } from '../situations/situation.ts';
import type { ProfileCtx, StoredDriverSession } from './profiles.ts';
import type { CalculatorId, Dependency, EngineView } from './types.ts';

/** A car's tyre sets as the live state holds them. */
export type LiveSets = DeepReadonly<LiveState>['cars'][number]['tyres']['sets'];

/**
 * The session's values an as-of form may read that the projection does not hold (ruling R17): `totalLaps` and our car
 * are fixed for the session; the cars' tyre sets and the weather forecast exist only now (the live state), so a cut or
 * stored view has none (rulings R17, R19).
 */
/** The session's weather now and its forecast, as the live state holds them. */
export type LiveWeather = Pick<DeepReadonly<LiveState>['session'], 'weather' | 'forecast' | 'forecastAccuracy' | 'nextForecast'>;

export type AsOfFixed = {
  totalLaps: Known<number>;
  playerCar: Known<CarId>;
  /** Our other car, where the feed has one (fixed for the session). */
  teammateCar: Known<CarId>;
  /** The session's AI difficulty (fixed for the session; Task 12's band). */
  aiDifficulty: Known<number>;
  /** The lobby's safety-car setting (fixed for the session; SP4.3b spec §5.2's lobby factor); absent reads as not received. */
  safetyCar: Known<GameSettings['safetyCar']>;
  /**
   * The race-length setting (R56; fixed for the session): the live state's, a planning round's race assumptions' in
   * `asOfEnded` (contract change 10, R72); `'unknown'` for a stored session (no live state) or a code the game does not list.
   */
  raceLength: RaceLength | 'unknown';
  /**
   * Team and race number per car slot, from Participants (C62; `null` for an empty slot): how a unit matches the
   * session's slots to `view.basis`'s. `unknown('notReceived')` before Participants.
   */
  carKeys: Known<readonly (CarKey | null)[]>;
  /**
   * The session itself (C62, C62a; simulator switch P1, review N3): its uid and weekend id, as the refined calculators
   * name the session they observe (the live state's, a stored session's own).
   */
  session: SessionRef;
  /** The lobby's equal car performance setting (C12a; fixed for the session); unknown for a stored session, which stores none here. */
  equalCars: Known<boolean>;
  setsNow: readonly LiveSets[] | null;
  weatherNow: LiveWeather | null;
};

/** What an "as of frame N" form reads (C39 minus live, delta, changed, feed): the projection cut at N and the situation at N. */
export type AsOfView = Pick<EngineView, 'config' | 'priors' | 'drivers' | 'profiles' | 'track' | 'basis'> & {
  fixed: AsOfFixed;
  history: Projection;
  situation: Situation;
  frame: FrameNumber | 'now';
  at: SessionTime;
  outputs: ReadonlyMap<CalculatorId, unknown>;
};

/**
 * An incremental unit's as-of fold (C31): its accumulator over the cut projection, `init` from scratch, `update` by the
 * delta between two cuts of one timeline, `output` at the cut (simulator switch Task I).
 */
export type AsOfFold<Acc = unknown> = {
  init(view: AsOfView): Acc;
  update(acc: Acc, delta: HistoryDelta, view: AsOfView): Acc;
  output(acc: Acc, view: AsOfView): unknown;
};

/**
 * A unit's "as of" form, as `runAsOf` runs it: its id, its reads (the order), and the form; an incremental unit also
 * its fold (`asOf` is then `output` of `init`), which `runAsOfSeries` folds frame by frame.
 */
export type AsOfUnit = { id: CalculatorId; reads: readonly Dependency[]; asOf(view: AsOfView): unknown; fold?: AsOfFold };

/** One frame of an as-of series: its number, its race-clock time, and the run inputs in force there where they differ from the view's. */
export type AsOfFrame = { frame: FrameNumber; at: SessionTime; profiles?: AsOfView['profiles']; basis?: AsOfView['basis'] };

/** The live state's team and race number per slot (C62): `null` for a slot Participants left empty; unknown before Participants. */
const carKeysNow = (view: EngineView): Known<readonly (CarKey | null)[]> => {
  const at = view.live.cars.reduce<number | undefined>((t, c) => (c.updatedAt.participants === undefined ? t : Math.max(t ?? 0, c.updatedAt.participants)), undefined);
  if (at === undefined) return unknown('notReceived');
  return known(view.live.cars.map((c) => (c.updatedAt.participants === undefined ? null : { teamId: c.identity.teamId, raceNumber: c.identity.raceNumber })), at);
};

/** A stored session's team and race number per slot (C62), `null` for a slot it stored none for; unknown without any. */
const carKeysStored = (session: StoredDriverSession): Known<readonly (CarKey | null)[]> => {
  if (session.cars.length === 0) return unknown('notReceived');
  const slots = Math.max(...session.cars.map((c) => c.carId)) + 1;
  const keys: (CarKey | null)[] = Array.from({ length: slots }, () => null);
  for (const c of session.cars) keys[c.carId] = { teamId: c.carKey.teamId, raceNumber: c.carKey.raceNumber };
  return known(keys, 0);
};

/**
 * The current view as an `AsOfView` (no cut). Every field is read from `view` only when the form reads it (getters), so
 * a unit's guarded view sees only what the unit declares (C41).
 */
export function asOfNow(view: EngineView): AsOfView {
  return {
    get history() { return view.history; },
    get situation() { return view.situation; },
    frame: 'now',
    get at() { return view.live.sessionTime; },
    get config() { return view.config; },
    get priors() { return view.priors; },
    get drivers() { return view.drivers; },
    get profiles() { return view.profiles; },
    get track() { return view.track; },
    get basis() { return view.basis; },
    get outputs() { return view.outputs; },
    fixed: {
      get totalLaps() { return known(view.live.session.totalLaps, view.live.sessionTime); },
      get playerCar() { return known(view.live.playerCar, view.live.sessionTime); },
      get teammateCar() { const t = view.live.teammateCar; return t === undefined ? unknown('notApplicable') : known(t, view.live.sessionTime); },
      get aiDifficulty() { return known(view.live.session.settings.aiDifficulty, view.live.sessionTime); },
      get safetyCar() { return known(view.live.session.settings.safetyCar, view.live.sessionTime); },
      get raceLength() { return view.live.session.settings.raceLength; },
      get carKeys() { return carKeysNow(view); },
      get session() { return { sessionUid: view.live.sessionUid, weekendId: String(view.live.session.link.weekend) }; },
      get equalCars() { return known(view.live.session.settings.equalCarPerformance, view.live.session.updatedAt); },
      get setsNow() { return view.live.cars.map((c) => c.tyres.sets); },
      get weatherNow() {
        const { weather, forecast, forecastAccuracy, nextForecast } = view.live.session;
        return { weather, forecast, forecastAccuracy, nextForecast };
      },
    },
  };
}

/** The units in an order where each comes after the given units it reads; among the ready ones, the first given goes next. */
const inReadsOrder = (units: readonly AsOfUnit[]): AsOfUnit[] => {
  const given = new Set(units.map((u) => u.id));
  const upstream = (u: AsOfUnit) => u.reads.flatMap((r) => (typeof r === 'object' && given.has(r.calculator) ? [r.calculator] : []));
  const done = new Set<CalculatorId>();
  const order: AsOfUnit[] = [];
  while (order.length < units.length) {
    const next = units.find((u) => !done.has(u.id) && upstream(u).every((id) => done.has(id)));
    if (next === undefined) throw new Error(`runAsOf: the units' reads form a cycle (${units.filter((u) => !done.has(u.id)).map((u) => u.id).join(', ')})`);
    done.add(next.id);
    order.push(next);
  }
  return order;
};

/**
 * Runs `units` on `view` in dependency order, each unit's output in the next one's `outputs`; returns every output. A
 * unit whose output `view.outputs` already holds is not run: its given output stays (review N3: a caller seeds the
 * outputs it has, e.g. the live refined and round outputs, and only the rest are rebuilt).
 */
export function runAsOf(units: readonly AsOfUnit[], view: AsOfView): ReadonlyMap<CalculatorId, unknown> {
  const outputs = new Map(view.outputs);
  for (const unit of inReadsOrder(units)) if (!outputs.has(unit.id)) outputs.set(unit.id, unit.asOf({ ...view, outputs }));
  return outputs;
}

/**
 * `runAsOf` at each of `frames` (ascending), `view`'s projection and situation cut at each (`projectionAsOf`), with each
 * frame's `at` and run inputs: an incremental unit's accumulator is made by `init` at the first frame and then folds the
 * delta of the cut projection between consecutive frames (`update`), never made again; every other unit runs its form
 * at each frame. A unit whose output `view.outputs` already holds is not run (as `runAsOf`). Equals `runAsOf` at every
 * frame (C31.3: the fold equals `init` over the cut), as the cuts of one timeline only grow.
 */
export function runAsOfSeries(units: readonly AsOfUnit[], view: AsOfView, frames: readonly AsOfFrame[]): ReadonlyMap<CalculatorId, unknown>[] {
  const order = inReadsOrder(units);
  const accs = new Map<CalculatorId, unknown>();
  let before: LogLengths | undefined;
  return frames.map((f) => {
    const cut = projectionAsOf({ history: view.history, situation: view.situation }, f.frame);
    const at: AsOfView = {
      ...view,
      history: cut.history,
      situation: cut.situation,
      frame: f.frame,
      at: f.at,
      ...(f.profiles !== undefined && { profiles: f.profiles }),
      ...(f.basis !== undefined && { basis: f.basis }),
    };
    const after = projectionLengths(cut.history);
    const delta: HistoryDelta = { before: before ?? after, after };
    const outputs = new Map(view.outputs);
    for (const unit of order) {
      if (outputs.has(unit.id)) continue;
      const v = { ...at, outputs };
      if (unit.fold === undefined) {
        outputs.set(unit.id, unit.asOf(v));
        continue;
      }
      const acc = accs.has(unit.id) ? unit.fold.update(accs.get(unit.id), delta, v) : unit.fold.init(v);
      accs.set(unit.id, acc);
      outputs.set(unit.id, unit.fold.output(acc, v));
    }
    before = after;
    return outputs;
  });
}

/** When a stored session ended: the latest end of its spans (every span of a complete log is closed, C18), else 0. */
const endOf = (projection: Projection): SessionTime => {
  let end = 0;
  for (const spans of Object.values(projection.spans)) for (const s of spans) end = Math.max(end, s.end);
  return end;
};

/** A closed span as it stood open: without the end and the frame it closed on (as `projectionAsOf` presents it). */
const asOpen = (span: DeepReadonly<Span>): DeepReadonly<OpenSpan> => {
  const { end: _end, endFrame: _endFrame, ...open } = span;
  return open;
};

/**
 * The situation at a stored session's end (Task 3b, C20, C26): its log is complete, every span closed (C18), the last
 * ones on the frame after the last applied one (`closeSession`). That frame is the latest `endFrame`; the spans covering
 * the last applied frame (`situationAt`, the projection module's one rule, C26, C28) are presented open. Without spans:
 * an empty situation.
 */
export const situationAtEnd = (projection: Projection): Situation['byMachine'] => {
  let last = -Infinity;
  for (const spans of Object.values(projection.spans)) for (const s of spans) last = Math.max(last, s.endFrame);
  if (last === -Infinity) return {};
  const byMachine: Record<MachineId, DeepReadonly<OpenSpan>[]> = {};
  for (const [machine, spans] of Object.entries(situationAt({ history: projection }, (last - 1) as FrameNumber))) {
    byMachine[machine] = spans.map((s) => asOpen(s as DeepReadonly<Span>));
  }
  return byMachine;
};

/**
 * The race a planning round assumes (C62d): its laps, its race-length setting (contract change 10; absent: the
 * session's own) and, where the round gives them, its forecast samples.
 */
export type AsOfRace = { laps: number; raceLength?: RaceLength | 'unknown'; nextForecast?: readonly ForecastSample[] };

/**
 * The ended run's view as of its end (SP4.3d2 plan call 1, SP4.3f spec §4.1, C62d): `asOfNow(view)` with the situation at
 * the session's end (`situationAtEnd`: `finish` closed every span, C18), the ended run's live values, `fixed.totalLaps`
 * the race laps the engineer entered in place of the session's, with `race.raceLength` given `fixed.raceLength` the
 * entered setting in place of the session's (contract change 10), and, with `race.nextForecast` given (an empty list
 * included), `fixed.weatherNow.nextForecast` those samples in place of the session's; the rest of `weatherNow` is the
 * view's. The fields stay getters, as `asOfNow`'s (C41).
 */
export function asOfEnded(view: EngineView, race: AsOfRace): AsOfView {
  const now = asOfNow(view);
  const { laps, raceLength, nextForecast } = race;
  const fixed = Object.defineProperties({} as AsOfFixed, {
    ...Object.getOwnPropertyDescriptors(now.fixed),
    totalLaps: { get: () => known(laps, view.live.sessionTime), enumerable: true },
    ...(raceLength === undefined ? {} : { raceLength: { get: (): RaceLength | 'unknown' => raceLength, enumerable: true } }),
    ...(nextForecast === undefined
      ? {}
      : { weatherNow: { get: (): LiveWeather | null => { const w = now.fixed.weatherNow; return w === null ? null : { ...w, nextForecast }; }, enumerable: true } }),
  });
  return Object.defineProperties({} as AsOfView, {
    ...Object.getOwnPropertyDescriptors(now),
    situation: { get: () => ({ weekendPhase: view.situation.weekendPhase, byMachine: situationAtEnd(view.history) }), enumerable: true },
    fixed: { value: fixed, enumerable: true },
  });
}

/**
 * A stored session's whole projection as an `AsOfView` (frame `'now'`), its situation the one at the session's end;
 * `profiles` is the profiles view its reader gives it (C39, C62a), `notApplicable` without one.
 */
export function asOfStored(session: StoredDriverSession, ctx: ProfileCtx, profiles: AsOfView['profiles'] = unknown('notApplicable')): AsOfView {
  return {
    history: session.projection,
    situation: { weekendPhase: session.phase, byMachine: situationAtEnd(session.projection) },
    frame: 'now',
    at: endOf(session.projection),
    config: ctx.config,
    priors: unknown('notApplicable'),
    drivers: [],
    profiles,
    track: session.track,
    basis: undefined,
    outputs: new Map(),
    fixed: {
      totalLaps: session.totalLaps,
      playerCar: known(session.session.feedCar, 0),
      teammateCar: unknown('notReceived'),
      aiDifficulty: session.aiDifficulty,
      safetyCar: unknown('notReceived'),
      raceLength: 'unknown',
      carKeys: carKeysStored(session),
      session: { sessionUid: session.session.sessionUid, weekendId: session.session.weekendId },
      equalCars: unknown('notReceived'),
      setsNow: null,
      weatherNow: null,
    },
  };
}
