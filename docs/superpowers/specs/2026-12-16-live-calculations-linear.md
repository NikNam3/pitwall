# Live calculations in O(n)

Status: DRAFT 2026-12-16, ON HOLD: to be rewritten from the inventory below. The user (2026-12-16): growing accumulators are fine, and an algorithm that needs O(n²) may keep it. Where this draft is stricter or differs, the inventory holds.
Inventory: `docs/superpowers/plans/2026-12-16-algorithm-runtimes.md`.

## 1. The rule

Each new lap, stop, crossing or fight is processed once and added to stored state. The cost of one update does not grow with the race, so a whole race costs O(n). Test of the rule: the cost per call at minute 50 against minute 5 (Singapore, 60 laps, default profiles).

| | Units | s per race minute at minute 50 | |
|---|---|---|---|
| Flat (below 1.6×) | 63 | 6 | stay as they are, e.g. `tyre-model-fit` 2.0 → 2.1 ms, `stop-cost` 0.3 → 0.3 ms |
| Some growth (1.6 to 3×) | 15 | 10 | `degradation` and `lap-times` are 8.7 s of it: in scope; the rest are checked by the new test (§5) |
| Grows (3× and more) | 51 | 61 | in scope, e.g. `lap-overview` 1.9 → 20.8 ms |

Units with under 0.02 s or a first call after minute 5 are sorted less reliably; the test decides, not this table.

## 2. Why they grow: three causes

1. **Quick units reread the projection.** Most of the 51: every call goes over all laps or crossings.
2. **Incremental units rebuild their output.** `mistakes` (6.0×), `incidents` (3.2×), `lap-times` (2.4×), `race-interaction-zones` (2.2×) fold new facts correctly, but `output` then walks, filters and sorts everything stored, up to four times a second. C31.1's test counts projection reads only, so it passes.
3. **Fits solve over all rows.** A robust fit (Huber) or a fit with an unknown per lap needs every row at each solve, however the rows are stored.

## 3. Contract changes needed (C0: the user's approval first)

- **C31.2 and C31.5: what a running result may rest on.** Today: projection, config, track file. New: also the run snapshot and association in force; rebuilt by `init` on `rewound` **and when either of them changes**. Without it a running result cannot hold a driver's profile, a learned value or the degradation filter's state; that blocked the conversion in December. Both change rarely (a profile save, an assignment), and the result still equals `init` at every frame (C31.3).
- **C31.1: count the stored state too.** Today the test counts projection entries read. New: projection entries plus accumulator entries read by `update` and `output` together, at lap 70 at most 2 × lap 7. This catches cause 2.

## 4. The design

**One running statistic per unit folder,** the pattern `wear-factors-live`, `mistakes` and `race-interaction-zones` already use (`liveFrom`): an incremental calculator holds the statistic, the folder's refined values read its output and stay quick. No new estimator hook. `measure` (learning, basis) becomes the same fold run over a whole session, so there is one way to measure, not two.

**One shared lap index:** a new incremental calculator holding what nearly every unit rebuilds for itself today: current laps per car, the newest lap, the current stint's laps. Readers take it from its output (C31.4, C43).

**An output hands on what is stored;** it never copies or sorts it again. New rows are put in order when added.

| Unit | Stored | Per new fact | Solve |
|---|---|---|---|
| pit loss (7 values) | a row per finished stop and per pit exit | add the row | robust, over the rows; only when a row was added (about 40 stops a race) |
| tyre warm-up | a row per out-lap and second lap; lap shares per track section as running figures | add the row | from the rows, only when one was added |
| passing difficulty, racecraft | a row per finished fight (exists) | add the row | over all rows, only when one was added (§6) |
| tyre pace (5 values) | a row per clean lap, sums where the fit is linear | add the lap | lap noise and loss scale over all rows, the noise fit once for both values (§6) |
| degradation | per car and stint the filter's state | one filter step | none |
| driver mistakes | per car and lap the summed loss | add the section | from the sums |
| fuel, track evolution, race mode, neutralised wear | the fit's sums | add the lap | a small fixed-size system |
| safety car, incidents, pit-stop times and odds | counts, and a row per event | add the event | only when one was added |
| crossover, lap overview, driver noise, race interaction, track wetness | per lap number or car what was decided | add the lap | none; wetness goes back only to laps the new lap can change |
| alarms, car bands, fuel, ERS, tyre life, raising average, pit loss | nothing of their own | read the shared lap index | none |
| `lap-times`, `incidents`, `mistakes`, `race-interaction-zones` | as today, kept in order | as today | `output` no longer rebuilds |

What each unit stores is confirmed in its own task. Known trap: some older rows depend on later laps (the share of a lap before the pit exit is measured from all clean laps). Those keep the raw figure in the row and apply the shared running figure when read.

**A late or corrected fact** (a lap confirmed after the line) replaces its row. **A flashback** rebuilds from the start, as today (C30).

## 5. Proof

- Running result equals from scratch at every sampled frame, after flashbacks, and after a profile or assignment change (C31.3, existing property test, extended).
- The extended C31.1 count for **every** unit, quick ones included: a unit that reads more than 2 × as much at lap 70 as at lap 7 fails, unless it is listed with its reason (§6).
- Same numbers as today: every converted unit's output against the old one on a full race, bit for bit, or to rounding where sums are added in another order.
- Speed, on a long race: no race minute above 15 s of main-thread time, and minute 50 at most 1.5 × minute 5. Run with default and with learned profiles.

## 6. What is not O(n) with the current formulas

- **Tyre lap noise and loss scale:** one unknown per lap, and a robust fit. About 1,000 rows late in a race.
- **Passing difficulty:** the fit goes over all fights again.
- **Pit loss, incidents, safety car:** robust over their rows, but the rows are few.

These stop rereading the race, but each solve still grows with its rows. First find out why one lap-noise solve takes about 1 s at minute 15 and 0.1 s at minute 50: that is not growth with the race, so something else is wrong there. Then measure, and only if the limit of §5 is missed decide between a method that updates step by step (slightly different numbers) and solving off the live thread.

## 7. Order

1. The two contract changes, then the extended count test and the long-race speed test, listing today's failures.
2. The shared lap index, and the outputs of the four incremental units.
3. Pit loss, tyre warm-up, passing, mistakes, degradation (about 52 s of the 77 s at minute 50).
4. Tyre pace, with the lap-noise finding.
5. The remaining growing units.
6. Measure with learned profiles; keep uncertainty results whose inputs did not change, if they still cost.

On `race-model/switch`, before any new Euler run. Each step is measured with the same replay.
