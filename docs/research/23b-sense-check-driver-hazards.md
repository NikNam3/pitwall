# Sense check 2: driver noise and mistakes, retirements, SC/VSC hazards, damage

Read only, main at 1e3bacdc, 2026-11-20. Paths are relative to `packages/analysis/src/` unless they start with `data/`, `packages/` or `docs/`.

**Evidence used**
- Code: `driver-noise/{config,asof,residuals,shrink,profiles}.ts`, `race-hazard/{config,asof}.ts`, `race-monte-carlo/scenarios.ts`, `race-forecast/{constants,field}.ts`, `shared/time-loss/index.ts`, `packages/engine/src/calc/as-of.ts`.
- Data files: `data/tracks/*.json` (24 hazard tables), r12 §2, r19 §1–§5, `pitwall-research/ai-profile-2026-11-19/notes.md` and its `by-difficulty.cjs`.
- Read-only SQL on `pitwall.db`: the 9 stored race sessions with ≥ 5 laps, all with lobby `safetyCar: standard`, `redFlags: standard`, `carDamage: simulation`. Scripts are in `scratchpad/sq/`.
- Also `profiles.sqlite`, the two stored human profiles.
- The game race sample combines r19's 7 races with the DB's 9. Miami and Texas 2026-11-05 appear in both and are counted once. That gives 13 races with lap 1 seen (Silverstone 2026-11-13 joined late), about 380–420 race laps after lap 1, and about 3,800 AI laps in the DB.

**Caveats on the DB reads**
- The facts table is the raw log, not the projection. Only Singapore 2026-11-16 has void facts (6). Its duplicated VSC spans are one VSC, 39 s.
- The ai-profile notes give "big > 5 s 0.0275/lap" at difficulty 80. That figure is contaminated by one field-wide slow phase: Suzuka 2026-11-10, laps 10–12, where every AI car is about 10–11 s slow, so it is a common mode and not a driver event.
- The notes' "mistakes > 3σ 0.015–0.086" counts all clean laps, battles included, with no common-mode removal. It is therefore not comparable with the free-air 0.024 that the inventory sets beside it.

## Table

| name | file:line | value | verdict | reason / evidence |
|---|---|---|---|---|
| aiSigmaMs | driver-noise/config.ts:20 | 200 ms | ok | Unit and sign ok. r12 §2 gives an AI core σ of 138–257 ms (per-race medians) and 94–195 ms in free air. In a race it is replaced by the session's AI-field median σ (`asof.ts:94`). It is used by the planning view as is (`asof.ts:164`, loop over `[]`). |
| aiMistakeRate | driver-noise/config.ts:22 | 0.024 /lap | ok | Matches r12: 17 of 710 free-air laps > 3σ. It is thin (17 events). The ai-profile 0.015–0.086 is a different measure: all clean laps, battles included. Read by `asof.ts:96` and the forecast `field.ts:349`. |
| aiMistakeMedianMs | driver-noise/config.ts:24 | 700 ms | ok | r12: median 0.70 s. |
| aiMistakeSigmaLog | driver-noise/config.ts:26 | 0.8 | doubtful | **Spread:** r12's median 0.70 s and p90 1.6 s give a log-sd of ln(1.6/0.7)/1.2816 ≈ 0.65, not 0.8. **Truncation:** the sizes were measured only on laps beyond 3σ (about 600 ms and up), but the simulator draws an untruncated log-normal, so about 42 % of drawn mistakes fall below the size the rate was counted at. The mean time added per lap is about the same (23 ms against 20 ms), but the shape differs. |
| aiRho | driver-noise/config.ts:34 | 0.3 | doubtful | Labelled a pitwall estimate. r12 measured 0.14 pooled and 0.28 at Mexico (wet). With ρ 0.3 the variance of a multi-lap sum is about 1.86 × n·σ², against 1.33 × at 0.14, so gap forecasts come out about 18 % wider in sd. |
| aiBigEventRate | driver-noise/config.ts:42 | 0.001 /lap | wrong | **Source:** r12's own split is 6 big laps in 2,639 AI laps, 0.0023. **DB:** 9 big AI laps (> 5 s against a ±3-lap median, green, dry) in 2,890 clean AI laps, 0.0031, leaving out the Suzuka common-mode phase. The value is 2–3 × too low and its source does not give it. **Shrinkage makes it worse:** it is shrunk per car with k = 8 pace laps, so after 30 laps without an event a car carries about 0.0002 (`asof.ts:113`). |
| BIG_EVENT_MIN_MS / MAX_MS | race-forecast/constants.ts:9-10 | U(5000, 10000) ms | doubtful | Cited as r13 "spins 5–10 s"; nothing measures the size in-session. The 9 DB big events cost 6.0, 8.8, 10.0, 10.4, 11.7, 14.2, 18.6, 18.8 and 19.5 s: median 11.7 s, 6 of 9 above the 10 s maximum. |
| humanSigmaMs | driver-noise/config.ts:28 | 450 ms | ok | Labelled an estimate. r12 gives DR 205–331 and Asymetrisch 765–885 ms; the stored profiles give DR 470 and Asymetrisch 659 (both pulled toward 450, bug 16). |
| humanRho | driver-noise/config.ts:36 | 0.3 | doubtful | Labelled an estimate. The profiles give DR 0.22 and Asymetrisch −0.09; r12 gives AI 0.14. Same width effect as aiRho. |
| humanMistakeRate | driver-noise/config.ts:30 | 0.06 /lap | ok | Labelled an estimate and lies inside the profiles' 0.044 (DR) to 0.174 (Asymetrisch). **The detector it feeds is doubtful:** it counts every collision of either car, the car that was hit included. It also counts events whose mini-sector loss is ≤ 0: `mistakes = sizes.length`, while `logNormalOf` keeps only sizes > 0 (`residuals.ts:99,146-148`; `time-loss/index.ts:42,78`). |
| humanMistakeMedianMs | driver-noise/config.ts:32 | 1200 ms | doubtful | Above both profiles: Asymetrisch 814 and DR 1119 ms. Those profiles are already pulled toward 1200 by the shrinkage and by qualifying sessions adding the bare default (bug 16), so the raw sizes are lower still. The sizes measure something else than the AI's: an event's loss, against the AI's residual − centre. |
| humanMistakeSigmaLog | driver-noise/config.ts:38 | 0.8 | ok | The profiles give 0.80 and 0.86. |
| humanBigEventRate | driver-noise/config.ts:40 | 0.002 /lap | doubtful | An unmeasured estimate with no profile entry (`asof.ts:85`). It was set at "2 × AI". Once the AI value is corrected to about 0.003 the relation reverses. |
| aiField pooled rates | driver-noise/asof.ts:177-181; ff/index.ts:575,581,582 | pooled, k = 8 | dead | A fallback that in a race never triggers, because every car has its own entry. |
| warningsBeforePenalty | alarms/config.ts:12 (survey said :33) | 3 | ok | A game rule measured on F1 25 (3 of 3 races). Read by alarms and incidents only; the forecast has no penalty hazard (a gap). |
| aiRetireRate | driver-noise/config.ts:44 | 0.001 /lap | wrong | **Measured:** r12 split: 8 retirements in 2,639 AI laps, 0.0030. ai-profile notes: 1.5–2.7 per 1000 laps. **DB:** 8 mid-race AI retirements in about 3,800 AI laps, 0.0021, or 0.0026 counting Silverstone's 2 at L0. The 56-lap Texas and 60-lap Singapore races had 2 AI retirements each, which a rate of about 0.0025 predicts (2.6 per race). **Shrinkage:** per-car with n = all laps and k = 8 (`asof.ts:114`), so at lap 30 of 56 a car carries 0.00022 /lap and the forecast expects about 0.1 field retirements in the remaining 26 laps, against about 1.3 measured (about 12 × too low). **Planning view:** it uses the unshrunk 0.001 (`NO_ESTIMATES`), so planning and race disagree by about 5 ×. **Timing:** 3 of 8 retirements fell on laps 1–2, while the model's per-lap rate is flat. |
| humanRetireRate | driver-noise/config.ts:46 | 0.002 /lap | doubtful | An estimate with no data. The 2 human "retirements" in the DB are L0 lobby leavers (Suzuka 2026-11-10). It sits below the measured AI rate it was meant to exceed. There is no profile entry. |
| reducedFactor | race-hazard/config.ts:6 | 0.5 | doubtful | Labelled an estimate and not measurable today: every stored race is `standard`. It scales the VSC chances too, which is also unverified. |
| increasedFactor | race-hazard/config.ts:8 | 1.5 | doubtful | Same as reducedFactor. |
| off / standard | race-hazard/asof.ts:88 | 0 / 1 | ok | Definitions. |
| hazard.lapOne.sc | data/tracks/*.json defaults.hazard | 0.208694–0.208698 at all 24 tracks | wrong (for the game) | **Source:** real F1 2015–2025 (Kaggle), and the empirical-Bayes shrinkage collapsed it to one pooled number. **Game:** 0 lap-1 SCs in 12–13 game starts at `standard`, where the model expects 2.5–2.7: P(0) = 0.79^12–0.79^13 ≈ 0.05–0.06. Three AI cars retired on laps 1–2 (Suzuka 2026-11-06 and 2026-11-10) with no SC or VSC. **Weight:** lap 1 carries about 30 % of the model's SC chance per race (0.21 of about 0.73 in 56 laps) and 50 % in a 20-lap race. |
| hazard.lapOne.vsc | data/tracks/*.json | 0.025–0.061 | ok | Real F1. Expected about 0.4 in the game sample, observed 0: consistent. |
| hazard.byFraction[*].sc | data/tracks/*.json | 0.0048–0.0185 /lap | ok | Real-F1 source, but it matches the game in aggregate: 4 SCs after lap 1 (Zandvoort L12, Miami L3, Texas L12, Spa L20) in about 380–420 laps, 0.010 /lap, against about 4.2–4.6 expected. A per-track check is impossible (one race per track). |
| byFraction SC shape | data/tracks/*.json | 1 : 0.678 : 0.790 : 0.645, identical at every track | ok | A pooled shape; it holds no per-track information. No game evidence against it. |
| hazard.byFraction[*].vsc | data/tracks/*.json | 0.0045–0.0103 /lap | ok | 5 VSC starts in about 400 laps (Zandvoort, Mexico, Miami × 2, Singapore), against about 3 expected (P(≥ 5) ≈ 0.2). 3 of the 5 were in wet races, where rain has no hazard term (a gap). |
| durationLaps.sc | data/tracks/*.json | one real-F1 pmf, 2–12 laps, mode 4, mean 4.6 | doubtful | The game's SCs touched 3 laps each: Miami laps 2–4 (265 s) and Texas laps 12–14 (327 s), the same in r19's 4 SCs (123 car-laps over 58 car-events). The pmf gives P(≤ 3 laps) = 0.29. One pmf serves all tracks. Read by the forecast as the "laps out" count (`scenarios.ts:59`; consistent with `lapsLeft`). |
| durationLaps.vsc | data/tracks/*.json | pmf 1–5 laps, mode 2 | doubtful | **Mode:** in laps touched, the game's VSCs cover 1–2 laps (Miami 13–14, 72 s; Singapore 42–43, 39 s), so mode 2 is not contradicted, against what the inventory's bug 24 suggests. **Tail:** P(≥ 3 laps) = 0.37 is unseen, since game VSCs run 10–81 s. **Definition:** the touched-lap count pairs with a `vscPaceFactor` measured on partial laps (share 0.36), while the real-F1 pmf counts longer, fuller VSCs. |
| no-restart gap | race-hazard/asof.ts:101,115; race-monte-carlo/scenarios.ts:67 | no start on the end lap or the next | wrong | Blocks VSC → SC escalation, which the game did in 2 of 5 VSCs: Zandvoort (a 10 s VSC became an SC) and Miami lap 2 (the VSC span ends and the SC span starts at the same frame time). An SC right after a VSC is impossible in the model. After an SC the rule is not contradicted (Miami's next VSC came 10 laps later). |
| hazard.races | data/tracks/*.json | 3–13 | dead | Provenance only: validated (`packages/domain/src/track-file.ts:180`), never read by the model. |
| CarDamage engine / gearbox % → retirement, pace | damage/calculator.ts:259 (display only) | — | dead (as a model input) | The game states the damage, but the model never reads it. It feeds only the damage card, the alarm and the feed. |
| damage pace effect, damage chance per contact | — | none | gap | No value to check. A damaged car is forecast at its old pace until degradation's α refits. Damage knobs (`jumpPct` 5, `jumpWindowMs` 2000, `minEstimateSegments` 10, `aeroDamageMaxPct` 10) are measuring knobs and were not assessed. |

Counts: ok 12, doubtful 11, wrong 4, dead 3 (plus 1 gap row).

## Suspected bugs checked

| # (inventory §6) | claim | result |
|---|---|---|
| 11, 12 (B2, B3) | Two mistake detectors; human event laps leave the σ set, AI laps do not | **Verified** (`residuals.ts:117,140-150`). The human side also counts the car that was hit (`time-loss/index.ts:42`) and events with loss ≤ 0 in the rate but not in the size (`residuals.ts:99` against `:147-148`). |
| 13 (B4) | Time-loss events only where a human model has laps | **Verified** (`residuals.ts:271-277`; `eventsOf` race only, `:224`). |
| 14, 15 | `view.drivers` is read for humans only; big-event and retirement priors never come from a profile | **Verified** (`asof.ts:77-88,186-189`). |
| 16 | Profiles are built from values already shrunk to the default; qualifying adds the bare default mistakes; weighted by free-air laps | **Verified** (`packages/engine/src/calc/as-of.ts:192` `drivers: []`; `asof.ts:197-202`; `profiles.ts:52-57` weight = `noise.laps` for every key). The stored DR σ of 470 ms against r12's 205–331 is consistent with this contamination plus qualifying laps. |
| 17 | k = 8 means 8 mistakes for the size values | **Verified** (`asof.ts:108-109`; n = `logs.length`). |
| 18 | The human size default of 1200 ms is below what the detector can see (≥ 2 s) | **Not reproduced as stated.** A collision or damage event without a merged run carries its own mini-sector's loss, of any size, even ≤ 0 (`time-loss/index.ts:76-79`). So sub-2 s sizes occur: the profiles hold 814 and 1119 ms. The real problem is a mixed event set (≥ 2 s slow runs plus contacts of any loss, victims included). |
| 19 | `aiRetireRate` is too low and the per-car shrinkage drives it to about 0 | **Verified**, by code and DB. 0.0021–0.0026 /lap measured. At lap 30 a car carries 0.00022. The planning view instead uses the unshrunk 0.001. |
| 20 | `aiBigEventRate` cites r12's combined 0.5 % | **Verified and wider.** Neither config value matches r12: the split is big 0.0023 and retirements 0.0030; the DB gives big 0.0031. |
| 24 | Hazard tables: one lap-1 SC, one shape, one pmf; the VSC mode of 2 laps is wrong | **Verified** for the identical values. The VSC part is **partly not reproduced**: in laps touched, game VSCs cover 1–2 laps; only the pmf's tail is wrong. |
| 32 | The planning view's AI σ prior is the config 200 | **Verified** (`asof.ts:164`: `planning ? [] : cars.values()`). |
| (new) | The hazard blocks VSC → SC escalation | **Verified** in code (`asof.ts:101`; `scenarios.ts:67`) against the game (Zandvoort, Miami). |
| (new) | The MC duration index | **Not a bug**: `1 + pick(pmf)` with index 0 = 1 lap is consistent with `lapsLeft`. |

## Top issues

1. **Rare-event rates collapse in the race.**
   - Retirements and big events are shrunk per car with k = 8 laps toward priors of 0.001.
   - After about 30 laps each car carries about 0.0002 /lap, against a measured 0.0021–0.0031.
   - The in-race forecast therefore expects about 10–15 × too few retirements and big slow laps.
   - The planning view uses the unshrunk prior, so it disagrees with the race by about 5 ×.
   - `asof.ts:113-114`; `config.ts:42,44`.
2. **`aiRetireRate` and `aiBigEventRate` are both 2–3 × below their own cited source** (r12: 0.0030 and 0.0023) and below the DB (0.0021–0.0026 and 0.0031).
3. **The lap-1 SC chance of 0.2087 is a pooled real-F1 number at every track.**
   - The game showed 0 lap-1 SCs in 12–13 starts at `standard` (P ≈ 0.05), and 3 AI lap-1/2 retirements brought no SC.
   - Lap 1 carries 30–50 % of the model's SC chance per race.
4. **The no-restart rule makes VSC → SC escalation impossible**, though the game escalated 2 of 5 VSCs (Zandvoort, Miami).
5. **The AI and human mistake detectors measure different things.**
   - The human detector counts every contact of either car, zero- or negative-loss ones included, in the rate; the AI detector counts free-air laps beyond 3σ.
   - Inventory bug 18 is wrong in direction: sub-2 s human sizes exist (814 and 1119 ms).
   - Profile mistake rates of 0.044 and 0.174 are therefore not comparable with the AI's 0.024.
6. **Profile values are contaminated by the defaults** (bug 16 verified), which makes the human σ, size and rate defaults look confirmed by data they shaped.
7. **The big-event size U(5, 10 s) is too low.** 6 of 9 stored dry AI big events were above 10 s (median 11.7 s, maximum 19.5 s). Nothing measures the size.
8. **The SC duration pmf is real F1** (mean 4.6 laps) against the game's 3-lap SCs (2 measured, consistent with r19). The VSC pmf's 3+-lap tail (37 %) is unseen in the game.
9. **ρ = 0.3 for both AI and humans** against 0.14 pooled (r12) and 0.22 / −0.09 in the profiles: about 18 % too wide a spread on multi-lap gaps.
10. **The lobby factors 0.5 and 1.5 are guesses no stored race can test**: every race is `standard`. The ai-profile notes' "big > 5 s 0.0275" and "mistakes 0.015–0.086" must not be used as calibration: one is contaminated by a common-mode phase, the other is a different measure.
