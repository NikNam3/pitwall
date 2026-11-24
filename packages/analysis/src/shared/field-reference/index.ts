// The field reference (race model R42, R46, R49; math §3.2): a driver role is observed against the other cars' laps in a
// race-clock window, each as a residual against its car's full learned prediction (L1's `fullResidualMs`).
import type { CarId, Ms } from '@pitwall/domain';

/** One lap's residual against its car's FULL learned prediction (`fullResidualMs`, R46). */
export type LapResidual = { car: CarId; lap: number; startAt: Ms; residualMs: number; clean: boolean; ai: boolean; /** In a warm-up window (`warmupWindow`). */ warmup: boolean };

/** "A few minutes" (R42); a measuring knob each unit's `config.ts` declares as `fieldWindowMs` (C47). */
export const FIELD_WINDOW_DEFAULT_MS = 180_000;

/**
 * Per clean lap (key `<car>/<lap>`): the mean residual of the OTHER cars' clean laps outside warm-up windows that started
 * within ± windowMs / 2 of it (leave-one-out), with its SE; `aiOnly` (learning's AI stage, R46) keeps AI-driven laps
 * only; no such lap in the window → absent. A car with no learned values in the view has no `LapResidual`, so its laps
 * leave the reference (R49).
 */
export function fieldReference(_laps: readonly LapResidual[], _windowMs: number, _o: { aiOnly: boolean }): Map<string, { refMs: number; se: number; n: number }> {
  throw new Error('L1');
}
