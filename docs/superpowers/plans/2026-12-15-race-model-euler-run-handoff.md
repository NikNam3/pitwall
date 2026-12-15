# Handoff: the one Euler run (race model, step 3 of the run5 sequence)

Written 2026-12-15 when the simulator switch finished (plan `2026-12-11-race-model-simulator-switch.md`, Task Z). Start a new session here.

## What it is

The simulator switch is done on **`race-model/switch`** (head: see "Branch head" below). It is **not on main** (review A21; memory "Euler: branch first"). One Euler run scores it. If the scores confirm it, the branch merges to main. If not, we fix on the branch and score again.

## Branch head

- `race-model/switch` at **f512cf80** (2026-12-15 evening; pushed). After the C89 review at 4ce0cc1b: the budget work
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

## What the run scores

- `pitwall score <recording> --leave-out-learn --json <out.json>` on **every stored race**, with `forecast-score.predictiveRaces` > 0 in the run's `config.json`. Each forecast case then draws that many scenarios. Start with the value the speed budget allows on one node. `--leave-out-learn` first learns from every other round's stored sessions, then runs on that (leave-one-out); it stores nothing.
- `--compare <main.json>` against the same command on main's head, so every number sits beside the old one.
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
- **Rules-version rebuild (C61, C90).** The switch changes modules that can change the log, so the rules version differs from main's. The first read rebuilds every stored session from its recording. Run `pitwall reprocess --workers n` on the copy first, offline, with `n` up to the node's cores (HPC only: memory "No HPC jobs on the laptop").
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
