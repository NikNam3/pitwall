// What `imperfection` measures in one session (race model Plan 2 E18; math §2.7; design §11; supervisor rulings Q2–Q5;
// C26, C39, C43, C62c): per driver role the laps' ε, each the signed sum of the lap's own mini-sector losses against
// the driver's own reference (F6, the one detector: `mistakes`), with the lap's state and the state of each clean lap
// the reference rests on (F6's `isCleanLap`), so `observe` can subtract the lap formula's change in state (Q5). A lap
// gives an ε only when F6 measured every one of its mini-sectors as `own` and none of them big (Q2, Q4): a neutralised,
// traffic, contact or excluded mini-sector, a mini-sector without a reference or a big loss leaves the lap out; so does
// a lap `dryLaps` does not call dry (round-2 ruling Q4: no weather effect counted as imperfection; R19). Its sign is kept
// here: whether it is > 0 is decided after the state's change is subtracted (Q3). A lap belongs to the driver role whose
// frames hold every one of its mini-sectors (the slice's role frames, C26, C39); a lap split between roles
// gives none. A lap whose state, or one of whose reference laps' state, realism hid gives none (C8: skipped, never read
// around). Only practice and race teach these entries (`teaches`); another session names its profiles with no data.
import {
  ActualCompound,
  actualCompoundFromCode,
  addLaps,
  emptyCurrentLaps,
  MINI_SECTORS,
  type Association,
  type LapRecord,
  type MiniSectorLoss,
  type MistakesOutput,
  type Ms,
  type ProfileId,
  type RaceLength,
  type SessionRef,
} from '@pitwall/domain';
import type { DeepReadonly, MembershipSource, SessionSlice } from '@pitwall/engine/readers';
import { namedProfiles } from '../incident-rates/counts.ts';
import { DRIVER_DEFAULTS } from '../incident-rates/pooling.ts';
import { REFERENCE_LAPS } from '../mistakes/fold.ts';
import { isCleanLap } from '../mistakes/index.ts';
import { progressLapsIndex } from '../shared/lap-formula/index.ts';
import { dryLaps } from '../shared/slices/dry.ts';

/** A lap's state as the lap formula's state part reads it (`statePartMs`): session progress, fuel, set age, wear. */
export type LapStateOf = { progressLaps: number; fuelKg: number; setAgeLaps: number; wearPct: number };

/** One lap's ε before the state is subtracted: its own losses' sum, its state and tyre profile, and each of F6's reference laps' state and tyre profile. */
export type LapEpsilon = { eps: number; state: LapStateOf; tyre: ProfileId | null; reference: readonly { state: LapStateOf; tyre: ProfileId | null }[] };

/** One session's laps per profile its roles name (none: named, no data), with its age weight, track and setting. */
export type SessionEpsilons = {
  ref: SessionRef;
  /** The session's round (its slice's, C62): sessions of one round share their round level. */
  round: string;
  weight: number;
  track: ProfileId;
  raceLength: RaceLength | 'unknown';
  race: boolean;
  byProfile: Readonly<Record<ProfileId, readonly LapEpsilon[]>>;
};

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the tyre role's key (C62c). */
const CODE_OF: ReadonlyMap<string, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

const tyreOf = (association: DeepReadonly<Association>, lap: DeepReadonly<LapRecord>): ProfileId | null => {
  const code = CODE_OF.get(lap.actualCompound);
  if (code === undefined) return null;
  return (Object.hasOwn(association.tyre, code) ? association.tyre[code] : null) ?? null;
};

/** The mean of a lap's four corners' wear at its start; undefined where one is unknown. */
const wearOf = (lap: DeepReadonly<LapRecord>): number | undefined => {
  const w = lap.wearAtStartPct;
  if (!w.fl.known || !w.fr.known || !w.rl.known || !w.rr.known) return undefined;
  return (w.fl.value + w.fr.value + w.rl.value + w.rr.value) / 4;
};

/** A lap's state at its start (the lap formula's state, R48: progress at the lap's start); undefined where realism hid a part (C8). */
function stateOf(lap: DeepReadonly<LapRecord>, progressAt: (at: Ms) => number): LapStateOf | undefined {
  const wear = wearOf(lap);
  if (!lap.fuelAtStartKg.known || wear === undefined) return undefined;
  return { progressLaps: progressAt(lap.completedAt - lap.lapTimeMs), fuelKg: lap.fuelAtStartKg.value, setAgeLaps: lap.tyreAgeAtStart, wearPct: wear };
}

/** A car's stretch of one driver role: its frames `[from, to)` and the profile the role names (null: none). */
type Stretch = { from: number; to: number; profile: ProfileId | null };

/** Per car its role stretches in frame order, from the slice's role frames (an unassigned human role: driver defaults, C62c). */
function stretchesOf(slice: DeepReadonly<SessionSlice>): Map<number, Stretch[]> {
  const out = new Map<number, Stretch[]>();
  for (const r of slice.roleFrames) {
    const car = r.car as number;
    const list = [
      ...r.ai.map((x) => ({ from: x.from as number, to: x.to ?? Number.POSITIVE_INFINITY, profile: slice.association.aiDriver[car] ?? null })),
      ...r.human.map((x) => ({ from: x.from as number, to: x.to ?? Number.POSITIVE_INFINITY, profile: slice.association.humanDriver[car] ?? DRIVER_DEFAULTS })),
    ].sort((a, b) => a.from - b.from);
    out.set(car, list);
  }
  return out;
}

/**
 * The profile of the role that drove every mini-sector of a lap: each loss describes its end crossing's frame, so it
 * belongs to the role holding the frame before it (C26); the frames are in order, so the first's and the last's lying in
 * one stretch puts every one in it. Undefined where none did.
 */
function profileOf(firstFrame: number, lastFrame: number, stretches: readonly Stretch[]): ProfileId | undefined {
  const first = firstFrame - 1;
  const last = lastFrame - 1;
  const s = stretches.find((x) => x.from <= first && first < x.to);
  if (s === undefined || s.profile === null || !(last < s.to)) return undefined;
  return s.profile;
}

/** The last index in ascending `xs` whose value is < `x`, or −1. */
function lastBelow(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((xs[mid] as number) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * The one statistic of F6's output over a slice (C43): what `measure` takes from F6's fold over the slice and what the
 * live statistic takes from `mistakes`' output.
 */
export function epsilonsOf(out: DeepReadonly<MistakesOutput>, slice: DeepReadonly<SessionSlice>): SessionEpsilons {
  const byProfile: Record<ProfileId, LapEpsilon[]> = Object.fromEntries(namedProfiles(slice).map((p) => [p, []]));
  const result: SessionEpsilons = { ref: slice.ref, round: slice.round, weight: 1, track: slice.association.track, raceLength: slice.settings.raceLength, race: slice.kind === 'race', byProfile };
  if (slice.kind !== 'race' && slice.kind !== 'practice') return result;
  const roles = stretchesOf(slice);
  const raw = slice.projection.laps as readonly LapRecord[];
  // session progress (R48), built once per pass; the laps' dryness through one `dryLaps` pass over the candidates
  // (round-2 ruling Q4, round-3 ruling Q1: one dry rule, C43; R19)
  const progressAt = progressLapsIndex(raw);
  const candidates: { lap: DeepReadonly<LapRecord>; list: LapEpsilon[]; entry: LapEpsilon }[] = [];
  // per car its current lap records by lap number (the domain's rule, C25)
  const byCar = addLaps(emptyCurrentLaps(), raw) as readonly (Readonly<Record<number, DeepReadonly<LapRecord>>> | undefined)[];
  out.byCar.forEach((entries, carIndex) => {
    const records = byCar[carIndex];
    const stretches = roles.get(carIndex);
    if (records === undefined || stretches === undefined || entries.length === 0) return;
    // per lap number its state (null: realism hid a part) and tyre profile, computed once
    const states: (LapStateOf | null)[] = [];
    const stateAt = (n: number): LapStateOf | null => {
      const known = states[n];
      if (known !== undefined) return known;
      const r = records[n];
      const s = r === undefined ? null : (stateOf(r, progressAt) ?? null);
      states[n] = s;
      return s;
    };
    const tyres: (ProfileId | null)[] = [];
    const tyreAt = (n: number): ProfileId | null => {
      const known = tyres[n];
      if (known !== undefined) return known;
      const s = tyreOf(slice.association, records[n] as DeepReadonly<LapRecord>);
      tyres[n] = s;
      return s;
    };
    // the car's clean lap numbers, ascending: F6's reference laps (F6's `isCleanLap`, C43)
    const clean: number[] = [];
    for (const r of Object.values(records)) if (isCleanLap(r)) clean.push(r.lapNumber);
    let from = 0;
    while (from < entries.length) {
      // one run of entries of one lap: its own losses' sum when it has every mini-sector, each `own` and none big
      const first = entries[from] as DeepReadonly<MiniSectorLoss>;
      const lapNumber = first.lap;
      let to = from;
      let ownOnly = true;
      let eps = 0;
      let last = first;
      for (; to < entries.length; to++) {
        const e = entries[to] as DeepReadonly<MiniSectorLoss>;
        if (e.lap !== lapNumber) break;
        last = e;
        if (!ownOnly) continue;
        if (e.kind !== 'own' || e.big) ownOnly = false;
        else eps += e.lossMs;
      }
      const count = to - from;
      from = to;
      if (!ownOnly || count !== MINI_SECTORS) continue;
      const lap = records[lapNumber];
      if (lap === undefined) continue;
      const profile = profileOf(first.frame, last.frame, stretches);
      if (profile === undefined) continue;
      const list = Object.hasOwn(byProfile, profile) ? byProfile[profile] : undefined;
      if (list === undefined) continue;
      const state = stateAt(lapNumber);
      if (state === null) continue;
      // the clean laps before it F6's reference rests on, at most REFERENCE_LAPS, the latest first; a hidden state among
      // them leaves the lap out (C8)
      const reference: { state: LapStateOf; tyre: ProfileId | null }[] = [];
      let hidden = false;
      for (let k = lastBelow(clean, lapNumber); k >= 0 && reference.length < REFERENCE_LAPS; k--) {
        const n = clean[k] as number;
        const s = stateAt(n);
        if (s === null) {
          hidden = true;
          break;
        }
        reference.push({ state: s, tyre: tyreAt(n) });
      }
      if (hidden || reference.length === 0) continue;
      candidates.push({ lap, list, entry: { eps, state, tyre: tyreAt(lapNumber), reference } });
    }
  });
  if (candidates.length === 0) return result;
  const dry = dryLaps(
    candidates.map((c) => c.lap),
    slice.projection.weather,
    { history: slice.projection } as unknown as MembershipSource,
  );
  candidates.forEach((c, i) => {
    if (dry[i] === true) c.list.push(c.entry);
  });
  return result;
}
