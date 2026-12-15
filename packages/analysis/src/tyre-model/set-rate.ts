// The race model's mean wear rate on a set as the game gave it (simulator switch Task G, ruling Q1 a; math §2.2; C43):
// `degradation`'s game prior ν is the game's loss per % of the set × this rate. One owner of the rate (`wearRateFrom`
// over the view's point values); `tyre-model` reads the set's usable life and names its compound's tyre role, so the
// prior reads no field of a set itself.
import { known, unknown, type CarId, type Known, type ModelRoles, type NoiseCompound, type TyreSet } from '@pitwall/domain';
import { profileFor, type AsOfView, type DeepReadonly } from '@pitwall/engine/readers';
import { modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { tyreCodeOf, withTyreRole } from '../shared/race-model/roles.ts';
import { wearRateFrom } from './from-profiles.ts';

/** The race model's source under one tyre role: its values, the roles naming it and the compound it stands under. */
type Source = Known<{ m: ModelValues; roles: DeepReadonly<ModelRoles>; compound: NoiseCompound }>;

const NONE = unknown('notApplicable');

/**
 * Per car and set the race model's mean wear rate in % per lap (math §2.2): `wearRateFrom` on the view's point values
 * (`live`), the set's actual compound's tyre role (`withTyreRole`), the set's usable life, the car's driver role now;
 * unknown without profiles, a tyre role, a usable life or a value (C3). The roles and the point values are read once per
 * view and tyre role.
 */
export function setRateOf(view: DeepReadonly<AsOfView>): (car: CarId, set: DeepReadonly<TyreSet>) => Known<number> {
  let roles: Known<ModelRoles> | undefined;
  const byCode = new Map<number, Source>();
  // the point values per roles: a set of a compound the session's roles already name reads the session's
  const byRoles = new Map<DeepReadonly<ModelRoles>, Known<ModelValues>>();
  const valuesOf = (r: DeepReadonly<ModelRoles>): Known<ModelValues> => {
    let v = byRoles.get(r);
    if (v === undefined) {
      const points = pointValuesOf(view, r, 'live');
      byRoles.set(r, (v = points.known ? known(modelValuesOf(points.value), 0) : points));
    }
    return v;
  };
  const sourceOf = (code: number): Source => {
    roles ??= rolesOf(view);
    if (!roles.known) return roles;
    let s = byCode.get(code);
    if (s === undefined) {
      const profiles = view.profiles;
      const tyre = profiles.known ? profileFor(profiles.value, { kind: 'tyre', compound: code }) : null;
      if (tyre === null) s = NONE;
      else {
        const at = withTyreRole(roles.value, code, tyre);
        const m = valuesOf(at.roles);
        s = m.known ? known({ m: m.value, roles: at.roles, compound: at.compound }, 0) : m;
      }
      byCode.set(code, s);
    }
    return s;
  };
  return (car, set) => {
    const code = tyreCodeOf(set.actualCompound);
    if (code === undefined || !(set.usableLifeLaps > 0)) return unknown('notReceived');
    const s = sourceOf(code);
    if (!s.known) return s;
    const { m, roles, compound } = s.value;
    const usableLifeLaps = { soft: null, medium: null, hard: null, inter: null, wet: null, [compound]: set.usableLifeLaps };
    const w = wearRateFrom(m, roles, { usableLifeLaps }, car, compound);
    return w.known ? known(w.value.ratePct, 0) : w;
  };
}
