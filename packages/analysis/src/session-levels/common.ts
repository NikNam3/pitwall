// What `session-levels`' two estimators share (race model Plan 2 E5, E8): the keys, a lap's tyre profile and mean wear,
// a frame's role, a per-setting key, the declared defaults and the τ priors.
import { ActualCompound, actualCompoundFromCode, isPerRaceLength, known, type Association, type EntryKey, type LapRecord, type ProfileId, type ProfileValue, type RaceLength, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import type { TauPosterior, TauPrior } from '../shared/estimation/index.ts';
import { LOSS_CURVE_KNOTS_PCT } from '../shared/lap-formula/index.ts';

export const UNIT = 'session-levels';
export const VERSION = 1;
export const POPULATION: ProfileId = 'track:population';
export const AI_POPULATION: ProfileId = 'driver:ai-population';

export const TAU_SESSION_ID = 'session-levels.tau-session';
export const LEVELS_ID = 'session-levels.levels';
/** γ and evolution: one block (E4), the estimator both read. */
export const FUEL_EVOLUTION_ID = 'track-evolution.fuel-evolution';

export const BASE = 'session-levels.base';
export const TAU_S = 'session-levels.base.tauSession';
export const TAU_S_BETWEEN = 'session-levels.base.tauSession.tauBetween';
export const TAU_W = 'session-levels.base.tauRound';
export const TAU_W_BETWEEN = 'session-levels.base.tauRound.tauBetween';
export const BASE_BETWEEN = 'session-levels.base.tauBetween';
export const DELTA = 'session-levels.difficultySlope';

export const EVOLUTION = 'track-evolution.evolution';
export const FUEL_EFFECT = 'track-evolution.fuelEffect';
export const CAR_OFFSET = 'car-pace.offset';
export const DRIVER_OFFSET = 'driver-pace.offset';
export const DIFFICULTY_SLOPE = 'driver-pace.difficultySlope';
export const RACE_MODE = 'driver-pace.raceMode';
export const FRESH_OFFSET = 'tyre-pace.freshOffset';
export const LOSS_SCALE = 'tyre-pace.lossScale';
export const CURVE_KEYS: readonly EntryKey[] = LOSS_CURVE_KNOTS_PCT.map((knot) => `tyre-pace.lossCurve.${knot}`);
export const WARMUP_KEYS = ['tyre-warmup.lap1', 'tyre-warmup.lap2'] as const;

export const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

export const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => {
  const at = ref.indexOf('|');
  return [ref.slice(0, at), ref.slice(at + 1)];
};

export const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the tyre role's key (C62c). */
const CODE_OF: ReadonlyMap<string, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/** The tyre profile the association names for a lap's compound; null where it names none. */
export const tyreOf = (association: DeepReadonly<Association>, lap: DeepReadonly<LapRecord>): ProfileId | null => {
  const code = CODE_OF.get(lap.actualCompound);
  if (code === undefined) return null;
  return (Object.hasOwn(association.tyre, code) ? association.tyre[code] : null) ?? null;
};

/** The mean of a lap's four corners' wear at its start; undefined where one is unknown (C8). */
export const wearOf = (lap: DeepReadonly<LapRecord>): number | undefined => {
  const w = lap.wearAtStartPct;
  if (!w.fl.known || !w.fr.known || !w.rl.known || !w.rr.known) return undefined;
  return (w.fl.value + w.fr.value + w.rl.value + w.rr.value) / 4;
};

/** Whether one of a role's frame ranges (the slice's role frames) holds `frame`. */
export const covers = (ranges: DeepReadonly<SessionSlice>['roleFrames'][number]['ai'] | undefined, frame: number): boolean => {
  for (const r of ranges ?? []) if (r.from <= frame && (r.to === undefined || frame < r.to)) return true;
  return false;
};

/** The key a session at setting `rl` reads (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
export const keyAt = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** An entry's declared default (`value ± spread`). */
export const declaredOf = (key: EntryKey): { value: number; spread: number; note: string } => {
  const d = entryOf(key)?.declared;
  if (d === undefined || !('value' in d) || !d.value.known) throw new Error(`session-levels: ${key} has no declared default`);
  return { value: d.value.value, spread: d.spread, note: d.from.note };
};

/** A root's declared default as a value (C86: no data → exactly it). */
export const declaredValue = (key: EntryKey): ProfileValue => {
  const d = declaredOf(key);
  return { value: known(d.value, 0), total: d.spread, own: d.spread, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from: d.note }, stale: false };
};

const Z95 = 1.959963984540054;

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
export const priorOf = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: (Math.log(p.hi) - Math.log(p.lo)) / (2 * Z95) });
