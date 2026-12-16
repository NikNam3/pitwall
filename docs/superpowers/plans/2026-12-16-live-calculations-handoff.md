# Handoff: building the live calculations

For the session that builds the plan. State: 2026-12-16, evening.

## Read

1. Plan: `docs/superpowers/plans/2026-12-16-live-calculations-linear.md` (15 tasks, 3a included).
2. Design, approved by the user: `docs/superpowers/specs/2026-12-16-live-calculations-linear.md`.
3. Inventory: `docs/superpowers/plans/2026-12-16-algorithm-runtimes.md`.
4. Scripts and measurements: `.superpowers/sdd/2026-12-16-live-calculations/README.md` (not in git).

## State

- Contract: C31 point 1 and C31a, approved by the user, on main (56853f1d) and on the switch branch (59867242).
- Code: only the pit-exit fix (switch e888e568). Its tests pass; several forecast tests take 4 to 6 s against a 5 s limit, with and without it. One tyre lap-noise test (`tyre-pace.driver-lap-noise passes checkEstimator`) timed out at 10 minutes under load and was not run again.
- The build starts from `race-model/switch` at 59867242. Nothing of the plan is built.
- Euler: nothing running or queued. The smoke 25037808 hit its 8 h limit because of these calculations.

## Decisions by the user

- Same numbers as today; growing stored lists are fine; a formula that needs all old data may keep it.
- The user said on 2026-12-16 that the next session builds. **Open: who executes it.** Asked, not answered: worker processes (`claude -p`), one for the tests and one for the code per task (C82), one task at a time, at most 4 at once (recommended); or the session itself, which needs an exception from C82. Ask before starting workers.

## Open points

- **Learned profiles:** made (43 minutes, one thread) and saved as `learned.bin` in the run folder; plan Task 2 turns them into the fixture. Measured: 96 s per 60 s of race at minute 5 (default profiles 28 s); minute 15 roughly 11 minutes, extrapolated from about a fifth of it. Main cause: `(I − S)⁻¹` inverted again for every value on every pass, so **Task 3a** is the most important single fix. Its effect is expected, not measured. Numbers: `measurements/units-learned.json` and `learned-to-minute-12.cpuprofile`, read with `scripts/learned-vs-default.mjs` (from the run folder) and `scripts/prof-tree.mjs <folder with the profile>`.
- **Lap-noise restarts** (Task 11) and **learned profiles over the limit** (Task 14): both go back to the user.
- **Not part of this:** pit loss may count cars in for a penalty or a repair as "not pitting" (inventory §7).

## After the build

`pnpm check` and `pnpm test:acceptance`, then back to `2026-12-15-race-model-euler-run-handoff.md`: rebuild on Euler only if the rules version changed, the smoke again, then the full run. Each Euler submission needs the user's go, with its worst-case memory hours.
