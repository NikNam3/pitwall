// The conditions a stop is made under (spec 4.3): its record's flag.
import type { PitCondition } from '@pitwall/domain';

/** The conditions a stop is made under: its record's flag. */
export const PIT_CONDITIONS = ['green', 'vsc', 'sc'] as const satisfies readonly PitCondition[];
