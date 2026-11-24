# Race model: R80, a learned scale on the game's tyre loss (draft for the user's approval)

Status: **draft**, written 2026-11-24 after the user's answer to Plan 2 run question Q3 ("B: keep the game's `lapDeltaTime` curve, learn one scale factor on it per race-length setting"). Nothing below is applied until the user approves it; then math §3.2, the decisions table (R80) and Plan 2's E3/E4 rows change as listed in §4.

## 1. Why

S2 (`docs/research/27-item-23-lap-delta-time.md`) measured the real lap-time loss between cars on different set ages in the same laps against what the game's `lapDeltaTime` states: 1.30 ± 0.06 overall, 1.29 ± 0.08 in `full` races, 0.74 ± 0.28 in `mediumLong` (two races). R36 assumed the ratio is 1 (math §3.2 "Wear within a stint"). The game's curve is S-shaped in wear (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70), so a straight loss per % fits worse (1.51 in `full`).

## 2. The rule (R80)

- **The wear part of a lap** = `lossScale_rl × the game's stated loss for that wear`, where the game's stated loss is its `lapDeltaTime` curve against wear % for the compound (as today's E3 reads it), and `rl` the session's race-length setting (R68: a per-setting value pulled toward the pooled one).
- **`tyre-pace.lossScale`**: a new entry, kind 3 (learned, no level: it is a property of the game's statement, constant within a session), `isPerRaceLength` (R68), declared default 1 ± 0.3 (`from: research 27`; the research figure 1.30 only as `expected`, per the rule "never hardcode what we learned").
- **Measurement** (its estimator, in E3): S2's within-race comparison: cars' dry, clean, AI laps outside warm-up windows, in the same laps, against the difference the game's curve states for their wear; a robust fixed-effects fit per race; learned across races with age weights like every other value. Human laps teach it in the human stage only if they ever suffice (they did not in S2).
- **What does not change:** loss per % stays a game statement (kind 3, from `lapDeltaTime`); the evolution term, E4's block and the reads of E5–E10 are as planned (E4 subtracts the scaled wear part). No new condition (C12a): the race-length setting is already one.

## 3. Open points for the approval (one line each)

- **(a) One scale for every compound, or one per compound?** S2: C3 1.33, C4 1.27, C5 1.27 (C1, C2 not identified). Proposal: per compound (tyre profile), each pulled toward the tyre population's (R61), so thin compounds take the common value.
- **(b) The curve's form.** Today E3 learns one straight loss per % from `lapDeltaTime`; the game's curve is S-shaped. Proposal: E3 keeps the game's stated curve as a piecewise-linear table per compound in wear % (knots at 0, 3, 6, 9, 12, 15, 20, 30 %, from `lapDeltaTime`), replacing the single slope; `lossScale` multiplies it.

## 4. What changes once approved

- Math §3.2 "Wear within a stint" and §2.2: the wear part is `lossScale_rl × curve(wear)`; the decisions table gains R80.
- Catalogue (supervisor, P0-style): `tyre-pace.lossScale` (and its `#<rl>` copies); with (b), `tyre-pace.lossPerPct` becomes the knot table (new keys `tyre-pace.lossCurve.<knot>`; the old key keeps its meaning until Plan 3 deletes it).
- Plan 2 E3 row: estimators `fresh-offset`, `loss-curve` (the game's table) and `loss-scale` (R80's measurement); E4 subtracts the scaled wear part; C1's `lapFormulaMs` wear term reads the curve × scale (C1 is reworked: it was merged before S2); L1's `LapValues.lossPerPctMs` becomes the curve and the scale.
- E3–E10's implement phases and C7 start once this revision is approved and applied.
