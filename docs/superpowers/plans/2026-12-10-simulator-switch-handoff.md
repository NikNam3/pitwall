# Handoff: the simulator switch (race model, step 2 of the run5 sequence)

Written 2026-12-10 after FIXRUN5 merged to main (b82ef1bf). Start a new session here.

## What it is

Run5 revision spec §0 (`docs/superpowers/specs/2026-12-07-race-model-run5-revision.md`), step 2. Steps: 1. FIXRUN5 (done); 2. **the simulator switch** (this); 3. **one Euler run** that confirms both (no Euler run before it).

From spec §0.2: everything Plan 3 reserved switches on at once:
- every lap the simulator draws comes from profiles: `packages/analysis/src/lap-model/from-profiles.ts:4`, `lap-model/index.ts:31-41`, `race-forecast`, `shared/forecast-field`;
- every fact about the world leaves config at once (C47): `scPaceFactor`, `vscPaceFactor`, `scWearFactor`, `scFuelFactor`, `vscWearFactor`, `vscFuelFactor`, `coldTyreLap*`, `gridGapMsPerPlace`;
- the stop-cost path that reads `defaults.pitLossMs` as a whole stop (`race-forecast/stop.ts:20-26`) reads the R86 lane loss + R87 stop mixture instead (`stopCostOverLaps` now returns its parts: `inLapLaneMs`, `outLapLaneMs`, `stationaryMs`, `remainderMs`);
- the start and the SC queue through the shared functions FIXRUN5 built: `race-start` (R82; spec §1 "Interaction on laps 1–2": the start term replaces the interaction's hold on laps 1–2, `race-forecast/index.ts:188`, so lap-1 traffic counts once) and `queueStates` + `mixedLapMs` in `packages/analysis/src/shared/neutralised-lap/` (R83; queue chained from the leader, user 2026-12-08 b).
- Research 26 §7c (in `2026-11-22-race-model-handoff-plan-2.md`): E2 (lane loss) and E10 (warm-up) switch on together; every switch is guarded by `pitwall score` through the simulator, not only the estimator's own check.

## How to start

1. Read: CLAUDE.md + the contract; spec §0–§3 and §7–§9 of the run5 revision; `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`, `2026-11-22-race-model-{math,entry-keys,review-decisions}.md`; the Plan 1/2 plans in `docs/superpowers/plans/2026-11-2*-race-model-*` for what Plan 3 was to do (integrate, migrate, accept; contract change §5 list in `docs/superpowers/specs/2026-11-22-race-model-contract-change.md`).
2. Write the plan (writing-plans): tasks in two phases (C82), briefs per `docs/tasks/_template.md` (lean tests: no fixed id lists, version pins, catalogue copies, premise tests). The user approves the written plan explicitly, then gives a separate go. Model questions go to the user in plain chat (lettered options + recommendation); never the question dialog.
3. Run it as FIXRUN5 ran: ledger `.superpowers/sdd/2026-11-22-race-model/` (`progress.md`, `launch.sh`, `briefs/`, `reports/`), max 4 `claude -p` workers, `vitest --maxWorkers=3`, progress page https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt updated every 30 min, `sweep-tmp.sh` running (it died once and `/tmp` filled).

## Open for the user (raise early)

- **Neutral spreads widened by supervisor ruling** to the catalogue minimum range / 4 (marked in the entry-keys doc): `race-hazard.scDeltaFactor` 0.15 → 0.25, `race-start.driverMs` 1000 → 2500, `pit-loss.laneMs.noise` 500 → 750, the three driver noise factors 0.5 → 1.2, `pit-stop.driverLevelOdds.*` 2 → 3, file corrections 0.3 / 1.0 → 0.375 / 1.5. Not yet confirmed by the user.
- **D6 reading** (CHECK Q A): a held window reads its level as of the leader's latest crossing at or before the window start (exact per-window copies missed the closure budget 850 vs 370 ms). D6 applies to every held session, practice included.

## Follow-ups (not part of the switch)

- Suite audit (user "c", 2026-12-09): one read-only agent classifies pins and premise tests, per-file run time, a delete/merge list; the user decides; C82 limits deletions.
- `apps/bridge/test/planning/{planning-round,round-open-last-choice}.test.ts`: ~10 s per case, at their bound; they time out in every full check under load and pass alone (same on main). Profile and fix the slowness; never raise a timeout.
- Three test-file header comments still cite `reports/run5/diag.md` instead of research 28 (`incident-rates/masked`, `mistakes/masked`, `race-interaction/difficulty-per-race`).
