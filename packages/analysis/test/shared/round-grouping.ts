// B6FIX (C89 review of batch 6, finding 3; C62 "Rounds"): a round holds its sessions whatever their weekend ids, so every
// estimator grouping sessions by round reads `SessionSlice.round`, never `ref.weekendId`. Shared by each unit's round
// test: two sessions of one round with different weekend ids give the estimate two sessions of one weekend id in one
// round give; two sessions with one weekend id in different rounds (two weekends' sessions on different bases) give the
// estimate two weekend ids in two rounds give. Provenance (the sessions' refs) aside, the estimates are equal.
import type { DeepReadonly, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';

/** `slice` with weekend id `weekendId` and round `round`. */
export const inRound = (slice: DeepReadonly<SessionSlice>, weekendId: string, round: string): DeepReadonly<SessionSlice> =>
  ({ ...slice, ref: { sessionUid: slice.ref.sessionUid, weekendId }, round }) as DeepReadonly<SessionSlice>;

/** `v` without any weekend id (the provenance refs the cases differ in). */
const withoutWeekendIds = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x: unknown) => (k === 'weekendId' ? undefined : x))) as unknown;

/**
 * The round cases of one estimate over two sessions `a`, `b` (each with data of the same profiles, their values apart):
 * `estimate` folds the slices it is given (in order) and estimates.
 */
export function describeRoundGrouping(name: string, estimate: (slices: readonly DeepReadonly<SessionSlice>[]) => ProfileValues | Record<string, unknown>, a: () => DeepReadonly<SessionSlice>, b: () => DeepReadonly<SessionSlice>): void {
  describe(`${name}: sessions grouped by their round, never by their weekend ids (C62)`, () => {
    const one = (wa: string, wb: string) => withoutWeekendIds(estimate([inRound(a(), wa, 'round:R'), inRound(b(), wb, 'round:R')]));
    const two = (wa: string, wb: string) => withoutWeekendIds(estimate([inRound(a(), wa, 'round:R1'), inRound(b(), wb, 'round:R2')]));

    it('the round matters: the two sessions in one round estimate otherwise than in two', () => {
      expect(one('w1', 'w1')).not.toEqual(two('w1', 'w2'));
    });

    it('two sessions of one round with different weekend ids group as one round', () => {
      expect(one('w1', 'w2')).toEqual(one('w1', 'w1'));
    });

    it('two sessions with the same weekend id in different rounds (different bases) do not', () => {
      expect(two('w1', 'w1')).toEqual(two('w1', 'w2'));
    });
  });
}
