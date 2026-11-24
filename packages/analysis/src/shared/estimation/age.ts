// Age weights (race-model math §9.6, R16, R26): old sessions weigh less in learning.

/** R16: `0.5^(age / half-life)`; age in days to the newest session of the run (R26). */
export const ageWeight = (_ageDays: number, _halfLifeDays: number): number => {
  throw new Error('M2b');
};
