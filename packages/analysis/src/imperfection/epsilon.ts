// What `imperfection` measures in one session (race model Plan 2 E18; math §2.7; design §11; supervisor rulings Q2–Q5;
// C26, C39, C43, C62c): per driver role the laps' ε, each the signed sum of the lap's own mini-sector losses against
// the driver's own reference (F6, the one detector: `mistakes`, read as its per-lap summaries, F6SUM), with the lap's state and the state of each clean lap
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
  carDriverSpans,
  emptyCurrentLaps,
  type Association,
  type CarId,
  type LapRecord,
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
import { progressLapsIndexOfCurrent, type LapState } from '../shared/lap-formula/index.ts';
import { dryLaps } from '../shared/slices/dry.ts';

const CAR_DRIVER = carDriverSpans.machine;

/**
 * A lap record's state as the lap formula's state part reads it (`statePartMs`: session progress, fuel, set age, wear;
 * no difficulty term, it cancels within a session) and its tyre profile: one object per lap record, whichever laps it
 * serves (its own, and as a reference lap).
 */
export type LapPoint = { state: LapState; tyre: ProfileId | null };

/**
 * One lap's ε before the state is subtracted: its own losses' sum, its own point, and F6's reference laps as a range of
 * its car's clean laps' points (`clean`, ascending by lap number, one array per car shared by the car's laps): the
 * `count` before index `end`, each known (a lap with a hidden reference state gives none, C8).
 */
export type LapEpsilon = { eps: number; own: LapPoint; clean: readonly (LapPoint | null)[]; end: number; count: number };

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
function stateOf(lap: DeepReadonly<LapRecord>, progressAt: (at: Ms) => number, race: boolean): LapState | undefined {
  const wear = wearOf(lap);
  if (!lap.fuelAtStartKg.known || wear === undefined) return undefined;
  return { progressLaps: progressAt(lap.completedAt - lap.lapTimeMs), fuelKg: lap.fuelAtStartKg.value, setAgeLaps: lap.tyreAgeAtStart, wearPct: wear, difficulty: null, race };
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
 * The slice's membership source for `dryLaps` (C20, C26, C39): its projection's closed spans and, as its situation, the
 * open car-driver spans its role frames carry (a running session's); a stored slice, every span closed, has none. The
 * same as fuel's (`fuel/estimators.ts`, not exported), until B8FIX's shared one in `shared/slices` replaces both.
 */
function membershipSourceOf(slice: DeepReadonly<SessionSlice>): MembershipSource {
  const open: { machine: string; carId: CarId; kind: 'ai' | 'human'; startFrame: number }[] = [];
  for (const r of slice.roleFrames) {
    for (const kind of ['ai', 'human'] as const) {
      for (const x of r[kind]) if (x.to === undefined) open.push({ machine: CAR_DRIVER, carId: r.car, kind, startFrame: x.from });
    }
  }
  const history = slice.projection as unknown as MembershipSource['history'];
  if (open.length === 0) return { history };
  return { history, situation: { byMachine: { [CAR_DRIVER]: open } } } as unknown as MembershipSource;
}

/**
 * The profile of the role that drove every mini-sector of a lap: each loss describes its end crossing's frame, so it
 * belongs to the role holding the frame before it (C26); F6's lap summary holds the lap's first and last such frame, so
 * their lying in one stretch puts every one in it. Undefined where none did.
 */
function profileOf(firstFrame: number, lastFrame: number, stretches: readonly Stretch[]): ProfileId | undefined {
  const first = firstFrame - 1;
  const last = lastFrame - 1;
  for (const s of stretches) {
    if (!(s.from <= first && first < s.to)) continue;
    return s.profile === null || !(last < s.to) ? undefined : s.profile;
  }
  return undefined;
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
  // per car its current lap records by lap number (the domain's rule, C25), and, flattened by car then lap number
  // (`currentLaps`' order), the current laps session progress (R48) is built from, once per pass (F6SUM); the laps'
  // dryness through one `dryLaps` pass over the candidates (round-2 ruling Q4, round-3 ruling Q1: one dry rule, C43; R19)
  const byCar = addLaps(emptyCurrentLaps(), raw) as readonly (Readonly<Record<number, DeepReadonly<LapRecord>>> | undefined)[];
  // with, per car, its clean lap numbers, ascending: F6's reference laps (F6's `isCleanLap`, C43)
  const current: DeepReadonly<LapRecord>[] = [];
  const cleanOf: number[][] = [];
  byCar.forEach((records, car) => {
    if (records === undefined) return;
    const clean: number[] = [];
    for (const r of Object.values(records)) {
      current.push(r);
      if (isCleanLap(r)) clean.push(r.lapNumber);
    }
    cleanOf[car] = clean;
  });
  const progressAt = progressLapsIndexOfCurrent(current);
  // each named profile's list, by profile
  const listOf = new Map<ProfileId, LapEpsilon[]>(Object.entries(byProfile));
  // the candidates: each lap, the list it joins and its entry, in three parallel lists
  const candidateLaps: DeepReadonly<LapRecord>[] = [];
  const candidateLists: LapEpsilon[][] = [];
  const candidateEntries: LapEpsilon[] = [];
  out.lapSummaries.forEach((summaries, carIndex) => {
    const records = byCar[carIndex];
    const stretches = roles.get(carIndex);
    const clean = cleanOf[carIndex];
    if (records === undefined || stretches === undefined || clean === undefined || summaries.length === 0) return;
    // per lap number its point (null: realism hid a part of its state, C8), one object for every lap it serves
    const points: (LapPoint | null)[] = [];
    const pointAt = (n: number): LapPoint | null => {
      const known = points[n];
      if (known !== undefined) return known;
      const r = records[n];
      const s = r === undefined ? undefined : stateOf(r, progressAt, result.race);
      const p = s === undefined ? null : { state: s, tyre: tyreOf(slice.association, r as DeepReadonly<LapRecord>) };
      points[n] = p;
      return p;
    };
    // the clean laps' points, filled as laps reach back to them (index aligned with `clean`)
    const cleanPoints: (LapPoint | null)[] = [];
    for (const sum of summaries) {
      // F6's lap summary (F6SUM, C43): every mini-sector measured, each `own` and none big, and their losses' sum
      if (!sum.allOwn) continue;
      const lapNumber = sum.lap;
      const lap = records[lapNumber];
      if (lap === undefined) continue;
      const profile = profileOf(sum.firstFrame, sum.lastFrame, stretches);
      if (profile === undefined) continue;
      const list = listOf.get(profile);
      if (list === undefined) continue;
      const own = pointAt(lapNumber);
      if (own === null) continue;
      // the clean laps before it F6's reference rests on, at most REFERENCE_LAPS; a hidden state among them leaves the
      // lap out (C8)
      const end = lastBelow(clean, lapNumber) + 1;
      const count = Math.min(REFERENCE_LAPS, end);
      if (count === 0) continue;
      let hidden = false;
      for (let k = end - count; k < end; k++) {
        let p = cleanPoints[k];
        if (p === undefined) cleanPoints[k] = p = pointAt(clean[k] as number);
        if (p === null) hidden = true;
      }
      if (hidden) continue;
      candidateLaps.push(lap);
      candidateLists.push(list);
      candidateEntries.push({ eps: sum.ownLossMs, own, clean: cleanPoints, end, count });
    }
  });
  if (candidateLaps.length === 0) return result;
  const dry = dryLaps(candidateLaps, slice.projection.weather, membershipSourceOf(slice));
  for (let i = 0; i < candidateLaps.length; i++) if (dry[i] === true) (candidateLists[i] as LapEpsilon[]).push(candidateEntries[i] as LapEpsilon);
  return result;
}
