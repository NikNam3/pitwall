// The neutralised lap's values over a source (simulator switch Task B; R83, R88; math §2.1; C43): `T` at the race's
// session value (the track's refined `session-levels.base`) and the track's four `race-hazard` pace entries.
import { known, type EntryKey, type Known, type ModelRoles, type NeutralisedValues } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';

/** R83's four, as `NeutralisedValues` names them. */
const KEYS = {
  scPaceFactor: 'race-hazard.scPaceFactor',
  scDeltaFactor: 'race-hazard.scDeltaFactor',
  scQueueGapMs: 'race-hazard.scQueueGapMs',
  vscPaceFactor: 'race-hazard.vscPaceFactor',
} as const satisfies Record<Exclude<keyof NeutralisedValues, 'baseMs'>, EntryKey>;

/** The race's neutralised-lap values: T and `race-hazard.scPaceFactor`, `.scDeltaFactor`, `.scQueueGapMs`, `.vscPaceFactor` of the track; unknown when any is (C3). */
export function neutralisedFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>): Known<NeutralisedValues> {
  const rl = roles.raceLength;
  const baseMs = m.read(roles.track, 'session-levels.base', rl);
  if (!baseMs.known) return baseMs;
  const out: NeutralisedValues = { baseMs: baseMs.value, scPaceFactor: 0, scDeltaFactor: 0, scQueueGapMs: 0, vscPaceFactor: 0 };
  for (const [field, key] of Object.entries(KEYS) as [keyof typeof KEYS, EntryKey][]) {
    const v = m.read(roles.track, key, rl);
    if (!v.known) return v;
    out[field] = v.value;
  }
  return known(out, 0);
}
