// Shared by E17's tests (race model Plan 2 E17; math §2.8, §3.2, §4.3, §8.1; design §8; R31, R44, R57, R60, R61, R65;
// C26, C39, C43, C62a; C5's curve, rulings Q1 (b) and Q2 (a)): stored race slices built from following pairs whose
// passes at each braking zone are planted (so `race-interaction`'s one episode rule, `episodesOf`, finds exactly the
// planted trials, C43), the simulated draws `checkEstimator` recovers values from, the resolved values of the
// race-interaction entries.
//
// The planted model is the pass curve C5 reads (`passCurveFromProfiles`): a follower held behind the car directly ahead
// passes at one braking zone with chance cap · σ(−passDifficulty_s + racecraft_s(follower) + slope · advantage), the
// cap and the slope the effective config's (`passCap`, `passSlopePerMs`, the pooled fit's, ruling Q2 (a)); the leader's
// racecraft does not enter (ruling Q1 (b)). The tracks here have no DRS zone, so the DRS factor never enters.
import fc from 'fast-check';
import {
  carDriverSpans,
  carId,
  carStatusSpans,
  known,
  LEARN_HYPER_DEFAULTS,
  sessionPhaseRaceSpans,
  weekendPhaseSpans,
  type Association,
  type EntryKey,
  type LapRecord,
  type MachineId,
  type MiniSectorCrossing,
  type ProfileId,
  type ProfileValue,
  type Span,
  type TrackData,
  type ValueRef,
  type WeatherRecord,
} from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type ProfileValues, type Projection, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { history, lap } from '../../../../test-support/builders/index.ts';
import { zandvoortTrack } from '../../../../test-support/track.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { normal } from '../../../engine/test/support/toy-estimators.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { RACE_INTERACTION_CONFIG } from '../../src/race-interaction/config.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { chain } from '../mistakes/race.ts';

export const PASS_DIFFICULTY = 'race-interaction.pass-difficulty';
export const RACECRAFT = 'race-interaction.racecraft';
export const DIFFICULTY_KEY = 'race-interaction.passDifficulty';
export const RACECRAFT_KEY = 'race-interaction.racecraft';

/** The estimator `id` among `es`; a missing one fails the test that needs it, not the file. */
export const estimatorOf = (es: readonly Estimator<unknown>[], id: string): Estimator<unknown> => {
  const e = es.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in RACE_INTERACTION_ESTIMATORS`);
  return e;
};

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** The context `measure` and `observe` run under in these tests: no config overrides (the curve's defaults), the pipeline's ν. */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** The effective config's curve (C5, ruling Q2 (a)): the cap and the slope per ms of advantage. */
export const CAP = RACE_INTERACTION_CONFIG.defaults.passCap;
export const SLOPE_PER_MS = RACE_INTERACTION_CONFIG.defaults.passSlopePerMs;

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));
const logit = (p: number): number => Math.log(p / (1 - p));

/** The planted chance of a pass at one braking zone: cap · σ(−difficulty + racecraft + slope · advantage). */
export const passChanceOf = (difficulty: number, racecraft: number, advantageMs: number): number => CAP * sigmoid(-difficulty + racecraft + SLOPE_PER_MS * advantageMs);

/**
 * The value of `difficulty − racecraft` at which trials at `advantageMs` give a pass share `share`: the maximum-likelihood
 * level of one advantage (cap · σ(η) = share): slope · advantage − logit(share / cap).
 */
export const levelOfShare = (share: number, advantageMs: number): number => SLOPE_PER_MS * advantageMs - logit(share / CAP);

// ---------------------------------------------------------------------------------------------------------------------
// The track and the race

/** The braking zones' starts: each on a mini-sector boundary (segments 5, 15, 25, 35, 45), so a zone's time is a crossing's. */
export const ZONES = [0.1, 0.3, 0.5, 0.7, 0.9] as const;
const ZONE_SEGMENTS = ZONES.map((z) => Math.round(z * 50));

/** The test track: Zandvoort's file with the five braking zones (2 % of a lap long each) and no DRS zone. */
export const PASS_TRACK: TrackData = {
  ...zandvoortTrack(),
  brakingZones: known(ZONES.map((start) => ({ start, end: start + 0.02 })), 0),
  drsZones: known([], 0),
};

/** The period every car crosses the mini-sectors at (ms): the geometry; the lap records carry each car's own pace. */
export const PERIOD_MS = 90_000;
const SEGMENT_MS = PERIOD_MS / 50;
/** A held follower runs this far behind its leader at a braking zone (within `minGapMs`), and this far ahead after a pass. */
export const HELD_MS = 300;
/** The pairs this far apart on the lap: no car of one pair is near a car of another. */
const PAIR_SPACING_MS = 15_000;

/** One braking zone a follower is held at: its lap and zone index. */
export type Trial = { lap: number; zone: number };

/** Who drives a car from lap `fromLap` on (lap 1: from the start). */
export type RoleStep = { role: 'ai' | 'human'; fromLap: number };

/**
 * One following pair: car slots `2k` (the leader) and `2k + 1` (the follower), the follower `advantageMs` a lap faster
 * (its lap records `advantageMs` shorter, every lap; C43's pace advantage reads them), its driver roles (default: AI
 * throughout); `pass(trial)` says whether the follower passes at a held braking zone. After a pass it runs ahead to the
 * next braking zone (where the slower car behind is no trial: it is not faster), then drops back behind its leader.
 */
export type Pair = { advantageMs: number; pass: (t: Trial) => boolean; roles?: readonly RoleStep[]; leaderRoles?: readonly RoleStep[] };

export type PassRace = {
  pairs: readonly Pair[];
  association: Association;
  /** Laps each car completes (default 20). */
  laps?: number;
  kind?: 'race' | 'practice' | 'qualifying';
  uid?: string;
  /** Every car on inters in rain (R31: wet values are deferred). */
  wet?: boolean;
};

/** The trials and passes the builder planted, per pair. */
export type Planted = { trials: Trial[]; passes: Trial[] }[];

/** The leader's lap time of pair `k` (ms): a little different per pair, so the field's median lap sits between them. */
const leaderLapMs = (k: number): number => 91_000 + 37 * k;

/** The start of a pair's lap `lapNumber` at the line (its leader's crossing of segment 0). */
const lapStartOf = (k: number, lapNumber: number): number => 1_000 + k * PAIR_SPACING_MS + (lapNumber - 1) * PERIOD_MS;

type State = 'behind' | 'ahead';

/**
 * Per lap (1 … laps) and zone, whether the follower is behind or ahead of its leader there, and the trials and passes:
 * a trial is a zone the follower is behind at, from lap 2 (lap 1 is left out, spec 5.5), except the last lap's last
 * zone (its next zone lies on a lap no car completes).
 */
function statesOf(pair: Pair, laps: number): { at: State[][]; trials: Trial[]; passes: Trial[] } {
  const at: State[][] = [];
  const trials: Trial[] = [];
  const passes: Trial[] = [];
  let state: State = 'behind';
  for (let n = 1; n <= laps; n++) {
    at[n] = [];
    for (let z = 0; z < ZONES.length; z++) {
      (at[n] as State[])[z] = state;
      const trial = n >= 2 && !(n === laps && z === ZONES.length - 1) && state === 'behind';
      if (trial) {
        trials.push({ lap: n, zone: z });
        const passed = pair.pass({ lap: n, zone: z });
        if (passed) passes.push({ lap: n, zone: z });
        state = passed ? 'ahead' : 'behind';
      } else {
        state = 'behind';
      }
    }
  }
  return { at, trials, passes };
}

/** The follower's offset from its leader at segment `segment` of lap `n` (the state of the last zone at or before it). */
const offsetAt = (at: State[][], n: number, segment: number): number => {
  const z = ZONE_SEGMENTS.filter((s) => s <= segment).length - 1;
  const state = z >= 0 ? at[n]?.[z] : n > 1 ? at[n - 1]?.[ZONES.length - 1] : 'behind';
  return state === 'ahead' ? -HELD_MS : HELD_MS;
};

/** A car's role steps as car-driver span steps: each from a little before the line of its first lap. */
const roleSteps = (k: number, roles: readonly RoleStep[] | undefined): { kind: string; at: number }[] =>
  (roles ?? [{ role: 'ai', fromLap: 1 }]).map((r) => ({ kind: r.role, at: r.fromLap <= 1 ? 0 : lapStartOf(k, r.fromLap) - 1_000 }));

/**
 * A stored race (every span closed, C28): per pair both cars' crossings of all 50 mini-sectors of each lap (the follower
 * behind or ahead of its leader by `HELD_MS` as planted), each car's lap records (its own pace; inters in `wet`),
 * car-location (track), car-status (competing) and car-driver spans (by its roles), the session phase racing, the
 * weekend phase, one weather record; frames numbered by their times (`frame = at`, C26).
 */
export function passProjection(race: PassRace): { projection: Projection; planted: Planted; end: number } {
  const laps = race.laps ?? 20;
  const crossings: MiniSectorCrossing[] = [];
  const lapRecords: LapRecord[] = [];
  const spans: Span[] = [];
  const planted: Planted = [];
  const end = lapStartOf(race.pairs.length, laps + 2);
  const closed = (machine: MachineId, owner: { car?: number }, steps: { kind: string; at: number; detail?: unknown }[]): void => {
    for (const s of chain(machine, owner, steps, end)) spans.push(s as Span);
  };
  const compound = race.wet ? ({ actualCompound: 'inter', visualCompound: 'inter' } as const) : {};
  race.pairs.forEach((pair, k) => {
    const states = statesOf(pair, laps);
    planted.push({ trials: states.trials, passes: states.passes });
    const leader = 2 * k;
    const follower = 2 * k + 1;
    for (const [slot, isFollower] of [
      [leader, false],
      [follower, true],
    ] as const) {
      const timeAt = (n: number, segment: number): number => lapStartOf(k, n) + segment * SEGMENT_MS + (isFollower ? offsetAt(states.at, n, segment) : 0);
      for (let n = 1; n <= laps; n++) for (let s = 0; s < 50; s++) crossings.push({ carId: carId(slot), lap: n, segment: s, at: timeAt(n, s), frame: timeAt(n, s) });
      crossings.push({ carId: carId(slot), lap: laps + 1, segment: 0, at: timeAt(laps + 1, 0), frame: timeAt(laps + 1, 0) });
      const lapTimeMs = leaderLapMs(k) - (isFollower ? pair.advantageMs : 0);
      for (let n = 1; n <= laps; n++) {
        const completedAt = timeAt(n + 1, 0);
        lapRecords.push(lap({ carId: carId(slot), lapNumber: n, lapTimeMs, completedAt, frame: completedAt, tyreAgeAtStart: n - 1, ...compound }));
      }
      closed('car-location', { car: slot }, [{ kind: 'track', at: 0 }]);
      closed(carStatusSpans.machine, { car: slot }, [{ kind: 'competing', at: 0 }]);
      closed(carDriverSpans.machine, { car: slot }, roleSteps(k, isFollower ? pair.roles : pair.leaderRoles));
    }
  });
  const kind = race.kind ?? 'race';
  closed(weekendPhaseSpans.machine, {}, [{ kind, at: 0, detail: kind === 'practice' ? { format: 'p1', segment: undefined } : kind === 'qualifying' ? { format: 'oneShot', segment: undefined } : { format: 'grandPrix' } }]);
  if (kind === 'race') closed(sessionPhaseRaceSpans.machine, {}, [{ kind: 'racing', at: 0 }]);
  const byMachine: Record<MachineId, Span[]> = {};
  for (const s of spans) (byMachine[s.machine] ??= []).push(s);
  for (const list of Object.values(byMachine)) list.sort((a, b) => a.endFrame - b.endFrame);
  const weather: WeatherRecord[] = [{ frame: 0, at: 0, weather: known(race.wet ? 'heavyRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(20, 0) }];
  crossings.sort((a, b) => a.at - b.at || a.carId - b.carId);
  lapRecords.sort((a, b) => a.completedAt - b.completedAt || a.carId - b.carId);
  return { projection: history({ crossings, laps: lapRecords, weather, spans: byMachine }), planted, end };
}

/** The stored slice of a race (`sliceOf`: its role frames from the car-driver spans, C39), and what it planted. */
export function passSlice(race: PassRace): { slice: DeepReadonly<SessionSlice>; planted: Planted } {
  const { projection, planted } = passProjection(race);
  const laps = race.laps ?? 20;
  const slice = sliceOf({
    ref: { sessionUid: (race.uid ?? 'sim') as never, weekendId: `w-${race.uid ?? 'sim'}` },
    round: `w-${race.uid ?? 'sim'}`,
    feedCar: carId(0),
    kind: race.kind ?? 'race',
    startedAt: '2026-11-20T18:00:00Z',
    projection,
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(laps, 0), raceLength: 'unknown' },
    track: known(PASS_TRACK, 0),
    association: race.association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
  return { slice, planted };
}

/** An association of `ai.length` car slots on track `track`: cars by slot, AI drivers and persons as given (null: none). */
export const associationOf = (ai: readonly (ProfileId | null)[], human: readonly (ProfileId | null)[] = ai.map(() => null), track: ProfileId = 'track:3'): Association => ({
  track,
  car: ai.map((_, slot) => `car:${slot}`),
  tyre: { 16: 'tyre:16' },
  aiDriver: [...ai],
  humanDriver: [...human],
});

/** Every `every`-th trial a pass (the first at trial `every`): a pass share of 1 / every, deterministic. */
export const everyNth = (every: number): ((t: Trial) => boolean) => {
  let n = 0;
  return () => {
    n += 1;
    return n % every === 0;
  };
};

/** The pass share of a race's planted trials over the pairs `which` (default: all). */
export const shareOf = (planted: Planted, which?: readonly number[]): number => {
  const ps = which === undefined ? planted : which.map((k) => planted[k] as Planted[number]);
  const trials = ps.reduce((n, p) => n + p.trials.length, 0);
  const passes = ps.reduce((n, p) => n + p.passes.length, 0);
  return passes / trials;
};

// ---------------------------------------------------------------------------------------------------------------------
// The resolved values (as a run snapshot or the stage before holds them)

/** A population value and its between spread (`<key>.tauBetween`). */
type Pop = { value: number; total: number; tauBetween: number };

/** The planted levels of the pass difficulty (logOdds): τ_W, τ_S. */
export const DIFFICULTY_TAUS = { round: 0.3, session: 0.3 };
/** The track population of the pass difficulty. */
export const DIFFICULTY_POP: Pop = { value: 2.0, total: 0.3, tauBetween: 0.5 };
/** The planted levels of a driver's racecraft (logOdds): τ_W, τ_S. */
export const RACECRAFT_TAUS = { round: 0.25, session: 0.25 };
/** The driver populations of racecraft: AI drivers' parent is the zero point ai-racecraft-0 (0 ± the AI between spread); persons' driver defaults'. */
export const RACECRAFT_POP: { ai: Pop; human: Pop } = { ai: { value: 0, total: 0.1, tauBetween: 0.4 }, human: { value: 0.3, total: 0.2, tauBetween: 0.5 } };

/** `key`'s value and its generated spreads (R61) in one population profile. */
const popEntries = (key: EntryKey, p: Pop, taus: { round: number; session: number }): Record<EntryKey, ProfileValue> => ({
  [key]: pv(p.value, p.total),
  [`${key}.tauBetween`]: pv(p.tauBetween, 0),
  [`${key}.tauRound`]: pv(taus.round, 0.1 * taus.round),
  [`${key}.tauSession`]: pv(taus.session, 0.1 * taus.session),
  [`${key}.tauRound.tauBetween`]: pv(0.5, 0),
  [`${key}.tauSession.tauBetween`]: pv(0.5, 0),
});

export const DIFFICULTY_VALUES: ProfileValues = { 'track:population': popEntries(DIFFICULTY_KEY, DIFFICULTY_POP, DIFFICULTY_TAUS) };
export const RACECRAFT_VALUES: ProfileValues = {
  'driver:ai-population': popEntries(RACECRAFT_KEY, RACECRAFT_POP.ai, RACECRAFT_TAUS),
  'driver:defaults': popEntries(RACECRAFT_KEY, RACECRAFT_POP.human, RACECRAFT_TAUS),
};

/** `a` and `b` merged by profile (`b`'s entries win). */
export const mergeValues = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, v] of Object.entries(s)) out[p] = { ...(out[p] ?? {}), ...v };
  return out;
};

/** A read giving `track:3` the pass difficulty `difficulty` and each driver in `racecraft` its racecraft (default 0 for any other driver). */
export const readOf =
  (o: { difficulty?: number; racecraft?: Readonly<Record<ProfileId, number>> } = {}) =>
  (profile: ProfileId, key: EntryKey): ProfileValue | undefined => {
    if (key === DIFFICULTY_KEY && profile.startsWith('track:')) return pv(o.difficulty ?? DIFFICULTY_POP.value, 0.05);
    if (key === RACECRAFT_KEY && profile.startsWith('driver:')) return pv(o.racecraft?.[profile] ?? 0, 0.05);
    return undefined;
  };

// ---------------------------------------------------------------------------------------------------------------------
// The simulated draws (math §3.2, §8.1): four following pairs, three races each a round of its own

export const SIM_LAPS = 20;
const SIM_RACES = 3;
const SIM_PAIRS = 4;
/** The followers' advantages are drawn from this range (ms) per pair and race. */
const ADVANTAGE_MS: readonly [number, number] = [300, 1_200];

/** The AI drivers of the simulated field: leaders `driver:ai:1x`, followers `driver:ai:2x`; the person follows in pair 3 of the racecraft draws. */
export const SIM_LEADERS: readonly ProfileId[] = Array.from({ length: SIM_PAIRS }, (_, k) => `driver:ai:1${k}`);
export const SIM_FOLLOWERS: readonly ProfileId[] = Array.from({ length: SIM_PAIRS }, (_, k) => `driver:ai:2${k}`);
export const SIM_PERSON: ProfileId = 'driver:person:p1';

const advantageOf = (rng: Rng): number => Math.round(ADVANTAGE_MS[0] + (ADVANTAGE_MS[1] - ADVANTAGE_MS[0]) * rng.next());

/** A level draw: the round's and the session's (every race a round of its own). */
const levelDraw = (rng: Rng, taus: { round: number; session: number }): number => Math.hypot(taus.round, taus.session) * normal(rng);

/** The slots of the simulated pairs: leaders AI-driven, followers as given. */
const simAssociation = (followers: readonly ({ ai: ProfileId } | { human: ProfileId })[], track: ProfileId): Association =>
  associationOf(
    followers.flatMap((f, k) => [SIM_LEADERS[k] as ProfileId, 'ai' in f ? f.ai : null]),
    followers.flatMap((f) => [null, 'human' in f ? f.human : null]),
    track,
  );

/**
 * One draw of the pass difficulty: track 3's true difficulty (its population's value ± its between spread), per race its
 * session value (± its two levels); four AI followers each with a learned racecraft (± the AI between spread, held in
 * the draw's values: the difficulty's observation subtracts it, R44); each held zone a pass with the planted chance.
 * Truth: track 3's difficulty; session truth: each race's.
 */
export function simulateDifficulty(rng: Rng, uid = 'd', o: { races?: number } = {}): Simulated {
  const difficulty = DIFFICULTY_POP.value + DIFFICULTY_POP.tauBetween * normal(rng);
  const racecraft = Object.fromEntries(SIM_FOLLOWERS.map((d) => [d, RACECRAFT_POP.ai.tauBetween * normal(rng)]));
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (let r = 0; r < (o.races ?? SIM_RACES); r++) {
    const ds = difficulty + levelDraw(rng, DIFFICULTY_TAUS);
    const pairs: Pair[] = SIM_FOLLOWERS.map((d) => {
      const advantageMs = advantageOf(rng);
      const p = passChanceOf(ds, racecraft[d] as number, advantageMs);
      return { advantageMs, pass: () => rng.next() < p };
    });
    sessions.push(passSlice({ pairs, association: simAssociation(SIM_FOLLOWERS.map((ai) => ({ ai })), 'track:3'), laps: SIM_LAPS, uid: `${uid}-${r}` }).slice);
    sessionTruth.push({ [ref('track:3', DIFFICULTY_KEY)]: ds });
  }
  const read: ProfileValues = Object.fromEntries(SIM_FOLLOWERS.map((d) => [d, { [RACECRAFT_KEY]: pv(racecraft[d] as number, 0.05) }]));
  return { truth: { 'track:3': { [DIFFICULTY_KEY]: difficulty } }, sessions, sessionTruth, values: mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES, read) };
}

/** Track 3's pass difficulty in the racecraft draws: fixed (no levels), as the read session value (levelReads) gives it. */
export const RACECRAFT_DIFFICULTY = 2.0;

/**
 * One draw of racecraft: per follower a true racecraft (AI drivers: 0 ± the AI between spread, the zero point
 * ai-racecraft-0; the person in pair 3: driver defaults' value ± its between spread), per race its session value (± its
 * two levels); track 3's pass difficulty fixed at `RACECRAFT_DIFFICULTY` (the draw's values hold it). Truth: each
 * follower's racecraft; session truth: each race's.
 */
export function simulateRacecraft(rng: Rng, uid = 'c', o: { races?: number } = {}): Simulated {
  const followers: ({ ai: ProfileId } | { human: ProfileId })[] = [...SIM_FOLLOWERS.slice(0, SIM_PAIRS - 1).map((ai) => ({ ai })), { human: SIM_PERSON }];
  const ids = followers.map((f) => ('ai' in f ? f.ai : f.human));
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  ids.forEach((id, k) => {
    const pop = k === SIM_PAIRS - 1 ? RACECRAFT_POP.human : RACECRAFT_POP.ai;
    truth[id] = { [RACECRAFT_KEY]: pop.value + pop.tauBetween * normal(rng) };
  });
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const sessionTruth: Record<ValueRef, number>[] = [];
  for (let r = 0; r < (o.races ?? SIM_RACES); r++) {
    const planted: Record<ValueRef, number> = {};
    const pairs: Pair[] = ids.map((id, k) => {
      const rs = (truth[id]?.[RACECRAFT_KEY] as number) + levelDraw(rng, RACECRAFT_TAUS);
      planted[ref(id, RACECRAFT_KEY)] = rs;
      const advantageMs = advantageOf(rng);
      const p = passChanceOf(RACECRAFT_DIFFICULTY, rs, advantageMs);
      return { advantageMs, pass: () => rng.next() < p, ...(k === SIM_PAIRS - 1 && { roles: [{ role: 'human' as const, fromLap: 1 }] }) };
    });
    sessions.push(passSlice({ pairs, association: simAssociation(followers, 'track:3'), laps: SIM_LAPS, uid: `${uid}-${r}` }).slice);
    sessionTruth.push(planted);
  }
  const difficulty: ProfileValues = { 'track:3': { [DIFFICULTY_KEY]: pv(RACECRAFT_DIFFICULTY, 0.05) } };
  return { truth, sessions, sessionTruth, values: mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES, difficulty) };
}

let generated = 0;

/** Arbitrary statistics as `measure` makes them: each the measure of one small simulated race of its own session. */
export const measuredStats = (e: Estimator<unknown>, draw: (rng: Rng, uid: string) => Simulated): fc.Arbitrary<unknown> =>
  fc.integer({ min: 0, max: 1_000_000 }).map((seed) => {
    generated += 1;
    const sim = draw(createRng(seed), `gen-${generated}`);
    return e.measure(sim.sessions[0] as DeepReadonly<SessionSlice>, CTX);
  });

/**
 * A statistic that concerns `profile` and holds no data of it: a race whose association names it for a role it drove
 * no frames in (a driver), or as its track (a track or the track population), with no car on track.
 */
export const noDataOf =
  (e: Estimator<unknown>) =>
  (profile: ProfileId): unknown => {
    const isTrack = profile.startsWith('track:');
    const person = profile.startsWith('driver:person:') || profile === 'driver:defaults';
    const association = isTrack ? associationOf([null], [null], profile) : associationOf([person ? null : profile], [person ? profile : null]);
    return e.measure(passSlice({ pairs: [], association, uid: `nodata-${profile}` }).slice, CTX);
  };
