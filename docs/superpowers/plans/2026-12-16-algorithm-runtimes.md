# Live calculations: algorithms and their runtimes

Date: 2026-12-16. Code: `race-model/switch` at d790ab47 plus the pit-exit fix. Replaces `2026-12-16-recalculation-inventory.md`.

**Result.** Today almost every algorithm below is O(n²) or worse over a race. Keeping the same results, most can be O(n). About ten really need old data again at a solve; for all but two of those the data is small (a few dozen stops, a few hundred fights, one car's laps). The two that matter are the tyre lap-noise and loss-scale fits.

## How to read it

What grows, with the real sizes in the 60-lap Singapore race (`2026-11-16_23-49-46_5929b668ce223b5d_car19`):

| Symbol | Meaning | Minute 5 | Minute 50 | Minute 85 |
|---|---|---|---|---|
| L | lap records (each driven lap is stored twice: provisional, then confirmed) | 88 | 1,172 | 1,982 |
| X | track-section crossings (50 per lap) | 2,898 | 29,820 | 50,081 |
| S | pit stops | 1 | 18 | 39 |
| F | finished braking-zone fights (can go down: a fight is judged again when a car's pace estimate moves) | 42 | 783 | 822 |
| N | laps of the leader | | | about 60 at the end |
| T | views, about 41 a second | | | about 200,000 |

C = 20 cars is a constant. l = laps of one stint.

- **Total today** = cost of one call × calls in a race.
- **Lowest total** = the best found that gives the **same result**, up to rounding. Growing stored lists are allowed.
- **s/min** = seconds of main-thread time per race minute at minute 50, default profiles, measured. 60 is the limit for the whole panel.
- Source: code reading, main claims checked by hand; the timings and sizes are measured. Iteration counts inside most fits are not measured.

## 1. Can be O(n) with the same result

| Algorithm | Runs on | Total today | Lowest total | How | s/min |
|---|---|---|---|---|---|
| Pit loss: time lost per stop | every crossing, the same work in 6 values | X · (X + L) | X + L | a row per stop, final 200 s after its exit (later if a lapped car is still needed) | 6.5 with the fits of §2 |
| Pit exit: where the stretch ends (finding exits and section times) | every crossing | X² | X + L | look at each crossing once | 13.9 with the fit of §2 |
| Tyre warm-up, laps 1 and 2 | every crossing, twice | X² | X + L · log L | a row per out-lap; the share before the exit is one shared running median | 10.7 |
| Driver mistakes: spread of small losses | every crossing | X · L | L | count, sum, sum of logs per driver | 2.9 |
| `mistakes` output | 4 times a second | T · X | X | hand on the stored entries instead of rebuilding all | 0.7 |
| `lap-times` output | every view | T · L | L + T | best laps and newest lap per car | 1.8 |
| `incidents` output | 4 times a second | T · incidents · L | incidents + T | settle an incident once, store its leader lap | 0.2 |
| Held fights, `race-interaction` counts | crossings; each lap from scratch | X · F and L · X | X + pace changes | append; recount only the pair whose pace moved | 0.7 |
| Crossover | every view | T · L | L | the laps of one lap number (≤ 20) | 2.3 |
| Lap overview | each lap | L² | L · l | one status per lap; colours of the current stint only | 0.7 |
| Tyre degradation | every view | T · L | L · l | refit only the current stint of the car that finished a lap; older stints when their start value changes | 7.0 |
| Fuel on green laps (5 values), burn per driver | each lap | L² | L | count, sum, sum of squares per driver | 0.2 |
| Wear factors (13 values) | each lap | L², the driver value 20 × that | L | the same sums; built 13 times per lap today | 0.4 |
| Fuel against track evolution | each lap | L² | L | it already solves from fixed sums, but rebuilds them from all laps | 0.1 |
| Track base lap of the session | each lap | L² | L | sums per car, driver and tyre | 0.1 |
| Retirements, mistake rates | each lap | L², L · X (3 times) | L + X | counts | 0.1 |
| Safety-car periods, queue and pace (10 values) | each lap | L² | L | one counter, a row per period | 0.1 |
| Start pace | each lap, all race | L² | constant after lap 2 | keep the laps 1 and 2 | 1.0 |
| Free air, time losses (driver noise, wetness) | each lap | L · X | X | look at each crossing once | 0.9 with the fit of §2 |
| Battery, fuel burn, car bands, alarms, tyre life, tyre model fit | 1 to 4 times a second | T · L | L + T | newest lap, or the last 5, per car | 0.6 |
| Raising average, pit loss per stop, rival stops | each lap | L² | L · N, S², L · C | one car's sorted laps; a new stop moves every stop's loss through the median | below 0.1 |

## 2. Needs old data again, so more than O(n) with the same result

| Algorithm | Why | Rows | Total today | Lowest total | s/min |
|---|---|---|---|---|---|
| **Tyre lap noise** | one unknown per lap number, and every driver's noise sets the weight of all his laps | all clean laps (469 at minute 50) | solves × laps, with up to 139 fits per solve, done in two values | solves × laps, O(n²) | 7.4 |
| **Tyre loss scale** | which laps are outliers depends on the answer | the same laps | solves × laps × up to 65 shifted fits | the same order | 2.4 |
| **Passing difficulty, racecraft** | curved formula; each fight has its own known part | F, fewer when equal fights are counted together | X · F · about 40 fits | changes · F · about 40 | 11.2 |
| Pit exit: spread of the shares | outlier weights over all clean laps | about 1,000 | X · S · L | L · L, once per exit spot | in §1 |
| Driver scatter | laps are trimmed around a median, so old laps can come back in | one car's laps, ≤ 60 | L² · 20 passes | L · N, only cars whose laps changed | in §1 |
| Pit-loss values | outlier weights | S, ≤ 39 | X · S, up to 9 fits each | S², tiny | in §1 |
| Pit-stop odds | mixture over the stops | S | S² | S², tiny | 0.2 |
| Fuel and wear under SC and VSC | curved in each lap's neutralised share | neutralised laps only | L · those laps | (those laps)², only when one is added | 0.1 |
| Size of big mistakes, length of SC periods | outlier weights | a handful | L · rows | rows², tiny | below 0.1 |
| Track wetness | an older lap can turn wet or dry later | N, ≤ 60 | L · N² | L · N | 0.3 |

## 3. Does not go back over the race

- **Strategy, pit sweep, undercut, safety-car call:** simulate from the current state, so the cost follows the laps left. But each of the four builds its starting point separately, and that rebuilds degradation, wetness, driver noise and others from lap 1 on the main thread.
- **Uncertainty of a value:** matrix size = the values linked to it, not the laps. It stays flat in a race but can grow a lot with learned profiles. For a value on its own, two inversions are repeated each lap although the matrix depends only on the loaded profiles. Size with learned profiles not measured.
- **Flat per call already:** `battle`, `gaps`, `damage`, `tyre-model`, `stop-cost`, `rejoin`, `circle`, `track-positions`.

## 4. Work with no result in a race

| What | Why |
|---|---|
| Race mode | measures every race lap again, then drops the result: it is marked as not changing within a session (correction: it was called the one pace value a race teaches) |
| Fresh-tyre offset, wear curve, wear swing, pit-stop levels | go over laps or stops, then return nothing in a live race |
| Tyre lap noise and others on the confirmed record | the second record of a lap often changes nothing; in the count below most solves came in identical pairs |
| Warm-up lap 2 | runs on every crossing but uses none |

## 5. Why tyre lap noise is slowest early on

Counted in one solve (the timings include other load; the counts do not):

| Minute | Clean laps | Full fits | Restarts after dropping a driver |
|---|---|---|---|
| 8 | 38 | 1 | 0 (too few laps, stops at once) |
| 12 | 94 | 57 | 44 |
| 15 | 119 | 119 to 139 | 100 to 117 |
| 20 | 177 | 52 to 58 | 39 to 44 |
| 30 | 292 | 17 to 19 | 0 |
| 50 | 469 | 1 | 0 |

A driver with few laps cannot be told from the lap effects. The fit drops him and starts again, and repeats that for each of up to 42 shifted versions. So this cost is restarts, not race length. Loss scale has the same pattern on a smaller scale: its quick refit fails for 16 to 31 of its shifted versions up to minute 30, 4 at minute 50, and falls back to a full one.

## 6. Scoring (a worker job)

`forecast-score` rebuilds every past moment of the race after every leader lap, each from lap 1: about N · (N + S) rebuilds, each over the whole race so far, so **O(n³)**. A scored case does not change later, so one new moment per lap is enough; `pitwall score` needs only the last result. It also runs in every live race (C49: jobs always), although no display shows its result.

## 7. Found on the way, not about speed

Pit loss compares a stopping car with cars that do not pit. Only cars on a routine stop are left out of that group, so a car in for a penalty or a repair can still be in it. The median limits the effect; not measured.
