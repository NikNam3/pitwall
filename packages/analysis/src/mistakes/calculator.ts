// Type-only stub of the F6 test phase: the implement phase replaces it with the incremental calculator (C31).
import type { MistakesOutput } from '@pitwall/domain';
import type { IncrementalCalculator } from '@pitwall/engine/readers';

export declare const mistakesCalculator: IncrementalCalculator<unknown, MistakesOutput>;
