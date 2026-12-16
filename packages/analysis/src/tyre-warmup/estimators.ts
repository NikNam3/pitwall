// `tyre-warmup`'s estimators (race model Plan 2 E10; math §3.2, §7.1; design §4, §8; entry keys §3; R16, R31, R38, R40,
// R44, R48, R57, R60, R61, R63, R65; rulings Q1 a, Q2 c, Q3 b, Q4 b, Q5 a; C8, C25, C26, C31, C62a): `tyre-warmup.lap-1`
// → `tyre-warmup.lap1` and `tyre-warmup.lap-2` → `tyre-warmup.lap2`, kind 1, the field's level per compound.
//
// The laps: each AI-driven (the slice's role frames, C26) dry (`dryLaps`, R31) lap of a practice or race (the entries'
// `teaches`; equal-car sessions never, design §4) on a slick the association names (the inter and the wet never, R57),
// valid, not neutralised and no in-lap, fuel and wear known (realism-hidden: skipped, C8), inside its set's warm-up
// window (`warmupWindow`): a set's first lap (an out-lap, or the session's or a stint's first lap) teaches `lap1`, its
// second `lap2`. A race's laps 1 and 2 teach nothing (the standing start's term acts there, Q3 b, R82). On an out-lap, after a stop or from the garage
// (Q5 a), only its part from the first mini-sector boundary after pit exit counts (design §8). The boundary and its
// share are `shared/pit-stretch`'s, their one owner (C43): the segment `exitSegmentsOf` locates for its out-lap, and
// that part's share of the lap (Q4 b) is `1 −` `lapSharesBefore`'s share before the boundary; an out-lap whose pit
// exit no crossing locates, or whose boundary no clean lap measures, teaches nothing.
//
// A lap's observation is its time (an out-lap's part) less that share of its full prediction by the one lap formula
// (`lapFormulaMs`, warm-up at 0; Q1 a): T at E's session value (`session-levels.base`, `levelReads`: R38, R40), evolution
// by session progress (`progressLapsIndexOfCurrent`, R48) and fuel effect, the compound's fresh offset and scale on its
// stated loss, the car's offset, the AI driver's push pace, its difficulty term and, in a race, its race mode: every
// learned value the formula holds (R44). Each compound's session value is the mean of its laps' observations, its
// variance the drivers' learned lap noise over them. `observe` reads `read` (in a run: the snapshot's values and E's
// session value); `estimate` reads each session's E through `read(…, session)` (Q2 c) and pools each compound's
// sessions by `kind1Stage` (each profile's round and session τ through `profileTaus` toward the tyre population's, R61;
// `perSessionPooled`; the pull toward the population through `tShrink`, R65; no data: the parent ± its between spread,
// R63). Tyre values are unweighted (R16): `discount` is the identity. Human laps teach no shared value (the cut, R60).
import {
  currentCrossingTimes,
  currentLaps,
  isPerRaceLength,
  type EntryKey,
  type LapRecord,
  type MiniSectorCrossing,
  type ProfileId,
  type RaceLength,
  type SessionRef,
  type StintRecord,
  type ValueRef,
} from '@pitwall/domain';
import { type DeepReadonly, type Estimator, type MembershipSource, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { exitSegmentsOf, lapSharesBefore } from '../shared/pit-stretch/exit-boundary.ts';
import { entryOf } from '../shared/entries/index.ts';
import { lapFormulaMs, LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, progressLapsIndexOfCurrent, warmupWindow, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { cleanLap } from '../shared/slices/conditions.ts';
import { dryLaps } from '../shared/slices/dry.ts';
import { membershipSourceOf } from '../shared/slices/membership.ts';
import { driverLapNoiseMs } from '../tyre-pace/lap-noise.ts';
import { deferred, entriesOf, kind1Stage, namedTyres, parentsOf, refOf, refOfSlice, tyreProfileOf, TYRE_POPULATION, type Group } from '../tyre-pace/common.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const UNIT = 'tyre-warmup';
/** 2: a race's lap 2 no longer teaches (run5 D16, R82). */
const VERSION = 2;

const IDS = { lap1: 'tyre-warmup.lap-1', lap2: 'tyre-warmup.lap-2' } as const;
const KEYS = { lap1: 'tyre-warmup.lap1', lap2: 'tyre-warmup.lap2' } as const;
type Lap = keyof typeof KEYS;

/** The values the lap formula holds that a warm-up lap subtracts (R44). */
const BASE = 'session-levels.base';
const EVOLUTION = 'track-evolution.evolution';
const FUEL_EFFECT = 'track-evolution.fuelEffect';
const FRESH_OFFSET = 'tyre-pace.freshOffset';
const LOSS_SCALE = 'tyre-pace.lossScale';
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((k) => `tyre-pace.lossCurve.${k}`);
const CAR_OFFSET = 'car-pace.offset';
const DRIVER_PACE = 'driver-pace.offset';
const RACE_MODE = 'driver-pace.raceMode';
const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';

/** The difficulty the difficulty term is centred on (math §2.1 stored form; L1's formula). */
const DIFFICULTY_CENTRE = 90;


/** The estimators the row reads (every pace estimator above it, `driver-pace.race-mode`; E's session value through `levelReads`). */
const LEVELS = 'session-levels.levels';
const READS: readonly string[] = [
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-curve',
  'tyre-pace.field-lap-noise',
  'tyre-pace.driver-lap-noise',
  'tyre-pace.loss-scale',
  'track-evolution.fuel-evolution',
  'car-pace.offset',
  'driver-pace.offset',
  'driver-pace.difficulty-slope',
  'driver-pace.race-mode',
  LEVELS,
];

// ---------------------------------------------------------------------------------------------------------------------
// The statistic: raw values only (C31)

/** One lap that teaches: its set lap (0 the first, 1 the second), its roles, its time (an out-lap's part) and that part's share of the lap, its state. */
type WarmLap = {
  setLap: 0 | 1;
  tyre: ProfileId;
  car: ProfileId;
  driver: ProfileId;
  ms: number;
  share: number;
  progress: number;
  fuelKg: number;
  wearMid: number;
};

/** One session: its ref, round, track, setting, AI difficulty, kind, the compounds it names and its laps. */
type WarmSession = {
  ref: SessionRef;
  round: string;
  track: ProfileId | null;
  raceLength: RaceLength | 'unknown';
  difficulty: number | null;
  race: boolean;
  tyres: readonly ProfileId[];
  laps: readonly WarmLap[];
};

/** The statistic: the sessions in the order combined. */
export type WarmStat = readonly WarmSession[];

const covers = (ranges: readonly { from: number; to?: number }[], frame: number): boolean => {
  for (const r of ranges) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

const meanCorner = (c: DeepReadonly<LapRecord>['wearAtStartPct']): number | null =>
  c.fl.known && c.fr.known && c.rl.known && c.rr.known ? (c.fl.value + c.fr.value + c.rl.value + c.rr.value) / 4 : null;

/** The entries' teaching kinds (practice, race; both entries alike). */
const TEACHES: readonly string[] = entryOf(KEYS.lap1)?.teaches ?? [];

/**
 * The lap's place in its set inside the warm-up window (`warmupWindow`, the one window): 0 its first lap (an out-lap,
 * the session's first lap, a stint's first lap), 1 its second; null outside the window.
 */
function setLapOf(l: DeepReadonly<LapRecord>, stints: readonly DeepReadonly<StintRecord>[], firsts: ReadonlySet<number>): 0 | 1 | null {
  if (!warmupWindow(l, stints)) return null;
  return l.outLap || l.lapNumber === 1 || firsts.has(lapKey(l.carId, l.lapNumber)) ? 0 : 1;
}

/** A car's lap as one number (speed only). */
const lapKey = (car: number, lap: number): number => car * 4096 + lap;

/** An out-lap's counted part: its time from the pit-exit boundary to the line, and that part's share of the lap. */
type OutLapPart = { ms: number; share: number };

/**
 * Each out-lap's counted part (design §8; Q4 b, Q5 a), from `shared/pit-stretch`, the rule's one owner (C43): the
 * boundary is the segment `exitSegmentsOf` locates for it (all of them in one pass over the crossings), the
 * part runs from that segment's current crossing (C25) to the line, and its share is `1 −` `lapSharesBefore`'s share
 * before that boundary. None for an out-lap whose boundary no crossing locates or no clean lap measures.
 */
function outLapParts(
  source: MembershipSource,
  projection: DeepReadonly<SessionSlice>['projection'],
  outLaps: readonly DeepReadonly<LapRecord>[],
): Map<DeepReadonly<LapRecord>, OutLapPart> {
  const out = new Map<DeepReadonly<LapRecord>, OutLapPart>();
  const segmentOf = new Map<DeepReadonly<LapRecord>, number>();
  let cars = 0;
  let laps = 0;
  const exits = exitSegmentsOf(source, outLaps.map((l) => ({ carId: l.carId, lap: l.lapNumber })));
  for (const [i, l] of outLaps.entries()) {
    const segment = exits[i];
    if (segment === undefined) continue;
    segmentOf.set(l, segment);
    cars = Math.max(cars, l.carId + 1);
    laps = Math.max(laps, l.lapNumber);
  }
  if (segmentOf.size === 0) return out;
  const segments = new Set(segmentOf.values());
  const before = lapSharesBefore(projection.crossings, projection.laps, segments);
  const ks = [...segments];
  // the current crossings' times of the boundary segments (C25: the domain's one rule), by car, lap and segment
  const times = currentCrossingTimes(projection.crossings as readonly MiniSectorCrossing[], cars, laps, ks);
  for (const [l, segment] of segmentOf) {
    const share = before.get(segment);
    const at = times[(l.carId * (laps + 1) + l.lapNumber) * ks.length + ks.indexOf(segment)] as number;
    if (share === undefined || Number.isNaN(at)) continue;
    out.set(l, { ms: l.completedAt - at, share: 1 - share });
  }
  return out;
}

/** One session's statistic (see the header). */
function measureWarm(slice: DeepReadonly<SessionSlice>): WarmStat {
  const d = slice.settings.aiDifficulty;
  const session: Omit<WarmSession, 'laps'> = {
    ref: refOfSlice(slice),
    round: slice.round,
    track: slice.association.track ?? null,
    raceLength: slice.settings.raceLength,
    difficulty: d.known ? d.value : null,
    race: slice.kind === 'race',
    tyres: namedTyres(slice),
  };
  const equal = slice.settings.equalCars;
  if (slice.kind === 'none' || !TEACHES.includes(slice.kind) || !equal.known || equal.value || session.track === null) return [{ ...session, laps: [] }];
  const projection = slice.projection;
  const current = currentLaps(projection.laps as readonly LapRecord[]);
  const stints = projection.stints;
  const firsts = new Set(stints.map((s) => lapKey(s.carId, s.firstLap)));
  // a lap the window may hold: an out-lap, a session's first two laps, a set's first two laps (by its stint, or after the last one)
  const near = new Set<number>();
  for (const s of stints) for (const n of [s.firstLap, s.firstLap + 1, s.lastLap + 1, s.lastLap + 2]) near.add(lapKey(s.carId, n));
  const roles = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  const starts = lapStarts(current);
  const source = membershipSourceOf(slice);
  type Row = Omit<WarmLap, 'share' | 'progress' | 'ms'> & { lap: DeepReadonly<LapRecord>; startAt: number };
  const candidates: DeepReadonly<LapRecord>[] = [];
  const rows: Row[] = [];
  for (let k = 0; k < current.length; k++) {
    const l = current[k] as DeepReadonly<LapRecord>;
    if (!l.outLap && l.lapNumber > 2 && !near.has(lapKey(l.carId, l.lapNumber))) continue;
    if (session.race && l.lapNumber <= 2) continue;
    if (!cleanLap(l.outLap ? { ...l, outLap: false } : l) || !(l.lapTimeMs > 0) || !l.fuelAtStartKg.known || !l.fuelAtEndKg.known) continue;
    const setLap = setLapOf(l, stints, firsts);
    if (setLap === null) continue;
    const car = slice.association.car[l.carId] ?? null;
    const driver = slice.association.aiDriver[l.carId] ?? null;
    if (car === null || driver === null) continue;
    const frames = roles.get(l.carId);
    if (frames === undefined || !covers(frames.ai, l.frame)) continue;
    const tyre = tyreProfileOf(slice, l.actualCompound);
    if (tyre === null || deferred(tyre, KEYS.lap1)) continue;
    const ws = meanCorner(l.wearAtStartPct);
    const we = meanCorner(l.wearAtEndPct);
    if (ws === null || we === null) continue;
    const startAt = starts[k] as number;
    candidates.push(l);
    rows.push({ setLap, tyre, car, driver, lap: l, startAt, fuelKg: (l.fuelAtStartKg.value + l.fuelAtEndKg.value) / 2, wearMid: (ws + we) / 2 });
  }
  if (rows.length === 0) return [{ ...session, laps: [] }];
  const dry = dryLaps(candidates, projection.weather, source);
  const kept = rows.filter((_, i) => dry[i] === true);
  const parts = outLapParts(source, projection, kept.flatMap((r) => (r.lap.outLap ? [r.lap] : [])));
  const progressAt = progressLapsIndexOfCurrent(current);
  const laps: WarmLap[] = [];
  for (const r of kept) {
    const part: OutLapPart | undefined = r.lap.outLap ? parts.get(r.lap) : { ms: r.lap.lapTimeMs, share: 1 };
    if (part === undefined) continue;
    const { ms, share } = part;
    if (!(ms > 0)) continue;
    laps.push({ setLap: r.setLap, tyre: r.tyre, car: r.car, driver: r.driver, ms, share, progress: progressAt(r.startAt as never), fuelKg: r.fuelKg, wearMid: r.wearMid });
  }
  return [{ ...session, laps }];
}

/**
 * Each current lap's start (by index): its car's previous current lap's completion (C25), the laps in their log order;
 * a car's first lap, or one whose previous lap is not the one before it in the list, its completion less its time.
 */
function lapStarts(current: readonly DeepReadonly<LapRecord>[]): Float64Array {
  const out = new Float64Array(current.length);
  const lastLap: number[] = [];
  const lastEnd: number[] = [];
  current.forEach((l, k) => {
    out[k] = lastLap[l.carId] === l.lapNumber - 1 ? (lastEnd[l.carId] as number) : l.completedAt - l.lapTimeMs;
    lastLap[l.carId] = l.lapNumber;
    lastEnd[l.carId] = l.completedAt;
  });
  return out;
}

const combine = (a: WarmStat, b: WarmStat): WarmStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const subtract = (a: WarmStat, b: WarmStat): WarmStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('tyre-warmup: subtracting more sessions than the statistic holds');
  a.slice(a.length - b.length).forEach((s, i) => {
    if (JSON.stringify(s) !== JSON.stringify(b[i])) throw new Error('tyre-warmup: subtracting a session that is not the last ones combined');
  });
  return a.slice(0, a.length - b.length);
};
/** Tyre values are unweighted (R16): the identity. */
const discount = (s: WarmStat): WarmStat => s;

// ---------------------------------------------------------------------------------------------------------------------
// One session's observation of each compound

const numberOf = (v: DeepReadonly<{ value: { known: boolean; value?: number } }> | undefined): number | undefined => (v !== undefined && v.value.known ? (v.value.value as number) : undefined);

/** The key a session with setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const atSetting = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** A read value: its number and its ref. */
type Got = { x: number; ref: ValueRef };

/** One compound's session value of one set lap: the mean observation (ms), its variance, its laps and ∂ value / ∂ each read value. */
type Obs = { y: number; v: number; n: number; dy: Record<ValueRef, number> };

const unitCurve = (m: number): LossCurveMs => LOSS_CURVE_KNOTS_PCT.map((_, i) => (i === m ? 1 : 0)) as unknown as LossCurveMs;

/**
 * Session `s`'s observation of each compound's warm-up on set lap `setLap` (see the header), its values read through
 * `read` naming the session (E's session value, Q2 c). A lap whose prediction misses a read value teaches nothing.
 */
function sessionObs(s: WarmSession, setLap: 0 | 1, read: ReadValue): Map<ProfileId, Obs> {
  const out = new Map<ProfileId, Obs>();
  if (s.track === null || s.laps.length === 0) return out;
  const cache = new Map<string, Got | null>();
  const get = (profile: ProfileId, key: EntryKey): Got | null => {
    const k = atSetting(key, s.raceLength);
    const ck = `${profile}|${k}`;
    const hit = cache.get(ck);
    if (hit !== undefined) return hit;
    const x = numberOf(read(profile, k, s.ref));
    const got = x === undefined ? null : { x, ref: ck as ValueRef };
    cache.set(ck, got);
    return got;
  };
  const track = s.track;
  const base = get(track, BASE);
  const evolution = get(track, EVOLUTION);
  const gamma = get(track, FUEL_EFFECT);
  if (base === null || evolution === null || gamma === null) return out;
  const off = s.difficulty === null ? 0 : s.difficulty - DIFFICULTY_CENTRE;
  const acc = new Map<ProfileId, { n: number; sum: number; noise: number; dy: Map<ValueRef, number> }>();
  for (const l of s.laps) {
    if (l.setLap !== setLap) continue;
    const fresh = get(l.tyre, FRESH_OFFSET);
    const scale = get(l.tyre, LOSS_SCALE);
    const knots = CURVE_KEYS.map((k) => get(l.tyre, k));
    // R84: the role's lap noise = the track's field noise × its factor (`driverLapNoiseMs`, the one reader)
    const noise = driverLapNoiseMs(read, track, l.driver);
    const sigma = noise === undefined ? null : { x: noise.value };
    const car = get(l.car, CAR_OFFSET);
    const driver = get(l.driver, DRIVER_PACE);
    const mode = s.race ? get(l.driver, RACE_MODE) : { x: 0, ref: null };
    const slope = off === 0 ? { x: 0, ref: null } : get(l.driver, DIFFICULTY_SLOPE);
    if (fresh === null || scale === null || sigma === null || car === null || driver === null || mode === null || slope === null || knots.some((k) => k === null)) continue;
    const curve = knots.map((k) => (k as Got).x) as unknown as LossCurveMs;
    const T = base.x;
    const pred = lapFormulaMs(
      {
        baseMs: T,
        fieldLevel: 0,
        evolution: evolution.x,
        car: car.x,
        driver: driver.x,
        difficulty: slope.x,
        raceMode: mode.x,
        freshOffset: fresh.x,
        lossCurveMs: curve,
        lossScale: scale.x,
        warmupMs: [0, 0],
        fuelEffectMsPerKg: gamma.x,
      },
      { progressLaps: l.progress, fuelKg: l.fuelKg, setAgeLaps: 2, wearPct: l.wearMid, difficulty: s.difficulty, race: s.race },
    );
    let a = acc.get(l.tyre);
    if (a === undefined) {
      a = { n: 0, sum: 0, noise: 0, dy: new Map() };
      acc.set(l.tyre, a);
    }
    a.n += 1;
    a.sum += l.ms - l.share * pred;
    a.noise += sigma.x * sigma.x;
    // ∂ observation / ∂ each read value: −share · ∂ prediction
    const add = (ref: ValueRef | null, d: number): void => {
      if (ref === null || d === 0) return;
      (a as { dy: Map<ValueRef, number> }).dy.set(ref, ((a as { dy: Map<ValueRef, number> }).dy.get(ref) ?? 0) - l.share * d);
    };
    add(base.ref, 1 + evolution.x * l.progress + fresh.x + car.x + driver.x + slope.x * off + mode.x);
    add(evolution.ref, T * l.progress);
    add(gamma.ref, l.fuelKg);
    add(fresh.ref, T);
    add(car.ref, T);
    add(driver.ref, T);
    add(mode.ref, T);
    add(slope.ref, T * off);
    add(scale.ref, lossCurveAtMs(curve, l.wearMid));
    knots.forEach((k, m) => add((k as Got).ref, scale.x * lossCurveAtMs(unitCurve(m), l.wearMid)));
  }
  for (const [tyre, a] of acc) {
    const dy: Record<ValueRef, number> = {};
    for (const [ref, x] of a.dy) dy[ref] = x / a.n;
    out.set(tyre, { y: a.sum / a.n, v: a.noise / (a.n * a.n), n: a.n, dy });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The declaration

function warmupEstimator(lap: Lap): Estimator<WarmStat> {
  const id = IDS[lap];
  const key = KEYS[lap];
  const setLap: 0 | 1 = lap === 'lap1' ? 0 : 1;
  const entries = entriesOf(id);
  return {
    id,
    unit: UNIT,
    entries: entries.map((e) => e.key),
    blockBecause:
      "a kind-1 value with its levels: each compound's value, its round and session τ and the tyre population's between spreads rest on the same sessions' observations (the nested marginal, `profileTaus`, R61; math §4.3), so no one of them is measured without the others",
    isolatedBy:
      lap === 'lap1'
        ? "a set's first lap (an out-lap only from the first mini-sector boundary after pit exit, after a stop or from the garage; a race's lap 1 never): dry AI-driven laps of practices and races against their full learned prediction at E's session value (every learned value the lap formula holds subtracted, R44), as the field's share of the lap from that boundary"
        : "a set's second lap (a race's lap 2 never): dry AI-driven laps of practices and races against their full learned prediction at E's session value (every learned value the lap formula holds subtracted, R44)",
    reads: READS,
    levelReads: [LEVELS],
    kind: 'quick',
    version: VERSION,
    parents: parentsOf(entries),
    measure: (slice) => measureWarm(slice),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      const data = new Map<ProfileId, Group[]>();
      for (const session of s) {
        for (const [tyre, o] of sessionObs(session, setLap, read)) {
          if (deferred(tyre, key) || !(o.v > 0)) continue;
          data.set(tyre, [...(data.get(tyre) ?? []), { y: o.y, v: o.v, a: 1, round: session.round, ref: session.ref, dy: o.dy }]);
        }
      }
      const named = [...new Set(s.flatMap((x) => x.tyres))].sort();
      kind1Stage({ key, population: TYRE_POPULATION, named, data, log: false, prior, read, ctx, out });
      return out;
    },
    fromValue: () => [],
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const session of s) {
        for (const [tyre, o] of sessionObs(session, setLap, read)) {
          if (deferred(tyre, key)) continue;
          values[refOf(tyre, key)] = { kind: 'normal', value: o.y, variance: o.v, df: Math.max(0, o.n - 1), sensitivities: o.dy };
        }
      }
      return { values, blocks: [] };
    },
  };
}

/** Every estimator of `tyre-warmup`, in chain order. */
export const TYRE_WARMUP_ESTIMATORS: readonly Estimator<unknown>[] = [warmupEstimator('lap1') as Estimator<unknown>, warmupEstimator('lap2') as Estimator<unknown>];
