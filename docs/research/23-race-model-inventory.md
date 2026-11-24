# 23. Race model inventory

Status: research reference, 2026-11-20, survey of `main` at 1e3bacdc. Read-only; no code changed.
Sources: five surveys (pace; tyres; driver noise and incidents; pit, fuel and ERS; interaction, forecast core, strategy and weather), merged and deduplicated. Where two surveys disagreed, the code was read and the right reading is stated (§6.1).

Paths are relative to `packages/analysis/src/` unless they start with `packages/`, `data/`, `apps/` or `docs/`. `ff/` = `shared/forecast-field/`. "rNN §x" = `docs/research/NN-*.md`.

**Vocabulary (the target design).**

| Word | Meaning |
|---|---|
| contribution | one term of a predicted quantity: a coefficient owned by a profile × an input |
| TYRE | profile per actual compound: C0–C6, inter, wet (up to 9) |
| TRACK | profile per track |
| DRIVER | profile per driver with the car folded in (setup, upgrades, style); AI drivers: one profile per team |
| WEATHER | possible profile: forecast accuracy |
| GAME input | a game statement or measurement (`usableLife`, `lapDeltaTime`, fuel in tank, `fuelRemainingLaps`, CarDamage %, `pitLaneTimeInLaneInMS`, `pitStopTimerInMS`, forecast samples, temperatures, lobby settings, game pit window) |
| SESSION input | session state: fuel load, tyre age, wear, wetness, session kind, lap of race, laps since a stop, traffic |
| knob | a measuring or simulation setting; stays config |
| P / Q / R | session kinds that can teach a contribution: practice, qualifying, race |
| step n | the calibration-chain step that learns it (§3) |
| ZP | a zero point is needed: constants of two owners add into one measured number (decision postponed) |

---

## 1. Summary

- The surveys list about 480 rows (pace 92, tyres 98, driver 84, pit/fuel/ERS 48, interaction ~160); after removing duplicates about 300 distinct numbers remain (estimate). Roughly 110 of them are world facts (estimate) that should become profile data; the rest are measuring knobs, rules or display settings.
- The lap model is already nearly a sum of contributions (`lap-model/index.ts:32-42`). Four things break the sum: the SC/VSC pace factor multiplies the whole lap (`:40-41`); the cold-tyre term is multiplied by a wet factor (`:20`); the inter drying term multiplies the wear rate (`tyre-model/types/inter.ts:20-29`); the wear-rate prior is `k × 70/usableLife` (a product, which is right: driver coefficient × game input).
- **No profile owns anything yet except two human entries.** Only the human driver profile has entries (wear k per visual compound; σ, ρ, mistake rate and size). The calibration set (C62a) holds ν, ν sd, α offsets per visual compound, the pit loss per condition, the pass curve per difficulty band and the dry reference. Everything else is config or a committed track-file value.
- **The track-file defaults are real-F1 numbers, not F1 25 numbers**: compound offsets, pit loss (VSC/SC are fixed 0.55/0.45 × green), in-lap share and the SC/VSC hazard (lap-1 SC 0.2087 at all 24 tracks, one shape, one duration pmf). Soft is slower than medium at 10 of the 17 tracks that have offsets.
- **Keyed per visual compound, not per actual compound**: calibration ν/α, the lap model's offsets, the profile k, `ACTUAL_OF` (one global soft→C4 map, `tyre-model/model.ts:119`). The target is per actual compound.
- **Live refinement is mostly hard switches**, not confidence blends: pace switches from `weekend-pace` to one noisy lap; wear rate switches to "measured" after 3 laps; loss per % goes default → game → measured. The fixed shrinkage weights (k = 8 laps in driver-noise, 2 stops in pit-loss, 20 episodes in race-interaction) are the only blends.
- **`view.basis` (this weekend's earlier sessions) barely reaches the model**: only `weekend-pace` and the last fallback of the dry reference read it. No tyre, fuel, noise, pit or interaction number learns from earlier sessions of the weekend.
- **About 25 human/AI branches** (§5). The structural ones: the 500 ms human stop saving, the two wear-factor defaults, two different mistake detectors, the heat term and tyre bands for humans only, and human-only profiles.
- **Unused game data** (§7): `pitLaneTimeInLaneInMS`, the game pit window, the setup fuel load, `fuelRemainingLaps`, fuel mix, temperatures, damage % (in the model), AI difficulty (except to choose a pass curve), most lobby settings.
- **Model quality**: `forecast-score` scores forecasts per horizon split AI/human, but nothing reads its output; there is no residual monitor and no confidence per value beyond a few posteriors.
- No profile number has recency weighting, jump detection or a game-version break.

---

## 2. Per quantity

### 2.1 Lap time

**(a) Today.** `lap-model/index.ts:32-42`, called once per car and lap from `race-forecast/field.ts` (`startLap`), and by the DP lap table (`strategy-dp/state.ts:164-185`):

```
green = paceMs + compoundOffsetMs[visual] + lossMsPerPct·wear + 2.5·max(0, wear − 40)²
      + γ·fuelKg + cold[lapOnSet 1|2]·(wet ? 3.4 : 1) + wetnessSlope[type]·wetnessMs
lap   = green · paceFactor(SC 1.27 | VSC 1.19 | 1) + scatter + mistake (+ big event)      (race-forecast/field.ts:345-353)
```

Inputs come from the one starting-point builder (`ff/index.ts:131-305`, grid `:335-446`). Per scenario: `pace + paceSd·z` and `loss + lossSd·z` (`race-forecast/field.ts:227-250`). Under VSC every car takes the first car's lap; under SC a follower closes at its green pace (`race-forecast/index.ts:179`).

Where `paceMs` comes from (`ff/index.ts:243-255`), a **switch, not a blend**: no green race lap → `weekend-pace` (long run median `corrected − ν·age − offset`, else qualifying best + 3000 ms, else field median + 1000 ms; `weekend-pace/calculator.ts:180-250`); else the newest stint's `degradation` α minus the compound offset; else the leader stand-in. α is a 2-state Kalman filter per stint on `lapTime − γ·fuel = α + ν·age + ε` (`degradation/kalman.ts:37-76`), α diffuse, ν from a prior.

**(b) Target sum.**

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| base race pace | DRIVER (ZP with track level) | 1 | R (P long runs, Q via race mode) | 14 | none: per session only (`degradation` α, `weekend-pace`) | diffuse α from the first lap; switch at the first green lap → profile → weekend → session by confidence |
| race mode (push vs race pace) | DRIVER | session kind | Q + R pairs | 15 | `raceTrimOffsetMs` 3000, sd 900, one for all (`weekend-pace/config.ts:20,25`; Texas 20 cars) | fixed → per driver, per track |
| track pace level | TRACK (ZP with driver pace) | 1 | P, Q, R | 14 | `trackWetness.dryRefMs` calibration entry (`track-wetness/dry-reference.ts:138-156`), used only as a wetness reference | never in the lap model → the track's constant |
| compound offset (fresh set) | TYRE (ZP: medium = 0 today, `degradation/priors.ts:20`, `ff/lap-model-params.ts:11`) | compound indicator; GAME `lapDeltaTime` fresh vs fresh | P, Q, R (game delta in every session) | 8–9 | soft −600, hard +500 (`ff/config.ts:13,15`, r13 assumed); track file offsets (real F1); inter 3500, wet 8100 (`ff/config.ts:17,19`, r19 §4, one race each) | soft/hard: Gaussian fit over this race's stints, prior sd 500 (`ff/lap-model-params.ts:31-68`); inter/wet fixed; `tyre-model.freshOffsetMs` from the game computed but unread → game delta as the session's statement, tyre profile as prior |
| loss per % wear | TYRE | SESSION wear % | P, R | 9 | C1 22, C2 35, C3 57, C4 75, C5 75 (copied), inter 11, wet 11 ms/% (`tyre-model/types/slick.ts:18-26`, `inter.ts:16`, `wet.ts:14`; r22 §1.6); C0, C6 → C3 | default → game `(Δfitted − Δfresh)/wear` from 8 % wear → `ν_fit/rate` once measured (`tyre-model/model.ts:261-269,313-317`); switches → blend |
| convex wear term | TYRE | `max(0, wear − knee)²` | R long stints | 9 | 2.5 ms/%² from 40 % (`slick.ts:14,16`; r12 §4, flagged), applied to inter and wet too | fixed → per compound, learned past 40 % |
| fuel effect γ | TRACK (scales with lap length) | SESSION fuel kg (GAME fuel in tank) | P, R (stints at different fuel) | 9 | 30 ms/kg (`degradation/config.ts:6`; Bonomi 2023); game measured 20 at Texas, ≥ 21 Mexico (r12 §3) | fixed → track profile |
| track evolution | TRACK | laps run on the track / session time | P, Q, R | 9 | none; absorbed by α drift `processAlphaSdMs` 20 ms/lap (`degradation/config.ts:16`) | gap → contribution |
| cold tyre / warm-up | TYRE (× track temp) | lap on set 1, 2, 3 | P, R | 9 | lap 1 410 ms, lap 2 0, × 3.4 when wet (`ff/config.ts:21-25`; r12 §3, r19 §5) | fixed → per compound, own inter/wet terms; r21 §6: soft laps 2–3 −2 s, inters +0.8/+0.65/+0.5 s |
| wetness slope | TYRE (slick = 1 by definition) | SESSION wetness ms | R wet (P wet) | 11 | slick 1, inter 0.5 (not identifiable), wet 0.25 (`ff/config.ts:39-43`; r19 §4) | fixed → tyre profile |
| track/air temperature | TYRE or TRACK | GAME temperatures | P, Q, R | 10 | none (not read anywhere in `analysis/src`) | gap |
| damage | TYRE/TRACK coefficient per part | GAME CarDamage % | R | 9+ | none in the forecast; `damage` measures loss for display (`damage/calculator.ts:280-300`) | gap |
| SC/VSC lap | TRACK (an SC lap time, additive) | neutralised indicator | R | 13 | × 1.27 / × 1.19 (`ff/config.ts:27,33`; r19 §2, 123 / 70 laps) | fixed product → additive SC delta |
| dirty air, held | TRACK × DRIVER | following gap | R | 19 | 0, unused (`race-interaction/config.ts:27,31`) | see §2.9 |
| scatter, mistakes | DRIVER | — | see §2.7 | 16, 23 | see §2.7 | see §2.7 |
| ERS mode, fuel mix | DRIVER | GAME mode, mix | P, R | 23 | none | gap |
| lap-1 start loss | TRACK × DRIVER | lap 1 indicator, grid place | R | 18 | grid gap 630 ms/place only (`ff/config.ts:62`; 7 races) | fixed |

**(c) Zero point.** Yes. (1) Driver base pace + track pace level add into one measured lap time. (2) Compound offsets need a reference compound (medium today, a visual name: at one track medium is C3, at another C2). (3) `trackWetness.dryRefMs` and `weekend-pace`'s pace are both "track + field pace" on the medium scale. (4) Race mode + driver base pace add into one race pace if both are free per driver.

### 2.2 Wear and tyre life

**(a) Today.** Per car, corner and visual compound (`tyre-model/model.ts:147-160,236-252`):

```
rate = measured: Σ(wearEnd − wearStart)/n over ≤ 5 rate laps, once n ≥ 3 and Σ ≥ 5 %   (hard switch, per corner)
     else k · 70/usableLife   (k = human profile k | human 1.3 | AI 0.86; same for all corners)
     else 2 %/lap             (no sets)
rate = max(0, rate·scale + heat)    (types/terms.ts:13-18; inter: scale = 1 + 0.06·Δwetness_s, heat 0.042·ΔT)
lapsToLimit = (70 − wear)/rate_worst   (model.ts:369,409-417)
```

Forecast: `wear += rate_worst · (1 | 0.36 SC | 0.35 VSC)` (`race-forecast/field.ts:385`). The DP applies no neutralised factor (`strategy-dp/state.ts:176`). The game's own `lifeSpan = usableLife·(1 − wear/70)` (r22 §1.1) is shown, never modelled.

**(b) Target sum.** `rate = k_driver · 70/usableLife + heat_tyre·(carcass − Tref) + drying_tyre·Δwetness + fuel_tyre·fuelKg + …`

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| game expected rate | — (input) | GAME `70/usableLife` per set | every session | 0 | — (r22 §1.2: `usableLife` holds car, compound, track, race-length setting) | read from the first TyreSets packet |
| driver wear factor k | DRIVER, per actual compound, per axle (ZP if a tyre multiplier is added) | game rate | P long runs, R | 6 (AI), 23 (human) | AI 0.86 (260 AI stints, IQR 0.80–0.95), human 1.3 (12 stints) (`tyre-model/config.ts:10,12`; r22 §1.2); human profile k per **visual** (`tyre-model/profiles.ts:49-91`) | hard switch to measured after 3 laps / 5 %; only the current set feeds it; no basis → profile → weekend → session by confidence |
| heat | TYRE | SESSION carcass − Tref (AI: 0 by data) | P, R (human frames only: AI carcass is constant) | 12 | slick 0, inter 0.042 %/lap/°C (404 corner-laps, r20 §6), wet 0 (`types/*.ts:12`) | human only, per frame → every car |
| drying / wetting | TYRE (inter, wet) | SESSION Δwetness | R wet | 12 | 0.06 per s of drying, multiplies the measured rate only (`types/inter.ts:14,20-29`; r21 §3) | product, measured rate only → additive, prior too |
| neutralised wear | TYRE × TRACK | SC/VSC lap | R | 7 | SC 0.36 (±0.03), VSC 0.35 (set to SC's; measured 0.24 ± 0.17) (`ff/config.ts:29,35`; r19 §2) | fixed; DP omits it |
| fuel load on wear | TYRE | SESSION fuel kg | R | 9 | none (r12 §3: at most ~15 %, not separable) | gap |
| push level | DRIVER | pace delta vs target | R | 23 | none (r20 §6: +0.04 %/lap per 1 s faster) | gap |
| set history (heat cycles) | TYRE | used-set age | P, R | — | none (`model.ts:472-479` carries wear only) | gap |
| track temperature | TYRE | GAME track temp | — | 10 | none (r21 §1.6: not measurable within a track) | input slot only |

Life: `lapsToLimit` follows from the rate; the limit 70 % is the user's rule and the game's life definition (`tyre-model/config.ts:8`). Off the fitted compound one rate stands for all corners (`model.ts:397-401`), so a human front-limited stint on a new compound is priced at the rear-limited game rate × k (r21 §2: the AI's worst corner is the rear in 97 %).

**(c) Zero point.** Not today (the game rate is the base). Yes if a tyre-owned wear multiplier per compound is added next to the driver k: `k_driver × m_tyre` is one measured number. Today's profile k per visual compound already mixes the two.

### 2.3 Tyre temperatures and bands

**(a) Today.** `car-bands/bands.ts:26-87`: carcass band `[Tref − 20, Tref + 15]` per actual compound; surface band per tyre type; pressure band `setupPsi·(T + 273.15)/(Tref + 273.15)`, our car only. Judged for **human cars only** (`car-bands/behaviour.ts:19-23,31`; `calculator.ts:52-58,78-79`). Temperatures enter the model only through the inter heat term (§2.2). No temperature forecast.

**(b) Target.** Not a predicted quantity; the bands are judgement thresholds. The numbers that are world facts:

| Number | Owner | Default (source) | Note |
|---|---|---|---|
| Tref C1–C5, inter, wet | TYRE (game constant; the AI's constant carcass) | 105, 95, 90, 85, 80, 65, 55 °C (`car-bands/config.ts:20-32`; r20 §1, gas-law fit ±0.5) | C0, C6 none (`bands.ts:26-38`) |
| carcass window −20 / +15 | TYRE | `config.ts:37,42` (r20 §7.1) | r20: window about 30 °C wide |
| surface bands dry 55–100, inter 30–85, wet 30–55 | TYRE (per actual, not per type) | `config.ts:8-18` (player laps p5–p95: soft 6 laps, hard 1) | AI C1 surface sits at 110 (r20 §6): above the one slick band |

Teaches: P, Q, R (any frame with temperatures); step 3 (the AI carcass gives Tref directly). **(c) Zero point:** no.

### 2.4 Fuel

**(a) Today.** Burn = median of `fuelStart − fuelEnd` over the last ≤ 5 rate laps, ≥ 2 (`shared/fuel-burn.ts:17-27`); no prior. Stand-ins: `fuelKg/lapsLeft` (runs empty at the flag, `fuel-burn.ts:33-36`); our car's burn; `fallbackBurnKgPerLap` 1.8 (`degradation/config.ts:8`). Grid fuel = `lapsTotal × burn` (`ff/index.ts:417-421`): no formation lap, no margin. Forecast: `fuel −= burn·(1 | 0.57 SC | 0.6 VSC)`, floored at 0 (`race-forecast/field.ts:386`); the DP burns green on every lap (`strategy-dp/state.ts:187-197`). A rival's fuel hidden by realism = our car's fuel on the same lap (`degradation/stint-fit.ts:42-70`). The `fuel` unit: `marginLaps = kg/burn − lapsLeft` (`fuel/calculator.ts:14-53`).

**(b) Target sum.** `burn = base_track + mix_driver·[mode] + save_driver·[saving]`; pace effect is γ in §2.1.

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| base burn per lap | TRACK | GAME lobby fuel setting | P, Q, R | 3 | 1.8 kg/lap (track-file generator's assumption; r13: 1.4) | measured after 2 rate laps, no prior → prior + session by confidence |
| driver burn factor | DRIVER | — | P, R | 3 (AI), 23 | none; humans behind SC 0.82 vs 0.57 (r19 §2, 3 laps) | gap |
| fuel mix | DRIVER (per mode) | GAME `fuelMix` | P, R | 23 | none (`fuel/calculator.ts:32-33` displays it) | gap |
| lift and coast / saving | DRIVER (ms per kg saved) | decision | R | 23 | none (`saveTarget` display only) | gap |
| SC/VSC burn | TRACK | neutralised indicator | R | 4 | 0.57 (123 laps, ±0.01), 0.6 (3 VSCs, thin) (`ff/config.ts:31,37`; r19 §2) | fixed; DP omits it |
| start fuel | GAME (our car: setup `fuelLoadKg`, grid fuel in tank); DRIVER (AI start margin) | — | R | 0, 3 | `lapsTotal × burn` | gap |
| formation lap burn | TRACK | — | R | 3 | none (deferred item 28) | gap |

The game's `fuelRemainingLaps` is a cross-check input, display only today. **(c) Zero point:** yes if a driver burn factor is added next to the track base burn (one measured burn per lap).

### 2.5 ERS

No model numbers. `ers/calculator.ts` displays store, deploy, harvest and mode from CarStatus, a per-lap trend (median, `per-lap-rate` window 5) and `attack = store ≥ 2.4 MJ` (`ers/config.ts:10`, Avella 40 % margin). `capacityJ` and `deployLimitJ` (4 MJ each) are game constants. ERS enters no term of pace, passing, stops or the DP. Target: a DRIVER deployment contribution × GAME store and mode, in lap time (§2.1) and pass chance (§2.9); gap.

### 2.6 Pit stop

**(a) Today.** Measured loss per stop (`pit-loss/loss.ts:40-44,62-80`):

```
raw  = inLap + outLap − 2·ref       ref = mean of the last 3 pace laps before the in-lap, raw lap times (pace-delta/index.ts:40-47)
loss = raw − max(0, stationary − median(stationary of all non-penalty stops, all cars, all conditions))
lossMs(c) = (n·median(session losses c) + 2·prior(c)) / (n + 2)        (pit-loss/as-of.ts:56-68)
prior(c) = calibration `pitLoss.ms.<c>` (median over source sessions) | track file `pitLossMs[c]`
stopCost = lossMs(c) − (human ? 500 : 0)                              (race-forecast/stop.ts:20-26)
inLap part = inLapShare_green · lossMs(c)                             (stop.ts:29; ff/index.ts:691)
```

Forecast extras: our team's double stack, box busy 6500 ms (`race-forecast/index.ts:302-307`, `constants.ts:5`); pit-exit yield `minGapMs` 500 (`stop.ts:35-42`). DP: `stopCost + Σ(1000 − d)` over cars within 1000 ms at the rejoin (`shared/strategy-input/dp-input.ts:82-100`), no split, no double stack.

**(b) Target sum.** `stopCost = laneLoss_track[cond] + stationary_driver + entryExit_driver + doubleStackWait_team + traffic`

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| lane loss per condition | TRACK | GAME `pitLaneTimeInLaneInMS` − lane distance at race pace | every session with a stop | 2 | track file green 17 019 (NL) … 27 615 (Imola) ms, OpenF1 real F1; VSC 0.55×, SC 0.45× green ("pitwall estimate"; r12 §5 game SC ≈ 0.5×) | session median + prior k = 2, AI and human pooled; lane timer recorded but unread → from the lane timer |
| in-lap share | TRACK (per condition) | — | every session with a stop | 2 | track file 0.0 (GB) … 0.866 (Canada); config 0.26 (`pit-loss/config.ts:12`; r12 §5) | k = 2 blend, green share for every condition → per condition |
| stationary time | DRIVER (AI per team) | GAME `pitStopTimerInMS` | R (P, Q if a stop is recorded) | 5 (AI), 23 | AI 0 implicit, human −500 (`race-forecast/constants.ts:7`; r12 §5: AI 3.31 s n = 86, human 2.50 s **n = 4**) | session median, display only → profile entry with spread (r13: jitter 0.3 s, not built) |
| pit entry/exit execution | DRIVER | — | R | 23 | none | gap |
| double-stack wait | DRIVER (team stationary) + game box-clear constant | teammate entry gap | R | 5 | 6500 ms, our team only (r12 §5, n = 11) | fixed → every team |
| slow stop / failure | DRIVER (team) | — | R | 5 | none (stationary outliers 7.7–8.6 s removed as repairs) | gap |
| penalty service | GAME rule + TRACK lane loss | penalty kind | R | 2 | none (drive-through = lane loss; stop-go adds 10 s) | gap |
| rejoin traffic | interaction (§2.9) | cars near the rejoin | R | 19 | DP `trafficGapMs` 1000 linear (`strategy/config.ts:20`) | knob → dirty-air contribution |
| pit-exit yield gap | TRACK | — | R | 19 | `minGapMs` 500 (estimate) | fixed |

Out-lap confounds: the loss uses raw lap times, so the out-lap holds the fresh-set gain, the cold lap and the lighter fuel (r19 §1: out-lap +3.4 s vs share). The target measures the lane loss from the game's lane timer and leaves the tyre and fuel effects to their own contributions.

**(c) Zero point:** no, if lane loss (track) and stationary (driver) are measured from separate game timers. Yes if they stay one lap-time-based number.

### 2.7 Driver noise and mistakes

**(a) Today.** Residual `r = corrected − (α + ν·age) − commonMode(lap, type)` on pace laps (`driver-noise/residuals.ts:314-324`). σ = 1.4826·MAD of free-air laps, trimmed one-sided at 3σ (`:115-129`); ρ = bias-corrected lag-1 autocorrelation (`:74-95`). Mistakes: **AI** = free-air lap > 3σ, size = residual − centre; **human** = time-loss event (mini-sector ≥ 2000 ms slow vs the car's 5-lap segment median, collision, damage jump), size = event loss (`:140-150`). Big event: residual > 5000 ms (`:133-135`). Every value `v = (n·v_session + 8·v_prior)/(n + 8)` (`shrink.ts:19-26`), n per value differs (laps, pairs, mistakes). Simulator: AR(1) scatter, Bernoulli mistake × lognormal size, big event U(5 s, 10 s), green laps only (`race-forecast/field.ts:345-353`).

**(b) Target sum.** `noise = scatter_driver(σ, ρ) + mistake_driver(rate × size) + bigEvent_driver(rate × size)`, each rate a sum of driver + track (+ battle, weather, difficulty) contributions.

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| scatter σ | DRIVER (+ TRACK term) | — | P long runs, R (Q laps for humans in the planning view) | 16, 23 | AI 200 (r12 §2: 140–260), human 450 (estimate) (`driver-noise/config.ts:20,28`); AI prior = this session's AI-field median σ | shrink k = 8 → confidence |
| lap correlation ρ | DRIVER | — | R | 16, 23 | 0.3 / 0.3 (r12: 0.14 pooled, 0.28 Mexico) (`:34,36`) | shrink k = 8 pairs |
| mistake rate | DRIVER + TRACK + interaction (battle) | following indicator; GAME AI difficulty | R (P) | 16, 23 | AI 0.024, human 0.06 /lap (`:22,30`); ai-profile notes 0.015–0.086 | shrink k = 8 laps; profile for humans only |
| mistake size (median, log-sd) | DRIVER | — | R | 16, 23 | AI 700 / 0.8, human 1200 / 0.8 (`:24,26,32,38`) | shrink with n = mistakes |
| big-event rate | DRIVER (or TRACK) | — | R | 16, 23 | AI 0.001, human 0.002 (`:40,42`); r12's 0.5 %/car-lap counts big events **and** retirements together | shrink; no profile entry |
| big-event size | DRIVER | — | R | 16, 23 | U(5000, 10000) ms (`race-forecast/constants.ts:9-10`; r13) | fixed |
| mistake clustering / level shift | DRIVER | lap after a mistake | R | 16 | none (r12: slow lap followed by another 27 % vs 5.4 %) | gap |
| weather on mistakes | DRIVER × TYRE type | wetness | R wet | 16 | none (r12: no clear effect) | gap |
| track-limits rate → penalty | DRIVER × TRACK + GAME rule | warnings | R | 16 | `warningsBeforePenalty` 3 (`alarms/config.ts:12`), alarm only | gap |

Profiles today (`driver-noise/profiles.ts:31-57`): plain mean weighted by free-air laps over linked sessions, humans only, race and qualifying only (practice gives nothing). Each stored session's value is already shrunk to the config default (`packages/engine/src/calc/as-of.ts:192`: `drivers: []`), and a qualifying session contributes the bare default mistake values (`asof.ts:197-202`).

**(c) Zero point:** yes for a track term on σ or mistake rate next to the driver's (one measured rate per driver and track).

### 2.8 Retirements and hazards (SC/VSC)

**(a) Today.** Retirement: per car `rate = retirements/laps`, shrunk to AI 0.001 / human 0.002 (`driver-noise/config.ts:44,46`; `residuals.ts:247-253`); simulator draws per lap, under neutralisations too (`race-forecast/field.ts:355-358`). Hazard (`race-hazard/asof.ts:17-22,66-129`):

```
p_sc(n) = lobby · table_sc(n) · allowed(n)       lobby: off 0, reduced 0.5, standard 1, increased 1.5
table(1) = lapOne; table(n ≥ 2) = byFraction bin of (n − 0.5)/totalLaps
allowed = 0 through the lap after the last SC/VSC; open one: chance it ended by n − 2 from the duration pmf
```

MC: SC drawn before VSC, no new start until `toLap + 2` (`race-monte-carlo/scenarios.ts:42-70`). The hazard is independent of everything simulated: retirements, mistakes, rain, lap-1 congestion, AI difficulty.

**(b) Target sum.** `p_sc(lap) = base_track(lap fraction) × lobby + Σ_cars incident_driver → SC + rain_weather + lap1_track`; `p_retire = reliability_driver(team) + damage_game`.

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| retirement rate | DRIVER (team reliability) | GAME CarDamage engine/gearbox wear %, AI difficulty | R | 17, 23 | AI 0.001 (too low: ai-profile notes 1.5–2.7 per 1000 laps), human 0.002 (`config.ts:44,46`) | shrink k = 8 laps: a car's own zero drives it to ≈ 0; no profile entry |
| SC/VSC base rate by lap fraction | TRACK | lap fraction | R (stored game races) | 20 | track file: lap-1 SC 0.208694–0.208698 at all 24 tracks; bins 0.0048–0.0185 /lap, one shape 1 : 0.678 : 0.790 : 0.645 (Kaggle real F1 2015–2025, 3–13 races) | fixed; an observed SC never updates it |
| lobby SC setting | coefficient TRACK or global | GAME lobby `safetyCar` | R | 20 | 0.5 / 1.5 (`race-hazard/config.ts:6,8`, estimates) | fixed |
| SC/VSC duration | TRACK (or game logic) | laps run | R | 20 | one pmf for all tracks: SC 1–12 laps mode 4, VSC 1–5 mode 2; game VSCs 10–81 s (r19 §5) | conditioned on laps run |
| no-restart gap | game rule | — | R | 20 | 2 laps (`asof.ts:101,115`; `scenarios.ts:67`) | fixed |
| incident → SC coupling | DRIVER rates × TRACK | simulated big events, retirements, contacts | R | 20 | none (only `incidents.causeWindowMs` 10 000 attributes a cause, display) | gap |
| rain on hazard | WEATHER × TRACK | forecast samples, wetness | R wet | 22 | none | gap |
| AI difficulty | DRIVER (AI) | GAME AI difficulty | R | 20 | none | gap |
| red flag | TRACK | — | R | 20 | none drawn | gap |
| damage chance per contact | DRIVER × TRACK | contacts | R | 20 | none | gap |

**(c) Zero point:** yes once incident coupling is added: the track base rate and the field's incident contributions add into one observed SC count.

### 2.9 Interaction (passes, held cars, dirty air)

**(a) Today.** Per point of the lap (`race-forecast/index.ts:145-244`): a follower is held `max(t, t_ahead + 500)` (`:188`); at a DRS end a car in range gains 250 ms (`:180`); at a braking zone a held faster car passes with

```
p = cap · σ(level + slope·advantage + drsFactor·[DRS]) · (wet ? 0.46 : 1)      (race-interaction/pass-chance.ts:21-26)
level −2.629, slope 0.001044/ms, cap 0.6, drsFactor 1.917   (race-interaction/config.ts:9-21; 5 races, 118 passes)
```

one curve per AI-difficulty band (`0-79, 80-110`), the session's band chosen for every car (`race-interaction/asof.ts:47-50`). Plain mode: no pass below 1500 ms advantage (`race-forecast/constants.ts:21`). Live: refit each lap on this race's following episodes with the prior as 20 pseudo-episodes (`race-interaction/fit.ts:40-52`; `asof.ts:59-71`); cap and wet factor never fitted. Dirty air, held loss, rejoin push-back: config 0, published, read by no simulator (`asof.ts:77-79`). DP: only the rejoin traffic term (§2.6).

**(b) Target sum.** `logit p = base_track(zone) + slope_track·advantage + drs_track(zone)·[DRS] + attack_driver − defend_driver + wet_track·wetness + ers_driver·store`; `lap += dirtyAir_track × driver(follower) × f(gap)`.

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| pass base (level), per braking zone | TRACK (ZP with driver racecraft) | zone | R | 19 | −2.629 (pooled fit) | refit per race, shrink 20 episodes |
| pass slope per ms advantage | TRACK | clean pace advantage (one definition) | R | 19 | 0.001044 /ms (SE 0.00026) | as above |
| pass cap | TRACK | — | R | 19 | 0.6 (assumed; likelihood flat 0.2–1.0, r15) | never fitted |
| DRS factor, per zone | TRACK | DRS indicator | R | 19 | 1.917 (×6.8 odds) | refit |
| DRS straight gain, per zone | TRACK | DRS indicator | R | 19 | 250 ms (assumed, spec 8) | fixed |
| wet pass factor | TRACK × TYRE type | wetness | R wet | 19 | 0.46 (2 wet races, 33 passes) | never fitted |
| attacker / defender racecraft | DRIVER | GAME AI difficulty (AI) | R | 19, 23 | difficulty band as curve key | gap |
| min following gap | TRACK × DRIVER | — | R | 19 | 500 ms (estimate) | fixed |
| dirty air (follower loss) | TRACK × DRIVER | gap ahead | R | 19 | 0 (r15, O14: ≈ 0 measured) | unused |
| held loss (defender) | DRIVER | held | R | 19 | 0 | unused |
| rejoin push-back | TRACK | rejoin within 1 s | R | 19 | 0 (5 rejoins, thin) | unused |
| lap-1 position changes | TRACK (T1) × DRIVER (launch) | grid place | R | 18 | grid gap 630 ms/place; pass curve fitted without lap 1 | fixed |
| blue flags | DRIVER | lapped | R | 19 | none: lapped cars never hold faster ones | gap |
| SC restart | TRACK × DRIVER | restart lap | R | 19 | DRS off one lap; no restart passes | gap |

**(c) Zero point:** yes. The track base and the attacker and defender coefficients add into one log-odds. Also the "advantage" must have one definition: today the fit uses the whole-race median free-air residual difference (`race-interaction/episodes.ts:325-339,371`), the simulator the current green-lap difference (`race-forecast/index.ts:191`), `battle` a 50-mini-sector PACE Δ (`battle/calculator.ts:84`).

### 2.10 Rival strategy

**(a) Today.** Window per rival in tyre age = (min, median, max) of this race's peers' stop ages off the same compound, all cars pooled (`rival-stops/asof.ts:258-311`); without peers `lapsToLimit ± 4` (`:313-317`); overdue: +2, +5 (`config.ts:8,10`). Next compound: peers' choices in equal shares, else unused dry evenly (`asof.ts:159-173`), else `OTHER_DRY` (`race-monte-carlo/rivals.ts:17`). Type switch when the game's `typeDeltaMs` < 0 (`asof.ts:180-197`). MC: triangular stop lap (`rivals.ts:125-131`); under SC box with 0.88 if a stop is owed and age ≥ 4, never under VSC (`rivals.ts:146-153`; `strategy/config.ts:57-61`). Start compound: 0.65 / 0.35 / 0 (`ff/config.ts:69-73`; 94 AI starts). Cover rule hard-coded off (`shared/strategy-input/settings.ts:22`). Only our cars follow plans and react through the DP table (`race-monte-carlo/scenarios.ts:108,178-194`).

**(b) Target.** Behaviour coefficients per DRIVER profile (AI per team, humans per person), inputs from tyre life and session state.

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| stop age vs predicted life | DRIVER (AI team) | tyre life (§2.2) | R | 21 | peer window; ±4 without peers | hard switch at the first peer stop → prior + peers by confidence, per team |
| SC box chance, min tyre age | DRIVER | SC, stop owed, age | R | 21 | 0.88, 4 laps (r19 §5: 28/32 AI cars, 3 SCs, thin) | fixed |
| VSC box | DRIVER | VSC | R | 21 | never (dry long VSC unseen) | fixed |
| wet switch lag | DRIVER | game type delta | R wet | 21 | 0 laps (54 switches) | fixed |
| start compound | DRIVER (AI team) × TRACK × TYRE | allocation | R (Q tyre choice) | 21 | 0.65 / 0.35 / 0 | filtered by visible fresh sets |
| next compound | DRIVER × TYRE | used compounds | R | 21 | equal shares / `OTHER_DRY` | peers |
| cover / undercut reaction | DRIVER | our stop, gap | R | 21 | off | gap |
| rival double stack | DRIVER (team) | teammate stop | R | 5 | none (our team only) | gap |

Fair by code (no human/AI branch), but every coefficient was measured on AI cars and is applied to human rivals. **(c) Zero point:** no.

### 2.11 Weather and track wetness

**(a) Today.** Wetness state (`track-wetness/asof.ts:84-241`, `kalman.ts:18-35`): per leader lap the free-air field's median residual against dry references; 1-state random walk, process 400 ms, measurement 600 ms, start 0 ± 1000, the newest step's variance × `(1 + rain%/100)`; wet when `x − 2·sd > 0` (`wet.ts:6`). Dry reference chain: own stint → own car → session field → calibration `dryRefMs` → `view.basis` slick stints → game slick delta (`dry-reference.ts:165-206`). Forecast paths (`weather-paths/index.ts:32-68`): one uniform u per path (rain on exactly the laps whose chance exceeds one threshold), wetness +8500 per rain lap up to 16 000, −3000 per dry lap; approximate forecast shift `round(2·z)` laps (`race-monte-carlo/weather.ts:19`). Game forecast samples mapped onto laps at the lap's middle (`ff/index.ts:632-650`).

**(b) Target sum.** `wetness(lap+1) = wetness + rise_weather×track·rain + fall_track·(dry, temp) + forecastError_weather`

| Contribution | Owner | Input | Teaches | Step | Default today (source) | Live today → target |
|---|---|---|---|---|---|---|
| wetting per rain lap | WEATHER (intensity) × TRACK (drainage) | GAME forecast samples, weather type | R wet (P wet) | 11 | 8500 ms/lap (r19, one Singapore onset 8501 ± 109) (`weather-paths/constants.ts:13`; `track-wetness/config.ts:29`) | fixed |
| drying per dry lap | TRACK × temperature | GAME track/air temp | R wet | 11 | 3000 ms/lap (r19, one drying) (`constants.ts:18`) | fixed |
| wetness ceiling | WEATHER × TRACK | rain type | R wet | 11 | 16 000 ms (`constants.ts:20`) | fixed |
| wetness random walk | TRACK × WEATHER | — | R wet | 11 | 400 ms/lap (`track-wetness/config.ts:6`) | filter parameter |
| forecast timing error | WEATHER | GAME forecast accuracy mode | any session with forecast + observed rain | 22 | ±2 laps sd (`race-monte-carlo/constants.ts:21`, flagged) | fixed; `forecast-score` measures but feeds nothing |
| rain-lap correlation | WEATHER | — | wet sessions | 22 | comonotone (one u) | fixed |
| rain % weight on the filter | WEATHER | rain % | R wet | 22 | factor 1 (`config.ts:17`) | per lap |

The dry reference (`trackWetness.dryRefMs`) is the track's pace level (§2.1). **(c) Zero point:** yes: the wetness scale is defined as the slick's loss (slope 1, `ff/config.ts:39`) on top of a dry reference that is track + field pace.

### 2.12 Live refinement across quantities: today vs the three layers

Target: profile → this weekend's earlier sessions → this session's laps, combined by confidence. Today's layer use per value:

| Value | Profile / calibration (between sessions) | Weekend (`view.basis`) | Session | Combination today | Cadence |
|---|---|---|---|---|---|
| base pace α | none | `weekend-pace` only, before the first green lap | Kalman, α diffuse | switch at the first green lap (`ff/index.ts:243-255`) | per lap; forecast per our lap (`strategy/index.ts:27`) |
| ν (ms per lap of age) | calibration per visual (DerSimonian–Laird, `degradation/priors.ts:77-161`) | no | Kalman per stint, restart each stint | Kalman gain; prior chain calibration > game ν > 150 ± 100 (`degradation/calculator.ts:74-106`) | per lap |
| loss per % wear | none | no | game reading, `ν_fit/rate` | switch default → game → measured (`tyre-model/model.ts:261-269,313-317`) | per TyreSets packet / per lap |
| wear rate | human profile k only (`tyre-model/profiles.ts`) | no | measured window of the current set | switch at 3 laps / 5 % per corner (`model.ts:237-239`) | per lap; heat per frame |
| compound offsets soft/hard | track file (not calibration) | no | every car's stints, car pace profiled out | Gaussian, prior sd 500 (`ff/lap-model-params.ts:31-68`) | per forecast build |
| inter/wet offsets, cold terms, convex, SC/VSC factors, wetness slopes, γ | none | no | none | fixed | — |
| fuel burn | none | no | median of 5 rate laps | none before 2 laps (stand-ins) | per lap |
| pit loss per condition | calibration median over source sessions, else track file | no | median of counted stops, all cars | `(n·med + 2·prior)/(n + 2)` (`pit-loss/as-of.ts:56-68`) | per counted stop |
| in-lap share | track file, else 0.26 | no | session shares | k = 2 blend | per stop |
| σ, ρ, mistakes, big events, retirements | human profile (σ, ρ, mistake rate and size only) | no | race laps (qualifying in the planning view) | `(n·v + 8·prior)/(n + 8)` (`driver-noise/shrink.ts:19-26`) | per lap |
| pass curve | calibration per difficulty band | no | this race's episodes | 20 pseudo-episodes (`race-interaction/fit.ts:52`) | per lap, race only |
| wetness | calibration `dryRefMs` (fallback) | last fallback of the dry reference | Kalman per leader lap | filter | per lap, race only |
| rival stop windows | none | no | peers this race | switch at the first peer stop | per lap |
| SC/VSC hazard | track file only | no | conditioning on the active/last SC | none: an observed SC never updates the rate | on leader lap |

Nothing refines per sector or mini-sector except placement (`ff/placement.ts`), time-loss detection (`shared/time-loss/`) and `battle`'s PACE Δ.

### 2.13 What each session kind can teach

Session kind is an input. Practice and qualifying do not teach race pace directly; they teach its contributions.

| Contribution | P | Q | R | Note |
|---|---|---|---|---|
| tyre loss per % wear, wear per compound on the track, convex | yes (long runs) | little (short runs) | yes | today: only the race session's own laps and the calibration set |
| compound offsets | yes | yes (fresh sets, push laps) | yes | the game's `lapDeltaTime` is read in every session |
| fuel effect γ | yes (runs at different fuel) | little | yes | today never fitted |
| track evolution | yes | yes | yes | today none |
| track pace level and AI field order | yes | yes | yes | ZP with driver pace |
| driver push pace | yes | yes | — | via race mode to race pace |
| driver race mode | — | with R | yes | needs Q and R of the same driver |
| driver wear factor k | yes (long runs) | little | yes | today: profiles from linked sessions only |
| driver σ, ρ | yes (long runs, free air) | yes (push laps, different mode) | yes | today: race only, qualifying in the planning view |
| mistakes, big events | yes | yes | yes | today: race only for humans' events |
| retirements, hazard, SC behaviour | — | — | yes | stored game races |
| lane loss, stationary time | if stops are recorded | if stops are recorded | yes | `pit-loss` already counts P and Q stops (`pit-loss/behaviour.ts:14-19`) |
| burn per lap | yes | yes | yes | fuel in tank in every session |
| pass curve, dirty air | — | — | yes | today race only |
| wetness dynamics, forecast accuracy | yes (wet) | yes (wet) | yes (wet) | today race only |

---

## 3. Calibration order

Each step names what must be known first. AI laps first (consistent, about 18 cars per race); human numbers last. "ZP" marks a postponed zero-point decision.

0. **Game inputs, read, not learned**: `usableLife`, `lapDeltaTime`, fuel in tank, `fuelRemainingLaps`, CarDamage %, lane and stationary timers, forecast samples, temperatures, lobby settings (SC setting, AI difficulty, race length), the game pit window, the tyre allocation (TyreSets: visual → actual per track). Needs nothing.
1. **Track geometry and rules** (made outside pitwall or game rules): braking zones, DRS zones, DRS range 1000 ms, DRS from lap 3, points, compound rule. Needs nothing.
2. **TRACK lane loss and in-lap share per condition**: from the lane timer and the car's own laps around the stop. Needs 0.
3. **TRACK base burn per lap; AI DRIVER burn and start margin; formation-lap burn**: from AI fuel in tank (realism off). Needs 0.
4. **TRACK SC/VSC burn factors**. Needs 3.
5. **AI DRIVER stationary time, spread, slow-stop rate; team double-stack wait**. Needs 0.
6. **AI DRIVER wear factor k per actual compound (and per axle)**: measured rate ÷ `70/usableLife`. Needs 0. ZP if a TYRE wear multiplier is added.
7. **TYRE × TRACK SC/VSC wear factors**. Needs 6.
8. **TYRE fresh-set compound offsets**: game `lapDeltaTime` fresh vs fresh as a direct reading; AI paired stints within car and session. Needs 0 and the reference compound (ZP).
9. **Joint dry pace fit on AI laps, car-stint pace profiled out**: TYRE loss per % and convex term, TYRE cold/warm-up laps 1–3, TRACK fuel effect γ, TRACK track evolution, TYRE/TRACK damage coefficients. Needs 3 (fuel), 6 (measured wear), 8. Fuel, wear and evolution are collinear within a stint, so they need stints started at different fuel loads (lap × stint fixed effects across the field), not a per-stint fit.
10. **Temperature contributions (TYRE or TRACK)**. Needs 9. Expected near 0 (r21 §1.6).
11. **Wet terms**: TYRE wetness slopes (slick = 1), inter and wet offsets on a dry track, TRACK/WEATHER wetting and drying rates, ceiling. Needs 9 (dry reference) and wet sessions; inter and wet slopes need slicks and inters (and inters and wets) on track together at two wetness levels (r19 §4: not identifiable yet).
12. **TYRE heat coefficient and drying wear factor**: heat needs frames whose carcass varies, which today means human frames (the AI's carcass sits at Tref); drying needs inter stints on a drying track. Needs 6, 11. Flag: a TYRE coefficient that only human data can teach.
13. **TRACK SC/VSC lap time (additive)**. Needs 9.
14. **TRACK pace level and AI DRIVER base race pace**. Needs 9. ZP (track + driver).
15. **AI DRIVER race mode** (race vs qualifying pace). Needs 14 and Q+R pairs. ZP with 14 if both are free.
16. **AI DRIVER noise**: σ, ρ, mistake rate and size, big-event rate and size, clustering, track term (ZP), battle term. Needs 9 and 11 (the residual's line and common mode), one mistake detector for every car.
17. **AI DRIVER retirement rate (team reliability)** with damage and difficulty inputs. Needs 0.
18. **TRACK lap-1 terms** (grid gap, start loss, T1 shuffle) and AI DRIVER launch. Needs 14.
19. **Interaction**: TRACK pass base per zone, slope, cap, DRS factor and gain per zone, wet factor, min gap, dirty air; AI DRIVER racecraft (attack, defend, difficulty). Needs 14, 16 (a clean advantage) and one advantage definition. ZP (track base + driver racecraft).
20. **TRACK SC/VSC hazard from stored game races**: base rate by lap fraction, lap 1, durations, lobby coefficient, red flags; coupling to the field's incidents. Needs 0; the coupling needs 16, 17. ZP (track base + incident terms).
21. **AI DRIVER strategy behaviour**: stop age vs life, SC/VSC box rules, wet switch lag, start and next compound, cover. Needs 6 (tyre life), 11 (wet switches).
22. **WEATHER forecast accuracy**: timing error, rain-lap correlation, per accuracy mode. Needs 11 (observed wetness).
23. **Human DRIVER profiles, last**: k per compound on the AI's scale (needs 6), base pace and race mode (needs 14, 15; ZP), noise (needs 16's detector), stationary and pit execution (needs 2, 5), burn factor, fuel-mix and saving terms (needs 3), heat style (needs 12), ERS deployment, racecraft (needs 19), strategy behaviour (needs 21).

After each step: the residual monitor checks that the step's residuals show no consistent unexplained pattern before the next step uses the values; a new contribution is added for every profile at once when one does.

---

## 4. Measuring knobs that stay config

> **Not checked (2026-11-20, out of scope of the race-model redesign).** The value checks 23a–c judged the world facts only (142 rows). The measuring knobs below still need their own check: does each make sense, is it read, is it duplicated, does a threshold ever let anything through. To do later.

Value, unit, file. Grouped by file; `config.ts` unless a file is named.

- `degradation/`: outlierSd 2.5 σ; outlierNoiseFactor 10 ×; processNuSdMs 2 ms/lap per lap; minSourceLaps 5 laps; noLapStandInOffsetMs 0 ms; priors ranges ν [0, 1000], sd [1, 1000], α ±5000 (`priors.ts:141,166,185`); fit needs 2 pace laps (`kalman.ts:86`); session-share label 0.5 (`calculator.ts:92`). processAlphaSdMs 20 ms is a knob that hides track evolution; obsSdMs 400 ms is a knob that hides the driver's σ (both should read their owners' values).
- `tyre-model/`: limitPct 70 % (user rule); minGainLaps 3; minAccruedPct 5 %; rateWindowLaps 5 laps; minWearForLossPct 8 %; profile k range [0.2, 3] (`profiles.ts:75`).
- `ff/`: fallbackPaceSdMs 500 ms; priorWetnessSdMs 1500 ms; unknownCompound medium; assumeOwesStop true; forecast-lap midpoint 0.5 lap (`index.ts:646`); placementToleranceMs 1500 ms (test only).
- `weekend-pace/`: minLongRunLaps 8 laps; noPaceStandInOffsetMs 1000 ms.
- `track-wetness/`: measurementNoiseMs 600 ms; dryReferenceLaps 5; initialSdMs 1000 ms; wetSigmas 2 σ; rain weather types (`asof.ts:305`).
- `driver-noise/`: freeAirGapMs 1500 ms; rejoinSkipLaps 2; mistakeSigmas 3 σ; bigEventMs 5000 ms; MAD scale 1.4826 (`shared/stats.ts:40`); trim iterations 20, min clean laps 3, ρ min laps 5 / pairs 2, sigmaLog min sizes 2 (`residuals.ts:76,91,103,122,157`); profile ranges (`profiles.ts:76-80`).
- `incidents/`: timeLossMs 2000 ms; mergeMs 5000 ms; feedLength 50; afterMs 5000 ms; causeWindowMs 10 000 ms; turnSnapM 60 m; markerLaps 2; major-kind booleans. `shared/segment-medians.ts`: MEDIAN_LAPS 5, MEDIAN_MIN_LAPS 3.
- `damage/`: jumpPct 5 %; jumpWindowMs 2000 ms; minEstimateSegments 10.
- `pace-delta/`: windowLaps 3; MIN_LAPS 2 (`index.ts:10`). `lap-classes/`: maxNeutralisedMs 2000 ms. `per-lap-rate/`: window 5 laps; minSamples 2.
- `lap-times/`: eliminatedQ1/Q2 5/5 (should be a GAME lobby input). `crossover/`: line110 1.1 (derivable from tyre terms), minCars 1. `raising-average/`: none.
- `pit-loss/`: priors range [5000, 60 000] ms (`priors.ts:82`); stationary-above-median rule (`loss.ts:65,78`).
- `race-interaction/`: heldSlackMs 20 ms; closeGapMs 3000 ms; aeroDamageMaxPct 10 %; candidateEpisodes 3; lap-1 exclusion; fit numerics RIDGE 1e-6, MAX_ITERATIONS 100, MAX_HALVINGS 40, TOLERANCE 1e-12 (`fit.ts:14-17`); prior ranges (`priors.ts:75-76`); difficultyBands `0-79,80-110` (a key that stands in for a driver effect; goes when racecraft is per driver).
- `race-forecast/constants.ts`: PASS_MARGIN_MS 1 ms; MEDIAN_PASS_HAZARD ln 2; PLAIN_PASS_MIN_ADVANTAGE_MS 1500 ms (a patch; should vanish with a calibrated curve); HELD_EPS_MS 1e-6 (`index.ts:68`).
- `race-monte-carlo/`: RESCORE_SHARE 0.25; triangular stop shape; FRESH_FROM 2³⁰, FIRST_CAPACITY 1024 (`search.ts:25,28`).
- `strategy/`: neighbourMin/MaxLaps 1/3; dpPlansMax 8; n0 40; zDrop 3.2; zTie 2; tieBand 0.05; rescoreTop 5; maxScenarioPolicies 8000; planningMaxScenarioPolicies 6000; round1Share 0.2; trafficGapMs 1000 ms (a knob standing in for dirty air); coverGapMs 3000 ms. `strategy-dp/`: worlds 2; MAX_STOPS 3 (`state.ts:22`).
- `pit-sweep/`: trafficLaps 3; rowsBefore/After 3/8; maxScenarioPolicies 7000. `undercut/`: maxLapsLater 3; maxScenarioPolicies 16 000; TRAFFIC_LAPS 1 (`job.ts:23`). `rejoin/`: ghostLaps 6; orderAround 3. `pit-window/`: windowLeadLaps 2.
- `race-hazard/`: lap-fraction midpoint (n − 0.5)/total (`asof.ts:20`); bin edges 0.25/0.5/0.75/1.0 (track-file format).
- `rain-outlook/`: rainPct 40 %; horizonMin 10 min. `ers/`: attackLevelJ 2.4 MJ. `alarms/`: wearLapsWarning 3 laps.
- `battle/`: minPaceSegments 25; KEPT_LAPS 4, REACH 3 (`battle.ts:38,40`). `gaps/`: neighbourhoodMs 3000 ms; fineLaps 10; windowMs 10 000 ms; windowExitMs 1000 ms; RECENT_CROSSINGS 2.
- `forecast-score/`: horizons 1, 3, 5, 10 laps; minLapsApart/maxLapsApart 1/5; scPlaces 3; repairStationaryMs 6000 ms; scSettleLaps 2; minPredictLap 3; crpsScenarios 200; crpsFirstLap 2; crpsEveryLaps 5.

**Shrinkage weights today, not knobs in the end state** (to be replaced by the confidence of prior and live data): `driver-noise.shrinkLaps` 8 (laps for some values, mistakes for others); `pit-loss.priorWeightStops` 2; `race-interaction.shrinkEpisodes` 20; `ff.compoundOffsetPriorSdMs` 500 ms; `degradation.defaultNuSdMs` 100 ms (also a world fact: spread between stints).

---

## 5. Human/AI branches

Every place the code asks "human or AI", deduplicated. In the fair version the car-driver span only says which profile applies to a frame (C62c), and every coefficient comes from that profile.

| # | Where | What it does | Fair version |
|---|---|---|---|
| 1 | `shared/human-driver.ts:5-7`; `ff/config.ts:55`; `ff/index.ts:226,403`; `packages/domain/src/forecast.ts:32`; DP `strategy-dp/types.ts:25-26`, `shared/strategy-input/dp-input.ts:140` | `StartingPoint.human` flag; unknown driver = AI | no flag: per-car coefficients from the slot's profile; unknown driver → the slot's default profile |
| 2 | `race-forecast/stop.ts:20-26`, `constants.ts:7`; DP `strategy-dp/state.ts:202`; `rejoin/calculator.ts:149,186-193`, `behaviour.ts:25` | human stop costs 500 ms less | `laneLoss_track + stationary_driver` for every car |
| 3 | `tyre-model/model.ts:248-249`; `config.ts:10,12`; `behaviour.ts:13-14,24` | k = human profile k, else 1.3 human / 0.86 AI; AI reads no profile | k from the profile for every car; the AI-team and unknown-human defaults are profile data. Note: `docs/superpowers/plans/2026-11-19-ai-profile.md:276-283` keeps the `human ? 1.3 : 0.86` fallback, still a branch |
| 4 | `degradation/calculator.ts:54-66` (line 62) | the game ν prior uses the AI's k 0.86 for every car, humans too | the same profile k as the wear rate |
| 5 | `tyre-model/model.ts:342-345`; `module.ts:13` | heat basis only for a human on the fitted compound | heat term for every car with a known carcass; the AI's constant carcass makes it 0 by data |
| 6 | `tyre-model/model.ts:583-590` | per-frame recompute only for humans | every car with a known carcass (a cheap no-op for AI) |
| 7 | `tyre-model/model.ts:495,610-615` | `FitBasis.human`: fit invalid when the driver kind changes | key the fit by the profile in force |
| 8 | `tyre-model/profiles.ts:16-36`; `driver-noise/profiles.ts:68-71` | profile samples = human-span laps only | the frames the association names, human or AI (C62c, 1e3bacdc) |
| 9 | `car-bands/behaviour.ts:19-23,31`; `calculator.ts:52-58,78-79` | tyre bands judged for humans only | judge every car; bands per actual compound (the AI C1 surface at 110 °C says the band is wrong, not that the AI should be skipped) |
| 10 | `driver-noise/config.ts:20-46` | parallel `ai*` / `human*` defaults | default profiles as data |
| 11 | `driver-noise/residuals.ts:117` | human laps with a time-loss event leave the σ set; AI laps do not | one rule for every car |
| 12 | `driver-noise/residuals.ts:140-150` | two mistake detectors (AI: free-air > 3σ; human: time-loss events on any pace lap), two bases, two size definitions | one detector, base and size for every car (today an AI's contact or damage rarely counts) |
| 13 | `driver-noise/residuals.ts:224,272-277` | time-loss events computed only where a human model has laps | every car |
| 14 | `driver-noise/asof.ts:77-102,186-189` | human prior = profile else config; AI prior = config with σ = this session's AI-field median; `view.drivers` read only for humans | the slot's profile for every car; session pooling as a property of the hierarchy, not of AI |
| 15 | `driver-noise/asof.ts:85-86` | big-event and retirement priors never from a profile | profile entries for every value |
| 16 | `driver-noise/asof.ts:129` | unknown driver reports the AI model | the slot's default profile |
| 17 | `driver-noise/asof.ts:157-183`; `packages/domain/src/analyses/driver-noise.ts:28`; `ff/index.ts:575,581,582` | AI-field pool; a car (human too) without its own rate takes the AI field's | fallback to the car's own profile prior; drop `aiField` or make it a neutral field pool |
| 18 | `driver-noise/asof.ts:164,197-202` | planning view: AI cars get no session estimates; humans get σ, ρ, big events from qualifying | one rule for all cars |
| 19 | `race-interaction/bands.ts`; `asof.ts:47-50`; `priors.ts:31-36` | one pass curve per AI-difficulty band, applied to every car | track base + attacker − defender coefficients; difficulty an input to AI profiles |
| 20 | `strategy/config.ts:56-61`; `race-monte-carlo/rivals.ts`; `rival-stops/asof.ts`; `ff/config.ts:69-73` | rival behaviour measured on AI, applied to human rivals (no code branch) | coefficients per rival's profile |
| 21 | `forecast-score/tables.ts:19-26`; `job.ts:141-152` | score tables split AI/human | reporting only; key by profile |
| 22 | `weekend-pace/calculator.ts:109,114` | stored-session view passes `aiDifficulty: unknown`, `humanSpans: []` | no effect today, but drops an input a fair AI pace needs |
| 23 | `pit-loss/loss.ts:64-65`; `as-of.ts:71-77` | stationary and loss medians pool AI and human stops (no branch, mixed) | lane loss (track) and stationary (driver) measured separately |

Already fair: `sc-call/behaviour.ts:41-42`, `rival-stops/behaviour.ts:40-41`, `strategy/behaviour.ts:37`, `pit-sweep/behaviour.ts:38`, `undercut/behaviour.ts:37` (identical `ai` and `human` rows); `tyre-model/model.ts:241-246` (`restricted` → unknown is a data rule, C3); `tyre-model/model.ts:548` (a realism-hidden rival borrows our sets: a realism rule, C8, but see §6).

Ours-vs-rival asymmetries (same fairness goal): double stack only for our team (`race-forecast/index.ts:302`); a hidden rival's fuel and burn = our car's (`degradation/stint-fit.ts:42-70`, `ff/index.ts:184-191,381,418`); only our cars follow plans and react through the DP (`race-monte-carlo/scenarios.ts:108,178-194`). Fair: a team fact for any team; a per-car estimate from the rival's profile.

---

## 6. Inconsistencies and suspected bugs

"Verified" = the code was read for this document or by the survey; "suspected" = the effect is inferred, not seen on a recording.

| # | Finding | Where | Status |
|---|---|---|---|
| 1 | A human's game ν prior uses the AI's k (0.86) while its wear rate uses 1.3 or its profile's | `degradation/calculator.ts:62` vs `tyre-model/model.ts:248-249` | verified |
| 2 | Rejoin ghost and ghost lines use the raw loss, not the cost: a human's map ghost sits 500 ms off `rejoin`'s position; the header comment says they match | `rejoin/calculator.ts:144-149,175`; `rejoin-ghost/calculator.ts:1-4,39-44`; `rejoin/ghost-lines.ts:25` | verified |
| 3 | `fromFit` has no sign check: a drying stint's negative ν (−331 ms/lap, r21 §5) becomes a negative loss per %, so the forecast's tyre gets faster with wear | `tyre-model/model.ts:313-317`; `ff/index.ts:564` | code verified, effect suspected |
| 4 | The DP applies no SC/VSC wear or fuel factor; the forecast does: the two simulators disagree after a neutralisation | `strategy-dp/state.ts:164-197` vs `race-forecast/field.ts:385-386` | verified |
| 5 | The DP lap table always has `wet: false`: the cold-tyre wet factor never applies | `strategy-dp/state.ts:169` | verified |
| 6 | The convex term is configured as a slick term and applied to inter and wet too | `ff/lap-model-params.ts:106-108` | verified |
| 7 | SC/VSC stop loss is measured against the car's green reference, so it may hold the SC slowdown of the in- and out-lap; the forecast then slows SC laps by 1.27 and adds `lossMs(sc)` | `pit-loss/loss.ts:40-44`; `lap-model/index.ts:40` | suspected double count |
| 8 | The cold-tyre lap-1 term falls on the out-lap, which the measured pit loss already holds | `ff/config.ts:21`; `lap-model/index.ts:19`; r21 §6 | suspected double count |
| 9 | Measured green losses include double stacks (r12 §5: Mexico 25.9 s, Singapore 32.5 s inflated); the forecast adds 6500 ms on top for our cars | `pit-loss/loss.ts:62-80`; `race-forecast/index.ts:302-307` | suspected |
| 10 | The human's 500 ms saving is subtracted from a loss whose session median already pools human stops | `race-forecast/stop.ts:20`; `pit-loss/as-of.ts:56-68` | suspected (small) |
| 11 | The compound offset fit mixes stints whose α holds fuel (`fuelIncluded`) with fuel-corrected ones; no check | `ff/lap-model-params.ts:31-68`; `degradation/types.ts:34` | code verified, effect suspected |
| 12 | `degradation.alphaOffsetMs` (calibrated offsets) is carried and displayed; the forecast's offsets never read it | `degradation/priors.ts:183-197`; `ff/lap-model-params.ts:15-23` | verified |
| 13 | Pace is a switch at the first green race lap: one noisy lap (σ 500) replaces a long-run or qualifying pace; `weekend-pace` is never α's prior | `ff/index.ts:243-255`; `degradation/kalman.ts:50-56` | verified |
| 14 | Three definitions of the pass "advantage" for one fitted curve; `PLAIN_PASS_MIN_ADVANTAGE_MS` 1500 patches the result | `race-interaction/episodes.ts:325-339,371`; `race-forecast/index.ts:191`; `battle/calculator.ts:84`; `race-forecast/constants.ts:21` | verified |
| 15 | Two wet definitions in passing: the fit uses the follower's compound (inter/wet), the forecast and `battle` use track-wetness's rule | `race-interaction/episodes.ts:379` | verified |
| 16 | Driver profiles are built from values already shrunk to the config default (`drivers: []` in the stored-session view); qualifying sessions add the bare default mistake values; every entry is weighted by free-air laps, not its own n | `packages/engine/src/calc/as-of.ts:192`; `driver-noise/asof.ts:197-202`; `profiles.ts:52-57` | verified |
| 17 | `shrinkLaps` 8 means 8 laps for σ and rates but 8 mistakes for the size values | `driver-noise/asof.ts:105-114` | verified |
| 18 | The human mistake size default 1200 ms is below what the detector can see (≥ 2000 ms per mini-sector) | `driver-noise/config.ts:32`; `incidents/config.ts:6` | verified |
| 19 | `aiRetireRate` 0.001 is below the measured 1.5–2.7 per 1000 laps; per-car shrinkage drives a car's own zero count to ≈ 0 | `driver-noise/config.ts:44`; ai-profile notes 2026-11-19 | verified (by the survey) |
| 20 | `aiBigEventRate` 0.001 cites r12's 0.5 %/car-lap, which counts big events and retirements together | `driver-noise/config.ts:42`; r12 §2 | verified |
| 21 | `obsSdMs` 400 (the filter's lap noise) is not linked to `driver-noise`'s measured σ (200 AI / 450 human) | `degradation/config.ts:14` | verified |
| 22 | The in-lap share of green is used for VSC and SC stops too (deliberate per the comment, but unmeasured) | `ff/index.ts:686-691` | verified |
| 23 | Track-file compound offsets are real-F1 race medians: soft slower than medium at 10 of 17 tracks (Monaco +1095, Miami +647, Australia +466), hard faster at 6 of 17 (Spain −1206, Qatar −1018); game fresh-set softs run 0.3–1.2 s faster (r21 §8, r22 §1.5) | `data/tracks/*.json` `defaults.compoundOffsetsMs` | verified |
| 24 | Hazard tables: lap-1 SC 0.2087 at all 24 tracks, one SC shape, one duration pmf; VSC mode 2 laps while game VSCs last 10–81 s | `data/tracks/*.json` `defaults.hazard`; r19 §5 | verified |
| 25 | Track-file VSC and SC pit losses are fixed ratios 0.55 and 0.45 of green at every track | `data/tracks/*.json` `defaults.pitLossMs`; `~/dev/personal/pitwall-trackdata/trackdata/pit_loss.py:32` | verified |
| 26 | Calibration ν/α and the lap model's offsets are per visual compound: the same C3 is "soft" at one track and "medium" at another; `ACTUAL_OF` is one global map; C0, C6 fall back to C3's loss and have no Tref | `degradation/priors.ts:17`; `tyre-model/model.ts:119`; `types/slick.ts:31-43`; `car-bands/bands.ts:26-38` | verified |
| 27 | `worstOf` compares corners whose sources differ (one measured, three game) | `tyre-model/model.ts:291-299` | verified |
| 28 | The stint fit's basis label says `wear` or `age`, but the regressor is always tyre age | `degradation/stint-fit.ts:136-139` | verified (by the survey) |
| 29 | A realism-hidden rival's fuel is our car's fuel on the same lap (race only) | `degradation/stint-fit.ts:42-70` | verified |
| 30 | Start fuel = `lapsTotal × burn`: no formation lap, no margin; running dry has no consequence | `ff/index.ts:417-421`; `race-forecast/field.ts:386`; `strategy-dp/state.ts:194` | verified |
| 31 | Azerbaijan has no braking zones, so no pass can happen there in the forecast; Azerbaijan and Las Vegas have no DRS zones | `data/tracks/20.json`, `31.json` | verified (by the survey) |
| 32 | The planning view's AI σ prior is the config's 200 (the loop over AI cars runs over `[]`) | `driver-noise/asof.ts:164` | verified (by the survey) |
| 33 | `drsPassFactor` is published twice: as the raw config value and as the fitted `curve.drsFactor` | `race-interaction/asof.ts:74` | verified (by the survey) |
| 34 | The undercut case cap is a literal 3 duplicating `undercut.maxLapsLater` | `undercut/cases.ts:39` | verified (by the survey) |
| 35 | The SC wear and fuel factors multiply the green rate, and the SC pace factor multiplies the fuel and tyre terms of the lap too | `lap-model/index.ts:40-41` | verified (a product where the design wants a sum) |

### 6.1 Contradictions between the surveys, resolved by reading the code

| Topic | Surveys said | Code says |
|---|---|---|
| tracks with compound offsets | 18 of 24 (tyres) vs 17 of 24 (pace, interaction) | **17**; 7 `notReceived`: Belgium, Azerbaijan, Emilia Romagna, Saudi Arabia, China, Las Vegas, Canada |
| soft offset sign | "wrong at 4 tracks" (pace) vs "3 of 4 checked" (tyres) | r21 §8 checked 4 tracks, 3 wrong; across all 17 files soft > medium at 10 |
| slick config lines | convex `slick.ts:37,39`, losses `:41-49` (pace) vs `:14,16`, `:18-26` (tyres) | `:14,16` and `:18-26` |
| `fuelMsPerKg` and the offset fit | `lap-model-params.ts:194`, `:120-157` (pace) vs `:105`, `:31-68` (pit, interaction) | `:105` and `:31-68`; prior `:15-23` |
| forecast wear and fuel step | `field.ts:393-412` (pace), `:372-385` (tyres), `:377-386` (pit) | `race-forecast/field.ts:385-386` |
| alarms config lines | `wearLapsWarning :27`, `warningsBeforePenalty :33` (driver) vs `:6` (tyres) | `alarms/config.ts:6` and `:12` |
| `strategy.maxStops` | listed with `MAX_STOPS` as one limit (pit) vs unused (interaction) | no reader; the DP uses its own `MAX_STOPS` |
| convex size | "≈ 4 s at 80 %" vs "2.25 s at 70 %" | both right (2.5 × 40², 2.5 × 30²) |

### 6.2 Numbers several units read (one owner each in the target)

| Number | Declared | Read by |
|---|---|---|
| `aiWearFactor` 0.86, `humanWearFactor` 1.3 | `tyre-model/config.ts:10,12` | `tyre-model` (rate prior), `degradation` (game ν prior, AI value only) |
| `gammaMsPerKg` 30 | `degradation/config.ts:6` | `degradation` fuel correction (so every reader of corrected laps: `weekend-pace`, `track-wetness`, `driver-noise`), lap model fuel term, stand-in pace |
| `defaultNuMsPerLap` 150 ± 100 | `degradation/config.ts:20,22` | `degradation` prior, calibration refit start, `track-wetness` dry reference (`dry-reference.ts:88`), forecast `degSdMs` fallback |
| `fallbackBurnKgPerLap` 1.8 | `degradation/config.ts:8` | hidden rival fuel, grid start fuel |
| SC/VSC pace, wear, fuel factors | `ff/config.ts:27-37` | forecast (all three), DP (pace only) |
| `minGapMs` 500 | `race-interaction/config.ts:25` | held followers, pit-exit yield, `rejoin` |
| `freeAirGapMs` 1500 | `driver-noise/config.ts:7` | `driver-noise`, `track-wetness` (`asof.ts:281`), `race-interaction` episodes (`episodes.ts:329`) |
| `maxNeutralisedMs` 2000 | `lap-classes/config.ts:9` | pace laps (degradation, pit-loss reference), rate laps (wear, burn, ERS) |
| `pace-delta.windowLaps` 3 | `pace-delta/config.ts:7` | pit-loss reference, damage measured loss |
| `HUMAN_STOP_SAVING_MS` 500 | `race-forecast/constants.ts:7` | forecast, DP, `rejoin`, traffic |
| `closeGapMs` 3000 | `race-interaction/config.ts:49` | undercut rivals, cover range, forecast-score experiments |
| `trafficGapMs` 1000 | `strategy/config.ts:20` | DP, `pit-sweep`, `sc-call` |
| `interOffsetMs` 3500 | `ff/config.ts:17` | lap model, `tyre-model` inter `freshOffsetMs` (`types/inter.ts:31`) |
| `limitPct` 70 | `tyre-model/config.ts:8` | wear prior, laps to limit, DP (no lap past 70 %, `strategy-dp/state.ts:407-408`), `pit-window` |

---

## 7. Dead or unused numbers and unused game data

**Config or computed values with no model reader**

- `ff.placementToleranceMs` 1500: no production reader (tests only).
- `strategy.maxStops` 3: no reader.
- `strategy-input` `coverRule`: hard-coded false (`settings.ts:22`); `coverGapMs` unused while off.
- `race-interaction.dirtyAirMsPerLap`, `heldLossMsPerLap`, `rejoinPushBackMs` (all 0): published, read by no simulator.
- `degradation.alphaOffsetMs.<visual>` (calibration): display only.
- `tyre-model` `freshOffsetMs` and `nuMsPerLap`: computed and published, no reader outside `tyre-model`.
- `stint-analysis` pooled stints per compound (`stint-analysis/pool.ts:37-62`): display only.
- `pit-loss` `stationaryMedianMs`: display only (`apps/ui/src/widgets/pit-loss-table/rows.ts:24`).
- `forecast-score`: its whole output feeds nothing.
- `driver-noise.aiField`: used only as a fallback that in a race never triggers (every in-session car has its own value).
- `per-lap-rate` window and min samples: no tyre user any more (fuel, ERS only).
- `ers.capacityJ`, `deployLimitJ`: display only.
- `coldTyreLap2Ms` 0 and `noLapStandInOffsetMs` 0: present, zero.
- Track file `realLengthM`: read by no pace unit (geometry only).

**Game data recorded or read but used by no computation**

| Field | Where it lands | Could feed |
|---|---|---|
| `pitLaneTimeInLaneInMS` (`PitStopRecord.pitLaneTimeMs`) | `packages/engine/src/recorders/pit-stops.ts:44`; `packages/domain/src/records.ts:89` | TRACK lane loss (§2.6) |
| game pit window `idealLap`, `latestLap`, `rejoinPosition` | `packages/engine/src/step/state-update/session.ts:92-96` | cross-check of pit window and rejoin |
| setup `fuelLoadKg` | `packages/engine/src/step/state-update/own-car.ts:73` | our start fuel |
| `fuelRemainingLaps` | `fuel/calculator.ts:32-33` (display) | burn and margin cross-check |
| `fuelMix` | `fuel/calculator.ts:32-33` (display) | burn and pace per mode |
| ERS store, mode, deploy, harvest | `ers/calculator.ts:59-71`, `battle/calculator.ts:85-96` (display) | pace and pass terms |
| track and air temperature | `packages/domain/src/session.ts:13-16` | tyre, wetness drying, cold tyres |
| CarDamage % (parts, engine wear) | `damage` (display, alarm) | pace, retirement |
| AI difficulty | selects the pass-curve band only | AI driver profiles (pace, noise, retirements, racecraft) |
| lobby `lowFuelMode`, `pitLaneTyreSim` | read into settings (`session.ts:40,46`), unused | fuel and stop terms |
| lobby `pitStopExperience`, `pitAssist`, `pitReleaseAssist`, `ERSAssist` | decoded (`packages/protocol/src/packets/session.ts:53-54,86`), not in the live state | may explain the human 2.5 s vs AI 3.3 s stationary gap |
| lobby tyre-wear setting, equal car performance, surface type, tyre temperature simulation | not in the tyre equation (r22 §3) | wear and heat inputs |
| `lapDeltaTime` fresh vs fresh | read for `freshOffsetMs` only | compound offsets (§2.1) |
| `lifeSpanLaps` | shown only | cross-check of the wear model |
| `blistersPct`, tyre `damagePct` | always 0 / round(wear) (r20 §6) | nothing today |

---

## 8. Gaps

Effects not represented today, with the owner and input they would take. Grouped by quantity; the per-quantity tables in §2 hold the defaults.

| Effect | Owner | Input |
|---|---|---|
| track evolution (rubbering in) | TRACK | laps run / session time |
| temperature on pace, wear, warm-up, drying | TYRE, TRACK | GAME track/air temp |
| damage on pace and repair stops | TYRE/TRACK coefficient per part | GAME CarDamage % |
| fuel effect per track | TRACK | fuel kg |
| driver pace across sessions; race-vs-qualifying per driver | DRIVER | session kind |
| AI difficulty on AI pace, noise, retirements, strategy | DRIVER (AI) | GAME AI difficulty |
| ERS deployment; fuel mix; lift and coast | DRIVER | GAME ERS store/mode, mix; decision |
| standing start, lap-1 loss, T1 shuffle, launch | TRACK × DRIVER | lap 1, grid place |
| fresh-set peak and warm-up laps 2–3 per compound | TYRE | lap on set |
| loss per % by race length (full 74 vs short 48 ms/%, r21 §5) | TYRE | GAME race-length setting |
| inter/wet loss on a drying track (−41 steady vs +124 ms/% drying, r21 §5); wetness separated from wear in the fit | TYRE | wetness trend |
| per actual compound everywhere; per-track allocation (visual → actual) | TYRE; GAME TyreSets | — |
| C0 and C6 (no loss, no Tref, no band) | TYRE | — |
| fuel weight on wear | TYRE | fuel kg |
| driver style split from k: per axle, push level | DRIVER; TYRE front/rear ratio | pace delta |
| heat term on slicks; a carcass forecast | TYRE | carcass |
| drying/wetting on prior rates and wet tyres, projected with the forecast | TYRE (inter, wet) | wetness, forecast samples |
| used-set history (heat cycles) | TYRE | set age |
| neutralised wear in the DP | TYRE × TRACK | SC/VSC |
| start fuel from the game; formation-lap burn; running dry | GAME; TRACK; game rule | fuel in tank |
| driver burn factor | DRIVER | — |
| lane loss from the lane timer; stationary per driver with spread; pit entry/exit execution; slow stops | TRACK; DRIVER | GAME timers |
| in-lap share per condition | TRACK | condition |
| double stack for every team | DRIVER (team) + game constant | teammate entry gap |
| penalty service cost; track-limits penalty chance | TRACK + GAME rule; DRIVER × TRACK | penalty kind; warnings |
| track term on σ and mistakes | TRACK | — |
| mistake clustering, consequences (off track, rejoin) | DRIVER | lap after a mistake |
| battle-dependent mistakes and contacts (r12: 9.2 % near a car vs 2.4 % free) | DRIVER × interaction | following gap |
| damage probability per contact | DRIVER × TRACK | contacts |
| team reliability; engine/gearbox wear | DRIVER (team) | GAME CarDamage wear % |
| SC/VSC hazard from F1 25 data; coupling to incidents, rain, lap 1, difficulty; red flags; in-session update | TRACK; WEATHER; DRIVER rates | lobby, forecast, simulated incidents |
| dirty air, held loss, blue flags, SC restart | TRACK × DRIVER | gap, lapped, restart |
| per-driver racecraft; per-zone pass difficulty; learned cap and wet factor | DRIVER; TRACK | zone, DRS |
| interaction parameter uncertainty in the MC | each owner's posterior | — |
| rival strategy per team and per human; cover reactions; rival double stacks | DRIVER | — |
| forecast accuracy; rain intensity; drainage; rain-lap correlation | WEATHER × TRACK | forecast samples, weather type |
| the game pit window as input | GAME | — |
| earlier sessions of the weekend (`view.basis`) feeding tyre, fuel, noise, pit, interaction | the three-layer refinement | session kind |
| practice feeding driver noise (in-session and in profiles) | DRIVER | practice frames |
| profile entries for big-event rate and size, retirement rate, stationary time | DRIVER | — |
| recency weighting, jump detection, game-version break in every profile and calibration aggregate | every profile | time, game version |
| confidence per value; forecast scoring per quantity, profile and horizon feeding back; residual monitor | model quality | — |
