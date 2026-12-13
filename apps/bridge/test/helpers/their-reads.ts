// A test pipeline of a few features, with the calculators their units read (C63: the bridge registers every shipped
// feature, so a read of another feature's calculator resolves; a test running only some features adds them). Since the
// simulator switch's Task G, `degradation` and `tyre-model` read the race model's refined values (`modelReads`), which
// other features register (`tyre-pace`'s, `wear-factors`', ...).
import type { Feature } from '../../src/features/feature.ts';
import { defineFeature } from '../../src/features/feature.ts';
import { withTheirReads } from '../fixtures/engine-replay.ts';

/** `features` plus one feature holding every shipped calculator their units read, directly or not, that none of them registers. */
export function withTheirReadsFeatures(features: readonly Feature[]): Feature[] {
  const own = features.flatMap((f) => f.calculators);
  const ids = new Set(own.map((c) => c.id));
  const extra = withTheirReads(own).filter((c) => !ids.has(c.id));
  return extra.length === 0 ? [...features] : [...features, defineFeature({ name: 'their-reads', calculators: extra, topics: [] })];
}
