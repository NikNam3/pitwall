// `lap-model` (SP4.3a spec 6.2; simulator switch): a simulator (C50). A car's lap values come from the profiles through
// `from-profiles.ts` (the one formula is `shared/lap-formula`'s); the old additive lap model (`lapTimeMs` over
// `LapModelParams`) went with the simulator switch (Task Y). No reads, no cadence, no topic.
import { defineSimulator } from '@pitwall/engine/readers';

export const SIMULATOR = defineSimulator('lap-model');
