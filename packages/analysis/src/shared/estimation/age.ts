// Age weights (race-model math §9.6, R16, R26): old sessions weigh less in learning.

/** R16: `0.5^(age / half-life)`; age in days to the newest session of the run (R26). */
export const ageWeight = (ageDays: number, halfLifeDays: number): number => 0.5 ** (ageDays / halfLifeDays);
