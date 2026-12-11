// Shared by Task J's tests (simulator switch; R94; C26, C62a): sessions whose pit exits leave the pit lane at a planted
// point of the lap, as stored sessions (`SessionSlice`) and as a live view, for `pit-loss.stretch-end`.
//
// Geometry: laps of 100 s in `MINI_SECTORS` mini-sectors; times and frames are one number (C26: frame = time in ms).
// Four clean cars (slots 0–3) run laps 1…`laps`, every crossing evenly timed except the planted boundary segment's, which
// lies at the planted share of the lap (`share`, or `lapShare(car, lap)` per lap): the share of the lap's time before that
// boundary over the session's clean laps is what each exit's boundary reads (`shared/pit-stretch`). Each planted exit is
// an out-lap of its own car (slots 5…) that leaves the pit lane half a segment before the planted boundary, so its first
// crossing after the pit lane is that boundary's: a race stop (track → pit lane → track, its in-lap before) or a garage
// out-lap (garage → pit lane → track).
import {
  carDriverSpans,
  carId,
  carLocationSpans,
  known,
  MINI_SECTORS,
  unknown,
  type EntryKey,
  type LapRecord,
  type MiniSectorCrossing,
  type OpenSpan,
  type PitStopRecord,
  type ProfileId,
  type ProfileValue,
  type SessionUid,
  type Span,
} from '@pitwall/domain';
import type { DeepReadonly, EngineView, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { engineView, history, lap } from '../../../../test-support/builders/index.ts';
import { driverSpan, openDriverSpan } from '../shared/refine/support.ts';
import { associationOf, CARS, keysOf } from './support.ts';
import { entryOf } from '../../src/shared/entries/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { PRACTICE, QUALIFYING, RACE } from '../situated.ts';

/** The estimator and its entry (R94). */
export const STRETCH_END = 'pit-loss.stretch-end';
export const STRETCH_END_KEY: EntryKey = 'pit-loss.stretchEnd';

export const LAP_MS = 100_000;
export const SEG_MS = LAP_MS / MINI_SECTORS;
/** The clean cars. */
const CLEAN_CARS = [0, 1, 2, 3] as const;

/** One planted exit: its car slot (5…), its out-lap and where the car comes from. */
export type PlantedExit = { car: number; lap: number; from: 'stop' | 'garage' };

/**
 * Lap scatter around a planted `share` (Q1 a: an exit whose clean laps' ratios show no spread gives no observation, as
 * the noise estimators): on each lap the four clean cars lie at `share` ± `by`/2 and ± 3·`by`/2, mirrored lap to lap, so
 * every lap's set, and so any union of whole laps, has its median at `share` exactly.
 */
export const lapScatter =
  (share: number, by = 0.002) =>
  (car: number, lap: number): number =>
    share + by * (car - 1.5) * (lap % 2 === 0 ? 1 : -1);

/** A session's planted content. */
export type StretchPlan = {
  /** The boundary segment every exit's first crossing after the pit lane lies at (≥ 1). */
  segment: number;
  /** The share of the lap's time before that boundary on every clean lap (unless `lapShare` gives one per lap). */
  share: number;
  lapShare?: (car: number, lap: number) => number;
  /** Further planted boundaries on the clean laps (each as `segment`, `share`, `lapShare`), for exits that name their own `segment`. */
  more?: readonly { segment: number; share: number; lapShare?: (car: number, lap: number) => number }[];
  exits?: readonly (PlantedExit & { segment?: number })[];
  /** The clean cars' laps (default 5). */
  laps?: number;
  /** The track spans after the exits open (a live view's situation) instead of closed. */
  openAfterExit?: boolean;
};

const startOf = (car: number, n: number): number => (n - 1) * LAP_MS + car * 10;

/** A lap's crossings, every segment evenly timed from `start`, each planted boundary's `segment` at its `share` of the lap. */
const lapCrossings = (car: number, n: number, start: number, boundaries: readonly { segment: number; share: number }[] = []): MiniSectorCrossing[] =>
  Array.from({ length: MINI_SECTORS }, (_, s) => {
    const b = boundaries.find((x) => x.segment === s);
    const at = b !== undefined ? start + Math.round(b.share * LAP_MS) : start + Math.round(s * SEG_MS);
    return { carId: carId(car), lap: n, segment: s, at, frame: at };
  });

const location = (car: number, kind: 'pitLane' | 'garage' | 'track', from: number, to: number, id: number): Span =>
  ({ machine: carLocationSpans.machine, id, carId: carId(car), kind, start: from, end: to, confirmed: true, detail: null, startFrame: from, endFrame: to }) as Span;

const openLocation = (car: number, kind: 'track', from: number, id: number): OpenSpan =>
  ({ machine: carLocationSpans.machine, id, carId: carId(car), kind, start: from, confirmed: true, detail: null, startFrame: from }) as OpenSpan;

/** The session's end (frames = ms). */
const endOf = (plan: StretchPlan): number => Math.max(plan.laps ?? 5, ...(plan.exits ?? []).map((e) => e.lap)) * LAP_MS + 2 * LAP_MS;

/** A planted session's projection and the open car-location spans (`openAfterExit`). */
export function stretchProjection(plan: StretchPlan): { projection: DeepReadonly<SessionSlice>['projection']; open: OpenSpan[] } {
  const laps = plan.laps ?? 5;
  const end = endOf(plan);
  const crossings: MiniSectorCrossing[] = [];
  const lapRecords: LapRecord[] = [];
  const spans: Span[] = [];
  const open: OpenSpan[] = [];
  const pitStops: PitStopRecord[] = [];
  for (const car of CLEAN_CARS) {
    for (let n = 1; n <= laps; n++) {
      const start = startOf(car, n);
      const boundaries = [{ segment: plan.segment, share: plan.lapShare?.(car, n) ?? plan.share }, ...(plan.more ?? []).map((b) => ({ segment: b.segment, share: b.lapShare?.(car, n) ?? b.share }))];
      crossings.push(...lapCrossings(car, n, start, boundaries));
      lapRecords.push(lap({ carId: carId(car), lapNumber: n, lapTimeMs: LAP_MS, completedAt: start + LAP_MS, frame: start + LAP_MS }));
    }
    spans.push(location(car, 'track', 0, end, 0));
  }
  for (const e of plan.exits ?? []) {
    if ((plan.exits ?? []).filter((o) => o.car === e.car).length > 1) throw new Error(`stretchProjection: one exit per car (slot ${e.car})`);
    const start = startOf(e.car, e.lap);
    const exitAt = start + Math.round(((e.segment ?? plan.segment) - 0.5) * SEG_MS);
    crossings.push(...lapCrossings(e.car, e.lap, start));
    lapRecords.push(lap({ carId: carId(e.car), lapNumber: e.lap, lapTimeMs: LAP_MS, completedAt: start + LAP_MS, frame: start + LAP_MS, outLap: true }));
    if (e.from === 'stop') {
      const entry = start - 3_000;
      crossings.push(...lapCrossings(e.car, e.lap - 1, startOf(e.car, e.lap - 1)));
      lapRecords.push(lap({ carId: carId(e.car), lapNumber: e.lap - 1, lapTimeMs: LAP_MS, completedAt: start, frame: start, inLap: true }));
      spans.push(location(e.car, 'track', 0, entry, 0), location(e.car, 'pitLane', entry, exitAt, 1));
      pitStops.push({ carId: carId(e.car), lap: e.lap - 1, pitLaneEntry: entry, pitLaneExit: exitAt, pitLaneTimeMs: exitAt - entry, stationaryTimeMs: 3_000, flag: 'green', penaltyServed: false, frame: exitAt });
    } else {
      spans.push(location(e.car, 'garage', 0, start - 1_000, 0), location(e.car, 'pitLane', start - 1_000, exitAt, 1));
    }
    if (plan.openAfterExit === true) open.push(openLocation(e.car, 'track', exitAt, 2));
    else spans.push(location(e.car, 'track', exitAt, end, 2));
  }
  crossings.sort((a, b) => a.at - b.at || a.carId - b.carId);
  lapRecords.sort((a, b) => a.completedAt - b.completedAt || a.carId - b.carId);
  pitStops.sort((a, b) => a.frame - b.frame);
  const driverSpans = CARS.map((c, slot) => driverSpan(slot, c.human !== undefined ? 'human' : 'ai', 0, end + 1000));
  return {
    projection: history({ laps: lapRecords, crossings, pitStops, spans: { [carDriverSpans.machine]: driverSpans, [carLocationSpans.machine]: spans } }) as DeepReadonly<SessionSlice>['projection'],
    open,
  };
}

/** A planted session as a stored session's slice: session `uid` of weekend `weekend` (its round), on `track`, of `kind`. */
export function stretchSlice(o: StretchPlan & { uid: string; weekend?: string; round?: string; track?: ProfileId; kind?: 'race' | 'practice' | 'qualifying' }): DeepReadonly<SessionSlice> {
  const weekendId = o.weekend ?? `w-${o.uid}`;
  return {
    ref: { sessionUid: o.uid as SessionUid, weekendId },
    round: o.round ?? `round:${weekendId}`,
    feedCar: carId(0),
    kind: o.kind ?? 'race',
    startedAt: '2026-11-01T12:00:00Z',
    projection: stretchProjection({ ...o, openAfterExit: false }).projection as SessionSlice['projection'],
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(o.laps ?? 5, 0), raceLength: 'full' },
    track: unknown('notApplicable'),
    association: associationOf(o.track ?? 'track:3'),
    gameVersion: '25.1.27',
    roleFrames: CARS.map((c, slot) => ({ car: carId(slot), ai: c.human === undefined ? [{ from: 0 }] : [], human: c.human === undefined ? [] : [{ from: 0 }] })),
  } as DeepReadonly<SessionSlice>;
}

/**
 * A live view of a planted session on track 3 (weekend 7) in weekend phase `phase`: its projection, the car-driver spans
 * open in the situation, the track spans after the exits open there too (the cars are still out), the profiles view
 * (`values`, the planted cars' association).
 */
export function stretchView(o: StretchPlan & { values: ProfileValues; phase?: 'race' | 'practice' | 'qualifying' }): EngineView {
  const { projection, open } = stretchProjection({ ...o, openAfterExit: true });
  const drivers = CARS.map((c, slot) => openDriverSpan(slot, c.human !== undefined ? 'human' : 'ai', 0));
  const weekendPhase = o.phase === 'qualifying' ? QUALIFYING : o.phase === 'practice' ? PRACTICE : RACE;
  return engineView({
    history: { ...projection, spans: { ...projection.spans, [carDriverSpans.machine]: [] } } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 }, totalLaps: o.laps ?? 5 },
    situation: {
      weekendPhase,
      byMachine: { [carDriverSpans.machine]: drivers, [carLocationSpans.machine]: open },
    } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: associationOf('track:3'), values: o.values }, 0),
  });
}

/**
 * The track population's values of the estimator's keys: the catalogue's declared numbers, and for the file-defaulted
 * entry itself the population's value `main` (as the snapshot resolves it).
 */
export const stretchPopulation = (main: { value: number; spread: number }): Record<EntryKey, ProfileValue> =>
  Object.fromEntries(
    keysOf(STRETCH_END).map((k) => {
      const d = entryOf(k);
      return [k, d !== undefined && 'value' in d.declared && d.declared.value.known ? pv(d.declared.value.value, d.declared.spread) : pv(main.value, main.spread)];
    }),
  );
