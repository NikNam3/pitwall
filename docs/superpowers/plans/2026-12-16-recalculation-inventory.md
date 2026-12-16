# What is calculated again from the start, and whether it has to be

Date: 2026-12-16. Asked for by the user after the Euler scoring runs. Code: `race-model/switch` at d790ab47 plus the pit-exit fix (one pass over the crossings for all exits).

**Result: nothing has to read the whole race again on every update.** Where old answers really do move with new data, the *solving* has to be repeated, once per new lap, stop or fight; the *rereading* does not (track wetness is the one partial exception). Everything marked shortcut was built as "calculate from scratch" because that is simpler to write and to keep correct (contract C31: quick units; the user kept the refined values that way on 2026-12-11, to be revisited when a cost that grows with the race showed up).

## How it was measured

- One replay of the 60-lap Singapore race (`2026-11-16_23-49-46_5929b668ce223b5d_car19`) on the laptop, all 204 calculation units switched on, timed during race minutes 5, 15, 30 and 50 (minute 75 was not reached).
- All units together, per 60 s of racing: 20 s at minute 5, 88 s at minute 15, 50 s at minute 30, 77 s at minute 50. Above 60 s the panel falls behind.
- Default profiles. With learned profiles (the Euler run) the uncertainty of each value costs much more: there 45 % of the time was matrix inversion. Not measured per unit.
- Strategy jobs run in worker threads and are not in these numbers. Verdicts rest on the code of the expensive units; for the small ones on what they declare they read, so those are less certain.

## A real must

| What | Why |
|---|---|
| Everything after a flashback | laps that counted no longer happened (C27, C30) |
| The refined values after a profile or basis change | their starting point changed; rare |
| Solving a joint fit again when a lap, stop or fight is added | every unknown in it moves together, so old answers shift; from stored sums, not from lap 1 |
| A value's uncertainty when something it depends on changed | it is calculated from those values; if nothing changed, the old result still holds |
| Strategy, pit sweep, undercut and safety-car simulations | they start from the current state, which is new each lap |
| A lap corrected after the line | that lap only |

## Calculated from the start in a live race

Calls and seconds are for one race minute. Milliseconds are per call, summed over the group's units.

| What | Runs when | Calls at min 50 | ms per call, min 5 → 50 | s per race minute, min 5 → 50 | Really needs | Verdict |
|---|---|---|---|---|---|---|
| Pit-loss values (7) | any car crosses any track section | 391 | 1.5 → 52.2 | 0.9 → 20.4 | the newest stop, or the first crossing after a pit exit | **shortcut** (twice: runs when nothing new arrived, and reads every stop again) |
| Passing difficulty, racecraft (2) | any crossing | 401 | 3.4 → 27.9 | 2.0 → 11.2 | a newly finished braking-zone fight | **shortcut** for the trigger; the fit over all fights is a **must**, once per new fight |
| Tyre warm-up (2) | any crossing | 405 | 0.7 → 26.5 | 0.4 → 10.7 | a finished out-lap or second lap | **shortcut** |
| Driver mistakes spread (1) | any crossing | 388 | 0.6 → 7.6 | 0.4 → 2.9 | a newly measured time loss | **shortcut** for the trigger; the measuring already adds up step by step |
| Tyre pace: lap noise (2) | each lap of any car | 31 | 1.3 → 239.5 | 0.0 → 7.4 | the new lap | **must** to solve again (every lap shifts the fit); **shortcut** that the same fit is solved twice, once per value, from all laps |
| Tyre pace: wear loss, fresh offset (3) | each lap of any car | 31 | 2.5 → 82.8 | 0.1 → 2.6 | the new lap | **must** to solve again; **shortcut** to reread all laps |
| Start pace (3) | each lap of any car | 34 | 21.2 → 29.1 | 0.7 → 1.0 | laps 1 and 2 only | **shortcut**: nothing new after lap 2, yet it runs all race |
| Car, driver and session pace (7) | each lap of any car | 31 | 3.1 → 6.1 | 0.1 → 0.2 | in a race, race mode only (the rest learns from practice and qualifying) | **shortcut**: in a race the other six have nothing to learn, and race mode is a sum per driver |
| Fuel (9) | each lap of any car | 30 | 6.0 → 9.7 | 0.2 → 0.3 | the new lap | **shortcut**: running totals |
| Fuel against track evolution (1) | each lap of any car | 31 | 0.9 → 3.3 | 0.0 → 0.1 | the new lap | **must** to solve again (fuel and evolution move together); **shortcut** to reread all laps |
| Wear factors, neutralised wear (15) | each lap of any car | 30 | 8.8 → 12.1 | 0.3 → 0.4 | the new lap | wear factors already add up step by step; neutralised wear is a **shortcut** |
| Incidents, safety car (14) | each lap of any car | 30 | 4.4 → 10.2 | 0.1 → 0.3 | a new event or lap | **shortcut**: counts; the mistake ones already add up step by step |
| Pit-stop times and odds (5) | a pit stop | 6 | 0.0 → 36.3 | 0.0 → 0.2 | the new stop | the odds fit is a **must** per stop; rereading all stops is a **shortcut**, but small |
| Tyre degradation | **every frame** (about 41 a second here) | 2458 | 1.6 → 2.8 | 5.7 → 7.0 | a finished lap, stint or tyre choice | **shortcut**: it reads the live tyres, which change every frame, so it replays every stint of every car each time |
| Crossover (wet/dry) | every frame | 2458 | 0.2 → 0.9 | 0.7 → 2.3 | a finished lap | **shortcut** |
| Stop cost | every frame | 2458 | 0.3 → 0.3 | 1.2 → 0.8 | a finished lap or stop | **shortcut** |
| Driver noise | each lap of any car | 30 | 2.5 → 21.4 | 0.1 → 0.6 | the new lap | **shortcut** |
| Race interaction (display values) | each lap of any car | 30 | 1.5 → 11.8 | 0.0 → 0.4 | the new lap | **shortcut**; the zones it counts are already added up elsewhere |
| Track wetness | each lap of any car | 30 | 2.2 → 8.4 | 0.1 → 0.3 | the new lap | partly a **must**: a later lap can change which earlier laps count as dry |
| Lap overview | each lap of any car | 31 | 1.9 → 20.8 | 0.1 → 0.6 | the new lap; a stint's colours when its fastest lap changes | **shortcut** |
| Tyre model fit | each lap, and once a second | 58 | 2.0 → 2.1 | 0.2 → 0.1 | the current stint | **shortcut**, small and flat |
| Fuel, ERS, car bands, tyre life, alarms | 2 to 4 times a second | 158 | 1.0 → 3.8 | 0.2 → 0.5 | the latest lap | **shortcut**: they look through all laps to find the latest; small |
| Pit loss, pit window, raising average, rival stops, strategy overview, race hazard | each frame or lap | 158 | 1.2 → 2.3 | 0.1 → 0.1 | the latest lap or stop | **shortcut**, small |

Already step by step (8): `battle`, `damage`, `gaps`, `incidents`, `lap-times`, `mistakes`, `race-interaction-zones`, `wear-factors-live`. The 71 `round:` units run only when the basis or the profiles change. The other units read the current state or other units' results, not the race so far.

## Outside a live race

| What | Verdict |
|---|---|
| `pitwall score` runs every always-on unit during its replay, though its job reads none | **shortcut**: load only the scoring feature (tried: same scores, 91 s → 18 s on a 6-lap race) |
| `pitwall score` scores the whole race again after every lap and keeps only the last result | **shortcut**: score once at the end |
| `score --leave-out-learn` measures every stored session again for each scored race (about 24 min on Euler) | measuring is a **shortcut** (one session's measurements do not depend on which race is left out, except where they use values learned before them); fitting without that race is a **must** |
| Each scored moment is rebuilt from a cut-down copy of the race | a **must** that it sees only what was known then; starting each moment from lap 1 is a **shortcut** (`runAsOfSeries` exists for step-by-step units) |
| Stored sessions are rebuilt after any change to the code that writes the log, comments included | a **must** when the rules changed; for a comment a deliberate choice (C90) |

## Order of repair

User, 2026-12-16: the problem is the rereading itself. Going over everything from the start to now on each update is O(n²) over a race; most calculations should be O(n): each lap, stop, crossing or fight is processed once. Running them less often only makes the O(n²) smaller, so it is not the repair.

1. **Each unit's statistic becomes a running one:** new facts are added to what is stored, nothing is reread (C31, incremental). Most expensive first: pit loss, passing difficulty, tyre warm-up, tyre pace, degradation. A unit with nothing new then has nothing to do, so the needless runs go too.
2. **Joint fits solve from the stored statistic.** To settle per fit in the design: which can work from fixed-size sums, and which have an unknown per lap or need every fight again (tyre lap noise, passing difficulty) and so still grow a little per solve.
3. **Uncertainty results** are kept while their inputs did not change; measure with learned profiles first.
4. **A test that fails on rereading:** what a unit reads per update at lap 70 against lap 7 (C31 already counts it for incremental units), and a speed test late in a long race.

Open design points from December (`.superpowers/sdd/2026-11-22-race-model/reports/SW-I-implement.md`): the statistics are per whole session and keyed by profile, while a running one must be kept per car (a driver assignment can change), and some compare several cars. The 2026-12-11 reason for leaving them quick (no cost that grows with the race) no longer holds.
