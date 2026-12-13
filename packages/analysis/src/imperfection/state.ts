// A lap's ε less the lap formula's change in state since its reference laps (race model Plan 2 E18; supervisor rulings
// Q3, Q5 of round 2, Q1 (c) of round 3; R44, R68, R80; C3): `statePartMs` at this lap's state with its compound's
// values, against the state its reference stands for. F6's reference time of a mini-sector is the 20 % quantile of its
// times over the car's last clean laps (`REFERENCE_QUANTILE`), so it stands for the 20 % quantile (F6's rule: ascending,
// linear between the order statistics) of those reference laps' state parts, each at its own state with its own
// compound's values. The car, driver, difficulty and race-mode terms are one session's constants and cancel. A lap whose
// ε is then ≤ 0 gives none (dropped, never clamped, Q3); a lap a value is missing for gives none (C3). The values are
// read once per observation into a table by value reference. A lap record's state is one point however many laps it
// serves (its own and up to F6's five later ones as a reference lap): each point's state part is evaluated once per
// table, and once per moved value only where the point reads that value.
import { isPerRaceLength, type EntryKey, type ProfileId, type RaceLength, type ValueRef } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { refOf } from '../incident-rates/pooling.ts';
import { REFERENCE_QUANTILE } from '../mistakes/fold.ts';
import { entryOf } from '../shared/entries/index.ts';
import { rangeOf, secantPoints } from '../shared/refine/secant.ts';
import { LOSS_CURVE_KNOTS_PCT, statePartMs, type LapState, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { gammaFitOf, type GammaFit } from './gamma.ts';
import type { LapEpsilon, LapPoint, SessionEpsilons } from './epsilon.ts';

/** The state part's values (`statePartMs`, R80): the track's T, evolution and fuel effect; the compound's fresh offset, loss curve (its knots), loss scale and warm-up. */
const TRACK_KEYS = ['session-levels.base', 'track-evolution.evolution', 'track-evolution.fuelEffect'] as const;
const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((knot) => `tyre-pace.lossCurve.${knot}`);
const TYRE_KEYS: readonly EntryKey[] = ['tyre-pace.freshOffset', ...CURVE_KEYS, 'tyre-pace.lossScale', 'tyre-warmup.lap1', 'tyre-warmup.lap2'];
/** A tyre's values' positions in its index list (`TYRE_KEYS` order). */
const FRESH = 0;
const CURVE = 1;
const LOSS_SCALE = CURVE + CURVE_KEYS.length;
const WARMUP1 = LOSS_SCALE + 1;
const WARMUP2 = LOSS_SCALE + 2;

/** The values it subtracts beyond its reads (R44): T (`session-levels`) and the warm-up (`tyre-warmup`). */
export const STATE_SUBTRACTS: readonly EntryKey[] = [TRACK_KEYS[0], 'tyre-warmup.lap1', 'tyre-warmup.lap2'];

/** The key a session at setting `rl` reads (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const keyAt = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** Per setting the keys the state part reads (`keyAt` over `TRACK_KEYS` and `TYRE_KEYS`): constants of the catalogue, filled on first use. */
const KEYS_AT = new Map<RaceLength | 'unknown', { track: readonly EntryKey[]; tyre: readonly EntryKey[] }>();
const keysAt = (rl: RaceLength | 'unknown'): { track: readonly EntryKey[]; tyre: readonly EntryKey[] } => {
  let k = KEYS_AT.get(rl);
  if (k === undefined) KEYS_AT.set(rl, (k = { track: TRACK_KEYS.map((x) => keyAt(x, rl)), tyre: TYRE_KEYS.map((x) => keyAt(x, rl)) }));
  return k;
};

/** One lap record's state with the table indices of the values its state part reads: the track's three and its tyre's. */
type Point = { state: LapState; track: readonly number[]; tyre: readonly number[] };

/** One lap: its own losses' sum, its own point and its reference laps' points (`count` of `Prepared.reference` from `from`). */
type PreparedLap = { eps: number; own: number; from: number; count: number };

/**
 * A profile's laps whose every value the table holds, their points, every lap's reference points in one flat list, and
 * the table: each value's ref, key (its declared range), number and own spread (its secant's step, math §8.1).
 */
export type Prepared = { laps: PreparedLap[]; points: Point[]; reference: number[]; refs: ValueRef[]; keys: EntryKey[]; values: Float64Array; owns: Float64Array };

/** One read value: its number and own spread. */
type Read = { x: number; own: number };

/** The values read so far in one observation, by profile and key (null: `read` holds none): every profile's table reads through it. */
export type ReadCache = Map<ProfileId, Map<EntryKey, Read | null>>;

/**
 * `profile`'s laps over the sessions of a statistic, and every value they read, read once through `read` (once per
 * observation with a shared `cache`); a lap with a value `read` lacks is left out (C3).
 */
export function prepare(sessions: readonly SessionEpsilons[], profile: ProfileId, read: ReadValue, cache: ReadCache = new Map()): Prepared {
  const laps: PreparedLap[] = [];
  const points: Point[] = [];
  const reference: number[] = [];
  const refs: ValueRef[] = [];
  const keys: EntryKey[] = [];
  const numbers: number[] = [];
  const owns: number[] = [];
  const index = new Map<ProfileId, Map<EntryKey, number>>();
  /** The table index of `profile`'s `key`, or −1 where `read` holds none. */
  const indexOf = (p: ProfileId, key: EntryKey): number => {
    let byKey = index.get(p);
    if (byKey === undefined) index.set(p, (byKey = new Map()));
    let i = byKey.get(key);
    if (i === undefined) {
      let cached = cache.get(p);
      if (cached === undefined) cache.set(p, (cached = new Map()));
      let x = cached.get(key);
      if (x === undefined) {
        const v = read(p, key);
        x = v !== undefined && v.value.known ? { x: v.value.value, own: v.own } : null;
        cached.set(key, x);
      }
      if (x !== null) {
        i = refs.length;
        refs.push(refOf(p, key));
        keys.push(key);
        numbers.push(x.x);
        owns.push(x.own);
      } else i = -1;
      byKey.set(key, i);
    }
    return i;
  };
  for (const e of sessions) {
    const own = Object.hasOwn(e.byProfile, profile) ? (e.byProfile[profile] as readonly LapEpsilon[]) : [];
    if (own.length === 0) continue;
    const at = keysAt(e.raceLength);
    const track = at.track.map((k) => indexOf(e.track, k));
    if (track.includes(-1)) continue;
    const tyres = new Map<ProfileId | null, readonly number[] | null>();
    /** A tyre's value indices; null where its profile is none or a value is missing (C3). */
    const tyre = (p: ProfileId | null): readonly number[] | null => {
      let r = tyres.get(p);
      if (r === undefined) {
        const is = p === null ? null : at.tyre.map((k) => indexOf(p, k));
        r = is === null || is.includes(-1) ? null : is;
        tyres.set(p, r);
      }
      return r;
    };
    // a lap record's point is one object for every lap it serves (`epsilonsOf`): one table point per lap point; −1 where
    // its tyre's values are missing (C3)
    const pointIndex = new Map<LapPoint, number>();
    const pointOf = (lp: LapPoint): number => {
      let i = pointIndex.get(lp);
      if (i === undefined) {
        const t = tyre(lp.tyre);
        if (t === null) i = -1;
        else {
          i = points.length;
          points.push({ state: lp.state, track, tyre: t });
        }
        pointIndex.set(lp, i);
      }
      return i;
    };
    for (const lap of own) {
      const ownPoint = pointOf(lap.own);
      if (ownPoint === -1 || lap.count === 0) continue;
      const from = reference.length;
      let missing = false;
      for (let k = lap.end - lap.count; k < lap.end; k++) {
        const i = pointOf(lap.clean[k] as LapPoint);
        if (i === -1) missing = true;
        reference.push(i);
      }
      if (missing) {
        reference.length = from;
        continue;
      }
      laps.push({ eps: lap.eps, own: ownPoint, from, count: lap.count });
    }
  }
  return { laps, points, reference, refs, keys, values: Float64Array.from(numbers), owns: Float64Array.from(owns) };
}

/** The state part's values, filled per evaluation (a scratch object: filled and read within `partAt` only). */
const CURVE_SCRATCH: number[] = LOSS_CURVE_KNOTS_PCT.map(() => 0);
const WARMUP_SCRATCH: [number, number] = [0, 0];
const SCRATCH = { baseMs: 0, evolution: 0, fuelEffectMsPerKg: 0, freshOffset: 0, lossCurveMs: CURVE_SCRATCH as unknown as LossCurveMs, lossScale: 0, warmupMs: WARMUP_SCRATCH as readonly [number, number] };

/** A point's state part with the track's values and the tyre's, at the table's values `v`. */
function partAt(p: Point, v: Float64Array): number {
  const tr = p.track;
  const ty = p.tyre;
  SCRATCH.baseMs = v[tr[0] as number] as number;
  SCRATCH.evolution = v[tr[1] as number] as number;
  SCRATCH.fuelEffectMsPerKg = v[tr[2] as number] as number;
  SCRATCH.freshOffset = v[ty[FRESH] as number] as number;
  for (let k = 0; k < CURVE_SCRATCH.length; k++) CURVE_SCRATCH[k] = v[ty[CURVE + k] as number] as number;
  SCRATCH.lossScale = v[ty[LOSS_SCALE] as number] as number;
  WARMUP_SCRATCH[0] = v[ty[WARMUP1] as number] as number;
  WARMUP_SCRATCH[1] = v[ty[WARMUP2] as number] as number;
  return statePartMs(SCRATCH, p.state);
}

/** Every point's state part at the table's values. */
const partsAt = (p: Prepared): Float64Array => Float64Array.from(p.points, (pt) => partAt(pt, p.values));

/** The reference laps' state parts of one lap, kept ascending while filled (a scratch buffer: filled and read within `signedOf` only). */
const REF_SCRATCH: number[] = [];

/**
 * The lap's ε less its change in state since the state its reference stands for, given every point's state part: the
 * reference parts' `REFERENCE_QUANTILE` quantile by F6's rule (ascending, linear between the order statistics), sorted
 * by insertion into a scratch buffer (at most F6's five reference laps).
 */
function signedOf(l: PreparedLap, reference: readonly number[], parts: ArrayLike<number>): number {
  const ref = REF_SCRATCH;
  const n = l.count;
  for (let k = 0; k < n; k++) {
    const x = parts[reference[l.from + k] as number] as number;
    let i = k;
    while (i > 0 && (ref[i - 1] as number) > x) {
      ref[i] = ref[i - 1] as number;
      i--;
    }
    ref[i] = x;
  }
  const pos = (n - 1) * REFERENCE_QUANTILE;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, n - 1);
  const q = (ref[lo] as number) + ((ref[hi] as number) - (ref[lo] as number)) * (pos - lo);
  return l.eps - ((parts[l.own] as number) - q);
}

/** Each lap's ε after the state's change at the table's values, signed (in `p.laps` order). */
const signedAt = (p: Prepared, parts: ArrayLike<number> = partsAt(p)): number[] => p.laps.map((l) => signedOf(l, p.reference, parts));

/** The laps' ε after the state's change at the table's values, those > 0 only (Q3: dropped, never clamped). */
export const epsilonsAt = (p: Prepared): number[] => signedAt(p).filter((x) => x > 0);

/** The sufficient statistics of the laps' ε > 0 (Q3): their number, sum and sum of logs. */
type Stats = { n: number; sum: number; sumLog: number };

/** One value's moved fits: its table index, its secant's two points (shifts from its value) and the fit at each. */
export type MovedFit = { index: number; from: number; to: number; atFrom: GammaFit | undefined; atTo: GammaFit | undefined };

/**
 * The gamma fit of the laps' ε (> 0 only, Q3) at the table's values and, per value of the table, the fits with that one
 * value moved to its secant's two points (math §8.1, R18; the one helper's `secantPoints`: ± its own spread, one-sided
 * where a side leaves its declared range, shrunk where both do), so a statistic's sensitivity to it is the secant of the
 * fit itself (ruling Q5: secant sensitivities; simulator switch IM). Only the points that read the value are re-evaluated,
 * only the laps resting on a point whose state part moved are recomputed, and each moved fit is the unmoved laps'
 * statistics with those laps' changes; a value no lap moves gives none (its sensitivity is 0).
 */
export function fitsOf(p: Prepared): { fit: GammaFit | undefined; moved: MovedFit[] } {
  const parts = partsAt(p);
  const signed = signedAt(p, parts);
  const base: Stats = { n: 0, sum: 0, sumLog: 0 };
  for (const x of signed) {
    if (!(x > 0)) continue;
    base.n += 1;
    base.sum += x;
    base.sumLog += Math.log(x);
  }
  const fit = gammaFitOf(base.n, base.sum, base.sumLog);
  if (fit === undefined) return { fit, moved: [] };
  // per value the points reading it (points of one track and tyre read the same values: their index lists are one
  // array, `prepare`); per point the laps resting on it
  const byValues = new Map<readonly number[], Map<readonly number[], number[]>>();
  p.points.forEach((pt, i) => {
    let m = byValues.get(pt.track);
    if (m === undefined) byValues.set(pt.track, (m = new Map()));
    let list = m.get(pt.tyre);
    if (list === undefined) m.set(pt.tyre, (list = []));
    list.push(i);
  });
  const readers = new Map<number, number[]>();
  for (const [track, m] of byValues) {
    for (const [tyre, points] of m) {
      for (const j of new Set([...track, ...tyre])) {
        const list = readers.get(j);
        if (list === undefined) readers.set(j, [...points]);
        else for (const i of points) list.push(i);
      }
    }
  }
  // a lap's points are distinct lap records' (its own and its reference laps', `epsilonsOf`), so distinct points
  const lapsOf: number[][] = p.points.map(() => []);
  p.laps.forEach((l, i) => {
    (lapsOf[l.own] as number[]).push(i);
    for (let k = l.from; k < l.from + l.count; k++) (lapsOf[p.reference[k] as number] as number[]).push(i);
  });
  const v = p.values;
  const moved = Float64Array.from(parts);
  const stamp = new Int32Array(p.laps.length).fill(-1);
  let round = 0;
  /** The fit with value `j` at `to` (null: no point's part moved); `moved` holds the moved parts while the laps are recomputed, then the base again. */
  const fitAtValue = (j: number, to: number, points: readonly number[]): GammaFit | undefined | null => {
    const x = v[j] as number;
    v[j] = to;
    const changed: number[] = [];
    for (const pt of points) {
      const part = partAt(p.points[pt] as Point, v);
      if (part !== parts[pt]) {
        moved[pt] = part;
        changed.push(pt);
      }
    }
    v[j] = x;
    if (changed.length === 0) return null;
    round += 1;
    let dn = 0;
    let dSum = 0;
    let dLog = 0;
    for (const pt of changed) {
      for (const i of lapsOf[pt] as number[]) {
        if (stamp[i] === round) continue;
        stamp[i] = round;
        const before = signed[i] as number;
        const after = signedOf(p.laps[i] as PreparedLap, p.reference, moved);
        if (before > 0 && after > 0) {
          dSum += after - before;
          dLog += Math.log(after / before);
        } else if (before > 0) {
          dn -= 1;
          dSum -= before;
          dLog -= Math.log(before);
        } else if (after > 0) {
          dn += 1;
          dSum += after;
          dLog += Math.log(after);
        }
      }
    }
    for (const pt of changed) moved[pt] = parts[pt] as number;
    return gammaFitOf(base.n + dn, base.sum + dSum, base.sumLog + dLog);
  };
  const out: MovedFit[] = [];
  for (const [j, points] of readers) {
    const x = v[j] as number;
    const [from, to] = secantPoints(x, p.owns[j] as number, rangeOf(p.keys[j] as EntryKey));
    const atFrom = from === 0 ? null : fitAtValue(j, x + from, points);
    const atTo = to === 0 ? null : fitAtValue(j, x + to, points);
    if (atFrom === null && atTo === null) continue;
    out.push({ index: j, from, to, atFrom: atFrom === null ? fit : atFrom, atTo: atTo === null ? fit : atTo });
  }
  return { fit, moved: out };
}
