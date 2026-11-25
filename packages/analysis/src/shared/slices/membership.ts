// The slice's membership source (C20, C26, C39): what `dryLaps` reads a slice's car-driver spans through, live as
// stored (B7FIX, B8FIX; one owner, C43).
import { carDriverSpans, type CarId } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource, SessionSlice } from '@pitwall/engine/readers';

const CAR_DRIVER = carDriverSpans.machine;

/**
 * The slice's membership source for `dryLaps` (C20, C26, C39): its projection's closed spans, and as its situation the
 * open car-driver spans its role frames carry (a running session's: the slice's role frames come from the engine helper
 * over the closed and the open spans); a stored slice, every span closed, has none. So the driver roles `dryLaps` reads
 * are the slice's role frames, live as stored.
 */
export function membershipSourceOf(slice: DeepReadonly<SessionSlice>): MembershipSource {
  const open: { machine: string; carId: CarId; kind: 'ai' | 'human'; startFrame: number }[] = [];
  for (const r of slice.roleFrames) {
    for (const kind of ['ai', 'human'] as const) {
      for (const x of r[kind]) if (x.to === undefined) open.push({ machine: CAR_DRIVER, carId: r.car, kind, startFrame: x.from });
    }
  }
  const history = slice.projection as unknown as MembershipSource['history'];
  if (open.length === 0) return { history };
  return { history, situation: { byMachine: { [CAR_DRIVER]: open } } } as unknown as MembershipSource;
}
