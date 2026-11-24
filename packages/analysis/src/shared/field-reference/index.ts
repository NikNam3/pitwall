// The field reference (race model R42, R46, R49; math §3.2): a driver role is observed against the other cars' laps in a
// race-clock window, each as a residual against its car's full learned prediction (L1's `fullResidualMs`).
import type { CarId, Ms } from '@pitwall/domain';

/** One lap's residual against its car's FULL learned prediction (`fullResidualMs`, R46). */
export type LapResidual = { car: CarId; lap: number; startAt: Ms; residualMs: number; clean: boolean; ai: boolean; /** In a warm-up window (`warmupWindow`). */ warmup: boolean };

/** "A few minutes" (R42); a measuring knob each unit's `config.ts` declares as `fieldWindowMs` (C47). */
export const FIELD_WINDOW_DEFAULT_MS = 180_000;

/** Laps sorted by start, with prefix sums of their residuals, for window sums by binary search. */
type Sums = { starts: number[]; sum: number[]; sumSq: number[] };

const sumsOf = (laps: readonly LapResidual[]): Sums => {
  const sorted = [...laps].sort((a, b) => a.startAt - b.startAt);
  const sums: Sums = { starts: [], sum: [0], sumSq: [0] };
  for (const l of sorted) {
    sums.starts.push(l.startAt);
    sums.sum.push((sums.sum.at(-1) as number) + l.residualMs);
    sums.sumSq.push((sums.sumSq.at(-1) as number) + l.residualMs * l.residualMs);
  }
  return sums;
};

/** The first index whose start is ≥ `t` (`strict`: > `t`). */
const bound = (starts: readonly number[], t: number, strict: boolean): number => {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const s = starts[mid] as number;
    if (strict ? s <= t : s < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/** Count and residual sum of the laps of `sums` that started within [from, to]. */
const windowOf = (sums: Sums, from: number, to: number): { n: number; sum: number } => {
  const a = bound(sums.starts, from, false);
  const b = bound(sums.starts, to, true);
  return { n: b - a, sum: (sums.sum[b] as number) - (sums.sum[a] as number) };
};

/**
 * Per clean lap (key `<car>/<lap>`): the mean residual of the OTHER cars' clean laps outside warm-up windows that started
 * within ± windowMs / 2 of it (leave-one-out), with its SE; `aiOnly` (learning's AI stage, R46) keeps AI-driven laps
 * only; no such lap in the window → absent. A car with no learned values in the view has no `LapResidual`, so its laps
 * leave the reference (R49).
 *
 * SE = s / √n, s = the sample standard deviation of every lap that can enter a reference (clean, outside warm-up
 * windows, AI-driven with `aiOnly`): the spread of one other car's lap about the field, its level included (R40: the
 * other cars' levels widen the observation). Fewer than two such laps: s unknown, SE infinite.
 */
export function fieldReference(laps: readonly LapResidual[], windowMs: number, o: { aiOnly: boolean }): Map<string, { refMs: number; se: number; n: number }> {
  const enters = (l: LapResidual): boolean => l.clean && !l.warmup && (!o.aiOnly || l.ai);
  const eligible = laps.filter(enters);
  const all = sumsOf(eligible);
  const byCar = new Map<CarId, LapResidual[]>();
  for (const l of eligible) {
    const own = byCar.get(l.car);
    if (own === undefined) byCar.set(l.car, [l]);
    else own.push(l);
  }
  const ownSums = new Map<CarId, Sums>();
  for (const [car, own] of byCar) ownSums.set(car, sumsOf(own));

  const total = eligible.length;
  const totalSum = all.sum[total] as number;
  const variance = total < 2 ? Infinity : Math.max(0, ((all.sumSq[total] as number) - (totalSum * totalSum) / total) / (total - 1));
  const s = Math.sqrt(variance);

  const half = windowMs / 2;
  const refs = new Map<string, { refMs: number; se: number; n: number }>();
  for (const l of laps) {
    if (!l.clean || (o.aiOnly && !l.ai)) continue;
    const from = l.startAt - half;
    const to = l.startAt + half;
    const field = windowOf(all, from, to);
    const own = ownSums.get(l.car);
    const mine = own === undefined ? { n: 0, sum: 0 } : windowOf(own, from, to);
    const n = field.n - mine.n;
    if (n <= 0) continue;
    refs.set(`${l.car}/${l.lap}`, { refMs: (field.sum - mine.sum) / n, se: s / Math.sqrt(n), n });
  }
  return refs;
}
