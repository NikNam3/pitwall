// What `race-interaction`'s estimators measure in one session (race model Plan 2 E17; math §2.8; R31, R44, R57, R60;
// C26, C31, C39, C43, C62c): the held braking zones of the unit's one episode rule (`episodesOf`, C43), each with its
// follower's driver role and profile, its pace advantage (raw field residuals over free-air laps, ruling Q5 (a)),
// whether DRS led into it and whether the follower passed. A zone lies on its follower's lap, which describes the frame
// that ends it (C26): the zone belongs to the role whose frames hold the frame before it (the slice's role frames, from
// `roleFramesOf`, C39); an unassigned human role is driver defaults' (C62c). Wet zones teach nothing (R31, R57); only a
// race teaches these entries (`teaches: ['race']`): another session names its profiles with no zone. Raw zones per
// session (quick, C31.1); `measure` reads no learned value (C31).
import { currentLaps, type CarId, type LapRecord, type ProfileId, type SessionRef } from '@pitwall/domain';
import type { DeepReadonly, EstimatorCtx, FrameRange, SessionSlice } from '@pitwall/engine/readers';
import { DRIVER_NOISE_CONFIG } from '../driver-noise/config.ts';
import { configOf as sectionConfigOf } from '../shared/config-of.ts';
import { configOf } from './bands.ts';
import { episodesOf } from './episodes.ts';

/** Driver defaults: what an unassigned human role reads and teaches (C62c). */
export const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** One held braking zone: its follower's role and profile, the pace advantage (ms), DRS, and whether it passed. */
export type ZoneRow = { profile: ProfileId; role: 'ai' | 'human'; advantageMs: number; drs: boolean; passed: boolean };

/**
 * One session's zones: its ref, its round (its weekend id), its age weight (1 when measured), the track profile its
 * association names, every driver profile its roles name (data or none), and its dry held zones in order.
 */
export type SessionZones = { ref: SessionRef; round: string; weight: number; track: ProfileId | null; drivers: readonly ProfileId[]; rows: readonly ZoneRow[] };

/** The statistic: one entry per session, in the order combined. */
export type ZoneStat = readonly SessionZones[];

const covers = (r: DeepReadonly<FrameRange>, frame: number): boolean => r.from <= frame && (r.to === undefined || frame < r.to);

/** Every driver profile the slice's roles name (the AI and the assigned human roles). */
function namedDrivers(slice: DeepReadonly<SessionSlice>): ProfileId[] {
  const named = new Set<ProfileId>();
  for (const p of slice.association.aiDriver) if (p !== null) named.add(p);
  for (const p of slice.association.humanDriver) if (p !== null) named.add(p);
  return [...named];
}

/** The role and profile that drove `car` up to `frame` (the frame before it, C26); undefined where no role's frames hold it or the AI role names no profile. */
function roleAt(slice: DeepReadonly<SessionSlice>, car: CarId, frame: number): { role: 'ai' | 'human'; profile: ProfileId } | undefined {
  const frames = slice.roleFrames.find((r) => r.car === car);
  if (frames === undefined) return undefined;
  const before = frame - 1;
  if (frames.ai.some((x) => covers(x, before))) {
    const profile = slice.association.aiDriver[car] ?? null;
    return profile === null ? undefined : { role: 'ai', profile };
  }
  if (frames.human.some((x) => covers(x, before))) return { role: 'human', profile: slice.association.humanDriver[car] ?? DRIVER_DEFAULTS };
  return undefined;
}

/** One session's zones (see the file header). */
export function measureZones(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx): SessionZones {
  const rows: ZoneRow[] = [];
  const drivers = namedDrivers(slice);
  const out: SessionZones = { ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }, round: slice.ref.weekendId, weight: 1, track: slice.association.track ?? null, drivers, rows };
  if (slice.kind !== 'race' || !slice.track.known) return out;
  const freeAirGapMs = sectionConfigOf(DRIVER_NOISE_CONFIG, { config: ctx.config }).freeAirGapMs;
  const episodes = episodesOf({ history: slice.projection }, slice.track.value, configOf(ctx.config), freeAirGapMs);
  if (episodes.length === 0) return out;
  // the frame each follower lap describes (C25: the current laps)
  const lapFrame = new Map<number, number>();
  for (const lap of currentLaps(slice.projection.laps as readonly LapRecord[])) lapFrame.set(lap.carId * 10_000 + lap.lapNumber, lap.frame);
  for (const episode of episodes) {
    for (const zone of episode.zones) {
      if (zone.wet) continue;
      const frame = lapFrame.get(episode.follower * 10_000 + zone.lap);
      if (frame === undefined) continue;
      const who = roleAt(slice, episode.follower, frame);
      if (who === undefined) continue;
      rows.push({ profile: who.profile, role: who.role, advantageMs: zone.advantageMs, drs: zone.drs, passed: zone.passed });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The statistic's algebra: per session, concatenated; exact to subtract

export const combineZones = (a: ZoneStat, b: ZoneStat): ZoneStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);

/** Every session's age weight × `factor` (math §9.6, R26). */
export const discountZones = (s: ZoneStat, factor: number): ZoneStat => (factor === 1 ? s : s.map((e) => ({ ...e, weight: e.weight * factor })));

/** `a` without `b`'s sessions at its end (leave sessions out, exact); `b` must be `a`'s last entries, else a bug: throws. */
export function dropZones(a: ZoneStat, b: ZoneStat): ZoneStat {
  if (b.length > a.length) throw new Error('race-interaction: subtracting more sessions than the statistic holds');
  const at = a.length - b.length;
  b.forEach((entry, i) => {
    const mine = a[at + i] as SessionZones;
    if (mine.ref.sessionUid !== entry.ref.sessionUid || mine.ref.weekendId !== entry.ref.weekendId || mine.weight !== entry.weight) throw new Error('race-interaction: subtracting a session the statistic does not end with');
  });
  return a.slice(0, at);
}
