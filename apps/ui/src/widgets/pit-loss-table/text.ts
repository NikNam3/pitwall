// Wording of the pit-loss-table display; text shared with the kit lives in kit/text.ts.
import type { EstimateSource, PitCondition, PitLossStop } from '@pitwall/domain';

/** Headers of the condition table by column key. */
export const conditionHeaders = { cond: 'COND', loss: 'LOSS', stat: 'STAT', n: 'N', source: 'SOURCE' } as const;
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

/** The lane value's source in words (the SOURCE column). Type-only stub of the test phase (simulator switch Task U). */
export declare function sourceWordOf(source: EstimateSource): string;
/** The lane value's source as the badge's mark after the lane loss. Type-only stub of the test phase (Task U). */
export declare function sourceMarkOf(source: EstimateSource): string;
