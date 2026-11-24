// The association a session's slots alone give (C62c; review H2, I3): track, each slot's team, each compound, each slot's
// AI driver; human frames none. A leaf module: `slices.ts`, M6's association and M5's stored association all read it,
// so none of them imports another in a cycle.
import { actualCompoundFromCode, ActualCompound, type Association } from '@pitwall/domain';
import { CAR_STATUS, type DeepReadonly, type Projection } from '@pitwall/engine/readers';
import type { StoredSessionRow } from '../../storage/db.ts';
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

/** The game codes of every actual compound the session's laps and stints ran, in code order. */
function compoundsOf(projection: DeepReadonly<Pick<Projection, 'stints' | 'laps'>>): number[] {
  const codes = new Set<number>();
  for (const record of [...projection.stints, ...projection.laps]) {
    const code = compoundCode(record.actualCompound);
    if (code !== undefined) codes.add(code);
  }
  return [...codes].sort((a, b) => a - b);
}

/**
 * A stored session's slots (C62, C62c), as the live start association takes them: the slots up to the last one car-status
 * had in the session (any of its spans not `absent`; C43: no rule of the bridge's own), each its team and AI driver id; a
 * slot between that never was in the session, or the row holds no car for, none; its compounds. A projection car-status
 * never ran on (no span of it) leaves every slot the row holds.
 */
export function storedSlotsOf(row: Pick<StoredSessionRow, 'trackId' | 'cars'>, projection: DeepReadonly<Pick<Projection, 'stints' | 'laps' | 'spans'>>): StoredSlots {
  const spans = projection.spans[CAR_STATUS] ?? [];
  const inSession = new Set(
    spans.length === 0 ? row.cars.map((c) => c.carId as number) : spans.flatMap((span) => (span.kind !== 'absent' && span.carId !== undefined ? [span.carId as number] : [])),
  );
  const count = Math.max(-1, ...inSession) + 1;
  const cars = Array.from({ length: count }, (_, slot) => {
    const c = inSession.has(slot) ? row.cars.find((x) => x.carId === slot) : undefined;
    return c === undefined ? null : { teamId: c.carKey.teamId, driverId: c.driverId };
  });
  return { trackId: row.trackId, cars, compounds: compoundsOf(projection) };
}
