# Sense check 3: fuel, ERS, pit stop, interaction, rival strategy, weather

Scope: research 23 §2.4, 2.5, 2.6, 2.9, 2.10, 2.11, plus the matching rows of §3–§7. World facts only; measuring knobs appear only where a knob stands in for a world fact. Read-only: code at `main` 1e3bacdc, research 12/13/15/19, and light read-only SQL on `~/.local/share/pitwall/pitwall.db` and `priors.sqlite`. Scripts are in `scratchpad/sense3/`: `load.py`, `pits.py`, `fuel.py` and inline queries. Void ranges were excluded, one feed per session was used and laps were de-duplicated per (car, lap).

**Stored races used (DB):**

| Track | Date | Laps | Stops |
|---|---|---|---|
| Miami | 10-30 | 20, wet | 13 (9 under the SC) |
| Texas | 11-04 | 20 | 21 (4 under the SC) |
| Texas | 11-17 | 20 | 18 |
| Texas | 11-18 | 56, league race, 8 human stops | 50 |
| Singapore | 11-16 | 62, dry | 39 |
| Suzuka | 11-06 | 19 and 53 | 1–3 each |
| Silverstone | 11-13 | 52 | fuel only |

Paths are relative to `packages/analysis/src/`. `ff/` = `shared/forecast-field/`.

## Values

| name | file:line | value | verdict | reason / evidence |
|---|---|---|---|---|
| **FUEL** | | | | |
| `fallbackBurnKgPerLap` | `degradation/config.ts:8` | 1.8 kg/lap | ok | **DB:** AI dry burn (median of green, non-in/out laps) is 1.71–1.86 kg/lap: Texas 1.77/1.80/1.85, Suzuka 1.85–1.86, Singapore 1.71, Silverstone 1.85. Miami (wet) is 1.50. The label "generator's assumption" is not a measurement, but the value is right for the game; r13's 1.4 is too low. **Read by:** the grid start fuel and the hidden-rival fuel. |
| `scFuelFactor` | `ff/config.ts:31` | 0.57 | ok | **r19 §2:** 0.568 ± 0.005, from 4 SCs. **Crude DB check** (full SC laps against the car's race-median green burn): Miami 0.62 (11 laps), Texas 0.64 (19 laps). So "±0.01" is probably optimistic. Effect ≤ 0.1 kg per SC lap. **Reader:** only the forecast; the DP ignores it. |
| `vscFuelFactor` | `ff/config.ts:37` | 0.6 | ok | **r19:** 0.62 ± 0.03, 3 VSCs, all wet (thin). There is no full VSC lap in the DB. The DP ignores it. |
| start fuel rule | `ff/index.ts:421` | `lapsTotal × burn` | **wrong** | **AI start fuel in the DB** is 1.04–1.34 × `lapsTotal × burn`. In 20-lap races the AI carries +6.5 to +8.3 kg (Texas 43.6 kg against 35.3; Suzuka 41.7 against 35.2), about 4–5 laps of margin. Long races sit at the 110.0 kg tank cap (Suzuka 53, Singapore 62, Texas 56). **Humans:** 0.96–1.09 ×. **Effect** at γ 30: AI cars are about 0.1–0.25 s/lap too fast early in a grid or planning build. In a live race the measured fuel replaces it. |
| formation-lap burn | (none) | 0 | ok | **Deferred item 28:** "the formation lap burns no fuel in F1 25 (lap 1 starts with the loaded amount)". The DB agrees: Miami lap 1's fuel is stamped at the end of the formation span (169 381 ms) with the loaded amount. r23 lists this as a "gap"; zero is the right value, so only the label is wrong. |
| hidden rival fuel = our car's | `degradation/stint-fit.ts:42-70`; `ff/index.ts:418` | our fuel at the same lap | doubtful | **DB:** our (human) car starts 3.6–8.2 kg lighter than the AI (Texas 40.0 against 43.6; Suzuka 101.8 against 110.0). It also burns 2–8 % more in the dry (1.87–2.0 against 1.77–1.86 kg/lap). The hidden rival's fuel is therefore too low by up to 8 kg, about 0.25 s/lap at γ 30. α absorbs most of it, but the fuel slope is biased. |
| driver burn factor | (none) | 1 for every car | doubtful | **DB:** human/AI burn ratio is 1.00–1.08 dry (Singapore 1.00, Texas 1.02–1.07, Suzuka 1.07–1.08) and 1.22 wet (Miami). **r19:** humans behind the SC burn ×0.82 (3 laps). It is a real driver term, small in the dry. No code reads one. |
| `gammaMsPerKg` (fuel on pace) | `degradation/config.ts:6` | 30 ms/kg | doubtful | The value is real F1 (Bonomi). **r12 §3 in the game:** Texas 20 ms/kg (90 % −2…42); Mexico ≥ 21. This belongs to the lap-time scope; listed because §2.4 points to it. |
| DP SC/VSC fuel factor | `strategy-dp/state.ts:187-197` | 1 (green burn on every lap) | **wrong** | **Inconsistent with the forecast** (0.57 / 0.6, `race-forecast/field.ts:385-386`). Verified in code (`fuelByLap`). The DP's wear also has no SC/VSC factor (`lapTable`, `rate * i`). |
| fuel floor at 0, no consequence | `race-forecast/field.ts:382,386`; `strategy-dp/state.ts:194` | `max(0, …)` | doubtful | This is a game rule (running dry ends the race), modelled as nothing. With the AI's margin it is rarely reached by the AI. Our car's planned saving is not modelled either. |
| **ERS** | | | | |
| `capacityJ` | `ers/config.ts:8` | 4 MJ | ok | **DB:** max `ersStoreAtStartJ`/`AtEndJ` = 4 000 000 J exactly. Display only. |
| `deployLimitJ` | `ers/config.ts:6` | 4 MJ/lap | ok | **DB:** max `ersDeployedJ` per lap = 4 000 911 J (lap-boundary rounding). Harvest reaches 5.79 MJ/lap (K + H), so the limit applies to deploy only, as labelled. Display only. |
| `attackLevelJ` | `ers/config.ts:10` | 2.4 MJ | ok | A knob (60 % margin), not a world fact. No model term reads ERS. |
| **PIT STOP** | | | | |
| `defaults.pitLossMs.green` | `data/tracks/*.json` | 17 019–27 615 ms | doubtful | **Source:** real F1 (OpenF1 2023–25), not F1 25. **F1 25 TUM green median in the DB:** Texas 20.7 / 18.6 / 17.7 s (n 17/15/47) against the file's 20.2 s; Singapore 25.8 s (n 36, dry, one double stack) against 22.0 s (−3.8 s). Run notes: Spa F1 25 17.5 s against 18.9. **The lap-time loss moves 3 s between Texas races**, while the game's lane timer stays at 23.10–23.17 s in all three races and under SC (23.16 s). |
| `defaults.pitLossMs.vsc` | `data/tracks/*.json` | 0.55 × green | doubtful | **Source:** "ratio of green, pitwall estimate" (`pit_loss.py:32`); no game VSC stop has been measured. The game's SC ratio is about 0.57 (next row). VSC slows the field less than SC (×1.19 against ×1.27), so a VSC stop saves less, which points to about 0.7. |
| `defaults.pitLossMs.sc` | `data/tracks/*.json` | 0.45 × green | **wrong** | **r12 §5, F1 25 SC stops against the cars that stayed out:** Zandvoort 10.1 s (IQR 9.1–10.7) against the file's 7.7 s; Texas 11.4 s against 9.1 s. Those are 0.56–0.59 × green, and the file lies outside Zandvoort's IQR. SC stops come out 2–3 s too cheap. **Calibration:** the user overrides in `priors.sqlite` (Singapore 15 400 / 12 600, Texas 10 900 / 8 900) copy the same ratios. |
| `defaults.pitLossInLapShare` | `data/tracks/*.json` | 0.0 (GB) … 0.866 (CA) | ok | **Real-F1 geometry matches the game at 2 of 2 tracks checked.** Texas: game median 0.000 / −0.003 / 0.011 (n 17/15/47) against the file's 0.041. Singapore: 0.21 (n 36) against 0.255. Miami: 0.64 against 0.28, inconclusive (n 1). |
| `pit-loss.inLapShare` | `pit-loss/config.ts:12` | 0.26 | dead | **Never reached:** all 24 track files have a known share, and `inLapSharePrior` (`pit-loss/priors.ts:41-45`) uses the file first. **Source not found:** the cited "5.5 s of F1 25's 21.5 s, research 12 §5" is not in r12 §5. The game's Texas share is about 0. |
| `HUMAN_STOP_SAVING_MS` | `race-forecast/constants.ts:7` | 500 ms | **wrong** | **DB:** human stationary 2.48–2.52 s (n 7 non-repair stops, 3 tracks) against AI 3.32 s (n 120, 3.30–3.37 s), a gap of **814 ms**. Lane time minus stationary is the same for both (Texas: human 19.75 s, AI 19.83 s; Singapore: 23.45 s against 23.70 s). r12 §5 itself gives 3.31 against 2.50; r13 rounded the gap to 0.5. **Read by:** the forecast, the DP, `rejoin` and the traffic term. The cause may be a lobby setting (`pitStopExperience`, not decoded into the live state). |
| `DOUBLE_STACK_MS` | `race-forecast/constants.ts:5` | 6500 ms | ok | **DB, 6 same-team stacks:** waits of 5.4–6.0 s at entry gaps of 0.7–1.5 s (model 5.0–5.8); 1.2 s at 4.5 s (model 2.0); 0.4–1.2 s at 14.4–14.6 s (model 0). The second car's stationary is shorter (2.0–2.8 s). **Fairness/consistency:** applied to our team only, and the DP has none. |
| stationary time (inside the loss), no spread | `race-forecast/stop.ts:20` | 3.3 s implicit, deterministic | ok | **DB:** AI non-repair stops 3.30–3.37 s, so the r13 jitter of 0.3 s is not supported. Slow stops are repairs (6.4, 7.7, 8.1, 8.5, 8.6 s: 19 of 218 stops, 8.7 %), which damage triggers, not chance. |
| in-session SC/VSC loss (method) | `pit-loss/loss.ts:40-44`; `as-of.ts:56-68`; `priors.ts:62-75` | TUM loss against the green reference | **wrong** | **SC slowdown counted twice; verified on data** (bug 7 below). Texas 11-04 SC stops: 29.0 / 33.5 / 47.2 / 56.3 s (median 40.3) against green 20.7 s. The blend with the 9.1 s prior gives **29.9 s**; the game value is 11.4 s (r12). The calibration aggregate uses the same `sessionStops`, so stored-session SC priors are inflated the same way. |
| SC/VSC in-lap share = green's | `ff/index.ts:691` | green share | doubtful | Unmeasured, though plausible: the share follows pit-lane geometry. There is no SC stop in the DB with a reference lap, so it cannot be tested. |
| pit-exit yield `minGapMs` | `race-interaction/config.ts:25`; `race-forecast/stop.ts:35-42` | 500 ms | ok | An estimate, backed by the 2026-11-13 pit-stop diagnosis (the game yields to a car that stayed out) and by the held-gap mode (I7 below). |
| `trafficGapMs` (DP rejoin traffic) | `strategy/config.ts:20`; `shared/strategy-input/dp-input.ts:82-100` | 1000 ms, a one-off Σ(1000 − d) | doubtful | **A knob standing in for held loss.** r12 §4: a faster follower loses 0.3–0.67 s **per lap** at 0–1 s. The DP charges one ≤ 1 s cost per car. **Inconsistent across units:** undercut uses 0 (`undercut/job.ts:23,70`); the forecast uses the pass model. |
| `pitLaneTimeMs` (game lane timer) | `packages/engine/src/recorders/pit-stops.ts:44` | game | dead | Recorded, never read. It is the most stable number available: Texas 23.10–23.17 s over 3 races and under SC; Singapore 26.9 s. |
| `stationaryMedianMs` | `pit-loss/as-of.ts:71-77` | session median | dead | Display only. |
| game pit window | `packages/engine/src/step/state-update/session.ts:92-96` | game | dead | Read into the live state; no unit uses it. |
| rejoin ghost uses the raw loss | `rejoin/calculator.ts:144-147`; `rejoin-ghost/calculator.ts:39-44`; `rejoin/ghost-lines.ts:25` | loss, not cost | **wrong** | **Consistency, verified:** `RejoinAt.lossMs` is the raw loss, while the rejoin position uses `costMs = loss − 500`. The ghost header claims "the cost its rejoin position used". A human car's ghost sits 500 ms off (814 ms if the saving were corrected). |
| **INTERACTION** | | | | |
| `passLevel` | `race-interaction/config.ts:9` | −2.629 | doubtful | **Spread:** a pooled per-zone level from 5 races (bootstrap SE 0.40). Held-out predicted/observed passes differ by race: Mexico 43.6/14, Singapore 42.7/17, Zandvoort 27/10, Miami 7.1/19, China 11/17. The curve beats a constant rate by only 3–4 % log-loss. **Per zone:** tracks with more braking zones (Singapore 11) get more chances. **Real F1:** none; the fit is on game races. |
| `passSlopePerMs` | `:11` | 0.001044 /ms | doubtful | 2.6 bootstrap SE from 0; the relaxed set halves it (0.000558). **Fed a different advantage than it was fitted on** (bug 14): the fit uses the race-median free-air residual difference, the forecast the current green-lap difference (tyre, fuel and compound included). |
| `passCap` | `:13` | 0.6 | doubtful | Assumed. Unidentifiable: the likelihood is flat from 0.4 to 1.0 (r19 strict −390.9 to −389.1). |
| `drsPassFactor` | `:21` | 1.917 | ok | ≥ 5 SE from 0, both sets agree (1.92 / 1.95). Published twice (`asof.ts:74` raw, `bands.ts:44` fitted); the raw field has no reader outside the unit. |
| `drsStraightGainMs` | `:23` | 250 ms | doubtful | Assumed (spec 8), unmeasured. It partly double-counts DRS: the fitted `drsPassFactor` already holds the follower's closing on DRS zones. Below 1 s it is mostly absorbed by the 500 ms clamp. |
| `wetFactor` | `:15` | 0.46 | doubtful | 2 wet races, which are also the only 2 wet tracks (confounded); bootstrap SE 0.24. r15 gave 0.56, the relaxed set 0.60. **Two wet definitions** (bug 15): the fit uses the follower's compound, the forecast and `battle` use track-wetness. |
| `minGapMs` (follower held) | `:25` | 500 ms | ok | **DB, Texas 11-04 crossings** (consecutive cars, green laps, 10 566 pairs under 2 s): mode 400–500 ms, 25th percentile 414 ms, 10th 301 ms. Labelled "pitwall estimate", but the data agree. |
| `heldLossMsPerLap` | `:27` | 0 | dead | The value is supported (r15: +120 ± 324). Published; no simulator reads it. |
| `rejoinPushBackMs` | `:29` | 0 | dead | r15: 5 cases, thin. No reader. |
| `dirtyAirMsPerLap` | `:31` | 0 | dead | The value agrees with r12 §4: no net loss beyond about 0.15 s inside 0.5 s. No reader. |
| `drsRangeMs` | `:41` | 1000 ms | ok | Game rule. |
| `drsFromLap` (and DRS off the lap after a neutralisation) | `:43`; `race-forecast/index.ts:75` | 3 | ok | Game rule. |
| `gridGapMsPerPlace` | `ff/config.ts:62` | 630 ms | ok | 7 game races, 133 gaps. |
| `PLAIN_PASS_MIN_ADVANTAGE_MS` | `race-forecast/constants.ts:21` | 1500 ms | doubtful | A patch for the advantage mismatch (bug 14), not a world fact. |
| braking / DRS zones, Azerbaijan, Las Vegas | `data/tracks/20.json`, `31.json` | `notReceived` / `insufficientData` | **wrong** | Verified: Baku has no braking zones, so no pass can happen there in the forecast. Baku and Las Vegas have no DRS zones. Missing track data. |
| **RIVAL STRATEGY** | | | | |
| `noPeerSpreadLaps` | `rival-stops/config.ts:6` | ±4 laps | doubtful | Pitwall estimate, untested. r12 §6: stop laps are near-deterministic (the peers' median misses by 0.2–0.8 laps). ±4 around tyre life is a guess for the grid and no-peer cases. |
| `rivalScBoxChance` | `strategy/config.ts:57` | 0.88 | ok | r19 §5: 28 of 32, 3 SCs (thin). |
| `rivalScMinTyreAge` | `:59` | 4 laps | ok | r19 §5 (thin; no lower bound in the data). |
| VSC: never box | `race-monte-carlo/rivals.ts:146-147` | never | ok | r19 §5: 0 strategic stops in 71 car-cases (thin; no long dry VSC). |
| `rivalReactionLaps` | `strategy/config.ts:61` | 0 | ok | r19 §5: 54 switches (thin). The AI's pre-emptive switch on the forecast (Singapore lap 25) cannot be produced by the rule. |
| `rivalStartOdds` soft/medium/hard | `ff/config.ts:69-73` | 0.65 / 0.35 / 0 | **wrong** | **DB AI lap-1 compounds** (de-duplicated, soft/medium/hard): Singapore 62 laps 0 / 13 / **6**; Suzuka 19 laps 4 / 10 / **5**; Suzuka 53 laps 13 / 6 / 0; Texas 20 laps 7 / 12 and 10 / 8; Texas 56 laps 14 / 4 / 0. **Pooled 48 / 53 / 11 of 112** = 0.43 / 0.47 / 0.10. Hard = 0 is contradicted, and the odds depend on track and race length. Used only when a rival's start set is unknown (planning). |
| `OTHER_DRY` / repeat compound | `race-monte-carlo/rivals.ts:17,40` | soft→medium, medium→hard, hard→medium; repeat once the rule is met | ok | **DB Singapore stops** (in-lap → 2 laps later): medium→hard 12, medium→medium 7, hard→hard 7, hard→medium 5. This matches the rule once the compound rule is met; it is a fallback behind the peers' odds anyway. |
| cover rule off | `shared/strategy-input/settings.ts:22` | false | ok | r12 §6: no covering (38 % against a 39 % baseline). |
| rival double stack | (none; `race-forecast/index.ts:302` is our team only) | none | doubtful | **DB:** Miami SC, 3 of 9 SC stops were a team's second car, waiting 5.4–6.0 s; Texas 56 had 2 stacks. Rival second cars rejoin about 5–6 s too early under an SC. |
| **WEATHER** | | | | |
| `WETNESS_RISE_MS_PER_LAP` | `weather-paths/constants.ts:13` | 8500 ms/lap | doubtful | One onset (r19), on the assumed inter scale (3500 / 0.5): a change to `interMsPerWetnessMs` rescales it silently. **Duplicated** as `startRainWetnessMs` (`track-wetness/config.ts:29`), a copy, not an import. |
| `WETNESS_FALL_MS_PER_LAP` | `:18` | 3000 ms/lap | doubtful | One drying event; same assumed inter scale. |
| `WETNESS_MAX_MS` | `:20` | 16 000 ms | ok | The settled level: Singapore 14.4–14.9 s, Miami 18.1 s (biased high). Thin, but the right quantity (not the peak). |
| `processNoiseMs` | `track-wetness/config.ts:6` | 400 ms/lap | doubtful | The label cites research 12 §3, which gives no value. A pitwall estimate, and it is the filter's world parameter. |
| `APPROXIMATE_SHIFT_SD_LAPS` | `race-monte-carlo/constants.ts:21` | 2 laps | doubtful | Unmeasurable: all 15 recordings have a `perfect` forecast. Read only with an approximate forecast. |
| one u per path (comonotone rain) | `weather-paths/index.ts:39` | rain iff 100·u < rain % | doubtful | r19 wetness finding 3: rain % is an intensity with thresholds (rain from about 25 % rising, dry from about 60 % falling, storm from 88 %). With a random threshold, a 30–50 % forecast rains in only 30–50 % of paths. Seen once or twice (thin). |
| `startRainWetnessMs` | `track-wetness/config.ts:29` | 8500 | doubtful | Consistency only: a copy of the rise literal (see above). |
| `forecastRainNoiseFactor` | `track-wetness/config.ts:17` | 1 | ok | A weak, knob-like world fact. Harmless. |
| `slickMsPerWetnessMs` | `ff/config.ts:39` | 1 | ok | A definition (the wetness scale). |

**Counts:** ok 25, doubtful 22, wrong 8, dead 7 (62 rows).

## Suspected bugs checked

| # (r23 §6) | Finding | Result |
|---|---|---|
| 7 | SC/VSC stop loss counts the SC slowdown twice | **Verified on data.** `sessionStops` prices every condition against the car's green `referencePaceMs`, and pace laps exclude neutralised laps. Texas 11-04: 4 SC stops at 29.0, 33.5, 47.2 and 56.3 s (median 40.3 s) against 20.7 s green. **Blended estimate:** `(4·40 308 + 2·9 094)/6` = 29.9 s, against the game's 11.4 s (r12, measured against cars that stayed out). The forecast then slows every SC lap ×1.27 and adds `lossMs(sc)` on top (`race-forecast/index.ts:296-307`). **Same mechanism elsewhere:** VSC (Singapore's VSC stop 25.3 s ≈ green 25.8 s) and the calibration aggregate (`pit-loss/priors.ts:62-75`). An SC stop is overpriced by about 18 s for the rest of that race and in any set built from it. |
| 2 | Rejoin ghost uses the raw loss | **Verified (code):** `rejoin/calculator.ts:144-147` puts the raw `lossMs` into `RejoinAt`; the ghost (`rejoin-ghost/calculator.ts:39-44`) and the ghost lines (`ghost-lines.ts:25`) read it, while the position used `costMs`. |
| 4 | DP has no SC/VSC wear or fuel factor | **Verified (code):** `fuelByLap` burns green on every lap; `lapTable` wear is `rate * i`. |
| 8 | Cold-tyre lap 1 falls on the out-lap, which the measured loss already holds | **Code verified:** `coldMs` applies at `lapOnSet === 1`, the out-lap, and the TUM loss includes the out-lap. That is +410 ms counted twice. **On data: unclear,** because r19's out-lap residual (+3.4 s) is dominated by the share and prior error. |
| 9 | Double stacks inflate measured green losses | **Not reproduced** as a bias of the median: second-car stops are 1 of 38 (Singapore), 2 of 47 (Texas 56) and 0 of 17 (Texas 20). It can matter in sessions with few stops, and in Miami under the SC (3 of 9). |
| 10 | Human saving subtracted from a pooled median | **Verified, effect about 0:** 7 human of 127 non-repair stops, so the pooled median is the AI's. The real issue is the saving's size (814 ms, not 500). |
| 22 | Green in-lap share used for SC/VSC | **Verified (code):** `ff/index.ts:691`. |
| 25 | Track-file VSC/SC = 0.55 / 0.45 × green | **Verified:** Texas 11 114 / 9 094 of 20 208. Against the game, SC is 0.56–0.59 (r12). |
| 29 | Hidden rival fuel = ours | **Verified (code).** **Data:** our human car runs 3.6–8.2 kg lighter at the start. |
| 30 | Start fuel = `lapsTotal × burn` | **Verified (code).** **Data:** the AI carries +4 to +11 kg, capped at 110 kg. The formation lap burns none (item 28), so that part is right. |
| 14 | Three pass-advantage definitions | **Verified (code):** `race-interaction/episodes.ts:371` (race-median free-air pace), `race-forecast/index.ts:191` (`GREEN_MS` difference). |
| 15 | Two wet definitions in passing | **Verified (code):** `episodes.ts:379` (follower compound), `pass-chance.ts` `ctx.wet` (track-wetness). |
| 31 | Baku without braking zones, Baku and Las Vegas without DRS zones | **Verified** (track files). |
| 33 | `drsPassFactor` published twice | **Verified:** `asof.ts:74`; no reader outside the unit. |

## Top issues

1. **SC/VSC stop loss counts the SC slowdown twice** (`pit-loss/loss.ts:40-44` plus the forecast's ×1.27 laps). The in-session SC estimate becomes about 30 s against the game's about 11 s (Texas, 4 stops); calibration aggregates inherit it. This distorts every "box under SC" decision. Fix: measure the lane loss from `pitLaneTimeInLaneInMS`, or measure SC and VSC losses against the cars that stayed out.
2. **The human stop saving is 814 ms, not 500 ms** (`race-forecast/constants.ts:7`): human stationary 2.50 s (n 7) against AI 3.32 s (n 120). The lane time minus stationary is equal for both, so the whole gap is stationary.
3. **The game's lane timer is unused**, though it is far more stable than the lap-time loss: 23.10–23.17 s at Texas over 3 races and under SC, while the lap-based loss moves 17.7–20.7 s. The real-F1 green defaults are off by up to 3.8 s (Singapore game 25.8 s against the file's 22.0 s).
4. **Track-file SC ratio 0.45 is below the game's 0.56–0.59** (r12: Zandvoort, Texas). The VSC ratio of 0.55 is an unchecked estimate and likely too low (about 0.7 by the pace factors).
5. **Rival start odds 0.65 / 0.35 / 0 are wrong:** DB AI starts are 0.43 / 0.47 / 0.10 (n 112). Hard starts happen (Singapore 6 of 19, Suzuka 5 of 19), and the odds depend on track and race length.
6. **AI start fuel is underestimated:** the AI carries +6.5 to +8.3 kg in 20-lap races and fills to the 110 kg cap in long ones. The model gives exactly `lapsTotal × burn`. A hidden rival's fuel is copied from our lighter, higher-burning human car (up to 8 kg low).
7. **The pass curve's advantage differs between fit and use** (race-median free-air pace against the current green-lap difference). The per-zone level pools tracks whose pass rates differ up to 3× (held-out Mexico 43.6 predicted against 14 observed, Miami 7.1 against 19). The 1500 ms plain-mode floor patches it.
8. **The DP and the forecast disagree after a neutralisation:** the DP has no SC/VSC fuel or wear factors, no double stack, and a one-off traffic cost where the forecast simulates being held. Undercut uses traffic 0.
9. **Double stacks are only modelled for our team.** Rival teams' second cars wait 5.4–6.0 s under an SC (3 of 9 Miami SC stops), so they rejoin too early in the forecast.
10. **Weather constants rest on single events and on the unidentified inter scale** (3500 / 0.5): rise 8500, fall 3000, process noise 400 (mislabelled as r12), approximate-forecast sd 2 laps (unmeasurable). The comonotone rain draw treats rain % as a chance where the game treats it as an intensity with thresholds. The 8500 literal is duplicated in two units.
