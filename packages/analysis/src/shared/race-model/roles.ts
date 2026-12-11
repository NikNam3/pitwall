// The profiles a car's roles name, as every builder over a source of values reads them (simulator switch Task B; C39,
// C43, C62c, R55): one owner of "the driver profile of the role driving now", so the lap, wear, burn, start, imperfection,
// racecraft and stop builders read the same profile. `rolesOf` (Task A) decided the role (its open car-driver span, else
// `isHumanDriver`) and named an unassigned human role `driver:defaults`.
import { ActualCompound, actualCompoundFromCode, type CarId, type ModelRoles, type NoiseCompound, type ProfileId } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

/** The slicks a session names by visual compound. */
const SLICKS = ['soft', 'medium', 'hard'] as const;

/** The game's code of each actual compound (`actualCompoundFromCode` inverted): the tyre role's key (C62c). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/** The game's code of actual compound `compound` (the association's tyre key); `undefined` for none. */
export const tyreCodeOf = (compound: ActualCompound): number | undefined => CODE_OF.get(compound);

/**
 * The roles with the tyre role of actual compound `code` (game id) naming `tyre`, and the compound it stands under, for a
 * view reader that takes an actual compound (C43: its builder reads a compound's tyre role): the inter (7) and the wet (8)
 * under their own; a slick under the visual compound whose role already names `tyre`, else under the medium (only that
 * compound's role is read).
 */
export function withTyreRole(roles: DeepReadonly<ModelRoles>, code: number, tyre: ProfileId): { roles: DeepReadonly<ModelRoles>; compound: NoiseCompound } {
  const actual = actualCompoundFromCode(code);
  const compound: NoiseCompound =
    actual === ActualCompound.inter ? 'inter'
    : actual === ActualCompound.wet ? 'wet'
    : (SLICKS.find((c) => roles.tyres[c] === tyre) ?? 'medium');
  if (roles.tyres[compound] === tyre) return { roles, compound };
  return { roles: { ...roles, tyres: { ...roles.tyres, [compound]: tyre } }, compound };
}

/** Car `car`'s roles; `null` without a car role (no car runs in the slot). */
export const carRolesOf = (roles: DeepReadonly<ModelRoles>, car: CarId | number): DeepReadonly<NonNullable<ModelRoles['cars'][number]>> | null => roles.cars[car] ?? null;

/**
 * The driver profile of car `car`'s role `role` (default: the role driving now): its AI driver's, or its human role's
 * (an unassigned person: `driver:defaults`); `null` without a car role or an AI role the association names no profile for.
 */
export function driverProfileOf(roles: DeepReadonly<ModelRoles>, car: CarId | number, role?: 'ai' | 'human'): ProfileId | null {
  const c = carRolesOf(roles, car);
  if (c === null) return null;
  return (role ?? c.role) === 'ai' ? c.ai : c.human;
}
