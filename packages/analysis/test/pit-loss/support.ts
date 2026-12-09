// Shared by E2's tests (race model Plan 2 Task E2; design §8, math §2.4; R35, R41, R41a, R52, R62, R71): races whose
// stops show planted lane losses over F7's stretch, as sessions (`SessionSlice`) and as a live view, and the values the
// estimators read (the populations' τs and between spreads, each driver's stop time and σ_stop).
//
// Geometry: laps of 90 s in 20 mini-sectors of 4.5 s; every car crosses segment s of lap n at (n − 1) · 90 s + s · 4.5 s
// (+ 37 ms per car slot). A stop on in-lap L enters the lane 500 ms after segment 15 of lap L and leaves it 100 ms before
// its segment 3 of lap L + 1, so F7's stretch is segment 15 of L → segment 3 of L + 1 (8 segments). Over it the car
// loses `a` before the timing line (segment 0 of L + 1) and `b` after it, the box lying after the line:
// a = share × lane, b = lane − a + stationary; so F7 gives laneMs = lane and inLapMs = a. Every lap is 90 s on its
// record, so each car's pace ratio to the field is 1.
import {
  carDriverSpans,
  carId,
  known,
  unknown,
  type Association,
  type DamageParts,
  type EntryKey,
  type Known,
  type LapRecord,
  type MiniSectorCrossing,
  type PitStopRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionUid,
  type Span,
} from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { engineView, history, lap } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { PIT_LOSS_ESTIMATORS } from '../../src/pit-loss/estimators.ts';
import { ALL_ENTRIES, entryOf } from '../../src/shared/entries/index.ts';
import { driverSpan, openDriverSpan } from '../shared/refine/support.ts';

export const LAP_MS = 90_000;
export const SEGMENTS = 20;
export const SEG_MS = LAP_MS / SEGMENTS;
/** Frames per lap: lap n completes on frame n × 100. */
export const FRAMES_PER_LAP = 100;
/** The segment a stop's stretch starts at (its last boundary before pit-lane entry) and the one it ends at, in the next lap. */
const FROM_SEGMENT = 15;
const TO_SEGMENT = 3;
const ACTIVITY = 'car-activity-race';

export type Condition = 'green' | 'vsc' | 'sc';
export const CONDITIONS: readonly Condition[] = ['green', 'vsc', 'sc'];

/** The estimator ids of E2. */
export const LANE_LOSS = (c: Condition): string => `pit-loss.lane-loss-${c}`;
export const IN_LAP_SHARE = 'pit-loss.in-lap-share';
/** One stop's scatter of its in-lap share around its session's share (E2 round 2, ruling Q1 A). */
export const IN_LAP_SHARE_NOISE = 'pit-loss.in-lap-share-noise';
export const laneKey = (c: Condition): EntryKey => `pit-loss.laneMs.${c}`;
export const SHARE_KEY = 'pit-loss.inLapShare';
export const SHARE_NOISE_KEY = 'pit-loss.inLapShare.noise';

/** E2's estimator `id` from `PIT_LOSS_ESTIMATORS`; throws when the unit does not declare it. */
export const estimatorOf = (id: string): Estimator<unknown> => {
  const e = PIT_LOSS_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`PIT_LOSS_ESTIMATORS holds no estimator ${id}`);
  return e;
};

/** Every catalogue key whose estimator is `id` (P0's catalogue, entry-keys §1). */
export const keysOf = (id: string): EntryKey[] => ALL_ENTRIES.filter((d) => d.estimator === id).map((d) => d.key);

// ---------------------------------------------------------------------------------------------------------------------
// Cars and drivers

/** A car slot: the profiles its roles name (its AI driver or its person) and its car (team). */
export type SimCar = { ai?: ProfileId; human?: ProfileId; car: ProfileId };

/** The person who drives slot 10 (human frames). */
export const PERSON = 'driver:person:p1';

/** Eleven cars: slots 0–9 AI drivers 1–10 in teams 0–9, slot 10 the person in My Team's car. Slots 0–4 never stop. */
export const CARS: readonly SimCar[] = [...Array.from({ length: 10 }, (_, i): SimCar => ({ ai: `driver:ai:${i + 1}`, car: `car:${i}` })), { human: PERSON, car: 'car:104' }];

/** The driver profile slot `slot` names in `cars`. */
export const driverOf = (slot: number, cars: readonly SimCar[] = CARS): ProfileId => {
  const c = cars[slot];
  const d = c?.human ?? c?.ai;
  if (d === undefined) throw new Error(`no driver in slot ${slot}`);
  return d;
};

// ---------------------------------------------------------------------------------------------------------------------
// Stops and the race they lie in

const NO_DAMAGE: DamageParts = { frontLeftWingPct: 0, frontRightWingPct: 0, rearWingPct: 0, floorPct: 0, diffuserPct: 0, sidepodPct: 0, gearboxPct: 0, enginePct: 0 };
/** A damage record with the given parts damaged. */
export const damaged = (over: Partial<DamageParts>): Known<DamageParts> => known({ ...NO_DAMAGE, ...over }, 0);

/** One planted stop: its car slot, in-lap, lane loss over the stretch, the share of it before the line, what the record and the laps around it carry. */
export type PlantedStop = {
  car: number;
  lap: number;
  laneMs: number;
  /** The share of the lane loss before the timing line (default 0.4). */
  share?: number;
  /** Stationary time (default 3300 ms). */
  stationaryMs?: number;
  /** Time under SC or VSC on the in-lap and the out-lap (none: green). */
  neutral?: { kind: 'sc' | 'vsc'; inLapMs?: number; outLapMs?: number } | undefined;
  /** A served penalty (a stop-go). */
  penaltyServed?: boolean;
  inLapDamage?: Known<DamageParts>;
  outLapDamage?: Known<DamageParts>;
  /** The boxStop span's frames (car-activity-race); none by default. */
  box?: readonly [from: number, to: number];
};

/** A drive-through: the car passes the lane in lap `lap`, losing `ms`, with no stop record. */
export type DriveThrough = { car: number; lap: number; ms: number };

/** A race's planted content. */
export type RacePlan = { stops?: readonly PlantedStop[]; driveThroughs?: readonly DriveThrough[]; laps?: number; cars?: readonly SimCar[] };

const offsetOf = (slot: number): number => slot * 37;
const timeOf = (n: number, s: number): number => (n - 1) * LAP_MS + s * SEG_MS;
/** Whether (n, s) lies after (L, s0). */
const after = (n: number, s: number, l: number, s0: number): boolean => n > l || (n === l && s > s0);

/** A stop's two parts over the stretch: `a` before the line, `b` after it (the box included). */
const partsOf = (stop: PlantedStop): { a: number; b: number; stationary: number } => {
  const stationary = stop.stationaryMs ?? 3300;
  const a = Math.round((stop.share ?? 0.4) * stop.laneMs);
  return { a, b: stop.laneMs - a + stationary, stationary };
};

/** The projection of a planted race: laps, stop records, every car's crossings, the car-driver spans, the box spans. */
export function raceProjection(plan: RacePlan): DeepReadonly<SessionSlice>['projection'] {
  const cars = plan.cars ?? CARS;
  const laps = plan.laps ?? 10;
  const stops = plan.stops ?? [];
  const drives = plan.driveThroughs ?? [];
  for (const s of stops) if (stops.filter((o) => o.car === s.car).length > 1) throw new Error(`raceProjection: one stop per car (slot ${s.car})`);
  const lapRecords: LapRecord[] = [];
  const crossings: MiniSectorCrossing[] = [];
  const pitStops: PitStopRecord[] = [];
  const boxes: Span[] = [];
  cars.forEach((_, slot) => {
    const stop = stops.find((s) => s.car === slot);
    const drive = drives.find((d) => d.car === slot);
    const off = offsetOf(slot);
    const parts = stop === undefined ? undefined : partsOf(stop);
    for (let n = 1; n <= laps; n++) {
      for (let s = 0; s < SEGMENTS; s++) {
        let delay = 0;
        if (stop !== undefined && parts !== undefined && after(n, s, stop.lap, FROM_SEGMENT)) delay += after(n, s, stop.lap + 1, 0) ? parts.a + parts.b : parts.a;
        if (drive !== undefined && after(n, s, drive.lap, FROM_SEGMENT)) delay += drive.ms;
        crossings.push({ carId: carId(slot), lap: n, segment: s, at: timeOf(n, s) + off + delay, frame: 0 });
      }
      const inLap = stop?.lap === n;
      const outLap = stop !== undefined && stop.lap + 1 === n;
      const neutralMs = inLap ? stop?.neutral?.inLapMs : outLap ? stop?.neutral?.outLapMs : undefined;
      const damage = inLap ? stop?.inLapDamage : outLap ? stop?.outLapDamage : undefined;
      lapRecords.push(
        lap({
          carId: carId(slot),
          lapNumber: n,
          lapTimeMs: LAP_MS,
          completedAt: n * LAP_MS + off,
          frame: n * FRAMES_PER_LAP,
          inLap,
          outLap,
          scShare: stop?.neutral?.kind === 'sc' && neutralMs !== undefined ? neutralMs / LAP_MS : 0,
          vscShare: stop?.neutral?.kind === 'vsc' && neutralMs !== undefined ? neutralMs / LAP_MS : 0,
          ...(damage !== undefined && { damageAtEnd: damage }),
        }),
      );
    }
    if (stop !== undefined && parts !== undefined) {
      const entry = timeOf(stop.lap, FROM_SEGMENT) + off + 500;
      const exit = timeOf(stop.lap + 1, TO_SEGMENT - 1) + off + parts.a + parts.b + 100;
      pitStops.push({
        carId: carId(slot),
        lap: stop.lap,
        pitLaneEntry: entry,
        pitLaneExit: exit,
        pitLaneTimeMs: exit - entry,
        stationaryTimeMs: parts.stationary,
        flag: stop.neutral?.kind ?? 'green',
        penaltyServed: stop.penaltyServed ?? false,
        frame: stop.lap * FRAMES_PER_LAP + 40,
      });
      if (stop.box !== undefined) {
        const [from, to] = stop.box;
        boxes.push({ machine: ACTIVITY, id: 0, carId: carId(slot), kind: 'boxStop', start: from * 900, end: to * 900, confirmed: true, detail: null, startFrame: from, endFrame: to });
      }
    }
  });
  crossings.sort((x, y) => x.at - y.at);
  pitStops.sort((x, y) => x.frame - y.frame);
  const end = laps * FRAMES_PER_LAP + 1000;
  const driverSpans = cars.map((c, slot) => driverSpan(slot, c.human !== undefined ? 'human' : 'ai', 0, end));
  return history({ laps: lapRecords, crossings, pitStops, spans: { [carDriverSpans.machine]: driverSpans, [ACTIVITY]: boxes } });
}

/** The association of a planted race on `track`: each slot's car, AI driver and person. */
export const associationOf = (track: ProfileId, cars: readonly SimCar[] = CARS): Association => ({
  track,
  car: cars.map((c) => c.car),
  tyre: { 18: 'tyre:18' },
  aiDriver: cars.map((c) => c.ai ?? null),
  humanDriver: cars.map((c) => c.human ?? null),
});

/** A planted race as a stored session's slice: session `uid` of weekend `weekend` (its round), on `track`. */
export function raceSlice(o: RacePlan & { uid: string; weekend?: string; round?: string; track?: ProfileId; kind?: 'race' | 'practice' | 'qualifying'; raceLength?: RaceLength | 'unknown' }): DeepReadonly<SessionSlice> {
  const cars = o.cars ?? CARS;
  const weekendId = o.weekend ?? `w-${o.uid}`;
  return {
    ref: { sessionUid: o.uid as SessionUid, weekendId },
    round: o.round ?? `round:${weekendId}`,
    feedCar: carId(0),
    kind: o.kind ?? 'race',
    startedAt: '2026-11-01T12:00:00Z',
    projection: raceProjection(o) as SessionSlice['projection'],
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(o.laps ?? 10, 0), raceLength: o.raceLength ?? 'full' },
    track: unknown('notApplicable'),
    association: associationOf(o.track ?? 'track:3', cars),
    gameVersion: '25.1.27',
    roleFrames: cars.map((c, slot) => ({ car: carId(slot), ai: c.human === undefined ? [{ from: 0 }] : [], human: c.human === undefined ? [] : [{ from: 0 }] })),
  } as DeepReadonly<SessionSlice>;
}

/** Five routine green stops of slots 5–9 on laps 3–7 at `laneMs` each (plus `jitter(i)`), share `share`. */
export const routineStops = (laneMs: number, o: { share?: number; jitter?: (i: number) => number; neutral?: PlantedStop['neutral'] } = {}): PlantedStop[] =>
  [5, 6, 7, 8, 9].map((car, i) => ({ car, lap: 3 + i, laneMs: laneMs + (o.jitter?.(i) ?? 0), share: o.share ?? 0.4, neutral: o.neutral }));

// ---------------------------------------------------------------------------------------------------------------------
// Values

/** A population's value of `key` at its catalogue default where the catalogue declares one; `file` for a file-declared key. */
const declaredPv = (key: EntryKey, file?: { value: number; spread: number }): ProfileValue => {
  const d = entryOf(key);
  if (d === undefined) throw new Error(`no entry ${key}`);
  if ('value' in d.declared && d.declared.value.known) return pv(d.declared.value.value, d.declared.spread);
  if (file === undefined) throw new Error(`${key} is file-declared: give its population value`);
  return pv(file.value, file.spread);
};

/** The track population's values of estimator `id`'s keys (catalogue defaults; the file-declared main key as `main`, needed only where the catalogue declares none). */
export const populationValues = (id: string, main?: { value: number; spread: number }):Record<EntryKey, ProfileValue> =>
  Object.fromEntries(keysOf(id).map((k) => [k, declaredPv(k, main)]));

/** The lane noise's estimator and key (run5 revision §2.4): the lane loss's cutoff and variance read it. */
export const LANE_NOISE = 'pit-loss.lane-noise';
export const LANE_NOISE_KEY = 'pit-loss.laneMs.noise';

/**
 * What the lane loss's cutoff and variance read (run5 revision §2.4; ported from R71's σ_stop, `pit-stop.noiseMs`
 * retired): every track's learned lane noise `noise` ms (tracks 0–40, so every planted track holds one) with its level
 * τs (in logs, as `pit-loss.inLapShare.noise`'s), and the track population's catalogue values of the lane noise.
 */
export const laneNoiseValues = (noise = 300): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (let t = 0; t <= 40; t++) out[`track:${t}`] = { [LANE_NOISE_KEY]: pv(noise, 60), [`${LANE_NOISE_KEY}.tauRound`]: pv(0.2, 0), [`${LANE_NOISE_KEY}.tauSession`]: pv(0.1, 0) };
  out['track:population'] = populationValues(LANE_NOISE);
  return out;
};

/** Sets of values merged profile by profile. */
export const merged = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// The live view

/**
 * A live race view on track 3 (weekend 7): the planted race's projection (its car-driver spans open in the situation),
 * the race-length setting `full`, the profiles view (`values`, the association of the planted cars).
 */
export function raceView(o: RacePlan & { values: ProfileValues; delta?: EngineView['delta']; basis?: EngineView['basis']; outputs?: ReadonlyMap<string, unknown> }): EngineView {
  const cars = o.cars ?? CARS;
  const projection = raceProjection(o);
  const open = cars.map((c, slot) => openDriverSpan(slot, c.human !== undefined ? 'human' : 'ai', 0));
  const view = engineView({
    history: { ...projection, spans: { ...projection.spans, [carDriverSpans.machine]: [] } } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 }, totalLaps: o.laps ?? 10 },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: { [carDriverSpans.machine]: open } } as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: associationOf('track:3', cars), values: o.values }, 0),
    ...(o.outputs !== undefined && { outputs: o.outputs }),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, basis: o.basis };
}

/** A standard normal draw (Box–Muller) from a generator of uniforms in [0, 1). */
export const gauss = (rng: { next(): number }): number => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
