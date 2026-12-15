# The race model: math and structure (working document, 2026-11-22)

Status: working document, not approved design text. It records the race model's math and structure as the user and Claude settled it from 2026-11-20 to 2026-11-22, while reviewing the draft design `2026-11-20-race-model-profiles-design.md`. That draft is revised after the spike (see the companion `2026-11-22-race-model-review-decisions.md`, "Next steps"); this document is the revision's source for every formula. Where a choice is still open it says so. Updated 2026-11-22 with the spike (research 26) and decisions R3, for revision 2 of the draft. **Updated 2026-11-23 for design revision 3 (decisions R15–R21) and its review (R22–R28):** §3.1 two levels, no level zero points; §3.2 levels for every predicting quantity, only levels move in a run, the heavy tail; §7.5 dry and wet laps; §8.1 uncertainty along the chain; §9.6 age weighting replaces drift; §11 no widening; §12 the draw. **Updated 2026-11-23 for the review of Plan 2 revision 7 (R44–R47):** §3.2 observations subtract every learned value, levels from push sessions, the term's start spread, the full-prediction field reference, basis laps by seat and profile. **Updated 2026-12-07 for the run5 revision** (`2026-12-07-race-model-run5-revision.md`, revision 5, approved by the user 2026-12-07; decisions R82–R88): §2.1 the standing start, the neutralised lap, the noise terms' field part; §2.4 stop time as a level mixture, the lane's own scatter; §3.2 the new and retired entries; §4.2 the new parents and the file layer; §6.1 six zero points; §8.2 the mixture family; §9.4 one observation rule, race mode first; §15 the new numbers.

Read with:
- `2026-11-22-race-model-review-decisions.md`: the review findings, every user decision with its reason, the contract scope, open items.
- `docs/research/23-race-model-inventory.md` (and 23a–c): every number of today's model.
- `docs/research/24-grey-box-literature.md`: the literature behind the methods here.
- `docs/research/25-ai-drivers-ratings-difficulty.md`: the data checks behind the driver, rating and difficulty parts.

## 0. Conventions

- **Units.** Pace offsets (car, driver, AI difficulty, race mode, a compound's fresh offset, β per rating point) are in **% of lap**, fractions of the track's base lap (decision R3-Q1; the spike could not tell ms and % apart on the stored tracks, research 26 §3). Terms that do not scale with the lap (wear loss per %, wetness on the slick's ms scale, fuel per kg, pit loss, stationary time) stay in ms. Formulas below are written additively for reading; a %-offset `x` contributes `x · T` ms; the levels `W`, `E` and the evolution are %-offsets too (their τ in %, research 26 §5).
- **w** is track wetness on the slick's scale: the ms a slick loses at this wetness (research 19, 21). w = 0 is a dry track.
- **Indices.** `s` session, `k` actual tyre compound (C0–C6, inter, wet), `c` car (team), `d` driver (an AI driver or a human), `ℓ` lap.
- **"Parent + deviation".** A value written `x = parent + δ, δ ~ 0 ± τ` is pulled toward its parent by its spread τ (§4).
- **Value ± spread.** Every stored value carries more than value and spread (§9.2).

## 1. What is stored where

> **Renamed** (contract change 3, 2026-11-22): the default human is now **driver defaults**, the root of the driver profiles: parent of every person and of the AI driver population; it holds what every driver shares (pooled, such as stop time) and the human population's values. Where this document says "default human", read driver defaults.


### 1.1 Profile types (four)

| Type | One profile per | Holds |
|---|---|---|
| `track` | track (one profile per track) | base pace `T`, evolution, fuel effect γ, pit-lane loss per condition and in-lap share, the lane's own scatter, stop-time levels, jitter and odds (R87), wear correction per compound, wetting and drying rates, SC and VSC hazard, neutralised lap time and the SC queue (R83), the standing start (R82), the field's lap, wear and burn noise (R84), pass difficulty |
| `car` | team (team id; a default per team) | car pace `C_c`; later car-only values (straight-line speed); mechanical reliability if the game's retirement reasons allow the split (§2.6) |
| `tyre` | actual compound C0–C6, inter, wet | fresh offset, wet slope, wear factor, drying and heat wear terms, loss per % of wear, warm-up, neutralised wear factor (§7) |
| `driver` | AI driver (keyed by the game's driver id), person, plus one default human profile | pace `p_d`, race mode, wear factor, wet value κ, burn factor, stop-level odds (R87), its own start (R82), noise factors against the field (R84) and mistakes, racecraft; for AI drivers also the game's ratings as entries (§5) |

- **One profile per thing, no copies** (decision R5): every track, car, compound and AI driver has exactly one profile; persons get their own. A second profile of one thing would leave `Σ C_c = 0` undefined and the start association blind to it; a new season or patch is relearned; a value learned under another game version is flagged stale (§9.6).
- **Entries** are declared by units for every profile of a type (key, unit, range, declared default with source, family, parent). A key never changes meaning or unit.

### 1.2 Roles and the association

| Role | Profile type | Default (start association) |
|---|---|---|
| the session's track | `track` | the track's default profile |
| each actual compound of the session | `tyre` | the compound's default profile |
| each car slot's car | `car` | the slot's team's car profile |
| each car slot's AI-driven frames | `driver` | the AI driver profile of the game's driver id in that slot |
| each car slot's human-driven frames | `driver` | the person the newest earlier association decision or correction for the same seat (team, race number) named, else **null** (R20, contract change 7) |

- **Null means unassigned.** A null human role reads the default human profile's values. The top bar's `unassigned n` counts null human roles.
- Which of a slot's two driver roles applies at a frame is the car-driver sub-machine's (C17). One engine reader helper resolves it (`driverRoleAt(car, frame)` / `profileFor(role)`); no unit repeats that lookup. Live state is kept per role, not per slot, so a human-to-AI handover never mixes laps.

### 1.3 Stored vs computed

| Stored (profiles, user data) | Computed, never stored in a profile |
|---|---|
| `T_track`, τ_W, τ_S, the round and session τ of each levelled quantity (§3.2; each profile's own, shrunk toward its population's, R61), every entry's value, total and own spread, sensitivities, n_eff or df, block, provenance | weekend effect `W`, session effect `E` (fitted per weekend/session in learning and set aside; estimated live in a run) |
| | refined values in a run (§10) |
| | per-session learning statistics (a cache, rebuilt freely) |

At run time nobody sees parents: the run snapshot stores every value resolved (parent + deviation) with its spread. The parent tree lives only in learning and in the garage panel.

## 2. The formulas

### 2.1 Lap time

For lap `ℓ` of car `c` driven by driver `d` in session `s`:

```
t = T_track + W_weekend + E_session + evo_track(session progress)      session effect (§3)
  + C_c                                                                   car (§5.2)
  + p_d + u_d,s                                                           driver pace (§5), and the driver role's own swing this session (§3.1, R17)
  + δ_diff · (D_s − 90)            on AI-driven frames only               AI difficulty (§5.4)
  + m_d · [race session]                                                  race mode (push → race pace)
  + offset_k(track) + loss_k · wear% + warm_k(set age)                    tyre (§7)
  + (slope_k + κ_d) · w                                                   wetness (§7)
  + γ_track · fuel kg                                                     fuel
  + start term on race laps 1–2 of a standing start, in place of warm-up  track and driver entries (R82)
  + damage term (CarDamage %)                                             game input
  + interaction (traffic, dirty air; §2.8)
  + imperfection ε_d ≥ 0  +  big events                                   driver noise (§2.7)
```

- In the stored form the %-offsets multiply the base lap: `t = T · (1 + W + E + evo + C_c + (p_d + u_d,s) + δ_diff·(D − 90) + m_d + offset_k) + the ms terms` (design §1).
- The difficulty term applies to AI frames because the game applies the difficulty to the AI; that is an input the game gives, not a code path for AI cars (goal "fair").
- `p_d` is push pace (what practice and qualifying teach); `m_d` is the race-mode gap, learned across weekends with both.
- Track evolution between sessions is systematic and lives in `evo_track`; what remains of a session's deviation is random (`E`).
- **The standing start** (R82; run5 revision §2.1): on race laps 1 and 2 of a car that started from a grid slot (a `grid` fact, recorded at lights out, holds the slot), the start term replaces warm-up (`lapFormulaMs` adds it, so every consumer agrees, C43): lap 1 `race-start.lap1Ms + race-start.gridSlopeMs · (slot − 1)` plus the driver role's `race-start.driverMs` (its own start against the field's lap 1 at its slot); lap 2 `race-start.lap2Ms`. The game times lap 1 from lights out for every car, so lap 1 grows with grid slot. A pit-lane starter gets no slope and no `driverMs`. Learned against the full residual (no interaction term); at the simulator switch it replaces the interaction's hold on laps 1–2.
- **A neutralised lap replaces the formula** (R83; run5 revision §2.2): under SC the queue's leader laps at `T_s · race-hazard.scPaceFactor`; a car behind laps at `T_s · race-hazard.scDeltaFactor` until it reaches its slot (`race-hazard.scQueueGapMs` behind the car ahead), then at the queue's pace; under VSC every car laps at `T_s · race-hazard.vscPaceFactor` (`T_s` = `T` at the race's session value, R88). No car, driver, tyre, fuel, evolution, wetness, difficulty, race-mode or damage term acts on a neutralised lap; wear and burn keep `wear-terms.neutralised.*`, `fuel.sc`, `.vsc`. A partly neutralised lap mixes the green formula and the neutralised lap by their time shares. One shared function `neutralisedLapMs` (`packages/analysis/src/shared/neutralised-lap/`) serves the closure, the refined calculators and, at the switch, the simulator (C43).
- **The noise terms' field part** (R84; run5 revision §2.3): a lap's scatter around its prediction is a field entry with the field's levels times a driver entry relative to the field with the driver role's level (pace's pattern): `tyre-pace.fieldLapNoiseMs` × `tyre-pace.driverLapNoiseFactor`, `wear-factors.fieldLapNoise` × `wear-factors.driverLapNoiseFactor`, `fuel.fieldBurnNoise` × `fuel.driverBurnNoiseFactor`. The field entry's measure is the retired key's per-role statistic, pooled over the session's AI roles as the lap-count-weighted mean of the roles' log scatters; the driver factors are fitted in logs, so the AI field's mean log factor is 0 (1×). Racecraft has no field entry (its per-race shift is a dead `levelReads`, run5 revision §6 D11).
- **The wet term until wet values are learned** (R92; simulator switch, A3 a): a slick lap adds `1 · w` (zero point `slick-wet-1`); an inter or wet lap is the **medium's** slick lap values plus `offset_type + slope_type · w`, the offsets (against medium) and the inter and wet slopes from config through one owner (`wetParamsOf`), until the wet estimators exist (E19, E20). `wet-pace.*` (κ_d included) is not read; the inter and wet profiles' other deferred values (wear factors, track corrections, warm-up) are read as points at their declared defaults, never drawn (§12).
- **A simulated lap's scatter** (R91; simulator switch, Q7 a): a simulated green lap = the formula + (ε − E[ε]) (§2.7) + big events + retirement; no Gaussian σ, no lap-to-lap ρ. R84's lap noise stays a fitting and checking value, never drawn per lap.

### 2.2 Wear rate (in logs)

The wear rate is a product, so it is written and learned in logs:

```
wear/lap = 70/usableLife_k × factor_k × track_k × driver_d × (1 + drying_k · wetness lost) × neutralised_k
log wear = log(70/usableLife_k) + log factor_k + log track_k + log driver_d + drying_k · Δw + log neutralised_k + u_wear,s + u_wear,d,s
```

- `70/usableLife_k` is the game's own rate (TyreSets; it already includes track, compound and the race-length setting; research 22).
- `factor_k` (tyre): the AI field's wear against the game's rate, in the model's one measure, the **mean of the four corners**: 0.56–0.69, median about 0.64 (research 26 §2; research 22's 0.86 is the worst corner, decision R3-Q4). `track_k`: the track's correction per compound, parent the track's overall correction, parent 1. `driver_d`: the driver's factor against the AI field (1×).
- Inters also carry the heat term (`heatPerC` per °C of carcass above the reference; research 20).
- The game's wear figure is the mean of the four corners; the model uses that one measure (research 23a, design §1). Between sessions the field factor moves about 6 % (τ 0.059 in logs against an SE of 0.013, research 26 §2): a session effect of wear, learned like `E`.
- **Corner shares** (R90; simulator switch, Q6 a, A19 b): a corner's rate = the mean rate above × the corner's observed share of the set's wear (corner wear / mean wear; 1 before the set has worn). A future set inherits the car's observed shares on the same compound, else the fitted set's, else 1. The set's limit and the stint limit act on the worst corner: laps until max over corners of (mean × share) reaches the limit, one owner for the tyre-life bar, the simulator and the DP. Shares are observations, not entries.

### 2.3 Fuel

Burn per lap: track base burn × driver burn factor (× SC/VSC burn factors, track). Fuel in tank is a game input (CarStatus) every lap; `fuelRemainingLaps` and the setup's fuel load where sent. Start fuel from the game where known.

### 2.4 Pit stop

```
a stop's cost in the race = laneLoss_track(condition) + stationary                     the pit entries
                          + repair_d                 only for a stop whose policy says repair (damage in the model, deferred
                                                     strategy item 27); no forecast stop carries it until then (R41b)
                          + wait                     if the team's other car is still in the box (double stack, R41):
                            wait = max(0, first car's box exit + releaseGap_d − this car's box arrival)
                          + the tyre change through the lap model: fresh offset and loss per % of the new set
                            against the old, warm-up on the out-lap                    tyre entries, never in laneLoss
condition ∈ { green, vsc, sc } (by the in-lap and out-lap, §14); in-lap share_track splits laneLoss at the timing line

stationary = levelMs_i(track) + jitter,   jitter ~ 0 ± levelJitterMs(track)                 a mixture of discrete levels (R87)
level i ∈ {1, 2, 3} (levelMs_1 < levelMs_2 < levelMs_3) drawn with
  log-odds(i against 3) = levelOdds_i(track) + the race's shift (its session level) + driverLevelOdds_i(d),   i = 1, 2
```

- Lane and stationary times are game-stated (LapData `pitLaneTimeInLaneInMS`, `pitStopTimerInMS`), stage 1 of learning (§9.4).
- **Stop time is a mixture of discrete levels** (R87; run5 revision §2.4): the game's routine AI stops fall into three levels (`pit-stop.levelMs.1`, `.2`, `.3`, track entries), each with a small jitter (`pit-stop.levelJitterMs`); the level is drawn by the track's odds (`pit-stop.levelOdds.<i>`, the race's shift its session level, a once-per-race draw) plus the driver role's odds relative to the track's (`pit-stop.driverLevelOdds.<i>`). The level count (3) is a declared structure, like the loss curve's knots, not learned. One model for humans and AI: a person's odds learn that every human stop sits at level 1. `pit-stop.repairMs` and `.releaseGapMs` stay as they are. `StopCost` carries the mixture for the stopping car (the three level times, the car's level probabilities, the jitter) in place of one stationary time ± spread; only `stop-cost` and the closure read it. Supersedes R14's per-profile normal stop time (its intent, the stop time differs by who drives, holds through the odds) and σ_stop (`pit-stop.noiseMs`, R62, R71).
- **The lane loss's own scatter** (R87): the lane loss is net of each stop's measured stationary time, so its scatter is the lane's own: `pit-loss.laneMs.noise` (track; the robust spread of a session's lane losses around their condition's centre, each condition centred on its own and the scatter pooled (user 2026-12-08), as `pit-loss.inLapShare.noise`; estimator `pit-loss.lane-noise`, before the lane-loss estimators, which read it for the Huber cutoff and the variance). A session's few stops are weighted against the prior by spread (§8.3), never by a fixed k. Supersedes R71's cutoff.
- **Lane loss is measured over the stretch, against the field** (decision R10; outside review, 2026-11-22): the stopping car's time from the last mini-sector boundary before pit entry to the first after pit exit, minus the field's median time over the same boundaries in the same lap, minus its stationary time. The earlier measure (in-lap + out-lap − 2 × the laps before, finding 30) subtracted the fresh-tyre gain of each stop's own tyres, which depends on the old set's wear and the new compound: a tyre effect inside a track entry, varying stop by stop. Over the stretch the stopping car's tyres do not enter (old set only over the short approach, new set only after the exit), the field's tyres and fuel average out, and no lap-model value is read. The in-lap share is the stretch's loss before the timing line. New; the pilot validates it on the stored races first. The field's median is scaled by the stopping car's own ratio to the field over its last green laps, and cars that pit in the same lap are left out of the field. Warm-up (§7) is measured and applied only on the out-lap outside the stretch.
- The stop-time levels and their jitter are track entries learned from every routine AI stop (one mixture fit, AI stage on AI frames); human stops do not enter the track fit, a person's odds read the levels in the human stage (R87). (R3-Q3's pooling and R14's per-profile normal stop time are superseded.)
- The condition is judged by the stop's in-lap and out-lap: ≥ 2 s under SC or VSC on either is not green (R3-Q4).
- **Clean data** (R41): the stationary timer counts whatever happens in the box, so stop time and lane loss learn only from routine stops. Left out:
  - a stop where a time penalty was served (the penalties sub-machine's spans);
  - a repair (front wing damage before the stop, none after);
  - a double stack's second car (the team's other car in the box at its arrival).
  - A stop whose damage realism hides counts as routine (R52); a stop with other unknown damage is unclassified and teaches nothing.

  Repair stops teach `pit-stop.repairMs`: the user measured 2.5 s → 7.7 s with a front-wing change. Double stacks teach `pit-stop.releaseGapMs`: F1 25 makes the second car wait.
- **Penalties in the lane teach nothing** (R41a): drive-throughs are rare and leave no stop record; stop-gos are penalty-served stops. Both are left out, so lane loss learns only from routine stops.
- The track file's lane-loss defaults: `defaults.pitLaneLossMs.{green,vsc,sc}` (R86), the real total less the real stationary median of the same stops (for VSC and SC the green lane loss: against a neutralised field the game reads about as green, user decision 2026-12-08); `pit-loss.laneMs.*`'s declared `field` points at it, its declared spread about ± 1 s. A filed track's lane loss and in-lap share are pulled toward its file value through the file layer (R85, §4.2).

### 2.5 Wetness dynamics

```
w(ℓ+1) = w(ℓ) + wetting_weather×track · rain + drying_track(temperature) + forecast error
```

Wetting and drying rates are track entries (with weather inputs); the forecast error is a weather entry. Live, `w` comes from the track-wetness unit; ahead, from the weather paths (one path per simulated race).

### 2.6 Hazards and retirements

- Rates are written as log-rates (parent + deviation) and learned as counts over exposure (§8.2).
- SC and VSC hazard: track only (per lap fraction, lap 1, durations, lobby coefficient). Drivers act through their own simulated incidents.
- Retirements: per driver; with the car profile now present, mechanical failures could move to the car where the game states a reason (RTMT event reasons). Open, see the decisions record.

### 2.7 Driver noise and mistakes

- One mistake detector for every car: per mini-sector, time lost against the driver's own best repeatable reference (a low percentile of state-corrected times), classified by events into own mistake, contact, traffic, neutralised. A calculator in `packages/analysis` (starting from `shared/time-loss/`).
- **Small mistakes:** `t = best possible lap in this state + ε, ε ≥ 0` from a one-sided distribution per driver (family open: gamma, log-normal or empirical).
- **Big mistakes:** a classified event or a loss over 5 s (a measuring knob): a chance per lap (count over exposure) and a size distribution per driver; lasting damage continues as the damage term.
- Mistakes stay out of the Gaussian noise that pace and wear are fitted under (research 24: asymmetric driver errors bias slopes).
- Later: the awareness rating as the parent of an AI driver's incident rate (§5.5).
- **Centred in the simulator** (R91): the lap terms predict the mean lap, so a simulated lap adds `ε − E[ε]`, `E[ε]` the family's mean at the driver role's scale and shape: the mean simulated green lap equals the formula, no lap is faster than the formula − `E[ε]`.

### 2.8 Interaction

Pass chance and dirty air: track pass difficulty + driver racecraft (AI field average racecraft = 0). Later: the racecraft rating as parent of an AI driver's racecraft (§5.5).

## 3. Levels of the session effect

```
S_s = T_track + W_round + E_session          (+ evo_track for the systematic part; a round is defined by its names, R12)
W ~ 0 ± τ_W       what a weekend's sessions share: lobby, settings, temperature range
E ~ 0 ± τ_S       what one session adds: rubber, the day's temperature, wind
```

- **Stored:** `T_track` (track profile), τ_W and τ_S per track, each shrunk toward the global value (R61; with few rounds a track sits at the global value).
- **The three layers of live refinement are these levels:** run snapshot's profile → `T`; the weekend's earlier sessions (`view.basis`) → `W`; this session's laps → `E`.
- **Shrinkage across levels.** Practice measured `x` above `T` with measurement spread `m`:
  ```
  W ≈ x · τ_W² / (τ_W² + τ_S² + m²)
  next session's prior: T + W ± √(τ_S² + var(W)),  var(W) = 1 / (1/τ_W² + 1/(τ_S² + m²))
  ```
  Worked example with the measured spreads (research 26 §5; a 100 s lap): τ_W 210 ms, τ_S 440 ms, practice +600 ± 50 → `W` ≈ +110 ms, var(W) ≈ 190² ms²; the race prior's field level moves to `T` + 110 and narrows only from ± 488 to ± 479 ms (± 498 to ± 490 with `T` ± 100). **For the field, practice barely moves the race** (third outside review, 2026-11-22); what an earlier session carries into the race is mainly each driver's and car's weekend level (§3.1).
- **Learning τ_S and τ_W:** τ_S first, from the spread of push sessions within a round (after evolution; `T`, `δ_diff` and `W` cancel there; driven sessions only, one per kind per round, the most substantial, so restarts do not pull it down; pairs whose difficulties differ skipped); then `T`, τ_W and `δ_diff` from the rounds' levels, with τ_S fixed, in two steps (R51, R53): `δ_diff` and τ_W first, age-weighted, from what `T` cancels in (one track's rounds at different difficulties, `W` integrated out with the τ_W this step learns; AI laps only, R54); then `T` per track, unweighted, with `δ_diff` and τ_W fixed. τ_W is per track, pulled toward the global value (R61; supersedes R53's one global value). Boundary-avoiding estimator (§4.3). Measured on the stored weekends after the difficulty term: τ_W 0.21 % [0.06, 0.50], τ_S 0.44 % [0.29, 0.66], P(τ_W > τ_S) 0.18 (research 26 §5); kept and learned (decision R3-Q2): a small τ_W makes `W` ≈ 0.
- **Double counting** (decisions R6, R11, R12): a **round** is the race and the sessions it names (its confirmed basis, and its qualifying's), whatever their game weekend ids; a session nobody names is a round of one. Learning skips the sessions of an open round (open until its race is stored complete), and the basis feeds the model only with the round's own sessions (as `W` and the weekend levels). A session learned while it belonged to no round and named later counts, for each value learned from it, as history, not as that round's evidence. No value is relearned at session start. Wherever this document says weekend, it means the round.
- **Planning before the weekend:** the session effect is `T` ± √(SE_T² + τ_W² + τ_S²), so the planning forecast is honestly wide.

### 3.1 Session levels per driver role (revision 3, R17)

`W` and `E` are what every car shares (the round and session levels of `T`). Each **driver role** (a driver in its car) also moves between sessions by its own amount, relative to the field:

```
v_d,s = v_d + u_d,w + u_d,s,   u_d,w ~ 0 ± τ_d,W,   u_d,s ~ 0 ± τ_d,S       each profile's own τ pair per value kind, shrunk toward its population's (R61)
```

| Value | `τ_d,S` measured | Source |
|---|---|---|
| AI driver role's pace (driver in its car) | ≈ 0.40 % | research 26 §2, §3 |
| the AI field's wear factor (per compound) | ≈ 6 % (0.059 in logs) | research 26 §2 |
| a driver role's wear factor | unmeasured (persistent effect ≈ 2.4 %) | research 26 §2 |
| stationary time | ≈ 9 ms: negligible | research 26 §2 |

- **No car level, no split, no level zero points** (revision 3; user: "a typical split is a fallacy since we're learning what typical means"). A driver role's day is that role's: research 26 §3's 0.16 % shared between AI teammates stays inside each role's level. A teammate's slow car day does not move the other car's forecast; its own laps show it. The car's value `C_c` keeps its value zero point `Σ C_c = 0` (§6.1); it has a between-profile spread, no session level of its own.
- **Estimation:** the value's own estimator, pooled-sessions family (§8.2): per session the role's own estimate (relative to the field) ± its within-session SE, then `v` and `τ_d,S` (grid posterior, §4.3), **heavy-tailed**: the session effect is Student-t, so a bad day mostly widens the spread and barely moves the value (user, R17). The spread of `v` counts sessions, not laps; old sessions weigh less by age (§9.6).
- **Live:** `u_d,s` is the role's third layer (§10), prior 0 ± `τ_d,S`, refined by this session's own laps.
- **Prediction of a new session:** `v ± √(SE_v² + τ_d,W² + τ_d,S²)`.
- **Weekend levels:** measured τ_d,W ≈ 0.17–0.26 % for AI drivers (research 26 §7, check 7); within a round they mix the driver's form, the driver-by-track fit and the per-driver difficulty deviation, which five or six rounds cannot separate (a data gap).
- **Worked example (one AI driver, a 100 s lap):** τ_d,W 0.22 %, τ_d,S ≈ 0.33 %, qualifying shows +0.50 % ± 0.15 % → `u_d,w` ≈ +0.13 %; the race prior shifts by +0.13 % and narrows from ± 0.40 % to ± 0.38 %.

### 3.2 Which entries have levels, and what moves in a run (R30, R32, R34; supersedes R24)

**The three-kind rule** (R34). Every entry is exactly one of:
1. **a term with its own level**: the field's level (on a track, tyre or field entry) or a driver role's level (on a driver entry; the driver in its car), each with a round and a session spread (R32), Student-t (below), the spread learned by the entry's estimator (near 0 if the term does not swing). A term is what one formula adds for one input; inputs that move together in every session form one term (fuel and evolution, both with the lap number all race: one block, one level, R36). A race whose evolution differs from the learned one moves that term's level and does not drift all race;
2. **a value inside a kind-1 term**: a constant of that term whose session data the term's level already holds. No level, not refined;
3. **a model spread (a τ), a game statement or what a game statement fixes** (`tyre-pace.*`, `ratings.*`, `driver-pace.ratingGuess`), or a learned correction of a committed file's statements (`<key>.fileCorrection`, R85): no level, not refined. A measured shape or spread of the world (a stop's jitter, a lane's scatter, a duration, the mistake distribution's shape) is kind 1 since R62: with few events per session its levels stay at the population's τ (R61).

**In a run only kind-1 levels move** (the basis the round levels, this session the session levels); a refined value is its learned value plus its levels. Values change only by learning. A session's data is counted once, and a teammate's slow day does not move the other car's forecast (R17).

| Entry (key) | Kind | Level |
|---|---|---|
| `session-levels.base` (T) | 1 | field (`W`, `E`) |
| `driver-pace.offset` | 1 | driver role |
| `track-evolution.evolution` (with γ: the block's lap slope) | 1 | field |
| `tyre-warmup.lap1`, `.lap2` | 1 | field, per compound |
| `wear-factors.trackCorrection.<compound>` | 1 | field (the field's wear level) |
| `wear-factors.driver` | 1 | driver role |
| `fuel.base` | 1 | field |
| `fuel.burnFactor` | 1 | driver role |
| `pit-loss.laneMs.green`, `.vsc`, `.sc` | 1 | field |
| `pit-loss.laneMs.noise` (R87) | 1 | field |
| `pit-stop.levelMs.<i>` (i = 1, 2, 3), `pit-stop.levelJitterMs` (R87) | 1 | field |
| `pit-stop.levelOdds.<i>` (i = 1, 2; R87) | 1 | field (the race's shift: a once-per-race draw; the two odds levels refined jointly, §8.2) |
| `pit-stop.driverLevelOdds.<i>` (i = 1, 2; R87) | 1 | driver role (refined jointly, §8.2) |
| `race-start.lap1Ms`, `race-start.lap2Ms` (R82) | 1 | field |
| `race-start.driverMs` (R82) | 1 | driver role (one event per race, its levels at the population's τ, R61, R62) |
| `race-hazard.scPaceFactor`, `.scDeltaFactor`, `.scQueueGapMs`, `.vscPaceFactor` (R83) | 1 | field |
| `tyre-pace.fieldLapNoiseMs`, `wear-factors.fieldLapNoise`, `fuel.fieldBurnNoise` (R84) | 1 | field |
| `tyre-pace.driverLapNoiseFactor`, `wear-factors.driverLapNoiseFactor`, `fuel.driverBurnNoiseFactor` (R84) | 1 | driver role (against the field) |
| `race-hazard.sc`, `.vsc` | 1 | field (overdispersion: a race's rate around the track's; the level Student-t on the log-rate, R43) |
| `race-interaction.passDifficulty` | 1 | field |
| `race-interaction.racecraft` | 1 | driver role |
| `incident-rates.retirement`, `.bigMistake`, `.bigMistakeSize` | 1 | driver role |
| `imperfection.scale` | 1 | driver role |
| `track-evolution.fuelEffect` (γ) | 2 | in the evolution term's level (one block, R36) |
| `race-start.gridSlopeMs` (R82) | 2 | in `race-start.lap1Ms`'s term |
| `car-pace.offset` | 2 | in the driver role's pace level |
| `driver-pace.raceMode`, `driver-pace.difficultySlope` | 2 | in the driver role's pace level |
| `session-levels.difficultySlope` (population) | 2 | in the levels it feeds |
| `wear-factors.tyre`, `wear-factors.trackCorrection` (overall) | 2 | in the field's wear level per compound |
| `pit-stop.repairMs`, `pit-stop.releaseGapMs`, `imperfection.shape` | 1 | driver role (R62: few events per session keep the levels' τs at the population's, R61) |
| `pit-loss.inLapShare`, `race-hazard.scLaps`, `.vscLaps` (durations), `fuel.sc`, `fuel.vsc`, `wear-terms.neutralised.sc`, `.vsc` | 1 | field (R62) |
| `tyre-pace.lossScale` (Q10 B, 2026-11-24, amends R80) | 1 | field: its session level is the race-to-race spread (research 27: τ about 0.13–0.18) |
| the learned noise and spread entries (R62's pattern: `pit-loss.inLapShare.noise`, `race-hazard.scLaps.noise`, `.vscLaps.noise`, `fuel.base.noise`, `.sc.noise`, `.vsc.noise`, Q4 A and its precedents) | 1 | as their value (R62) |
| `tyre-pace.freshOffset.spread`, `tyre-pace.lossCurve.spread` (Q9 A) | 3 | – |
| `<key>.fileCorrection`, `<key>.fileTauBetween` of each file-defaulted entry (`pit-loss.laneMs.green`, `.vsc`, `.sc`, `pit-loss.inLapShare`; R85) | 3 | – |
| `tyre-pace.freshOffset`, `tyre-pace.lossCurve.<knot>`, `tyre-pace.lossPerPct` (retired by the simulator switch, Task G: R80's curve and scale replace it), `ratings.*`, every τ (a level's τ is a learned value of each profile, its parent its population's, R61) | 3 | – |
| `wet-pace.*`, `track-wetness.*`, `wear-terms.dryingPerS`, `.heatPerC` | deferred (R31; never move, in learning or in a run, R57; also every value of `tyre:7`, `tyre:8` and `trackCorrection.7`, `.8`) | – |

**Retired** (run5 revision §2.5; with their generated τ keys): `pit-stop.stopMs`, `pit-stop.noiseMs` (R87: the stop mixture, the lane's own scatter), `tyre-pace.lapNoiseMs`, `wear-factors.lapNoise`, `fuel.burnFactor.noise` (R84: a field entry and a driver entry each). `fuel.base.noise` stays: a different measure (laps around the session's overall mean, driver levels included).

- **A term's starting point in a run** (R35; DU3): its learned value with its **total** spread, which carries every kind-2 value inside the term through the chain covariance (§8.1: for a driver role's pace, the car offset, race mode, the difficulty and rating terms), widened by the term's round and session spread. So a wide value anywhere inside a term widens the start, and the race's own data moves the term's session value almost all the way to what it shows:
  - lane loss on its ±4 s default: the first stop;
  - a new team's car (My Team, 41) on its default: its drivers' first laps;
  - a person in their first sessions, on driver defaults: their own first laps.

  **The term's spread** (R45): "total" means the whole term's: the variance of the sum of the kind-1 value and every kind-2 value inside it for this car and session (the car driven now, race mode only in a race, the difficulty and rating terms at this lobby), from the chain covariance over those values. A value's own stored total lacks what it was not learned against (a person learned in another car, race mode learned after the driver value), so it is not enough. Each kind-2 entry names its term (the table's "Level" column).

  The stored values keep their numbers until the next learning run; only the term's session value follows the race ("only levels move"). The Monte Carlo draws from the same start (§12).
- **Spreads count sessions everywhere,** so no value looks lap-precise.
- **Few cars on a compound** (R28): the field's wear level and those roles' levels separate only by their priors; their sum is measured. Accepted.
- **Basis laps by seat and profile** (R47): a basis session's frames count for a driver role only where that session's own final association names the profile this role has now, frame by frame; car and field terms match by seat (C62).
- **Each level from its isolating measurement** (R38, replaces R36's joint update; DW2). Every kind-1 level has its own estimator, which observes it on the data that isolates it, in chain order. The levels read each other's session values, so the chain's sensitivities (§8.1) carry their correlation into the Monte Carlo. No joint update across estimators is needed, and none exists (C43, design §8). For pace:
  - **the field's `E`** is observed on laps outside warm-up windows;
  - **warm-up** on a set's laps 1–2 and on out-laps, against `E` from the other laps;
  - **a driver role's level** against the field (`E` is the field's mean, so the two separate);
  - **evolution with fuel** is one term already;
  - **the standing start** (R82) on race laps 1–2, against the car's full learned prediction (R46) plus the race's own `E` and the driver role's `u_d,s` at their session values (R88), so neither day lands in the start term: the race's mean residual (after the slope) observes `lap1Ms`/`lap2Ms`, each car's deviation from it `driverMs`.
  - **"The same laps" in every session kind** (R42; DY3; R46): a lap is first taken as its residual against its car's learned prediction (fuel load, compound, set age and wear, evolution by session progress). In the field reference each **other** car's lap is its residual against its **full** learned prediction (also car, driver, difficulty, race mode), so only their levels remain (R46); in learning's AI stage the reference holds AI-driven laps only, in the human stage and in a run every car's. A car with no learned values in the view (a basis session's driver no role of this session names) is left out of the reference; in learning, the other cars' terms the estimator is itself estimating (E7's car offsets, E11's driver offsets) are held at their prior, a bias of about 1/19 accepted (R49). Session progress is the field's mean completed laps at the lap's start, in a race the lap number; evolution is linear in it (R48). The field reference for a driver's clean lap is the other cars' clean laps that started within a race-clock window around it (a measuring knob, a few minutes). So practice programmes and qualifying runs compare fairly. In a race this is in effect the same lap. A window with few other laps gives a wider observation; a lap with no other clean lap in its window gives none.
  - **Why every car's laps are safe in a run** (user, 2026-11-23): `E` and the field reference use the same laps, each as its full residual, so a car whose learned value is off (a person on driver defaults) shifts `E` by its error / n and every other car's level by about −error / n; the two cancel in each other car's forecast, and the error stays in that car's own level. Only the different priors of `E` and the driver levels leave a remainder, under 0.01 % of a lap.
  - **Direction, so no two levels read each other** (R40; DX1): a driver role's level is measured against that field reference (leave-one-out: the other cars; with about 19 of them their own levels average out and widen the observation slightly), so it reads no level. The field's `E` is measured from the field's laps outside warm-up windows with every car's **learned** values fixed (from the run snapshot), so it reads no driver level. Warm-up reads `E`'s session value; `E` reads nothing of warm-up, because it leaves the warm-up laps out. A level reads only levels earlier in this order (`E` → warm-up), never one later, so the refined calculators form no cycle. **Learned values are not levels** (R44): an observation subtracts every learned value, also of an estimator later in the chain (race mode, warm-up, `δ_diff`): in a run from the snapshot, in learning from the stage before. Driver levels, like `E`, use laps outside warm-up windows. **Race mode first** (R88; replaces "`E` and the driver levels learn from push sessions only"): every session, races included, observes its own `E` and driver levels; in each stage `driver-pace.race-mode` (it reads push-session levels only) runs before any race's session value of `session-levels` or `driver-pace` is formed, and every race observation subtracts that stage's learned race mode (in a run: the snapshot's). A race's `E` and driver levels are then push-equivalent in learning and in a run alike, and every term measured against them (R82, R83, R84, R87) sees race mode once (§9.4).

  Early in a race a level whose window has no laps yet stays at its prior; on laps 1–2 warm-up is measured against `E`'s prior, which is wide. Strategy candidates are compared through the Monte Carlo; the DP alone uses point values.
- **Wear within a stint** (R36, R80): the wear part of a lap time is `lossScale_{compound, rl} × curve_compound(wear %)`. The curve is the game's `lapDeltaTime` stated loss against wear %, a piecewise-linear table per compound (knots 0, 3, 6, 9, 12, 15, 20, 30 %, the last slope beyond 30 % (Q7 A); E3, a game statement, kind 3, with a learned spread between sessions, Q9 A); wear % is telemetry, so the wear levels are measured from wear data. `lossScale` (R80; kind 1 by Q10 B, 2026-11-24: its session level holds the race-to-race spread, with a learned lap noise, the field's `tyre-pace.fieldLapNoiseMs` × the driver role's `tyre-pace.driverLapNoiseFactor` (R84); per compound pulled toward the tyre population's, R61, one value per race-length setting, R68) is learned from lap times across cars on different set ages in the same laps, which cancels evolution and fuel (R38; research 27: about 1.3 in full races). The only other lap-time slope learned is the evolution term's.
- **A new entry** declares its kind with the entry (the catalogue's `levels` and `refined` follow from it).

**The heavy tail, one convention everywhere** (R25; DR3, DT4): a session effect (each level) is Student-t with **ν degrees of freedom**. ν is a hyperparameter of the learning pipeline like the half-lives (default 4), the same in learning, refinement and the Monte Carlo, and **recorded with every learned value** (its provenance, so in the run snapshot). Refinement and the draw use each τ's own recorded ν, never a current setting, so changing ν changes no stored spread's meaning. A value learned under other pipeline hyperparameters (ν, half-lives) is flagged stale.
- The stored τ is the t's **scale**; the predictive standard deviation is `τ · √(ν / (ν − 2))`.
- Learning fits it as a scale mixture of normals.
- Refinement updates a level under the t prior by the scale-mixture fixed point (three iterations of the closed-form normal update, each session's weight `(ν + 1) / (ν + r²)` with `r` its standardised deviation). A genuinely bad day in this session's own laps is followed quickly, and an outlying basis session is down-weighted.
- The Monte Carlo draws each level from the t.
- **Count entries** (rates: SC and VSC, retirements, big mistakes) follow the same convention (R43): the level is Student-t on the log-rate; its update against Poisson counts is a one-dimensional numeric integration, since a t prior is not conjugate.

## 4. Parents and pooling

### 4.1 The rule

Every coefficient is its parent plus a deviation. Each estimator fits its value with one penalty `(δ/τ)²` per deviation toward its parent (the chain of independent estimators, §8, §9.4; a block fits its values together). Multiplicative parts (wear, rates) do this in logs, so a deviation reads "x % above or below its parent".

### 4.2 The parent tree

> **Parents** (contract change 4, 2026-11-22): a value's parent is declared by its estimator, per kind of profile, and checked by C86's "no data → parent" property; the table below is the specification Plan 2's estimators implement. The profile tree only says which profiles exist and where shared values live ("above/below").

The "population's" parents and "the τ across all things of its kind" are entries of the type's **population profile** (track, car, tyre, AI driver; the default human for humans; contract change 2, 2026-11-22). The car population's mean is fixed by `Σ C_c = 0`, so it holds only spreads.
For drivers the tree is `driver defaults` → persons and `driver defaults` → AI driver population → AI drivers (contract change 3): "the default human's" below reads driver defaults', and the AI driver population's own parent is driver defaults.

| Coefficient | Parent | Root |
|---|---|---|
| slick entry of C0…C6 | the slick family value | declared default |
| inter, wet entries | — | declared default (thin data) |
| track's wear correction per compound | track's overall correction | 1× (AI field average) |
| AI driver pace `p_d` | its declared default `β_guess · (rating.pace_d − r_ref)` (R60) | — (`β_guess` declared, never learned) |
| AI driver missing from the ratings file | the AI population's mean (as if rated `r_ref`), τ widened by the ratings' spread × `β_guess` | — |
| a person's push pace `p_d` | the human default (driver defaults) | declared default |
| driver wear factor (AI driver) | the AI driver population's | 1× |
| driver wear factor (human) | the default human's | 1× |
| driver wet value κ (human) | the default human's κ | 0 |
| driver wet value κ (AI driver) | the AI population's κ | 0 |
| per-AI-driver difficulty deviation | global slope `δ_diff` | — |
| race mode `m_d` | AI: the AI population's race mode; human: the default human's | 0 |
| burn factor | AI: the AI population's; human: the default human's | 1× |
| noise and small mistakes (imperfection), big-mistake rate | AI: the AI population's; human: the default human's | declared default |
| racecraft | AI: the AI population's (later the racecraft rating, §5.5); human: the default human's | 0 (the field) |
| stop-time levels and jitter `pit-stop.levelMs.<i>`, `.levelJitterMs`; the track's stop-level odds `pit-stop.levelOdds.<i>` (R87; supersedes R14's per-profile stop time) | the track population's | declared default (levels 2500, 2900, 3330 ± 300; jitter 20 ± 20; odds −1.58, −1.33 ± 1) |
| a driver role's stop-level odds `pit-stop.driverLevelOdds.<i>` (R87; the stop time differs by who drives through them, R14's intent) | AI: zero point `ai-stop-odds-<i>-0` (the AI field's odds are the track's); a person: driver defaults' | 0 |
| the lane's own scatter `pit-loss.laneMs.noise` (R87) | the track population's | declared default |
| race laps 1–2's extra time `race-start.lap1Ms`, `.lap2Ms` (R82) | the track population's | declared default |
| lap 1's grid slope `race-start.gridSlopeMs` (R82; on the track population) | 0 | – |
| a driver role's own start `race-start.driverMs` (R82) | AI: zero point `ai-start-0` (the AI field's start is 0); a person: driver defaults' | 0 |
| SC and VSC pace and the SC queue `race-hazard.scPaceFactor`, `.scDeltaFactor`, `.scQueueGapMs`, `.vscPaceFactor` (R83) | the track population's | declared default |
| the field's noise `tyre-pace.fieldLapNoiseMs`, `wear-factors.fieldLapNoise`, `fuel.fieldBurnNoise` (R84) | the track population's | declared default |
| a driver role's noise against the field `tyre-pace.driverLapNoiseFactor`, `wear-factors.driverLapNoiseFactor`, `fuel.driverBurnNoiseFactor` (R84) | AI: zero points `ai-lap-noise-1`, `ai-wear-noise-1`, `ai-burn-noise-1`; a person: driver defaults' | 1× |
| a filed track's lane loss `pit-loss.laneMs.green`, `.vsc`, `.sc` and in-lap share `pit-loss.inLapShare` (the file layer, R85) | its track file's value × `<key>.fileCorrection` ± `<key>.fileTauBetween` (both on the track population) | `fileCorrection`: 1× (`inLapShare`: 0, `logOdds`) |
| the same entries on a track without a file value | the track population's, ± `<key>.tauBetween` | declared default |
| each profile's round and session level spreads (every kind-1 entry; R61) | its population's τ: an AI driver's the AI population's, a person's driver defaults', a track's, car's or compound's its type's population's (the field's τ_W and τ_S: the global value) | weak prior; the spread of log τ between profiles learned |
| each τ (between-thing spread) | the τ across all things of its kind | weak prior (§4.3) |
| the default human's values | learned from **all** human frames: the human population | declared default |

**The file layer** (R85; run5 revision §3): for an entry whose declared default comes per track from the track file (today `pit-loss.laneMs.green`, `.vsc`, `.sc`, `pit-loss.inLapShare`), the track population holds `<key>.fileCorrection` (kind 3: a learned correction of a committed file's statements; `factor`, parent 1×, declared 1 ± 0.375; for `inLapShare` `logOdds`, parent 0, declared 0 ± 1.5; supervisor ruling 2026-12-10: catalogue minimum range / 4) and `<key>.fileTauBetween` (the spread of filed tracks around their corrected file value; declared as the entry's `tauBetween` default). The track's file value is a per-track statement, like a rating; a filed track's own value is its races, pulled toward `file value × fileCorrection ± fileTauBetween`. `<key>.tauBetween` keeps its meaning: the spread of tracks without a file value around the population's value, their parent. The population's value learns from every track's races (filed ones included); with every committed track file holding pit defaults it serves a track id without a valid file (`view.track` `notApplicable`, C62b). A value pulled toward a file value records that file value's fingerprint in its provenance (C62a), so regenerated track files mark it stale. The from-neutral check keeps the file value and starts `fileCorrection` at its neutral 1× (0). Open, for the simulator-switch session: the same layer for AI pace (a learned `β` correcting the rating guess, R60).

### 4.3 Pooling math

- **Shrinkage of a thing with own estimate `y ± se` toward parent `μ` with spread τ:**
  ```
  value = (y/se² + μ/τ²) / (1/se² + 1/τ²),   spread = 1 / √(1/se² + 1/τ²)
  ```
  Example: C0's loss per % = 30 ± 20 ms, slick parent 18 ± 3, τ 5 → 18.7 ± 4.9.
- **Extreme things** (very fast or very slow humans) are over-shrunk by plain pooling: a profile's deviation from its parent is Student-t with the pipeline's ν (a scale mixture, as the levels, §3.2), so a profile its own data puts far from the parent escapes the pull (R65, user 2026-11-23; replaces the fixed "limited translation" cap of about 0.8, Efron–Morris, research 24).
- **Three spreads, three uses** (research 24): `σ²/n` how well a session knows itself; the posterior spread for a known thing; `τ² + SE(μ)²` for predicting a new session. A spread is labelled parameter or predictive.
- **τ with few groups:** never DerSimonian–Laird (biased, often 0 with few groups). A one-dimensional grid posterior over τ with the closed-form normal–normal likelihood (cost O(k × grid)), or Chung-penalised REML; the prior on τ per kind a log-normal fitted offline across all things of that kind (for example all 17 tracks). Many laps do not make τ precise; only more sessions do.
- **A τ is a value like any other** (R61, user 2026-11-23): each profile's round and session τ of a kind-1 entry is shrunk toward its population's τ on the log scale, the spread of log τ between profiles learned (weak prior), exactly as a value toward its parent. With thin data a profile's τ is its population's; with a season of sessions its own takes over. No thin-data rule decides this.
- **Small samples:** the predictive is Student-t (counts: negative binomial), degrees of freedom tied to sessions, not laps.

## 5. Drivers, cars and ratings

### 5.1 The game's ratings are entries

- AI driver profiles carry `rating.pace` (and `rating.awareness`, `rating.racecraft`, `rating.experience`): **game-stated declared defaults**, never learned, overridable.
- Source: a committed ratings file per game version (EA's published table; for the recordings so far the 2025-season table dated 2026-05-20). Updated by hand when a patch changes them; an unknown game version falls back to the newest file, shown amber (decision Q6 A). The UDP header carries the game version.
- Humans have no game rating: their `rating.*` entries are `unknown` (C3). The panel may show a human's equivalent rating `r_ref + p_h / β_guess` (computed, not stored).

### 5.2 Separating the driver from the car

> **Keys** (Plan 1 F8, 2026-11-22): entry names in this document are descriptive; the binding keys (`<owner unit>.<name>[.<qualifier>]`) are listed in `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` once F8 has written it, and in Plan 1's F8 table until then.

One formula for every driver; only the declared default of `p_d` differs (R60, replaces the rating slopes per session kind):

```
driver d in car c:  t = S + C_c + p_d + m_d · [race] + …
AI driver:          p_d declared default = β_guess · (rating.pace_d − r_ref) ± a wide spread (ratings file, C62b)
person:             p_d declared default = the human default ± its spread (driver defaults)
```

- **The rating is only a declared default** (R60; user, 2026-11-23): `β_guess` is a research figure (about 25 ms per rating point in push sessions, research 25 and 26) with an honest wide spread and its source; it is **not learned** (superseded by R89, below). Learning moves each driver's `p_d` from its default with that driver's own push laps, and its race mode `m_d` (§5.3) holds the driver's own push-to-race translation, AI and persons alike. No rating term is in the lap formula.
- **What learning adds** to an AI driver's default: what the rating does not explain (for example Lawson faster than Hadjar against their ratings).
- **C_c**: the team's AI laps minus their drivers' declared defaults (R60), compared across teams in the same session; `Σ_c C_c = 0` over all teams (§6.1). Because each AI driver is held near its rating, the car takes what both teammates share (the soft form of "δ sums to zero within a team").
- **Humans:** `p_h` = the human's laps minus `S + C_c`. Cleanest with an AI teammate, whose laps carry the lobby's difficulty and the human's do not: `p_h = t_h − t_AI + p_AI + (δ_diff + δ_diff,AI) · (D − 90)` (outside review, 2026-11-22). A team change just works: `C_c` changes, `p_h` does not.
- **Assumption that stays:** the rating effect is linear and the same in every car; if both of a team's AI drivers miss their ratings the same way, it is counted as car pace. Not separable without team changes; accepted.
- `r_ref` (the reference rating): a builder's choice, for example the grid's mean pace rating; recorded with every value.
- **β learned within teams** (R89; simulator switch, Q4 a; supersedes R60's "not learned"): `β` (`driver-pace.ratingGuess`) is a learned population value (`driver:ai-population`, kind 3, AI stage, estimator `driver-pace.rating-guess`), its parent the research `β_guess` ± its spread. Measured within teams, so car pace never enters it: per round and team, the AI teammates' push-pace difference against their rating difference. Chain order before `car-pace`: `C_c` (the team's AI laps minus its drivers' rating terms) and `p_d`'s AI parent `β · (rating.pace_d − r_ref)` read the same learned β; the ratings file is a parent layer as the track file's (R85). An AI driver first seen after the last learning run reads `β_guess` until the next learning run (B9 a).

### 5.3 Other driver entries

Car-dependent pace-like entries (wear factor, burn factor) are relative to the AI field (1×) as in §2.2; noise, mistakes, racecraft, race mode and stop execution are absolute per driver.

### 5.4 AI difficulty

- One **global** slope `δ_diff` (pace per difficulty point) with a per-AI-driver deviation pulled hard toward it (decision Q5 A).
- **The per-driver deviation and the weekend level** (decision R8): one weekend has one difficulty, so within a weekend a driver's deviation looks like its `u_d,w`; it shows only as the trend of the driver's weekend levels against difficulty across weekends at several difficulties, with `τ_d,W` as the scatter around that trend. Until such weekends exist it stays near 0, held by its penalty toward the global slope.
- Data (research 25): the AI field's spread (0.4–0.7 % of lap) and order are the same at difficulty 62–65, 80–83 and 90; per-driver slopes are small (±0.3 % per 10 points) and unrelated to rating: consistent with one global slope. Only 3 sessions at 90.
- The slope's size cancels within a session. Measured on references that do not depend on difficulty (research 26 §4): **about −0.08 % of lap per point** (−0.8 % per 10 points); Suzuka 2026-11-06, difficulty 65 and 90 run 47 minutes apart, −0.82 % per 10 points; human-referenced −0.64 ± 0.26 (biased toward 0 by the humans' improvement). Declared default −0.08 ± 0.02 % per point.
- **Identification:** `δ_diff` is constant within a session, like `W + E`, and within a weekend, like `W`, so neither a session's laps nor a weekend's sessions separate it. The weekends' field levels differ by track, difficulty and `W` at once: `T`, τ_W and `δ_diff` are one estimator with τ_S fixed (τ_S comes first, from push sessions within weekends, where `T`, `δ_diff` and `W` cancel), fitted in two steps so each keeps its own age weighting (R51, R53, 2026-11-23): `δ_diff` and τ_W (each track's, pulled toward the global one, R61) first, age-weighted by frame kind, from one track's rounds at different difficulties (`T` cancels, `W` integrated out with that τ_W); then `T` per track, unweighted, with `δ_diff` and τ_W fixed and their uncertainty carried along the chain (§8.1). `δ_diff` learns from AI laps only (R54: the cut holds; human laps across lobbies are not used in Plan 2). Without the term the weekend level absorbs the lobby's difficulty (research 26 §5). (Outside review, 2026-11-22: in sequence `T`, τ and `δ_diff` formed two cycles.)

### 5.5 The same pattern later

Awareness as the parent of an AI driver's incident rate, racecraft as the parent of its racecraft entry: each one slope learned in the AI stage, no new mechanism.

## 6. Zero points and constraints

Only constants of different owners that add into one measured number need a zero point. Predictions depend on differences; the zero point changes which numbers are stored, never what is predicted. It is defined in one place used by all fitting, and every value records its reference in its provenance.

### 6.1 The table

| Where | Zero point | The profile then holds |
|---|---|---|
| lap time: track + car + driver | `Σ_c C_c = 0` over **all** teams (never the cars present in one session); AI drivers at `r_ref`; difficulty 90; base state | track `T`: pace of the average car with an `r_ref` driver at difficulty 90, base state; car: offset from the average car; driver: offset from an `r_ref` driver |
| session effect | `W` and `E` mean 0 | `T` absorbs the long-run level; `W`, `E` are never stored |
| driver role levels `u_d,s`, `u_d,w`, wear levels | none (revision 3, R17): each level is 0 ± its τ by its prior; relative to the field, so `W` and `E` stay the field's | levels are random effects, not constants of different owners |
| AI difficulty | 90 = 0 | the global slope; per-AI-driver deviations |
| compound | actual compound C3 = 0 | tyre profiles: fresh offset against C3 |
| wetness scale | the slick's wet slope = 1 (definition) | inter and wet slopes relative to it; driver κ on top of it |
| base state | 0 kg fuel, new tyre, dry (w = 0) | fuel, wear, wetness and evolution measure from it |
| wear beyond the game's rate | the AI field average = 1× | tyre `factor_k`; track corrections average 1 over tracks; driver factor against the AI field |
| pass chance, dirty air | AI field average racecraft = 0 | track pass difficulty; driver racecraft |
| standing start (R82) | `ai-start-0`: the AI field's start = 0 | track `race-start.lap1Ms`, `.lap2Ms`: the field's start; driver `race-start.driverMs`: a role's start against the field's lap 1 at its slot |
| lap noise (R84) | `ai-lap-noise-1`: the AI field's factor = 1× | track `tyre-pace.fieldLapNoiseMs`; driver `tyre-pace.driverLapNoiseFactor` against the field |
| wear noise (R84) | `ai-wear-noise-1`: the AI field's factor = 1× | track `wear-factors.fieldLapNoise`; driver `wear-factors.driverLapNoiseFactor` against the field |
| burn noise (R84) | `ai-burn-noise-1`: the AI field's factor = 1× | track `fuel.fieldBurnNoise`; driver `fuel.driverBurnNoiseFactor` against the field |
| stop-level odds (R87) | `ai-stop-odds-<i>-0`: the AI field's odds are the track's (0) | track `pit-stop.levelOdds.<i>`; driver `pit-stop.driverLevelOdds.<i>` relative to the track's |
| SC / VSC hazard | track only | drivers through their own incidents |

### 6.2 Constraints make blocks

Values tied by one constraint are estimated together: all car profiles are the car block (`Σ = 0`), so no run moves the zero point.

## 7. The tyre profile and wetness

### 7.1 Entries (per actual compound)

> **Keys** (Plan 1 F8, 2026-11-22): entry names in this document are descriptive; the binding keys (`<owner unit>.<name>[.<qualifier>]`) are listed in `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` once F8 has written it, and in Plan 1's F8 table until then.

| Entry | Meaning | Slicks C0–C6 | Inter | Wet | Source today |
|---|---|---|---|---|---|
| `pace.freshOffset` | fresh-set pace vs C3, dry, % of lap | per compound | +3.7 % (3.5 s at a 95 s lap) | +8.5 % (8.1 s) | the game's `lapDeltaTime` per track where available (a direct measurement, stage 1); else the profile value |
| `wet.slope` | ms lost per ms of w | **1** (definition) | 0.5 | 0.25 | research 19, one race each |
| `wear.factor` | AI field's wear vs the game's rate | per compound (≈ 0.64 in the mean of four corners) | own | own | research 26 §2 (research 22: 0.86 worst corner) |
| `wear.dryingPerS` | wear rise per s of wetness lost | unknown | +6 % | unknown | research 21 |
| `wear.heatPerC` | wear rise per °C of carcass above reference | — | 0.042 %/lap | — | research 20 |
| `loss.perPct` | pace loss per % wear | per compound | 11 ms/% steady | own | game reading, research 22 |
| `warmup.lap1`, `warmup.lap2` | cold-tyre loss on a set's first laps | per compound | own | own | 410 ms / 0 today (strategy item 30: lap 2 wrong) |
| `neutralised.wearFactor` | wear under SC / VSC (qualifier sc, vsc) | per compound | own | own | research 23 step 7 |

The seven slicks share a parent per entry; inter and wet stand alone. Soft, medium and hard are labels mapped to actual compounds per track by the game.

### 7.2 Per lap

```
tyre part = freshOffset_k(track) + loss_k · wear% + warm_k(set age) + (slope_k + κ_d) · w
```

### 7.3 Dry, semi-wet and wet races: one formula

- **Dry:** w = 0; every wet term vanishes. Strategy is stint lengths from wear.
- **Semi-wet** (w about 3–10 s; `w` stays in ms of the slick's scale): slick = dry + w; inter = dry + 3.7 % · T + 0.5 w; they cross at **w = 2 × 3.7 % · T**, about **7 s** at a 95 s lap (8 s at Spa, 5.3 s at Monaco). The strategy asks on which lap w crosses 7 s, net of pit loss, over the weather paths. On a drying track inter wear rises (+6 % per s lost) and inters overheat, pulling the switch to slicks earlier. κ_d lifts slicks and inters equally: it does not move the crossover, it moves the driver against rivals. If data shows a driver worse specifically on slicks in the damp, κ gets the one allowed qualifier: tyre class.
- **Wet** (w about 10–16 s; a 95 s lap): inter = 3.5 + 0.5 × 16 = 11.5 s, wet = 8.1 + 0.25 × 16 = 12.1 s (offsets 3.7 % and 8.5 % of the lap). With today's numbers the wet tyre wins only above w ≈ 18 s, above the model's ceiling of 16 s: the model never picks wets.

### 7.4 The identification limit

The wet slopes and offsets rest on one race each. The crossover is identified only when two tyre classes run at the same wetness, and `w` itself is identified only while slicks run (their slope is fixed at 1). The structure is ready; the data is missing: a drying race or wet start with switches on different laps, and a heavy-rain session with inters and wets together.

### 7.5 Which laps teach which tyre values (revision 3, R19)

- A lap is **dry** when the game's current weather (`m_weather`, not the forecast's rain chance) has stayed below light rain in every weather record of the session up to it, and no AI-driven car is on an inter or wet tyre that lap (the game's AI picks tyres from its own track water; a wet start without rain is negligibly rare and covered by it). On a dry lap `w` = 0.
- "That lap" is a car's lap by its frames (the lap's frame range in the projection, C26), never by lap number: a car's lap is dry when every weather record up to its last frame is below light rain, and no AI-driven car is on an inter or wet tyre at any frame of it. In a lobby without AI cars the weather condition alone decides; a wet start without rain is negligibly rare (user).
- **Slick values** (pace offsets, warm-up, wear, fuel) learn from dry laps.
- **Inter and wet values** (R23; DR6):
  - **relative values** (a driver role against the field on the same tyre in the same frames: wet skill κ, the role's inter wear relative to the field) learn from any wet lap, because `w` is the same for every car there and cancels;
  - **absolute values** (an inter's or wet's pace and wear against a slick or the game's rate, the wet slopes) learn only from laps where slicks and inters run together: `w` per lap is the field's slick loss against the dry prediction, measured, never a filter's estimate;
  - fully wet absolute values stay at their declared defaults until such laps exist, a stated data gap (§7.4);
  - **fresh offsets** are the game's `lapDeltaTime` on each set, stated without a lap, so no lap rule applies to them.
- A human's inter lap on a dry track teaches nothing.
- No estimator reads a wetness estimate to decide dryness, so the chain has no cycle.
- Weather is a fact list (a recorder writes the current weather when it changes), so stored sessions hold it.

## 8. The estimator: one per value

**The invariant: every value has exactly one estimator,** used for learning, the basis and live; no unit estimates a value outside it.

**Values stay independent** (user, 2026-11-22). Each value is estimated on its own from the measurement that isolates it (a difference that cancels every value it does not concern, or the game's own statement), with the values it needs fixed from earlier estimators (a cut). A **block** (several values in one estimator) exists only where no measurement isolates them, with the reason stated: the cars (`Σ C_c = 0`), a track's fuel effect γ with its evolution (both run with the lap number in a race), and the levels `T`, τ_W, `δ_diff` (weekends differ by all three at once). A value's own between-session τ belongs to its own estimator (the pooled-sessions family returns both). The chain order and each value's isolating measurement: design §8. (History: revision 2 first said "one per entry" without saying how the AI stage's joint solve fits; a review on 2026-11-22 proposed blocks; the user chose independence: "split as much as possible", so the joint solve became the offline check, §9.7.)

### 8.1 The interface

```ts
type Estimator<S> = {
  entries: readonly EntryKey[];                       // one entry; several only for a block, with the reason
  blockBecause?: string;                              // why no measurement isolates them (Σ C_c = 0; γ with evolution)
  isolatedBy: string;                                 // the measurement that isolates the value (declared, shown in the panel)
  reads: readonly EstimatorId[];                      // earlier estimators' refined values it fixes (no cycles): the chain
  measure(slices: SessionSlices, ctx: Ctx): S;        // one session, the roles the value concerns: a mergeable statistic that uses NO read value (C31)
  combine(a: S, b: S): S;  empty: S;                  // associative
  subtract(a: S, b: S): S;                            // exact on per-session statistics (leave-one-session-out); never on a stored value
  discount(s: S, factor: number): S;                  // layer boundaries
  estimate(s: S, prior: Values, reads: Values): Estimate; // applies the current read values; per role: value ± spread, n_eff/df, parameter or predictive (covariance within a block)
  fromValue(v: Values): S;                            // stored values as priors
};
```

- A **slice** is the part of a session's projection that concerns one role: the frames the association gives that role (the projection's membership, C26).
- **The same estimator serves three uses:** learning (combine over stored sessions), the basis layer (`observe` of each of the round's sessions in `view.basis`, into the levels, §3.2; decisions R6, R11), live (incremental; an accumulator that equals the from-scratch result because `combine` is associative, C31).
- **Read values only at `estimate`** (C31): `measure` and `combine` never use a read value, so the statistic is a pure fold over projection entries (raw stop times; sums and cross-products of raw lap data, in logs for wear; raw values for robust and logistic estimators), and a live accumulator equals `init` over the current projection however the read values move during the session. The models are linear in the read values (in logs for wear) or keep raw values, so `estimate` can apply them afterwards.
- **The cut and its uncertainty, along the chain** (revision 3, R18; replaces multiple imputation): an estimator fixes the values in its `reads` at their values. It stores its **own spread** `σ_own` with the reads fixed and its **sensitivity** to each read, `s_ij = ∂v_i/∂v_j`, by central finite differences with a step of read `j`'s own spread (a secant, so a non-linear estimator is linearised at the scale that matters). Where the step would leave read `j`'s declared range (a spread larger than its value, a share near 0 or 1), the secant is one-sided with the same step on the side that stays inside; if both sides leave the range, the step shrinks to the larger in-range distance (2026-11-26, CHAINCOV: a read never leaves its range, and a non-finite secant is a bug, C3). **A log-scale value's secant is taken on the log** (R96): for a value `v_i` drawn on the log scale (§12, R93), `s_ij = v̂_i · (ln v_i(to) − ln v_i(from)) / (to − from)`, so the linear sensitivity refinement converts to the log at `v̂_i` reproduces the log secant (an estimator whose value jumps over the step, as a fit of a few laps does, is linearised where its levels live); a share's on the logit likewise, `v̂(1 − v̂) · Δ logit v / Δ read`; every other value's in its own unit. The same holds for `observe`'s sensitivities. Every **total spread** is a diagonal of one joint covariance along the chain, `A Aᵀ` with `A = (I − S)⁻¹ diag(σ_own)` and block covariances inside, so ties such as `Σ C_c = 0` and shared upstream values count once. `σ_own` and `s_ij` are what the chained Monte Carlo draw uses (§12); held-out coverage checks the first-order result.
- **`observe`** (contract change 5): one session's statistic → that session's own value of each entry (`v + u_w + u_s` for that session), with its spread and its sensitivities to the reads' values in that session, or its counts and exposure. The preview, the held-out check and live refinement use it.
- Two generic tests over the estimator registry: `combine` is associative, incremental equals from scratch, `subtract(combine(a, b), b) = a`; and recovery: simulated data with known values, every estimator in chain order recovers its value within its spread (no cut leaks).
- The garage preview is free: each session's own `estimate(measure(session))` against `estimate(combined)` (replaces today's per-entry `residual`).

### 8.2 Statistic families

| Family | Statistic | `estimate` |
|---|---|---|
| normal | (Σw, Σwx, Σwx²) or (n, mean, M2) merged by Chan–Golub–LeVeque | precision-weighted mean; Student-t predictive with df |
| rate | (events, exposure laps) | gamma–Poisson posterior; negative binomial predictive |
| linear fit (the blocks) | per session (XᵀWX, XᵀWy, yᵀWy, n) and the sums its own level needs (Xᵀ1, 1ᵀy, the session's n), so the session and weekend levels are integrated out for any τ_S, τ_W | penalised solve; τ by grid; covariance from the inverse |
| pooled sessions | per-session (estimate, variance) list, or Σw, Σwy, Σwy², Σw² | between-session τ (§4.3), predictive √(τ² + SE²) |
| robust centre | the raw values per slice (tens per slice) | Student-t or Huber weights over the raw values, or trimming at cutoffs from the prior; situations remove domain outliers first |
| mixture (R87: stop time) | the raw stop times per slice; observation kind `categorical` (beside `normal` and `counts`), carrying each stop's level posterior | a categorical draw with normal components: one mixture fit of the level times and the jitter (a block, no measurement isolates one level); the odds' refinement updates a profile's two odds levels **jointly**, by two-dimensional numeric integration over their Student-t levels against the multinomial likelihood of the session's stops (R43's quadrature, as a product rule), never coordinate-wise; the observation's sensitivities to `levelMs.*` and `levelJitterMs` by secants (§8.1); predictive: the mixture, scored by PIT |

The median is not mergeable from fixed-size summaries; where today uses a median (pit loss), the statistic keeps the raw values and `estimate` uses a robust weight.

### 8.3 Fixed blends are replaced

Today's pit loss `(n·median + 2·prior)/(n + 2)` is the precision-weighted formula with `k = σ²/s_prior²` fixed at 2: a prior always worth two stops. With the lane's own scatter its own estimator (`pit-loss.laneMs.noise`, the robust spread of a session's lane losses around their centre, R87; it replaces σ_stop), read by the lane loss's, and the prior's own spread, `k` follows the prior's quality (a track-file guess gives way after one stop; a well-learned value holds against one bad stop), and the result carries a spread. The same replaces the 8-lap noise shrink, the 3-lap/5 % wear switch, the first-green-lap pace switch and the 20 pseudo-episodes of the pass curve.

## 9. Learning

### 9.1 Manual, previewed, user data

- The user picks the sessions (learning always fits everything, R33); learning previews old against new per value and spread, each session's own value, its distance from the result and flags; the user excludes sessions and saves. Nothing learns on its own.
- **Which frames count:** within the chosen sessions, the frames the final association gives that profile's roles.
- **Learned values are user data**, kept in their own files; only per-session statistics are a cache.

### 9.2 What a stored value holds

value, spread (labelled parameter or predictive), its own spread given the values it read (`σ_own`) and its sensitivity to each of them (`s_ij = ∂v_i/∂v_j`, by finite differences, §8.1), effective sample size or degrees of freedom, the block it was solved in (with the covariance), and provenance: the sessions it rests on, the fingerprints of the values it was learned against, the zero-point reference (`against: carSum0@90, r_ref`), the data window (tracks, stints, fuel and wetness ranges covered), the game version, the estimator version, the date.

### 9.3 Staleness

A learned value is flagged stale, never dropped or recomputed, when:
- the per-session statistics it rests on changed (compared by fingerprint, so a rules-version rebuild that changes nothing flags nothing); a changed read value does not change them, only the estimate;
- a value it was learned against changed since (residual-type entries such as race mode change meaning otherwise);
- its estimator version changed;
- a session it rests on was excluded, or its association corrected.

### 9.4 The chain

1. **Game-stated or directly measured:** pit-lane time per track, stationary time per driver, fuel per lap, compound offsets from `lapDeltaTime`, the ratings (§5.1).
2. **The AI stage: the estimators in chain order on AI-driven frames, one pass** (design §8), each from its isolating measurement with the earlier values fixed; in logs for wear and rates; the joint solve over all of them is the offline check (§9.7); the penalties from the parent tree (§4); τ by the grid posterior. Not an iteration "until stable": that is Gauss–Seidel and stalls where values are near-collinear; one pass of isolating estimators does not iterate, and where no measurement isolates (fuel against evolution) the values form a block.
3. **Humans,** after the whole AI stage (R44), each estimator again on human-driven frames with every AI-stage value fixed (so `δ_diff` and race mode too): a cut model (research 24), right because human data is the likelier to be wrong. The AI stage's uncertainty reaches human spreads along the chain (§8.1).

- **One observation rule** (R88; run5 revision §1): in learning, the held-out check, the closure and a run alike, **every session observes every upstream level a term reads on its own laps** (races included), with no `teaches` filter; `teaches` gates only which sessions move each learned value. A held session observes itself the same way. So `T` and a driver's offset have a race's own session values, which every term reads. **Race mode is the one named exception:** `driver-pace.race-mode` declares that it reads its upstream levels at its round's push sessions (`levelsAt: 'roundPush'` on the estimator), because race mode is the gap between race pace and push pace; `roundPush` = the push sessions' session values formed from the round's push-session observations only (the race's own observation never enters its push reference). **Race mode first:** in each stage it runs before any race's session value of `session-levels` or `driver-pace` is formed, and every race observation subtracts that stage's learned race mode (in a run: the snapshot's), so a race's `E` and driver levels are push-equivalent (§3.2).
- **Learning always fits everything** (R33): one run over the chosen sessions solves every stage for every profile and saves all together; every profile of the entry's type in the profile store gets a value, deferred entries excepted (R57), with no data of its own its parent ± its spread (C86; R85); the user picks the sessions (and, per profile, sessions it excludes) and sees a preview of every profile. No one-profile learning: every saved value rests on the same sessions, hyperparameters and upstream values, and the age reference is the newest session of that one run.
- **Session kinds teach components** (research 23 §2.13): each entry declares which session kinds teach it; practice and qualifying teach push pace and the components of race pace (each driver's push pace `p_d` and the car offsets `C_c` only from them, so neither absorbs race mode, R58); race mode comes from weekends with both (R60; the rating slope β is learned within teams, R89).
- **Guards:** no minimum of data (R64: a little data moves a value a little, through its parent and spreads); sessions that disagree strongly are flagged; equal-car-performance sessions teach driver values only (excluded from car values, `T` and the levels: the equalised car need not be the average car; within a session the offset cancels); values hidden by realism are skipped, never read around.

### 9.5 Identifiability check before saving

- The graph of drivers, cars and sessions: its components and bridges (a link carried by one session).
- Zero and near-zero eigenvalues of the solve beyond those the declared constraints remove; their eigenvectors name the confounded values.
- A coefficient whose input never varied in its data window (a difficulty slope from sessions all at 90, a wet slope with one tyre class) is saved as its parent ± its spread (C86's no-data rule), flagged "no data" (R63, user 2026-11-23; replaces reporting it `unknown`).
- Practice programmes that vary fuel at fixed tyre age and run long on each compound raise identifiability at the source.

### 9.6 Age weighting (revision 3, R15, R16; replaces drift)

- **No drift.** A value = learned value + parameter spread + round and session level spreads. Change over time is handled by relearning; the user picks the sessions. A value learned under another game version is flagged stale.
- **Old sessions weigh less in learning:** each session's weight is multiplied by `0.5^(age / half-life)`, age in days between that session and the newest session learned from. There are **two half-lives, one for AI frames and one for human frames** (user, R16), hyperparameters of the learning pipeline (defaults 365 and 90 days), changeable in the preview and recorded in the value's provenance; a relearn with another half-life is a relearn. Track, car and tyre values are unweighted (they change only with a game version).
- The weights enter the pooled estimate as `w_i = a_i / (SE_i² + τ_S²)` (heavy-tailed, §3.1), and the effective number of sessions `(Σa_i)² / Σa_i²` sets the degrees of freedom, so a value resting on old sessions is honestly wide.
- **How the weights enter** (R26; DR5): each session's own statistic, as the cache holds it, is multiplied by its weight through the estimator's `discount(s, a_i)` before `combine`, for every family. Sufficient statistics scale (counts, sums, cross-products, exposure), and the pooled family's per-session entries carry the weight. A newer session therefore never invalidates a cached statistic, only the weights.
- **Age reference** (R26): the newest session of the whole learn, not per profile, so a profile whose last session is old (an AI driver who left the grid) weighs as little as its age says. The AI half-life applies to AI frames' data, the human one to human frames'.
- **No game-version break** (user, R22; DR4): a value learned under another game version is flagged stale as a hint to relearn. The user leaves old-version sessions out by hand in the preview.
- Nothing is widened between learning and use; the run snapshot holds values as resolved (§11).

### 9.7 Offline checks

A joint fit over all stages, judged by held-out predictive score stage by stage (AI values on held-out AI laps, then human laps), not by goodness of fit; leave-one-session-out and leave-future-out validation; offline sweeps may run on ETH Euler. The cut-respecting joint solve also checks the chain (above): a chained value that disagrees with it beyond its spread names a cut that leaks (§8.1).

**The chain check is offline** (decision R7; design §9): a joint solve that **respects the cut** (the AI stage on AI-driven frames only; the human stage with the AI values fixed) and the known-values recovery test, in the test suite and offline sweeps, never behind a save. A chained value that disagrees by more than `k_check · √(σ_chain² + σ_joint²)` names a leak: correct the isolating measurement, or make the values a block with the leak as the stated reason (a design change). (Outside review, 2026-11-22: a per-save joint solve over all frames disagrees with every human value by construction and puts a second full solver behind every save.)

## 10. Live refinement

- **One owner per estimator:** its unit outputs, per role, the refined value ± spread (with the covariance within a block): profile value (`T` etc.) ⊕ basis (this weekend's sessions only → `W` and the entries' weekend levels; R6, R11) ⊕ live (`E` and the entries' session levels, incremental). Units read only its output (C43); nobody blends privately.
- The live chain: this session's AI laps refine track, tyre, car and AI driver values first (many consistent cars); human values on top.
- **As fast as correct:** per mini-sector where the data allows.
- Change within a session is modelled (evolution, wear with wetness); older laps weigh less only through the models' inputs.
- Profiles never change during a session; an edit makes a new snapshot (below).
- **As of a frame** (simulator switch, B1 a, plan Task Q): every refined and round calculator also has an as-of form over an `AsOfView` (the projection cut at the frame; the run snapshot, basis and association in force there; the session's fixed settings in place of live state), equal to the live output at that frame; pure, so a rewind needs nothing (C31, C33). The round outputs are frame-independent, computed once per input. The score job rebuilds each case's model through it; planning keeps R78's one scheduler pass.

## 11. Snapshots and replay

- At session start the run snapshot holds every stored profile resolved (value, total spread, own spread `σ_own`, sensitivities `s_ij`, n_eff/df, covariance within a block, source), frozen there as resolved (no widening, §9.6; C38: a replay reads it), and the start association. It reads no stored session, so it enters once the session's slots are known, at a recorded record index (contract change 5).
- **Mid-session edits** (decision Q3 B): an edit or a new profile makes a new snapshot; the bridge adds it to the sidecar by fingerprint and commits a decision naming it (as C62a does today). A profile created mid-session is then usable with its own values, never declared defaults.
- Decoding is generic (key → value); a key the code wants that the snapshot lacks gets the declared default, marked "not in this recording"; extra keys are kept and ignored. Old sidecars decode where keys match.

## 12. The Monte Carlo

Per simulated race, two layers, in chain order (R39; DW1):

1. **Learned values:**
   ```
   draw_i = v̂_i + Σ_j s_ij · (draw_j − v̂_j) + σ_own,i · z_i        j over the values estimator i read; z_i Student-t with its df
   ```
   A block's values are drawn jointly from its covariance. Together this layer has every value's total spread (§8.1).

   **Values that read each other** (R99): learned values may read each other, directly or through others (R44: `T` reads the fresh, car and driver offsets, each a fraction of `T`). Such a loop `L` has no first value, so it is solved as a whole, as §8.1's covariance is, and each member is then drawn on its own scale (below) from its linear deviation `x_i`:
   ```
   x_L = (I − S_LL)⁻¹ (S_L,out · (draw_out − v̂_out) + σ_own,L · z_L)        out = the values read from outside L
   ```
   Values outside a loop are drawn as above and read a member's `draw − v̂`.
2. **Levels** (user, 2026-11-25, Q13 B): for each term (R45), its round and session deviation `D` is drawn from **R35's posterior**: prior the term's learned spread (its members' chain covariance, §8.1) widened by its round and session spread (Student-t with its ν), updated by its observations (the basis and this session so far, shifted by their sensitivities to earlier levels' draws). The kind-1 level is `D` minus the term's drawn members' deviations from their learned values (layer 1), so the race's term value equals R35's draw whatever layer 1 drew. **On the term's own scale** (R97): for a log-scale term the level is the deviation on the log, `ln(R35's draw / v̂) − ln(layer 1's draw / v̂)` (a share's on the logit), combined multiplicatively (R95), so the term value equals R35's draw whatever layer 1 drew on that scale too; a linear term's stays the linear difference. A log-scale term with several members (R98): layer 1's log deviation is the members' own, weighted, `ln(layer 1 / v̂) = Σ_m c_m · v̂_m · ln(draw_m / v̂_m) / v̂` (a linear member's `c_m · δ_m / v̂`), finite always, exact for a product of factors and R97's for one member.

Integrated over layer 1, a term's session value has exactly R35's starting point and its update, so the parameter uncertainty enters once (layer 2 conditions on the term, not on the members' draws: where the data is strong and the learned spread wide, the term follows the data as R35 does). Refinement's point forecast uses R35's marginal form; the Monte Carlo uses these two layers; both describe the same distribution.

- **Only `σ_own` enters layer 1:** the inherited part arrives through `s_ij · (draw_j − v̂_j)`. Adding it again through the total spread would count the earlier stage twice.
- One seeded sub-stream per race index (C2). The strategy DP uses point values.
- The forecasts are wide while values are amber or poorly learned, and narrow as learning and live data improve them; the whole-race spread is scored to check that width.
- **Scales** (R93; A2 a, B5 a): a positive quantity whose range lies in [0, ∞) with learned value v̂ > 0 is drawn on the log scale, a `share` on the logit scale, the rest linear. A log-scale draw:
  ```
  draw = v̂ · exp(w − ½ σ_w²),   w = (σ_w / σ_lin) · (Σ_j s_ij · δ_j + σ_own · z),   σ_w² = log(1 + (σ_lin / v̂)²),   z normal
  ```
  `σ_lin` the value's linear total spread (the refined output's `total`): log-normal, moment-matched, mean v̂. A share on the logit by the delta-method slope: `draw = logistic(logit v̂ + x / (v̂(1 − v̂)))` with `x` the linear deviation, so v̂ is its median (the logit has no closed-form moment match; Task A ruling). `δ` handed on to later values and level members = draw − v̂, in the entry's unit. **A round or session level follows its value's layer-1 rule** (R95): a log-scale value's level is drawn normal and combines as `v · exp(w − ½ σ_w²)`, `w = (σ_w / σ_lin) · level`, `σ_w² = log(1 + (σ_lin / v̂)²)` with `σ_lin` the level's linear spread (mean factor 1; no level takes the value to 0 or below); a share's level is drawn normal and combines by the delta-method slope on the logit. Additive values and their levels keep their Student-t.
- **The drawn race model** (simulator switch): one drawn model per scenario, common to every candidate policy, built from the drawn values by the same builders as the point model (`raceModelOf`, C43). Deferred values (R31, R57) are never drawn: they enter as points at their declared defaults (R92).

## 13. Checking

- `forecast-score` per quantity (lap time, wear, fuel, pit stop, position), per profile, per horizon, per slice (session kind, lap of the race, laps since a stop, compound, wetness, track), slicing only by what was known when the forecast was made.
- CRPS from samples plus skill against a reference; PIT histograms (hump: too wide; U: too narrow; triangle: biased); 50 % and 90 % coverage per slice, per horizon and per laps-seen bucket; standard errors corrected for PIT autocorrelation; randomised PIT and RPS plus log score for positions.
- τ is checked by leaving one session out: its 80 % interval for the held-out session's effect should contain about 80 % of them.
- The pre-race planning forecast is scored from now on.

## 14. Conditions: the closed list

Conditions are a closed list, like the signal list (C12); a new one is a design change with a reason, never something the data proposes. Each is a declared input of named values:

| Condition | Enters | Values it drives |
|---|---|---|
| wetness w | lap time, wear | tyre `wet.slope`, `wear.dryingPerS`; driver κ |
| neutralisation (green, VSC, SC) | pit loss, lap time, wear, burn | track lane loss per condition, neutralised lap time; tyre neutralised wear; SC/VSC burn |
| session kind (practice, qualifying, race) | lap time | driver race mode; which session kinds teach which entries |
| race-length setting (the game's `m_sessionLength`, R56) | wear, loss per %, fuel, evolution, SC and VSC rates, incident rates, race mode (R68) | a value per setting of each such entry beside its pooled value, its parent the pooled value, the spread between settings learned (R68, R61): with thin data it sits at the pooled value, it splits by itself once settings differ; wear also through the game's `usableLife` |
| AI difficulty | lap time on AI frames | global slope + per-AI-driver deviation |
| equal car performance | lap time | the session teaches driver values only: excluded from car values, `T` and the levels (the equalised car need not be the average car) |

Temperature is not a condition: research 21 found no measurable effect on wear within or across tracks. Fuel, tyre age, wear % and damage are state, not conditions.

## 15. Numbers known so far

| Number | Value | Source |
|---|---|---|
| β, time per pace-rating point | ≈ 25 ms (qualifying, r 0.62); ≈ 36 ms in races (dirty-air inflated); ≈ 0.026 % of lap per point | research 25, 26 §6 |
| AI teammate gaps | up to 0.4–0.7 s a lap (Verstappen–Tsunoda 0.39 s qualifying, 0.77 s race) | research 25 |
| AI field spread against difficulty | 0.4–0.7 % of lap at every difficulty band; order unchanged | research 25 |
| AI difficulty slope (global) | ≈ −0.08 % of lap per point (−0.8 % per 10 points) | research 26 §4 |
| AI driver pace between sessions | τ ≈ 0.40 s (0.40 %), 3× the in-race SE; about 0.16 s of it the car's own swing, 0.37 s the driver's (§3.1) | research 26 §2, §3 |
| session levels | τ_W ≈ 0.21 % [0.06, 0.50], τ_S ≈ 0.44 % [0.29, 0.66], after the difficulty term | research 26 §5 |
| AI wear against the game's rate | 0.56–0.69 × 70/usableLife in the mean of four corners (median ≈ 0.64; τ between sessions ≈ 6 %); 0.86 in the worst corner | research 26 §2, research 22 |
| AI driver wear factor vs the field | persistent effect ≈ 2.4 % | research 26 §2 |
| stationary time | 3.32 s, ± 9 ms between races; no AI driver effect | research 26 §2 |
| stop time as levels (R87) | routine AI stops at three discrete levels, about 2.5 s (14 % of AI stops), 2.9 s (18 %), 3.33 s (68 %), each about ± 20 ms jitter; the same shares in every race, no pattern by team, stop number, flag or position; human stops always about 2.5 s; one race with all 19 AI stops at 3.33 s (p ≈ 7·10⁻⁴ for independent stops) | run5 `diag.md` §2 |
| lap 1 against grid slot (R82) | the game times lap 1 from lights out for every car (the crossing time less the lap-1 time within 10–70 ms in 12 races); lap 1 grows about 384 ± 23 ms per slot net of pace (slots 8 m apart; 220 cars, 12 races) | run5 `diag.md` §3 |
| pit-lane loss, game against the track file | Austin −9 %, Singapore +14 %, Miami +26 % (2 stops); σ_stop 1.1–1.9 s | research 26 §1 |
| race-length setting | medium length wears about 2.1× full | research 21 |
| temperature on wear | no measurable effect | research 21 |
| slick/inter crossover | w = 7 s (inter 3.5 s + 0.5 w) | research 19, 21 |
| inter drying wear | +6 % per s of wetness lost | research 21 |
| the wet tyre | never faster below w ≈ 18 s (ceiling 16 s) | research 19 (thin) |
