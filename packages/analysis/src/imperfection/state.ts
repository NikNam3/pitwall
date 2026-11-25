// A lap's ε less the lap formula's change in state since its reference laps (race model Plan 2 E18; supervisor rulings
// Q3, Q5 of round 2, Q1 (c) of round 3; R44, R68, R80; C3): `statePartMs` at this lap's state with its compound's
// values, against the state its reference stands for. F6's reference time of a mini-sector is the 20 % quantile of its
// times over the car's last clean laps (`REFERENCE_QUANTILE`), so it stands for the 20 % quantile (F6's rule: ascending,
// linear between the order statistics) of those reference laps' state parts, each at its own state with its own
// compound's values. The car, driver, difficulty and race-mode terms are one session's constants and cancel. A lap whose
// ε is then ≤ 0 gives none (dropped, never clamped, Q3); a lap a value is missing for gives none (C3). The values are
// read once per observation into a table by value reference.
import { isPerRaceLength, type EntryKey, type ProfileId, type RaceLength, type ValueRef } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { refOf } from '../incident-rates/pooling.ts';
import { REFERENCE_QUANTILE } from '../mistakes/fold.ts';
import { entryOf } from '../shared/entries/index.ts';
import { LOSS_CURVE_KNOTS_PCT, statePartMs, type LapState, type LossCurveMs } from '../shared/lap-formula/index.ts';
import type { LapEpsilon, LapStateOf, SessionEpsilons } from './epsilon.ts';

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

/** One lap with the table indices of the values its state part reads: the track's three, its tyre's, each reference lap's tyre's. */
type PreparedLap = {
  lap: LapEpsilon;
  lapState: LapState;
  refStates: readonly LapState[];
  track: readonly number[];
  own: readonly number[];
  reference: readonly (readonly number[])[];
  uses: readonly number[];
};

/** A profile's laps whose every value the table holds, and the table: each value's ref and number. */
export type Prepared = { laps: PreparedLap[]; refs: ValueRef[]; values: Float64Array };

/** `profile`'s laps over the sessions of a statistic, and every value they read, read once through `read`; a lap with a value `read` lacks is left out (C3). */
export function prepare(sessions: readonly SessionEpsilons[], profile: ProfileId, read: ReadValue): Prepared {
  const laps: PreparedLap[] = [];
  const refs: ValueRef[] = [];
  const numbers: number[] = [];
  const index = new Map<ValueRef, number>();
  /** The table index of `profile`'s `key`, or −1 where `read` holds none. */
  const indexOf = (p: ProfileId, key: EntryKey): number => {
    const ref = refOf(p, key);
    let i = index.get(ref);
    if (i === undefined) {
      const v = read(p, key);
      if (v !== undefined && v.value.known) {
        i = refs.length;
        refs.push(ref);
        numbers.push(v.value.value);
      } else i = -1;
      index.set(ref, i);
    }
    return i;
  };
  for (const e of sessions) {
    const own = Object.hasOwn(e.byProfile, profile) ? (e.byProfile[profile] as readonly LapEpsilon[]) : [];
    if (own.length === 0) continue;
    const track = TRACK_KEYS.map((k) => indexOf(e.track, keyAt(k, e.raceLength)));
    if (track.includes(-1)) continue;
    const tyres = new Map<ProfileId | null, readonly number[] | null>();
    /** A tyre's value indices; null where its profile is none or a value is missing (C3). */
    const tyre = (p: ProfileId | null): readonly number[] | null => {
      let r = tyres.get(p);
      if (r === undefined) {
        const is = p === null ? null : TYRE_KEYS.map((k) => indexOf(p, keyAt(k, e.raceLength)));
        r = is === null || is.includes(-1) ? null : is;
        tyres.set(p, r);
      }
      return r;
    };
    const toState = (s: LapStateOf): LapState => ({ ...s, difficulty: null, race: e.race });
    for (const lap of own) {
      const ownTyre = tyre(lap.tyre);
      const reference: (readonly number[])[] = [];
      for (const r of lap.reference) {
        const t = tyre(r.tyre);
        if (t === null) break;
        reference.push(t);
      }
      if (ownTyre === null || reference.length === 0 || reference.length !== lap.reference.length) continue;
      const uses = [...new Set([...track, ...ownTyre, ...reference.flat()])];
      laps.push({ lap, lapState: toState(lap.state), refStates: lap.reference.map((r) => toState(r.state)), track, own: ownTyre, reference, uses });
    }
  }
  return { laps, refs, values: Float64Array.from(numbers) };
}

/** The `q` quantile of `xs` (F6's rule: ascending, linear between the order statistics); sorts `xs` in place. */
function quantileOf(xs: number[], q: number): number {
  xs.sort((a, b) => a - b);
  const pos = (xs.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, xs.length - 1);
  return (xs[lo] as number) + ((xs[hi] as number) - (xs[lo] as number)) * (pos - lo);
}

/** The state part at `state` with the track's values and the tyre's, at the table's values `v`. */
function partAt(track: readonly number[], tyre: readonly number[], state: LapState, v: Float64Array): number {
  const at = (i: number): number => v[tyre[i] as number] as number;
  const curve: LossCurveMs = [at(CURVE), at(CURVE + 1), at(CURVE + 2), at(CURVE + 3), at(CURVE + 4), at(CURVE + 5), at(CURVE + 6)];
  return statePartMs(
    {
      baseMs: v[track[0] as number] as number,
      evolution: v[track[1] as number] as number,
      fuelEffectMsPerKg: v[track[2] as number] as number,
      freshOffset: at(FRESH),
      lossCurveMs: curve,
      lossScale: at(LOSS_SCALE),
      warmupMs: [at(WARMUP1), at(WARMUP2)],
    },
    state,
  );
}

/** The lap's change in state since the state its reference stands for, at the table's values `v`. */
function changeOf(l: PreparedLap, v: Float64Array): number {
  const own = partAt(l.track, l.own, l.lapState, v);
  const parts = l.refStates.map((s, i) => partAt(l.track, l.reference[i] as readonly number[], s, v));
  return own - quantileOf(parts, REFERENCE_QUANTILE);
}

/** Each lap's ε after the state's change at the table's values, signed (in `p.laps` order). */
const signedAt = (p: Prepared): number[] => p.laps.map((l) => l.lap.eps - changeOf(l, p.values));

/** Those > 0 only (Q3: dropped, never clamped). */
const positive = (signed: readonly number[]): number[] => signed.filter((x) => x > 0);

/** The laps' ε after the state's change at the table's values, those > 0 only (Q3). */
export const epsilonsAt = (p: Prepared): number[] => positive(signedAt(p));

/**
 * Per value of the table the laps' ε (> 0 only, Q3) with that one value moved up and down by its secant step
 * (1e-5 · max(1, |x|)), so a statistic's sensitivity to it is the central secant of the statistic itself (ruling Q5:
 * secant sensitivities); only the laps that read the value are recomputed.
 */
export function* epsilonsMoved(p: Prepared): Generator<{ index: number; step: number; up: number[]; down: number[] }> {
  const signed = signedAt(p);
  const readers = new Map<number, number[]>();
  p.laps.forEach((l, i) => {
    for (const j of l.uses) {
      let list = readers.get(j);
      if (list === undefined) readers.set(j, (list = []));
      list.push(i);
    }
  });
  const v = p.values;
  for (const [j, laps] of readers) {
    const x = v[j] as number;
    const h = 1e-5 * Math.max(1, Math.abs(x));
    const moved = (to: number): number[] => {
      v[j] = to;
      const out = [...signed];
      for (const i of laps) {
        const l = p.laps[i] as PreparedLap;
        out[i] = l.lap.eps - changeOf(l, v);
      }
      v[j] = x;
      return positive(out);
    };
    yield { index: j, step: h, up: moved(x + h), down: moved(x - h) };
  }
}
