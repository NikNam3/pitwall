# The race model's entry keys (Plan 1 F8, 2026-11-22; Plan 2 P0, 2026-11-24)

Status: binding. The keys below are the catalogue's (`packages/analysis/src/<unit>/entries.ts`, collected into `ALL_ENTRIES` by `pnpm gen`, `packages/analysis/src/shared/entries/`). The design (`2026-11-20-race-model-profiles-design.md`) and the math (`2026-11-22-race-model-math.md`) name entries descriptively; those names are not keys. Plan 2's briefs cite this file. Once in a profile file or a snapshot sidecar a key never changes meaning or unit (C62a): a changed meaning is a new key. The test `packages/analysis/test/shared/entries.test.ts` keeps this file and the catalogue in step, both ways; its tables list every key but the per-setting `<key>#<rl>` keys and their spreads, which the rules below describe. **Run5 revision** (`2026-12-07-race-model-run5-revision.md`, revision 5, approved by the user 2026-12-07; R82–R88): the keys it adds are listed under "Added by the run5 revision", the keys it retires under "Retired"; FIXRUN5 moved the added keys (with their generated keys) into §1–§4 and dropped the retired rows there together with the catalogue, so the test keeps both in step.

## Rules

- **Keys** are `<owner unit>.<name>[.<qualifier>]`. One owner unit per estimator task of Plan 2 (C80); each entry names its estimator, `<owner unit>.<estimator>`.
- **Units.** Pace offsets in `pctLap`: fractions of the track's base lap (0.0044 = 0.44 %); slopes per rating or difficulty point in `perPoint` (fractions of the lap per point; negative: a higher rating or difficulty is faster); wear factors and the neutralised factors as factors (1 = the game's rate, or green); lap 1's grid slope in `msPerSlot` (ms per grid slot behind slot 1: `race-start.gridSlopeMs`; a new `EntryUnit`, C78; run5 revision §2.1 (R82)); everything else in the units of C4. The unit list is `EntryUnit` (`packages/domain/src/profiles.ts`). Multiplicative entries use `factor`, fitted in logs; `logFactor` stays unused (run5 revision).
- **Kinds** (math §3.2, R34; column "Kind" of §1): **1** a term with its own level (the field's on a track, tyre or field entry, a driver role's on a driver entry), with a round and a session spread; **2** a value inside a kind-1 term (`in` names the term, R45: `track-evolution.fuelEffect` → `track-evolution.evolution`; `car-pace.offset`, `driver-pace.raceMode`, `driver-pace.difficultySlope`, `session-levels.difficultySlope` → `driver-pace.offset`; `wear-factors.tyre` and `wear-factors.trackCorrection` → `wear-factors.trackCorrection.<compound>`, the compound's key at use); **3** a model spread (every τ), a game statement or what one fixes (`tyre-pace.*`, `ratings.*`), or a population value without a level (`driver-pace.ratingGuess`, learned within teams, R89); **deferred** a wet value not learned for now (R31, R57: `wet-pace.*`, `track-wetness.*`, `wear-terms.dryingPerS`, `.heatPerC`; every value of `tyre:7`, `tyre:8` and `wear-factors.trackCorrection.7`, `.8` is deferred too, by profile and by key: `isDeferred`). In a run only kind-1 levels move. A kind-1 entry's level unit (`levelUnit`) is `pctLap` for `session-levels.base` and logs (`dimensionless`) for the positive values and the entries fitted in logs (wear, fuel, rates).
- **Generated entries** (`packages/analysis/src/shared/entries/tau.ts`, from each entry's `kind`, `between` and conditions; never part of a stored value, `ProfileValue` has no level field):
  - kind 1: `<key>.tauRound` (the round level's spread, τ_v,W) and `<key>.tauSession` (the session level's, τ_v,S) on **every profile of the entry's type** (scope `each`, populations included), each profile's own, its parent its population's same key (an AI driver's `driver:ai-population`, a person's `driver:defaults`, a track's, car's or compound's its type's population; R61), so each with `<key>.tauRound.tauBetween`, `<key>.tauSession.tauBetween` on the population (the spread of log τ between profiles, in logs). The generator makes no τ the catalogue declares by name: `session-levels.base`'s are `session-levels.base.tauSession` (τ_S) and `.base.tauRound` (τ_W), each track's own toward the global value on `track:population` (scope `each`, R61), with their `.tauBetween` (the spread of log τ between tracks) declared by name too;
  - an entry with a parent other than a root (`between`): `<key>.tauBetween` (how profiles of one kind differ around their parent) on its type's population;
  - a driver entry's population entries are held by `driver:ai-population` and `driver:defaults` (`holders`, both in §1's Holder column; the AI one learned in the AI stage from AI drivers, the defaults one in the human stage from persons, so the cut holds; R61, review K9, N3) when it acts on both kinds of frames, by `driver:ai-population` alone when the game makes it AI-only (`frames: 'ai'`). No `.ai`/`.human` suffix: the holding population says which;
  - an entry the race-length setting acts on (condition `raceLength`, R68: `tyre-pace.lossPerPct`, `tyre-pace.lossScale` (R80), every `wear-factors.*`, `wear-terms.neutralised.*`, `fuel.base`, `.burnFactor`, `.sc`, `.vsc`, `track-evolution.evolution`, `.fuelEffect`, `race-hazard.sc`, `.vsc`, `incident-rates.retirement`, `.bigMistake`, `driver-pace.raceMode`): `<key>#<rl>` for the six settings (`veryShort`, `short`, `medium`, `mediumLong`, `long`, `full`), each with the pooled key's estimator, kind, unit, teaches and declared default, its parent the pooled key, its spread `<key>.raceLengthBetween` on the population (a neutral weak prior, learned once over every profile of the key; a rate's, unit `perLap` or `count`, in logs on the log-rate (R43): `dimensionless`, [0, 1], 0.25 ± 0.25, and each `<key>#<rl>`'s declared spread widened there, √(spread² + (value · between)²)); for kind 1 also each setting's own `<key>#<rl>.tauRound`, `.tauSession` (with their `.tauBetween`; R74). The pooled key keeps its own τs (R77); a session with an unknown setting reads the pooled value. These per-setting keys are not listed below;
  - **the file layer** (run5 revision §3 (R85)): each entry whose declared default comes per track from the track file (`from: file`; today `pit-loss.laneMs.green`, `.vsc`, `.sc`, `pit-loss.inLapShare` and `pit-loss.stretchEnd`) has `<key>.fileCorrection` (kind 3: a learned correction of a committed file's statements; `factor`, parent 1×, declared 1 ± 0.375, neutral; for `pit-loss.inLapShare` `logOdds`, parent 0, declared 0 ± 1.5; catalogue minimum range / 4: supervisor ruling 2026-12-10, confirmed by the user 2026-12-11, Q2 a) and `<key>.fileTauBetween` (the spread of filed tracks around their corrected file value; declared as the entry's `tauBetween` default) on `track:population`; a filed track's own value is pulled toward `file value × fileCorrection ± fileTauBetween`, and records that file value's fingerprint in its provenance (C62a). `<key>.tauBetween` keeps its meaning: the spread of tracks without a file value around the population's value, their parent. The from-neutral check keeps the file value and starts `fileCorrection` at 1× (0);
  - every generated value is declared neutral (ruling F8 Q6): a spread in the entry's unit on [0, half its range], a quarter of that ± itself; in logs on [0, 1], 0.25 ± 0.25; the spread of log τ on [0, 2], 0.5 ± 0.5. Research τs are only expected values (§2). Each generated entry belongs to its entry's estimator. Provisional until P1's generator tests.
- **Parents** are not catalogue fields: §3 lists the parents each estimator must declare (`Estimator.parents`, contract change 4; math §4.2 row by row), checked by M1's `checkEstimator` (no data → the parent). Every entry with a parent other than a root has a `tauBetween`; an entry whose parents are all roots has none.
- **Declared defaults** follow the amended default rule (run log, user 2026-11-22): `from` is `file` (a committed track or ratings file, per thing; on the track population: the mean of the field over the committed track files that hold it, the declaration's spread, `unknown('notApplicable')` where none holds it, source "track files: mean of <field> over N files"; supervisor ruling POPFILE, user 2026-11-26), `ratingsMean` (the grid's mean of a ratings-file field: `ratings.paceRef`, R70), `ratingsSd` (the grid's standard deviation of a ratings-file field over the drivers it rates, the population sd, n denominator: `ratings.paceSd`, math §4), `game`, `literature`, `research` (with its section) or `neutral`. A research default's spread covers how much the profiles it serves may differ (AI against human included) plus the variation between sessions and rounds, never a standard error (§4). A neutral default is wide (the entry's range / 4 or more). A spread of 0 only on ratings-file defaults (and their grid mean and standard deviation). One declared default per entry; differences between AI drivers and persons are learned, never declared.
- **File-based defaults** name their `field` (supervisor ruling, M4): in a track file, a dot path into `TrackData` that steps through the `Known` and `TrackDefault` wrappers (`defaults.pitLossMs.green`, `defaults.pitLossInLapShare`); in a ratings file, the bare name of a `DriverRatings` field (`overall`, `pace`, `awareness`, `experience`, `racecraft`). A `null`, missing or unknown value resolves to `unknown('notApplicable')`; a track file lacking it is left out of the track population's mean.
- **Neutral starts** (the from-neutral check, `--from-neutral`, M11; Plan 2's held-out checks; Plan 3's first learning): offsets 0, factors 1×, rates and slopes 0, absolute quantities (times, burns, durations) the middle of their range, each τ its own wide prior; spreads at least the range / 4. The ratings stay game-stated. Learning from these must rediscover the expected values (§2).
- **Expected values** (§2) are what our research found, with the source, or "none known yet": never used by the model, only by the checks.

## Zero points

`packages/analysis/src/shared/entries/zero-points.ts` (`ZERO_POINTS`, design §6, math §6.1): constraints, never stored values or declared defaults.

| Id | Key | Value | On |
|---|---|---|---|
| `car-sum-0` | `car-pace.offset` | 0 | the mean over the reference set `f1-25-teams` (`car:0` … `car:9`, `TEAM_IDS`), kept exactly; T is the average car with an r_ref driver at AI difficulty 90 in the base state |
| `tyre-c3-0` | `tyre-pace.freshOffset` | 0 | the profile `tyre:18` (C3), kept exactly |
| `slick-wet-1` | `wet-pace.slope` | 1 | the kind `slick`, kept exactly (definition of the wetness scale) |
| `ai-wear-1` | `wear-factors.driver` | 1 | the parent of every AI driver's value |
| `ai-racecraft-0` | `race-interaction.racecraft` | 0 | the parent of every AI driver's value |
| `track-wear-1` | `wear-factors.trackCorrection` | 1 | the parent of every track's value |
| `ai-start-0` | `race-start.driverMs` | 0 | the parent of every AI driver's value: the AI field's start is 0 (run5 revision §2.1 (R82)) |
| `ai-lap-noise-1` | `tyre-pace.driverLapNoiseFactor` | 1 | the parent of every AI driver's value (run5 revision §2.3 (R84)) |
| `ai-wear-noise-1` | `wear-factors.driverLapNoiseFactor` | 1 | the parent of every AI driver's value (run5 revision §2.3 (R84)) |
| `ai-burn-noise-1` | `fuel.driverBurnNoiseFactor` | 1 | the parent of every AI driver's value (run5 revision §2.3 (R84)) |
| `ai-stop-odds-<i>-0` | `pit-stop.driverLevelOdds.<i>` | 0 | the parent of every AI driver's value: the AI field's odds are the track's (run5 revision §2.4 (R87)) |

Notes, not zero points: AI pace is at `r_ref`, the rating parent's reference (the builder's choice, recorded with every value, design §5); the difficulty slope's reference is AI difficulty 90.

## Renames from the design and math names

| Design / math name | Key |
|---|---|
| β_guess, the AI drivers' rating guess (math §5.2, R60; the per-kind rating slopes and the `rating-slope` unit are dropped) | `driver-pace.ratingGuess` |
| r_ref, the rating parent's reference (R70) | `ratings.paceRef` |
| τ_S, τ_W (math §3; Plan 1's `session-levels.tauS`, `session-levels.tauW`) | `session-levels.base.tauSession`, `session-levels.base.tauRound` |
| `pace.freshOffset`, `loss.perPct` (math §7.1) | `tyre-pace.freshOffset`, `tyre-pace.lossPerPct` |
| `wear.factor` (math §7.1) | `wear-factors.tyre` |
| `wear.dryingPerS`, `wear.heatPerC`, `neutralised.wearFactor` (math §7.1) | `wear-terms.dryingPerS`, `wear-terms.heatPerC`, `wear-terms.neutralised.sc`, `wear-terms.neutralised.vsc` |
| `wet.slope` (design §4, math §7.1) | `wet-pace.slope` |
| `warmup.lap1`, `warmup.lap2` (math §7.1) | `tyre-warmup.lap1`, `tyre-warmup.lap2` |
| `pit-loss.stopMs`, `pit-loss.stopNoiseMs` (the dropped pilot) | `pit-stop.stopMs`, `pit-stop.noiseMs` (both retired: run5 revision §2.5) |
| the per-AI-driver difficulty deviation, `difficultyDeviation` (math §5.4) | `driver-pace.difficultySlope` |
| `rating.pace`, `rating.awareness`, `rating.racecraft`, `rating.experience` (math §5.1) | `ratings.pace`, `ratings.awareness`, `ratings.racecraft`, `ratings.experience` (and `ratings.overall`) |

Compound qualifiers are the game's actual compound ids, as in `tyre:<id>`: 16 C5, 17 C4, 18 C3, 19 C2, 20 C1, 21 C0, 22 C6, 7 inter, 8 wet.

## Known limits

- An AI driver's `driver-pace.offset` declared default is `driver-pace.ratingGuess · (ratings.pace − ratings.paceRef)` (R70), computed from the ratings file (M5's `declaredValue`); until then it resolves as declared in §2.
- `driver-pace.ratingGuess` is learned (R89; estimator `driver-pace.rating-guess`, population `driver:ai-population`, AI stage, from within-team differences, chain order before `car-pace`); its declared default (§2) is the research β_guess, its parent. The declared rating default above keeps the declared β_guess: an AI driver first seen after the last learning run reads it until the next learning run gives it a value through the learned β (R85, B9 a).
- σ_stop is retired (run5 revision §2.4 (R87); supersedes R71): a stop's stationary time is a mixture of three track levels (`pit-stop.levelMs.<i>`) with a jitter (`pit-stop.levelJitterMs`), the level drawn by the track's odds, the race's shift and the driver role's odds; the lane loss's Huber cutoff and variance read the lane's own scatter `pit-loss.laneMs.noise`.
- Stop time is the game's behaviour by who drives (the game's crew is faster for a human-driven car): it differs through the driver role's stop-level odds (R87; R14's intent); a person's odds learn that every human stop sits at level 1. The level count (3) is a declared structure, not learned.
- The track files' pit-loss defaults (`defaults.pitLossMs.*`) are real-F1 total losses (they hold the real stationary time) and neutralised losses against a free-running field; the lane loss is measured over the stretch against the field (R10). Their spreads are wide (§2) until a track file field holds the lane loss itself: run5 revision §4 (R86) adds `defaults.pitLaneLossMs.{green,vsc,sc}` (green: the real total less the real stationary median of the same stops; VSC and SC: the green lane loss, user 2026-12-08), which `pit-loss.laneMs.*`'s `field` then points at, its declared spread ± 1 s green, ± 2 s VSC and SC (FIXRUN5).
- The SC and VSC hazards are one rate per lap each; the track files' lap-1 chance and lap-fraction shape are not entries.

## Retired

Run5 revision §2.5 (R84, R87) and the simulator switch (`tyre-pace.lossPerPct`, plan Task G), with their generated τ keys (`.tauRound`, `.tauRound.tauBetween`, `.tauSession`, `.tauSession.tauBetween`, `.tauBetween`). A retired key is never declared again with another meaning (C62a). FIXRUN5's catalogue dropped them and their rows in §1–§4 (this list keeps them); a one-time migration (`apps/bridge/src/profiles/migrate/`) drops them and their τs from every profile file on load, keeping a dated `.bak`.

| Retired key | Replaced by |
|---|---|
| `tyre-pace.lapNoiseMs` | `tyre-pace.fieldLapNoiseMs` (field) and `tyre-pace.driverLapNoiseFactor` (driver role against the field), R84 |
| `wear-factors.lapNoise` | `wear-factors.fieldLapNoise` and `wear-factors.driverLapNoiseFactor`, R84 |
| `fuel.burnFactor.noise` | `fuel.fieldBurnNoise` and `fuel.driverBurnNoiseFactor`, R84 (`fuel.base.noise` stays: a different measure) |
| `pit-stop.stopMs` | the stop mixture: `pit-stop.levelMs.<i>`, `.levelJitterMs`, `.levelOdds.<i>`, `.driverLevelOdds.<i>`, R87 |
| `pit-stop.noiseMs` (σ_stop) | the stop mixture's jitter; the lane loss's cutoff and variance: `pit-loss.laneMs.noise`, R87 |
| `tyre-pace.lossPerPct` (with `.tauBetween`, `.raceLengthBetween` and its `#<rl>` keys) | the wear part `tyre-pace.lossScale × tyre-pace.lossCurve.<knot>` (R80); `tyre-model`'s loss per % = the curve's slope at the wear now, its per-corner rates by R90's corner shares; retired at the simulator switch (Task G: entries, neutral row, migration); its rows in §1–§4 stay until Task G's catalogue drops them |

Readers move to the new keys (run5 revision §2.5): `tyre-pace.lapNoiseMs` (car-pace, driver-pace, track-evolution, tyre-warmup, tyre-pace's loss scale), `wear-factors.lapNoise` (wear-factors, `wear-terms`), `fuel.burnFactor.noise` (the burn-factor estimator), `pit-stop.stopMs`/`.noiseMs` (stop-cost and the closure → the mixture; pit-loss's lane loss → `pit-loss.laneMs.noise`; the pit-stop estimators; the garage widget's fixtures).

## Added by the run5 revision

Run5 revision §2–§3 (R82–R87). FIXRUN5 declared them in the catalogue; their rows are in §1 (keys), §2 (defaults and expected values), §3 (parents) and, for a research default, §4, each kind-1 entry with its generated τ keys by the rules above (this table keeps the revision's statement, except the neutral spreads the supervisor widened to the catalogue's minimum, each marked; the user confirmed them 2026-12-11, Q2 a, review decisions §3.22); `–` = not stated by the revision, set by FIXRUN5's catalogue. Every new entry is learned in the chain's two stages: a track or tyre value on AI-driven frames in the AI stage, an AI driver's in the AI stage, a person's and driver defaults' in the human stage.

| Key | Meaning (run5 revision) | Owner unit | Profile type | Scope | Holder | Frames | Kind | Estimator | Unit | Range | Declared default | Parents |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `race-start.lap1Ms` | race lap 1's extra time at grid slot 1 (§2.1, R82) | `race-start` | track | each | – | – | 1 | `race-start.lap1` (block with `race-start.gridSlopeMs`) | ms | – | 1500 ± 3000 (research: run5 closure, per lap +1.4…+3.1 s); expected none known yet | track = track:population · same; trackPopulation = null |
| `race-start.gridSlopeMs` | lap 1's extra time per slot behind slot 1: `lap1Ms + gridSlopeMs · (slot − 1)` (§2.1, R82) | `race-start` | track | population | `track:population` | – | 2 (in `race-start.lap1Ms`'s term) | `race-start.lap1` | msPerSlot | – | 384 ± 200 (research: `diag.md` §3); expected 384, never in a test | 0 |
| `race-start.lap2Ms` | race lap 2's extra time (§2.1, R82) | `race-start` | track | each | – | – | 1 | `race-start.lap2` | ms | – | 1500 ± 3000 (as `lap1Ms`) | track = track:population · same; trackPopulation = null |
| `race-start.driverMs` | a driver role's own start, against the field's lap 1 at its slot (§2.1, R82; one event per race, its levels at the population's τ) | `race-start` | driver | each | – | both | 1 | `race-start.driver` | ms | – | 0 ± 2500 (catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | aiDriver = zeroPoint ai-start-0; person = driver:defaults · same |
| `race-hazard.scPaceFactor` | the SC queue's lap, a factor of the race's base lap `T_s` (§2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-pace` | factor | [1, 2] | 1.27 ± 0.15 (today's `scPaceFactor`, SP4.3) | track = track:population · same; trackPopulation = null |
| `race-hazard.scDeltaFactor` | the lap a car runs while it closes up to the queue (§2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-delta` | factor | [1, 2] | 1.10 ± 0.25 (neutral: between green and SC pace; catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | track = track:population · same; trackPopulation = null |
| `race-hazard.scQueueGapMs` | the gap each car keeps to the car ahead in the queue (§2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-queue` | ms | [0, 3000] | 800 ± 800 (neutral) | track = track:population · same; trackPopulation = null |
| `race-hazard.vscPaceFactor` | a VSC lap, a factor of `T_s` (§2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.vsc-pace` | factor | [1, 2] | 1.19 ± 0.15 (today's `vscPaceFactor`, SP4.3) | track = track:population · same; trackPopulation = null |
| `tyre-pace.fieldLapNoiseMs` | the field's clean-lap scatter around its state's prediction, pooled over the session's AI roles (§2.3, R84) | `tyre-pace` | track | each | – | – | 1 | `tyre-pace.field-lap-noise` | ms | [0, 1000] | 500 ± 250 (neutral; declared as the retired key's) | track = track:population · same; trackPopulation = null |
| `tyre-pace.driverLapNoiseFactor` | a driver role's lap scatter against the field's (§2.3, R84) | `tyre-pace` | driver | each | – | both | 1 | `tyre-pace.driver-lap-noise` | factor | – | 1 ± 1.2 (catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | aiDriver = zeroPoint ai-lap-noise-1; person = driver:defaults · same |
| `wear-factors.fieldLapNoise` | the field's log scatter of one lap's wear around its prediction, centred per driver and compound, pooled over the session's AI roles (§2.3, R84); no race-length condition, as the retired key | `wear-factors` | track | each | – | – | 1 | `wear-factors.field-lap-noise` | dimensionless | [0, 0.5] | declared as the retired key's | track = track:population · same; trackPopulation = null |
| `wear-factors.driverLapNoiseFactor` | a driver role's wear scatter against the field's (§2.3, R84) | `wear-factors` | driver | each | – | both | 1 | `wear-factors.driver-lap-noise` | factor | – | 1 ± 1.2 (catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | aiDriver = zeroPoint ai-wear-noise-1; person = driver:defaults · same |
| `fuel.fieldBurnNoise` | the field's log scatter of a lap's burn around the driver's own session mean, pooled over the session's AI roles (§2.3, R84) | `fuel` | track | each | – | – | 1 | `fuel.field-burn-noise` | dimensionless | – | declared as the retired key's | track = track:population · same; trackPopulation = null |
| `fuel.driverBurnNoiseFactor` | a driver role's burn scatter against the field's (§2.3, R84) | `fuel` | driver | each | – | both | 1 | `fuel.driver-burn-noise` | factor | – | 1 ± 1.2 (catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | aiDriver = zeroPoint ai-burn-noise-1; person = driver:defaults · same |
| `pit-stop.levelMs.<i>` (i = 1, 2, 3; level 1 < level 2 < level 3) | level i's stationary time (§2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-levels` (block with `pit-stop.levelJitterMs`) | ms | – | 2500, 2900, 3330, each ± 300 (research: `diag.md` §2; distinct starts, also for the from-neutral check) | track = track:population · same; trackPopulation = null |
| `pit-stop.levelJitterMs` | a stop's scatter around its level (§2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-levels` | ms | – | 20 ± 20 (research: `diag.md` §2) | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.<i>` (i = 1, 2) | the track's baseline log-odds of level i against level 3; the race's shift is its session level, a once-per-race draw (§2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-odds` | logOdds | – | −1.58, −1.33, each ± 1 (research: `diag.md` §2's shares) | track = track:population · same; trackPopulation = null |
| `pit-stop.driverLevelOdds.<i>` (i = 1, 2) | a driver role's log-odds of level i against level 3, relative to the track's (§2.4, R87) | `pit-stop` | driver | each | – | both | 1 | `pit-stop.driver-stop-odds` | logOdds | – | 0 ± 3 (catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | aiDriver = zeroPoint ai-stop-odds-0; person = driver:defaults · same |
| `pit-loss.laneMs.noise` | the robust spread of a session's lane losses around their centre, as `pit-loss.inLapShare.noise`; teaches races (§2.4, R87) | `pit-loss` | track | each | – | – | 1 | `pit-loss.lane-noise` | ms | [0, 3000] | 500 ± 750 (neutral; catalogue minimum range / 4: supervisor ruling 2026-12-09, confirmed by the user 2026-12-11, Q2 a) | track = track:population · same; trackPopulation = null |
| `<key>.fileCorrection`, for `<key>` = `pit-loss.laneMs.green`, `.vsc`, `.sc`, `pit-loss.inLapShare`, `pit-loss.stretchEnd` | a learned correction of the committed file's statement (§3, R85; generated, the file layer rule above) | `pit-loss` | track | population | `track:population` | – | 3 | the entry's | factor (`inLapShare`: logOdds) | – | 1 ± 0.375 (neutral; `inLapShare`: 0 ± 1.5) (catalogue minimum range / 4: supervisor ruling 2026-12-10, confirmed by the user 2026-12-11, Q2 a) | 1× (`inLapShare`: 0) |
| `<key>.fileTauBetween`, for the same `<key>` | the spread of filed tracks around their corrected file value (§3, R85; generated) | `pit-loss` | track | population | `track:population` | – | 3 | the entry's | as `<key>.tauBetween` | – | as `<key>.tauBetween`'s declared default | – |

## Added by the simulator switch

R94 (user, 2026-12-11). Declared in the catalogue by the simulator switch's Task J, with its generated τ keys by the rules above, and the file layer rule (a track-file default) where the track file holds the field.

| Key | Meaning | Owner unit | Profile type | Scope | Holder | Frames | Kind | Estimator | Unit | Range | Declared default | Parents |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `pit-loss.stretchEnd` | where the pit-exit stretch ends, as the share of the out-lap's time before it: the new set's fresh offset counts only after it (math §2.4; R94) | `pit-loss` | track | each | – | – | 1 | `pit-loss.stretch-end` (one statistic per pit exit: `pitExitBoundaryOf` of any out-lap leaving the pit lane, race stops and garage out-laps alike) | share | [0, 1] | track file `defaults.pitStretchEndFraction` ± 0.03 where it holds one, else 0.10 ± 0.08 (research seed: the timing line lies in the pit lane, the exit shortly after it) | track = file (the file layer, R85; supervisor ruling 2026-12-11, J A a); trackPopulation = null |

## 1. Keys

| Key | Name in the design or math (section) | Owner unit | Profile type | Scope | Holder | Frames | Kind | Estimator |
|---|---|---|---|---|---|---|---|---|
| `car-pace.offset` | C_c (math §5.2, §6.1) | `car-pace` | car | each | – | – | 2 | `car-pace.offset` |
| `car-pace.offset.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `car-pace.offset` | `car-pace` | car | population | `car:population` | – | 3 | `car-pace.offset` |
| `driver-pace.offset` | p_d, every driver's one push pace: AI its declared default β_guess·(rating.pace − r_ref) + δ_d, a person driver defaults' + δ_h (math §5.2, R60) | `driver-pace` | driver | each | – | both | 1 | `driver-pace.offset` |
| `driver-pace.offset.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `driver-pace.offset` | `driver-pace` | driver | each | – | both | 3 | `driver-pace.offset` |
| `driver-pace.offset.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `driver-pace.offset` | `driver-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `driver-pace.offset` |
| `driver-pace.offset.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `driver-pace.offset` | `driver-pace` | driver | each | – | both | 3 | `driver-pace.offset` |
| `driver-pace.offset.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `driver-pace.offset` | `driver-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `driver-pace.offset` |
| `driver-pace.offset.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.offset` | `driver-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `driver-pace.offset` |
| `driver-pace.difficultySlope` | the per-AI-driver difficulty deviation about δ_diff (math §5.4; `difficultyDeviation` renamed) | `driver-pace` | driver | each | – | ai | 2 | `driver-pace.difficulty-slope` |
| `driver-pace.difficultySlope.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.difficultySlope` | `driver-pace` | driver | population | `driver:ai-population` | ai | 3 | `driver-pace.difficulty-slope` |
| `driver-pace.raceMode` | race mode m_d (math §2.1, §4.2) | `driver-pace` | driver | each | – | both | 2 | `driver-pace.race-mode` |
| `driver-pace.raceMode.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.raceMode` | `driver-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `driver-pace.race-mode` |
| `driver-pace.raceMode.raceLengthBetween` | how a race-length setting's value differs around the pooled `driver-pace.raceMode` (R68) | `driver-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `driver-pace.race-mode` |
| `driver-pace.ratingGuess` | β, an AI driver's push pace per pace-rating point, `ratingGuess · (ratings.pace − ratings.paceRef)`; learned within teams, before `car-pace`, its parent the research β_guess (math §5.2, R60, R70, R89) | `driver-pace` | driver | population | `driver:ai-population` | ai | 3 | `driver-pace.rating-guess` |
| `fuel.base` | base burn (math §2.3) | `fuel` | track | each | – | – | 1 | `fuel.base` |
| `fuel.base.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.base` | `fuel` | track | each | – | – | 3 | `fuel.base` |
| `fuel.base.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.base` | `fuel` | track | population | `track:population` | – | 3 | `fuel.base` |
| `fuel.base.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.base` | `fuel` | track | each | – | – | 3 | `fuel.base` |
| `fuel.base.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.base` | `fuel` | track | population | `track:population` | – | 3 | `fuel.base` |
| `fuel.base.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.base` | `fuel` | track | population | `track:population` | – | 3 | `fuel.base` |
| `fuel.base.raceLengthBetween` | how a race-length setting's value differs around the pooled `fuel.base` (R68) | `fuel` | track | population | `track:population` | – | 3 | `fuel.base` |
| `fuel.base.noise` | one green lap's log scatter of its burn around its session's base burn (E14 Q1 A, R62) | `fuel` | track | each | – | – | 1 | `fuel.base-noise` |
| `fuel.base.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.base.noise` | `fuel` | track | each | – | – | 3 | `fuel.base-noise` |
| `fuel.base.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.base.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.base-noise` |
| `fuel.base.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.base.noise` | `fuel` | track | each | – | – | 3 | `fuel.base-noise` |
| `fuel.base.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.base.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.base-noise` |
| `fuel.base.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.base.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.base-noise` |
| `fuel.sc` | SC burn factor (math §2.3) | `fuel` | track | each | – | – | 1 | `fuel.sc-burn` |
| `fuel.sc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.sc` | `fuel` | track | each | – | – | 3 | `fuel.sc-burn` |
| `fuel.sc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.sc` | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-burn` |
| `fuel.sc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.sc` | `fuel` | track | each | – | – | 3 | `fuel.sc-burn` |
| `fuel.sc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.sc` | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-burn` |
| `fuel.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.sc` | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-burn` |
| `fuel.sc.raceLengthBetween` | how a race-length setting's value differs around the pooled `fuel.sc` (R68) | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-burn` |
| `fuel.sc.noise` | one SC lap's log scatter of its burn factor around its session's (E14 Q1 A, R62) | `fuel` | track | each | – | – | 1 | `fuel.sc-noise` |
| `fuel.sc.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.sc.noise` | `fuel` | track | each | – | – | 3 | `fuel.sc-noise` |
| `fuel.sc.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.sc.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-noise` |
| `fuel.sc.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.sc.noise` | `fuel` | track | each | – | – | 3 | `fuel.sc-noise` |
| `fuel.sc.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.sc.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-noise` |
| `fuel.sc.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.sc.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.sc-noise` |
| `fuel.vsc` | VSC burn factor (math §2.3) | `fuel` | track | each | – | – | 1 | `fuel.vsc-burn` |
| `fuel.vsc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.vsc` | `fuel` | track | each | – | – | 3 | `fuel.vsc-burn` |
| `fuel.vsc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.vsc` | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-burn` |
| `fuel.vsc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.vsc` | `fuel` | track | each | – | – | 3 | `fuel.vsc-burn` |
| `fuel.vsc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.vsc` | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-burn` |
| `fuel.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.vsc` | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-burn` |
| `fuel.vsc.raceLengthBetween` | how a race-length setting's value differs around the pooled `fuel.vsc` (R68) | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-burn` |
| `fuel.vsc.noise` | one VSC lap's log scatter of its burn factor around its session's (E14 Q1 A, R62) | `fuel` | track | each | – | – | 1 | `fuel.vsc-noise` |
| `fuel.vsc.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.vsc.noise` | `fuel` | track | each | – | – | 3 | `fuel.vsc-noise` |
| `fuel.vsc.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.vsc.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-noise` |
| `fuel.vsc.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.vsc.noise` | `fuel` | track | each | – | – | 3 | `fuel.vsc-noise` |
| `fuel.vsc.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.vsc.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-noise` |
| `fuel.vsc.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.vsc.noise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.vsc-noise` |
| `fuel.burnFactor` | burn factor (math §2.3, §4.2) | `fuel` | driver | each | – | both | 1 | `fuel.burn-factor` |
| `fuel.burnFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.burnFactor` | `fuel` | driver | each | – | both | 3 | `fuel.burn-factor` |
| `fuel.burnFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.burnFactor` | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.burn-factor` |
| `fuel.burnFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.burnFactor` | `fuel` | driver | each | – | both | 3 | `fuel.burn-factor` |
| `fuel.burnFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.burnFactor` | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.burn-factor` |
| `fuel.burnFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.burnFactor` | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.burn-factor` |
| `fuel.burnFactor.raceLengthBetween` | how a race-length setting's value differs around the pooled `fuel.burnFactor` (R68) | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.burn-factor` |
| `fuel.fieldBurnNoise` | the field's log scatter of a lap's burn around the driver's own session mean, pooled over the session's AI roles (run5 revision §2.3, R84) | `fuel` | track | each | – | – | 1 | `fuel.field-burn-noise` |
| `fuel.fieldBurnNoise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.fieldBurnNoise` | `fuel` | track | each | – | – | 3 | `fuel.field-burn-noise` |
| `fuel.fieldBurnNoise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.fieldBurnNoise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.field-burn-noise` |
| `fuel.fieldBurnNoise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.fieldBurnNoise` | `fuel` | track | each | – | – | 3 | `fuel.field-burn-noise` |
| `fuel.fieldBurnNoise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.fieldBurnNoise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.field-burn-noise` |
| `fuel.fieldBurnNoise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.fieldBurnNoise` | `fuel` | track | population | `track:population` | – | 3 | `fuel.field-burn-noise` |
| `fuel.driverBurnNoiseFactor` | a driver role's burn scatter against the field's (run5 revision §2.3, R84) | `fuel` | driver | each | – | both | 1 | `fuel.driver-burn-noise` |
| `fuel.driverBurnNoiseFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `fuel.driverBurnNoiseFactor` | `fuel` | driver | each | – | both | 3 | `fuel.driver-burn-noise` |
| `fuel.driverBurnNoiseFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `fuel.driverBurnNoiseFactor` | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.driver-burn-noise` |
| `fuel.driverBurnNoiseFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `fuel.driverBurnNoiseFactor` | `fuel` | driver | each | – | both | 3 | `fuel.driver-burn-noise` |
| `fuel.driverBurnNoiseFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `fuel.driverBurnNoiseFactor` | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.driver-burn-noise` |
| `fuel.driverBurnNoiseFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.driverBurnNoiseFactor` | `fuel` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `fuel.driver-burn-noise` |
| `imperfection.scale` | imperfection ε_d ≥ 0, scale (math §2.7) | `imperfection` | driver | each | – | both | 1 | `imperfection.distribution` |
| `imperfection.scale.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `imperfection.scale` | `imperfection` | driver | each | – | both | 3 | `imperfection.distribution` |
| `imperfection.scale.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `imperfection.scale` | `imperfection` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `imperfection.distribution` |
| `imperfection.scale.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `imperfection.scale` | `imperfection` | driver | each | – | both | 3 | `imperfection.distribution` |
| `imperfection.scale.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `imperfection.scale` | `imperfection` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `imperfection.distribution` |
| `imperfection.scale.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `imperfection.scale` | `imperfection` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `imperfection.distribution` |
| `imperfection.shape` | imperfection ε_d ≥ 0, shape (math §2.7) | `imperfection` | driver | each | – | both | 1 | `imperfection.distribution` |
| `imperfection.shape.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `imperfection.shape` | `imperfection` | driver | each | – | both | 3 | `imperfection.distribution` |
| `imperfection.shape.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `imperfection.shape` | `imperfection` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `imperfection.distribution` |
| `imperfection.shape.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `imperfection.shape` | `imperfection` | driver | each | – | both | 3 | `imperfection.distribution` |
| `imperfection.shape.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `imperfection.shape` | `imperfection` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `imperfection.distribution` |
| `imperfection.shape.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `imperfection.shape` | `imperfection` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `imperfection.distribution` |
| `incident-rates.retirement` | retirements (math §2.6) | `incident-rates` | driver | each | – | both | 1 | `incident-rates.retirement` |
| `incident-rates.retirement.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `incident-rates.retirement` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.retirement` |
| `incident-rates.retirement.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `incident-rates.retirement` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.retirement` |
| `incident-rates.retirement.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `incident-rates.retirement` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.retirement` |
| `incident-rates.retirement.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `incident-rates.retirement` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.retirement` |
| `incident-rates.retirement.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.retirement` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.retirement` |
| `incident-rates.retirement.raceLengthBetween` | how a race-length setting's value differs around the pooled `incident-rates.retirement` (R68) | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.retirement` |
| `incident-rates.bigMistake` | big-mistake chance per lap (math §2.7) | `incident-rates` | driver | each | – | both | 1 | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `incident-rates.bigMistake` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `incident-rates.bigMistake` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `incident-rates.bigMistake` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `incident-rates.bigMistake` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistake` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.raceLengthBetween` | how a race-length setting's value differs around the pooled `incident-rates.bigMistake` (R68) | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake` |
| `incident-rates.bigMistakeSize` | big-mistake size (math §2.7) | `incident-rates` | driver | each | – | both | 1 | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `incident-rates.bigMistakeSize` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `incident-rates.bigMistakeSize` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `incident-rates.bigMistakeSize` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `incident-rates.bigMistakeSize` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistakeSize` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.sigmaLog` | a driver's log spread of big-mistake sizes, the size's noise scale (Q2 A, R62) | `incident-rates` | driver | each | – | both | 1 | `incident-rates.big-mistake-size-spread` |
| `incident-rates.bigMistakeSize.sigmaLog.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `incident-rates.bigMistakeSize.sigmaLog.sigmaLog` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.big-mistake-size-spread` |
| `incident-rates.bigMistakeSize.sigmaLog.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `incident-rates.bigMistakeSize.sigmaLog.sigmaLog` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake-size-spread` |
| `incident-rates.bigMistakeSize.sigmaLog.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `incident-rates.bigMistakeSize.sigmaLog.sigmaLog` | `incident-rates` | driver | each | – | both | 3 | `incident-rates.big-mistake-size-spread` |
| `incident-rates.bigMistakeSize.sigmaLog.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `incident-rates.bigMistakeSize.sigmaLog.sigmaLog` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake-size-spread` |
| `incident-rates.bigMistakeSize.sigmaLog.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistakeSize.sigmaLog.sigmaLog` | `incident-rates` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `incident-rates.big-mistake-size-spread` |
| `pit-loss.laneMs.green` | lane loss, green: laneLoss_track(green) (design §8, math §2.4) | `pit-loss` | track | each | – | – | 1 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.green.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.green` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.green.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.laneMs.green` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.green.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.green` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.green.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.laneMs.green` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.green.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.green` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.vsc` | lane loss, VSC: laneLoss_track(vsc) (design §8, math §2.4) | `pit-loss` | track | each | – | – | 1 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.vsc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.vsc` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.vsc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.laneMs.vsc` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.vsc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.vsc` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.vsc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.laneMs.vsc` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.vsc` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.sc` | lane loss, SC: laneLoss_track(sc) (design §8, math §2.4) | `pit-loss` | track | each | – | – | 1 | `pit-loss.lane-loss-sc` |
| `pit-loss.laneMs.sc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.sc` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.laneMs.sc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.laneMs.sc` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.laneMs.sc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.sc` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.laneMs.sc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.laneMs.sc` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.laneMs.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.sc` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.inLapShare` | in-lap share (design §8, math §2.4) | `pit-loss` | track | each | – | – | 1 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.inLapShare` | `pit-loss` | track | each | – | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.inLapShare` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.inLapShare` | `pit-loss` | track | each | – | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.inLapShare` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.inLapShare` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.noise` | one stop's scatter of its in-lap share around its session's share (E2 Q1 A, R62) | `pit-loss` | track | each | – | – | 1 | `pit-loss.in-lap-share-noise` |
| `pit-loss.inLapShare.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.inLapShare.noise` | `pit-loss` | track | each | – | – | 3 | `pit-loss.in-lap-share-noise` |
| `pit-loss.inLapShare.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.inLapShare.noise` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share-noise` |
| `pit-loss.inLapShare.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.inLapShare.noise` | `pit-loss` | track | each | – | – | 3 | `pit-loss.in-lap-share-noise` |
| `pit-loss.inLapShare.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.inLapShare.noise` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share-noise` |
| `pit-loss.inLapShare.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.inLapShare.noise` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share-noise` |
| `pit-loss.laneMs.noise` | the robust spread of a session's lane losses around their condition's centre, the conditions pooled (run5 revision §2.4, R87) | `pit-loss` | track | each | – | – | 1 | `pit-loss.lane-noise` |
| `pit-loss.laneMs.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.noise` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-noise` |
| `pit-loss.laneMs.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.laneMs.noise` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-noise` |
| `pit-loss.laneMs.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.laneMs.noise` | `pit-loss` | track | each | – | – | 3 | `pit-loss.lane-noise` |
| `pit-loss.laneMs.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.laneMs.noise` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-noise` |
| `pit-loss.laneMs.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.noise` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-noise` |
| `pit-loss.laneMs.green.fileCorrection` | a learned correction of the committed track file's statement of `pit-loss.laneMs.green` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.green.fileTauBetween` | the spread of filed tracks around their corrected file value of `pit-loss.laneMs.green` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-green` |
| `pit-loss.laneMs.vsc.fileCorrection` | a learned correction of the committed track file's statement of `pit-loss.laneMs.vsc` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.vsc.fileTauBetween` | the spread of filed tracks around their corrected file value of `pit-loss.laneMs.vsc` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-vsc` |
| `pit-loss.laneMs.sc.fileCorrection` | a learned correction of the committed track file's statement of `pit-loss.laneMs.sc` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.laneMs.sc.fileTauBetween` | the spread of filed tracks around their corrected file value of `pit-loss.laneMs.sc` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.lane-loss-sc` |
| `pit-loss.inLapShare.fileCorrection` | a learned correction of the committed track file's statement of `pit-loss.inLapShare` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.fileTauBetween` | the spread of filed tracks around their corrected file value of `pit-loss.inLapShare` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.in-lap-share` |
| `pit-loss.stretchEnd` | where the pit-exit stretch ends, as the share of the out-lap's time before it (math §2.4; R94) | `pit-loss` | track | each | – | – | 1 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-loss.stretchEnd` | `pit-loss` | track | each | – | – | 3 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-loss.stretchEnd` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-loss.stretchEnd` | `pit-loss` | track | each | – | – | 3 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-loss.stretchEnd` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.stretchEnd` | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.fileCorrection` | a learned correction of the committed track file's statement of `pit-loss.stretchEnd` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.stretch-end` |
| `pit-loss.stretchEnd.fileTauBetween` | the spread of filed tracks around their corrected file value of `pit-loss.stretchEnd` (run5 revision §3, R85) | `pit-loss` | track | population | `track:population` | – | 3 | `pit-loss.stretch-end` |
| `pit-stop.repairMs` | a front-wing repair's extra stationary time (design §8, R41) | `pit-stop` | driver | each | – | both | 1 | `pit-stop.repair` |
| `pit-stop.repairMs.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.repairMs` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.repair` |
| `pit-stop.repairMs.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.repairMs` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.repair` |
| `pit-stop.repairMs.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.repairMs` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.repair` |
| `pit-stop.repairMs.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.repairMs` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.repair` |
| `pit-stop.repairMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.repairMs` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.repair` |
| `pit-stop.releaseGapMs` | the release gap after a stop (design §8, R41) | `pit-stop` | driver | each | – | both | 1 | `pit-stop.release-gap` |
| `pit-stop.releaseGapMs.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.releaseGapMs` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.release-gap` |
| `pit-stop.releaseGapMs.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.releaseGapMs` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.release-gap` |
| `pit-stop.releaseGapMs.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.releaseGapMs` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.release-gap` |
| `pit-stop.releaseGapMs.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.releaseGapMs` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.release-gap` |
| `pit-stop.releaseGapMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.releaseGapMs` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.release-gap` |
| `pit-stop.levelMs.1` | level 1's stationary time (level 1 < level 2 < level 3) (run5 revision §2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.1.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelMs.1` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.1.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.levelMs.1` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.1.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelMs.1` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.1.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.levelMs.1` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.1.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.levelMs.1` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.2` | level 2's stationary time (run5 revision §2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.2.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelMs.2` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.2.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.levelMs.2` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.2.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelMs.2` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.2.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.levelMs.2` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.2.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.levelMs.2` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.3` | level 3's stationary time (run5 revision §2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.3.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelMs.3` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.3.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.levelMs.3` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.3.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelMs.3` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.3.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.levelMs.3` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelMs.3.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.levelMs.3` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelJitterMs` | a stop's scatter around its level (run5 revision §2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-levels` |
| `pit-stop.levelJitterMs.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelJitterMs` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelJitterMs.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.levelJitterMs` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelJitterMs.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelJitterMs` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelJitterMs.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.levelJitterMs` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelJitterMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.levelJitterMs` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-levels` |
| `pit-stop.levelOdds.1` | the track's baseline log-odds of level 1 against level 3; the race's shift is its session level (run5 revision §2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.1.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelOdds.1` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.1.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.levelOdds.1` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.1.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelOdds.1` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.1.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.levelOdds.1` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.1.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.levelOdds.1` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.2` | the track's baseline log-odds of level 2 against level 3; the race's shift is its session level (run5 revision §2.4, R87) | `pit-stop` | track | each | – | – | 1 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.2.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelOdds.2` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.2.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.levelOdds.2` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.2.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.levelOdds.2` | `pit-stop` | track | each | – | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.2.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.levelOdds.2` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.levelOdds.2.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.levelOdds.2` | `pit-stop` | track | population | `track:population` | – | 3 | `pit-stop.stop-odds` |
| `pit-stop.driverLevelOdds.1` | a driver role's log-odds of level 1 against level 3, relative to the track's (run5 revision §2.4, R87) | `pit-stop` | driver | each | – | both | 1 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.1.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.driverLevelOdds.1` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.1.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.driverLevelOdds.1` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.1.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.driverLevelOdds.1` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.1.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.driverLevelOdds.1` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.1.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.driverLevelOdds.1` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.2` | a driver role's log-odds of level 2 against level 3, relative to the track's (run5 revision §2.4, R87) | `pit-stop` | driver | each | – | both | 1 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.2.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `pit-stop.driverLevelOdds.2` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.2.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `pit-stop.driverLevelOdds.2` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.2.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `pit-stop.driverLevelOdds.2` | `pit-stop` | driver | each | – | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.2.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `pit-stop.driverLevelOdds.2` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.driver-stop-odds` |
| `pit-stop.driverLevelOdds.2.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.driverLevelOdds.2` | `pit-stop` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `pit-stop.driver-stop-odds` |
| `race-hazard.sc` | SC hazard (math §2.6) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc` |
| `race-hazard.sc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.sc` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc` |
| `race-hazard.sc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.sc` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc` |
| `race-hazard.sc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.sc` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc` |
| `race-hazard.sc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.sc` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc` |
| `race-hazard.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.sc` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc` |
| `race-hazard.sc.raceLengthBetween` | how a race-length setting's value differs around the pooled `race-hazard.sc` (R68) | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc` |
| `race-hazard.vsc` | VSC hazard (math §2.6) | `race-hazard` | track | each | – | – | 1 | `race-hazard.vsc` |
| `race-hazard.vsc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.vsc` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc` |
| `race-hazard.vsc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.vsc` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc` |
| `race-hazard.vsc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.vsc` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc` |
| `race-hazard.vsc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.vsc` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc` |
| `race-hazard.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.vsc` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc` |
| `race-hazard.vsc.raceLengthBetween` | how a race-length setting's value differs around the pooled `race-hazard.vsc` (R68) | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc` |
| `race-hazard.scLaps` | SC duration (math §2.6) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-duration` |
| `race-hazard.scLaps.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.scLaps` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-duration` |
| `race-hazard.scLaps.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.scLaps` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-duration` |
| `race-hazard.scLaps.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.scLaps` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-duration` |
| `race-hazard.scLaps.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.scLaps` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-duration` |
| `race-hazard.scLaps.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.scLaps` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-duration` |
| `race-hazard.scLaps.noise` | one SC period's scatter around its session's typical duration (Q4 A, R62) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-duration-noise` |
| `race-hazard.scLaps.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.scLaps.noise` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-duration-noise` |
| `race-hazard.scLaps.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.scLaps.noise` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-duration-noise` |
| `race-hazard.scLaps.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.scLaps.noise` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-duration-noise` |
| `race-hazard.scLaps.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.scLaps.noise` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-duration-noise` |
| `race-hazard.scLaps.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.scLaps.noise` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-duration-noise` |
| `race-hazard.vscLaps` | VSC duration (math §2.6) | `race-hazard` | track | each | – | – | 1 | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.vscLaps` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.vscLaps` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.vscLaps` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.vscLaps` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.vscLaps` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.noise` | one VSC period's scatter around its session's typical duration (Q4 A, R62) | `race-hazard` | track | each | – | – | 1 | `race-hazard.vsc-duration-noise` |
| `race-hazard.vscLaps.noise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.vscLaps.noise` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc-duration-noise` |
| `race-hazard.vscLaps.noise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.vscLaps.noise` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-duration-noise` |
| `race-hazard.vscLaps.noise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.vscLaps.noise` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc-duration-noise` |
| `race-hazard.vscLaps.noise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.vscLaps.noise` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-duration-noise` |
| `race-hazard.vscLaps.noise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.vscLaps.noise` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-duration-noise` |
| `race-hazard.scPaceFactor` | the SC queue's lap, a factor of the race's base lap `T_s` (run5 revision §2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-pace` |
| `race-hazard.scPaceFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.scPaceFactor` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-pace` |
| `race-hazard.scPaceFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.scPaceFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-pace` |
| `race-hazard.scPaceFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.scPaceFactor` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-pace` |
| `race-hazard.scPaceFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.scPaceFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-pace` |
| `race-hazard.scPaceFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.scPaceFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-pace` |
| `race-hazard.scDeltaFactor` | the lap a car runs while it closes up to the queue (run5 revision §2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-delta` |
| `race-hazard.scDeltaFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.scDeltaFactor` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-delta` |
| `race-hazard.scDeltaFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.scDeltaFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-delta` |
| `race-hazard.scDeltaFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.scDeltaFactor` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-delta` |
| `race-hazard.scDeltaFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.scDeltaFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-delta` |
| `race-hazard.scDeltaFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.scDeltaFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-delta` |
| `race-hazard.scQueueGapMs` | the gap each car keeps to the car ahead in the queue (run5 revision §2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.sc-queue` |
| `race-hazard.scQueueGapMs.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.scQueueGapMs` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-queue` |
| `race-hazard.scQueueGapMs.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.scQueueGapMs` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-queue` |
| `race-hazard.scQueueGapMs.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.scQueueGapMs` | `race-hazard` | track | each | – | – | 3 | `race-hazard.sc-queue` |
| `race-hazard.scQueueGapMs.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.scQueueGapMs` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-queue` |
| `race-hazard.scQueueGapMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.scQueueGapMs` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.sc-queue` |
| `race-hazard.vscPaceFactor` | a VSC lap, a factor of `T_s` (run5 revision §2.2, R83) | `race-hazard` | track | each | – | – | 1 | `race-hazard.vsc-pace` |
| `race-hazard.vscPaceFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-hazard.vscPaceFactor` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc-pace` |
| `race-hazard.vscPaceFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-hazard.vscPaceFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-pace` |
| `race-hazard.vscPaceFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-hazard.vscPaceFactor` | `race-hazard` | track | each | – | – | 3 | `race-hazard.vsc-pace` |
| `race-hazard.vscPaceFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-hazard.vscPaceFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-pace` |
| `race-hazard.vscPaceFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.vscPaceFactor` | `race-hazard` | track | population | `track:population` | – | 3 | `race-hazard.vsc-pace` |
| `race-interaction.passDifficulty` | pass difficulty (math §2.8) | `race-interaction` | track | each | – | – | 1 | `race-interaction.pass-difficulty` |
| `race-interaction.passDifficulty.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-interaction.passDifficulty` | `race-interaction` | track | each | – | – | 3 | `race-interaction.pass-difficulty` |
| `race-interaction.passDifficulty.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-interaction.passDifficulty` | `race-interaction` | track | population | `track:population` | – | 3 | `race-interaction.pass-difficulty` |
| `race-interaction.passDifficulty.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-interaction.passDifficulty` | `race-interaction` | track | each | – | – | 3 | `race-interaction.pass-difficulty` |
| `race-interaction.passDifficulty.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-interaction.passDifficulty` | `race-interaction` | track | population | `track:population` | – | 3 | `race-interaction.pass-difficulty` |
| `race-interaction.passDifficulty.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-interaction.passDifficulty` | `race-interaction` | track | population | `track:population` | – | 3 | `race-interaction.pass-difficulty` |
| `race-interaction.racecraft` | racecraft (math §2.8) | `race-interaction` | driver | each | – | both | 1 | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-interaction.racecraft` | `race-interaction` | driver | each | – | both | 3 | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-interaction.racecraft` | `race-interaction` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-interaction.racecraft` | `race-interaction` | driver | each | – | both | 3 | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-interaction.racecraft` | `race-interaction` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-interaction.racecraft` | `race-interaction` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `race-interaction.racecraft` |
| `ratings.overall` | `rating.overall` (math §5.1) | `ratings` | driver | each | – | ai | 3 | `ratings.game-stated` |
| `ratings.pace` | `rating.pace` (math §5.1) | `ratings` | driver | each | – | ai | 3 | `ratings.game-stated` |
| `ratings.awareness` | `rating.awareness` (math §5.1) | `ratings` | driver | each | – | ai | 3 | `ratings.game-stated` |
| `ratings.experience` | `rating.experience` (math §5.1) | `ratings` | driver | each | – | ai | 3 | `ratings.game-stated` |
| `ratings.racecraft` | `rating.racecraft` (math §5.1) | `ratings` | driver | each | – | ai | 3 | `ratings.game-stated` |
| `ratings.paceRef` | r_ref, the grid's mean pace rating of the ratings file (math §5.2, R70) | `ratings` | driver | population | `driver:ai-population` | ai | 3 | `ratings.pace-ref` |
| `ratings.paceSd` | the ratings' spread, the grid's standard deviation of the ratings file's `pace` (population sd over the drivers it rates; math §4: an AI driver the ratings file lacks has its τ widened by it × β_guess) | `ratings` | driver | population | `driver:ai-population` | ai | 3 | `ratings.pace-sd` |
| `session-levels.base.tauSession` | τ_S (math §3), renamed from `session-levels.tauS`; each track's own (R61) | `session-levels` | track | each | – | – | 3 | `session-levels.tau-session` |
| `session-levels.base.tauSession.tauBetween` | the spread of log τ_S between tracks (R61) | `session-levels` | track | population | `track:population` | – | 3 | `session-levels.tau-session` |
| `session-levels.base.tauRound` | τ_W (math §3), renamed from `session-levels.tauW`; each track's own (R61) | `session-levels` | track | each | – | – | 3 | `session-levels.levels` |
| `session-levels.base.tauRound.tauBetween` | the spread of log τ_W between tracks (R61) | `session-levels` | track | population | `track:population` | – | 3 | `session-levels.levels` |
| `session-levels.difficultySlope` | δ_diff, the global AI difficulty slope (math §5.4) | `session-levels` | driver | population | `driver:ai-population` | ai | 2 | `session-levels.levels` |
| `session-levels.base` | T_track, the base lap (math §3, §6.1) | `session-levels` | track | each | – | – | 1 | `session-levels.levels` |
| `session-levels.base.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `session-levels.base` | `session-levels` | track | population | `track:population` | – | 3 | `session-levels.levels` |
| `track-evolution.fuelEffect` | fuel effect γ_track (design §8, math §2.1) | `track-evolution` | track | each | – | – | 2 | `track-evolution.fuel-evolution` |
| `track-evolution.fuelEffect.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-evolution.fuelEffect` | `track-evolution` | track | population | `track:population` | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.fuelEffect.raceLengthBetween` | how a race-length setting's value differs around the pooled `track-evolution.fuelEffect` (R68) | `track-evolution` | track | population | `track:population` | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution` | evolution evo_track (math §2.1) | `track-evolution` | track | each | – | – | 1 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `track-evolution.evolution` | `track-evolution` | track | each | – | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `track-evolution.evolution` | `track-evolution` | track | population | `track:population` | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `track-evolution.evolution` | `track-evolution` | track | each | – | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `track-evolution.evolution` | `track-evolution` | track | population | `track:population` | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-evolution.evolution` | `track-evolution` | track | population | `track:population` | – | 3 | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.raceLengthBetween` | how a race-length setting's value differs around the pooled `track-evolution.evolution` (R68) | `track-evolution` | track | population | `track:population` | – | 3 | `track-evolution.fuel-evolution` |
| `track-wetness.wetting` | wetting per rain lap (math §2.5) | `track-wetness` | track | each | – | – | deferred | `track-wetness.wetting` |
| `track-wetness.wetting.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-wetness.wetting` | `track-wetness` | track | population | `track:population` | – | deferred | `track-wetness.wetting` |
| `track-wetness.drying` | drying per dry lap (math §2.5) | `track-wetness` | track | each | – | – | deferred | `track-wetness.drying` |
| `track-wetness.drying.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-wetness.drying` | `track-wetness` | track | population | `track:population` | – | deferred | `track-wetness.drying` |
| `tyre-pace.freshOffset` | `pace.freshOffset`, offset_k (math §7.1) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.fresh-offset` |
| `tyre-pace.freshOffset.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.freshOffset` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.fresh-offset` |
| `tyre-pace.lossPerPct` | `loss.perPct`, loss_k (math §7.1) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-per-pct` |
| `tyre-pace.lossPerPct.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossPerPct` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-per-pct` |
| `tyre-pace.lossPerPct.raceLengthBetween` | how a race-length setting's value differs around the pooled `tyre-pace.lossPerPct` (R68) | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-per-pct` |
| `tyre-pace.lossCurve.3` | the game's stated loss at 3 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.3.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.3` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.6` | the game's stated loss at 6 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.6.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.6` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.9` | the game's stated loss at 9 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.9.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.9` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.12` | the game's stated loss at 12 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.12.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.12` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.15` | the game's stated loss at 15 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.15.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.15` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.20` | the game's stated loss at 20 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.20.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.20` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.30` | the game's stated loss at 30 % wear (R80) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.30.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.30` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossScale` | the learned scale of the game's stated tyre loss (R80; kind 1 by Q10 B) | `tyre-pace` | tyre | each | – | – | 1 | `tyre-pace.loss-scale` |
| `tyre-pace.lossScale.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `tyre-pace.lossScale` | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-scale` |
| `tyre-pace.lossScale.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `tyre-pace.lossScale` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-scale` |
| `tyre-pace.lossScale.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `tyre-pace.lossScale` | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-scale` |
| `tyre-pace.lossScale.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `tyre-pace.lossScale` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-scale` |
| `tyre-pace.lossScale.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossScale` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-scale` |
| `tyre-pace.lossScale.raceLengthBetween` | how a race-length setting's value differs around the pooled `tyre-pace.lossScale` (R68) | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-scale` |
| `tyre-pace.freshOffset.spread` | how the game's stated fresh-set offset differs between sessions (Q9 A) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.fresh-offset` |
| `tyre-pace.freshOffset.spread.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.freshOffset.spread` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.fresh-offset` |
| `tyre-pace.lossCurve.spread` | how the game's stated loss curve differs between sessions, a log factor (Q9 A) | `tyre-pace` | tyre | each | – | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.lossCurve.spread.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossCurve.spread` | `tyre-pace` | tyre | population | `tyre:population` | – | 3 | `tyre-pace.loss-curve` |
| `tyre-pace.fieldLapNoiseMs` | the field's clean-lap scatter around its state's prediction, pooled over the session's AI roles (run5 revision §2.3, R84) | `tyre-pace` | track | each | – | – | 1 | `tyre-pace.field-lap-noise` |
| `tyre-pace.fieldLapNoiseMs.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `tyre-pace.fieldLapNoiseMs` | `tyre-pace` | track | each | – | – | 3 | `tyre-pace.field-lap-noise` |
| `tyre-pace.fieldLapNoiseMs.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `tyre-pace.fieldLapNoiseMs` | `tyre-pace` | track | population | `track:population` | – | 3 | `tyre-pace.field-lap-noise` |
| `tyre-pace.fieldLapNoiseMs.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `tyre-pace.fieldLapNoiseMs` | `tyre-pace` | track | each | – | – | 3 | `tyre-pace.field-lap-noise` |
| `tyre-pace.fieldLapNoiseMs.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `tyre-pace.fieldLapNoiseMs` | `tyre-pace` | track | population | `track:population` | – | 3 | `tyre-pace.field-lap-noise` |
| `tyre-pace.fieldLapNoiseMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.fieldLapNoiseMs` | `tyre-pace` | track | population | `track:population` | – | 3 | `tyre-pace.field-lap-noise` |
| `tyre-pace.driverLapNoiseFactor` | a driver role's lap scatter against the field's (run5 revision §2.3, R84) | `tyre-pace` | driver | each | – | both | 1 | `tyre-pace.driver-lap-noise` |
| `tyre-pace.driverLapNoiseFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `tyre-pace.driverLapNoiseFactor` | `tyre-pace` | driver | each | – | both | 3 | `tyre-pace.driver-lap-noise` |
| `tyre-pace.driverLapNoiseFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `tyre-pace.driverLapNoiseFactor` | `tyre-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `tyre-pace.driver-lap-noise` |
| `tyre-pace.driverLapNoiseFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `tyre-pace.driverLapNoiseFactor` | `tyre-pace` | driver | each | – | both | 3 | `tyre-pace.driver-lap-noise` |
| `tyre-pace.driverLapNoiseFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `tyre-pace.driverLapNoiseFactor` | `tyre-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `tyre-pace.driver-lap-noise` |
| `tyre-pace.driverLapNoiseFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.driverLapNoiseFactor` | `tyre-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `tyre-pace.driver-lap-noise` |
| `tyre-warmup.lap1` | `warmup.lap1`, warm_k (math §7.1) | `tyre-warmup` | tyre | each | – | – | 1 | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `tyre-warmup.lap1` | `tyre-warmup` | tyre | each | – | – | 3 | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `tyre-warmup.lap1` | `tyre-warmup` | tyre | population | `tyre:population` | – | 3 | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `tyre-warmup.lap1` | `tyre-warmup` | tyre | each | – | – | 3 | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `tyre-warmup.lap1` | `tyre-warmup` | tyre | population | `tyre:population` | – | 3 | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-warmup.lap1` | `tyre-warmup` | tyre | population | `tyre:population` | – | 3 | `tyre-warmup.lap-1` |
| `tyre-warmup.lap2` | `warmup.lap2`, warm_k (math §7.1) | `tyre-warmup` | tyre | each | – | – | 1 | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `tyre-warmup.lap2` | `tyre-warmup` | tyre | each | – | – | 3 | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `tyre-warmup.lap2` | `tyre-warmup` | tyre | population | `tyre:population` | – | 3 | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `tyre-warmup.lap2` | `tyre-warmup` | tyre | each | – | – | 3 | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `tyre-warmup.lap2` | `tyre-warmup` | tyre | population | `tyre:population` | – | 3 | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-warmup.lap2` | `tyre-warmup` | tyre | population | `tyre:population` | – | 3 | `tyre-warmup.lap-2` |
| `wear-factors.tyre` | `wear.factor`, factor_k (math §2.2, §7.1) | `wear-factors` | tyre | each | – | – | 2 | `wear-factors.tyre` |
| `wear-factors.tyre.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.tyre` | `wear-factors` | tyre | population | `tyre:population` | – | 3 | `wear-factors.tyre` |
| `wear-factors.tyre.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.tyre` (R68) | `wear-factors` | tyre | population | `tyre:population` | – | 3 | `wear-factors.tyre` |
| `wear-factors.trackCorrection` | the track's overall wear correction (math §4.2) | `wear-factors` | track | each | – | – | 2 | `wear-factors.track-correction` |
| `wear-factors.trackCorrection.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction` |
| `wear-factors.trackCorrection.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction` |
| `wear-factors.trackCorrection.16` | track_k, the track's wear correction for compound 16 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-16` |
| `wear-factors.trackCorrection.16.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.16` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.16.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.16` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.16.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.16` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.16.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.16` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.16.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.16` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-16` |
| `wear-factors.trackCorrection.16.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.16` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-16` |
| `wear-factors.trackCorrection.17` | track_k, the track's wear correction for compound 17 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-17` |
| `wear-factors.trackCorrection.17.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.17` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.17.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.17` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.17.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.17` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.17.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.17` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.17.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.17` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-17` |
| `wear-factors.trackCorrection.17.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.17` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-17` |
| `wear-factors.trackCorrection.18` | track_k, the track's wear correction for compound 18 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-18` |
| `wear-factors.trackCorrection.18.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.18` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.18.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.18` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.18.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.18` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.18.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.18` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.18.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.18` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-18` |
| `wear-factors.trackCorrection.18.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.18` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-18` |
| `wear-factors.trackCorrection.19` | track_k, the track's wear correction for compound 19 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-19` |
| `wear-factors.trackCorrection.19.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.19` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.19.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.19` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.19.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.19` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.19.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.19` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.19.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.19` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-19` |
| `wear-factors.trackCorrection.19.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.19` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-19` |
| `wear-factors.trackCorrection.20` | track_k, the track's wear correction for compound 20 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-20` |
| `wear-factors.trackCorrection.20.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.20` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.20.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.20` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.20.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.20` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.20.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.20` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.20.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.20` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-20` |
| `wear-factors.trackCorrection.20.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.20` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-20` |
| `wear-factors.trackCorrection.21` | track_k, the track's wear correction for compound 21 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-21` |
| `wear-factors.trackCorrection.21.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.21` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.21.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.21` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.21.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.21` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.21.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.21` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.21.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.21` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-21` |
| `wear-factors.trackCorrection.21.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.21` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-21` |
| `wear-factors.trackCorrection.22` | track_k, the track's wear correction for compound 22 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-22` |
| `wear-factors.trackCorrection.22.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.22` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.22.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.22` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.22.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.22` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.22.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.22` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-swing` |
| `wear-factors.trackCorrection.22.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.22` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-22` |
| `wear-factors.trackCorrection.22.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.22` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-22` |
| `wear-factors.trackCorrection.7` | track_k, the track's wear correction for compound 7 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.7.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.7` | `wear-factors` | track | each | – | – | 3 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.7.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.7` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.7.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.7` | `wear-factors` | track | each | – | – | 3 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.7.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.7` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.7.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.7` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.7.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.7` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-7` |
| `wear-factors.trackCorrection.8` | track_k, the track's wear correction for compound 8 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | 1 | `wear-factors.track-correction-8` |
| `wear-factors.trackCorrection.8.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.8` | `wear-factors` | track | each | – | – | 3 | `wear-factors.track-correction-8` |
| `wear-factors.trackCorrection.8.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.trackCorrection.8` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-8` |
| `wear-factors.trackCorrection.8.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.trackCorrection.8` | `wear-factors` | track | each | – | – | 3 | `wear-factors.track-correction-8` |
| `wear-factors.trackCorrection.8.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.trackCorrection.8` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-8` |
| `wear-factors.trackCorrection.8.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.8` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-8` |
| `wear-factors.trackCorrection.8.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.trackCorrection.8` (R68) | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.track-correction-8` |
| `wear-factors.driver` | driver_d, the driver's wear factor (math §2.2) | `wear-factors` | driver | each | – | both | 1 | `wear-factors.driver` |
| `wear-factors.driver.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.driver` | `wear-factors` | driver | each | – | both | 3 | `wear-factors.driver` |
| `wear-factors.driver.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.driver` | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver` |
| `wear-factors.driver.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.driver` | `wear-factors` | driver | each | – | both | 3 | `wear-factors.driver` |
| `wear-factors.driver.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.driver` | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver` |
| `wear-factors.driver.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.driver` | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver` |
| `wear-factors.driver.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-factors.driver` (R68) | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver` |
| `wear-factors.fieldLapNoise` | the field's log scatter of one lap's wear around its prediction, pooled over the session's AI roles (run5 revision §2.3, R84) | `wear-factors` | track | each | – | – | 1 | `wear-factors.field-lap-noise` |
| `wear-factors.fieldLapNoise.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.fieldLapNoise` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-lap-noise` |
| `wear-factors.fieldLapNoise.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.fieldLapNoise` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-lap-noise` |
| `wear-factors.fieldLapNoise.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.fieldLapNoise` | `wear-factors` | track | each | – | – | 3 | `wear-factors.field-lap-noise` |
| `wear-factors.fieldLapNoise.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.fieldLapNoise` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-lap-noise` |
| `wear-factors.fieldLapNoise.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.fieldLapNoise` | `wear-factors` | track | population | `track:population` | – | 3 | `wear-factors.field-lap-noise` |
| `wear-factors.driverLapNoiseFactor` | a driver role's wear scatter against the field's (run5 revision §2.3, R84) | `wear-factors` | driver | each | – | both | 1 | `wear-factors.driver-lap-noise` |
| `wear-factors.driverLapNoiseFactor.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-factors.driverLapNoiseFactor` | `wear-factors` | driver | each | – | both | 3 | `wear-factors.driver-lap-noise` |
| `wear-factors.driverLapNoiseFactor.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-factors.driverLapNoiseFactor` | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver-lap-noise` |
| `wear-factors.driverLapNoiseFactor.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-factors.driverLapNoiseFactor` | `wear-factors` | driver | each | – | both | 3 | `wear-factors.driver-lap-noise` |
| `wear-factors.driverLapNoiseFactor.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-factors.driverLapNoiseFactor` | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver-lap-noise` |
| `wear-factors.driverLapNoiseFactor.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.driverLapNoiseFactor` | `wear-factors` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `wear-factors.driver-lap-noise` |
| `wear-terms.dryingPerS` | `wear.dryingPerS` (math §7.1) | `wear-terms` | tyre | each | – | – | deferred | `wear-terms.drying` |
| `wear-terms.dryingPerS.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.dryingPerS` | `wear-terms` | tyre | population | `tyre:population` | – | deferred | `wear-terms.drying` |
| `wear-terms.heatPerC` | `wear.heatPerC` (math §7.1) | `wear-terms` | tyre | each | – | – | deferred | `wear-terms.heat` |
| `wear-terms.heatPerC.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.heatPerC` | `wear-terms` | tyre | population | `tyre:population` | – | deferred | `wear-terms.heat` |
| `wear-terms.neutralised.sc` | `neutralised.wearFactor`, qualifier sc (math §7.1) | `wear-terms` | tyre | each | – | – | 1 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.sc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-terms.neutralised.sc` | `wear-terms` | tyre | each | – | – | 3 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.sc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-terms.neutralised.sc` | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.sc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-terms.neutralised.sc` | `wear-terms` | tyre | each | – | – | 3 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.sc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-terms.neutralised.sc` | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.neutralised.sc` | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.sc.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-terms.neutralised.sc` (R68) | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-sc` |
| `wear-terms.neutralised.vsc` | `neutralised.wearFactor`, qualifier vsc (math §7.1) | `wear-terms` | tyre | each | – | – | 1 | `wear-terms.neutralised-vsc` |
| `wear-terms.neutralised.vsc.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `wear-terms.neutralised.vsc` | `wear-terms` | tyre | each | – | – | 3 | `wear-terms.neutralised-vsc` |
| `wear-terms.neutralised.vsc.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `wear-terms.neutralised.vsc` | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-vsc` |
| `wear-terms.neutralised.vsc.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `wear-terms.neutralised.vsc` | `wear-terms` | tyre | each | – | – | 3 | `wear-terms.neutralised-vsc` |
| `wear-terms.neutralised.vsc.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `wear-terms.neutralised.vsc` | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-vsc` |
| `wear-terms.neutralised.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.neutralised.vsc` | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-vsc` |
| `wear-terms.neutralised.vsc.raceLengthBetween` | how a race-length setting's value differs around the pooled `wear-terms.neutralised.vsc` (R68) | `wear-terms` | tyre | population | `tyre:population` | – | 3 | `wear-terms.neutralised-vsc` |
| `wet-pace.slope` | `wet.slope`, slope_k (design §4, math §7.1) | `wet-pace` | tyre | each | – | – | deferred | `wet-pace.slope` |
| `wet-pace.kappa` | κ_d (math §2.1, §7.3) | `wet-pace` | driver | each | – | both | deferred | `wet-pace.kappa` |
| `wet-pace.kappa.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wet-pace.kappa` | `wet-pace` | driver | population | `driver:ai-population`, `driver:defaults` | both | deferred | `wet-pace.kappa` |
| `race-start.lap1Ms` | race lap 1's extra time at grid slot 1 (run5 revision §2.1, R82) | `race-start` | track | each | – | – | 1 | `race-start.lap1` |
| `race-start.lap1Ms.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-start.lap1Ms` | `race-start` | track | each | – | – | 3 | `race-start.lap1` |
| `race-start.lap1Ms.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-start.lap1Ms` | `race-start` | track | population | `track:population` | – | 3 | `race-start.lap1` |
| `race-start.lap1Ms.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-start.lap1Ms` | `race-start` | track | each | – | – | 3 | `race-start.lap1` |
| `race-start.lap1Ms.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-start.lap1Ms` | `race-start` | track | population | `track:population` | – | 3 | `race-start.lap1` |
| `race-start.lap1Ms.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-start.lap1Ms` | `race-start` | track | population | `track:population` | – | 3 | `race-start.lap1` |
| `race-start.gridSlopeMs` | lap 1's extra time per slot behind slot 1: `lap1Ms + gridSlopeMs · (slot − 1)` (run5 revision §2.1, R82) | `race-start` | track | population | `track:population` | – | 2 | `race-start.lap1` |
| `race-start.lap2Ms` | race lap 2's extra time (run5 revision §2.1, R82) | `race-start` | track | each | – | – | 1 | `race-start.lap2` |
| `race-start.lap2Ms.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-start.lap2Ms` | `race-start` | track | each | – | – | 3 | `race-start.lap2` |
| `race-start.lap2Ms.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-start.lap2Ms` | `race-start` | track | population | `track:population` | – | 3 | `race-start.lap2` |
| `race-start.lap2Ms.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-start.lap2Ms` | `race-start` | track | each | – | – | 3 | `race-start.lap2` |
| `race-start.lap2Ms.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-start.lap2Ms` | `race-start` | track | population | `track:population` | – | 3 | `race-start.lap2` |
| `race-start.lap2Ms.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-start.lap2Ms` | `race-start` | track | population | `track:population` | – | 3 | `race-start.lap2` |
| `race-start.driverMs` | a driver role's own start, against the field's lap 1 at its slot (run5 revision §2.1, R82) | `race-start` | driver | each | – | both | 1 | `race-start.driver` |
| `race-start.driverMs.tauRound` | τ_v,W, its round level's spread (math §3.1), each profile's own (R61), of `race-start.driverMs` | `race-start` | driver | each | – | both | 3 | `race-start.driver` |
| `race-start.driverMs.tauRound.tauBetween` | the spread of log τ_v,W between profiles (R61) of `race-start.driverMs` | `race-start` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `race-start.driver` |
| `race-start.driverMs.tauSession` | τ_v,S, its session level's spread (math §3.1), each profile's own (R61), of `race-start.driverMs` | `race-start` | driver | each | – | both | 3 | `race-start.driver` |
| `race-start.driverMs.tauSession.tauBetween` | the spread of log τ_v,S between profiles (R61) of `race-start.driverMs` | `race-start` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `race-start.driver` |
| `race-start.driverMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-start.driverMs` | `race-start` | driver | population | `driver:ai-population`, `driver:defaults` | both | 3 | `race-start.driver` |

## 2. Defaults and expected values

Declared: the declared default (value ± spread, its `from` kind; the reference is in the entry's `from.note`). Neutral: the start of the from-neutral check. Expected: what our research found (value ± spread where known, source), or none known yet.

| Key | Unit | Range | Declared default | Neutral | Expected (source) |
|---|---|---|---|---|---|
| `car-pace.offset` | pctLap | [-0.03, 0.03] | 0 ± 0.015 (neutral) | 0 ± 0.015 | 0 ± 0.005 (car-sum-0 (mean 0); the AI field spans 0.4–0.7 % of lap (research 25)) |
| `car-pace.offset.tauBetween` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | none known yet |
| `driver-pace.offset` | pctLap | [-0.03, 0.03] | 0 ± 0.015 (neutral) | 0 ± 0.015 | 0 ± 0.004 (AI drivers about their rating parent, between sessions τ ≈ 0.37 % (research 26 §2, §3); persons none known yet) |
| `driver-pace.offset.tauRound` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | 0.0022 (research 26 §7a: 0.17–0.26 %) |
| `driver-pace.offset.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `driver-pace.offset.tauSession` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | 0.0037 (research 26 §2, §3: an AI driver’s own swing 0.37 % of a 0.40 % per-session swing) |
| `driver-pace.offset.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `driver-pace.offset.tauBetween` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | none known yet |
| `driver-pace.difficultySlope` | perPoint | [-0.003, 0.001] | -0.0008 ± 0.0004 (research) | 0 ± 0.001 | -0.0008 ± 0.0003 (research 26 §4, research 25 §4) |
| `driver-pace.difficultySlope.tauBetween` | perPoint | [0, 0.002] | 0.0005 ± 0.0005 (neutral) | 0.0005 ± 0.0005 | none known yet |
| `driver-pace.raceMode` | pctLap | [-0.02, 0.06] | 0 ± 0.02 (neutral) | 0 ± 0.02 | none known yet net of fuel and wear (the field’s race pace +3.6 % against qualifying gross, research 26 §5) |
| `driver-pace.raceMode.tauBetween` | pctLap | [0, 0.04] | 0.01 ± 0.01 (neutral) | 0.01 ± 0.01 | none known yet |
| `driver-pace.raceMode.raceLengthBetween` | pctLap | [0, 0.04] | 0.01 ± 0.01 (neutral) | 0.01 ± 0.01 | none known yet |
| `driver-pace.ratingGuess` | perPoint | [-0.002, 0.0005] | -0.00026 ± 0.00013 (research) | 0 ± 0.000625 | -0.00026 (research 26 §6 (25.1 ms per point in qualifying, r 0.62)) |
| `fuel.base` | kgPerLap | [0.5, 4] | 1.8 ± 0.4 (research) | 2.25 ± 0.875 | 1.8 ± 0.1 (research 23c (AI dry 1.71–1.86 kg per lap)) |
| `fuel.base.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.base.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.base.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.base.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.base.tauBetween` | kgPerLap | [0, 1.75] | 0.4375 ± 0.4375 (neutral) | 0.4375 ± 0.4375 | none known yet |
| `fuel.base.raceLengthBetween` | kgPerLap | [0, 1.75] | 0.4375 ± 0.4375 (neutral) | 0.4375 ± 0.4375 | none known yet |
| `fuel.base.noise` | dimensionless | [0, 0.5] | 0.25 ± 0.125 (neutral) | 0.25 ± 0.125 | none known yet |
| `fuel.base.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.base.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.base.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.base.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.base.noise.tauBetween` | dimensionless | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `fuel.sc` | factor | [0, 1.5] | 0.57 ± 0.1 (research) | 1 ± 0.375 | 0.57 (research 19 §2 (123 SC laps)) |
| `fuel.sc.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.sc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.sc.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.sc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.sc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `fuel.sc.raceLengthBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `fuel.sc.noise` | dimensionless | [0, 0.5] | 0.25 ± 0.125 (neutral) | 0.25 ± 0.125 | none known yet |
| `fuel.sc.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.sc.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.sc.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.sc.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.sc.noise.tauBetween` | dimensionless | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `fuel.vsc` | factor | [0, 1.5] | 0.62 ± 0.15 (research) | 1 ± 0.375 | 0.62 (research 19 §2 (70 partial VSC laps, thin)) |
| `fuel.vsc.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.vsc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.vsc.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.vsc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.vsc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `fuel.vsc.raceLengthBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `fuel.vsc.noise` | dimensionless | [0, 0.5] | 0.25 ± 0.125 (neutral) | 0.25 ± 0.125 | none known yet |
| `fuel.vsc.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.vsc.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.vsc.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.vsc.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.vsc.noise.tauBetween` | dimensionless | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `fuel.burnFactor` | factor | [0.5, 1.5] | 1 ± 0.25 (neutral) | 1 ± 0.25 | 1 (AI drivers about the field; humans 1.00–1.08 dry, 1.22 wet (research 23c)) |
| `fuel.burnFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.burnFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.burnFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.burnFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.burnFactor.tauBetween` | factor | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `fuel.burnFactor.raceLengthBetween` | factor | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `fuel.fieldBurnNoise` | dimensionless | [0, 0.5] | 0.25 ± 0.125 (neutral) | 0.25 ± 0.125 | none known yet |
| `fuel.fieldBurnNoise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.fieldBurnNoise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.fieldBurnNoise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.fieldBurnNoise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.fieldBurnNoise.tauBetween` | dimensionless | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `fuel.driverBurnNoiseFactor` | factor | [0.2, 5] | 1 ± 1.2 (neutral) | 1 ± 1.2 | none known yet |
| `fuel.driverBurnNoiseFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.driverBurnNoiseFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.driverBurnNoiseFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `fuel.driverBurnNoiseFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `fuel.driverBurnNoiseFactor.tauBetween` | factor | [0, 2.4] | 0.6 ± 0.6 (neutral) | 0.6 ± 0.6 | none known yet |
| `imperfection.scale` | ms | [0, 3000] | 250 ± 700 (research) | 1500 ± 750 | 200 (research 23b (AI σ 138–257 ms; humans DR 205–331, Asymetrisch 765–885)) |
| `imperfection.scale.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `imperfection.scale.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `imperfection.scale.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `imperfection.scale.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `imperfection.scale.tauBetween` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `imperfection.shape` | dimensionless | [0.2, 10] | 1 ± 2.45 (neutral) | 1 ± 2.45 | none known yet (the family is not chosen) |
| `imperfection.shape.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `imperfection.shape.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `imperfection.shape.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `imperfection.shape.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `imperfection.shape.tauBetween` | dimensionless | [0, 4.9] | 1.225 ± 1.225 (neutral) | 1.225 ± 1.225 | none known yet |
| `incident-rates.retirement` | perLap | [0, 0.05] | 0.0025 ± 0.005 (research) | 0 ± 0.0125 | 0.0025 (research 23b (AI drivers)) |
| `incident-rates.retirement.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.retirement.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.retirement.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.retirement.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.retirement.tauBetween` | perLap | [0, 0.025] | 0.00625 ± 0.00625 (neutral) | 0.00625 ± 0.00625 | none known yet |
| `incident-rates.retirement.raceLengthBetween` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.bigMistake` | perLap | [0, 0.05] | 0.003 ± 0.005 (research) | 0 ± 0.0125 | 0.003 (research 23b (AI drivers)) |
| `incident-rates.bigMistake.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.bigMistake.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.bigMistake.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.bigMistake.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.bigMistake.tauBetween` | perLap | [0, 0.025] | 0.00625 ± 0.00625 (neutral) | 0.00625 ± 0.00625 | none known yet |
| `incident-rates.bigMistake.raceLengthBetween` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.bigMistakeSize` | ms | [5000, 60000] | 11700 ± 6000 (research) | 32500 ± 13750 | 11700 (research 23b (median of 9 AI events)) |
| `incident-rates.bigMistakeSize.tauRound` | ms | [0, 27500] | 6875 ± 6875 (neutral) | 6875 ± 6875 | none known yet |
| `incident-rates.bigMistakeSize.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.bigMistakeSize.tauSession` | ms | [0, 27500] | 6875 ± 6875 (neutral) | 6875 ± 6875 | none known yet |
| `incident-rates.bigMistakeSize.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.bigMistakeSize.tauBetween` | ms | [0, 27500] | 6875 ± 6875 (neutral) | 6875 ± 6875 | none known yet |
| `incident-rates.bigMistakeSize.sigmaLog` | dimensionless | [0, 2] | 0.3 ± 0.3 (research) | 1 ± 0.5 | 0.3 (research 23b (9 AI events, 6.0–19.5 s)) |
| `incident-rates.bigMistakeSize.sigmaLog.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.bigMistakeSize.sigmaLog.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.bigMistakeSize.sigmaLog.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `incident-rates.bigMistakeSize.sigmaLog.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `incident-rates.bigMistakeSize.sigmaLog.tauBetween` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-loss.laneMs.green` | ms | [5000, 45000] | track file `defaults.pitLaneLossMs.green` ± 1000 (file; track population: its mean over the committed track files) | the file value (its `fileCorrection` at 1×) | 16500 ± 1600 (research 26 §7b (stretch measure): Austin 16.43–16.53 s over 3 races, Singapore 19.63 s)   |
| `pit-loss.laneMs.green.tauRound` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.green.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.green.tauSession` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | 100 (research 26 §7b: three Austin races within 0.1 s) |
| `pit-loss.laneMs.green.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.green.tauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.vsc` | ms | [5000, 45000] | track file `defaults.pitLaneLossMs.vsc` ± 2000 (file; track population: its mean over the committed track files) | the file value (its `fileCorrection` at 1×) | 19100 ± 1600 (research 26 §7b.6: Singapore VSC 19.1 s (few stops))   |
| `pit-loss.laneMs.vsc.tauRound` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.vsc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.vsc.tauSession` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.vsc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.vsc.tauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.sc` | ms | [5000, 45000] | track file `defaults.pitLaneLossMs.sc` ± 2000 (file; track population: its mean over the committed track files) | the file value (its `fileCorrection` at 1×) | 16300 ± 1600 (research 26 §7b.6: Austin SC 16.0–16.5 s (few stops; Miami 14.4–21.5 s))   |
| `pit-loss.laneMs.sc.tauRound` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.sc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.sc.tauSession` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.sc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.sc.tauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.inLapShare` | share | [0, 1] | track file `defaults.pitLossInLapShare` ± 0.25 (file; track population: its mean over the committed track files) | the file value (its `fileCorrection` at 0) | none known yet (the stretch’s split per track is new; the old measure matched the file at 2 tracks, research 23c)   |
| `pit-loss.inLapShare.tauRound` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.inLapShare.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.inLapShare.tauSession` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.inLapShare.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.inLapShare.tauBetween` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.inLapShare.noise` | share | [0, 0.5] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-loss.inLapShare.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-loss.inLapShare.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.inLapShare.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-loss.inLapShare.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.inLapShare.noise.tauBetween` | share | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `pit-loss.laneMs.noise` | ms | [0, 3000] | 500 ± 750 (neutral) | 500 ± 750 | none known yet |
| `pit-loss.laneMs.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-loss.laneMs.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-loss.laneMs.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.laneMs.noise.tauBetween` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `pit-loss.laneMs.green.fileCorrection` | factor | [0.5, 2] | 1 ± 0.375 (neutral) (catalogue minimum range / 4: supervisor ruling 2026-12-10, confirmed by the user 2026-12-11, Q2 a) | 1 ± 0.375 | none known yet |
| `pit-loss.laneMs.green.fileTauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.vsc.fileCorrection` | factor | [0.5, 2] | 1 ± 0.375 (neutral) (catalogue minimum range / 4: supervisor ruling 2026-12-10, confirmed by the user 2026-12-11, Q2 a) | 1 ± 0.375 | none known yet |
| `pit-loss.laneMs.vsc.fileTauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.sc.fileCorrection` | factor | [0.5, 2] | 1 ± 0.375 (neutral) (catalogue minimum range / 4: supervisor ruling 2026-12-10, confirmed by the user 2026-12-11, Q2 a) | 1 ± 0.375 | none known yet |
| `pit-loss.laneMs.sc.fileTauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.inLapShare.fileCorrection` | logOdds | [-3, 3] | 0 ± 1.5 (neutral) (catalogue minimum range / 4: supervisor ruling 2026-12-10, confirmed by the user 2026-12-11, Q2 a) | 0 ± 1.5 | none known yet |
| `pit-loss.inLapShare.fileTauBetween` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.stretchEnd` | share | [0, 1] | track file `defaults.pitStretchEndFraction` ± 0.03 (file); a track whose file lacks it: 0.10 ± 0.08 (research seed: the timing line lies in the pit lane, the exit shortly after it; R94) | the file value (its `fileCorrection` at 0), else 0.10 | none known yet |
| `pit-loss.stretchEnd.tauRound` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.stretchEnd.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.stretchEnd.tauSession` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.stretchEnd.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-loss.stretchEnd.tauBetween` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-loss.stretchEnd.fileCorrection` | logOdds | [-3, 3] | 0 ± 1.5 (neutral) | 0 ± 1.5 | none known yet |
| `pit-loss.stretchEnd.fileTauBetween` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-stop.repairMs` | ms | [0, 20000] | 5200 ± 2000 (game) | 10000 ± 5000 | none known yet |
| `pit-stop.repairMs.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-stop.repairMs.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.repairMs.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-stop.repairMs.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.repairMs.tauBetween` | ms | [0, 10000] | 2500 ± 2500 (neutral) | 2500 ± 2500 | none known yet |
| `pit-stop.releaseGapMs` | ms | [0, 4000] | 2000 ± 1000 (neutral) | 2000 ± 1000 | none known yet |
| `pit-stop.releaseGapMs.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-stop.releaseGapMs.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.releaseGapMs.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `pit-stop.releaseGapMs.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.releaseGapMs.tauBetween` | ms | [0, 2000] | 500 ± 500 (neutral) | 500 ± 500 | none known yet |
| `pit-stop.levelMs.1` | ms | [1500, 6000] | 2500 ± 300 (research) | 2625 ± 1125 | 2500 ± 20 (research 28 §2: AI routine stops, 14 %; humans 2483–2516 ms) |
| `pit-stop.levelMs.1.tauRound` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.1.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelMs.1.tauSession` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.1.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelMs.1.tauBetween` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.2` | ms | [1500, 6000] | 2900 ± 300 (research) | 3750 ± 1125 | 2900 ± 20 (research 28 §2: AI routine stops, 18 %) |
| `pit-stop.levelMs.2.tauRound` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.2.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelMs.2.tauSession` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.2.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelMs.2.tauBetween` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.3` | ms | [1500, 6000] | 3330 ± 300 (research) | 4875 ± 1125 | 3330 ± 20 (research 28 §2: AI routine stops, 68 %) |
| `pit-stop.levelMs.3.tauRound` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.3.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelMs.3.tauSession` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelMs.3.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelMs.3.tauBetween` | ms | [0, 2250] | 562.5 ± 562.5 (neutral) | 562.5 ± 562.5 | none known yet |
| `pit-stop.levelJitterMs` | ms | [0, 500] | 20 ± 20 (research) | 250 ± 125 | 18 (research 28 §2: one race’s 19 stops at one level) |
| `pit-stop.levelJitterMs.tauRound` | ms | [0, 250] | 62.5 ± 62.5 (neutral) | 62.5 ± 62.5 | none known yet |
| `pit-stop.levelJitterMs.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelJitterMs.tauSession` | ms | [0, 250] | 62.5 ± 62.5 (neutral) | 62.5 ± 62.5 | none known yet |
| `pit-stop.levelJitterMs.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelJitterMs.tauBetween` | ms | [0, 250] | 62.5 ± 62.5 (neutral) | 62.5 ± 62.5 | none known yet |
| `pit-stop.levelOdds.1` | logOdds | [-6, 6] | -1.58 ± 1 (research) | 0 ± 3 | -1.58 (research 28 §2: ln(0.14 / 0.68)) |
| `pit-stop.levelOdds.1.tauRound` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.levelOdds.1.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelOdds.1.tauSession` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.levelOdds.1.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelOdds.1.tauBetween` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.levelOdds.2` | logOdds | [-6, 6] | -1.33 ± 1 (research) | 0 ± 3 | -1.33 (research 28 §2: ln(0.18 / 0.68)) |
| `pit-stop.levelOdds.2.tauRound` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.levelOdds.2.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelOdds.2.tauSession` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.levelOdds.2.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.levelOdds.2.tauBetween` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.driverLevelOdds.1` | logOdds | [-6, 6] | 0 ± 3 (neutral) | 0 ± 3 | none known yet (AI drivers at the zero point; humans always at level 1, research 28 §2) |
| `pit-stop.driverLevelOdds.1.tauRound` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.driverLevelOdds.1.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.driverLevelOdds.1.tauSession` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.driverLevelOdds.1.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.driverLevelOdds.1.tauBetween` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.driverLevelOdds.2` | logOdds | [-6, 6] | 0 ± 3 (neutral) | 0 ± 3 | none known yet (AI drivers at the zero point; humans always at level 1, research 28 §2) |
| `pit-stop.driverLevelOdds.2.tauRound` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.driverLevelOdds.2.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.driverLevelOdds.2.tauSession` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `pit-stop.driverLevelOdds.2.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `pit-stop.driverLevelOdds.2.tauBetween` | logOdds | [0, 6] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `race-hazard.sc` | perLap | [0, 0.1] | 0.01 ± 0.01 (research) | 0 ± 0.025 | 0.01 (research 23b (4 SCs in about 400 laps)) |
| `race-hazard.sc.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.sc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.sc.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.sc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.sc.tauBetween` | perLap | [0, 0.05] | 0.0125 ± 0.0125 (neutral) | 0.0125 ± 0.0125 | none known yet |
| `race-hazard.sc.raceLengthBetween` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vsc` | perLap | [0, 0.1] | 0.0125 ± 0.01 (research) | 0 ± 0.025 | 0.0125 (research 23b (5 VSCs in about 400 laps)) |
| `race-hazard.vsc.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vsc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vsc.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vsc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vsc.tauBetween` | perLap | [0, 0.05] | 0.0125 ± 0.0125 (neutral) | 0.0125 ± 0.0125 | none known yet |
| `race-hazard.vsc.raceLengthBetween` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scLaps` | laps | [1, 15] | 3 ± 2 (research) | 8 ± 3.5 | 3 (research 23b (Miami laps 2–4, Texas laps 12–14)) |
| `race-hazard.scLaps.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scLaps.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scLaps.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scLaps.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scLaps.tauBetween` | laps | [0, 7] | 1.75 ± 1.75 (neutral) | 1.75 ± 1.75 | none known yet |
| `race-hazard.scLaps.noise` | laps | [0, 5] | 1.25 ± 1.25 (neutral) | 1.25 ± 1.25 | none known yet |
| `race-hazard.scLaps.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scLaps.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scLaps.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scLaps.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scLaps.noise.tauBetween` | laps | [0, 2.5] | 0.625 ± 0.625 (neutral) | 0.625 ± 0.625 | none known yet |
| `race-hazard.vscLaps` | laps | [1, 15] | 1.5 ± 1.5 (research) | 8 ± 3.5 | 1.5 (research 23b (Miami laps 13–14, Singapore 42–43)) |
| `race-hazard.vscLaps.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vscLaps.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vscLaps.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vscLaps.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vscLaps.tauBetween` | laps | [0, 7] | 1.75 ± 1.75 (neutral) | 1.75 ± 1.75 | none known yet |
| `race-hazard.vscLaps.noise` | laps | [0, 5] | 1.25 ± 1.25 (neutral) | 1.25 ± 1.25 | none known yet |
| `race-hazard.vscLaps.noise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vscLaps.noise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vscLaps.noise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vscLaps.noise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vscLaps.noise.tauBetween` | laps | [0, 2.5] | 0.625 ± 0.625 (neutral) | 0.625 ± 0.625 | none known yet |
| `race-hazard.scPaceFactor` | factor | [1, 2] | 1.27 ± 0.15 (research) | 1.5 ± 0.25 | none known yet |
| `race-hazard.scPaceFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scPaceFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scPaceFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scPaceFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scPaceFactor.tauBetween` | factor | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `race-hazard.scDeltaFactor` | factor | [1, 2] | 1.1 ± 0.25 (neutral) | 1.1 ± 0.25 | none known yet |
| `race-hazard.scDeltaFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scDeltaFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scDeltaFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.scDeltaFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scDeltaFactor.tauBetween` | factor | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `race-hazard.scQueueGapMs` | ms | [0, 3000] | 800 ± 800 (neutral) | 800 ± 800 | none known yet |
| `race-hazard.scQueueGapMs.tauRound` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `race-hazard.scQueueGapMs.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scQueueGapMs.tauSession` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `race-hazard.scQueueGapMs.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.scQueueGapMs.tauBetween` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `race-hazard.vscPaceFactor` | factor | [1, 2] | 1.19 ± 0.15 (research) | 1.5 ± 0.25 | none known yet |
| `race-hazard.vscPaceFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vscPaceFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vscPaceFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-hazard.vscPaceFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-hazard.vscPaceFactor.tauBetween` | factor | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `race-interaction.passDifficulty` | logOdds | [-1, 6] | 2.629 ± 1.2 (research) | 0 ± 1.75 | 2.629 (research 19 pass-curve refit (level −2.629)) |
| `race-interaction.passDifficulty.tauRound` | logOdds | [0, 3.5] | 0.875 ± 0.875 (neutral) | 0.875 ± 0.875 | none known yet |
| `race-interaction.passDifficulty.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-interaction.passDifficulty.tauSession` | logOdds | [0, 3.5] | 0.875 ± 0.875 (neutral) | 0.875 ± 0.875 | none known yet |
| `race-interaction.passDifficulty.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-interaction.passDifficulty.tauBetween` | logOdds | [0, 3.5] | 0.875 ± 0.875 (neutral) | 0.875 ± 0.875 | none known yet |
| `race-interaction.racecraft` | logOdds | [-3, 3] | 0 ± 1.5 (neutral) | 0 ± 1.5 | 0 (ai-racecraft-0 (the AI field); per driver none known yet) |
| `race-interaction.racecraft.tauRound` | logOdds | [0, 3] | 0.75 ± 0.75 (neutral) | 0.75 ± 0.75 | none known yet |
| `race-interaction.racecraft.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-interaction.racecraft.tauSession` | logOdds | [0, 3] | 0.75 ± 0.75 (neutral) | 0.75 ± 0.75 | none known yet |
| `race-interaction.racecraft.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-interaction.racecraft.tauBetween` | logOdds | [0, 3] | 0.75 ± 0.75 (neutral) | 0.75 ± 0.75 | none known yet |
| `ratings.overall` | points | [0, 100] | ratings file `overall` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.pace` | points | [0, 100] | ratings file `pace` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.awareness` | points | [0, 100] | ratings file `awareness` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.experience` | points | [0, 100] | ratings file `experience` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.racecraft` | points | [0, 100] | ratings file `racecraft` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.paceRef` | points | [0, 100] | the ratings file's mean `pace` ± 0 (ratingsMean) | game-stated (kept) | the ratings file’s grid mean (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.paceSd` | points | [0, 100] | the ratings file's standard deviation of `pace` ± 0 (ratingsSd) | game-stated (kept) | the ratings file’s grid standard deviation (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `session-levels.base.tauSession` | pctLap | [0, 0.02] | 0.0044 ± 0.0025 (research) | 0.005 ± 0.005 | 0.0044 ± 0.0019 (research 26 §5 (0.44 % [0.29, 0.66])) |
| `session-levels.base.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `session-levels.base.tauRound` | pctLap | [0, 0.02] | 0.0021 ± 0.0025 (research) | 0.005 ± 0.005 | 0.0021 ± 0.0022 (research 26 §5 (0.21 % [0.06, 0.50])) |
| `session-levels.base.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `session-levels.difficultySlope` | perPoint | [-0.003, 0.001] | -0.0008 ± 0.0004 (research) | 0 ± 0.001 | -0.0008 ± 0.0002 (research 26 §4 (−0.8 % per 10 points)) |
| `session-levels.base` | ms | [40000, 160000] | 100000 ± 30000 (neutral) | 100000 ± 30000 | none known yet as a profile value (per track; AI medians e.g. Suzuka qualifying 91.5 s at difficulty 90, research 26 §4) |
| `session-levels.base.tauBetween` | ms | [0, 60000] | 15000 ± 15000 (neutral) | 15000 ± 15000 | none known yet |
| `track-evolution.fuelEffect` | msPerKg | [0, 100] | 30 ± 15 (literature) | 0 ± 25 | 20 ± 10 (research 12 §3 (Texas 20 ms/kg, 90 % −2…42; Mexico ≥ 21)) |
| `track-evolution.fuelEffect.tauBetween` | msPerKg | [0, 50] | 12.5 ± 12.5 (neutral) | 12.5 ± 12.5 | none known yet |
| `track-evolution.fuelEffect.raceLengthBetween` | msPerKg | [0, 50] | 12.5 ± 12.5 (neutral) | 12.5 ± 12.5 | none known yet |
| `track-evolution.evolution` | pctLapPerLap | [-0.001, 0.001] | 0 ± 0.0005 (neutral) | 0 ± 0.0005 | none known yet |
| `track-evolution.evolution.tauRound` | pctLapPerLap | [0, 0.001] | 0.00025 ± 0.00025 (neutral) | 0.00025 ± 0.00025 | none known yet |
| `track-evolution.evolution.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `track-evolution.evolution.tauSession` | pctLapPerLap | [0, 0.001] | 0.00025 ± 0.00025 (neutral) | 0.00025 ± 0.00025 | none known yet |
| `track-evolution.evolution.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `track-evolution.evolution.tauBetween` | pctLapPerLap | [0, 0.001] | 0.00025 ± 0.00025 (neutral) | 0.00025 ± 0.00025 | none known yet |
| `track-evolution.evolution.raceLengthBetween` | pctLapPerLap | [0, 0.001] | 0.00025 ± 0.00025 (neutral) | 0.00025 ± 0.00025 | none known yet |
| `track-wetness.wetting` | msPerLap | [0, 20000] | 8500 ± 5000 (research) | 0 ± 5000 | 8500 (research 19 wetness dynamics (one onset)) |
| `track-wetness.wetting.tauBetween` | msPerLap | [0, 10000] | 2500 ± 2500 (neutral) | 2500 ± 2500 | none known yet |
| `track-wetness.drying` | msPerLap | [0, 10000] | 3000 ± 2500 (research) | 0 ± 2500 | 3000 (research 19 wetness dynamics (one drying)) |
| `track-wetness.drying.tauBetween` | msPerLap | [0, 5000] | 1250 ± 1250 (neutral) | 1250 ± 1250 | none known yet |
| `tyre-pace.freshOffset` | pctLap | [-0.1, 0.2] | 0 ± 0.075 (neutral) | 0 ± 0.075 | 0 ± 0.01 (the slick family about C3; per compound research 22 §5 (the game’s lapDeltaTime between fresh sets), inter +3.7 %, wet +8.5 % (math §7.1, research 19)) |
| `tyre-pace.freshOffset.tauBetween` | pctLap | [0, 0.15] | 0.0375 ± 0.0375 (neutral) | 0.0375 ± 0.0375 | none known yet |
| `tyre-pace.lossPerPct` | msPerPct | [0, 200] | 45 ± 40 (research) | 0 ± 50 | 45 ± 25 (research 22 §6 (slick family; per compound C1 17–26 … C4 66–84, inter 10–12 ms/%)) |
| `tyre-pace.lossPerPct.tauBetween` | msPerPct | [0, 100] | 25 ± 25 (neutral) | 25 ± 25 | none known yet |
| `tyre-pace.lossPerPct.raceLengthBetween` | msPerPct | [0, 100] | 25 ± 25 (neutral) | 25 ± 25 | none known yet |
| `tyre-pace.lossCurve.3` | ms | [0, 600] | 135 ± 120 (research) | 0 ± 150 | 135 ± 75 (research 22 §6 slope × 3 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.3.tauBetween` | ms | [0, 300] | 75 ± 75 (neutral) | 75 ± 75 | none known yet |
| `tyre-pace.lossCurve.6` | ms | [0, 1200] | 270 ± 240 (research) | 0 ± 300 | 270 ± 150 (research 22 §6 slope × 6 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.6.tauBetween` | ms | [0, 600] | 150 ± 150 (neutral) | 150 ± 150 | none known yet |
| `tyre-pace.lossCurve.9` | ms | [0, 1800] | 405 ± 360 (research) | 0 ± 450 | 405 ± 225 (research 22 §6 slope × 9 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.9.tauBetween` | ms | [0, 900] | 225 ± 225 (neutral) | 225 ± 225 | none known yet |
| `tyre-pace.lossCurve.12` | ms | [0, 2400] | 540 ± 480 (research) | 0 ± 600 | 540 ± 300 (research 22 §6 slope × 12 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.12.tauBetween` | ms | [0, 1200] | 300 ± 300 (neutral) | 300 ± 300 | none known yet |
| `tyre-pace.lossCurve.15` | ms | [0, 3000] | 675 ± 600 (research) | 0 ± 750 | 675 ± 375 (research 22 §6 slope × 15 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.15.tauBetween` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `tyre-pace.lossCurve.20` | ms | [0, 4000] | 900 ± 800 (research) | 0 ± 1000 | 900 ± 500 (research 22 §6 slope × 20 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.20.tauBetween` | ms | [0, 2000] | 500 ± 500 (neutral) | 500 ± 500 | none known yet |
| `tyre-pace.lossCurve.30` | ms | [0, 6000] | 1350 ± 1200 (research) | 0 ± 1500 | 1350 ± 750 (research 22 §6 slope × 30 %; research 27 §4 curve (about 30 ms/% below 6 %, 70–130 between 6 and 12 %, then 60–70)) |
| `tyre-pace.lossCurve.30.tauBetween` | ms | [0, 3000] | 750 ± 750 (neutral) | 750 ± 750 | none known yet |
| `tyre-pace.lossScale` | factor | [0.3, 3] | 1 ± 0.3 (research) | 1 ± 0.7 | 1.3 ± 0.1 (research 27 (full races 1.29 ± 0.08; mediumLong 0.74 ± 0.28)) |
| `tyre-pace.lossScale.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `tyre-pace.lossScale.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-pace.lossScale.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `tyre-pace.lossScale.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-pace.lossScale.tauBetween` | factor | [0, 1.35] | 0.3375 ± 0.3375 (neutral) | 0.3375 ± 0.3375 | none known yet |
| `tyre-pace.lossScale.raceLengthBetween` | factor | [0, 1.35] | 0.3375 ± 0.3375 (neutral) | 0.3375 ± 0.3375 | none known yet |
| `tyre-pace.freshOffset.spread` | pctLap | [0, 0.075] | 0.0375 ± 0.01875 (neutral) | 0.0375 ± 0.01875 | none known yet |
| `tyre-pace.freshOffset.spread.tauBetween` | pctLap | [0, 0.0375] | 0.009375 ± 0.009375 (neutral) | 0.009375 ± 0.009375 | none known yet |
| `tyre-pace.lossCurve.spread` | dimensionless | [0, 0.5] | 0.25 ± 0.125 (neutral) | 0.25 ± 0.125 | none known yet |
| `tyre-pace.lossCurve.spread.tauBetween` | dimensionless | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `tyre-pace.fieldLapNoiseMs` | ms | [0, 1000] | 500 ± 250 (neutral) | 500 ± 250 | none known yet |
| `tyre-pace.fieldLapNoiseMs.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `tyre-pace.fieldLapNoiseMs.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-pace.fieldLapNoiseMs.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `tyre-pace.fieldLapNoiseMs.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-pace.fieldLapNoiseMs.tauBetween` | ms | [0, 500] | 125 ± 125 (neutral) | 125 ± 125 | none known yet |
| `tyre-pace.driverLapNoiseFactor` | factor | [0.2, 5] | 1 ± 1.2 (neutral) | 1 ± 1.2 | none known yet |
| `tyre-pace.driverLapNoiseFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `tyre-pace.driverLapNoiseFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-pace.driverLapNoiseFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `tyre-pace.driverLapNoiseFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-pace.driverLapNoiseFactor.tauBetween` | factor | [0, 2.4] | 0.6 ± 0.6 (neutral) | 0.6 ± 0.6 | none known yet |
| `tyre-warmup.lap1` | ms | [-3000, 5000] | 0 ± 2000 (neutral) | 0 ± 2000 | none known yet (the out-lap outside the stretch; raw check 9: Singapore +0.9 s, Austin −0.6 to −1.9 s, holding the fresh-set gain, research 26 §7c) |
| `tyre-warmup.lap1.tauRound` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap1.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-warmup.lap1.tauSession` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap1.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-warmup.lap1.tauBetween` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap2` | ms | [-3000, 5000] | 0 ± 2000 (neutral) | 0 ± 2000 | 0 ± 800 (research 21 §6: dry C3 −51 ms on lap 2 (22 stints); soft −2.1 s (a fresh-set peak); inters +776 ms) |
| `tyre-warmup.lap2.tauRound` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap2.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-warmup.lap2.tauSession` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap2.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `tyre-warmup.lap2.tauBetween` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `wear-factors.tyre` | factor | [0.1, 3] | 0.64 ± 0.4 (research) | 1 ± 0.725 | 0.64 ± 0.04 (research 26 §2 (0.56–0.69, mean of four corners); research 22 §1.2 worst corner 0.86) |
| `wear-factors.tyre.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.tyre.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet per track (it averages about 1, the zero point track-wear-1) |
| `wear-factors.trackCorrection.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.16` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.16.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.16.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.16.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.16.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.16.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.16.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.17` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.17.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.17.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.17.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.17.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.17.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.17.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.18` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.18.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.18.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.18.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.18.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.18.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.18.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.19` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.19.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.19.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.19.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.19.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.19.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.19.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.20` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.20.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.20.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.20.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.20.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.20.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.20.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.21` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.21.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.21.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.21.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.21.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.21.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.21.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.22` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.22.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.22.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.22.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.22.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.22.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.22.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.7` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.7.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.7.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.7.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.7.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.7.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.7.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.8` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.8.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.8.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.8.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.trackCorrection.8.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.trackCorrection.8.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.8.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.driver` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | 1 ± 0.024 (AI drivers: persistent effect ≈ 2.4 % (research 26 §2); humans 1.19 (DR) and 1.42 (Asym) × the game rate in the worst corner (research 22 §1.3)) |
| `wear-factors.driver.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.driver.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.driver.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.driver.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.driver.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | 0.024 (research 26 §2: persistent AI driver effect) |
| `wear-factors.driver.raceLengthBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.fieldLapNoise` | dimensionless | [0, 0.5] | 0.25 ± 0.125 (neutral) | 0.25 ± 0.125 | none known yet |
| `wear-factors.fieldLapNoise.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.fieldLapNoise.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.fieldLapNoise.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.fieldLapNoise.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.fieldLapNoise.tauBetween` | dimensionless | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `wear-factors.driverLapNoiseFactor` | factor | [0.2, 5] | 1 ± 1.2 (neutral) | 1 ± 1.2 | none known yet |
| `wear-factors.driverLapNoiseFactor.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.driverLapNoiseFactor.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.driverLapNoiseFactor.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-factors.driverLapNoiseFactor.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-factors.driverLapNoiseFactor.tauBetween` | factor | [0, 2.4] | 0.6 ± 0.6 (neutral) | 0.6 ± 0.6 | none known yet |
| `wear-terms.dryingPerS` | perS | [-0.05, 0.3] | 0 ± 0.0875 (neutral) | 0 ± 0.0875 | 0.06 ± 0.03 (research 21 §3: inters +3–9 % per s of wetness lost (pooled +0.076 %/lap per s), wets +0.03 (thin); slicks none known yet) |
| `wear-terms.dryingPerS.tauBetween` | perS | [0, 0.175] | 0.04375 ± 0.04375 (neutral) | 0.04375 ± 0.04375 | none known yet |
| `wear-terms.heatPerC` | pctPerLapPerC | [0, 0.5] | 0 ± 0.125 (neutral) | 0 ± 0.125 | 0.042 (research 20 §6: inters 0.042 %/lap per °C (404 corner-laps); slicks and wets 0) |
| `wear-terms.heatPerC.tauBetween` | pctPerLapPerC | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `wear-terms.neutralised.sc` | factor | [0, 1.5] | 0.36 ± 0.15 (research) | 1 ± 0.375 | 0.36 (research 19 §2 (123 SC laps, 4 SCs)) |
| `wear-terms.neutralised.sc.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-terms.neutralised.sc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-terms.neutralised.sc.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-terms.neutralised.sc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-terms.neutralised.sc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `wear-terms.neutralised.sc.raceLengthBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `wear-terms.neutralised.vsc` | factor | [0, 1.5] | 0.24 ± 0.25 (research) | 1 ± 0.375 | 0.24 (research 19 §2 (70 partial VSC laps, thin)) |
| `wear-terms.neutralised.vsc.tauRound` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-terms.neutralised.vsc.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-terms.neutralised.vsc.tauSession` | dimensionless | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wear-terms.neutralised.vsc.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `wear-terms.neutralised.vsc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `wear-terms.neutralised.vsc.raceLengthBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `wet-pace.slope` | msPerMs | [0, 2] | 0.5 ± 0.5 (research) | 1 ± 0.5 | 0.5 (research 19 §4 (inter 0.5, wet 0.25; slicks 1 by definition)) |
| `wet-pace.kappa` | msPerMs | [-1, 1] | 0 ± 0.5 (neutral) | 0 ± 0.5 | none known yet |
| `wet-pace.kappa.tauBetween` | msPerMs | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `race-start.lap1Ms` | ms | [-3000, 15000] | 1500 ± 3000 (research) | 0 ± 4500 | none known yet |
| `race-start.lap1Ms.tauRound` | ms | [0, 9000] | 2250 ± 2250 (neutral) | 2250 ± 2250 | none known yet |
| `race-start.lap1Ms.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-start.lap1Ms.tauSession` | ms | [0, 9000] | 2250 ± 2250 (neutral) | 2250 ± 2250 | none known yet |
| `race-start.lap1Ms.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-start.lap1Ms.tauBetween` | ms | [0, 9000] | 2250 ± 2250 (neutral) | 2250 ± 2250 | none known yet |
| `race-start.gridSlopeMs` | msPerSlot | [0, 1500] | 384 ± 200 (research) | 0 ± 375 | 384 (research 28 §3 (220 cars, 12 races)) |
| `race-start.lap2Ms` | ms | [-3000, 10000] | 1500 ± 3000 (research) | 0 ± 3250 | none known yet |
| `race-start.lap2Ms.tauRound` | ms | [0, 6500] | 1625 ± 1625 (neutral) | 1625 ± 1625 | none known yet |
| `race-start.lap2Ms.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-start.lap2Ms.tauSession` | ms | [0, 6500] | 1625 ± 1625 (neutral) | 1625 ± 1625 | none known yet |
| `race-start.lap2Ms.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-start.lap2Ms.tauBetween` | ms | [0, 6500] | 1625 ± 1625 (neutral) | 1625 ± 1625 | none known yet |
| `race-start.driverMs` | ms | [-5000, 5000] | 0 ± 2500 (neutral) | 0 ± 2500 | none known yet |
| `race-start.driverMs.tauRound` | ms | [0, 5000] | 1250 ± 1250 (neutral) | 1250 ± 1250 | none known yet |
| `race-start.driverMs.tauRound.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-start.driverMs.tauSession` | ms | [0, 5000] | 1250 ± 1250 (neutral) | 1250 ± 1250 | none known yet |
| `race-start.driverMs.tauSession.tauBetween` | dimensionless | [0, 2] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |
| `race-start.driverMs.tauBetween` | ms | [0, 5000] | 1250 ± 1250 (neutral) | 1250 ± 1250 | none known yet |

## 3. Parents each estimator must declare

Per kind of profile holding the entry (`Estimator.parents`; math §4.2): `<profile> · <key>` (`self`: the same profile; `same`: the entry's own key), `rating` (an AI driver's rating slope × (`ratings.pace` − r_ref)), `zeroPoint <id>` (exact, spread 0) or `null` (a root on its declared default). Each-entries list every kind of their type, population entries their holder's kind.

| Key | Parents |
|---|---|
| `car-pace.offset` | car = zeroPoint car-sum-0; carPopulation = null |
| `car-pace.offset.tauBetween` | carPopulation = null |
| `driver-pace.offset` | aiDriver = rating; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `driver-pace.offset.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `driver-pace.offset.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `driver-pace.offset.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `driver-pace.offset.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `driver-pace.offset.tauBetween` | aiPopulation = null; driverDefaults = null |
| `driver-pace.difficultySlope` | aiDriver = driver:ai-population · session-levels.difficultySlope; person = null; aiPopulation = null; driverDefaults = null |
| `driver-pace.difficultySlope.tauBetween` | aiPopulation = null |
| `driver-pace.raceMode` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `driver-pace.raceMode.tauBetween` | aiPopulation = null; driverDefaults = null |
| `driver-pace.raceMode.raceLengthBetween` | aiPopulation = null; driverDefaults = null |
| `driver-pace.ratingGuess` | aiPopulation = null |
| `fuel.base` | track = track:population · same; trackPopulation = null |
| `fuel.base.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.base.tauRound.tauBetween` | trackPopulation = null |
| `fuel.base.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.base.tauSession.tauBetween` | trackPopulation = null |
| `fuel.base.tauBetween` | trackPopulation = null |
| `fuel.base.raceLengthBetween` | trackPopulation = null |
| `fuel.base.noise` | track = track:population · same; trackPopulation = null |
| `fuel.base.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.base.noise.tauRound.tauBetween` | trackPopulation = null |
| `fuel.base.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.base.noise.tauSession.tauBetween` | trackPopulation = null |
| `fuel.base.noise.tauBetween` | trackPopulation = null |
| `fuel.sc` | track = track:population · same; trackPopulation = null |
| `fuel.sc.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.sc.tauRound.tauBetween` | trackPopulation = null |
| `fuel.sc.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.sc.tauSession.tauBetween` | trackPopulation = null |
| `fuel.sc.tauBetween` | trackPopulation = null |
| `fuel.sc.raceLengthBetween` | trackPopulation = null |
| `fuel.sc.noise` | track = track:population · same; trackPopulation = null |
| `fuel.sc.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.sc.noise.tauRound.tauBetween` | trackPopulation = null |
| `fuel.sc.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.sc.noise.tauSession.tauBetween` | trackPopulation = null |
| `fuel.sc.noise.tauBetween` | trackPopulation = null |
| `fuel.vsc` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.tauRound.tauBetween` | trackPopulation = null |
| `fuel.vsc.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.tauSession.tauBetween` | trackPopulation = null |
| `fuel.vsc.tauBetween` | trackPopulation = null |
| `fuel.vsc.raceLengthBetween` | trackPopulation = null |
| `fuel.vsc.noise` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.noise.tauRound.tauBetween` | trackPopulation = null |
| `fuel.vsc.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.noise.tauSession.tauBetween` | trackPopulation = null |
| `fuel.vsc.noise.tauBetween` | trackPopulation = null |
| `fuel.burnFactor` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.tauBetween` | aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.raceLengthBetween` | aiPopulation = null; driverDefaults = null |
| `fuel.fieldBurnNoise` | track = track:population · same; trackPopulation = null |
| `fuel.fieldBurnNoise.tauRound` | track = track:population · same; trackPopulation = null |
| `fuel.fieldBurnNoise.tauRound.tauBetween` | trackPopulation = null |
| `fuel.fieldBurnNoise.tauSession` | track = track:population · same; trackPopulation = null |
| `fuel.fieldBurnNoise.tauSession.tauBetween` | trackPopulation = null |
| `fuel.fieldBurnNoise.tauBetween` | trackPopulation = null |
| `fuel.driverBurnNoiseFactor` | aiDriver = zeroPoint ai-burn-noise-1; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.driverBurnNoiseFactor.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.driverBurnNoiseFactor.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `fuel.driverBurnNoiseFactor.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.driverBurnNoiseFactor.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `fuel.driverBurnNoiseFactor.tauBetween` | aiPopulation = null; driverDefaults = null |
| `imperfection.scale` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.scale.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.scale.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `imperfection.scale.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.scale.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `imperfection.scale.tauBetween` | aiPopulation = null; driverDefaults = null |
| `imperfection.shape` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.shape.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.shape.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `imperfection.shape.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.shape.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `imperfection.shape.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.raceLengthBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.raceLengthBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.sigmaLog` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.sigmaLog.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.sigmaLog.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.sigmaLog.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.sigmaLog.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.sigmaLog.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-loss.laneMs.green` | track = file; trackPopulation = null |
| `pit-loss.laneMs.green.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.green.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.green.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.green.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.green.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.vsc` | track = file; trackPopulation = null |
| `pit-loss.laneMs.vsc.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.vsc.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.vsc.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.vsc.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.vsc.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.sc` | track = file; trackPopulation = null |
| `pit-loss.laneMs.sc.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.sc.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.sc.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.sc.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.sc.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare` | track = file; trackPopulation = null |
| `pit-loss.inLapShare.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.inLapShare.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.inLapShare.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare.noise` | track = track:population · same; trackPopulation = null |
| `pit-loss.inLapShare.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.inLapShare.noise.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.inLapShare.noise.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare.noise.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.noise` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.noise.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.noise.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.noise.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.green.fileCorrection` | trackPopulation = null |
| `pit-loss.laneMs.green.fileTauBetween` | trackPopulation = null |
| `pit-loss.laneMs.vsc.fileCorrection` | trackPopulation = null |
| `pit-loss.laneMs.vsc.fileTauBetween` | trackPopulation = null |
| `pit-loss.laneMs.sc.fileCorrection` | trackPopulation = null |
| `pit-loss.laneMs.sc.fileTauBetween` | trackPopulation = null |
| `pit-loss.inLapShare.fileCorrection` | trackPopulation = null |
| `pit-loss.inLapShare.fileTauBetween` | trackPopulation = null |
| `pit-loss.stretchEnd` | track = file; trackPopulation = null |
| `pit-loss.stretchEnd.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-loss.stretchEnd.tauRound.tauBetween` | trackPopulation = null |
| `pit-loss.stretchEnd.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-loss.stretchEnd.tauSession.tauBetween` | trackPopulation = null |
| `pit-loss.stretchEnd.tauBetween` | trackPopulation = null |
| `pit-loss.stretchEnd.fileCorrection` | trackPopulation = null |
| `pit-loss.stretchEnd.fileTauBetween` | trackPopulation = null |
| `pit-stop.repairMs` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.repairMs.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.repairMs.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.repairMs.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.repairMs.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.repairMs.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.releaseGapMs` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.releaseGapMs.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.releaseGapMs.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.releaseGapMs.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.releaseGapMs.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.releaseGapMs.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.levelMs.1` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.1.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.1.tauRound.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.1.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.1.tauSession.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.1.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.2` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.2.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.2.tauRound.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.2.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.2.tauSession.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.2.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.3` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.3.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.3.tauRound.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.3.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelMs.3.tauSession.tauBetween` | trackPopulation = null |
| `pit-stop.levelMs.3.tauBetween` | trackPopulation = null |
| `pit-stop.levelJitterMs` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelJitterMs.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelJitterMs.tauRound.tauBetween` | trackPopulation = null |
| `pit-stop.levelJitterMs.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelJitterMs.tauSession.tauBetween` | trackPopulation = null |
| `pit-stop.levelJitterMs.tauBetween` | trackPopulation = null |
| `pit-stop.levelOdds.1` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.1.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.1.tauRound.tauBetween` | trackPopulation = null |
| `pit-stop.levelOdds.1.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.1.tauSession.tauBetween` | trackPopulation = null |
| `pit-stop.levelOdds.1.tauBetween` | trackPopulation = null |
| `pit-stop.levelOdds.2` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.2.tauRound` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.2.tauRound.tauBetween` | trackPopulation = null |
| `pit-stop.levelOdds.2.tauSession` | track = track:population · same; trackPopulation = null |
| `pit-stop.levelOdds.2.tauSession.tauBetween` | trackPopulation = null |
| `pit-stop.levelOdds.2.tauBetween` | trackPopulation = null |
| `pit-stop.driverLevelOdds.1` | aiDriver = zeroPoint ai-stop-odds-1-0; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.1.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.1.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.1.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.1.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.1.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.2` | aiDriver = zeroPoint ai-stop-odds-2-0; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.2.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.2.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.2.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.2.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `pit-stop.driverLevelOdds.2.tauBetween` | aiPopulation = null; driverDefaults = null |
| `race-hazard.sc` | track = track:population · same; trackPopulation = null |
| `race-hazard.sc.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.sc.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.sc.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.sc.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.sc.tauBetween` | trackPopulation = null |
| `race-hazard.sc.raceLengthBetween` | trackPopulation = null |
| `race-hazard.vsc` | track = track:population · same; trackPopulation = null |
| `race-hazard.vsc.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.vsc.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.vsc.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.vsc.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.vsc.tauBetween` | trackPopulation = null |
| `race-hazard.vsc.raceLengthBetween` | trackPopulation = null |
| `race-hazard.scLaps` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.scLaps.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.scLaps.tauBetween` | trackPopulation = null |
| `race-hazard.scLaps.noise` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.noise.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.scLaps.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.noise.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.scLaps.noise.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps.noise` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.noise.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.noise.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps.noise.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.noise.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps.noise.tauBetween` | trackPopulation = null |
| `race-hazard.scPaceFactor` | track = track:population · same; trackPopulation = null |
| `race-hazard.scPaceFactor.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.scPaceFactor.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.scPaceFactor.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.scPaceFactor.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.scPaceFactor.tauBetween` | trackPopulation = null |
| `race-hazard.scDeltaFactor` | track = track:population · same; trackPopulation = null |
| `race-hazard.scDeltaFactor.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.scDeltaFactor.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.scDeltaFactor.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.scDeltaFactor.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.scDeltaFactor.tauBetween` | trackPopulation = null |
| `race-hazard.scQueueGapMs` | track = track:population · same; trackPopulation = null |
| `race-hazard.scQueueGapMs.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.scQueueGapMs.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.scQueueGapMs.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.scQueueGapMs.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.scQueueGapMs.tauBetween` | trackPopulation = null |
| `race-hazard.vscPaceFactor` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscPaceFactor.tauRound` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscPaceFactor.tauRound.tauBetween` | trackPopulation = null |
| `race-hazard.vscPaceFactor.tauSession` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscPaceFactor.tauSession.tauBetween` | trackPopulation = null |
| `race-hazard.vscPaceFactor.tauBetween` | trackPopulation = null |
| `race-interaction.passDifficulty` | track = track:population · same; trackPopulation = null |
| `race-interaction.passDifficulty.tauRound` | track = track:population · same; trackPopulation = null |
| `race-interaction.passDifficulty.tauRound.tauBetween` | trackPopulation = null |
| `race-interaction.passDifficulty.tauSession` | track = track:population · same; trackPopulation = null |
| `race-interaction.passDifficulty.tauSession.tauBetween` | trackPopulation = null |
| `race-interaction.passDifficulty.tauBetween` | trackPopulation = null |
| `race-interaction.racecraft` | aiDriver = zeroPoint ai-racecraft-0; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-interaction.racecraft.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-interaction.racecraft.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `race-interaction.racecraft.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-interaction.racecraft.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `race-interaction.racecraft.tauBetween` | aiPopulation = null; driverDefaults = null |
| `ratings.overall` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.pace` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.awareness` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.experience` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.racecraft` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.paceRef` | aiPopulation = null |
| `ratings.paceSd` | aiPopulation = null |
| `session-levels.base.tauSession` | track = track:population · same; trackPopulation = null |
| `session-levels.base.tauSession.tauBetween` | trackPopulation = null |
| `session-levels.base.tauRound` | track = track:population · same; trackPopulation = null |
| `session-levels.base.tauRound.tauBetween` | trackPopulation = null |
| `session-levels.difficultySlope` | aiPopulation = null |
| `session-levels.base` | track = track:population · same; trackPopulation = null |
| `session-levels.base.tauBetween` | trackPopulation = null |
| `track-evolution.fuelEffect` | track = track:population · same; trackPopulation = null |
| `track-evolution.fuelEffect.tauBetween` | trackPopulation = null |
| `track-evolution.fuelEffect.raceLengthBetween` | trackPopulation = null |
| `track-evolution.evolution` | track = track:population · same; trackPopulation = null |
| `track-evolution.evolution.tauRound` | track = track:population · same; trackPopulation = null |
| `track-evolution.evolution.tauRound.tauBetween` | trackPopulation = null |
| `track-evolution.evolution.tauSession` | track = track:population · same; trackPopulation = null |
| `track-evolution.evolution.tauSession.tauBetween` | trackPopulation = null |
| `track-evolution.evolution.tauBetween` | trackPopulation = null |
| `track-evolution.evolution.raceLengthBetween` | trackPopulation = null |
| `track-wetness.wetting` | track = track:population · same; trackPopulation = null |
| `track-wetness.wetting.tauBetween` | trackPopulation = null |
| `track-wetness.drying` | track = track:population · same; trackPopulation = null |
| `track-wetness.drying.tauBetween` | trackPopulation = null |
| `tyre-pace.freshOffset` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.freshOffset.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossPerPct` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossPerPct.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossPerPct.raceLengthBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.3` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.3.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.6` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.6.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.9` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.9.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.12` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.12.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.15` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.15.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.20` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.20.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.30` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.30.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossScale` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossScale.tauRound` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `tyre-pace.lossScale.tauRound.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossScale.tauSession` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `tyre-pace.lossScale.tauSession.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossScale.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossScale.raceLengthBetween` | tyrePopulation = null |
| `tyre-pace.freshOffset.spread` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.freshOffset.spread.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossCurve.spread` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossCurve.spread.tauBetween` | tyrePopulation = null |
| `tyre-pace.fieldLapNoiseMs` | track = track:population · same; trackPopulation = null |
| `tyre-pace.fieldLapNoiseMs.tauRound` | track = track:population · same; trackPopulation = null |
| `tyre-pace.fieldLapNoiseMs.tauRound.tauBetween` | trackPopulation = null |
| `tyre-pace.fieldLapNoiseMs.tauSession` | track = track:population · same; trackPopulation = null |
| `tyre-pace.fieldLapNoiseMs.tauSession.tauBetween` | trackPopulation = null |
| `tyre-pace.fieldLapNoiseMs.tauBetween` | trackPopulation = null |
| `tyre-pace.driverLapNoiseFactor` | aiDriver = zeroPoint ai-lap-noise-1; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `tyre-pace.driverLapNoiseFactor.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `tyre-pace.driverLapNoiseFactor.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `tyre-pace.driverLapNoiseFactor.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `tyre-pace.driverLapNoiseFactor.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `tyre-pace.driverLapNoiseFactor.tauBetween` | aiPopulation = null; driverDefaults = null |
| `tyre-warmup.lap1` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-warmup.lap1.tauRound` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `tyre-warmup.lap1.tauRound.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap1.tauSession` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `tyre-warmup.lap1.tauSession.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap1.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap2` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-warmup.lap2.tauRound` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `tyre-warmup.lap2.tauRound.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap2.tauSession` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `tyre-warmup.lap2.tauSession.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap2.tauBetween` | tyrePopulation = null |
| `wear-factors.tyre` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-factors.tyre.tauBetween` | tyrePopulation = null |
| `wear-factors.tyre.raceLengthBetween` | tyrePopulation = null |
| `wear-factors.trackCorrection` | track = zeroPoint track-wear-1; trackPopulation = null |
| `wear-factors.trackCorrection.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.16` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.16.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.16.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.16.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.16.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.16.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.16.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.17` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.17.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.17.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.17.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.17.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.17.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.17.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.18` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.18.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.18.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.18.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.18.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.18.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.18.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.19` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.19.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.19.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.19.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.19.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.19.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.19.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.20` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.20.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.20.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.20.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.20.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.20.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.20.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.21` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.21.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.21.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.21.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.21.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.21.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.21.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.22` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.22.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.22.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.22.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.22.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.22.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.22.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.7` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.7.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.7.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.7.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.7.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.7.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.7.raceLengthBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.8` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.8.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.8.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.8.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.trackCorrection.8.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.8.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.8.raceLengthBetween` | trackPopulation = null |
| `wear-factors.driver` | aiDriver = zeroPoint ai-wear-1; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.tauBetween` | aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.raceLengthBetween` | aiPopulation = null; driverDefaults = null |
| `wear-factors.fieldLapNoise` | track = track:population · same; trackPopulation = null |
| `wear-factors.fieldLapNoise.tauRound` | track = track:population · same; trackPopulation = null |
| `wear-factors.fieldLapNoise.tauRound.tauBetween` | trackPopulation = null |
| `wear-factors.fieldLapNoise.tauSession` | track = track:population · same; trackPopulation = null |
| `wear-factors.fieldLapNoise.tauSession.tauBetween` | trackPopulation = null |
| `wear-factors.fieldLapNoise.tauBetween` | trackPopulation = null |
| `wear-factors.driverLapNoiseFactor` | aiDriver = zeroPoint ai-wear-noise-1; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driverLapNoiseFactor.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driverLapNoiseFactor.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `wear-factors.driverLapNoiseFactor.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driverLapNoiseFactor.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `wear-factors.driverLapNoiseFactor.tauBetween` | aiPopulation = null; driverDefaults = null |
| `wear-terms.dryingPerS` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.dryingPerS.tauBetween` | tyrePopulation = null |
| `wear-terms.heatPerC` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.heatPerC.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.sc` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.neutralised.sc.tauRound` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `wear-terms.neutralised.sc.tauRound.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.sc.tauSession` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `wear-terms.neutralised.sc.tauSession.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.sc.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.sc.raceLengthBetween` | tyrePopulation = null |
| `wear-terms.neutralised.vsc` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.neutralised.vsc.tauRound` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `wear-terms.neutralised.vsc.tauRound.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.vsc.tauSession` | slick = tyre:population · same; inter = tyre:population · same; wet = tyre:population · same; tyrePopulation = null |
| `wear-terms.neutralised.vsc.tauSession.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.vsc.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.vsc.raceLengthBetween` | tyrePopulation = null |
| `wet-pace.slope` | slick = null; inter = null; wet = null; tyrePopulation = null |
| `wet-pace.kappa` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wet-pace.kappa.tauBetween` | aiPopulation = null; driverDefaults = null |
| `race-start.lap1Ms` | track = track:population · same; trackPopulation = null |
| `race-start.lap1Ms.tauRound` | track = track:population · same; trackPopulation = null |
| `race-start.lap1Ms.tauRound.tauBetween` | trackPopulation = null |
| `race-start.lap1Ms.tauSession` | track = track:population · same; trackPopulation = null |
| `race-start.lap1Ms.tauSession.tauBetween` | trackPopulation = null |
| `race-start.lap1Ms.tauBetween` | trackPopulation = null |
| `race-start.gridSlopeMs` | trackPopulation = null |
| `race-start.lap2Ms` | track = track:population · same; trackPopulation = null |
| `race-start.lap2Ms.tauRound` | track = track:population · same; trackPopulation = null |
| `race-start.lap2Ms.tauRound.tauBetween` | trackPopulation = null |
| `race-start.lap2Ms.tauSession` | track = track:population · same; trackPopulation = null |
| `race-start.lap2Ms.tauSession.tauBetween` | trackPopulation = null |
| `race-start.lap2Ms.tauBetween` | trackPopulation = null |
| `race-start.driverMs` | aiDriver = zeroPoint ai-start-0; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-start.driverMs.tauRound` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-start.driverMs.tauRound.tauBetween` | aiPopulation = null; driverDefaults = null |
| `race-start.driverMs.tauSession` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-start.driverMs.tauSession.tauBetween` | aiPopulation = null; driverDefaults = null |
| `race-start.driverMs.tauBetween` | aiPopulation = null; driverDefaults = null |

## 4. Research defaults: the variation their spread covers

Per research default: its spread, and the variation it must cover (rule 2 of the amended default rule): between the profiles it serves, between sessions and rounds, and the AI–human gap where known (an AI-only research default on a driver entry). A number is in the entry's unit; – = not known or not applicable.

| Key | Spread | Between profiles | Between sessions | AI–human gap |
|---|---|---|---|---|
| `driver-pace.difficultySlope` | 0.0004 | 0.0003 (per-driver slopes ± 0.3 % per 10 points, research 25 §4) | – | – (difficulty acts on AI frames only) |
| `fuel.base` | 0.4 | 0.15 (tracks 1.71–1.86 kg per lap, research 23c) | 0.3 (Miami wet 1.50, research 23c) | – |
| `fuel.sc` | 0.1 | – | 0.08 (0.56–0.64, research 19 §2, research 23c) | – |
| `fuel.vsc` | 0.15 | – | 0.03 (research 19 §2) | – |
| `imperfection.scale` | 700 | 60 (AI 138–257 ms, research 23b) | – | 650 (humans 205–885 ms against AI about 200, research 23b) |
| `incident-rates.retirement` | 0.005 | – | 0.0009 (0.0021–0.0030 per lap, research 23b) | – (humans unknown) |
| `incident-rates.bigMistake` | 0.005 | – | 0.0008 (0.0023–0.0031 per lap, research 23b) | – (humans unknown) |
| `incident-rates.bigMistakeSize` | 6000 | – | – (9 events, 6.0–19.5 s, no per-driver split) | – (humans unknown) |
| `incident-rates.bigMistakeSize.sigmaLog` | 0.3 | – | – (9 events, no per-driver split) | – (humans unknown) |
| `race-hazard.sc` | 0.01 | 0.007 (the files’ real-F1 bins 0.005–0.019) | – | – |
| `race-hazard.vsc` | 0.01 | 0.003 (the files’ real-F1 bins 0.0045–0.0103) | – | – |
| `race-hazard.scLaps` | 2 | 1.6 (real F1 4.6 laps against the game’s 3) | – | – |
| `race-hazard.vscLaps` | 1.5 | 0.5 (1–2 laps) | – | – |
| `race-hazard.scPaceFactor` | 0.15 | – | – (research 19 §2) | – |
| `race-hazard.vscPaceFactor` | 0.15 | – | – (research 19 §2: 70 partial VSC laps, 3 VSCs, wet only) | – |
| `race-interaction.passDifficulty` | 1.2 | – | 1.0 (held-out races’ passes differ 2–3 ×, research 23c) | – |
| `driver-pace.ratingGuess` | 0.00013 | – (one global value) | – (push sessions only, research 26 §6) | – (AI frames only) |
| `session-levels.base.tauSession` | 0.0025 | – (each track's, toward the global value, R61; not known yet) | – (its interval [0.29, 0.66] %, research 26 §5) | – |
| `session-levels.base.tauRound` | 0.0025 | – (each track's, toward the global value, R61; not known yet) | – (its interval [0.06, 0.50] %, research 26 §5) | – |
| `session-levels.difficultySlope` | 0.0004 | – (one global value) | 0.0002 (Suzuka steps −0.072 to −0.090; humans −0.064, research 26 §4) | – (AI frames only) |
| `track-wetness.wetting` | 5000 | – (one track measured) | 2834 (8 501 against 5 667 ms, research 19) | – |
| `track-wetness.drying` | 2500 | – (one track measured) | 1074 (3 104 against 2 030 ms, research 19) | – |
| `tyre-pace.lossPerPct` | 40 | 37 (half the compounds’ range, inter 10 … C4 84 ms/%, research 22 §6) | 15 (about 30 % by track, research 22 §6) | – |
| `tyre-pace.lossCurve.3` | 120 | the straight slope's spread × 3 % (research 22 §6) | – | – |
| `tyre-pace.lossCurve.6` | 240 | the straight slope's spread × 6 % (research 22 §6) | – | – |
| `tyre-pace.lossCurve.9` | 360 | the straight slope's spread × 9 % (research 22 §6) | – | – |
| `tyre-pace.lossCurve.12` | 480 | the straight slope's spread × 12 % (research 22 §6) | – | – |
| `tyre-pace.lossCurve.15` | 600 | the straight slope's spread × 15 % (research 22 §6) | – | – |
| `tyre-pace.lossCurve.20` | 800 | the straight slope's spread × 20 % (research 22 §6) | – | – |
| `tyre-pace.lossCurve.30` | 1200 | the straight slope's spread × 30 % (research 22 §6) | – | – |
| `tyre-pace.lossScale` | 0.3 | research 27: 0.74 (mediumLong) to 1.33 (C3) around 1 | – | – |
| `wear-factors.tyre` | 0.4 | 0.36 (slicks 0.64 against inters about 1.0, research 26 §2, research 22) | 0.038 (6 %, research 26 §2) | – |
| `wear-terms.neutralised.sc` | 0.15 | – | 0.1 (dry 0.336 against Miami wet 0.44, research 19 §2) | – |
| `wear-terms.neutralised.vsc` | 0.25 | – | – (3 VSCs, thin) | – |
| `wet-pace.slope` | 0.5 | 0.5 (slick 1, inter 0.5, wet 0.25, research 19 §4) | – | – |
| `pit-stop.levelMs.1` | 300 | – | 20 (each level ± 20 ms over the races, research 28 §2) | – (a track entry; a role differs by its odds) |
| `pit-stop.levelMs.2` | 300 | – | 20 (each level ± 20 ms over the races, research 28 §2) | – (a track entry; a role differs by its odds) |
| `pit-stop.levelMs.3` | 300 | – | 20 (each level ± 20 ms over the races, research 28 §2) | – (a track entry; a role differs by its odds) |
| `pit-stop.levelJitterMs` | 20 | – | 18 (one race’s sd, research 28 §2) | – |
| `pit-stop.levelOdds.1` | 1 | – | – (one race with every AI stop at level 3: a session level, research 28 §2) | – (a track entry; a role differs by its own odds) |
| `pit-stop.levelOdds.2` | 1 | – | – (one race with every AI stop at level 3: a session level, research 28 §2) | – (a track entry; a role differs by its own odds) |
| `race-start.lap1Ms` | 3000 | 1700 (the model 1.4–3.1 s per lap too optimistic, by track, research 28 §5) | – | – (a track entry; a role differs by `race-start.driverMs`) |
| `race-start.gridSlopeMs` | 200 | – (one population value) | 124 (per race 274–521 ms per slot net of pace, ± 124 about the middle; pooled ± 23, research 28 §3) | – |
| `race-start.lap2Ms` | 3000 | 1700 (as `race-start.lap1Ms`, research 28 §5) | – | – (a track entry) |
