# Live calculations that do not go over the race again

Status: approved by the user 2026-12-16, with the two contract changes of §4. Replaces the earlier draft of the same name.
Based on: `docs/superpowers/plans/2026-12-16-algorithm-runtimes.md` (the inventory; its tables are not repeated here).
Branch: `race-model/switch`, before any new Euler run.

## 1. Goal

A live race keeps up with the game from the first lap to the last, with learned profiles, and shows **the same numbers as today**.

| | Today, default profiles | Limit in this design |
|---|---|---|
| Main-thread time per 60 s of racing | 28 s (minute 5), 95 s (15), 55 s (30), about 84 s (50) | at most 30 s in every minute |
| Minute 50 against minute 5 | about 3 times | at most 1.5 times |
| Longest single stall | 2.9 s seen | at most 250 ms |

With learned profiles today (measured 2026-12-16): 96 s at minute 5. Minute 15 was cut off by the time limit after about a fifth of its crossings, with 176 s used; extrapolated it takes roughly 11 minutes. Most of the difference is one kind of matrix inverted again and again (§5, group I).

The estimate after the fixes, made with default profiles, is 16 to 32 s, so minute 15 is the tight one. The stall limit is a proposal: no estimate exists for it yet. A flashback rebuilds every accumulator and may solve everything again at once; the speed test measures that stall separately, and its limit is set from the first measurement.

## 2. Words

- **Update:** taking one new fact (lap, stop, crossing) into an accumulator.
- **Output:** what a unit hands to its readers.
- **Solve:** computing a value from the stored rows or sums (a fit, a median, a matrix inversion).

A calculation is O(n) over a race only if none of the three gets more expensive as the race goes on.

## 3. The four rules

1. **A fact is read once.** A unit whose result rests on the race so far is incremental: it stores rows or sums and adds each new fact. Growing lists of rows are fine.
2. **An output hands on what is stored.** It does not walk, sort or copy the whole list. A new lap replaces only its own car's list; everything else in the output stays the same object. (Outputs are shared with the flashback snapshots, so a list already handed out is never changed.)
3. **A solve runs only when its input changed.** Its result is kept together with that input and reused while the input is equal.
4. **Solves that need all rows may keep them** (inventory §2). They follow rule 3 and are listed by name with the reason.

`wear-factors-live` already follows rule 1 and is the model for the rest.

**Keys instead of profiles.** An accumulator stores its rows and sums per car slot, compound, and AI or human driving, all of which are in the log. Which profile that is gets applied afterwards, from the association. So accumulators need neither profiles nor the association, and an assignment changed in the race needs no rebuild.

## 4. Contract changes (approved by the user 2026-12-16, in the contract and ADR 0015)

**Change 1, new clause C31a: kept solves.** Proposed text:

> **C31a. A solve may be kept.** Unit may keep result of a pure function together with function's complete input, and reuse it while input is equal. Equal = same content or same fact objects; never judged by a fact's id, a count, a frame number or a time (a flashback hands them out again). Function never starts from an earlier result. Kept result never stored, never published as such, never read by another unit. Dropping it at any time changes no output. `[test: outputs with and without kept solves identical, across flashbacks, profile and association changes]`

Why it is needed: C31 allows state derived from the race only as an accumulator, and an accumulator may hold no other unit's output. The degradation fit needs the tyre wear rate, the lap-noise fit needs the loss curve. Both come from other units, so today they must be solved again every time. A kept solve cannot go stale, because it is compared with its input. After a flashback the accumulators are rebuilt (C30) and give the input of the new timeline: equal input has the same result, any other input is solved again.

This replaces the earlier idea of letting accumulators rest on profiles, which is no longer needed.

**Change 2, C31.1: the test sees everything that grows.** Today it counts only log entries read, and only for incremental units. That is why outputs that rebuild a growing list pass. Proposed text:

> 1. per frame, averaged over lap's frames, on long-race builder (`test-support/builders`, 70 laps, 20 cars), every unit, quick or incremental, reads at lap 70 ≤ 2 × the entries it reads at lap 7; entries = projection entries + entries of its accumulator + entries of lists in outputs it reads. Quick unit above that becomes incremental. Solve needing all its rows is declared by unit with its reason; its rows count only on frames where its input changed `[test: entries counted, no timer]`;

Each change gets its line in ADR 0015.

## 5. What changes, by group

Seconds are main-thread seconds per 60 s of racing at minute 50, default profiles.

| Group | s today | Change |
|---|---|---|
| **A. Shared lap index** (new calculator) | | Current laps per car, newest lap, laps of the current stint, newest record per lap. Most units in the groups below rebuild one of these for themselves today. |
| **B. Pit and warm-up:** pit loss, pit exit, tyre warm-up | 31 | One row per stop, per pit exit and per out-lap, final once the laps it needs are in. Solves only when a row was added or became final. |
| **C. Passing difficulty, racecraft, held fights** | 12 | One row per finished fight. Equal fights are counted together. Solves only when a fight was added or judged differently. |
| **D. Tyre pace:** lap noise, loss scale | 10 | One shared lap-noise fit for both values that use it. Solves only when a clean lap was added, so the second record of a lap costs nothing. Restarts: §6. |
| **E. Degradation, crossover** | 9 | Per stint a kept solve: the stint's laps, its start value, the fuel used. Finished stints are solved again only if one of these changed. |
| **F. Driver mistakes, race interaction, driver noise, track wetness** | 4 | Sums or rows per driver and lap. Wetness goes back only to laps the new lap can change. |
| **G. Outputs that rebuild:** `lap-times`, `mistakes`, `incidents`, `lap-overview` | 3 | Rule 2. |
| **H. Small ones:** fuel, wear, track evolution, safety car, retirements, start pace, battery, car bands, alarms, tyre life | 3 | Sums, counters, or the lap index. |
| **I. Uncertainty of values** | with learned profiles 216 of the refined values' 229 s, start to minute 12 | Rule 3: the matrix depends only on the loaded profiles, so it is inverted once per snapshot and set of linked values. Built before group A. |
| **J. Work without a result** (inventory §4) | small | Not run in a live race: the values that cannot change within a session. |
| Unchanged: `battle`, `tyre-model`, `stop-cost` and others | 5 | Already flat. |

Each unit's stored rows are fixed in its own task, against its current code. Known trap: the share of a lap before the pit exit comes from all clean laps, so it moves with each new lap. Such rows store the raw times, and the share is applied at the solve.

### Strategy jobs

Strategy, pit sweep, undercut and safety-car call each build the same starting point on the main thread, and that rebuilds degradation, wetness, driver noise and others from lap 1. New: one shared builder that reads the live outputs of those units, built once per frame for all four. This is what C50 describes already.

To check: these units run live on their own triggers, while the rebuild computes them for the current moment. Where the two differ, the unit's trigger is corrected, not the number.

### Forecast scoring

- **Live:** the job runs after every leader lap (C49), costs O(n³) in its worker, and no display shows the result. New: the feature is loaded only by `pitwall score`.
- **`pitwall score`:** loads only the scoring feature, and scores once, at the end, with one pass over the race (`runAsOfSeries` exists). A scored case never changes later, so the result is the same.

## 6. Open: the lap-noise restarts

At minute 15 one solve makes up to 139 full fits, about 100 of them restarts because a driver with few laps cannot be told apart and is left out. Every shifted version of the fit repeats those steps to make sure it would leave out the same drivers.

The first task here is to find out whether the repeats can go **with identical results on real races**. If yes, minute 15 falls to about 20 s, otherwise it stays near 32 s and misses the 30 s limit. In that case the options come back to you: solve in a worker and show the value a little later, or accept a slightly different number. Neither is decided here.

## 7. Proof

- **Same numbers.** Every topic of the new code against the old code on full races, at every leader lap: identical, or within rounding where sums are added in another order. At least one race with a flashback and one with a safety car.
- **Equal to from scratch** at sampled frames, across flashbacks, profile and association changes (C31.3, C31a).
- **Read count** of change 2, over every unit.
- **Speed test on a whole race,** with default and with learned profiles, against the limits of §1. It joins `pnpm test:budget`.

## 8. Order

1. The two contract changes with their ADR lines (done). Then the read-count test and the speed test, which list today's failures.
2. A, G and the strategy starting point.
3. B, C, E: the largest part.
4. D with §6.
5. F, H, J and scoring.
6. I is built right after step 1: it is the largest cost with learned profiles.

After each step the same race is measured again. If a step brings much less than its row in §5 says, the reason is found before the next one starts.

## 9. Not in this design

- Any change to a formula or a result.
- The possible mistake in pit loss (inventory §7): cars in for a penalty or repair can count as "not pitting". It changes numbers, so it is its own fix, after this one.
- The cost of learning itself.

## 10. Risks

- **The time after the fixes is not known with learned profiles.** Today they cost far more than default ones (§1). One cause explains most of it and can go with identical results; what is left is measured after that step. The learned profiles are made (43 minutes on the laptop) and kept for the speed test.
- **Size of the change:** it touches most calculators. Each group is merged into the branch on its own and leaves the numbers unchanged, so it can stop after any step.
- **Other main-thread work** (reading packets, publishing), 5 to 8 s per 60 s, is not touched.
