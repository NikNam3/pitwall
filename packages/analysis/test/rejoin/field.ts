// Built races for `rejoin` (SP4.2 spec 3.2): every car laps at one pace from its own start offset, so the gap of any two
// cars at the same point of the road is the difference of their offsets, exact to the ms. `gaps` runs on the crossings
// (its own calculator, through its guarded view), `stop-cost`'s output is given per car and condition (simulator switch
// Task F; C43: a stop's values are `stop-cost`'s, for each car's driver role), with `pit-loss`'s refined lane values
// (the lane value's resolution, the loss's source, review A15) and the profiles naming the track, and `rejoin` sees them
// as upstream outputs on the same view, with our cars' car-activity-race spans open (C20). The live state is the
// frame's at `now` (SP4.3d1 Task 7): `sessionTime` is `now` and every car's lap, lap distance and total distance are
// where it is at `now` (between two of its crossings), so a car's live progress against our crossing history gives its
// gap exactly. A stopped car (`stopped`) records no crossing after it stops and stays where it stopped.
//
// A case's `losses` are the loss to pit exit per condition (`rejoinLossMs`: the lane loss + the stop mixture's mean
// stationary time, review A15): each car's stop cost holds the lane loss `loss − MEAN_STATIONARY_MS` and the mixture
// `MIXTURE` (mean `MEAN_STATIONARY_MS`, exact in binary), so the rejoin the old tests built from a loss is the same.
import {
  carId,
  known,
  unknown,
  type CarId,
  type EntryKey,
  type Known,
  type MiniSectorCrossing,
  type Ms,
  type OpenSpan,
  type PitCondition,
  type ProfileId,
  type ProfilesView,
  type ProfileValue,
  type StopCost,
  type StopCosts,
  type StopTimeMixture,
  type TrackData,
  type ValueSource,
} from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { crossings } from '../../../../test-support/builders/index.ts';
import { zandvoortTrack } from '../../../../test-support/track.ts';
import { GAPS, type GapsOutput } from '../../src/gaps/index.ts';
import { PIT_LOSS_REFINED } from '../../src/pit-loss/refined.ts';
import { STOP_COST } from '../../src/stop-cost/index.ts';
import { byTime, carsFor, run, TRACK_M, viewOf, type Phase } from '../gaps/race.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';
import { openSpan } from '../situated.ts';

/** Every car's lap. */
export const PACE: Ms = 90_000;
/** One mini-sector at `PACE`. */
export const SEGMENT_MS: Ms = PACE / 50;
/** Our car: the player's. */
export const US = 0;

/** Car id → its start offset in ms (the time it passes every point after the car with offset 0). */
export type Field = Record<number, number>;

/** A car that stops on the road at `at` and stays there: no crossing after `at`, its live progress that of `at`. */
export type Stopped = { car: number; at: number };

/** The time car `id` stops being at `now`: `now`, or its stop if it stopped before. */
const clockOf = (id: number, now: number, stopped: Stopped | undefined): number => (stopped !== undefined && stopped.car === id ? Math.min(now, stopped.at) : now);

/** Every crossing of the field at or before `now`; `without` lists cars with no crossing at all; `stopped` stops one. */
export function fieldCrossings(field: Field, now: number, without: readonly number[] = [], stopped?: Stopped): MiniSectorCrossing[] {
  const list: MiniSectorCrossing[] = [];
  for (const [id, offset] of Object.entries(field).map(([k, v]) => [Number(k), v] as const)) {
    if (without.includes(id)) continue;
    const upTo = clockOf(id, now, stopped);
    for (let n = 1; offset + (n - 1) * PACE <= upTo; n++) list.push(...crossings(carId(id), n, PACE, offset + (n - 1) * PACE).filter((m) => m.at >= 0 && m.at <= upTo));
  }
  return byTime(list);
}

/** One mini-sector in metres on the views' track (`TRACK_M`). */
const SEGMENT_M = TRACK_M / 50;

/** Car `id`'s progress in mini-sectors at `now` (where it is, between two crossings), stopped where `stopped` says. */
export const progressNow = (field: Field, id: number, now: number, stopped?: Stopped): number => Math.max(0, (clockOf(id, now, stopped) - (field[id] ?? 0)) / SEGMENT_MS);

/**
 * The standard field at `NOW` (230 000): P1 to P5 (cars 1 to 5) 1 s apart ahead of us, we (car 0) P6 at offset 5 000,
 * behind us car 6 at +3.1 s (P7), car 7 +12.0 s (P8), car 8 +19.9 s (P9), car 9 +24.0 s (P10), car 10 +30.0 s (P11),
 * car 11 +35.0 s (P12). Our newest crossing is at 230 000 exactly (progress 125).
 */
export const FIELD: Field = { 1: 0, 2: 1_000, 3: 2_000, 4: 3_000, 5: 4_000, 0: 5_000, 6: 8_100, 7: 17_000, 8: 24_900, 9: 29_000, 10: 35_000, 11: 40_000 };
export const NOW = 230_000;

/** The track's profile the run's association names (C62c). */
export const TRACK_PROFILE: ProfileId = 'track:17';

/** Every car's stop mixture by default (R87): three levels, probabilities exact in binary. */
export const MIXTURE: StopTimeMixture = { levelMs: [2_400, 2_800, 3_400], probabilities: [0.25, 0.25, 0.5], jitterMs: 30 };
/** `MIXTURE`'s mean stationary time: Σ p_i · level_i. */
export const MEAN_STATIONARY_MS: Ms = 0.25 * 2_400 + 0.25 * 2_800 + 0.5 * 3_400;

/** A loss: a number is known, a `Known` as given. */
export type Loss = number | Known<Ms>;
const asKnown = (l: Loss): Known<Ms> => (typeof l === 'number' ? known(l, 0) : l);

/** The default loss to pit exit per condition. */
export const LOSSES: Record<PitCondition, Ms> = { green: 20_300, vsc: 13_100, sc: 9_800 };

/** One car's stop: its loss to pit exit per condition (default `LOSSES`) and its stop mixture (default `MIXTURE`). */
export type CarStop = { losses?: Partial<Record<PitCondition, Loss>>; mixture?: StopTimeMixture };

const meanOf = (m: StopTimeMixture): number => m.levelMs.reduce((s, level, i) => s + (m.probabilities[i] ?? 0) * level, 0);

/** One condition's stop cost whose loss to pit exit is `loss`: the lane loss `loss − mean stationary` (unknown as given). */
function stopCostOf(loss: Loss, mixture: StopTimeMixture): StopCost {
  const l = asKnown(loss);
  return {
    laneMs: l.known ? known(l.value - meanOf(mixture), l.at) : l,
    stationary: known(mixture, 0),
    releaseGapMs: known(2_000, 0),
    inLapShare: known(0.3, 0),
  };
}

/**
 * `stop-cost`'s output for the cars `cars`: each car `stops[car]`, else `all`, per condition (C43: per car for its
 * driver role, which `stop-cost` resolved).
 */
export function stopCosts(cars: readonly number[], all: CarStop = {}, stops: Readonly<Record<number, CarStop>> = {}): Known<StopCosts> {
  const out: StopCosts = {};
  for (const car of cars) {
    const s = stops[car] ?? all;
    const losses = { ...LOSSES, ...all.losses, ...s.losses };
    const mixture = s.mixture ?? all.mixture ?? MIXTURE;
    out[carId(car)] = { green: stopCostOf(losses.green, mixture), vsc: stopCostOf(losses.vsc, mixture), sc: stopCostOf(losses.sc, mixture) };
  }
  return known(out, 0);
}

/** The resolution of the track's lane value per condition (review A15): each condition its own. */
export const LANE_RESOLUTIONS: Record<PitCondition, ValueSource['kind']> = { green: 'learned', vsc: 'declared', sc: 'override' };

const sourceOf = (kind: ValueSource['kind']): ValueSource =>
  kind === 'declared'
    ? { kind: 'declared', from: 'test: the track file' }
    : kind === 'override'
      ? { kind: 'override', note: 'test: set by hand' }
      : {
          kind: 'learned',
          sessions: [],
          used: {},
          hyper: { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 },
          against: '',
          gameVersion: null,
          estimatorVersion: 1,
          learnedAt: '2026-11-01T00:00:00Z',
        };

const laneValue = (value: number, kind: ValueSource['kind']): ProfileValue => ({
  value: known(value, 0),
  total: 1_000,
  own: 1_000,
  df: 10,
  spreadKind: 'parameter',
  sensitivities: {},
  source: sourceOf(kind),
  stale: false,
});

/** The track's lane values (`pit-loss.laneMs.<c>`, the lane loss of `LOSSES`) with their resolutions, and its in-lap share. */
const laneValues = (resolutions: Record<PitCondition, ValueSource['kind']>): Record<EntryKey, ProfileValue> => ({
  'pit-loss.laneMs.green': laneValue(LOSSES.green - MEAN_STATIONARY_MS, resolutions.green),
  'pit-loss.laneMs.vsc': laneValue(LOSSES.vsc - MEAN_STATIONARY_MS, resolutions.vsc),
  'pit-loss.laneMs.sc': laneValue(LOSSES.sc - MEAN_STATIONARY_MS, resolutions.sc),
  'pit-loss.inLapShare': laneValue(0.3, 'declared'),
});

/**
 * The outputs and profiles the loss's source reads (review A15): `pit-loss`'s refined lane values of the track (the unit
 * aggregate and each estimator's `refined:<id>` output, as the scheduler holds both) with `resolutions`, and the profiles
 * naming the track, whose snapshot holds the same values (no stop of this race moved them).
 */
export function laneSources(resolutions: Record<PitCondition, ValueSource['kind']> = LANE_RESOLUTIONS): { outputs: Map<string, unknown>; profiles: EngineView['profiles'] } {
  const values = { [TRACK_PROFILE]: laneValues(resolutions) };
  const outputs = withEstimatorOutputs(new Map([[PIT_LOSS_REFINED, known({ byProfile: values }, 0)]]));
  const profiles: ProfilesView = { snapshot: 'test', association: { track: TRACK_PROFILE, car: [], tyre: {}, aiDriver: [], humanDriver: [] }, values };
  return { outputs, profiles: known(profiles, 0) };
}

export const ZANDVOORT: TrackData = zandvoortTrack();

/** What a rejoin view is built from. */
export type RejoinCase = {
  field?: Field;
  now?: number;
  /** Cars of the field with no crossing yet (they are still in the live state). */
  without?: number[];
  /** Every car's loss to pit exit per condition (default `LOSSES`). */
  losses?: Partial<Record<PitCondition, Loss>>;
  /** A car's own stop (its losses, its mixture), over `losses`. */
  stops?: Record<number, CarStop>;
  /** `stop-cost`'s output as given (default: `stopCosts` of every car of the field). */
  stopCost?: Known<StopCosts>;
  /** The resolution of the track's lane value per condition (default `LANE_RESOLUTIONS`). */
  resolutions?: Record<PitCondition, ValueSource['kind']>;
  /** Car-activity-race kind of each of our cars (default `racingLap`). */
  activity?: Record<number, string>;
  teammate?: number;
  kind?: Phase;
  track?: EngineView['track'];
  config?: EngineView['config'];
  /** One car stopped on the road from a time on (default none). */
  stopped?: Stopped;
};

/** The view `rejoin` sees, and the gaps output in it. */
export function rejoinCase(o: RejoinCase = {}): { view: EngineView; gaps: GapsOutput } {
  const field = o.field ?? FIELD;
  const now = o.now ?? NOW;
  const ms = fieldCrossings(field, now, o.without ?? [], o.stopped);
  const crossed = new Set(ms.map((m) => m.carId as number));
  // a car without a crossing is last; the others by distance; each car where it is at `now`
  const cars = carsFor(ms, Object.fromEntries((o.without ?? []).map((id) => [id, { position: Object.keys(field).length }]))).map((c) => {
    if (!crossed.has(c.id)) return c;
    const p = progressNow(field, c.id, now, o.stopped);
    return { ...c, timing: { ...c.timing, lap: Math.floor(p / 50) + 1, lapDistanceM: (p % 50) * SEGMENT_M, totalDistanceM: p * SEGMENT_M } };
  });
  const viewed = viewOf(ms, { cars, playerCar: US, ...(o.teammate !== undefined && { teammateCar: o.teammate }), kind: o.kind ?? 'race', config: o.config ?? {} });
  const base: EngineView = { ...viewed, live: { ...viewed.live, sessionTime: now } };
  const gaps = run(base);
  const ours = [US, ...(o.teammate === undefined ? [] : [o.teammate])];
  const activity: OpenSpan[] = ours.map((id) => openSpan('car-activity-race', o.activity?.[id] ?? 'racingLap', { car: id }));
  const sources = laneSources(o.resolutions);
  const view: EngineView = {
    ...base,
    situation: { ...base.situation, byMachine: { ...base.situation.byMachine, 'car-activity-race': activity } },
    outputs: new Map<string, unknown>([
      [GAPS, gaps],
      [STOP_COST, o.stopCost ?? stopCosts(base.live.cars.map((c) => c.id as number), { ...(o.losses !== undefined && { losses: o.losses }) }, o.stops)],
      ...sources.outputs,
    ]),
    profiles: sources.profiles,
    track: o.track ?? known(ZANDVOORT, 0),
  };
  return { view, gaps };
}

/** `rejoin`'s upstream outputs beside `gaps` (a view built elsewhere: the long race): `stop-cost`'s for `cars` and the lane sources. */
export function rejoinUpstream(cars: readonly CarId[], all: CarStop = {}): { outputs: [string, unknown][]; profiles: EngineView['profiles'] } {
  const sources = laneSources();
  return { outputs: [[STOP_COST, stopCosts(cars.map((c) => c as number), all)], ...sources.outputs], profiles: sources.profiles };
}

export const NOT_APPLICABLE = unknown('notApplicable');
export const INSUFFICIENT = unknown('insufficientData');
