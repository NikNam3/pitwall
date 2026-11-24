# Race model Plan 2: questions for the user (overnight run 2026-11-24)

## Morning summary

Run stopped early on the **usage limit** (about 02:45; resets 03:40). Nothing merged into integ yet.
- **Done:** main merged into integ (348b06ed); **P0** committed on `race-model/p0` (8885a1a5, all related tests green); test phases committed for **P1** (5bb1b784), **W1** (e739ebbd), **M2b** (2a86ebeb), **L1** (7d3d2288), **M12** (f770d3e6), **M6** (689d5235), **M9** (cae3bd3d); U1 mockup on main (Q1 below).
- **Cut off:** P1's implement phase (partial edits in `../pitwall-wt/rm-p1`).
- **Next:** the resume steps at the end of `.superpowers/sdd/2026-11-22-race-model/progress.md`.
- **Readings I ruled that you may want to check:** `driver-pace.ratingGuess` declared −0.00026 (the plan's +0.00026 as a magnitude; a higher rating is faster); session progress at race lap n = n − 1 (mean completed laps, R48); an absent `<key>#<rl>` spread = √(pooled² + raceLengthBetween²) (math §4.3); the garage panel's learn tab gets a session chooser (C62a) and a new `profiles.sessions` topic; mockup columns the topics don't carry (PARENT, SET, drill-down Δ/LAPS/SEAT/SE) left out of M9 as a follow-up.

## Q1. Is the plan board's race-length input as drawn the row U1 should build?

U1 (the plan board's race-length input, contract change 10, R73) waits for your look at the mockup (plan, review L8). `docs/design/2026-11-16-sp4.3d/plan-board.html`, section "Planning round: the race-length setting": the race inputs line gains `LENGTH` (a select of the six settings) between LAPS and RAIN; the round opens with `not set`, the header reads `no plan · LENGTH` in amber, N shows `–`, and no plan rows appear until it is set. The filled case is drawn in the planning-round board above it (`LENGTH full`).

- **A.** Approved as drawn: U1 builds it.
- **B.** Approved with changes (say which: wording of the header, place of the field, the labels).
- **C.** Not this way (describe).

Recommendation: A. Only U1 waits for this; nothing else does.

**Answer:**
