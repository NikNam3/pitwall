# Race model Plan 2: questions for the user (overnight run 2026-11-24)

## Morning summary

Run stopped on the **usage limit** twice (02:45, then ~06:20; resets 08:40).
- **Merged into `race-model/integ`:** P0 + P1 and the P1 review fix (P1FIX), W1, L1, M12 + its fix (M12FIX), M2b, M6, M9 (each `pnpm check` green apart from load timeouts that pass alone; C89 reviews done, findings fixed or folded into M5).
- **Ready, waiting for one `pnpm check`:** branch `race-model/batch3` = M6FIX, C1, C2, C3, C4, C5, C6 (all implemented, typecheck clean).
- **Cut off:** M8's implement phase (partial edits in `../pitwall-wt/rm-m8`); S1's rebuild of the check data may have finished in the background (`.superpowers/sdd/2026-11-22-race-model/reports/S1-reprocess.log`).
- **Next:** resume steps (round 2) at the end of `.superpowers/sdd/2026-11-22-race-model/progress.md`.
- **Readings I ruled that you may want to check:** a pass's level uses the attacking driver's racecraft only (math §2: "track pass difficulty + driver racecraft"), not the defender's; `driver-pace.difficultySlope` is the AI driver's full difficulty slope (parent δ_diff, as entry keys §3 declares), used alone in the lap formula, not added to δ_diff (math §5.4 reads either way); an out-lap's lap-1 warm-up applies whole outside the pit-exit stretch, its fresh offset scales with the lap fraction outside it; C4: an SC/VSC duration pmf keeps the track file's shape, shifted to the learned mean (R67); the hazard shape is scaled so its mean over the race laps equals the learned rate; `driver-pace.ratingGuess` declared −0.00026 (the plan's +0.00026 as a magnitude; a higher rating is faster); session progress at race lap n = n − 1 (mean completed laps, R48); an absent `<key>#<rl>` spread = √(pooled² + raceLengthBetween²) (math §4.3); the garage panel's learn tab gets a session chooser (C62a) and a new `profiles.sessions` topic; mockup columns the topics don't carry (PARENT, SET, drill-down Δ/LAPS/SEAT/SE) left out of M9 as a follow-up.

## Q1. Is the plan board's race-length input as drawn the row U1 should build?

U1 (the plan board's race-length input, contract change 10, R73) waits for your look at the mockup (plan, review L8). `docs/design/2026-11-16-sp4.3d/plan-board.html`, section "Planning round: the race-length setting": the race inputs line gains `LENGTH` (a select of the six settings) between LAPS and RAIN; the round opens with `not set`, the header reads `no plan · LENGTH` in amber, N shows `–`, and no plan rows appear until it is set. The filled case is drawn in the planning-round board above it (`LENGTH full`).

- **A.** Approved as drawn: U1 builds it.
- **B.** Approved with changes (say which: wording of the header, place of the field, the labels).
- **C.** Not this way (describe).

Recommendation: A. Only U1 waits for this; nothing else does.

**Answer:**

## Q2. Which entry gives a driver's big-mistake size spread?

P0's `CarImperfection.bigSize` (`analyses/imperfection.ts`) has `medianMs` and `sigmaLog`, but the catalogue declares only `incident-rates.bigMistakeSize` (the median); math §2.7 says only "a size distribution per driver". C6 now returns `sigmaLog` as `unknown('notApplicable')`, so Plan 3's Monte Carlo switch would have no learned size spread.

- **A.** Add `incident-rates.bigMistakeSize.sigmaLog` (kind 1 or 3, per driver, parent its population's; E16 learns it from the same events). A spec and catalogue change.
- **B.** One shared size spread for every driver (a population entry, kind 3).
- **C.** Keep today's fixed size spread until Plan 3 and decide then.

Recommendation: A, since the plan already gives every other driver spread its own learned value (R61). Only Plan 3's Monte Carlo switch and E16's entry list wait for this.

**Answer:**
