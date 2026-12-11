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
import { ALL_ENTRIES, sliceOf } from '../../src/index.ts';
import { AI_DRIVERS, aiDriverOf, BETA, carOfSlot, carValues, defaultOf, LAP_NOISE_MS, plantedOffsets, pushSession, R_REF, ratingOf, ratingValues, TEAMS } from '../car-pace/support.ts';
import { CTX, declaredValues, lapNoiseValues, merged, normal, TRACKS } from '../tyre-pace/support.ts';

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

/** The row's reads: `car-pace.offset`, `tyre-pace.*`, `track-evolution.fuel-evolution`, and the learned β (`driver-pace.rating-guess`, R89: its AI parent). */
// R84: the lap noise is the field's × the driver role's factor (tyre-pace's two noise estimators)
export const READS = [
  'car-pace.offset',
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-curve',
  'tyre-pace.field-lap-noise',
  'tyre-pace.driver-lap-noise',
  'tyre-pace.loss-scale',
  'track-evolution.fuel-evolution',
  'driver-pace.rating-guess',
] as const;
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
    // a given `beta` wins on the AI driver population: the persons' declared driver-pace values above write β_guess back
    o.beta === undefined ? {} : { [AI_POPULATION]: { [RATING_GUESS]: ratingValues({ beta: o.beta })[AI_POPULATION]?.[RATING_GUESS] as ProfileValue } },
  );
};

/** Each slot's car (E7's seats: the ten teams two slots each). */
export const carsOf = (n = 20): ProfileId[] => Array.from({ length: n }, (_, s) => carOfSlot(s));

// =====================================================================================================================
// E9: `driver-pace.difficulty-slope` and `driver-pace.race-mode` (race model Plan 2 E9; math §2.1, §5.2–§5.4; design
// §2, §8; R44, R55, R60, R68; review C9, F1, I5). Planted numbers are this file's own; the global slope's declared
// default is read from the catalogue and only used as an input (what the laps carry and the snapshot holds).

export const SLOPE_ID = 'driver-pace.difficulty-slope';
export const MODE_ID = 'driver-pace.race-mode';
export const OFFSET_ID = 'driver-pace.offset';
export const LEVELS_ID = 'session-levels.levels';
export const SLOPE = 'driver-pace.difficultySlope';
export const SLOPE_TAU_BETWEEN = 'driver-pace.difficultySlope.tauBetween';
export const MODE = 'driver-pace.raceMode';
export const MODE_TAU_BETWEEN = 'driver-pace.raceMode.tauBetween';
export const MODE_RL_BETWEEN = 'driver-pace.raceMode.raceLengthBetween';
/** δ_diff, the global AI difficulty slope (`session-levels.levels`'s, held by the AI driver population): the driver slope's parent. */
export const GLOBAL_SLOPE = 'session-levels.difficultySlope';
export const BASE = 'session-levels.base';

/** The global slope's declared default (an input: what the laps carry and the snapshot holds unless a test plants another). */
export const G: number = (() => {
  const d = ALL_ENTRIES.find((e) => e.key === GLOBAL_SLOPE);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`${GLOBAL_SLOPE} has no declared number`);
  return d.declared.value.value;
})();

/** The planted spread of the AI drivers' own slopes about the global one (perPoint). */
export const SLOPE_SPREAD = 0.0002;
/** The planted field race mode (pctLap): +2 % (review F1's test). */
export const FIELD_MODE = 0.02;
/** The planted spread of the drivers' race modes about the field's (pctLap). */
export const MODE_SPREAD = 0.002;
/** The spread of a learned push pace (or round level) the snapshot holds for the race-mode tests: tight, as after a full round of push sessions. */
export const PACE_TOTAL = 0.0003;

/** Each slot's fuel at a race's start (kg): enough for `RACE_LAPS` laps at 1.5 kg per lap, different per team. */
export const raceFuel = (slot: number): number => 40 + 2 * Math.floor(slot / 2) + (slot % 2);
export const RACE_LAPS = 15;

/** `slice` at lobby difficulty `d` (its settings' `aiDifficulty`). */
export const atDifficulty = (slice: DeepReadonly<SessionSlice>, d: number): DeepReadonly<SessionSlice> =>
  ({ ...slice, settings: { ...slice.settings, aiDifficulty: known(d, 0) } }) as DeepReadonly<SessionSlice>;

/**
 * One session (`driverSession`) at lobby difficulty `difficulty` (default 90) whose laps also carry, as `T · x` on every
 * lap (the lap formula is linear in its %-terms): on AI-driven slots the difficulty term `slope(s) · (D − 90)` (default
 * every slot at the global slope `G`), and in a race each slot's race mode `mode(s)` (default 0). A race runs
 * `RACE_LAPS` laps on `raceFuel` unless told otherwise.
 */
export const paceSession = (
  o: Parameters<typeof driverSession>[0] & { difficulty?: number; slope?: (slot: number) => number; mode?: (slot: number) => number },
): DeepReadonly<SessionSlice> => {
  const { difficulty, slope, mode, dev, ...rest } = o;
  const d = difficulty ?? 90;
  const race = (o.kind ?? 'practice') === 'race';
  const human = o.human ?? [];
  const extra = (s: number): number => (dev?.(s) ?? 0) + (human.includes(s) ? 0 : (slope?.(s) ?? G) * (d - 90)) + (race ? (mode?.(s) ?? 0) : 0);
  const slice = driverSession({ ...rest, ...(race && { laps: o.laps ?? RACE_LAPS, fuel: o.fuel ?? raceFuel }), dev: extra });
  return atDifficulty(slice, d);
};

/**
 * The values a run snapshot (or learning's stage before) holds for the E9 tests: `driverValues`, and each driver's
 * learned push pace `pace(driver)` (default its parent: an AI driver's rating default, a person's 0) at ± `PACE_TOTAL`;
 * each AI driver's `driver-pace.difficultySlope` at `slope(driver)` (default `G`), the global slope `G` on the AI driver
 * population; both populations' race-mode between spreads (`MODE_SPREAD`) and race-length spreads, the AI population's
 * slope between spread (`SLOPE_SPREAD`).
 */
export const modeValues = (
  o: { cars?: Readonly<Record<ProfileId, number>>; persons?: readonly ProfileId[]; pace?: (driver: ProfileId) => number; slope?: (driver: ProfileId) => number } = {},
): ProfileValues => {
  const persons = o.persons ?? PERSONS;
  const parentPace = (d: ProfileId): number => (d.startsWith('driver:person:') ? 0 : defaultOf(ratingOf(d)));
  const drivers = [...AI_DRIVERS, ...persons];
  return merged(
    driverValues({ ...(o.cars !== undefined && { cars: o.cars }), persons }),
    Object.fromEntries(drivers.map((d) => [d, { [KEY]: pv(o.pace?.(d) ?? parentPace(d), PACE_TOTAL), ...(d.startsWith('driver:ai:') && { [SLOPE]: pv(o.slope?.(d) ?? G, 0.0004) }) }])),
    {
      [AI_POPULATION]: { [GLOBAL_SLOPE]: pv(G, 0.0002), [SLOPE_TAU_BETWEEN]: pv(SLOPE_SPREAD, 0.0002), [MODE_TAU_BETWEEN]: pv(MODE_SPREAD, 0.002), [MODE_RL_BETWEEN]: pv(0.005, 0.005) },
      [DRIVER_DEFAULTS]: { [MODE_TAU_BETWEEN]: pv(MODE_SPREAD, 0.002), [MODE_RL_BETWEEN]: pv(0.005, 0.005) },
    },
  );
};

/** The run's ν (`LEARN_HYPER_DEFAULTS.nu`, the pipeline hyperparameter levels are Student-t at; R25). */
export const NU: number = CTX.hyper.nu;

/** A Student-t deviate at integer ν and scale 1: z / √(χ²_ν / ν), χ²_ν as ν squared standard normals. */
export const tDeviate = (rng: Rng, nu: number = NU): number => {
  let chi2 = 0;
  for (let i = 0; i < nu; i++) chi2 += normal(rng) ** 2;
  return normal(rng) / Math.sqrt(chi2 / nu);
};

/**
 * The driver role's session τ τ_d,S (`driver-pace.offset.tauSession`) a run reads in `values`: the driver's own where it
 * is learned, else its population's (the AI driver population's for an AI driver, driver defaults' for a person; E9
 * round 2 Q1 a, R61).
 */
export const tauSessionOf = (values: ProfileValues, driver: ProfileId): number => {
  const own = values[driver]?.[TAU_SESSION];
  if (own !== undefined && own.source.kind === 'learned') return num(own);
  return num(values[driver.startsWith('driver:person:') ? DRIVER_DEFAULTS : AI_POPULATION]?.[TAU_SESSION]);
};

/** Track `track`'s T as `values` holds it (`session-levels.base`): what a draw's laps run at, so the snapshot plants no bias. */
export const baseOf = (values: ProfileValues, track: ProfileId): number => num(values[track]?.[BASE]);

/**
 * A race-mode draw: two rounds, each on its own track (its laps at the T the snapshot holds for it: track 3's at 90 s,
 * as the snapshot plants), a practice, a qualifying and a race each; twenty slots, the persons in `HUMAN_SLOTS`; the
 * teams at planted car offsets. Each driver's push pace p_d = its parent + its own deviation (the snapshot holds it,
 * tight: the round's push sessions taught it), no round or push-session levels (so the learned value is the round level
 * a session-blind read gives); each driver's race mode m_d = `FIELD_MODE` + its own deviation (sd `MODE_SPREAD`,
 * recentred), in the races' laps only; each race adds each driver's race-session level, Student-t at the run's ν with
 * scale the role's τ_d,S as the snapshot holds it (`tauSessionOf`; E9 round 2 Q2 b: each race independent, R55).
 * Plants each driver's `driver-pace.raceMode` and the AI driver population's (the AI drivers' mean).
 */
export const simulateRaceMode = (rng: Rng): Simulated => {
  const offsets = plantedOffsets(rng);
  const own = centred(rng, 20, DRIVER_SPREAD);
  const modes = centred(rng, 20, MODE_SPREAD).map((x) => FIELD_MODE + x);
  const parentPace = (slot: number): number => (HUMAN_SLOTS.includes(slot) ? 0 : defaultOf(ratingOf(aiDriverOf(slot))));
  const pace = (slot: number): number => parentPace(slot) + (own[slot] as number);
  const slots = Array.from({ length: 20 }, (_, s) => s);
  const bySlot = new Map(slots.map((s) => [driverOfSlot(s, HUMAN_SLOTS), s]));
  const values = modeValues({ cars: offsets, pace: (d) => (bySlot.has(d) ? pace(bySlot.get(d) as number) : d.startsWith('driver:person:') ? 0 : defaultOf(ratingOf(d))) });
  const tauS = slots.map((s) => tauSessionOf(values, driverOfSlot(s, HUMAN_SLOTS)));
  const sessions: DeepReadonly<SessionSlice>[] = [];
  for (let r = 0; r < 2; r++) {
    const { track } = TRACKS[rng.int(0, TRACKS.length - 1)]!;
    const tMs = baseOf(values, track);
    for (const kind of ['practice', 'qualifying', 'race'] as const) {
      const level = kind === 'race' ? slots.map((s) => (tauS[s] as number) * tDeviate(rng)) : slots.map(() => 0);
      sessions.push(
        paceSession({
          ref: `modes-${r}-${kind}`,
          round: `round-${r}`,
          kind,
          track,
          tMs,
          index: sessions.length,
          rng,
          offsets,
          human: HUMAN_SLOTS,
          dev: (s) => (own[s] as number) + (level[s] as number),
          mode: (s) => modes[s] as number,
        }),
      );
    }
  }
  const aiSlots = slots.filter((s) => !HUMAN_SLOTS.includes(s));
  const truth: Record<ProfileId, Record<EntryKey, number>> = Object.fromEntries(slots.map((s) => [driverOfSlot(s, HUMAN_SLOTS), { [MODE]: modes[s] as number }]));
  truth[AI_POPULATION] = { [MODE]: aiSlots.reduce((a, s) => a + (modes[s] as number), 0) / aiSlots.length };
  return { truth, sessions, values };
};

/** The difficulties of a slope draw's four rounds. */
export const DIFFICULTIES: readonly number[] = [70, 80, 90, 100];

/**
 * A slope draw: four rounds on track 3, at the difficulties `DIFFICULTIES`, a practice and a qualifying each; the twenty
 * AI slots' own slopes δ_d = `G` + a deviation (sd `SLOPE_SPREAD`, recentred), in the laps. The snapshot holds each AI
 * driver's slope at its truth (learning's stage before: the laps then show no trend against it, which is what a
 * session-blind read, the learned push pace in every session, says). Plants each AI driver's `driver-pace.difficultySlope`.
 */
export const simulateSlope = (rng: Rng): Simulated => {
  const devs = centred(rng, 20, SLOPE_SPREAD);
  const slope = (slot: number): number => G + (devs[slot] as number);
  const sessions: DeepReadonly<SessionSlice>[] = [];
  DIFFICULTIES.forEach((difficulty, r) => {
    for (const kind of ['practice', 'qualifying'] as const) {
      sessions.push(paceSession({ ref: `slopes-${r}-${kind}`, round: `round-${r}`, kind, index: sessions.length, rng, offsets: {}, difficulty, slope }));
    }
  });
  const truth = Object.fromEntries(Array.from({ length: 20 }, (_, s) => [aiDriverOf(s), { [SLOPE]: slope(s) }]));
  return { truth, sessions, values: modeValues({ slope: (d) => (AI_DRIVERS.slice(0, 20).includes(d) ? slope(Number(d.slice('driver:ai:'.length)) - 1) : G) }) };
};

/** The outputs `session-levels.levels` (E8, not built yet) hands the refinement: no round or session level of its own, so every read falls back to the snapshot. */
export const levelsStubOutputs = (roundOf: (id: string) => string, refinedOf: (id: string) => string): Map<string, unknown> =>
  new Map<string, unknown>([
    [roundOf(LEVELS_ID), known({ round: {}, bySession: {}, observations: {} }, 0)],
    [refinedOf(LEVELS_ID), known({ live: {}, next: {}, levels: [], nextLevels: [] }, 0)],
  ]);
