// `wear-factors-live` justifies its accumulator by counted work on the long race (contract C31; E12 round 4): its
// from-scratch reads per frame grow at least fivefold from lap 7 to lap 70 while its incremental reads at most double
// (C31.1), its accumulator after a run equals `init` over the projection alone and its `init` reads no live state,
// situation, output or feed (C31.2); the shared proofs of `work.ts`, on the registered calculator. Its C31.3 tests are in
// live.test.ts and in the generic incremental-rewind property.
import { describeWork } from '../work.ts';

describeWork('wear-factors-live');
