// The estimator registry (C62a, C86; math §8.1): `defineEstimator` declares a unit's estimator, one per entry or a block
// of entries no measurement isolates (its reason stated); `chainOrder` puts the estimators in the order their `reads`
// give. An estimator has no profile type of its own: each entry carries its type and scope.
import type { Estimator, EstimatorId } from './estimator-types.ts';

/** Declares a unit's estimator; throws when it has several entries (a block) without `blockBecause`. */
export function defineEstimator<S>(unit: string, e: Omit<Estimator<S>, 'unit'>): Estimator<S> {
  if (e.entries.length > 1 && (e.blockBecause === undefined || e.blockBecause.trim() === '')) {
    throw new Error(`estimator ${e.id} of ${unit} is a block of ${e.entries.length} entries (${e.entries.join(', ')}) without blockBecause (C62a)`);
  }
  return { ...e, unit };
}

/**
 * The estimators in chain order (by `reads`, earlier first; estimators that do not depend on each other keep their
 * given order). Throws on a read of an estimator not among `es`, on a cycle, naming both ids, and on `levelReads` not
 * among an estimator's `reads`, naming it.
 */
export function chainOrder(es: readonly Estimator<unknown>[]): Estimator<unknown>[] {
  const byId = new Map<EstimatorId, Estimator<unknown>>();
  for (const e of es) {
    if (byId.has(e.id)) throw new Error(`estimator ${e.id} is declared twice`);
    byId.set(e.id, e);
    // contract change 5, R40: the estimators whose session values its observation uses are among its reads
    const outside = (e.levelReads ?? []).filter((id) => !e.reads.includes(id));
    if (outside.length > 0) throw new Error(`estimator ${e.id} has levelReads not in its reads: ${outside.join(', ')}`);
  }
  const done = new Set<EstimatorId>();
  const visiting: EstimatorId[] = [];
  const order: Estimator<unknown>[] = [];
  const visit = (e: Estimator<unknown>): void => {
    if (done.has(e.id)) return;
    const at = visiting.indexOf(e.id);
    if (at >= 0) {
      const cycle = [...visiting.slice(at), e.id];
      throw new Error(`estimator cycle: ${cycle.join(' → ')} (${visiting[visiting.length - 1]} reads ${e.id})`);
    }
    visiting.push(e.id);
    for (const read of e.reads) {
      const upstream = byId.get(read);
      if (upstream === undefined) throw new Error(`estimator ${e.id} reads ${read}, which is not registered`);
      visit(upstream);
    }
    visiting.pop();
    done.add(e.id);
    order.push(e);
  };
  for (const e of es) visit(e);
  return order;
}
