// The refined calculators' per-pass budgets (simulator switch Task I; C31): a run's passes over a lap's views, timed as
// the scheduler makes them (each view's delta folded, then the output), the accumulator made on the frame before the
// lap outside the timer. Imported by the `*.budget.test.ts` files only: the timer stays in the budgets.
import type { Calculator, EngineView } from '@pitwall/engine/readers';
import { passesFrom } from './support.ts';

/**
 * The best of `passes` warm runs of `calc`'s passes over `views` (`passesFrom`: in frame order, each view's delta from
 * the one before), each run's accumulator made on `before` outside the timer; the whole run's ms.
 */
export function bestPasses(calc: Calculator, before: EngineView, views: readonly EngineView[], passes = 5): number {
  passesFrom(calc, before, views)(); // warm
  let min = Infinity;
  for (let k = 0; k < passes; k++) {
    const run = passesFrom(calc, before, views);
    const start = performance.now();
    run();
    min = Math.min(min, performance.now() - start);
  }
  return min;
}
