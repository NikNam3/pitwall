# The race model after Euler run5: new terms, one observation rule, parents from files, the defects (revision 5, approved 2026-12-07)

Status: **approved by the user 2026-12-07 (revision 5).** Decisions with the user, one question at a time (2026-12-07), each named below. Revision 5 folds in three spec reviews (`.superpowers/sdd/2026-11-22-race-model/reports/run5/spec-review-{1,2,3}.md`) and the contract change of 2026-12-07 (glossary "parent": a committed file's statement corrected by a learned population value, fe4a3f36; user, review 3 N6 a) and the diagnoses (`reports/run5/diag.md`). Once approved, §9's amendments go into the math spec (`2026-11-22-race-model-math.md`), the entry keys (`2026-11-22-race-model-entry-keys.md`), the basis spec (`docs/specs/2026-11-22-basis-profiles-planning.md` §2) and the decisions (`2026-11-22-race-model-review-decisions.md`), and task FIXRUN5 (two phases, C82) implements this document as a whole.

Evidence: Euler run5 (race-model/euler 0c1433cb; jobs 23838959–63, 23841795–800); `reports/run5/research-{spreads,skips,closure}.md`, `diag.md`.

No change here adds a signal or a condition (C12, C12a): none is a contract change. Every new entry is one model for humans and AI (user, 2026-11-26), meets thin data only through its parent and its learned spread (user, 2026-11-23), and is learned in the chain's two stages, `ai` then `human` (math §9.4, R44): a track or tyre value on AI-driven frames in the AI stage, an AI driver's value in the AI stage, a person's and driver defaults' in the human stage. A key never changes meaning or unit (glossary): a changed meaning takes a new key. Multiplicative entries use the unit `factor`, fitted in logs, as every precedent (`wear-factors.driver`, `fuel.burnFactor`); `logFactor` stays unused.

## 0. Sequence (user, decision 1 b)

1. **FIXRUN5** (this document): declares, learns and checks every new term (held-out check, closure, each new kind-1 term's refined calculator in a run, C62a "In a run"); fixes D1–D16. No Euler run after it.
2. **The simulator switch** (a new session; everything Plan 3 reserved: `lap-model/from-profiles.ts:4`, `lap-model/index.ts:31-41`, `race-forecast`, `shared/forecast-field`): every lap the simulator draws comes from profiles, and every fact about the world leaves config at once (C47: `scPaceFactor`, `vscPaceFactor`, `scWearFactor`, `scFuelFactor`, `vscWearFactor`, `vscFuelFactor`, `coldTyreLap*`, `gridGapMsPerPlace`; the stop-cost path that reads `defaults.pitLossMs` as a whole stop, `race-forecast/stop.ts:20-26`); the start and the SC queue through §2.3's shared function.
3. **One Euler run** confirms both.

## 1. R88: one observation rule (user, A2 a)

**Finding** (review 2 A2). A session gets a session value of an upstream level only where it teaches that entry (`apps/bridge/src/profiles/learn/chain.ts:1093`; `T` and `driver-pace.offset` teach practice and qualifying), so a race reads its round's push-session level, never its own `E` or a driver's race day. In a run, every estimator whose entries teach only races reads its upstream levels' round output (`raceOnly`, `shared/refine/index.ts:618-626, 927, 1150`), a rule made for race mode (review I5).

**Decision.** One rule for learning, the held-out check, the closure and a run alike: **every session observes every upstream level a term reads on its own laps** (races included), with no `teaches` filter; `teaches` gates only which sessions move each learned value. A held session observes itself the same way (D6). **Race mode is the one named exception:** `driver-pace.race-mode` declares that it reads its upstream levels at its round's push sessions (`levelsAt: 'roundPush'` on the estimator), because race mode is the gap between race pace and push pace; `raceOnly`'s inference from `teaches` goes. **`roundPush`** = the push sessions' session values formed from the round's push-session observations only: the race's own observation never enters its push reference (review 3 N2).

**Race mode first** (review 3 N1). Math §4.2 kept race mode out of `E` and the driver levels by learning them from push sessions only; with races now observing their own levels, that guard is replaced by order: in each stage, `driver-pace.race-mode` (it reads push-session levels only) runs before any race's session value of `session-levels` or `driver-pace` is formed, and every race observation subtracts that stage's learned race mode (in a run: the snapshot's, as today). A race's `E` and driver levels are then push-equivalent in learning and in a run alike, and every term measured against them (R82, R83, R84, R87) sees race mode once.

The base lap `T` and a driver's offset thus have a race's own session values (their levels' observations on the race's laps, as the live refined calculator makes them, `shared/refine/index.ts:1145-1152`), which every term below reads.

## 2. The new terms

### 2.1 R82: the standing start (math §2.1; user, option a)

**Finding.** Over race laps 1–2 the model is 1.4–3.1 s per lap too optimistic on every track (closure start windows +2.9…+6.2 s per two laps); no term acts on those laps (`shared/closure/index.ts:83`). The game times lap 1 from lights out for every car (`diag.md` §3: the crossing time less the lap-1 time agrees within 10–70 ms in 12 races), so lap 1 grows with grid slot: about 384 ± 23 ms per slot net of pace (slots 8 m apart; 220 cars, 12 races).

A new calculator unit `race-start` (estimators, a round calculator and a refined calculator, as `tyre-warmup`; C42: no topic, no insight):

| Key | Meaning | Unit | Profile | Kind, level | Parent | Declared default |
|---|---|---|---|---|---|---|
| `race-start.lap1Ms` | race lap 1's extra time **at grid slot 1** | `ms` | track (each) | 1, field | the track population's | 1500 ± 3000 (run5 closure, per lap +1.4…+3.1 s; expected none known yet) |
| `race-start.gridSlopeMs` | lap 1's extra time per slot behind slot 1: `lap1Ms + gridSlopeMs · (slot − 1)` | `msPerSlot` (new `EntryUnit`, C78) | track population | 2, in `lap1Ms`'s term | 0 | 384 ± 200 (`diag.md` §3; expected 384, never in a test) |
| `race-start.lap2Ms` | race lap 2's extra time | `ms` | track (each) | 1, field | the track population's | 1500 ± 3000 (as `lap1Ms`) |
| `race-start.driverMs` | a driver role's own start, against the field's lap 1 at its slot | `ms` | driver (each) | 1, driver role (R62: one event per race, its levels at the population's τ, R61) | AI: zero point `ai-start-0` (the AI field's start is 0); a person: driver defaults' | 0 ± 1000 |

- **Estimators:** `race-start.lap1` (block `lap1Ms` + `gridSlopeMs`: intercept and slope of one regression on the same laps, `blockBecause` stated), `race-start.lap2`, `race-start.driver`; `lap1`/`lap2` in the AI stage on AI frames, `driver` in both stages. Chain order: after every estimator whose values the full prediction holds (R46: `session-levels`, `car-pace`, `driver-pace` with race mode and the difficulty slope, `tyre-pace`, `tyre-warmup`, `track-evolution`, `fuel`).
- **Measured against:** the car's full learned prediction (R46) **plus the race's own `E` and the driver role's race-day level `u_d,s` at their session values** (`levelReads` of `session-levels` and `driver-pace`, by R88), so neither day lands in the start term. The race's mean residual on laps 1–2 (after the slope) observes `lap1Ms`/`lap2Ms`; each car's lap-1 deviation from the field's lap 1 at its slot observes `driverMs` (it acts on lap 1 only) (pace's pattern, math §3.1; the field's laps 1–2 have no field reference, every car is starting). `lap1Ms`/`lap2Ms` learn on AI frames; in a race without AI cars a person's `driverMs` is measured against the track's `lap1Ms`/`lap2Ms` at its value for that race (its round's or the new-session start, R35).
- **What teaches:** races; laps 1 and 2 of a car that started from a grid slot (a pit-lane starter, a `pitLane` car-location span at the racing span's opening frame, teaches neither the slope nor `driverMs`); each lap green (not neutralised), dry (wet pace deferred, R31; math §7.5), neither an in-lap nor an out-lap. Mistakes on laps 1–2 cannot be detected (`mistakes/fold.ts:149, 165`; §10): start incidents stay inside the start term's Student-t levels (math §3.2's heavy tail), no filter.
- **No tyre warm-up at the race start:** `tyre-warmup`'s estimator drops race lap 2 as it drops lap 1 today (`tyre-warmup/estimators.ts:8-9`); `LapState` gets the race-start state (lap 1 or 2 of a standing start and the grid slot; C78 if the type is supervisor-owned), and `lapFormulaMs` adds the start term instead of warm-up on those laps, so every consumer agrees (C43).
- **Interaction on laps 1–2:** the start term is learned against `fullResidualMs` (no interaction term, `lap-formula/index.ts:77`); at the simulator switch it replaces the interaction's hold on laps 1–2 (`race-forecast/index.ts:188`), so lap-1 traffic counts once.
- **A grid fact** (no stored fact holds the slot: `gridPosition` is live state only, `domain/src/car.ts:66-67`; formation's hidden facts are unreadable, C28, C29): a new fact list `grid`, one fact per car of a race, recorded at lights out (the frame the racing span opens), holding the car's grid slot (domain type C78; a recorder in `packages/engine/src/recorders/`). This changes the rules version and rebuilds every stored session once (C61, C90).
- **Refined calculator:** this race's laps 1–2 move `lap1Ms`/`lap2Ms`'s session levels and each car's `driverMs` level (through `shared/refine`), from lap 2 on.

### 2.2 R83: SC and VSC pace and the SC queue (math §2.1 "neutralised lap time", §2.6; user, option a, decision 4 a)

**Finding.** Math §2.1 names a "neutralised lap time (SC / VSC), track entry", but no entry key exists; the simulator uses config constants (`shared/forecast-field/config.ts:27,33`, against C47); nothing models the field closing up. Closure: neutralised windows +79 s per car on track 15, +14 s on track 12.

In `race-hazard`, each a `factor` of the race's base lap `T_s` (`T` at the race's session value, R88):

| Key | Meaning | Unit | Profile | Kind, level | Parent | Declared default |
|---|---|---|---|---|---|---|
| `race-hazard.scPaceFactor` | the SC queue's lap | `factor` [1, 2] | track (each) | 1, field | the track population's | 1.27 ± 0.15 (today's `scPaceFactor`, SP4.3) |
| `race-hazard.scDeltaFactor` | the lap a car runs while it closes up to the queue | `factor` [1, 2] | track (each) | 1, field | the track population's | 1.10 ± 0.15 (neutral: between green and SC pace) |
| `race-hazard.scQueueGapMs` | the gap each car keeps to the car ahead in the queue | `ms` [0, 3000] | track (each) | 1, field | the track population's | 800 ± 800 (neutral) |
| `race-hazard.vscPaceFactor` | a VSC lap | `factor` [1, 2] | track (each) | 1, field | the track population's | 1.19 ± 0.15 (today's `vscPaceFactor`, SP4.3) |

- **A neutralised lap replaces the lap formula** (math §2.1 amended): under SC the queue's leader laps at `T_s · scPaceFactor`; a car behind laps at `T_s · scDeltaFactor` until it reaches its slot (`scQueueGapMs` behind the car ahead), then at the queue's pace; under VSC every car laps at `T_s · vscPaceFactor`. No car, driver, tyre, fuel, evolution, wetness, difficulty, race-mode or damage term acts on a neutralised lap; wear and burn keep `wear-terms.neutralised.*`, `fuel.sc`, `.vsc`. A partly neutralised lap mixes the green formula and the neutralised lap by their time shares (as `fuel` mixes burns, `fuel/estimators.ts:14-16`).
- **One shared function** `neutralisedLapMs` (new, `packages/analysis/src/shared/neutralised-lap/`), from `T_s`, the factors, the queue gap and the car's queue state (its gap to the car ahead, whether it is in the queue): the closure, the refined calculators and, at the switch, the simulator all use it (C43).
- **Estimators:** `race-hazard.sc-pace`, `race-hazard.sc-delta`, `race-hazard.sc-queue`, `race-hazard.vsc-pace`; AI stage on AI frames, after `session-levels` (they read `T_s`).
- **What teaches:** fully neutralised laps (neither in-laps nor out-laps), wet ones included (no wetness term acts on a neutralised lap; a wet race's slower SC shows in its session level). A lap is a **queue lap** when the car's gap to the car ahead is at most a knob at both ends of the lap and changed by at most a knob over it (`race-hazard/config.ts`, C47 measuring knobs; never the estimate): queue laps teach `scPaceFactor` and their gaps `scQueueGapMs`; every other fully SC lap teaches `scDeltaFactor` as its closing share at the delta pace plus its queue share at the learned `scPaceFactor` (shares from the car's gaps over the lap, through `neutralisedLapMs`; `sc-delta` reads `scPaceFactor` and runs after `sc-pace`), so no lap is read as a blend (review 3 N8). A lap on which no car ahead exists (the queue's leader) is a queue lap. A race whose only cars are human teaches the four track entries nothing (AI stage on AI frames).
  - **Queue laps chain from the leader** (user, 2026-12-08, TERMS test-phase question b): a car's fully SC lap is a queue lap only when the gap rule holds **and** the car ahead's same lap is a queue lap too; the queue's leader (no car ahead) is one. Two cars still closing up together at the delta pace thus never read as queue laps. Queue-lap status is about positions on track, whoever drives (a human car ahead is a link); only teaching follows the stage's frames. A fully SC lap that is no queue lap and ends with the car still short of its slot is closing for the whole lap (as `neutralisedLapMs`: the delta pace until the car reaches its slot) (supervisor rulings 2026-12-09, TERMS round 2).
- **Refined calculator:** this race's neutralised laps move the four session levels.

### 2.3 R84: a field level for noise entries (math §3.1, §3.2; user, option a)

**Finding.** Within one race the held-out z of every car move together (intra-session correlation: `wear-factors.lapNoise` 0.60, `tyre-pace.lapNoiseMs` 0.46, `fuel.burnFactor.noise` 0.32; ≈ 0 for entries measured against the field). Each driver role's own level absorbs it, so a run cannot learn "this race is noisier" from the other cars.

Pace's pattern (`T` with the field's levels + `p_d` against the field with the driver role's): a **field entry** with the field's levels and a **driver entry relative to the field** with the driver role's level. Every entry keeps one level: the three-kind rule (R34) stands. **The field entry's measure** (review 3 N5): the retired key's per-role statistic exactly as it is measured today (`tyre-pace.lapNoiseMs`: the residual scale of the within-race fit around each lap's state prediction, `tyre-pace/estimators.ts:12-14`; `wear-factors.lapNoise`: centred per driver and compound; `fuel.burnFactor.noise`: around the driver's own session mean), pooled over the session's AI roles as the lap-count-weighted mean of the roles' **log** scatters. The driver factors are fitted in logs, so the AI field's mean log factor is 0 (1×) by construction and the zero point holds. Each new key teaches the sessions its retired key teaches.

| Retired key | Field entry (new key) | Driver entry (new key) |
|---|---|---|
| `tyre-pace.lapNoiseMs` | `tyre-pace.fieldLapNoiseMs` (track each, `ms`, range [0, 1000], kind 1 field, parent the track population's; declared as the retired key's, 500 ± 250, neutral) | `tyre-pace.driverLapNoiseFactor` (driver each, `factor` against the field, kind 1 driver role; AI: zero point `ai-lap-noise-1`; a person: driver defaults'; 1 ± 0.5) |
| `wear-factors.lapNoise` | `wear-factors.fieldLapNoise` (track each, `dimensionless`, range [0, 0.5], kind 1 field, parent the track population's; no race-length condition, as the retired key; declared as the retired key's) | `wear-factors.driverLapNoiseFactor` (driver each, `factor`, kind 1 driver role; AI: zero point `ai-wear-noise-1`; a person: driver defaults'; 1 ± 0.5) |
| `fuel.burnFactor.noise` | `fuel.fieldBurnNoise` (track each, `dimensionless`, kind 1 field, parent the track population's; declared as the retired key's). `fuel.base.noise` stays as it is: a different measure (laps around the session's overall mean, driver levels included, `fuel/estimators.ts:593`) | `fuel.driverBurnNoiseFactor` (driver each, `factor`, kind 1 driver role; AI: zero point `ai-burn-noise-1`; a person: driver defaults'; 1 ± 0.5) |

- **Estimators:** `tyre-pace.field-lap-noise`, `tyre-pace.driver-lap-noise`, `wear-factors.field-lap-noise`, `wear-factors.driver-lap-noise`, `fuel.field-burn-noise`, `fuel.driver-burn-noise`: each field estimator in the AI stage before its driver estimator; each driver estimator reads its field entry's session value (`levelReads`, R40's direction; R88).
- With consistent AI the driver spreads learn small and the field level takes the race's shared part; if races do not shift, the field τ learns ≈ 0. No fixed rule decides it.
- **Racecraft: no field entry** (user, 3a a); its per-race shift is a dead `levelReads` (§6 D11).
- **Refined calculators:** this race's laps move each field entry's session level and each driver entry's level.

### 2.4 R87: stop time is a mixture of discrete levels (user, option a)

**Finding** (`diag.md` §2). The game's routine AI stops fall into three discrete levels, each with about ± 20 ms of jitter: about 2.5 s (14 % of AI stops), 2.9 s (18 %), 3.33 s (68 %), the same shares in every race, no pattern by team, stop number, flag or position; human stops always about 2.5 s. In race 17704413186476131598/1321303722 all 19 AI stops sit at 3.33 s (p ≈ 7·10⁻⁴ for independent stops). The stationary time is measured correctly; the race stays in learning. A normal stop time (`pit-stop.stopMs` ± `pit-stop.noiseMs`) is the wrong shape.

| Key | Meaning | Unit | Profile | Kind, level | Parent | Declared default |
|---|---|---|---|---|---|---|
| `pit-stop.levelMs.<i>` (i = 1, 2, 3; ordered: level 1 < level 2 < level 3) | level i's stationary time | `ms` | track (each) | 1, field | the track population's | 2500, 2900, 3330, each ± 300 (`diag.md` §2; distinct starts, also for the from-neutral check) |
| `pit-stop.levelJitterMs` | a stop's scatter around its level | `ms` | track (each) | 1, field | the track population's | 20 ± 20 (`diag.md` §2) |
| `pit-stop.levelOdds.<i>` (i = 1, 2) | the track's baseline log-odds of level i against level 3 (the race's shift is its session level: a once-per-race draw) | `logOdds` | track (each) | 1, field | the track population's | −1.58, −1.33, each ± 1 (`diag.md` §2's shares) |
| `pit-stop.driverLevelOdds.<i>` (i = 1, 2) | a driver role's log-odds of level i against level 3, relative to the track's | `logOdds` | driver (each) | 1, driver role | AI: zero point `ai-stop-odds-<i>-0` (the AI field's odds are the track's); a person: driver defaults' | 0 ± 2 |

- **The level count (3)** is a declared structure, like the loss curve's knots, not learned. A stop's time = the level drawn (by the track's odds + the race's shift + the role's odds) + jitter; `pit-stop.repairMs` and `.releaseGapMs` stay as they are.
- **Estimators:** `pit-stop.stop-levels` (block `levelMs.*` + `levelJitterMs`: one mixture fit over every routine AI stop, AI stage on AI frames; human stops do not enter the track fit, a person's odds read the levels in the human stage; `blockBecause`: no measurement isolates one level without the others), `pit-stop.stop-odds` (the track's odds; AI stage), `pit-stop.driver-stop-odds` (AI and human stages, reading the track's odds as a session value, R88). One model for humans and AI: a person's odds learn that every human stop sits at level 1.
- **A new statistic family** (math §8.2): **mixture**, a categorical draw with normal components; its observation kind `categorical` (a new `Observation` variant beside `normal` and `counts`, `packages/engine/src/calc/estimator-types.ts:43-45`; supervisor pre-step) carries each stop's level posterior; refinement updates a profile's two odds levels **jointly**, by two-dimensional numeric integration over their (Student-t) levels against the multinomial likelihood of the session's stops (R43's quadrature, as a product rule), never coordinate-wise; the observation's sensitivities to `levelMs.*` and `levelJitterMs` are taken by secants like every other observation's (math §8.1) (review 3 N7); the check scores a stop row by its predictive mixture (PIT).
- **Stop cost:** `StopCost` (`packages/domain/src/analyses/stop-cost.ts:7`, C78) carries the mixture for the stopping car (the three level times, the car's level probabilities, the jitter) in place of one `stationaryMs` ± `spreadMs`; only `stop-cost` and the closure read it.
- **The lane loss's own scatter** (review 3 N3): the lane loss is already net of each stop's measured stationary time (`shared/pit-stretch/index.ts:291`), so `pit-stop.noiseMs` was only a stand-in for the lane's scatter (the Huber cutoff `k·σ` and the variance Σhσ²/(Σh)², `pit-loss/estimators.ts:221-229, 293`; R71). A new entry `pit-loss.laneMs.noise` (track each, `ms` [0, 3000], kind 1 field, parent the track population's; declared 500 ± 500, neutral; teaches races): the robust spread of a session's lane losses around their centre, as `pit-loss.inLapShare.noise`; estimator `pit-loss.lane-noise`, before the lane-loss estimators, which read it for the cutoff and the variance. Supersedes R71's cutoff.
  - **Per condition, pooled** (user, 2026-12-08, CHAIN test-phase question a): a session's green, VSC and SC lane losses are each centred on their own condition's centre; the scatter around those centres is pooled into the one statistic.
- Supersedes R14's per-profile normal stop time (its intent, the stop time differs by who drives, holds through the odds), R62's and R71's `pit-stop.noiseMs`, and basis §2's sentence "stop time is not such a value".
- **Refined calculator:** this race's stops move the track odds' session level and the stopping role's level.

### 2.5 Retired keys and the migration

- **Retired** (with their generated τ keys): `tyre-pace.lapNoiseMs`, `wear-factors.lapNoise`, `fuel.burnFactor.noise`, `pit-stop.stopMs`, `pit-stop.noiseMs`. The entry keys list them under "Retired".
- The profile validator rejects an undeclared key and marks the whole file broken (`apps/bridge/src/profiles/validate.ts:128-130, 138-140`; `store.ts:500-502`): a **one-time migration** in `apps/bridge/src/profiles/migrate/` drops retired keys and their τs from every profile file on load, keeping a dated `.bak` (the default-workbooks pattern).
- **Readers move to the new keys:** `tyre-pace.lapNoiseMs` (car-pace, driver-pace, track-evolution, tyre-warmup, tyre-pace's loss scale), `wear-factors.lapNoise` (wear-factors, `wear-terms/estimators.ts`), `fuel.burnFactor.noise` (the burn-factor estimator), `pit-stop.stopMs`/`.noiseMs` (stop-cost and the closure → the mixture; pit-loss's lane loss → `pit-loss.laneMs.noise`; the pit-stop estimators; `apps/ui/src/widgets/garage/fixtures.ts`).

## 3. R85: every profile has a value; a track file is a parent layer (user, Q2 a, decision 2 a)

- **Every profile gets a value in learning:** every profile of the entry's type in the profile store when learning runs (C62a: one run fits every profile), deferred entries excepted (R57); with no data of its own its estimate = its parent ± its spread (C86); the per-race-length path writes it too (§6 D5). The held-out check scores those rows like any other: it tests what a run reads on a new track or compound. Plan-2 ruling Q3 a ("no row, counted in skipped", handoff-plan-2:320) is void.
- **The file layer** (user's design), for the entries whose declared default comes per track from the track file: today `pit-loss.laneMs.green`, `.vsc`, `.sc` and `pit-loss.inLapShare` (`pit-loss/entries.ts:42, 62`; `race-hazard`'s are research defaults, not file values):
  ```
  track population    <key>.fileCorrection (kind 3: a learned correction of a committed file's statements; factor, parent 1×; for inLapShare logOdds, parent 0)
                      <key>.fileTauBetween (the spread of filed tracks around their corrected file value)
        ↓
  the track's file value (the per-track statement, like a rating)
        ↓
  a filed track's own value: its races, pulled toward  file value × fileCorrection ± fileTauBetween
  ```
  Declared: `fileCorrection` 1 ± 0.375 (`factor`; `inLapShare`: 0 ± 1.5 `logOdds`), neutral (supervisor ruling 2026-12-10: catalogue minimum range / 4); `fileTauBetween` as the entry's `tauBetween` default. A file value is an input like a rating: the from-neutral check keeps it and starts `fileCorrection` at its neutral 1× (0).
  `<key>.tauBetween` keeps its meaning: the spread of tracks without a file value around the population's value, their parent. The population's value learns from every track's races (filed ones included, as today); with every committed track file holding pit defaults it serves a track id without a valid file (`view.track` `notApplicable`, C62b). A value pulled toward a file value records that file value's fingerprint in its provenance (C62a), so regenerated track files (§4) mark it stale.
- **Open, for the simulator-switch session:** the same layer for AI pace, a learned `β` correcting the rating guess instead of the declared `β_guess` (R60); the user decides there.

## 4. R86: the track files' lane loss (supervisor change, before FIXRUN5's test phase)

- `defaults.pitLossMs.*` stays what it is (the real-F1 total stop loss; the stop-cost path reads it as the whole stop until the switch).
- **A new field** `defaults.pitLaneLossMs.{green,vsc,sc}` in `TrackData` (domain, C78), optional when a file is parsed (as `pitLossInLapShare`, `track-file.ts:255`), so old recordings' track sidecars still replay (C59, C62b): the lane loss = the real total − the real stationary median of the same OpenF1 stops, written by the track-file generator (outside pitwall); for VSC and SC the lane loss against a neutralised field (what the entry measures: `pit-loss/entries.ts` FILE_NOTE, research 26 §7b.6). The supervisor regenerates `data/tracks/*.json`.
- `pit-loss.laneMs.*`'s declared `field` points at `defaults.pitLaneLossMs.*`; its declared spread returns to an honest one (FIXRUN5, the unit's `FILE_NOTE`): green ± 1 s; VSC and SC ± 2 s, their file value the green lane loss (user, 2026-12-08, decision a: against a neutralised field the game's lane loss reads about as green, research 26 §7b.6, Singapore VSC 19.1 s; one track backs it). The generator writes `.vsc` and `.sc` as the green lane loss (pitwall-trackdata cd98710); the real-F1 0.55 × / 0.45 × ratio stays in `defaults.pitLossMs.*` only.

## 5. Checks of the new terms

- **Held-out check:** every new kind-1 entry gets rows (D1's predictive); the mixture's stop rows by PIT (§2.4).
- **Closure** (D14): start windows test `race-start.*`; neutralised windows test R83's terms through `neutralisedLapMs`; stop windows the stop mixture.
- **Speed:** the closure's per-window self-observation (D6) keeps the Euler closure within 40 min on 40 threads (today 26 min) and the local smoke's closure (14 recordings, one thread) within 600 s (today 388 s, 2026-12-07); a `closure.budget.test.ts` holds the closure world's fold to a number the test phase measures on main and writes into the test, at most 2× it (a budget test, `pnpm test:budget`; never a timer in an ordinary test).

## 6. The defects FIXRUN5 fixes (within the spec as it stands)

| # | Defect | Where | Fix |
|---|---|---|---|
| D1 | The held-out check scores a row against the parameter spread only, not the new session's predictive (math §3.1, §13) | `apps/bridge/src/profiles/check/held-out.ts` `zOf` :57-63, `foldRows` :207-215; normal `Z80` :16, :486 | predicted = R35's new-session start (`sessionValue(learned, termVar, the fold's τs at the held setting, [], 'new')`, `shared/refine/index.ts:241`) on the level's scale; the observation's variance convolved with that t predictive (ν); coverage by PIT from it |
| D2 | Count entries never compared (retirement, big mistake, SC, VSC) | `held-out.ts:210`; no rate check exists | per held race and profile: N given exposure E from the fold's rate at `#rl` ± its total on the log scale, mixed over its round and session τ (t, ν; the refinement's quadrature); randomised PIT, coverage80 = share in [0.1, 0.9]; meanAbs = \|N − E·λ̂\|; a pooled line ΣN against ΣE·λ̂ |
| D3 | `driver-pace.raceMode` never learned | `driver-pace/estimators.ts:1232-1235` (`pushRounds` from the same statistic) with `teaches: ['race']` (`entries.ts:60`; `chain.ts:478`) | a race teaches when its round has a push session, decided independently of what the chain combines (R88's `levelsAt: 'roundPush'` session values); a chain-level test with push sessions and a race |
| D4 | `track-evolution.evolution` and γ never learned | `chain.ts:476-480` groups roots by sessions; `:752` drops a block not wholly owned | a block's entries fit as one group over the union of their sessions; `teaches` gates which sessions move each value (`track-evolution/estimators.ts:191,254`); never a partial block |
| D5 | The per-race-length path learns no population value and none for a profile without data | `chain.ts:731-752, 785-805` | a population learns from the profiles below it (C62a), its own parent its declared default (the root); a profile below pools toward its parent with the learned `tauBetween`; a profile without data gets its parent ± spread (R85) |
| D6 | A held race never observes its own levels (closure: Singapore's `T` at the declared 100 s) | `chain.ts:1093`; `:1169` | R88: a held session observes itself as every session does, **as of each window's start** (only its laps before the window, as a run at that moment), so the closure stays out of sample; the stale comment at `shared/closure/learned.ts:5-7` goes |
| D7 | Stops under SC/VSC uncosted inside neutralised windows | `shared/closure/index.ts:144-159` | the stop's cost for its own condition (`pit-loss.laneMs.sc/.vsc`, the stop mixture) subtracted inside the neutralised window |
| D8 | Kind-2 wear spreads count laps | `wear-factors/estimators.ts:253-260` (`glsValue(groups, {round: 0, session: 0})`); the check scores `wear-factors.tyre` / `.trackCorrection` rows apart from their term | (user, decision 3 a) a new estimator `wear-factors.field-swing` runs first and owns `wear-factors.trackCorrection.<c>.tauRound` and `.tauSession` (per track and compound; moved from `wear-factors.track-correction-<c>`, as `session-levels.base.tauSession` belongs to `session-levels.tau-session`), learned from the race-to-race scatter of the field's wear against the game's rate at that track; `wear-factors.tyre`, `.overall` and each `trackCorrection.<c>` then weight each race by 1/(v + τ²); a kind-2 row is scored at its term with the term's spread (R45) |
| D9 | `df` 0 on every row of `wear-factors.*` and `fuel.burnFactor` | their estimators' `value()` | `df` from the sessions the value rests on |
| D10 | Closure reporting | `shared/closure/index.ts:328-334`; `--json` holds only the summary | per-row detail in `--json` (per stop: lane, stationary, remainder); the ± and an effective n by session |
| D11 | Racecraft never reads the race's pass difficulty (a dead `levelReads`; shift ≈ track difficulty − the race's own, slope about 1; `diag.md` §1) | `race-interaction/estimators.ts:156, 214` read `numberOf(read, e.track, DIFFICULTY_KEY)` without the session; `levelReadOf` returns a session value only for a session (`chain.ts:342-353`); `observe` merges one track's rows across sessions (`:203-216`) | read the difficulty per session (`read(e.track, DIFFICULTY_KEY, e.ref)`) in `estimate` and `observe`; `observe` observes each session on its own; in a run by R88 (no `raceOnly` round read) |
| D12 | Report quirks | `held-out.ts:444-449` `rootKey` files `session-levels.tauSession`'s values under `session-levels.levels`; `roleOf` :463 labels `driver:defaults` and `driver:ai-population` rows `none` | the estimator's own entry set; population rows labelled by their stage |
| D13 | Coverage error understated | rows cluster by session (5–16 held sessions per estimator) | a per-session (cluster) coverage beside the row coverage |
| D14 | The closure's window table points at no term for starts and neutralised laps | `shared/closure/index.ts:83-91` (`ENTRIES`) | start → `race-start.*`; neutralised → R83's keys; stop → the stop mixture; stintStart drops `tyre-warmup.*` on race laps 1–2 |
| D15 | Big mistakes never counted: the yellow, SC or VSC a car's own incident raises masks it (13 mini-sectors over 5 s in the stored races, all classified neutralised; about 11 own or contact; `diag.md` §4) | `mistakes/calculator.ts:115-116`, `mistakes/fold.ts:229-239` (neutralised when a yellow covers any frame of the segment); `incident-rates/counts.ts:107` | (review 3 N4: the projection holds mini-sector crossings, not the frame a loss began) a mini-sector is **neutralised** if a neutralising span (the projection's `situationAt`, C26) covers its start frame; one in which a span opens is own or contact **only when its loss is big** (the masked case: the car's own incident raised the flag), else neutralised; one no span touches is classified as today |
| D16 | Stale per-session statistics after a measure change | the statistics cache key holds the estimator version (`chain.ts:235`) | bump the version of every estimator whose `measure` or input changes: `tyre-warmup` (race lap 2), `race-interaction` (D11), `incident-rates` (D15's input), `pit-stop`, `pit-loss` (the stop variance), `wear-factors` (D8), `fuel`, `tyre-pace`, `driver-pace` (D3), `track-evolution` (D4) |

## 7. Supervisor pre-steps before the test phase (C78, C81)

- Domain: `EntryUnit` `msPerSlot`; a parent-reference variant for a file value (`profiles.ts`, beside `'rating'`; the contract change fe4a3f36); the `grid` fact type; `TrackData.defaults.pitLaneLossMs` (optional); `StopCost`'s mixture; `LapState`'s race-start state where supervisor-owned.
- Engine: the `categorical` observation kind and the estimator's `levelsAt` field (`estimator-types.ts`); the `grid` recorder's registration where it is engine core.
- Analysis shared: `shared/entries/zero-points.ts` `ai-start-0`, `ai-lap-noise-1`, `ai-wear-noise-1`, `ai-burn-noise-1`, `ai-stop-odds-1-0`, `ai-stop-odds-2-0` (one per key, 2026-12-08); the unit id and feature for `race-start`; the R83 queue knobs' config declaration.
- Data: the regenerated track files (R86).
- The docs of §9.

## 8. Data checked (`reports/run5/diag.md`)

- Race 17704413…: real game behaviour, stays in learning (R87).
- Lap-1 timing from lights out (R82); no pit-lane start in today's data.
- Big mistakes masked by their own yellow (D15).
- Racecraft's dead `levelReads` (D11).
- Still to look at: sessions `3233744252232662410` (among the worst rows of several estimators) and `12222384041365312312` (fuel base noise 0.099 against 0.020).

## 9. Amendments once approved

- **Math §2.1:** the start term (R82); a neutralised lap replaces the formula (R83); the noise terms' field part (R84).
- **Math §2.4, §4.2:** stop time as a level mixture (R87); the file layer's rows (R85); the new entries' parents and zero points.
- **Math §3.2:** table rows for every new entry and the retired keys; kind 3 includes a learned correction of a committed file's statements (`fileCorrection`).
- **Math §6.1:** the six new zero points (the stop odds one per key).
- **Math §4.2** ("In learning, E … and the driver levels learn from push sessions only, so race mode never enters them"): replaced by R88's order (race mode first, every race observation subtracts the stage's learned race mode).
- **Math §8.2:** the mixture family and its joint odds refinement; **§9.4:** R88's observation rule, race mode first, race mode's declared `roundPush` read; **§15:** the new numbers (diag §2, §3).
- **Entry keys:** every new key (`pit-loss.laneMs.noise` included), `<key>.fileCorrection` and `<key>.fileTauBetween` as generated population entries of each file-defaulted entry, the retired keys, the unit `msPerSlot`; "Known limits" (stop time, σ_stop) updated.
- **Basis spec §2:** stop time (R87), the observation rule (R88).
- **Decisions:** R82–R88 rows; R14, R62's `pit-stop.noiseMs`, R71 (σ_stop and the lane-loss cutoff) and plan-2 ruling Q3 a superseded.

## 10. Not decided here (open)

- The fresh-set pace on stint laps 1–3 and the out-lap's tyre part (closure stintStart field −0.6…−1.6 s; track-15 stops −1.7…−3.6 s against the field): sliced by set age and wear in the confirming Euler run, before any change.
- Racecraft's observation variance assumes independent zones (`race-interaction/curve.ts:45,53`); a cluster-robust variance per battle if the confirming run still shows over-dispersion.
- `τ_round` = `τ_session` where a round holds one session with data (pit stop, driver pace, racecraft, the new race-only terms): not separable with today's data (a data gap).
- A red-flag standing restart's laps (R82).
- Mistakes on race laps 1–2 cannot be detected: lap 1 is never clean and the reference uses earlier clean laps only (`mistakes/fold.ts:149, 165`).
- The human stage is unchecked: no person profile and no human rows in the run5 data (research-spreads); the from-neutral check gives bit-identical results to plain for burn noise, wear lap noise and stop time because their declared defaults already are the neutral starts (nothing to fix); R87's levels now start apart from neutral and are exercised.
- AI pace's learned `β` (R60; §3), for the simulator-switch session.
