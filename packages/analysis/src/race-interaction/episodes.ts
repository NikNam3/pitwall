// The following episodes (SP4.3a spec 5.4, 5.5): a faster car held behind another, zone by zone, as the pass curve's fit
// and the calculator both read them (C43), and the spec 5.5 lap filter they share.
//  - A car is held at a braking zone when it reaches the zone's start within `minGapMs` (plus `heldSlackMs`) of the car
//    directly ahead of it on the same lap (race order, from the interpolated crossings) and is at least as fast. It passed
//    there when it is ahead of that car at the next braking zone. An instance whose lap, or the next zone's lap, either
//    car's filter leaves out gives no zone: a pass caused by a stop or made on lap 1 never counts.
//  - Its pace advantage is the leader's pace minus its own, each the median of the car's free-air laps' residuals
//    against the field's median lap (its usable laps' when it never had free air), so the race's fuel and tyre trend cancel.
//    The residuals are `degradation`'s (`fieldResiduals`, SP4.3c Task 13, O2: a car's pace has one owner).
//    Which laps are free air is the shared judgement (`freeAirLaps` with `driver-noise`'s `freeAirGapMs`, C43).
//  - DRS is relative (spec 5.4): the follower is within `drsRangeMs` of the car ahead at the detection point of the DRS
//    zone that leads into the braking zone, and that car is not itself within range of its own car ahead.
import {
  carStatusSpans,
  currentCrossingTimes,
  currentLaps,
  MINI_SECTORS,
  sessionPhaseRaceSpans,
  type CarId,
  type DamageParts,
  type FrameNumber,
  type LapRecord,
  type MachineId,
  type MiniSectorCrossing,
  type Ms,
  type OpenSpan,
  type Span,
  type TrackData,
} from '@pitwall/domain';
import { membershipOf, type DeepReadonly, type MembershipSource, type Projection } from '@pitwall/engine/readers';
import { fieldResiduals } from '../degradation/residuals.ts';
import { DRIVER_NOISE_CONFIG } from '../driver-noise/config.ts';
import { touchesNeutralisation } from '../lap-classes/index.ts';
import { freeAirLaps } from '../shared/free-air.ts';
import { median } from '../shared/stats.ts';
import { RACE_INTERACTION_BEHAVIOUR } from './behaviour.ts';
import type { RaceInteractionConfig } from './config.ts';

/**
 * One braking zone passed while following: its index in the track's braking zones, the follower's lap it lies on (so a
 * reader can tell which driver role drove it, by the frame that lap describes, C26), the pace advantage, and what
 * happened.
 */
export type EpisodeZone = { zone: number; lap: number; advantageMs: number; drs: boolean; wet: boolean; passed: boolean };

/** A follower held behind one leader, zone by zone. */
export type FollowingEpisode = { follower: CarId; leader: CarId; zones: EpisodeZone[] };

/** What the lap filter reads besides the lap: the projection with its situation (membership, C26) and the config (C47). */
export type LapFilterCtx = { source: MembershipSource; config: RaceInteractionConfig };

/** Which laps of a follower may hold a zone besides the filter's (a calibration source's stint minus its excluded laps). */
export type FollowerLaps = (car: CarId, lap: number) => boolean;

const PHASE = sessionPhaseRaceSpans.machine;
const STATUS = carStatusSpans.machine;

/** The machines whose spans exclude a lap by its membership (the behaviour table's `excludesLap` rows). */
const FILTER_MACHINES: readonly MachineId[] = [PHASE, STATUS];

/** The wings: a car with this damage follows differently (gearbox and engine damage do not change how it follows). */
const AERO_PARTS = ['frontLeftWingPct', 'frontRightWingPct', 'rearWingPct'] as const satisfies readonly (keyof DamageParts)[];

/** The spec 5.5 lap filter: lap 1, in- and out-laps, SC, VSC and formation laps, a car with aero damage of 10 % or more. */
export function excludedLap(lap: DeepReadonly<LapRecord>, ctx: LapFilterCtx): boolean {
  return excludedByLap(lap, ctx.config) || excludedByMembership(membershipOf(ctx.source, lap));
}

/** The lap filter's checks on the lap record itself (the cheap ones, so membership runs only for the laps they keep). */
export function excludedByLap(lap: DeepReadonly<LapRecord>, config: RaceInteractionConfig): boolean {
  if (lap.lapNumber <= 1 || lap.inLap || lap.outLap || touchesNeutralisation(lap)) return true;
  const damage = lap.damageAtEnd;
  if (!damage.known) return false;
  for (const part of AERO_PARTS) if (damage.value[part] >= config.aeroDamageMaxPct) return true;
  return false;
}

/** The lap filter's check on a lap's membership (C26): a span the behaviour table excludes. */
function excludedByMembership(member: Readonly<Record<MachineId, DeepReadonly<OpenSpan>>>): boolean {
  for (const machine of FILTER_MACHINES) {
    const span = member[machine];
    if (span === undefined) continue;
    const row = RACE_INTERACTION_BEHAVIOUR[machine]?.[span.kind];
    if (row === undefined) throw new Error(`race-interaction: no behaviour row for ${machine} ${span.kind}`);
    if (row.excludesLap === true) return true;
  }
  return false;
}

/**
 * Every following episode of `history` on `track`'s braking zones; laps `excludedLap` leaves out give no zone. Free air
 * by `freeAirGapMs` (driver-noise's default unless given).
 */
export function followingEpisodes(
  history: Projection,
  track: DeepReadonly<TrackData>,
  config: RaceInteractionConfig,
  freeAirGapMs: Ms = DRIVER_NOISE_CONFIG.defaults.freeAirGapMs,
): FollowingEpisode[] {
  return episodesOf({ history }, track, config, freeAirGapMs);
}

/** A point of the lap by fraction: its mini-sector and how far into it. */
type Point = { segment: number; within: number };

const pointOf = (fraction: number): Point => {
  const x = fraction * MINI_SECTORS;
  const segment = Math.min(MINI_SECTORS - 1, Math.max(0, Math.floor(x)));
  return { segment, within: x - segment };
};

/** Within this of a segment's start a point is the crossing itself (float rounding of `fraction × 50`). */
const AT_CROSSING = 1e-9;

/** A projection without facts: the lap filter's sources hold only the spans of its machines. */
export const NO_FACTS ={ laps: [], stints: [], pitStops: [], crossings: [], events: [], penalties: [], decisions: [], clock: [], weather: [], grid: [], appendedAt: {} } as const;

/** The number of entries of the ascending `xs` at or below `x`. */
const countAtOrBelow = (xs: readonly number[], x: number): number => {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] ?? Number.POSITIVE_INFINITY) <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/**
 * The membership half of the lap filter for `source`, per car: whether a lap of that car (its car id and the frame it
 * describes) lies in a span the behaviour table excludes. Membership comes from `membershipOf` over the car's own source
 * (`filterSources`); a car's frames between the same two span boundaries (a span's start or end frame, C26) share one
 * membership, so it is computed once per such stretch.
 */
export function membershipFilter(source: MembershipSource): (lap: { carId: CarId; frame: FrameNumber }) => boolean {
  const sourceOf = filterSources(source);
  const memo = new Map<CarId, { boundaries: number[]; excluded: Map<number, boolean> }>();
  return (lap) => {
    const own = sourceOf(lap.carId);
    let car = memo.get(lap.carId);
    if (car === undefined) {
      const frames = new Set<number>();
      const spanLists = [...Object.values(own.history.spans), ...Object.values(own.situation?.byMachine ?? {})];
      for (const spans of spanLists) {
        for (const span of spans as readonly DeepReadonly<OpenSpan & { endFrame?: FrameNumber }>[]) {
          frames.add(span.startFrame);
          if (span.endFrame !== undefined) frames.add(span.endFrame);
        }
      }
      car = { boundaries: [...frames].sort((a, b) => a - b), excluded: new Map() };
      memo.set(lap.carId, car);
    }
    const stretch = countAtOrBelow(car.boundaries, lap.frame);
    let excluded = car.excluded.get(stretch);
    if (excluded === undefined) {
      excluded = excludedByMembership(membershipOf(own, lap));
      car.excluded.set(stretch, excluded);
    }
    return excluded;
  };
}

/**
 * Per car, the membership source of the lap filter: the session phase's spans and only that car's car-status spans, so
 * membership (C26) lists nothing else (C41) and matches few spans per lap.
 */
function filterSources(source: MembershipSource): (car: CarId) => MembershipSource {
  const byCar = <T extends { carId?: CarId }>(spans: readonly DeepReadonly<T>[] | undefined): Map<CarId, DeepReadonly<T>[]> => {
    const grouped = new Map<CarId, DeepReadonly<T>[]>();
    for (const span of spans ?? []) {
      if (span.carId === undefined) continue;
      const list = grouped.get(span.carId);
      if (list === undefined) grouped.set(span.carId, [span]);
      else list.push(span);
    }
    return grouped;
  };
  const closedPhase = source.history.spans[PHASE] ?? [];
  const closedStatus = byCar<Span>(source.history.spans[STATUS]);
  const situation = source.situation;
  const openPhase = situation?.byMachine[PHASE] ?? [];
  const openStatus = byCar<OpenSpan>(situation?.byMachine[STATUS]);
  const sources = new Map<CarId, MembershipSource>();
  return (car) => {
    let own = sources.get(car);
    if (own === undefined) {
      own = {
        history: { ...NO_FACTS, spans: { [PHASE]: closedPhase, [STATUS]: closedStatus.get(car) ?? [] } },
        ...(situation !== undefined && { situation: { weekendPhase: situation.weekendPhase, byMachine: { [PHASE]: openPhase, [STATUS]: openStatus.get(car) ?? [] } } }),
      };
      sources.set(car, own);
    }
    return own;
  };
}

/** Entry `i` of `xs`, NaN outside it. */
const nth = (xs: ArrayLike<number>, i: number): number => xs[i] ?? Number.NaN;

/** The race order at one point of one lap: the cars that passed it by time, their times, and each car's rank (-1 without). */
export type Order = { cars: CarId[]; at: number[]; rank: Int16Array };

// ---------------------------------------------------------------------------------------------------------------------
// The rule's pieces: `episodesOf` runs them over the whole projection, the held-zones calculator (`zones-calculator.ts`,
// C31) over the laps a frame changed; one rule either way (C43)

/**
 * The braking zones' geometry on the lap (the track file's, C62b): the points read, by index: the line (0), each braking
 * zone's start (1 + z), the DRS detection points after them; per braking zone the point of the DRS zone's detection
 * leading into it (and whether it lies on the lap before); the mini-sector segments read, by column of a crossing table;
 * per point its columns (`from`: its segment's, `to`: the next segment's, on the next lap after the last segment) and the
 * fraction between them (`within`, 0 at the crossing itself).
 */
export type ZoneGeometry = {
  zoneCount: number;
  pointCount: number;
  drsFeed: readonly ({ point: number; lapBefore: boolean } | undefined)[];
  segmentsRead: readonly number[];
  from: readonly number[];
  to: readonly number[];
  wraps: readonly boolean[];
  within: readonly number[];
};

/** `track`'s zone geometry; undefined without braking zones (no zone, no episode). */
export function zoneGeometry(track: DeepReadonly<TrackData>): ZoneGeometry | undefined {
  if (!track.brakingZones.known || track.brakingZones.value.length === 0) return undefined;
  const brakingStarts = track.brakingZones.value.map((z) => z.start).sort((a, b) => a - b);
  const drsZones = track.drsZones.known ? track.drsZones.value : [];
  const points: Point[] = [{ segment: 0, within: 0 }, ...brakingStarts.map(pointOf)];
  const drsFeed = brakingStarts.map((start) => {
    const zone = drsZones.find((d) => firstZoneAfter(brakingStarts, d.end) === start);
    if (zone === undefined) return undefined;
    points.push(pointOf(zone.detection));
    return { point: points.length - 1, lapBefore: zone.detection > start };
  });
  // the segments read (each point's and the next), by column of the crossing table: -1 for a segment not read
  const column = new Int8Array(MINI_SECTORS).fill(-1);
  const segmentsRead: number[] = [];
  for (const p of points) {
    for (const segment of [p.segment, (p.segment + 1) % MINI_SECTORS]) {
      if (column[segment] === -1) {
        column[segment] = segmentsRead.length;
        segmentsRead.push(segment);
      }
    }
  }
  return {
    zoneCount: brakingStarts.length,
    pointCount: points.length,
    drsFeed,
    segmentsRead,
    from: points.map((p) => column[p.segment] as number),
    to: points.map((p) => column[(p.segment + 1) % MINI_SECTORS] as number),
    wraps: points.map((p) => p.segment + 1 >= MINI_SECTORS),
    within: points.map((p) => (p.within < AT_CROSSING ? 0 : p.within)),
  };
}

/**
 * A car's time at point `p` of lap `lap`, from its crossing times `cell(lap, column)` (NaN without one): interpolated
 * between the point's segment's crossing and the next one's (on the next lap after the last segment, only where
 * `hasNext`); NaN where a crossing it needs is missing.
 */
export function pointTime(g: ZoneGeometry, cell: (lap: number, column: number) => number, lap: number, p: number, hasNext: boolean): number {
  const t0 = cell(lap, g.from[p] as number);
  if (Number.isNaN(t0)) return Number.NaN;
  const w = g.within[p] as number;
  if (w === 0) return t0;
  const t1 = g.wraps[p] ? (hasNext ? cell(lap + 1, g.to[p] as number) : Number.NaN) : cell(lap, g.to[p] as number);
  return Number.isNaN(t1) ? Number.NaN : t0 + w * (t1 - t0);
}

/** The race order of `cars` (in id order) at one point by `timeOf` (NaN: not there): insertion by time, ties by car id; a field of about 20 cars. */
export function orderOf(cars: readonly CarId[], carSlots: number, timeOf: (car: CarId) => number): Order {
  const byRank: CarId[] = [];
  const at: number[] = [];
  for (const car of cars) {
    const t = timeOf(car);
    if (Number.isNaN(t)) continue;
    let i = at.length;
    byRank.push(car);
    at.push(t);
    for (; i > 0 && nth(at, i - 1) > t; i--) {
      byRank[i] = byRank[i - 1] as CarId;
      at[i] = nth(at, i - 1);
    }
    byRank[i] = car;
    at[i] = t;
  }
  const rank = new Int16Array(carSlots).fill(-1);
  for (let i = 0; i < byRank.length; i++) rank[byRank[i] as CarId] = i;
  return { cars: byRank, at, rank };
}

/** What the per-lap rule reads of a race: the order at a point, a car's time at a point, a lap's use and record. */
export type LapTables = {
  orderAt(lap: number, p: number): Order;
  timeAt(car: CarId, lap: number, p: number): number;
  isUsable(car: CarId, lap: number): boolean;
  lapOf(car: CarId, lap: number): DeepReadonly<LapRecord> | undefined;
};

/**
 * One held braking zone before the pace advantage is known: its sequence number (`(lap − 1) × zones + zone`), the
 * follower and the car ahead, and what happened.
 */
export type ZoneCandidate = { seq: number; follower: CarId; leader: CarId; zone: number; lap: number; drs: boolean; wet: boolean; passed: boolean };

/** Whether `car` has DRS at braking zone `z` of lap `lap` (relative: the car ahead is not itself in range). */
function drsAt(g: ZoneGeometry, t: LapTables, config: RaceInteractionConfig, car: CarId, lap: number, z: number): boolean {
  const feed = g.drsFeed[z];
  if (feed === undefined || lap < config.drsFromLap) return false;
  const detectionLap = feed.lapBefore ? lap - 1 : lap;
  const order = t.orderAt(detectionLap, feed.point);
  const i = order.rank[car] ?? -1;
  if (i <= 0 || nth(order.at, i) - nth(order.at, i - 1) > config.drsRangeMs) return false;
  return i === 1 || nth(order.at, i - 1) - nth(order.at, i - 2) > config.drsRangeMs;
}

/**
 * The held braking zones of lap `lap` (2 or later), zone by zone in race order: a car within `minGapMs` plus
 * `heldSlackMs` of the car directly ahead at the zone's start, both cars' laps and next laps usable, both seen at the
 * next zone (`followerLaps` narrowing the follower's laps). Whether the follower is at least as fast is the episode's
 * (`assembleEpisodes`: the pace is the race's).
 */
export function lapCandidates(lap: number, g: ZoneGeometry, t: LapTables, config: RaceInteractionConfig, followerLaps?: FollowerLaps): ZoneCandidate[] {
  const heldGapMs = config.minGapMs + config.heldSlackMs;
  const zoneCount = g.zoneCount;
  const out: ZoneCandidate[] = [];
  for (let z = 0; z < zoneCount; z++) {
    const p = 1 + z;
    const nextLap = z + 1 < zoneCount ? lap : lap + 1;
    const nextP = 1 + ((z + 1) % zoneCount);
    const seq = (lap - 1) * zoneCount + z;
    const order = t.orderAt(lap, p);
    for (let i = 1; i < order.cars.length; i++) {
      const follower = order.cars[i];
      const leader = order.cars[i - 1];
      if (follower === undefined || leader === undefined || nth(order.at, i) - nth(order.at, i - 1) > heldGapMs) continue;
      if (!t.isUsable(follower, lap) || !t.isUsable(leader, lap) || !t.isUsable(follower, nextLap) || !t.isUsable(leader, nextLap)) continue;
      if (followerLaps !== undefined && !followerLaps(follower, lap)) continue;
      const followerNext = t.timeAt(follower, nextLap, nextP);
      const leaderNext = t.timeAt(leader, nextLap, nextP);
      if (Number.isNaN(followerNext) || Number.isNaN(leaderNext)) continue;
      const compound = t.lapOf(follower, lap)?.visualCompound;
      out.push({ seq, follower, leader, zone: z, lap, drs: drsAt(g, t, config, follower, lap, z), wet: compound === 'inter' || compound === 'wet', passed: followerNext < leaderNext });
    }
  }
  return out;
}

/**
 * Each car's pace: the median of `degradation`'s residuals against the field (O2, C43; `residualsOf`, by lap) over its
 * free-air laps (the shared rule, `isFree`), else over every lap with one; NaN without any.
 */
export function carPace(cars: readonly CarId[], carSlots: number, residualsOf: (car: CarId) => Iterable<readonly [number, number]>, isFree: (car: CarId, lap: number) => boolean): Float64Array {
  const pace = new Float64Array(carSlots).fill(Number.NaN);
  for (const car of cars) {
    const freeAir: number[] = [];
    const all: number[] = [];
    for (const [lap, residual] of residualsOf(car)) {
      all.push(residual);
      if (isFree(car, lap)) freeAir.push(residual);
    }
    const carPace = median(freeAir.length > 0 ? freeAir : all);
    if (carPace !== undefined) pace[car] = carPace;
  }
  return pace;
}

/**
 * The following episodes of `candidates` (in sequence order, race order within a zone) at the cars' `pace`: a zone's pace
 * advantage is the leader's pace minus the follower's; a slower car behind is not held (spec 5.4), so only a follower at
 * least as fast keeps a zone. A pair's zones at consecutive sequence numbers are one episode.
 */
export function assembleEpisodes(candidates: Iterable<ZoneCandidate>, pace: ArrayLike<number>): FollowingEpisode[] {
  const episodes: FollowingEpisode[] = [];
  /** The open episode of each (follower, leader) pair, and the sequence number of its last zone. */
  const open = new Map<number, { episode: FollowingEpisode; seq: number }>();
  for (const c of candidates) {
    const advantageMs = Math.round(nth(pace, c.leader) - nth(pace, c.follower));
    if (Number.isNaN(advantageMs) || advantageMs < 0) continue;
    const zone: EpisodeZone = { zone: c.zone, lap: c.lap, advantageMs, drs: c.drs, wet: c.wet, passed: c.passed };
    const pair = c.follower * PAIR_STRIDE + c.leader;
    const last = open.get(pair);
    if (last !== undefined && last.seq === c.seq - 1) {
      last.episode.zones.push(zone);
      last.seq = c.seq;
    } else {
      const episode: FollowingEpisode = { follower: c.follower, leader: c.leader, zones: [zone] };
      episodes.push(episode);
      open.set(pair, { episode, seq: c.seq });
    }
  }
  return episodes;
}

/** More than any car id: a pair's key is `follower × this + leader`. */
const PAIR_STRIDE = 1 << 16;

/**
 * The following episodes of `source` (its projection, and its situation's open spans for the filter's membership), on
 * `track`'s braking zones; `followerLaps` narrows which follower laps count. A car's pace is measured on its free-air
 * laps by `freeAirGapMs` (driver-noise's, the shared rule). The calculator's and the priors' one rule (C43).
 */
export function episodesOf(
  source: MembershipSource,
  track: DeepReadonly<TrackData>,
  config: RaceInteractionConfig,
  freeAirGapMs: Ms,
  followerLaps?: FollowerLaps,
): FollowingEpisode[] {
  const g = zoneGeometry(track);
  if (g === undefined) return [];
  const history = source.history;
  const { pointCount, segmentsRead } = g;
  const columns = segmentsRead.length;

  // the current laps (C25) by car and lap number
  const lapsOf: (DeepReadonly<LapRecord> | undefined)[][] = [];
  let lastLap = 0;
  let carSlots = 0;
  const current = currentLaps(history.laps as readonly LapRecord[]);
  for (const lap of current) {
    (lapsOf[lap.carId] ??= [])[lap.lapNumber] = lap;
    lastLap = Math.max(lastLap, lap.lapNumber);
    carSlots = Math.max(carSlots, lap.carId + 1);
  }
  const laps = lastLap + 2;
  const cars: CarId[] = [];
  for (let car = 0; car < carSlots; car++) if (lapsOf[car] !== undefined) cars.push(car as CarId);

  // the current crossings (C25) at the segments read, through the domain helper: their times by car, lap (0 … laps - 1)
  // and column (NaN without one)
  const at = currentCrossingTimes(history.crossings as readonly MiniSectorCrossing[], carSlots, laps - 1, segmentsRead);
  const lapOf = (car: CarId, lap: number): DeepReadonly<LapRecord> | undefined => lapsOf[car]?.[lap];

  // the usable laps: those the filter keeps (membership through each car's own source)
  const excludedByMember = membershipFilter(source);
  const usable: Uint8Array[] = [];
  for (const lap of current) {
    if (!excludedByLap(lap, config) && !excludedByMember(lap)) (usable[lap.carId] ??= new Uint8Array(laps))[lap.lapNumber] = 1;
  }
  const isUsable = (car: CarId, lap: number): boolean => usable[car]?.[lap] === 1;

  // each car's time at each point of each lap (NaN where it has no crossing there), then the order there; cell
  // `(car * laps + lap) * columns + k` of `at` is the car's crossing of lap `lap` at column `k`
  const times = new Float64Array(carSlots * laps * pointCount).fill(Number.NaN);
  const slot = (car: number, lap: number, p: number): number => (car * laps + lap) * pointCount + p;
  for (const car of cars) {
    const cell = (lap: number, column: number): number => nth(at, (car * laps + lap) * columns + column);
    for (let lap = 1; lap < laps; lap++) {
      const out = slot(car, lap, 0);
      const hasNext = lap + 1 < laps;
      for (let p = 0; p < pointCount; p++) times[out + p] = pointTime(g, cell, lap, p, hasNext);
    }
  }
  const timeAt = (car: CarId, lap: number, p: number): number => (lap < laps ? nth(times, slot(car, lap, p)) : Number.NaN);
  const orders: (Order | undefined)[] = new Array(laps * pointCount);
  const orderAt = (lap: number, p: number): Order => {
    const key = lap * pointCount + p;
    let order = orders[key];
    if (order === undefined) {
      order = orderOf(cars, carSlots, (car) => timeAt(car, lap, p));
      orders[key] = order;
    }
    return order;
  };
  const tables: LapTables = { orderAt, timeAt, isUsable, lapOf };

  // each car's pace: the median of `degradation`'s residuals against the field (O2, C43) over its free-air laps (the
  // shared rule), else over its usable laps
  const residuals = fieldResiduals(current, isUsable);
  const free = freeAirLaps(history, freeAirGapMs);
  const pace = carPace(cars, carSlots, (car) => residuals.get(car) ?? [], (car, lap) => free.isFree(car, lap));

  const candidates: ZoneCandidate[] = [];
  for (let lap = 2; lap <= lastLap; lap++) for (const c of lapCandidates(lap, g, tables, config, followerLaps)) candidates.push(c);
  return assembleEpisodes(candidates, pace);
}

/** The first braking zone start at or after `fraction` around the lap. */
function firstZoneAfter(starts: readonly number[], fraction: number): number {
  return starts.find((s) => s >= fraction) ?? starts[0] ?? fraction;
}
