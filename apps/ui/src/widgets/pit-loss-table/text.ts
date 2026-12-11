// Wording of the pit-loss-table display; text shared with the kit lives in kit/text.ts.
import type { EstimateSource, PitCondition, PitLossStop } from '@pitwall/domain';
import { sourceMarkOf as kitSourceMarkOf, sourceWordOf as kitSourceWordOf } from '../../kit/values/source-badge.ts';
import type { ConditionColumnKey } from './columns.ts';

/** Headers of the condition table by column key: the lane loss, the in-lap share, the mean stationary time. */
export const conditionHeaders = { cond: 'COND', lane: 'LANE', share: 'IN', stat: 'STAT', source: 'SOURCE' } as const satisfies Record<ConditionColumnKey, string>;
/** Headers of the stop table by column key. */
export const stopHeaders = { lap: 'LAP', drv: 'DRV', cond: 'COND', loss: 'LOSS', stat: 'STAT' } as const;
/** A track condition's name. */
export const conditions = { green: 'green', vsc: 'VSC', sc: 'SC' } as const satisfies Record<PitCondition, string>;
/** Title above this session's stops. */
export const stopsTitle = 'THIS SESSION, NEWEST FIRST';
/** Hover of a stop that does not count, by why. */
export const unused = {
  noReference: 'not counted: no clean reference laps around the stop',
  penalty: 'not counted: the stop served a penalty',
} as const satisfies Record<Exclude<PitLossStop['use'], 'used'>, string>;

/** The lane value's source in words (the SOURCE column): the kit's one lookup (simulator switch Task U). */
export function sourceWordOf(source: EstimateSource): string {
  return kitSourceWordOf(source);
}
/** The lane value's source as the badge's mark after the lane loss: the kit's one lookup (simulator switch Task U). */
export function sourceMarkOf(source: EstimateSource): string {
  return kitSourceMarkOf(source);
}
