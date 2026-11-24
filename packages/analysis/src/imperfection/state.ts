// A lap's ε less the lap formula's change in state since its reference laps (race model Plan 2 E18; supervisor rulings
// Q3, Q5 of round 2, Q1 of the implement phase; R44, R68; C3): `statePartMs` at this lap's state with its compound's
// values, against `statePartMs` at the mean state of its reference laps with their compounds' values averaged (the
// reference stands for the mean state of its reference laps). The car, driver, difficulty and race-mode terms are one
// session's constants and cancel. A lap whose ε is then ≤ 0 gives none (dropped, never clamped, Q3); a lap a value is
// missing for gives none (C3). The values are read once per observation into a table by value reference.
import { isPerRaceLength, type EntryKey, type ProfileId, type RaceLength, type ValueRef } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { refOf } from '../incident-rates/pooling.ts';
import { entryOf } from '../shared/entries/index.ts';
import { statePartMs, type LapState } from '../shared/lap-formula/index.ts';
import type { LapEpsilon, SessionEpsilons } from './epsilon.ts';

/** The state part's values (`statePartMs`): the track's T, evolution and fuel effect, the compound's fresh offset, loss per % and warm-up. */
const TRACK_KEYS = ['session-levels.base', 'track-evolution.evolution', 'track-evolution.fuelEffect'] as const;
const TYRE_KEYS = ['tyre-pace.freshOffset', 'tyre-pace.lossPerPct', 'tyre-warmup.lap1', 'tyre-warmup.lap2'] as const;

/** The values it subtracts beyond its reads (R44): T (`session-levels`) and the warm-up (`tyre-warmup`). */
export const STATE_SUBTRACTS: readonly EntryKey[] = [TRACK_KEYS[0], TYRE_KEYS[2], TYRE_KEYS[3]];

/** The key a session at setting `rl` reads (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const keyAt = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** One lap with the table indices of the values its state part reads: the track's three, its tyre's four, each reference tyre's four. */
type PreparedLap = { lap: LapEpsilon; lapState: LapState; refState: LapState; track: readonly number[]; own: readonly number[]; reference: readonly (readonly number[])[]; uses: readonly number[] };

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
    const tyres = new Map<ProfileId | null, number[]>();
    const tyre = (p: ProfileId | null): number[] => {
      let r = tyres.get(p);
      if (r === undefined) {
        r = p === null ? [-1] : TYRE_KEYS.map((k) => indexOf(p, keyAt(k, e.raceLength)));
        tyres.set(p, r);
      }
      return r;
    };
    const trackHeld = !track.includes(-1);
    // the values a lap reads, by its tyre and its reference tyres (one list per combination)
    const usesBy = new Map<string, number[] | null>();
    for (const lap of own) {
      if (!trackHeld) continue;
      const key = `${lap.tyre ?? ''}>${lap.reference.tyres.join(',')}`;
      let uses = usesBy.get(key);
      if (uses === undefined) {
        const all = [...track, ...tyre(lap.tyre), ...lap.reference.tyres.flatMap(tyre)];
        uses = lap.reference.tyres.length === 0 || all.includes(-1) ? null : [...new Set(all)];
        usesBy.set(key, uses);
      }
      if (uses === null) continue;
      laps.push({ lap, lapState: { ...lap.state, difficulty: null, race: e.race }, refState: { ...lap.reference.state, difficulty: null, race: e.race }, track, own: tyre(lap.tyre), reference: lap.reference.tyres.map(tyre), uses });
    }
  }
  return { laps, refs, values: Float64Array.from(numbers) };
}

/** The lap's change in state since its reference laps at the table's values `v`. */
function changeOf(l: PreparedLap, v: Float64Array): number {
  const [b, ev, f] = l.track as [number, number, number];
  const [o0, o1, o2, o3] = l.own as [number, number, number, number];
  let fresh = 0;
  let loss = 0;
  let w1 = 0;
  let w2 = 0;
  for (const r of l.reference) {
    fresh += v[r[0] as number] as number;
    loss += v[r[1] as number] as number;
    w1 += v[r[2] as number] as number;
    w2 += v[r[3] as number] as number;
  }
  const n = l.reference.length;
  const track = { baseMs: v[b] as number, evolution: v[ev] as number, fuelEffectMsPerKg: v[f] as number };
  const at = statePartMs({ ...track, freshOffset: v[o0] as number, lossPerPctMs: v[o1] as number, warmupMs: [v[o2] as number, v[o3] as number] }, l.lapState);
  const ref = statePartMs({ ...track, freshOffset: fresh / n, lossPerPctMs: loss / n, warmupMs: [w1 / n, w2 / n] }, l.refState);
  return at - ref;
}

/** The laps' ε after the state's change at the table's values, those > 0 only (Q3), each with its lap. */
export function epsilonsAt(p: Prepared): { xs: number[]; laps: PreparedLap[] } {
  const xs: number[] = [];
  const laps: PreparedLap[] = [];
  for (const l of p.laps) {
    const eps = l.lap.eps - changeOf(l, p.values);
    if (eps > 0) {
      xs.push(eps);
      laps.push(l);
    }
  }
  return { xs, laps };
}

/**
 * Per value of the table, each kept lap's ε's secant in it (central, step 1e-5 · max(1, |x|); the change in state is
 * affine in each one value, so the secant is its slope): only the laps that read it, by value index.
 */
export function epsilonSecants(p: Prepared, laps: readonly PreparedLap[]): Map<number, { lap: number; d: number }[]> {
  const out = new Map<number, { lap: number; d: number }[]>();
  const v = p.values;
  laps.forEach((l, i) => {
    for (const j of l.uses) {
      const x = v[j] as number;
      const h = 1e-5 * Math.max(1, Math.abs(x));
      v[j] = x + h;
      const up = changeOf(l, v);
      v[j] = x - h;
      const down = changeOf(l, v);
      v[j] = x;
      const d = -(up - down) / (2 * h);
      if (d === 0) continue;
      let list = out.get(j);
      if (list === undefined) out.set(j, (list = []));
      list.push({ lap: i, d });
    }
  });
  return out;
}
