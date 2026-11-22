import type { TopicName } from '@pitwall/contracts';

/**
 * Topics whose contract is committed before the feature that binds them (C81, ADR 0014). Each binding task's test phase
 * removes its topic here, which makes the registry and moment-capture tests demand the binding. Empty at the end of a
 * run.
 */
export const NOT_YET_BOUND: ReadonlySet<TopicName> = new Set<TopicName>([
  'plans.prepared',
  'plans.preview',
  // the feed's run inputs of the race model (C54, C62a, C62c): published by the feed's pipeline from race-model Plan 2
  'profiles.active',
  'profiles.association',
]);
