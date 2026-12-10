// Identifiability (race model Plan 2 Task M7a; math §9.5; R63, R64; C86; supervisor ruling Q1 a): a value whose
// estimate equals its prior exactly, value and spread (a coefficient whose input never varied in its data), learned
// nothing of its own: it is saved as its parent ± spread, flagged `noData`. No minimum of data anywhere (R64).
import { profileKindOf, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { Estimator, ReadValue } from '@pitwall/engine/readers';

/** Equal up to float rounding (the estimate's arithmetic on the prior alone). */
const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * The parent `estimate` started `profile`'s `key` from, as the estimator declares it per kind of profile (C62a): a key
 * of a profile (`self`: the same one), a root (none, or a rating default: the profile's own declared default); a zero
 * point has no declared value to compare with (undefined).
 */
export function parentOf(e: Estimator<unknown>, root: EntryKey, profile: ProfileId, key: EntryKey, declared: ReadValue): ProfileValue | undefined {
  let kind;
  try {
    kind = profileKindOf(profile);
  } catch {
    return undefined;
  }
  const ref = e.parents[root]?.[kind];
  // a file parent (R85) starts, like a rating, from the profile's own declared default (its file value); a filed track
  // without data the estimator flags itself (its file value × the correction this fit learned, `noData`), so no
  // declared correction enters here
  if (ref === undefined || ref === null || 'rating' in ref || 'file' in ref) return declared(profile, key);
  if ('zeroPoint' in ref) return undefined;
  return declared(ref.profile === 'self' ? profile : ref.profile, key === root ? ref.key : key);
}

/** Whether `v` is its parent exactly (value and spread): no data of its own (R63). */
export function isNoData(v: ProfileValue, parent: ProfileValue | undefined): boolean {
  if (parent === undefined || !parent.value.known || !v.value.known) return false;
  return same(v.value.value, parent.value.value) && same(v.total, parent.total);
}
