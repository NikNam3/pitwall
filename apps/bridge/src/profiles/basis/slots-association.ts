// The association a session's slots alone give (C62c; review H2, I3): track, each slot's team, each compound, each slot's
// AI driver; human frames none. A leaf module: `slices.ts`, M6's association and M5's stored association all read it,
// so none of them imports another in a cycle.
import { actualCompoundFromCode, ActualCompound, type Association } from '@pitwall/domain';
import type { StoredSlots } from '../check/stored-slices.ts';

/** The association from the slots alone: track, each slot's team, each compound, each slot's AI driver; human frames none. */
export function associationOf(slots: StoredSlots): Association {
  return {
    track: `track:${slots.trackId}`,
    car: slots.cars.map((c) => (c === null ? null : `car:${c.teamId}`)),
    tyre: Object.fromEntries(slots.compounds.map((c) => [c, `tyre:${c}`])),
    aiDriver: slots.cars.map((c) => (c === null || c.driverId === null ? null : `driver:ai:${c.driverId}`)),
    humanDriver: slots.cars.map(() => null),
  };
}

/** The game's code of each actual compound (`actualCompoundFromCode` inverted). */
const CODE_OF: ReadonlyMap<ActualCompound, number> = new Map(
  Array.from({ length: 32 }, (_, code) => [actualCompoundFromCode(code), code] as const).filter(([compound]) => compound !== ActualCompound.unknown),
);

/** The game's code of an actual compound; `undefined` for `unknown`. */
export const compoundCode = (compound: ActualCompound): number | undefined => CODE_OF.get(compound);
