// Shared by `car-pace`'s estimator, refinement and budget tests (race model Plan 2 E7; math §2.1, §5.2, §6.1; design §8;
// R42, R46, R49, R58, R60; C8, C26, C62a): push sessions (practice, qualifying) of the ten teams' AI cars (and My Team's
// car 41, `car:104`, outside the reference set) whose laps follow the one lap formula (`lapFormulaMs`) at planted car
// offsets, each AI driver at its declared default `β_guess · (rating.pace − r_ref)` (R60), a field level per session,
// per-team compounds and fuel loads; the draws `checkEstimator` recovers; the values a run snapshot holds.
//
// The planted numbers are this file's own; research numbers appear only as declared defaults (β_guess) read from the
// catalogue, never as a test's correct output.
import { carId, known, weekendPhaseSpans, type Association, type EntryKey, type LapRecord, type ProfileId, type ProfileValue, type SessionKind, type SessionUid, type Span } from '@pitwall/domain';
import type { BasisContext, DeepReadonly, ProfileValues, Rng, SessionSlice, StoredSession } from '@pitwall/engine/readers';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { ALL_ENTRIES, F1_25_TEAMS, lapFormulaMs, type LossCurveMs } from '../../src/index.ts';
import {
  CODE,
  curveOf,
  curveValues,
  declaredValues,
  lapNoiseValues,
  merged,
  normal,
  OFFSET,
  offsetValues,
  scaleValues,
  session,
  SOFT_ALLOCATION,
  stintOf,
  TRACKS,
  tyreSet,
  TYRES,
  type Code,
  type LapSpec,
  type Seat,
} from '../tyre-pace/support.ts';

export { CTX, docParents, merged, normal, statistics } from '../tyre-pace/support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const ID = 'car-pace.offset';
export const KEY = 'car-pace.offset';
export const TAU_BETWEEN = 'car-pace.offset.tauBetween';
export const CAR_POPULATION = 'car:population';
/** The estimator ids of `tyre-pace` (`tyre-pace.*`: the row's reads) and E4's block (not on the base: its values planted). */
// R84: the lap noise is the field's × the driver role's factor (tyre-pace's two noise estimators)
export const TYRE_PACE_IDS = ['tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.field-lap-noise', 'tyre-pace.driver-lap-noise', 'tyre-pace.loss-scale'] as const;
export const FUEL_EVOLUTION_ID = 'track-evolution.fuel-evolution';

/** The live tags of `car-pace`'s refined calculator (the estimator table's row). */
export const LIVE = ['laps'] as const;

/** The reference set of `car-sum-0`: the ten teams of F1 25 (`car:0` … `car:9`). */
export const TEAMS: readonly ProfileId[] = F1_25_TEAMS.members;
/** My Team's car (team 104, car 41): outside the reference set (Review focus 3). */
export const MY_TEAM: ProfileId = 'car:104';

/** A value's number (its `known` value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

// ---------------------------------------------------------------------------------------------------------------------
// The simulation's own numbers

/** The spread of the planted car offsets (pctLap): the simulation's own. */
export const CAR_SPREAD = 0.002;
/** One lap's noise sd (ms), every AI driver's learned lap noise (R84: the field's `tyre-pace.fieldLapNoiseMs` × the driver's factor 1). */
export const LAP_NOISE_MS = 150;
/** The field's session level E per session (pctLap sd): common to every car, it cancels against the field. */
export const LEVEL_SD = 0.004;
/** The track's evolution per lap of session progress (pctLap per lap) and its fuel effect (ms per kg), planted and learned alike. */
export const EVOLUTION = 0.00005;
export const FUEL_EFFECT = 30;
/** The scale on the game's stated tyre loss (learned alike); the wear per lap (%). */
export const LOSS_SCALE = 1.3;
export const WEAR_PER_LAP = 1;
/** r_ref (`ratings.paceRef`): the reference pace rating (this file's own). */
export const R_REF = 85;

/** β_guess as the catalogue declares it (`driver-pace.ratingGuess`, R60): a declared default, used as an input only. */
export const BETA: number = (() => {
  const d = ALL_ENTRIES.find((e) => e.key === 'driver-pace.ratingGuess');
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error('no declared driver-pace.ratingGuess');
  return d.declared.value.value;
})();

// ---------------------------------------------------------------------------------------------------------------------
// Seats and drivers

/** The AI driver of slot `slot` (`driver:ai:<slot + 1>`). */
export const aiDriverOf = (slot: number): ProfileId => `driver:ai:${slot + 1}`;
/** The car of slot `slot`: the ten teams two slots each (slots 0 … 19), My Team's car in slots 20 and 21. */
export const carOfSlot = (slot: number): ProfileId => (slot >= 20 ? MY_TEAM : (TEAMS[Math.floor(slot / 2)] as ProfileId));
/** Every slot's AI driver: the ten teams' twenty, then My Team's two. */
export const AI_DRIVERS: readonly ProfileId[] = Array.from({ length: 22 }, (_, s) => aiDriverOf(s));

/** Each AI driver's pace rating (this file's own: 72 … 95). */
export const ratingOf = (driver: ProfileId): number => {
  const n = Number(driver.slice('driver:ai:'.length));
  return 72 + ((n * 7) % 24);
};

/** An AI driver's declared push-pace default `β_guess · (rating − r_ref)` (R60), the simulation's truth of its pace. */
export const defaultOf = (rating: number, beta = BETA): number => beta * (rating - R_REF);

/** The seat of each live or stored slot (team and race number): team `t`'s two slots, My Team's 104 / 41. */
export const carKeyOf = (slot: number): { teamId: number; raceNumber: number } => (slot >= 20 ? { teamId: 104, raceNumber: 41 + (slot - 20) } : { teamId: Math.floor(slot / 2), raceNumber: 2 + slot });

// ---------------------------------------------------------------------------------------------------------------------
// Push sessions

/** Each team index's default compound in session `i`: C3 and C4 alternating by team and session. */
export const defaultCode = (team: number, i: number): Code => ((team + i) % 2 === 0 ? CODE.C3 : CODE.C4);
/** Each slot's default fuel load at lap 1's start (kg): different per team, so γ must be subtracted. */
export const defaultFuel = (slot: number): number => 8 + 2.5 * Math.floor(slot / 2) + (slot % 2);

/**
 * One session `ref` (its round `round`, default its own) of `kind` (default practice) on `track` (T `tMs`): every seat
 * (default the twenty AI seats, plus My Team's two with `myTeam`) runs `laps` laps (practice 8, qualifying 6, race 12)
 * on one set from new (its compound `code(team, slot)`, default `defaultCode(team, index)`), wearing 1 % per lap,
 * burning 1.5 kg per lap from `fuel(slot)` (default `defaultFuel`). Lap ℓ of slot `s`:
 * `lapFormulaMs` with T, the field level `level`, evolution, the car's planted offset `offsets[car]` (0 if absent), the
 * driver's pace (an AI driver's declared default at `rating(driver)`, β `beta`; a person's `personPace`), the
 * compound's offset, the learned curve × 1.3 at the lap's middle wear, γ × fuel at the lap's middle, no warm-up; plus
 * `LAP_NOISE_MS · z` and `extraMs(slot, lap)`. `human`: the slots a person drives (car-driver span `human`).
 */
export const pushSession = (o: {
  ref: string;
  round?: string;
  kind?: SessionKind;
  track?: ProfileId;
  tMs?: number;
  index?: number;
  rng: Rng;
  offsets: Readonly<Record<ProfileId, number>>;
  level?: number;
  laps?: number;
  myTeam?: boolean;
  slots?: number;
  human?: readonly number[];
  personPace?: number;
  equalCars?: boolean;
  noiseMs?: number;
  beta?: number;
  rating?: (driver: ProfileId) => number;
  code?: (team: number, slot: number) => Code;
  fuel?: (slot: number) => number;
  extraMs?: (slot: number, lapNumber: number) => number;
  startedAt?: string;
}): DeepReadonly<SessionSlice> => {
  const kind = o.kind ?? 'practice';
  const tMs = o.tMs ?? 90_000;
  const n = o.laps ?? (kind === 'practice' ? 8 : kind === 'qualifying' ? 6 : 12);
  const index = o.index ?? 0;
  const slotCount = o.slots ?? (o.myTeam === true ? 22 : 20);
  const human = new Set(o.human ?? []);
  const seats: Seat[] = Array.from({ length: slotCount }, (_, s) => (human.has(s) ? { human: `driver:person:p${s}`, car: carOfSlot(s) } : { ai: aiDriverOf(s), car: carOfSlot(s) }));
  const laps: LapSpec[] = [];
  const stints = [];
  for (let s = 0; s < slotCount; s++) {
    const team = s >= 20 ? 10 : Math.floor(s / 2);
    const code = o.code?.(team, s) ?? defaultCode(team, index);
    const fuel0 = o.fuel?.(s) ?? defaultFuel(s);
    const driver = aiDriverOf(s);
    const pace = human.has(s) ? (o.personPace ?? 0) : defaultOf(o.rating?.(driver) ?? ratingOf(driver), o.beta ?? BETA);
    stints.push(stintOf(s, 1, n, code, SOFT_ALLOCATION));
    for (let l = 1; l <= n; l++) {
      const fuelMid = fuel0 - 1.5 * (l - 0.5);
      const ms =
        lapFormulaMs(
          {
            baseMs: tMs,
            fieldLevel: o.level ?? 0,
            evolution: EVOLUTION,
            car: o.offsets[carOfSlot(s)] ?? 0,
            driver: pace,
            difficulty: 0,
            raceMode: 0,
            freshOffset: OFFSET[code] as number,
            lossCurveMs: curveOf(code) as unknown as LossCurveMs,
            lossScale: LOSS_SCALE,
            warmupMs: [0, 0],
            fuelEffectMsPerKg: FUEL_EFFECT,
          },
          { progressLaps: l - 1, fuelKg: fuelMid, setAgeLaps: l - 1, wearPct: WEAR_PER_LAP * (l - 0.5), difficulty: human.has(s) ? null : 90, race: kind === 'race' },
        ) +
        (o.noiseMs ?? LAP_NOISE_MS) * normal(o.rng) +
        (o.extraMs?.(s, l) ?? 0);
      laps.push({
        car: s,
        lapNumber: l,
        lapTimeMs: ms,
        code,
        allocation: SOFT_ALLOCATION,
        setAge: l - 1,
        wearStartPct: WEAR_PER_LAP * (l - 1),
        wearEndPct: WEAR_PER_LAP * l,
        sets: known([tyreSet(code, SOFT_ALLOCATION, { wearPct: Math.round(WEAR_PER_LAP * l), deltaMs: 0, fitted: true })], l * tMs),
        fuelKg: fuel0 - 1.5 * (l - 1),
      });
    }
  }
  return session({
    ref: o.ref,
    ...(o.round !== undefined && { weekend: o.round }),
    kind,
    track: o.track ?? 'track:3',
    tMs,
    allocation: SOFT_ALLOCATION,
    seats,
    laps,
    stints,
    ...(o.equalCars !== undefined && { equalCars: o.equalCars }),
    ...(o.startedAt !== undefined && { startedAt: o.startedAt }),
  });
};

/** The ten teams' planted offsets: `CAR_SPREAD · z` each, recentred to mean 0 exactly (car-sum-0); My Team's `CAR_SPREAD · z`. */
export const plantedOffsets = (rng: Rng, o: { myTeam?: boolean } = {}): Record<ProfileId, number> => {
  const raw = TEAMS.map(() => CAR_SPREAD * normal(rng));
  const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
  const out: Record<ProfileId, number> = Object.fromEntries(TEAMS.map((t, i) => [t, (raw[i] as number) - mean]));
  if (o.myTeam === true) out[MY_TEAM] = CAR_SPREAD * normal(rng);
  return out;
};

/**
 * A car-offset draw: two rounds, each on its own track (T from `TRACKS`), a practice and a qualifying each, every session
 * its own field level; the ten teams and My Team's car at their planted offsets. Plants each car's `car-pace.offset`.
 */
export const simulateCars = (rng: Rng): Simulated => {
  const offsets = plantedOffsets(rng, { myTeam: true });
  const sessions: DeepReadonly<SessionSlice>[] = [];
  for (let r = 0; r < 2; r++) {
    const { track, tMs } = TRACKS[rng.int(0, TRACKS.length - 1)]!;
    for (const kind of ['practice', 'qualifying'] as const) {
      const i = sessions.length;
      sessions.push(pushSession({ ref: `cars-${r}-${kind}`, round: `round-${r}`, kind, track, tMs, index: i, rng, offsets, level: LEVEL_SD * normal(rng), myTeam: true }));
    }
  }
  return { truth: Object.fromEntries(Object.entries(offsets).map(([car, c]) => [car, { [KEY]: c }])), sessions };
};

/** One session of a draw (for the statistics `checkEstimator`'s algebra draws). */
export const genSession = (rng: Rng, i: number): DeepReadonly<SessionSlice> => simulateCars(rng).sessions[i % 4]!;

/**
 * A session concerning `profile` that holds no data of it: a practice whose association names it for one AI slot that
 * runs no lap; a population (or anything else): a practice with no seats.
 */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const empty = pushSession({ ref: `nodata-${profile}`, rng: { next: () => 0.5, int: (a) => a }, offsets: {}, slots: 0 });
  if (!profile.startsWith('car:') || profile === CAR_POPULATION) return empty;
  return { ...empty, association: { ...empty.association, car: [profile], aiDriver: ['driver:ai:9999'], humanDriver: [null] }, roleFrames: [{ car: carId(0), ai: [], human: [] }] } as DeepReadonly<SessionSlice>;
};

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

/** `key` (pooled and every race-length setting's copy) on every track of `TRACKS` and track 3, at `value ± spread`. */
const trackValue = (key: EntryKey, value: (tMs: number) => number, spread: number): ProfileValues => {
  const keys = ALL_ENTRIES.filter((e) => e.key === key || (e.key.startsWith(`${key}#`) && !e.key.includes('.tau'))).map((e) => e.key);
  const tracks = [...TRACKS, { track: 'track:3', tMs: 90_000 }];
  return Object.fromEntries(tracks.map(({ track, tMs }) => [track, Object.fromEntries(keys.map((k) => [k, pv(value(tMs), spread)]))]));
};

/** Every AI driver's pace rating (`ratings.pace`, a file value), r_ref and β_guess on the AI driver population (R60, R70). */
export const ratingValues = (o: { rating?: (driver: ProfileId) => number; beta?: number } = {}): ProfileValues => ({
  ...Object.fromEntries(AI_DRIVERS.map((d) => [d, { 'ratings.pace': pv(o.rating?.(d) ?? ratingOf(d), 0) }])),
  'driver:ai-population': { 'ratings.paceRef': pv(R_REF, 0), 'driver-pace.ratingGuess': pv(o.beta ?? BETA, 0.00013) },
});

/**
 * Every value the lap formula holds for a draw's laps, at the simulation's truth: the tyre values (offsets, curves,
 * scale 1.3), the lap noise, the track's T, evolution and fuel effect, the ratings, r_ref and β_guess; the declared
 * values of every other owner of the lap formula (driver pace, race mode, difficulty, warm-up, the field's levels) on
 * the profiles the draws name; `car-pace`'s declared values on the ten teams and My Team, the car population's
 * between spread at the simulation's `CAR_SPREAD`.
 */
export const carValues = (o: { rating?: (driver: ProfileId) => number; beta?: number } = {}): ProfileValues =>
  merged(
    declaredValues('session-levels', 'track', TRACKS.map((t) => t.track)),
    declaredValues('session-levels', 'driver', AI_DRIVERS),
    declaredValues('track-evolution', 'track', TRACKS.map((t) => t.track)),
    declaredValues('tyre-warmup', 'tyre', TYRES),
    declaredValues('driver-pace', 'driver', AI_DRIVERS),
    declaredValues('tyre-pace', 'tyre', TYRES),
    declaredValues('tyre-pace', 'driver', AI_DRIVERS),
    declaredValues('car-pace', 'car', [...TEAMS, MY_TEAM]),
    offsetValues(),
    curveValues(),
    // every compound the sessions drive at the simulated scale (pushSession plants LOSS_SCALE on each; E7 Q1 a)
    Object.fromEntries(TYRES.map((t) => [t, Object.values(scaleValues(LOSS_SCALE))[0] ?? {}])),
    lapNoiseValues(LAP_NOISE_MS, undefined, AI_DRIVERS),
    trackValue('session-levels.base', (tMs) => tMs, 50),
    trackValue('track-evolution.evolution', () => EVOLUTION, 1e-6),
    trackValue('track-evolution.fuelEffect', () => FUEL_EFFECT, 1),
    ratingValues(o),
    { [CAR_POPULATION]: { [TAU_BETWEEN]: pv(CAR_SPREAD, 0.0005) } },
  );

// ---------------------------------------------------------------------------------------------------------------------
// Stored sessions (a basis)

/** A stored practice's closed weekend-phase span (what a basis slice's kind is read from). */
const practiceSpan = (endFrame: number): Span => ({
  machine: weekendPhaseSpans.machine,
  id: 0,
  kind: 'practice',
  start: 0,
  end: endFrame * 1000,
  confirmed: true,
  detail: { format: 'p1', segment: undefined },
  startFrame: 0,
  endFrame,
});

/** A stored basis practice of `slice` (C39, C62): its projection (with its weekend-phase span), its association, its seats by `carKeyOf`. */
export const storedOf = (slice: DeepReadonly<SessionSlice>, uid: string): StoredSession => ({
  sessionUid: uid as SessionUid,
  weekendId: 'w1',
  playerCar: carId(0),
  cars: slice.association.car.map((_, slot) => ({ carId: carId(slot), carKey: carKeyOf(slot) })),
  projection: { ...slice.projection, spans: { ...slice.projection.spans, [weekendPhaseSpans.machine]: [practiceSpan(1_000_000)] } } as StoredSession['projection'],
  association: slice.association as Association,
  startedAt: '2026-11-20T10:00:00Z',
  settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(8, 0) },
});

/** The basis of stored practices `sessions`, the player's seat slot 0's. */
export const basisOf = (sessions: StoredSession[]): BasisContext => ({
  basis: { practice: sessions.map((s) => ({ sessionUid: s.sessionUid, weekendId: s.weekendId })), qualifying: null },
  player: carKeyOf(0),
  sessions,
});

/** Every lap of `slice` (its projection's laps). */
export const lapsOf = (slice: DeepReadonly<SessionSlice>): readonly DeepReadonly<LapRecord>[] => slice.projection.laps;
