# Race model Plan 2: questions for the user (overnight run 2026-11-24)

## Morning summary

Run stopped on the **usage limit** three times (latest ~11:00; resets 13:40).
- **Merged into `race-model/integ`:** P0, P1 (+ fix), W1, L1, M12 (+ fix), M2b, M6 (+ fix), M9, M8, the consumers C1–C6 (+ fix CFIX). S1 done (check data rebuilt, 3 h 16 min; weather check passes on all 249 race feeds). S2 done: see Q3.
- **In flight when cut off:** M5, E1, E2, E15, E16 (implement), E12, E14 (test), M8FIX (a C41 review finding); partial edits stay in their worktrees.
- **Waiting on you:** Q1, Q2, Q3 below. Q3 holds E3–E10's implement phases and C7.
- **Next:** resume steps (round 3) at the end of `.superpowers/sdd/2026-11-22-race-model/progress.md`.
- **Readings I ruled that you may want to check:** a pass's level uses the attacking driver's racecraft only (math §2: "track pass difficulty + driver racecraft"), not the defender's; `driver-pace.difficultySlope` is the AI driver's full difficulty slope (parent δ_diff, as entry keys §3 declares), used alone in the lap formula, not added to δ_diff (math §5.4 reads either way); an out-lap's lap-1 warm-up applies whole outside the pit-exit stretch, its fresh offset scales with the lap fraction outside it; C4: an SC/VSC duration pmf keeps the track file's shape, shifted to the learned mean (R67); the hazard shape is scaled so its mean over the race laps equals the learned rate; `driver-pace.ratingGuess` declared −0.00026 (the plan's +0.00026 as a magnitude; a higher rating is faster); session progress at race lap n = n − 1 (mean completed laps, R48); an absent `<key>#<rl>` spread = √(pooled² + raceLengthBetween²) (math §4.3); the garage panel's learn tab gets a session chooser (C62a) and a new `profiles.sessions` topic; mockup columns the topics don't carry (PARENT, SET, drill-down Δ/LAPS/SEAT/SE) left out of M9 as a follow-up.

## Q1. Is the plan board's race-length input as drawn the row U1 should build?

U1 (the plan board's race-length input, contract change 10, R73) waits for your look at the mockup (plan, review L8). `docs/design/2026-11-16-sp4.3d/plan-board.html`, section "Planning round: the race-length setting": the race inputs line gains `LENGTH` (a select of the six settings) between LAPS and RAIN; the round opens with `not set`, the header reads `no plan · LENGTH` in amber, N shows `–`, and no plan rows appear until it is set. The filled case is drawn in the planning-round board above it (`LENGTH full`).

- **A.** Approved as drawn: U1 builds it.
- **B.** Approved with changes (say which: wording of the header, place of the field, the labels).
- **C.** Not this way (describe).

Recommendation: A. Only U1 waits for this; nothing else does.

**Answer:** A (user, 2026-11-24): build it as drawn.

## Q2. Which entry gives a driver's big-mistake size spread?

P0's `CarImperfection.bigSize` (`analyses/imperfection.ts`) has `medianMs` and `sigmaLog`, but the catalogue declares only `incident-rates.bigMistakeSize` (the median); math §2.7 says only "a size distribution per driver". C6 now returns `sigmaLog` as `unknown('notApplicable')`, so Plan 3's Monte Carlo switch would have no learned size spread.

- **A.** Add `incident-rates.bigMistakeSize.sigmaLog` (kind 1 or 3, per driver, parent its population's; E16 learns it from the same events). A spec and catalogue change.
- **B.** One shared size spread for every driver (a population entry, kind 3).
- **C.** Keep today's fixed size spread until Plan 3 and decide then.

Recommendation: A, since the plan already gives every other driver spread its own learned value (R61). Only Plan 3's Monte Carlo switch and E16's entry list wait for this.

**Answer:** A (user, 2026-11-24): add `incident-rates.bigMistakeSize.sigmaLog`, learned per driver, pulled toward its population, learned by E16.

## Q3. S2 says the game's `lapDeltaTime` understates the real tyre loss: learn loss per % from lap times?

S2 (`docs/research/27-item-23-lap-delta-time.md`, scripts in `~/dev/personal/pitwall-research/race-model-item-23/`) compared cars on different set ages in the same laps (AI, dry, clean). Measured loss / the game's stated loss = **1.30 ± 0.06** within races (between races 90 % [0.95, 1.34], random effects 1.15 ± 0.13); C3 1.33 ± 0.09; `full` races 1.29 ± 0.08, `mediumLong` 0.74 ± 0.28 (two Austin races); E3's linear form (one loss per % × wear %) is further off (`full` 1.51). The curve is S-shaped. Six usable races; humans not measurable (27 clean laps). The plan's S2 rule (math §3.2's fallback): if the ratio is not 1, loss per % is learned from lap times, with the race-length setting as its condition, as a within-stint block with evolution. That changes E4's block and the reads of E5–E10.

- **A.** Approve the spec change: loss per % learned from lap times per race-length setting (R68), a within-stint block with evolution; the supervisor revises math §3.2 and the plan's E3/E4 rows for your approval before E3–E10 implement.
- **B.** Keep `lapDeltaTime` as the stated loss but learn a per-setting scale factor on it (kind 1 or 2), so E3 stays a game statement times a learned factor.
- **C.** Keep the plan as written (lapDeltaTime as is) and revisit after more races.

Recommendation: B is the smallest change that captures both the 1.3 and the setting difference while keeping the game's curve shape (S-shaped, which a linear learned loss would miss); A if you want the loss fully data-driven. Waiting on this: E3–E10's implement phases and C7. C1 (lap-model consumer) was merged before S2 by mistake; nothing calls it yet, and it is reworked if the answer changes its formula. Every other task goes on.

**Answer:** B (user, 2026-11-24): keep the game's `lapDeltaTime` curve, learn one scale factor on it per race-length setting; the supervisor writes the spec revision for approval before E3–E10 implement.

## Q4. How much does a single SC/VSC period's duration scatter around its session's typical duration (E15)?

The robust duration estimators (`race-hazard.scLaps`, `.vscLaps`) need one period's noise scale; no spec, plan or entry gave one (a fixed ±½-lap rounding was too narrow: real periods scatter about 0.7 laps).

- **A.** A learned entry per duration for that scatter (`race-hazard.scLaps.noise`, `.vscLaps.noise`) with its own estimator, like σ_stop (math §8.3, R62).
- **B.** Estimated pooled inside the duration estimator.
- **C.** Each period as its own session.

**Answer:** A (user, 2026-11-24).

## Q5. How should a duration scatter treat races where every period lasted the same whole number of laps (E15)?

A scatter of 0 made the Student-t log-scatter level unbounded (NaN).

- **A.** Kind 3, no levels. **B.** Normal levels for the scatter. **C.** Model the measurement: a duration known to the lap carries rounding 1/12 lap² per period, so E[SS] = df·(σ² + 1/12).

**Answer:** C (user, 2026-11-24): the whole-lap resolution is the measurement's known property, not a thin-data stand-in.

## Q6. Overrides and the race-length copies in the garage

Each per-setting entry has a shared (pooled) value and six copies `<key>#<rl>` (R68); resolution never reads a parent (C62a, P1FIX), so an override on the shared value did not reach a race.

**Answer:** A (user, 2026-11-24): the garage shows the shared value plus only the copies that have data of their own; an override on the shared value sets the shared value and all six copies at once, a single copy can still be overridden alone. Follow-up task M9b (garage view and the store's override action), after batch 5.

## Q7. The tyre-loss curve above its last knot (30 %), and clearing a shared override

R80 states the curve at knots 0–30 % only; M9b's `profiles.override.clear` on a per-setting entry's shared key.

**Answer:** A (user, 2026-11-24): above 30 % the curve extends its last segment's slope (20 → 30 %); clear on the shared key clears the shared value and all six copies (the inverse of set) — fine.

## Q8. Do equal-car sessions teach the wear entries? (E12)

The plan says equal-car sessions contribute nothing to car, `T` or level entries (design §4); design line 172 states the rule for lap time only. `wear-factors` holds no car entry: the tyre factor (per compound), the track corrections, a driver's factor.

- (a) The wear levels and the tyre factor learn nothing from equal-car sessions; driver factors still learn (the pace rule carried over).
- (b) Equal-car sessions count for every wear entry (the setting equalises performance, not wear).
- (c) Equal-car sessions count for nothing in wear.

**Answer:** (c) (user, 2026-11-24): equal-car sessions teach no wear entry.

## Q9. Do the game's tyre statements vary between tracks? (E3, fresh-offset and loss-curve)

`tyre-pace.freshOffset` and `tyre-pace.lossCurve.<knot>` are kind 3 (game statements, no level) per compound, read from `lapDeltaTime`. If the game's statement for a compound differs between tracks, the pooled value needs a learned spread of how it differs; a kind-3 entry has none, and a session's own scatter is the forbidden stand-in.

- (A) A learned spread entry per estimator and compound (the statement's spread between sessions), pulled toward the tyre population's; the per-compound value pools over sessions with it.
- (B) Make them kind 1 (round and session levels, the usual τ machinery).
- (C) Treat each statement as exact; any spread between tracks shows up only in the data check.

**Answer:** (A) (user, 2026-11-24): a learned spread entry per estimator and compound.

## Q10. loss-scale's lap noise and its spread between races (E3, R80)

R80 made `tyre-pace.lossScale` kind 3 (no level). Research 27 shows it differs between races (τ about 0.13–0.18), which a kind-3 entry cannot hold, and its per-race fit needs a lap-noise scale for the cutoff and standard error.

- (A) Keep kind 3; add two learned entries: `tyre-pace.lossScale.lapNoiseMs` (lap noise) and a between-race spread entry.
- (B) Make `lossScale` kind 1 with round and session levels (the race-to-race spread is its session level, learned τ); add the lap-noise entry only.
- (C) Keep kind 3; the fit's own residual scale as noise, no between-race spread.

**Answer:** (B) (user, 2026-11-24): `lossScale` becomes kind 1 (its session level holds the race-to-race spread) plus a lap-noise entry; amends R80 on this point.

## Q11. A lap that is only partly under SC or VSC (E13 wear terms, E14 fuel)

A lap with ≥ 2 s of SC or VSC (the lap classes' threshold) counts as neutralised. Today E14 lets it teach the SC/VSC burn factor as if neutralised all lap: an SC deployed mid-lap biases `fuel.sc` up (half a lap at 0.57 reads as 0.79). E13 was ruled (supervisor) to weight by the share on the log scale.

- (A) Both units: the lap's burn (wear) as a mixture by the lap record's shares: base · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc) (burn and wear accumulate over the lap).
- (B) Both units: only laps entirely under SC/VSC teach the factors; partial laps teach nothing.
- (C) Keep as built: E14 the whole lap at its class; E13 share-weighted in logs.

**Answer:** (A) (user, 2026-11-25): both units model a partly neutralised lap as a mixture by the lap record's shares, base · (1 − s_sc − s_vsc + s_sc · k_sc + s_vsc · k_vsc).

## Q12. May an incremental accumulator hold the run's track geometry? (C31.2; batch 7 review finding 4, E17)

C31.2: an accumulator is a pure fold over projection entries + config, holding nothing else. E17's held-zones calculator folds crossings into held braking zones; to do that it holds the zone geometry from the track file (C62b: loaded at session start, fixed for the run, written as a sidecar, replayed from it). That is neither a projection entry nor config.

- (A) Contract change: C31.2 reads "a pure fold over projection entries + config + the run's track file (fixed for the run, C62b)"; ADR 0015 line added; nothing else changes (determinism holds: the track file is a sidecar).
- (B) No contract change: refactor the fold to keep geometry-free raw data and apply the geometry at output; likely costs the 2 ms live budget E17 just met.
- (C) No contract change: the geometry enters each frame as an input of the fold (read from `view.track` per frame, never kept); the same cost question as (B), smaller.

**Answer:** (A) (user, 2026-11-25): C31.2 allows the run's track file (fixed for the run, C62b) beside projection entries and config; contract + ADR 0015 changed first (C0).

## Q13. Math §12 contradicts itself on the race draw's levels (C7)

§12 says layer 2 draws each level "given the drawn values" (prior 0 ± τ, never the total; M2b's `chainCovariance`), and also that "integrated over layer 1, a term's session value has exactly R35's start and update". Both hold only when a term's learned spread is small next to its τs: under R35 the data updates the whole term (learned spread + level); under the two-layer draw layer 1 never updates, so the data moves only the level. Worked: σ_own 3, τ 5 and 8 → draw mean 108.33 vs R35 108.60; the planning `next` draw: mean 0.00116, sd 0.00414 vs next's 0.00211, 0.00359.

- (A) Keep the explicit rule (`chainCovariance`'s, built); strike "exactly R35" from §12; the two tests check the term against `chainCovariance`. No code change. Cost: where data is strong and the learned spread wide, the Monte Carlo term stays too wide and too near the learned value (biases the planning pass's `next` draw).
- (B) Make the draw match R35: layer 2 draws the term's round deviation from R35's posterior (prior = learned term spread widened by τ), the level = that deviation minus the drawn members. Needs each term's member list in `LevelDraw`, a change to `chainCovariance`'s layer 2 (M2b) and test 1's update.
- (C) Condition layer 1 on the observations too (the exact joint posterior): moves learned values during a run, against R24a.

**Answer:** (B) (user, 2026-11-25): the draw matches R35: layer 2 draws each term's round deviation from R35's posterior, the level = that deviation minus the drawn members; math §12 amended; M2b's layer 2 and C7's test 1 follow.
