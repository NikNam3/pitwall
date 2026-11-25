// The field reference (race model R42, R46, R49; math §3.2): a driver role is observed against the other cars' laps in a
// race-clock window, each as a residual against its car's full learned prediction (L1's `fullResidualMs`).
import type { CarId, Ms } from '@pitwall/domain';

/** One lap's residual against its car's FULL learned prediction (`fullResidualMs`, R46). */
export type LapResidual = { car: CarId; lap: number; startAt: Ms; residualMs: number; clean: boolean; ai: boolean; /** In a warm-up window (`warmupWindow`). */ warmup: boolean };

/** "A few minutes" (R42); a measuring knob each unit's `config.ts` declares as `fieldWindowMs` (C47). */
export const FIELD_WINDOW_DEFAULT_MS = 180_000;

/** Laps sorted by start (`starts`), with prefix sums of their residuals (`sum[i]`: the first i laps), for window sums by binary search. */
type Sums = { starts: Float64Array; sum: Float64Array };

/** `laps` already sorted by start. */
const sumsOf = (laps: readonly LapResidual[]): Sums => {
  const starts = new Float64Array(laps.length);
  const sum = new Float64Array(laps.length + 1);
  for (let i = 0; i < laps.length; i++) {
    const l = laps[i] as LapResidual;
    starts[i] = l.startAt;
    sum[i + 1] = (sum[i] as number) + l.residualMs;
  }
  return { starts, sum };
};

/** The first index whose start is ≥ `t` (`strict`: > `t`). */
const bound = (starts: Float64Array, t: number, strict: boolean): number => {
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

/** `bound(starts, t, strict)` from index `i`, an earlier bound for a `t` no larger than this one (bounds only move forward as `t` grows). */
const forward = (starts: Float64Array, i: number, t: number, strict: boolean): number => {
  let k = i;
  while (k < starts.length && (strict ? (starts[k] as number) <= t : (starts[k] as number) < t)) k++;
  return k;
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
  const refs = new Map<string, { refMs: number; se: number; n: number }>();
  const r = fieldReferences(laps, windowMs, o);
  laps.forEach((l, i) => {
    const n = r.n[i] as number;
    if (n > 0) refs.set(`${l.car}/${l.lap}`, { refMs: r.refMs[i] as number, se: r.se[i] as number, n });
  });
  return refs;
}

/**
 * `fieldReference` lap by lap, as arrays aligned with `laps` (the same rule; no keys or objects built per lap): lap i's
 * reference `refMs[i]`, its SE `se[i]`, its count `n[i]`; `n[i] = 0` where it has none.
 */
export function fieldReferences(laps: readonly LapResidual[], windowMs: number, o: { aiOnly: boolean }): { refMs: Float64Array; se: Float64Array; n: Int32Array } {
  const eligible = laps.filter((l) => l.clean && !l.warmup && (!o.aiOnly || l.ai));
  // sorted by start once; each car's laps keep that order
  eligible.sort((x, y) => x.startAt - y.startAt);
  const all = sumsOf(eligible);
  // each car's sums from the sorted laps, by car slot (a small integer): counted, then filled in order
  const counts: number[] = [];
  let sumSq = 0;
  for (const l of eligible) {
    sumSq += l.residualMs * l.residualMs;
    counts[l.car] = (counts[l.car] ?? 0) + 1;
  }
  const ownSums: (Sums & { k: number })[] = [];
  counts.forEach((c, car) => {
    ownSums[car] = { starts: new Float64Array(c), sum: new Float64Array(c + 1), k: 0 };
  });
  for (const l of eligible) {
    const own = ownSums[l.car] as Sums & { k: number };
    own.starts[own.k] = l.startAt;
    own.sum[own.k + 1] = (own.sum[own.k] as number) + l.residualMs;
    own.k += 1;
  }

  const total = eligible.length;
  const totalSum = all.sum[total] as number;
  const variance = total < 2 ? Infinity : Math.max(0, (sumSq - (totalSum * totalSum) / total) / (total - 1));
  const s = Math.sqrt(variance);

  const half = windowMs / 2;
  const out = { refMs: new Float64Array(laps.length), se: new Float64Array(laps.length), n: new Int32Array(laps.length) };
  // the window's bounds in the field's and in the lap's own car's laps; while the laps come one car at a time forward in
  // time (the usual order) each bound only moves forward from the previous lap's, else it is searched afresh
  let a = 0;
  let b = 0;
  let oa = 0;
  let ob = 0;
  let prevFrom = Infinity;
  let prevCar: CarId | undefined;
  for (let i = 0; i < laps.length; i++) {
    const l = laps[i] as LapResidual;
    if (!l.clean || (o.aiOnly && !l.ai)) continue;
    const from = l.startAt - half;
    const to = l.startAt + half;
    const own = ownSums[l.car];
    if (from >= prevFrom) {
      a = forward(all.starts, a, from, false);
      b = forward(all.starts, b, to, true);
    } else {
      a = bound(all.starts, from, false);
      b = bound(all.starts, to, true);
    }
    if (own !== undefined) {
      if (from >= prevFrom && l.car === prevCar) {
        oa = forward(own.starts, oa, from, false);
        ob = forward(own.starts, ob, to, true);
      } else {
        oa = bound(own.starts, from, false);
        ob = bound(own.starts, to, true);
      }
    }
    prevFrom = from;
    prevCar = own === undefined ? undefined : l.car;
    let n = b - a;
    let sum = (all.sum[b] as number) - (all.sum[a] as number);
    if (own !== undefined) {
      n -= ob - oa;
      sum -= (own.sum[ob] as number) - (own.sum[oa] as number);
    }
    if (n <= 0) continue;
    out.refMs[i] = sum / n;
    out.se[i] = s / Math.sqrt(n);
    out.n[i] = n;
  }
  return out;
}
