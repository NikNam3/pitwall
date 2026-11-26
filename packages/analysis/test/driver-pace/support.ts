// Shared by `driver-pace`'s estimator, refinement and budget tests (race model Plan 2 E11; math §2.1, §3.1, §3.2, §5.2;
// design §2, §8; R42, R44, R46, R49, R60, R61, R63; C8, C26, C62a): push sessions (practice, qualifying) of the ten
// teams' cars whose laps follow the one lap formula (`lapFormulaMs`, through E7's `pushSession`) at planted car offsets
// and planted driver paces: an AI driver's declared default `β_guess · (rating.pace − r_ref)` plus its own deviation, a
// person's driver defaults' value (0) plus its own; each driver role's round and session levels on top; the draws
// `checkEstimator` recovers; the values a run snapshot holds.
//
// The planted numbers are this file's own; research numbers appear only as declared defaults (β_guess) read from the
// catalogue, never as a test's correct output.
import { carDriverSpans, carId, known, type EntryKey, type ProfileId, type ProfileValue, type Span, type ValueRef, type WeatherRecord } from '@pitwall/domain';
import type { DeepReadonly, ProfileValues, Rng, SessionSlice } from '@pitwall/engine/readers';
import type { RatingParent, Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { sliceOf } from '../../src/index.ts';
import { AI_DRIVERS, aiDriverOf, BETA, carOfSlot, carValues, defaultOf, LAP_NOISE_MS, plantedOffsets, pushSession, R_REF, ratingOf, TEAMS } from '../car-pace/support.ts';
import { declaredValues, lapNoiseValues, merged, normal, TRACKS } from '../tyre-pace/support.ts';

export { CTX, docParents, merged, normal, statistics } from '../tyre-pace/support.ts';
export { AI_DRIVERS, aiDriverOf, basisOf, BETA, carOfSlot, defaultOf, LAP_NOISE_MS, MY_TEAM, plantedOffsets, pushSession, R_REF, ratingOf, storedOf, TEAMS } from '../car-pace/support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

export const ID = 'driver-pace.offset';
export const KEY = 'driver-pace.offset';
export const TAU_ROUND = 'driver-pace.offset.tauRound';
export const TAU_SESSION = 'driver-pace.offset.tauSession';
export const TAU_BETWEEN = 'driver-pace.offset.tauBetween';
export const RATING_GUESS = 'driver-pace.ratingGuess';
export const CAR_OFFSET = 'car-pace.offset';
export const AI_POPULATION: ProfileId = 'driver:ai-population';
export const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** The row's reads: `car-pace.offset`, `tyre-pace.*`, `track-evolution.fuel-evolution`. */
export const READS = ['car-pace.offset', 'tyre-pace.fresh-offset', 'tyre-pace.loss-curve', 'tyre-pace.lap-noise', 'tyre-pace.loss-scale', 'track-evolution.fuel-evolution'] as const;
/** What the row's observation subtracts beyond its reads (R44; the ruling: T through `session-levels.base`, as E7). */
export const SUBTRACTS = ['session-levels.base', 'driver-pace.raceMode', 'driver-pace.difficultySlope'] as const;

/** The live tags of `driver-pace`'s refined calculator (the estimator table's row). */
export const LIVE = ['laps'] as const;

/** A value's number (its `known` value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

/** `profile`'s value `key` as a sensitivity or an observation names it. */
export const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

// ---------------------------------------------------------------------------------------------------------------------
// The simulation's own numbers

/** The spread of the planted drivers' own deviations from their parent (pctLap). */
export const DRIVER_SPREAD = 0.003;
/** The planted round and session levels of each driver role (pctLap sd). */
export const TAU_W = 0.0012;
export const TAU_S = 0.0018;
/** The slots a person drives in the draws: team 3's first car, team 6's second. */
export const HUMAN_SLOTS: readonly number[] = [6, 13];

/** The person of slot `slot` (`pushSession`'s naming: `driver:person:p<slot>`). */
export const personOf = (slot: number): ProfileId => `driver:person:p${slot}`;
/** Every person the draws name. */
export const PERSONS: readonly ProfileId[] = HUMAN_SLOTS.map(personOf);
/** The driver of slot `slot` when `human` lists the slots a person drives. */
export const driverOfSlot = (slot: number, human: readonly number[] = []): ProfileId => (human.includes(slot) ? personOf(slot) : aiDriverOf(slot));

/** An AI driver the no-data check estimates without data, rated in the snapshot (`ratings.pace` R_REF + 7). */
export const NEW_RATED_AI: ProfileId = 'driver:ai:9998';
/** An AI driver the ratings file does not rate (no `ratings.pace` anywhere). */
export const UNRATED_AI: ProfileId = 'driver:ai:9999';

/** The spread of the simulated ratings (sample sd of the twenty AI drivers' `ratingOf`): the rating options' `sd`. */
export const RATINGS_SD: number = (() => {
  const r = AI_DRIVERS.slice(0, 20).map(ratingOf);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
})();

/** The rating parent (`checkEstimator`'s `rating`): r_ref, the ratings' spread, the slope key β_guess (R60, R70). */
export const RATING: RatingParent = { ref: R_REF, sd: RATINGS_SD, slope: RATING_GUESS };

// ---------------------------------------------------------------------------------------------------------------------
// Sessions

/**
 * One push session (E7's `pushSession`, default a practice of 8 laps on track 3): the ten teams' cars at `offsets`, slot
 * `s`'s driver at its parent plus `dev(s)` (pctLap, as `T · dev` on every lap), the persons in `human`.
 */
export const driverSession = (o: Parameters<typeof pushSession>[0] & { dev?: (slot: number) => number }): DeepReadonly<SessionSlice> => {
  const tMs = o.tMs ?? 90_000;
  const { dev, extraMs, ...rest } = o;
  return pushSession({ ...rest, extraMs: (slot, lap) => tMs * (dev?.(slot) ?? 0) + (extraMs?.(slot, lap) ?? 0) });
};

/** `n` values `sd · z`, recentred to mean 0 exactly. */
const centred = (rng: Rng, n: number, sd: number): number[] => {
  const raw = Array.from({ length: n }, () => sd * normal(rng));
  const m = raw.reduce((a, b) => a + b, 0) / n;
  return raw.map((x) => x - m);
};

/**
 * A driver-pace draw: two rounds, each on its own track (T from `TRACKS`), a practice and a qualifying each; twenty
 * slots, the persons in `HUMAN_SLOTS`; the ten teams at planted car offsets (in the snapshot as learned values). Each
 * driver's push pace p_d = its parent (AI: `β_guess · (rating − r_ref)`; person: 0) + its own deviation (sd
 * `DRIVER_SPREAD`), each round adding its round level (sd `TAU_W`), each session its session level (sd `TAU_S`), each
 * recentred over the twenty slots (so the field reference's leave-one-out share stays small, R49). Plants each driver's
 * `driver-pace.offset` and each session's θ_s = p_d + u_w + u_s.
 */
export const simulateDrivers = (rng: Rng): Simulated => {
  const offsets = plantedOffsets(rng);
  const own = centred(rng, 20, DRIVER_SPREAD);
  const pace = (slot: number): number => (HUMAN_SLOTS.includes(slot) ? 0 : defaultOf(ratingOf(aiDriverOf(slot)))) + (own[slot] as number);
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (let r = 0; r < 2; r++) {
    const { track, tMs } = TRACKS[rng.int(0, TRACKS.length - 1)]!;
    const uw = centred(rng, 20, TAU_W);
    for (const kind of ['practice', 'qualifying'] as const) {
      const us = centred(rng, 20, TAU_S);
      const level = (slot: number): number => (uw[slot] as number) + (us[slot] as number);
      sessions.push(
        driverSession({ ref: `drivers-${r}-${kind}`, round: `round-${r}`, kind, track, tMs, index: sessions.length, rng, offsets, human: HUMAN_SLOTS, dev: (s) => (own[s] as number) + level(s) }),
      );
      sessionTruth.push(Object.fromEntries(Array.from({ length: 20 }, (_, s) => [refOf(driverOfSlot(s, HUMAN_SLOTS), KEY), pace(s) + level(s)])));
    }
  }
  const truth = Object.fromEntries(Array.from({ length: 20 }, (_, s) => [driverOfSlot(s, HUMAN_SLOTS), { [KEY]: pace(s) }]));
  return { truth, sessions, sessionTruth, values: driverValues({ cars: offsets }) };
};

/** One session of a draw (for the statistics `checkEstimator`'s algebra draws). */
export const genSession = (rng: Rng, i: number): DeepReadonly<SessionSlice> => simulateDrivers(rng).sessions[i % 4]!;

/**
 * A session concerning `profile` that holds no data of it: a practice whose association names it for one slot (AI or
 * human by its kind, car `car:0`) that drives no frame and no lap; a population (or anything else): a practice with no
 * seats.
 */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => {
  const empty = pushSession({ ref: `nodata-${profile}`, rng: { next: () => 0.5, int: (a) => a }, offsets: {}, slots: 0 });
  const ai = profile.startsWith('driver:ai:');
  const person = profile.startsWith('driver:person:');
  if (!ai && !person) return empty;
  return {
    ...empty,
    association: { ...empty.association, car: ['car:0'], aiDriver: [ai ? profile : null], humanDriver: [person ? profile : null] },
    roleFrames: [{ car: carId(0), ai: [], human: [] }],
  } as DeepReadonly<SessionSlice>;
};

/** `slice` with rain from lap `lap` on: a clear record at frame 0, light rain within lap `lap` (its laps from there are wet). */
export const rainFrom = (slice: DeepReadonly<SessionSlice>, lap: number): DeepReadonly<SessionSlice> => {
  const record = (frame: number, weather: 'clear' | 'lightRain'): WeatherRecord => ({ frame: frame as WeatherRecord['frame'], at: frame * 90, weather: known(weather, 0), trackTempC: known(30, 0), airTempC: known(22, 0) });
  return { ...slice, projection: { ...slice.projection, weather: [record(0, 'clear'), record((lap - 1) * 1000 + 500, 'lightRain')] } } as DeepReadonly<SessionSlice>;
};

/**
 * `slice` with a handover on slot `slot` after lap `afterLap`: its AI driver drives up to then (car-driver span `ai`),
 * person `person` from then on (span `human`); the association names both; the role frames re-derived (`sliceOf`, C26).
 */
export const handover = (slice: DeepReadonly<SessionSlice>, slot: number, afterLap: number, person: ProfileId): DeepReadonly<SessionSlice> => {
  const spans = slice.projection.spans[carDriverSpans.machine] as readonly Span[];
  const at = (afterLap * 1000 + 500) as Span['startFrame'];
  const next: Span[] = spans.flatMap((s) => {
    if (s.carId !== carId(slot)) return [s];
    const msPerFrame = s.end === undefined || s.endFrame === undefined ? 90 : s.end / s.endFrame;
    return [
      { ...s, kind: 'ai', end: at * msPerFrame, endFrame: at } as Span,
      { ...s, id: 1, kind: 'human', start: at * msPerFrame, startFrame: at } as Span,
    ];
  });
  const humanDriver = slice.association.humanDriver.map((p, s) => (s === slot ? person : p));
  const { roleFrames: _, ...rest } = slice;
  return sliceOf({
    ...(rest as Omit<SessionSlice, 'roleFrames'>),
    projection: { ...slice.projection, spans: { ...slice.projection.spans, [carDriverSpans.machine]: next } } as SessionSlice['projection'],
    association: { ...slice.association, humanDriver } as SessionSlice['association'],
  }) as DeepReadonly<SessionSlice>;
};

// ---------------------------------------------------------------------------------------------------------------------
// The values a run snapshot holds

/**
 * Every value the lap formula holds for a draw's laps (E7's `carValues`: the tyre values, lap noise, T, evolution, fuel
 * effect, ratings, r_ref, β_guess, the declared values of every other owner), and:
 * - the cars' learned offsets `cars` (default 0 for each team), ± 0.0001;
 * - each AI driver's `driver-pace.offset` prior at its declared default `β_guess · (rating − r_ref)` (what M5's
 *   `declaredValue` resolves, R70), the persons' (`persons`, default `PERSONS`) at driver defaults' declared value;
 * - the persons' declared driver values and lap noise as the AI drivers';
 * - both driver populations' `driver-pace.offset` τs (between, round, session) at the simulation's spreads, the AI
 *   population's and driver defaults' alike (every driver alike, R60);
 * - `NEW_RATED_AI`'s pace rating (R_REF + 7).
 */
export const driverValues = (
  o: { cars?: Readonly<Record<ProfileId, number>>; rating?: (driver: ProfileId) => number; beta?: number; persons?: readonly ProfileId[] } = {},
): ProfileValues => {
  const persons = o.persons ?? PERSONS;
  const rating = o.rating ?? ratingOf;
  const beta = o.beta ?? BETA;
  const taus: Record<EntryKey, ProfileValue> = {
    [TAU_BETWEEN]: pv(DRIVER_SPREAD, 0.0005),
    [TAU_ROUND]: pv(TAU_W, 0.0004),
    [TAU_SESSION]: pv(TAU_S, 0.0004),
  };
  return merged(
    carValues({ rating, beta }),
    declaredValues('driver-pace', 'driver', persons),
    declaredValues('session-levels', 'driver', persons),
    declaredValues('tyre-pace', 'driver', persons),
    lapNoiseValues(LAP_NOISE_MS, undefined, persons),
    Object.fromEntries([...TEAMS].map((t) => [t, { [CAR_OFFSET]: pv(o.cars?.[t] ?? 0, 0.0001) }])),
    Object.fromEntries(AI_DRIVERS.map((d) => [d, { [KEY]: pv(defaultOf(rating(d), beta), 0.015) }])),
    { [AI_POPULATION]: { ...taus, 'ratings.paceSd': pv(RATINGS_SD, 0) }, [DRIVER_DEFAULTS]: taus }, // the run snapshot declares ratings.paceSd (RATSD)
    { [NEW_RATED_AI]: { 'ratings.pace': pv(R_REF + 7, 0) } },
  );
};

/** Each slot's car (E7's seats: the ten teams two slots each). */
export const carsOf = (n = 20): ProfileId[] => Array.from({ length: n }, (_, s) => carOfSlot(s));
