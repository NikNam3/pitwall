// What `imperfection` measures in one session (race model Plan 2 E18; math §2.7; design §11; supervisor rulings Q2–Q5;
// C26, C39, C43, C62c): per driver role the laps' ε, each the signed sum of the lap's own mini-sector losses against
// the driver's own reference (F6, the one detector: `mistakes`), with the lap's state and the mean state of the clean
// laps the reference rests on, so `observe` can subtract the lap formula's change in state (Q5). A lap gives an ε only
// when F6 measured every one of its mini-sectors as `own` and none of them big (Q2, Q4): a neutralised, traffic,
// contact or excluded mini-sector, a mini-sector without a reference or a big loss leaves the lap out. Its sign is kept
// here: whether it is > 0 is decided after the state's change is subtracted (Q3). A lap belongs to the driver role whose
// frames hold every one of its mini-sectors (the slice's role frames, C26, C39); a lap split between roles
// gives none. A lap whose state, or one of whose reference laps' state, realism hid gives none (C8: skipped, never read
// around). Only practice and race teach these entries (`teaches`); another session names its profiles with no data.
import {
  ActualCompound,
  actualCompoundFromCode,
  currentLaps,
  MINI_SECTORS,
  type Association,
  type LapRecord,
  type MiniSectorLoss,
  type MistakesOutput,
  type ProfileId,
  type RaceLength,
  type SessionRef,
} from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { namedProfiles } from '../incident-rates/counts.ts';
import { DRIVER_DEFAULTS } from '../incident-rates/pooling.ts';
import { touchesNeutralisation } from '../lap-classes/index.ts';
import { REFERENCE_LAPS } from '../mistakes/fold.ts';
import { progressLapsAt } from '../shared/lap-formula/index.ts';

/** A lap's state as the lap formula's state part reads it (`statePartMs`): session progress, fuel, set age, wear. */
export type LapStateOf = { progressLaps: number; fuelKg: number; setAgeLaps: number; wearPct: number };

/** One lap's ε before the state is subtracted: its own losses' sum, its state and tyre profile, its reference laps' mean state and their tyre profiles. */
export type LapEpsilon = { eps: number; state: LapStateOf; tyre: ProfileId | null; reference: { state: LapStateOf; tyres: (ProfileId | null)[] } };

/** One session's laps per profile its roles name (none: named, no data), with its age weight, track and setting. */
export type SessionEpsilons = {
  ref: SessionRef;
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

/**
 * The clean laps F6's reference rests on (`mistakes`: valid, no in or out lap, no time under an SC or VSC, not lap 1);
 * the same rule as F6's fold, so the reference laps whose state the ε is measured against are F6's.
 */
const isClean = (lap: DeepReadonly<LapRecord>): boolean => lap.lapNumber > 1 && lap.valid.lap && !lap.inLap && !lap.outLap && !touchesNeutralisation(lap);

/** The mean of a lap's four corners' wear at its start; undefined where one is unknown. */
const wearOf = (lap: DeepReadonly<LapRecord>): number | undefined => {
  const w = lap.wearAtStartPct;
  if (!w.fl.known || !w.fr.known || !w.rl.known || !w.rr.known) return undefined;
  return (w.fl.value + w.fr.value + w.rl.value + w.rr.value) / 4;
};

/** A lap's state at its start (the lap formula's state, R48: progress at the lap's start); undefined where realism hid a part (C8). */
function stateOf(lap: DeepReadonly<LapRecord>, laps: readonly DeepReadonly<LapRecord>[]): LapStateOf | undefined {
  const wear = wearOf(lap);
  if (!lap.fuelAtStartKg.known || wear === undefined) return undefined;
  return { progressLaps: progressLapsAt(laps, lap.completedAt - lap.lapTimeMs), fuelKg: lap.fuelAtStartKg.value, setAgeLaps: lap.tyreAgeAtStart, wearPct: wear };
}

const meanState = (states: readonly LapStateOf[]): LapStateOf => {
  const n = states.length;
  const sum = (f: (s: LapStateOf) => number): number => states.reduce((a, s) => a + f(s), 0) / n;
  return { progressLaps: sum((s) => s.progressLaps), fuelKg: sum((s) => s.fuelKg), setAgeLaps: sum((s) => s.setAgeLaps), wearPct: sum((s) => s.wearPct) };
};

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
 * The lap's own losses' sum and its profile, when it has every mini-sector, each measured `own` and none big, and one
 * role drove them all: each loss describes its end crossing's frame, so it belongs to the role holding the frame before
 * it (C26); the frames are in order, so the first's and the last's lying in one stretch puts every one in it.
 */
function lapLoss(entries: readonly DeepReadonly<MiniSectorLoss>[], from: number, to: number, stretches: readonly Stretch[]): { eps: number; profile: ProfileId } | undefined {
  if (to - from !== MINI_SECTORS) return undefined;
  let eps = 0;
  for (let i = from; i < to; i++) {
    const e = entries[i] as DeepReadonly<MiniSectorLoss>;
    if (e.kind !== 'own' || e.big) return undefined;
    eps += e.lossMs;
  }
  const first = (entries[from] as DeepReadonly<MiniSectorLoss>).frame - 1;
  const last = (entries[to - 1] as DeepReadonly<MiniSectorLoss>).frame - 1;
  const s = stretches.find((x) => x.from <= first && first < x.to);
  if (s === undefined || s.profile === null || !(last < s.to)) return undefined;
  return { eps, profile: s.profile };
}

/**
 * The one statistic of F6's output over a slice (C43): what `measure` takes from F6's fold over the slice and what the
 * live statistic takes from `mistakes`' output.
 */
export function epsilonsOf(out: DeepReadonly<MistakesOutput>, slice: DeepReadonly<SessionSlice>): SessionEpsilons {
  const byProfile: Record<ProfileId, LapEpsilon[]> = Object.fromEntries(namedProfiles(slice).map((p) => [p, []]));
  const result: SessionEpsilons = { ref: slice.ref, weight: 1, track: slice.association.track, raceLength: slice.settings.raceLength, race: slice.kind === 'race', byProfile };
  if (slice.kind !== 'race' && slice.kind !== 'practice') return result;
  const roles = stretchesOf(slice);
  const laps = currentLaps(slice.projection.laps as readonly LapRecord[]) as readonly DeepReadonly<LapRecord>[];
  // per car its current lap records by lap number
  const byCar: DeepReadonly<LapRecord>[][] = [];
  for (const l of laps) (byCar[l.carId] ??= [])[l.lapNumber] = l;
  out.byCar.forEach((entries, carIndex) => {
    const records = byCar[carIndex];
    const stretches = roles.get(carIndex);
    if (records === undefined || stretches === undefined || entries.length === 0) return;
    // per lap number its state (null: realism hid a part), computed once
    const states: (LapStateOf | null)[] = [];
    const stateAt = (n: number): LapStateOf | null => {
      const known = states[n];
      if (known !== undefined) return known;
      const r = records[n];
      const s = r === undefined ? null : (stateOf(r, laps) ?? null);
      states[n] = s;
      return s;
    };
    let from = 0;
    while (from < entries.length) {
      const lapNumber = (entries[from] as DeepReadonly<MiniSectorLoss>).lap;
      let to = from;
      while (to < entries.length && (entries[to] as DeepReadonly<MiniSectorLoss>).lap === lapNumber) to++;
      const loss = lapLoss(entries, from, to, stretches);
      from = to;
      const lap = records[lapNumber];
      if (loss === undefined || lap === undefined) continue;
      const list = Object.hasOwn(byProfile, loss.profile) ? byProfile[loss.profile] : undefined;
      if (list === undefined) continue;
      const state = stateAt(lapNumber);
      if (state === null) continue;
      // the clean laps before it F6's reference rests on, at most REFERENCE_LAPS, the latest first
      const refStates: LapStateOf[] = [];
      const tyres: (ProfileId | null)[] = [];
      let hidden = false;
      for (let n = lapNumber - 1; n >= 1 && refStates.length < REFERENCE_LAPS; n--) {
        const r = records[n];
        if (r === undefined || !isClean(r)) continue;
        const s = stateAt(n);
        if (s === null) {
          hidden = true;
          break;
        }
        refStates.push(s);
        tyres.push(tyreOf(slice.association, r));
      }
      if (hidden || refStates.length === 0) continue;
      list.push({ eps: loss.eps, state, tyre: tyreOf(slice.association, lap), reference: { state: meanState(refStates), tyres } });
    }
  });
  return result;
}
