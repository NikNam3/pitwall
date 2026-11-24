// Resolution (C62a): an entry's value in one profile, per value and per spread independently: override, else learned,
// else the declared default. Never a parent's value (C43). A learned value whose `against` names a zero point no longer
// in force, or another reference-set version, resolves stale (math §9.3): flagged, never dropped.
import {
  isDeferred,
  known,
  profileAbove,
  RACE_LENGTHS,
  valueAt,
  type EntryDeclaration,
  type EntryKey,
  type Profile,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type ZeroPoint,
} from '@pitwall/domain';
import { holds } from './defaults.ts';

/** A resolved value (C62a) with what it came from: `override` whenever any part of it is overridden. */
export type ResolvedValue = ProfileValue & { resolvedFrom: 'override' | 'learned' | 'declared' };

/**
 * Whether a learned value's `against` (comma-separated `id[@version]` tokens) differs from the zero points in force: a
 * token naming no zero point in force, or a mean-over zero point with another reference-set version (or none). Without
 * known zero points (`undefined`) nothing is checked.
 */
export function againstDiffers(against: string, zeroPoints: readonly ZeroPoint[] | undefined): boolean {
  if (zeroPoints === undefined) return false;
  return against.split(',').map((t) => t.trim()).filter((t) => t !== '').some((token) => {
    const at = token.indexOf('@');
    const id = at < 0 ? token : token.slice(0, at);
    const version = at < 0 ? undefined : token.slice(at + 1);
    const zeroPoint = zeroPoints.find((z) => z.id === id);
    if (zeroPoint === undefined) return true;
    const inForce = 'meanOver' in zeroPoint.on ? zeroPoint.on.meanOver.version : undefined;
    return version !== inForce;
  });
}

/** Whether a learned value is stale: flagged so, or learned against other zero points than those in force. */
export function isStaleValue(value: ProfileValue, zeroPoints: readonly ZeroPoint[] | undefined): boolean {
  return value.stale || (value.source.kind === 'learned' && againstDiffers(value.source.against, zeroPoints));
}

/** `entry`'s value in `profile`, with `declared` its declared default there. */
export function resolveValue(entry: EntryDeclaration, profile: Profile, declared: ProfileValue, zeroPoints: readonly ZeroPoint[] | undefined): ResolvedValue {
  const stored = profile.values[entry.key];
  const learned = stored === undefined ? undefined : isStaleValue(stored, zeroPoints) && !stored.stale ? { ...stored, stale: true } : stored;
  const base: ResolvedValue = learned === undefined ? { ...declared, resolvedFrom: 'declared' } : { ...learned, resolvedFrom: 'learned' };
  const override = profile.overrides[entry.key];
  if (override === undefined) return base;
  // An overridden value over an unknown one (a track without its file) takes the declared spread, not the unknown's 0.
  const spreadOf = base.value.known || override.value === undefined ? base : { total: entry.declared.spread, own: entry.declared.spread };
  const total = override.total ?? spreadOf.total;
  const own = override.total === undefined ? spreadOf.own : spreadOf.total > 0 ? (spreadOf.own * override.total) / spreadOf.total : override.total;
  return {
    ...base,
    value: override.value === undefined ? base.value : known(override.value, 0),
    total, own,
    source: { kind: 'override', note: override.note },
    resolvedFrom: 'override',
  };
}

/** What resolving one profile reads: the declared entries and zero points, the declared default, any profile by id. */
export type ProfileResolution = {
  entries: readonly EntryDeclaration[];
  zeroPoints: readonly ZeroPoint[] | undefined;
  declared: (entry: EntryDeclaration, id: ProfileId) => ProfileValue;
  profile: (id: ProfileId) => Profile;
};

/** A per-setting key `<key>#<rl>` (R68) split into its pooled key and setting; `undefined` for any other key. */
const SETTING_KEY = new RegExp(`^(.+)#(${RACE_LENGTHS.join('|')})$`);
const settingOf = (key: EntryKey): { pooled: EntryKey; rl: RaceLength } | undefined => {
  const m = SETTING_KEY.exec(key);
  return m === null ? undefined : { pooled: m[1] as EntryKey, rl: m[2] as RaceLength };
};

/** Every entry profile `id` holds, each resolved alone (`resolveValue`). */
function resolveEach(id: ProfileId, r: ProfileResolution): Record<EntryKey, ResolvedValue> {
  const profile = r.profile(id);
  const out: Record<EntryKey, ResolvedValue> = {};
  for (const entry of r.entries) if (holds(entry, id)) out[entry.key] = resolveValue(entry, profile, r.declared(entry, id), r.zeroPoints);
  return out;
}

/**
 * Every value of every entry profile `id` holds, resolved (C62a), the one rule of the store, the check and so the run
 * snapshot. A per-setting value `<key>#<rl>` neither learned nor overridden has no data of its own (R76, C86): it is
 * `valueAt`'s, its parent the pooled `<key>` as this profile resolves it, widened by the `<key>.raceLengthBetween` of
 * the role's own population (the profile itself where it holds one, else the profile above it: an AI driver's the AI
 * driver population's, a person's driver defaults'; review N3, N4). A deferred one keeps its declared default (R31, R57).
 */
export function resolveProfile(id: ProfileId, r: ProfileResolution): Record<EntryKey, ResolvedValue> {
  const values = resolveEach(id, r);
  let above: Record<EntryKey, ResolvedValue> | undefined;
  const betweenOf = (pooled: EntryKey): number | undefined => {
    const key = `${pooled}.raceLengthBetween`;
    let v = Object.hasOwn(values, key) ? values[key] : undefined;
    if (v === undefined) {
      const up = profileAbove(id);
      if (up === null) return undefined;
      above ??= resolveEach(up, r);
      v = Object.hasOwn(above, key) ? above[key] : undefined;
    }
    return v !== undefined && v.value.known ? v.value.value : undefined;
  };
  for (const entry of r.entries) {
    const setting = settingOf(entry.key);
    const own = Object.hasOwn(values, entry.key) ? values[entry.key] : undefined;
    if (setting === undefined || own === undefined || own.resolvedFrom !== 'declared' || isDeferred(entry, id, entry.key)) continue;
    const pooled = Object.hasOwn(values, setting.pooled) ? values[setting.pooled] : undefined;
    const between = betweenOf(setting.pooled);
    if (pooled === undefined || between === undefined) continue;
    values[entry.key] = { ...valueAt({ [setting.pooled]: pooled }, setting.pooled, setting.rl, between), resolvedFrom: pooled.resolvedFrom };
  }
  return values;
}
