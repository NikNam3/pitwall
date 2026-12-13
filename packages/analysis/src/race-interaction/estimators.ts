// `race-interaction`'s estimators (race model Plan 2 E17; math §2.8, §3.2, §4.3, §8.1; design §6, §8; R31, R44, R57,
// R60, R61, R65; C26, C31, C39, C43, C62a, C86; rulings Q1–Q5 (a)):
//  - `race-interaction.pass-difficulty` (kind 1, a track's): the field's passes per held braking zone against the pace
//    advantage, per session the shared logistic family's one-parameter capped fit (the cap, the slope and the DRS factor
//    fixed from the effective config, C5's curve), each AI-driven follower's learned racecraft subtracted (R44:
//    `subtracts`); human-driven followers never enter (the cut, R60); pooled with its levels (`perSessionPooled`), each
//    track toward the track population (R61, R65). Reads nothing (–); its stored value names each subtracted follower's
//    racecraft (C62a, math §8.1, R44; simulator switch IM3 Q1 a), the racecraft ↔ difficulty cycle §8.1's (I − S)⁻¹.
//  - `race-interaction.racecraft` (kind 1, a driver role's): the driver against the field, its own zones' level at the
//    session's pass difficulty (`levelReads`, R40); pooled the same way, an AI driver toward the zero point
//    ai-racecraft-0 (the AI field's racecraft is 0, math §2.8), a person toward driver defaults; AI drivers and persons
//    alike, solved apart (R60); its stored value names each of its tracks' pass difficulty (C62a; IM3 Q2 a).
// Both read the unit's one episode rule (`zones.ts` over `held-zones.ts`'s fold of `episodes.ts`'s pieces, C43; in a
// run this session through the held-zones calculator, M8's `liveFrom`). Only races teach them; wet zones never
// (R31, R57). Raw zones per session: quick (C31.1).
import { profileKindOf, type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ValueRef } from '@pitwall/domain';
import type { CalculatorId, ChangeTrigger, DeepReadonly, Estimator, EstimatorCtx, EstimatorId, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { secantOf } from '../shared/refine/secant.ts';
import { difficultyFit, fixedCurveOf, racecraftFit } from './curve.ts';
import { keysOf, poolGroup, refOf, type Member, type PooledSession } from './pooling.ts';
import { RACE_INTERACTION_ZONES, zonesStatistic } from './zones-calculator.ts';
import { combineZones, discountZones, dropZones, DRIVER_DEFAULTS, measureZones, type SessionZones, type ZoneStat } from './zones.ts';

/** How an estimator's refined calculator reads this session (M8's `refinedCalculator` spec): its live triggers and `liveFrom` (round 2: the held-zones calculator's output). */
export type RaceInteractionLive = { live: readonly ChangeTrigger[]; liveFrom?: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown } };

export const PASS_DIFFICULTY = 'race-interaction.pass-difficulty';
export const RACECRAFT = 'race-interaction.racecraft';

const DIFFICULTY_KEY: EntryKey = 'race-interaction.passDifficulty';
const RACECRAFT_KEY: EntryKey = 'race-interaction.racecraft';

const TRACK_POPULATION: ProfileId = 'track:population';
const AI_POPULATION: ProfileId = 'driver:ai-population';
/** The zero point of an AI driver's racecraft (ai-racecraft-0): the AI field's racecraft (math §2.8). */
const AI_RACECRAFT_ZERO = 'ai-racecraft-0';
const AI_RACECRAFT_ZERO_VALUE = 0;

/** The generated spreads of a kind-1 entry: every one of its keys. */
const entriesOf = (key: EntryKey): EntryKey[] => {
  const k = keysOf(key);
  return [key, k.tauRound, k.tauSession, k.tauRoundBetween, k.tauSessionBetween, k.tauBetween];
};

/** Entry-keys §3, `race-interaction.passDifficulty`: a track's value and τs toward the track population's same key; the population's own keys and every between spread roots. */
const difficultyParents = (): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(DIFFICULTY_KEY);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ track: { profile: TRACK_POPULATION, key: x }, trackPopulation: null });
  const root = { trackPopulation: null };
  return {
    [DIFFICULTY_KEY]: shrinking(DIFFICULTY_KEY),
    [k.tauRound]: shrinking(k.tauRound),
    [k.tauSession]: shrinking(k.tauSession),
    [k.tauRoundBetween]: root,
    [k.tauSessionBetween]: root,
    [k.tauBetween]: root,
  };
};

/** Entry-keys §3, `race-interaction.racecraft`: an AI driver's value the zero point ai-racecraft-0, a person's driver defaults'; each profile's τs toward its population's; the populations' keys and every between spread roots. */
const racecraftParents = (): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(RACECRAFT_KEY);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ aiDriver: { profile: AI_POPULATION, key: x }, person: { profile: DRIVER_DEFAULTS, key: x }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [RACECRAFT_KEY]: { aiDriver: { zeroPoint: AI_RACECRAFT_ZERO }, person: { profile: DRIVER_DEFAULTS, key: RACECRAFT_KEY }, aiPopulation: null, driverDefaults: null },
    [k.tauRound]: shrinking(k.tauRound),
    [k.tauSession]: shrinking(k.tauSession),
    [k.tauRoundBetween]: root,
    [k.tauSessionBetween]: root,
    [k.tauBetween]: root,
  };
};

/** A read value's number (at `session` where given, R40); a missing one is a bug (C3): the run snapshot, or the stage before, holds every value an observation subtracts. */
const numberOf = (read: ReadValue, profile: ProfileId, key: EntryKey, session?: SessionZones['ref']): number => {
  const v = read(profile, key, session);
  if (v === undefined || !v.value.known) throw new Error(`race-interaction: no ${key} for ${profile}`);
  return v.value.value;
};

/** Whether a driver profile pulls toward the AI driver population's side (an AI driver, or that population itself). */
const isAiDriver = (p: ProfileId): boolean => {
  const kind = profileKindOf(p);
  return kind === 'aiDriver' || kind === 'aiPopulation';
};

/** The ref of a session (its uid and weekend id). */
const sessionOf = (e: SessionZones): PooledSession['ref'] => e.ref;

/** The statistic's algebra and its quick kind: one entry per session (raw zones). */
const algebra = {
  kind: 'quick' as const,
  version: 1,
  measure: (slice: Parameters<typeof measureZones>[0], ctx: EstimatorCtx): ZoneStat => [measureZones(slice, ctx)],
  empty: [] as ZoneStat,
  combine: combineZones,
  subtract: dropZones,
  discount: discountZones,
  fromValue: (): ZoneStat => [],
};

// ---------------------------------------------------------------------------------------------------------------------
// The pass difficulty

/** A session's pooled value from its one-session fit. */
const pooledOf = (e: SessionZones, fit: { value: number; variance: number }): PooledSession => ({ centre: { value: fit.value, se: Math.sqrt(fit.variance) }, weight: e.weight, round: e.round, ref: sessionOf(e) });

/** A read value's number, own and total spread (read without a session: the learned value, IM3 ruling Q2 a). */
const learnedOf = (read: ReadValue, profile: ProfileId, key: EntryKey): { ref: ValueRef; key: EntryKey; x: number; own: number; total: number } => {
  const x = numberOf(read, profile, key);
  const v = read(profile, key) as NonNullable<ReturnType<ReadValue>>;
  return { ref: refOf(profile, key), key, x, own: v.own, total: v.total };
};

const passDifficulty: Estimator<ZoneStat> = {
  ...algebra,
  id: PASS_DIFFICULTY,
  unit: 'race-interaction',
  entries: entriesOf(DIFFICULTY_KEY),
  isolatedBy:
    "the field's passes per held braking zone (the unit's episode rule) against the pace advantage in a dry race: the level of C5's capped curve, cap, slope and DRS factor the effective config's, each AI-driven follower's learned racecraft subtracted; human-driven followers never enter",
  reads: [],
  subtracts: [RACECRAFT_KEY],
  parents: difficultyParents(),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const curve = fixedCurveOf(ctx.config);
    const byTrack = new Map<ProfileId, SessionZones[]>();
    for (const e of s) if (e.track !== null) byTrack.set(e.track, [...(byTrack.get(e.track) ?? []), e]);
    if (byTrack.size === 0) return out;
    // each track's sessions at the AI followers' learned racecraft (R44 `subtracts`); its stored value names each of those
    // reads (C62a): the secant moves that follower's racecraft in every session it follows in
    const members: Member[] = [...byTrack].map(([id, es]) => {
      const racecraftOf = (p: string): number => numberOf(read, p, RACECRAFT_KEY);
      const fits = es.map((e) => difficultyFit(e.rows, curve, racecraftOf));
      const sessions = es.flatMap((e, i) => {
        const fit = fits[i];
        return fit === undefined ? [] : [pooledOf(e, fit)];
      });
      const followers = [...new Set(fits.flatMap((f) => (f === undefined ? [] : [...f.followers])))].sort();
      const reads = followers.map((p) => ({
        ...learnedOf(read, p, RACECRAFT_KEY),
        sessionsAt: (by: number): PooledSession[] =>
          es.flatMap((e, i) => {
            const fit = fits[i];
            if (fit === undefined) return [];
            if (!fit.followers.has(p)) return [pooledOf(e, fit)];
            const moved = difficultyFit(e.rows, curve, (q) => racecraftOf(q) + (q === p ? by : 0));
            return moved === undefined ? [] : [pooledOf(e, moved)];
          }),
      }));
      return { id, sessions, reads };
    });
    poolGroup(out, { key: DIFFICULTY_KEY, population: TRACK_POPULATION, named: [...byTrack.keys()], members, prior, hyper: ctx.hyper, parent: { kind: 'population' } });
    return out;
  },
  observe: (s, read, ctx) => {
    const values: Record<ValueRef, Observation> = {};
    const byTrack = new Map<ProfileId, SessionZones['rows'][number][]>();
    for (const e of s) if (e.track !== null) byTrack.set(e.track, [...(byTrack.get(e.track) ?? []), ...e.rows]);
    const curve = fixedCurveOf(ctx.config);
    for (const [track, rows] of byTrack) {
      const fit = difficultyFit(rows, curve, (p) => numberOf(read, p, RACECRAFT_KEY));
      if (fit === undefined) continue;
      // its sensitivity to each follower's read racecraft: the §8.1 secant of two fits over that value's own spread, within its range
      const sensitivities: Record<ValueRef, number> = {};
      for (const p of fit.followers) {
        const x = numberOf(read, p, RACECRAFT_KEY);
        const own = (read(p, RACECRAFT_KEY) as NonNullable<ReturnType<ReadValue>>).own;
        const moved = (by: number): number => difficultyFit(rows, curve, (q) => numberOf(read, q, RACECRAFT_KEY) + (q === p ? by : 0))?.value ?? Number.NaN;
        sensitivities[refOf(p, RACECRAFT_KEY)] = secantOf(moved, x, own, RACECRAFT_KEY, fit.value);
      }
      values[refOf(track, DIFFICULTY_KEY)] = { kind: 'normal', value: fit.value, variance: fit.variance, df: Math.max(0, fit.zones - 1), sensitivities };
    }
    return { values, blocks: [] };
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Racecraft

/**
 * A session's racecraft of `profile` from its own zones, at that session's own pass difficulty (read at the session,
 * D11) shifted by `by`, or undefined where it gives none.
 */
const sessionRacecraft = (e: SessionZones, profile: ProfileId, read: ReadValue, ctx: EstimatorCtx, by = 0) => {
  if (e.track === null) return undefined;
  const rows = e.rows.filter((r) => r.profile === profile);
  if (rows.length === 0) return undefined;
  return racecraftFit(rows, fixedCurveOf(ctx.config), numberOf(read, e.track, DIFFICULTY_KEY, e.ref) + by);
};

/** Every driver profile the statistic names: its roles' and every profile a zone belongs to (an unassigned human role: driver defaults). */
const namedDrivers = (s: ZoneStat): ProfileId[] => {
  const named = new Set<ProfileId>();
  for (const e of s) {
    for (const p of e.drivers) named.add(p);
    for (const r of e.rows) named.add(r.profile);
  }
  return [...named];
};

const racecraft: Estimator<ZoneStat> = {
  ...algebra,
  id: RACECRAFT,
  version: 2,
  unit: 'race-interaction',
  entries: entriesOf(RACECRAFT_KEY),
  isolatedBy:
    "a driver role's passes per held braking zone as follower (the unit's episode rule) in a dry race against the field: the level of C5's capped curve over its own zones, at the session's pass difficulty",
  reads: [PASS_DIFFICULTY],
  levelReads: [PASS_DIFFICULTY],
  parents: racecraftParents(),
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const named = namedDrivers(s);
    // AI drivers and persons alike (R60): solved apart, so a person's zones never move an AI value (the cut)
    for (const [population, parent] of [
      [AI_POPULATION, { kind: 'zeroPoint', value: AI_RACECRAFT_ZERO_VALUE }],
      [DRIVER_DEFAULTS, { kind: 'population' }],
    ] as const) {
      const group = named.filter((p) => isAiDriver(p) === (population === AI_POPULATION));
      if (group.length === 0) continue;
      // each profile's sessions at their tracks' pass difficulty; its stored value names each track's (C62a): the secant
      // at the learned value, its own spread the step, moving every session on that track by the same shift (IM3 Q2 a)
      const members: Member[] = group.map((id) => {
        const sessionsAt = (track: ProfileId | null, by: number): PooledSession[] =>
          s.flatMap((e): PooledSession[] => {
            const fit = sessionRacecraft(e, id, read, ctx, e.track === track ? by : 0);
            return fit === undefined ? [] : [pooledOf(e, fit)];
          });
        const sessions = sessionsAt(null, 0);
        const fitted = new Set(sessions.map((x) => `${x.ref.sessionUid}@${x.ref.weekendId}`));
        const tracks = [...new Set(s.flatMap((e) => (e.track !== null && fitted.has(`${e.ref.sessionUid}@${e.ref.weekendId}`) ? [e.track] : [])))].sort();
        return {
          id,
          sessions,
          reads: tracks.map((track) => ({ ...learnedOf(read, track, DIFFICULTY_KEY), sessionsAt: (by: number) => sessionsAt(track, by) })),
        };
      });
      poolGroup(out, { key: RACECRAFT_KEY, population, named: group, members, prior, hyper: ctx.hyper, parent });
    }
    return out;
  },
  observe: (s, read, ctx) => {
    // each session on its own, at its own pass difficulty (D11); a profile in several sessions: their fits by precision
    type Fit = { value: number; variance: number; df: number; ref: ValueRef };
    const fits = new Map<ProfileId, Fit[]>();
    for (const e of s) {
      if (e.track === null) continue;
      for (const profile of new Set(e.rows.map((r) => r.profile))) {
        const fit = sessionRacecraft(e, profile, read, ctx);
        if (fit === undefined) continue;
        fits.set(profile, [...(fits.get(profile) ?? []), { value: fit.value, variance: fit.variance, df: Math.max(0, fit.zones - 1), ref: refOf(e.track, DIFFICULTY_KEY) }]);
      }
    }
    const values: Record<ValueRef, Observation> = {};
    for (const [profile, xs] of fits) {
      const precision = xs.reduce((a, x) => a + 1 / x.variance, 0);
      const sensitivities: Record<ValueRef, number> = {};
      for (const x of xs) sensitivities[x.ref] = (sensitivities[x.ref] ?? 0) + 1 / x.variance / precision;
      values[refOf(profile, RACECRAFT_KEY)] = {
        kind: 'normal',
        value: xs.reduce((a, x) => a + x.value / x.variance, 0) / precision,
        variance: 1 / precision,
        df: xs.reduce((a, x) => a + x.df, 0),
        sensitivities,
      };
    }
    return { values, blocks: [] };
  },
};

/** The unit's estimators: `race-interaction.pass-difficulty`, `race-interaction.racecraft` (which reads the difficulty's session value). */
export const RACE_INTERACTION_ESTIMATORS: readonly Estimator<unknown>[] = [passDifficulty, racecraft] as readonly Estimator<unknown>[];

/**
 * Per estimator, its refined calculator's spec (C41, C43): this session's held zones come from the unit's incremental
 * held-zones calculator (`race-interaction-zones`, M8's `liveFrom`; E17 round 2, ruling Q1 (a)), each with its
 * follower's driver role from the live slice; it reruns when what the episode rule reads changes: the laps, the
 * mini-sector crossings and the session-phase and car-status spans (the lap filter).
 */
const LIVE: readonly ChangeTrigger[] = ['laps', 'miniSectors', 'spans:session-phase-race', 'spans:car-status'];
const LIVE_FROM = { unit: RACE_INTERACTION_ZONES, statistic: zonesStatistic };

export const RACE_INTERACTION_LIVE: Readonly<Record<EstimatorId, RaceInteractionLive>> = {
  [PASS_DIFFICULTY]: { live: LIVE, liveFrom: LIVE_FROM },
  [RACECRAFT]: { live: LIVE, liveFrom: LIVE_FROM },
};
