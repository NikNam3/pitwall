# Handoff: the one Euler run (race model, step 3 of the run5 sequence)

Written 2026-12-15 when the simulator switch finished (plan `2026-12-11-race-model-simulator-switch.md`, Task Z). Start a new session here.

## What it is

The simulator switch is done on **`race-model/switch`** (head: see "Branch head" below). It is **not on main** (review A21; memory "Euler: branch first"). One Euler run scores it. If the scores confirm it, the branch merges to main. If not, we fix on the branch and score again.

## Branch head

- `race-model/switch` at **562d0888** (2026-12-15 night; pushed): f512cf80 plus `pitwall score --exclude` and `--predictive-races` and the Euler scoring job (no change in `packages/`; 226 related tests, typecheck, lint, depcruise). After the C89 review at 4ce0cc1b: the budget work
  (ledger entries 13:10 and 16:35): the chained draw keeps layer 1's draw on its scale (a far-tail draw threw; regression
  test `term-scale`), the starting point's race model in one pass over the laps, the imperfection's gamma in the lap-draw
  table, the engine's profiles view kept per snapshot and association, refined passes without per-key rescans, undercut's
  `maxScenarioPolicies` 8,000 (user, option A); `gen:strategy-reference` now runs with a 12 GB heap (the switch keeps a
  drawn model per scenario, 50,000 scenarios peak at 7.8 GB). Every change keeps results
  identical except undercut's cap. Verified with the related tests, typecheck, lint, depcruise (C88); `pnpm check` runs
  before the merge to main.
- Gates on the laptop: `pnpm check` (Z, clean at 4ce0cc1b), Task U's screenshots (user; may run while Euler scores).
  Forecast **accuracy** is not a laptop gate (plan Q5 c; user 2026-12-14): it is this run's job.
- **Known speed misses, accepted by the user to go to Euler (2026-12-15):** replay pipeline 2.8 ms per frame (2; main
  2.27 also misses); forecast-field build 2.9 ms (2); strategy-input prepare 22–25 ms (20); refined per-pass budgets at
  2.2–4 ms (2; `wear-factors.driver` ~4–5.7, also missing on main): each pass re-fits the live session's observe at two
  points per read, per-estimator work in seven units, a task after the run; race-hazard 0.13 ms (0.1); wear-factors
  observe ratio (3×). Speed budgets never run on Euler.
- **The strategy reference is stale** (`test-support/fixtures/strategy-reference.json`, hashed over `packages/analysis/src`):
  its regeneration on the laptop was stopped for low memory. It is a test fixture only (the strategy budget's "good
  selection"); the scores do not read it. Regenerate it on Euler or a quiet laptop: `pnpm gen:strategy-reference`
  (~31 min, ~8 GB), commit it on the branch.

## Run state

- 2026-12-15 night: submitted on Euler: rebuild **25029543**, then the scoring smoke **25029772** (starts only after a clean rebuild; `SMOKE=1`, 100 drawn races, 2 CPUs, 8 GB, 8 h; Euler bills reserved memory × run time, so requests stay near measured peaks, user 2026-12-15). Code: switch 562d0888 (`~/pitwall`), main 882e09f2 (`~/pitwall-main`).
- Rebuild 25029543: clean, 62 of 62 stored sessions current, 8 min 37 s, process peak 15.6 GB of 16 GB (about 1 GB per worker).
- Smoke 25029772: **the switch failed on its first race**, after about 24 min on one CPU before the first forecast: the chained draw threw at learned values that read each other (`T` and the offsets that are fractions of it). Fixed by R99 (math §12) in switch **d790ab47**. The job goes on only for main's long-race baseline (kept in `~/pitwall-out/score-main-pitwall-882e09f2/`) and is cancelled once that is saved.
- Smoke **25037808** (switch d790ab47, same limits: 2 CPUs, 8 GB, 8 h) starts when 25029772 ends.
- The user chose to score without the practice and qualifying basis (A).
- Smoke 25037808: **hit its 8 h limit.** R99 holds (the draw no longer throws). Most of the time went into the live calculations on the main thread, which go over the race again for every new lap or crossing.
- 2026-12-16: the user stopped Euler; nothing is running or queued. The full run was never approved.
- Next: build `2026-12-16-live-calculations-linear.md` first (handoff: `2026-12-16-live-calculations-handoff.md`), then the smoke again, then ask the user for the full run.

## What the run scores

- **Job:** `scripts/euler/score.sbatch` on the switch; steps in `scripts/euler/README.md`, "Scoring the forecasts": pack the switch and main, rebuild, smoke (the shortest and the biggest race), then the full run. It prints every switch number beside main's and fails when a race has forecast cases but no coverage.
- **Switch:** `pitwall score <recording> --leave-out-learn --exclude exclude-start-practice.json --predictive-races <n> --json … --compare <main.json>`. `--leave-out-learn` first learns from every other round's stored sessions, without the excluded ones, then runs on that (leave-one-out); it stores nothing. `--predictive-races` is the number of drawn races per forecast case (coverage). `predictiveRaces` in `config.json` does **not** work here: score takes a recording's config from its own sidecar, and 289 of the 292 recordings have one (checked 2026-12-15).
- **Main (baseline):** plain `pitwall score <recording> --json …`. Main's score job reads no learned profile (`profiles: unknown('notApplicable')`, `forecast-score/job.ts`) and opens no database, so it needs no leave-out learning, no exclude list and no data dir of its own. It scores with the priors and driver profiles recorded beside each recording, which is not leave-one-out.
- **Races:** 220 of the 251 stored races are the excluded start practice; of the other 31, those with at least 4 laps are scored (14 or 15 recordings, counted after the rebuild; both feeds of a two-feed race). 8 are Texas (5 races); outside it only Singapore (60 laps) and Las Vegas (50) are long dry races, beside short runs at Las Vegas (6) and Suzuka (10): "no worse on the other races" rests mainly on those two.
- **No practice or qualifying evidence, on either side:** `pitwall score` runs without storage, so `view.basis` is empty and the switch's refinement from the round's other sessions is not scored. Accepted for this run (user, 2026-12-15); giving score the stored basis is later work.
- **Old track sidecars are moved aside on Euler's copy** (the job does it). Sidecars written before 2026-12-11 have no `pitLaneLossMs`; without it, and with no other round on the track to learn it from, the switch has no starting point and scores nothing (Las Vegas 2026-11-21, 6 laps: all 40 cases lost with its sidecar, every starting point known without it). Without a sidecar each checkout reads its committed track file (C62b).
- **Case counts are compared with main's:** the summary marks a race with fewer cases than main. Known: the two-car Texas sessions of 2026-11-18/19 (`c1b5b465…`, three recordings) lose the cases after their stop, because a replay names tyre profiles only for the compounds known at the start (live, the bridge commits an association decision for a late one, C62c; these recordings predate it). The other dry races name every compound at the start (checked 2026-12-15). The wet Silverstone and Miami races have no dry case on either side.
- **Trial on the laptop (2026-12-15, two short recordings, 20 drawn races):** the job ran end to end; Las Vegas 6 laps: 40 cases on both sides, 243 s and 2.5 GB on the switch, 163 s on main. Its accuracy says nothing: the learning had two tiny sessions.
- **Not measured yet:** wall time and memory of a score on a full-length race. `score.sbatch`'s time, memory and `PAR` defaults are guesses until the smoke.
- **Target (design §16, `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`):**
  - better on Texas in every row;
  - no worse on the other stored races, each scored leave-one-out;
  - calibrated: coverage of the 50 % and 90 % intervals within a few points per slice (§13).
- **Baseline (both feeds):**
  - AI pace bias −0.37 / −0.24 / −0.70 s at horizon 1 / 5 / 10;
  - AI mean absolute error 0.73 / 2.2 s at h1 / h10;
  - human bias about ±0.1 s;
  - position CRPS: humans 0.13–0.25, AI 0.3–1.9 places;
  - rejoin: AI 2.1 places mean absolute error;
  - undercut: AI 8.7 s mean absolute error.
- The pre-race planning forecast and the whole-race spread get their first score; that score is their baseline.

## Before the run: what changes on the data

- **Copies only (review B18).** The branch runs only on a copy of the data dir and the recordings, never on `~/.local/share/pitwall`. G's migration, a learned `ratingGuess` and the rules-version rebuild cannot be undone cleanly by main.
- **Rules-version rebuild (C61, C90).** The switch changes modules that can change the log, so the rules version differs from main's. The first read rebuilds every stored session from its recording. Run `rebuild.sbatch` first (`pitwall reprocess --workers n` on Euler's copy; HPC only: memory "No HPC jobs on the laptop"). `score.sbatch` checks it and stops when a session is stale.
- **Old recordings forecast on declared defaults (R92).** A recording without a snapshot sidecar (every recording before Plan 2's M5) replays with an empty snapshot: every key is its declared default. `--leave-out-learn` gives each race learned profiles in its place. Plan 3b decodes the old sidecars where the keys match.
- **A new AI driver (plan B9 a).** An AI driver first seen after the last learning run reads `β_guess` (R85) until the next learning run fills its profile. In the leave-one-out scores this happens only for a driver who appears in one race alone.

## After the run

- **Confirmed:** merge `race-model/switch` into main (`pnpm check` first, C88), push, update the progress page and memory.
- **Not confirmed:** list each failing row with its race and slice. Fix on the branch, with related tests only (memory "Euler: branch first"), and score again. A model rule nobody stated goes to the user first.

## Plan 3b (after the merge; plan Q1 b)

- calibration (store, sets, sidecar, topics, panel, decision);
- the old drivers store and its sidecar, `view.priors`, `view.drivers`;
- `driver-noise`'s old fields, which stay while `DRIVER_NOISE_PROFILES` reads them (review A20);
- decoding old priors and profiles sidecars (design §14);
- the seat-link migration on the user's data dir;
- the acceptance gate;
- what stays unswitched (no profile entry yet):
  - DRS parameters, the DRS pass factor and straight gain;
  - `minGapMs`;
  - the rival behaviour forecast (`rival-stops`);
  - the grid start's compound odds;
  - fresh race sets;
  - start fuel;
  - the wet values;
  - the dry-reference calibration source's prior offsets (`track-wetness/dry-reference.ts` `sourceReference`).
