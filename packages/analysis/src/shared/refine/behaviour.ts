// What M8's round and refined calculators do per situation (contract C43, C44): one row per kind of every sub-machine
// their default live path reads. The weekend phase names the live slice's session kind (what an entry's `teaches` and
// race mode test); the car-driver spans split a car's frames into its driver roles (C39, R47); car-location says where a
// car is (garage and pit lane: away from the track, e.g. before an out-lap's counted part, tyre-warmup Q5 a).
import type { BehaviourTable } from '../behaviour.ts';

export type RefineEffect = { sessionKind: 'practice' | 'qualifying' | 'race' | null } | { role: 'ai' | 'human' } | { onTrack: boolean };

export const REFINE_BEHAVIOUR: BehaviourTable<RefineEffect> = {
  'weekend-phase': { practice: { sessionKind: 'practice' }, qualifying: { sessionKind: 'qualifying' }, race: { sessionKind: 'race' }, none: { sessionKind: null } },
  'car-driver': { ai: { role: 'ai' }, human: { role: 'human' } },
  'car-location': { garage: { onTrack: false }, pitLane: { onTrack: false }, track: { onTrack: true } },
};
