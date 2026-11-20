# Sense check 1: lap time, wear and tyre life, tyre temperatures and bands

Scope: `docs/research/23-race-model-inventory.md` §2.1–2.3 and the matching rows of §3, §4, §6, §7. Code read at `main` 1e3bacdc. Paths are relative to `packages/analysis/src/` unless stated; `ff/` = `shared/forecast-field/`.

**Cheap data checks, run read-only on `~/.local/share/pitwall/pitwall.db`** (scripts in the scratchpad `q/sets.py`, `q/ratio.py`). They use 14,176 stored lap facts; every lap fact carries the car's TyreSets as of the lap end:
- **D1, the game's loss per % from `lapDeltaTime`** (fitted set minus the best fresh set of its compound, divided by the fitted set's wear, wear ≥ 8 %), median (p10–p90, n): C1 19 (14–22, 20), C2 31 (26–36, 90), C3 58 (45–65, 1493), C4 79 (64–86, 2154), **C5 97 (64–105, 154)**, inter 9.3 (7.7–12.1, 558), **wet 4.9 (2.7–7.9, 276)**. Medians by wear bin: C3 44 / 58 / 63 / 60 and C4 59 / 79 / 82 / 78 / 74 for 0–10 / 10–20 / 20–30 / 30–40 / 40–50 %, so **the game's slick delta is linear in wear up to 50 %**. The wet's rises (2.1, 3.9, 5.3, 7.9) and the inter's from 20 % (9.5, 12.6, 25 with n = 4).
- **D2, set wear against corner wear**: the TyreSets `wearPct` of the fitted set equals the **mean of the four corners** (difference p10/p50/p90 −0.5 / 0.0 / +0.5), not the worst corner (−7 / −2 / 0). At a mean wear of 15 % or more, worst ÷ mean = **1.23 on slicks** (p10–p90 1.18–1.43, n 3602), **1.40 on inters**, **1.44 on wets**.
- **D3, the game's fresh-set offsets against a fresh medium** (first lap per car and session, dry tracks). The spread is p10–p90 within about ±80 ms, so each is close to a constant per allocation step: soft −720 (Japan C3/C2), −739 (Texas C4/C3), −719 (Singapore C5/C4); hard one step +753 (Japan C1/C2), +718 (Singapore C3/C4); two steps +1662 (Texas C1/C3); inter +4248 to +4415; wet +6808 to +7345.
- **D4, allocations seen**: Japan soft C3, medium C2, hard C1; Texas medium C3, hard C1; Singapore and Miami soft C5, medium C4.
- Human profile k (profiles store): Asym 1.44 / 1.42 / 1.18 / 1.37 (soft, medium, hard, inter), DR 1.36 / 1.03 / 0.84 / **2.29** (the inter value is the drying Silverstone race).

## Values

| name | file:line | value | verdict | reason / evidence |
|---|---|---|---|---|
| **Lap time** | | | | |
| `gammaMsPerKg` (fuel effect γ) | `degradation/config.ts:6` | 30 ms/kg | doubtful | A real-F1 number (Bonomi 2023). The game measured 20 ms/kg at Texas (90 % range −2 to 42) and ≥ 21 at Mexico (r12 §3). It is one value for all tracks and also sits inside the track files' offsets (their source string says "30 ms/kg"). If γ is too high, ν absorbs (γ_used − γ_true) × burn ≈ 18 ms/lap, so the measured loss per % comes out about 6–9 ms/% high. Sign and unit are right. |
| `raceTrimOffsetMs` | `weekend-pace/config.ts:20` | 3000 ms | doubtful | One weekend (Texas: a short race, a short practice, a one-shot qualifying), 20 cars. The race pace was "moved to medium by the track file's offsets", and the Texas soft offset is +118 where the game says −739 (D3). That puts soft starters about 0.86 s off, so the trim is biased. It is also a fixed ms value used on every track length. |
| `qualifyingPaceSdMs` | `weekend-pace/config.ts:25` | 900 ms | ok | Measured spread (sd 876, MAD-σ 996), one weekend, thin. |
| `noPaceStandInOffsetMs` | `weekend-pace/config.ts:31` | 1000 ms | ok | Labelled as an estimate; a stand-in, not a fact. |
| `defaultSoftOffsetMs` | `ff/config.ts:13` | −600 ms | ok | Game −400 to −760 (r22 §1.5); the stored laps give −720 to −740 at 3 tracks (D3). The label "r13 assumed" is out of date. Used only at the 7 tracks without a file offset. |
| `defaultHardOffsetMs` | `ff/config.ts:15` | +500 ms | doubtful | The game gives +718 to +753 for a hard one step from the medium and +1662 for two steps (Texas C1/C3) (D3; r22 +0.4 to +1.7 s). It is low by about 0.2 s and ignores the allocation step. |
| track-file `compoundOffsetsMs` | `data/tracks/*.json` `defaults` | e.g. Monaco soft +1095, Spain hard −1206 | **wrong** | Real-F1 race medians at any tyre age (source string "OpenF1 … median fuel-corrected racing lap (30 ms/kg …)"). Verified: soft slower than medium at 10 of 17 tracks, hard faster than medium at 6 of 17. The game's fresh soft is −0.72 s at every track checked (D3). They feed the offset fit's prior (`ff/lap-model-params.ts:15-23`), `degradation`'s carried offset, `weekend-pace`'s correction and the measurement of the trim offset. |
| `interOffsetMs` | `ff/config.ts:17` | 3500 ms | doubtful | One Singapore crossover with an assumed slope of 0.5 (range 2800–4200, r21 §7). The game's dry fresh inter against a fresh medium is +4248 to +4415 (D3; r22 +4.2 to +4.9), above the fit's own range. |
| `wetOffsetMs` | `ff/config.ts:19` | 8100 ms | doubtful | One Miami meeting (r21 §7: 7700–8400). The game's dry fresh wet is +6808 to +7345 (D3; r22 +6.7 to +7.5), 0.8–1.3 s lower. |
| `lossC1MsPerPct` | `tyre-model/types/slick.ts:18` | 22 ms/% | ok | r22: 17–26; D1: 19 (n 20, thin). See the unit issue T1. |
| `lossC2MsPerPct` | `slick.ts:20` | 35 ms/% | ok | r22: 31–41; D1: 31 (n 90). |
| `lossC3MsPerPct` | `slick.ts:22` | 57 ms/% | ok | r22: 50–65; D1: 58 (n 1493). |
| `lossC4MsPerPct` | `slick.ts:24` | 75 ms/% | ok | r22: 66–84; D1: 79 (n 2154). |
| `lossC5MsPerPct` | `slick.ts:26` | 75 ms/% (C4's copied) | **wrong** | The comment says C5 is not measured, but the stored laps have C5 (Singapore, Miami): D1 gives a median of **97** (94–101 per wear bin from 10 % up, n 154). The trend C1→C4 (22, 35, 57, 75) points the same way. It is 23 % too low. |
| inter `lossMsPerPct` | `tyre-model/types/inter.ts:16` | 11 ms/% | ok | r22: 10–12; D1: 9.3 (n 558). r21 §5: about 0 at steady wetness (−41 ± 37), +124 ± 84 when drying, so the default holds neither regime, but it is the game's own statement. |
| wet `lossMsPerPct` | `tyre-model/types/wet.ts:14` | 11 ms/% (the inter's) | **wrong** | Labelled "the inter's until measured", but D1 measures the game's wet at **4.9** (n 276), rising with wear from 2 to 8. That is about 2.2× too high. |
| C0 / C6 loss | `slick.ts:31-43` (`defaultLoss` default branch) | C3's 57 | doubtful | The hardest and the softest compounds take a middle value: C0 should sit below C1's 22, C6 above C5's 97. Never seen in the game (r22 §3), so low impact. |
| `ACTUAL_OF` | `tyre-model/model.ts:119` | soft C4, medium C3, hard C2 | doubtful | Used only when the car has no set of that compound. The allocations seen are medium = C2 (Japan), C3 (Texas), C4 (Singapore, Miami) (D4), so the global map is wrong at 3 of 4 tracks. The TyreSets of any car (the allocation is per track) would give the right answer. |
| `convexFromPct` | `slick.ts:14` | 40 % | doubtful | A knot borrowed from Fieni (real F1); never tested (r19 §3: "not tested (fixed knot)"). |
| `convexMsPerPct2` | `slick.ts:16` | 2.5 ms/%² (2.25 s at 70 %) | doubtful | The only evidence is from wet tyres: r19 §3 brackets 1.7–5.4 from 25 inter and wet stints at Mexico and Miami; on dry tyres convexity was not identified. On slicks the game's own delta is linear up to 50 % (D1), and r21 §5 found the loss per lap barely grows when wear doubles. Applied to slicks, the term is unsupported. It is also stacked on a game loss per % that is an average up to the current wear. |
| `coldTyreLap1Ms` | `ff/config.ts:21` | 410 ms | **wrong** | r12 §3 measured +0.41 s (5 laps) on the **first flying lap**. The model puts it on `lapOnSet` 1, which is the out-lap (`race-forecast/field.ts:398`, `fitStop` sets 1 after the in-lap), and the measured pit loss already holds the out-lap. The first flying lap gets lap 2's value, 0. r21 §6 found no dry cold-tyre loss on the first flying laps. Wrong lap, double count. |
| `coldTyreLap2Ms` | `ff/config.ts:23` | 0 | ok | r19: −170 ± 156 ms; r21 §6: medium −51. The soft fresh-set peak (about −2 s on laps 2–3, Spa only, thin) is not modelled. |
| `coldTyreWetFactor` | `ff/config.ts:25` | 3.4 | doubtful | 1.4 s ÷ 0.41 s from 2 Mexico laps (thin). It lands on the out-lap like lap 1's term. r21 §6 shows inters +0.8 / +0.65 / +0.5 s on laps 2–4 (18 stints), which is not modelled. `wet` is track-wetness's rule, so it also applies to slicks on a damp track. Never applied in the DP (bug 5). |
| `slickMsPerWetnessMs` | `ff/config.ts:39` | 1 | ok | Holds by definition (the wetness is the slick's loss). |
| `interMsPerWetnessMs` | `ff/config.ts:41` | 0.5 | doubtful | Correctly labelled as an estimate, not identifiable (r19 §4, r21 §7); r22 §1.9 fits 0.21–0.84 by race. |
| `wetMsPerWetnessMs` | `ff/config.ts:43` | 0.25 | doubtful | A measured ratio (0.49 ± 0.12, Miami, 14 laps) times the estimate of 0.5; it inherits that estimate. |
| `scPaceFactor` | `ff/config.ts:27` | 1.27 | ok | r19 §2: 1.267 ± 0.018 (dry 1.284), 123 laps. It was measured on fuel-corrected laps but multiplies a green lap that includes the fuel term (bug 35): +0.27 × γ·fuel, about 0.4–0.5 s too slow per SC lap early in the race. |
| `vscPaceFactor` | `ff/config.ts:33` | 1.19 | doubtful | Every VSC measured was in the wet (Mexico, Miami), 70 partial laps (share 0.36), no full VSC lap. r19 itself says a dry VSC's ratio would be higher (SC: wet 1.21 against dry 1.28). Applied to dry races. |
| `gridGapMsPerPlace` | `ff/config.ts:62` | 630 ms | ok | 7 races, 133 gaps (547–740 per race). |
| `defaultNuMsPerLap` ± `defaultNuSdMs` | `degradation/config.ts:20,22` | 150 ± 100 ms/lap | doubtful | Right for dry slicks (r21 §5: C3 159, C4 189). The same start applies to inters and wets (game and r21: about 10 ms/lap at steady wetness) until the stint reaches 8 % wear, which is about 8 laps on an inter. The game ν prior (`degradation/calculator.ts:54-66`) covers only the time after that. |
| `tyre-model` `freshOffsetMs` | `tyre-model/model.ts:394-396`, `types/slick.ts:73-77` | game `lapDeltaTime` fresh − fresh medium | dead | Computed and published, but no reader outside `tyre-model` (grep). It is the best source there is (D3: constant per track, available from the first TyreSets). |
| `degradation.alphaOffsetMs.<visual>` | `degradation/priors.ts:183-197` | calibration entry | dead | Carried and displayed; `priorOffsets` reads only the track file and config (`ff/lap-model-params.ts:15-23`). |
| **Wear and tyre life** | | | | |
| `aiWearFactor` | `tyre-model/config.ts:10` | 0.86 | ok | r22 §1.2: 260 stints, IQR 0.80–0.95. Note: it was measured on per-lap highest-corner gains, which run 3–17 % above the per-corner cumulative rate the model later measures (r21 §1), so the prior is a few % high against the rate that replaces it. |
| `humanWearFactor` | `tyre-model/config.ts:12` | 1.3 | ok | r22 §1.3: DR 1.19, Asym 1.42. The profiles hold 0.84–1.44 on slicks. |
| profile k, DR inter | profiles store `dr / tyreModel.wearFactor.inter` | 2.29 | doubtful | One drying race (Silverstone), which r22 lists apart from the steady 0.95–1.46. A profile k is meant to be steady, but this one holds the drying, and the drying term then adds to it again on a measured rate. |
| `defaultRatePct` | `tyre-model/config.ts:22` | 2 %/lap | ok | The last fallback (no TyreSets); r22: p50 error 33 %. |
| `limitPct` | `tyre-model/config.ts:8` | 70 % | doubtful | The user's rule is fine. But the comment "the game's own life runs to 70 %" mixes two measures: the game's `lifeSpan` runs to 70 % of the set's **mean** wear (D2, r22 §1.1), while pitwall applies 70 to the **worst** corner (`model.ts:409-417`, `lapsToLimit` on the worst rate). On slicks pitwall's life ends near a mean of 57 %, about 19 % fewer laps than the game's `lifeSpan` that `tyre-life` shows. |
| slick `heatPctPerLapPerC` | `types/slick.ts:12` | 0 | ok | r20 §6: −0.014 ± 0.014 within a stint. |
| inter `heatPctPerLapPerC` | `types/inter.ts:12` | 0.042 %/lap/°C | ok | r20 §6: +0.0423 ± 0.0043, 404 corner-laps, within corner-stint (relative). The use is doubtful: without a measured rate the heat basis is Tref (`model.ts:342-345`). A human's prior k already holds their usual overheat (human inter carcass RL p50 71 °C against Tref 65), so about +0.25 %/lap (≈ +25 %) is counted twice. |
| wet `heatPctPerLapPerC` | `types/wet.ts:12` | 0 | ok | Not measured; labelled as such. |
| `dryingPerSecond` | `types/inter.ts:14` | 0.06 /s | ok | r21 §3: 3–10 % per s by race, pooled +0.076 %/lap per s against a mean of 1.15, which is about 6.6 %. |
| `scWearFactor` | `ff/config.ts:29` | 0.36 | ok | r19 §2: 0.355 ± 0.028 (dry 0.336), on worst-corner wear, the model's measure. Forecast only; the DP leaves it out (bug 4). |
| `vscWearFactor` | `ff/config.ts:35` | 0.35 | doubtful | Measured 0.24 ± 0.17 (thin); set to "the SC's 0.36" by its own comment but holds 0.35 (r19's unrounded 0.355). Within noise, but the label and the value disagree. |
| **Tyre temperatures and bands** | | | | |
| `refTempC1C`…`refTempWetC` (Tref) | `car-bands/config.ts:20-32` | 105, 95, 90, 85, 80, 65, 55 °C | ok | r20 §6: the gas-law fit gives 104.5 / 94.5 / 89.5 / 84.5 / 79.5 / 64.5 / 54.5 (u8 truncation, so +0.5), and the AI carcass constants match. |
| C0, C6 Tref | `car-bands/bands.ts:26-38` | none (`notApplicable`) | ok | Correct under C3 while unseen. |
| `carcassBelowRefC` / `carcassAboveRefC` | `car-bands/config.ts:37,42` | −20 / +15 °C | ok | A labelled judgement (r20 §7.1 A: "not a game figure"), consistent with real-F1 windows about 30 °C wide and with the inter wear slope. Wet 35–70: humans' wet rears reach 77 (thin). |
| `surfaceDryLo/Hi` | `car-bands/config.ts:8,10` | 55–100 °C | doubtful | Source: 7 laps (soft 6, hard 1). r20's later midrange check "fits" (rear 70–85.5, front 67–95.4), but one band serves every slick while the carcass ideal moves 25 °C with the compound. The AI surface constants follow the compound too (C1 110, C2 100, C3 90, C4 85, C5 80; r20 §6), so a C1 surface near 110 is likely in its window. It should be per actual compound. |
| `surfaceInterLo/Hi` | `car-bands/config.ts:12,14` | 30–85 °C | ok | r20 §7.1: rear 37.6–80.5, front 33–63.4, which fits. |
| `surfaceWetLo/Hi` | `car-bands/config.ts:16,18` | 30–55 °C | ok | r20 §7.1 C, thin (2 recordings), labelled. |
| pressure band | `car-bands/bands.ts:69-84` | setup × (Tref ∓ offset + 273.15)/(Tref + 273.15) | ok | Exactly the game's gas law (r20 §1: ±0.08 psi); derived, so it adds no number of its own. |

Counts: ok 26, doubtful 18, wrong 4, dead 2 (50 rows).

## Suspected bugs checked

| # (inventory §6) | Verdict | Evidence |
|---|---|---|
| 1 human ν prior uses the AI's k | **verified** | `degradation/calculator.ts:62` passes `c.aiWearFactor` for every car. It is also ×1.23 too high for everyone (T1: loss per mean % × the worst-corner rate). |
| 3 `fromFit` has no sign check | **verified (code)** | `tyre-model/model.ts:315` checks only that the worst rate is > 0, never the fit's sign, while `gameSetLossMsPerPct` does drop losses ≤ 0 (`shared/tyre-prior.ts:49`). A negative ν therefore becomes a negative `degMsPerLap` in `lapTimeMs` (`lap-model/index.ts:14`). The effect on a recording was not run. |
| 4 the DP has no SC/VSC wear or fuel factor | **verified** | `strategy-dp/state.ts:176` gives `wearPct = rate·j` and `fuelByLap` uses the green burn, while `race-forecast/field.ts:383-386` applies the factors. |
| 5 the DP always has `wet: false` | **verified** | `strategy-dp/state.ts:169`; the loop never sets it. |
| 6 the convex term is applied to inter and wet | **verified (code), concern reversed** | `lap-model/index.ts:12-15` applies it to every compound. But its only evidence is from wet types (r19 §3), and the game's delta is convex for wets and linear for slicks (D1). The unsupported use is on **slicks**; on inter and wet it is the one place with data. |
| 8 the cold lap-1 term falls on the out-lap | **verified** | `race-forecast/field.ts:398` (`fitStop`: `lapOnSet = 1` after the in-lap), `lap-model/index.ts:19`; r21 §6, r19 addendum (out-lap +3.4 s confounded with the pit-loss share). |
| 11 the offset fit mixes `fuelIncluded` α | **verified (code)** | `ff/lap-model-params.ts:43-56` never reads `fuelIncluded`; the effect is suspected. A related bias: the fit ignores track evolution, so later stints (often hards) read faster. |
| 12 calibrated `alphaOffsetMs` unread | **verified** | `ff/lap-model-params.ts:15-23` reads only the track file and config. |
| 13 pace switches at the first green lap | **verified** | `ff/index.ts:243-255`: `weekend-pace` is used only while there is no `forBands` race lap, then α from the fit (σ 500 until the covariance is known). |
| 23 track-file offsets real F1 | **verified** | 10 of 17 soft > medium (Australia, Japan, US, Netherlands, Bahrain, Miami, Qatar, Monaco, GB, Hungary); 6 of 17 hard < medium; game −0.72 s (D3). |
| 26 per visual compound; `ACTUAL_OF` global | **verified** | `model.ts:119`; the allocations differ by track (D4); C0 and C6 take C3's loss (`slick.ts:54-67`) and have no Tref. |
| 27 `worstOf` mixes sources | **verified (code)** | `model.ts:291-299`, per corner `measuredAt` (`:147-160`). A corner wearing < 1 %/lap never reaches `minAccruedPct` 5 % within the 5-lap window, so it stays on the prior forever. Human inter fronts are an example (AI fronts 0.43 × rears, r21 §2): the worst can then be a prior corner above the measured rear. |
| 28 the basis label says wear, the regressor is age | **verified** | `degradation/stint-fit.ts:115-116,136-139` sets the label; `kalman.ts:49-67` regresses on `tyreAge`. |
| 35 SC/VSC multiply the whole lap | **verified** | `lap-model/index.ts:40-41`; the SC factor was measured on fuel-corrected laps (r19 §2) but multiplies the fuel term too. |

## Top issues

1. **T1, unit mismatch in the tyre term (new).** The game's loss per % (`gameLossMsPerPct`, `shared/tyre-prior.ts:23-26`) and the r22 defaults are per % of the set's **mean** corner wear (D2). The lap model multiplies them by the **worst** corner's wear (`ff/index.ts:233`; the DP likewise). Every lap's tyre term on a game or default loss is therefore 23 % too high on slicks and 40–44 % on inters and wets. That covers every compound but the stint's fitted one, so it hits every future stint the strategy plans. The same factor inflates `degradation`'s game ν prior (loss per mean % × k × 70/usableLife, where k is a worst-corner ratio). The measured loss (ν ÷ worst rate) is consistent, so the loss also jumps by about 20 % when its source switches.
2. **Track-file compound offsets are wrong for F1 25** (bug 23, verified). They are the prior of the offset fit, of `degradation` and of `weekend-pace`, and they biased the measurement of `raceTrimOffsetMs`. The game's fresh-set delta is constant per track (D3), already computed (`tyre-model` `freshOffsetMs`) and read by nothing.
3. **`coldTyreLap1Ms` 410 sits on the out-lap** (bug 8, verified). The pit loss already holds it, and the first flying lap, where it was measured, gets 0.
4. **C5 loss per % is 75; the game says 97** (n 154 C5 laps at Singapore and Miami). **The wet's 11 is the inter's; the game says 4.9** (n 276).
5. **The convex term has no evidence on slicks.** The game's slick delta is linear to 50 % (D1) and r19 §3's fit is wet-only. Bug 6 is therefore reversed: the term is unsupported on slicks, not misapplied on wets.
6. **`ff` inter, wet and hard offsets differ from the game**: inter 3500 against +4.25–4.4 s, wet 8100 against +6.8–7.35 s, hard +500 against +0.72 s per allocation step.
7. **`limitPct` 70 is applied to the worst corner; the game's life is 70 % of the mean.** Pitwall's laps to the limit run about 19 % shorter than the game's `lifeSpan` on the same screen.
8. **γ 30 ms/kg is a real-F1 number** (game: 20 at Texas). Because γ is fixed and collinear with tyre age, its error flows into ν and the measured loss per % (about +18 ms/lap).
9. **`fromFit` has no sign check** (bug 3). A drying inter stint turns into a tyre that gets faster with wear. **`worstOf` can pin a slow-wearing corner on its prior forever** (bug 27).
10. **Inventory correction.** §5 row 9's target, to judge every car's tyre bands, contradicts r20 §6–7.5: AI temperatures are constants. The AI C1 surface at 110 °C argues for per-compound surface bands, not for judging AI cars.
