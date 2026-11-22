# The race model's entry keys (Plan 1 F8, 2026-11-22)

Status: binding. The keys below are the catalogue's (`packages/analysis/src/<unit>/entries.ts`, collected into `ALL_ENTRIES` by `pnpm gen`, `packages/analysis/src/shared/entries/`). The design (`2026-11-20-race-model-profiles-design.md`) and the math (`2026-11-22-race-model-math.md`) name entries descriptively; those names are not keys. Plan 2's briefs cite this file. Once in a profile file or a snapshot sidecar a key never changes meaning or unit (C62a): a changed meaning is a new key. The test `packages/analysis/test/shared/entries.test.ts` keeps this file and the catalogue in step, both ways.

## Rules

- **Keys** are `<owner unit>.<name>[.<qualifier>]`. One owner unit per estimator task of Plan 2 (C80); each entry names its estimator, `<owner unit>.<estimator>`.
- **Units.** Pace offsets in `pctLap`: fractions of the track's base lap (0.0044 = 0.44 %); slopes per rating or difficulty point in `perPoint` (fractions of the lap per point; negative: a higher rating or difficulty is faster); wear factors and the neutralised factors as factors (1 = the game's rate, or green); everything else in the units of C4. The unit list is `EntryUnit` (`packages/domain/src/profiles.ts`).
- **τ entries.** Every level an entry declares (`levels`) is its own population entry, never part of a stored value (`ProfileValue` has no level field): `<key>.tauRound` (the round level, τ_v,W), `<key>.tauSession` (the session level, τ_v,S), `<key>.tauBetween` (how profiles of one kind differ around their parent). Held by the type's population profile (`track:population`, `car:population`, `tyre:population`). A driver entry acting on both kinds of frames has two of each: `.ai` (held by `driver:ai-population`, learned from AI frames) and `.human` (held by `driver:defaults`, learned from human frames). A driver entry the game makes AI-only (`frames: 'ai'`: `driver-pace.difficultySlope`, `rating-slope.*`) has one, unsuffixed, in `driver:ai-population`. Each τ belongs to its entry's estimator.
- **Parents** are not catalogue fields: §3 lists the parents each estimator must declare (`Estimator.parents`, contract change 4; math §4.2 row by row), checked by M1's `checkEstimator` (no data → the parent). Every entry with a parent other than a root has a `tauBetween`; an entry whose parents are all roots has none.
- **Declared defaults** follow the amended default rule (run log, user 2026-11-22): `from` is `file` (a committed track or ratings file, per thing), `game`, `literature`, `research` (with its section) or `neutral`. A research default's spread covers how much the profiles it serves may differ (AI against human included) plus the variation between sessions and rounds, never a standard error (§4). A neutral default is wide (the entry's range / 4 or more). A spread of 0 only on ratings-file defaults. One declared default per entry; differences between AI drivers and persons are learned, never declared.
- **File-based defaults** name their `field` (supervisor ruling, M4): in a track file, a dot path into `TrackData` that steps through the `Known` and `TrackDefault` wrappers (`defaults.pitLossMs.green`, `defaults.pitLossInLapShare`); in a ratings file, the bare name of a `DriverRatings` field (`overall`, `pace`, `awareness`, `experience`, `racecraft`). A `null`, missing or unknown value resolves to `unknown('notApplicable')`.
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

Notes, not zero points: AI pace is at `r_ref`, the rating parent's reference (the builder's choice, recorded with every value, design §5); the difficulty slope's reference is AI difficulty 90.

## Renames from the design and math names

| Design / math name | Key |
|---|---|
| `pace.ratingSlope.practice\|qualifying\|race` (design §5, math §5.2) | `rating-slope.practice`, `rating-slope.qualifying`, `rating-slope.race` |
| `pace.freshOffset`, `loss.perPct` (math §7.1) | `tyre-pace.freshOffset`, `tyre-pace.lossPerPct` |
| `wear.factor` (math §7.1) | `wear-factors.tyre` |
| `wear.dryingPerS`, `wear.heatPerC`, `neutralised.wearFactor` (math §7.1) | `wear-terms.dryingPerS`, `wear-terms.heatPerC`, `wear-terms.neutralised.sc`, `wear-terms.neutralised.vsc` |
| `wet.slope` (design §4, math §7.1) | `wet-pace.slope` |
| `warmup.lap1`, `warmup.lap2` (math §7.1) | `tyre-warmup.lap1`, `tyre-warmup.lap2` |
| `pit-loss.stopMs`, `pit-loss.stopNoiseMs` (the dropped pilot) | `pit-stop.stopMs`, `pit-stop.noiseMs` |
| the per-AI-driver difficulty deviation, `difficultyDeviation` (math §5.4) | `driver-pace.difficultySlope` |
| `rating.pace`, `rating.awareness`, `rating.racecraft`, `rating.experience` (math §5.1) | `ratings.pace`, `ratings.awareness`, `ratings.racecraft`, `ratings.experience` (and `ratings.overall`) |

Compound qualifiers are the game's actual compound ids, as in `tyre:<id>`: 16 C5, 17 C4, 18 C3, 19 C2, 20 C1, 21 C0, 22 C6, 7 inter, 8 wet.

## Known limits

- Stop time is the game's behaviour by who drives (the game's crew is faster for a human-driven car): a person's profile put on AI frames would still predict 2.5 s (design §3 allows it; nobody does it).
- The track files' pit-loss defaults are real-F1 total losses (they hold the real stationary time) and neutralised losses against a free-running field; the lane loss is measured over the stretch against the field (R10). Their spreads are wide (§2) until a track file field holds the lane loss itself.
- The SC and VSC hazards are one rate per lap each; the track files' lap-1 chance and lap-fraction shape are not entries.

## 1. Keys

| Key | Name in the design or math (section) | Owner unit | Profile type | Scope | Holder | Frames | Estimator |
|---|---|---|---|---|---|---|---|
| `car-pace.offset` | C_c (math §5.2, §6.1) | `car-pace` | car | each | – | – | `car-pace.offset` |
| `car-pace.offset.tauRound` | τ_v,W, its round level (math §3.1) of `car-pace.offset` | `car-pace` | car | population | `car:population` | – | `car-pace.offset` |
| `car-pace.offset.tauSession` | τ_v,S, its session level (math §3.1) of `car-pace.offset` | `car-pace` | car | population | `car:population` | – | `car-pace.offset` |
| `car-pace.offset.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `car-pace.offset` | `car-pace` | car | population | `car:population` | – | `car-pace.offset` |
| `driver-pace.offset` | p_d, p_h: AI β_kind·(rating.pace − r_ref) + δ_d, human p_defaultHuman + δ_h (math §5.2) | `driver-pace` | driver | each | – | both | `driver-pace.offset` |
| `driver-pace.offset.tauRound.ai` | τ_v,W, its round level (math §3.1) of `driver-pace.offset`, AI drivers | `driver-pace` | driver | population | `driver:ai-population` | ai | `driver-pace.offset` |
| `driver-pace.offset.tauRound.human` | τ_v,W, its round level (math §3.1) of `driver-pace.offset`, persons | `driver-pace` | driver | population | `driver:defaults` | human | `driver-pace.offset` |
| `driver-pace.offset.tauSession.ai` | τ_v,S, its session level (math §3.1) of `driver-pace.offset`, AI drivers | `driver-pace` | driver | population | `driver:ai-population` | ai | `driver-pace.offset` |
| `driver-pace.offset.tauSession.human` | τ_v,S, its session level (math §3.1) of `driver-pace.offset`, persons | `driver-pace` | driver | population | `driver:defaults` | human | `driver-pace.offset` |
| `driver-pace.offset.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.offset`, AI drivers | `driver-pace` | driver | population | `driver:ai-population` | ai | `driver-pace.offset` |
| `driver-pace.offset.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.offset`, persons | `driver-pace` | driver | population | `driver:defaults` | human | `driver-pace.offset` |
| `driver-pace.difficultySlope` | the per-AI-driver difficulty deviation about δ_diff (math §5.4; `difficultyDeviation` renamed) | `driver-pace` | driver | each | – | ai | `driver-pace.difficulty-slope` |
| `driver-pace.difficultySlope.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.difficultySlope` | `driver-pace` | driver | population | `driver:ai-population` | ai | `driver-pace.difficulty-slope` |
| `driver-pace.raceMode` | race mode m_d (math §2.1, §4.2) | `driver-pace` | driver | each | – | both | `driver-pace.race-mode` |
| `driver-pace.raceMode.tauSession.ai` | τ_v,S, its session level (math §3.1) of `driver-pace.raceMode`, AI drivers | `driver-pace` | driver | population | `driver:ai-population` | ai | `driver-pace.race-mode` |
| `driver-pace.raceMode.tauSession.human` | τ_v,S, its session level (math §3.1) of `driver-pace.raceMode`, persons | `driver-pace` | driver | population | `driver:defaults` | human | `driver-pace.race-mode` |
| `driver-pace.raceMode.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.raceMode`, AI drivers | `driver-pace` | driver | population | `driver:ai-population` | ai | `driver-pace.race-mode` |
| `driver-pace.raceMode.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `driver-pace.raceMode`, persons | `driver-pace` | driver | population | `driver:defaults` | human | `driver-pace.race-mode` |
| `fuel.base` | base burn (math §2.3) | `fuel` | track | each | – | – | `fuel.base` |
| `fuel.base.tauSession` | τ_v,S, its session level (math §3.1) of `fuel.base` | `fuel` | track | population | `track:population` | – | `fuel.base` |
| `fuel.base.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.base` | `fuel` | track | population | `track:population` | – | `fuel.base` |
| `fuel.sc` | SC burn factor (math §2.3) | `fuel` | track | each | – | – | `fuel.neutralised` |
| `fuel.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.sc` | `fuel` | track | population | `track:population` | – | `fuel.neutralised` |
| `fuel.vsc` | VSC burn factor (math §2.3) | `fuel` | track | each | – | – | `fuel.neutralised` |
| `fuel.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `fuel.vsc` | `fuel` | track | population | `track:population` | – | `fuel.neutralised` |
| `fuel.burnFactor` | burn factor (math §2.3, §4.2) | `fuel` | driver | each | – | both | `fuel.burn-factor` |
| `fuel.burnFactor.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `fuel.burnFactor`, AI drivers | `fuel` | driver | population | `driver:ai-population` | ai | `fuel.burn-factor` |
| `fuel.burnFactor.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `fuel.burnFactor`, persons | `fuel` | driver | population | `driver:defaults` | human | `fuel.burn-factor` |
| `imperfection.scale` | imperfection ε_d ≥ 0, scale (math §2.7) | `imperfection` | driver | each | – | both | `imperfection.distribution` |
| `imperfection.scale.tauSession.ai` | τ_v,S, its session level (math §3.1) of `imperfection.scale`, AI drivers | `imperfection` | driver | population | `driver:ai-population` | ai | `imperfection.distribution` |
| `imperfection.scale.tauSession.human` | τ_v,S, its session level (math §3.1) of `imperfection.scale`, persons | `imperfection` | driver | population | `driver:defaults` | human | `imperfection.distribution` |
| `imperfection.scale.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `imperfection.scale`, AI drivers | `imperfection` | driver | population | `driver:ai-population` | ai | `imperfection.distribution` |
| `imperfection.scale.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `imperfection.scale`, persons | `imperfection` | driver | population | `driver:defaults` | human | `imperfection.distribution` |
| `imperfection.shape` | imperfection ε_d ≥ 0, shape (math §2.7) | `imperfection` | driver | each | – | both | `imperfection.distribution` |
| `imperfection.shape.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `imperfection.shape`, AI drivers | `imperfection` | driver | population | `driver:ai-population` | ai | `imperfection.distribution` |
| `imperfection.shape.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `imperfection.shape`, persons | `imperfection` | driver | population | `driver:defaults` | human | `imperfection.distribution` |
| `incident-rates.retirement` | retirements (math §2.6) | `incident-rates` | driver | each | – | both | `incident-rates.retirement` |
| `incident-rates.retirement.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.retirement`, AI drivers | `incident-rates` | driver | population | `driver:ai-population` | ai | `incident-rates.retirement` |
| `incident-rates.retirement.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.retirement`, persons | `incident-rates` | driver | population | `driver:defaults` | human | `incident-rates.retirement` |
| `incident-rates.bigMistake` | big-mistake chance per lap (math §2.7) | `incident-rates` | driver | each | – | both | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistake`, AI drivers | `incident-rates` | driver | population | `driver:ai-population` | ai | `incident-rates.big-mistake` |
| `incident-rates.bigMistake.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistake`, persons | `incident-rates` | driver | population | `driver:defaults` | human | `incident-rates.big-mistake` |
| `incident-rates.bigMistakeSize` | big-mistake size (math §2.7) | `incident-rates` | driver | each | – | both | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistakeSize`, AI drivers | `incident-rates` | driver | population | `driver:ai-population` | ai | `incident-rates.big-mistake-size` |
| `incident-rates.bigMistakeSize.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `incident-rates.bigMistakeSize`, persons | `incident-rates` | driver | population | `driver:defaults` | human | `incident-rates.big-mistake-size` |
| `pit-loss.laneMs.green` | lane loss, green: laneLoss_track(green) (design §8, math §2.4) | `pit-loss` | track | each | – | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.green.tauSession` | τ_v,S, its session level (math §3.1) of `pit-loss.laneMs.green` | `pit-loss` | track | population | `track:population` | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.green.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.green` | `pit-loss` | track | population | `track:population` | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.vsc` | lane loss, VSC: laneLoss_track(vsc) (design §8, math §2.4) | `pit-loss` | track | each | – | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.vsc.tauSession` | τ_v,S, its session level (math §3.1) of `pit-loss.laneMs.vsc` | `pit-loss` | track | population | `track:population` | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.vsc` | `pit-loss` | track | population | `track:population` | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.sc` | lane loss, SC: laneLoss_track(sc) (design §8, math §2.4) | `pit-loss` | track | each | – | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.sc.tauSession` | τ_v,S, its session level (math §3.1) of `pit-loss.laneMs.sc` | `pit-loss` | track | population | `track:population` | – | `pit-loss.lane-loss` |
| `pit-loss.laneMs.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.laneMs.sc` | `pit-loss` | track | population | `track:population` | – | `pit-loss.lane-loss` |
| `pit-loss.inLapShare` | in-lap share (design §8, math §2.4) | `pit-loss` | track | each | – | – | `pit-loss.in-lap-share` |
| `pit-loss.inLapShare.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-loss.inLapShare` | `pit-loss` | track | population | `track:population` | – | `pit-loss.in-lap-share` |
| `pit-stop.stopMs` | stop time, stationary_d; `pit-loss.stopMs` of the dropped pilot (design §8, math §2.4) | `pit-stop` | driver | each | – | both | `pit-stop.stop-time` |
| `pit-stop.stopMs.tauSession.ai` | τ_v,S, its session level (math §3.1) of `pit-stop.stopMs`, AI drivers | `pit-stop` | driver | population | `driver:ai-population` | ai | `pit-stop.stop-time` |
| `pit-stop.stopMs.tauSession.human` | τ_v,S, its session level (math §3.1) of `pit-stop.stopMs`, persons | `pit-stop` | driver | population | `driver:defaults` | human | `pit-stop.stop-time` |
| `pit-stop.stopMs.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.stopMs`, AI drivers | `pit-stop` | driver | population | `driver:ai-population` | ai | `pit-stop.stop-time` |
| `pit-stop.stopMs.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.stopMs`, persons | `pit-stop` | driver | population | `driver:defaults` | human | `pit-stop.stop-time` |
| `pit-stop.noiseMs` | σ_stop; `pit-loss.stopNoiseMs` of the dropped pilot (design §8, math §2.4) | `pit-stop` | track | each | – | – | `pit-stop.stop-noise` |
| `pit-stop.noiseMs.tauSession` | τ_v,S, its session level (math §3.1) of `pit-stop.noiseMs` | `pit-stop` | track | population | `track:population` | – | `pit-stop.stop-noise` |
| `pit-stop.noiseMs.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `pit-stop.noiseMs` | `pit-stop` | track | population | `track:population` | – | `pit-stop.stop-noise` |
| `race-hazard.sc` | SC hazard (math §2.6) | `race-hazard` | track | each | – | – | `race-hazard.sc` |
| `race-hazard.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.sc` | `race-hazard` | track | population | `track:population` | – | `race-hazard.sc` |
| `race-hazard.vsc` | VSC hazard (math §2.6) | `race-hazard` | track | each | – | – | `race-hazard.vsc` |
| `race-hazard.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.vsc` | `race-hazard` | track | population | `track:population` | – | `race-hazard.vsc` |
| `race-hazard.scLaps` | SC duration (math §2.6) | `race-hazard` | track | each | – | – | `race-hazard.sc-duration` |
| `race-hazard.scLaps.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.scLaps` | `race-hazard` | track | population | `track:population` | – | `race-hazard.sc-duration` |
| `race-hazard.vscLaps` | VSC duration (math §2.6) | `race-hazard` | track | each | – | – | `race-hazard.vsc-duration` |
| `race-hazard.vscLaps.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-hazard.vscLaps` | `race-hazard` | track | population | `track:population` | – | `race-hazard.vsc-duration` |
| `race-interaction.passDifficulty` | pass difficulty (math §2.8) | `race-interaction` | track | each | – | – | `race-interaction.pass-difficulty` |
| `race-interaction.passDifficulty.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `race-interaction.passDifficulty` | `race-interaction` | track | population | `track:population` | – | `race-interaction.pass-difficulty` |
| `race-interaction.racecraft` | racecraft (math §2.8) | `race-interaction` | driver | each | – | both | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `race-interaction.racecraft`, AI drivers | `race-interaction` | driver | population | `driver:ai-population` | ai | `race-interaction.racecraft` |
| `race-interaction.racecraft.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `race-interaction.racecraft`, persons | `race-interaction` | driver | population | `driver:defaults` | human | `race-interaction.racecraft` |
| `rating-slope.practice` | `pace.ratingSlope.practice`, β_practice (design §5, math §5.2) | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.slope-practice` |
| `rating-slope.practice.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `rating-slope.practice` | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.slope-practice` |
| `rating-slope.qualifying` | `pace.ratingSlope.qualifying`, β_qualifying (design §5, math §5.2) | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.slope-qualifying` |
| `rating-slope.qualifying.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `rating-slope.qualifying` | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.slope-qualifying` |
| `rating-slope.race` | `pace.ratingSlope.race`, β_race (design §5, math §5.2) | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.slope-race` |
| `rating-slope.race.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `rating-slope.race` | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.slope-race` |
| `rating-slope.family` | the rating slopes' family value (math §4.2, §5.2) | `rating-slope` | driver | population | `driver:ai-population` | ai | `rating-slope.family` |
| `ratings.overall` | `rating.overall` (math §5.1) | `ratings` | driver | each | – | ai | `ratings.game-stated` |
| `ratings.pace` | `rating.pace` (math §5.1) | `ratings` | driver | each | – | ai | `ratings.game-stated` |
| `ratings.awareness` | `rating.awareness` (math §5.1) | `ratings` | driver | each | – | ai | `ratings.game-stated` |
| `ratings.experience` | `rating.experience` (math §5.1) | `ratings` | driver | each | – | ai | `ratings.game-stated` |
| `ratings.racecraft` | `rating.racecraft` (math §5.1) | `ratings` | driver | each | – | ai | `ratings.game-stated` |
| `session-levels.tauS` | τ_S (math §3) | `session-levels` | track | population | `track:population` | – | `session-levels.tau-session` |
| `session-levels.tauW` | τ_W (math §3) | `session-levels` | track | population | `track:population` | – | `session-levels.levels` |
| `session-levels.difficultySlope` | δ_diff, the global AI difficulty slope (math §5.4) | `session-levels` | driver | population | `driver:ai-population` | ai | `session-levels.levels` |
| `session-levels.base` | T_track, the base lap (math §3, §6.1) | `session-levels` | track | each | – | – | `session-levels.levels` |
| `session-levels.base.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `session-levels.base` | `session-levels` | track | population | `track:population` | – | `session-levels.levels` |
| `track-evolution.fuelEffect` | fuel effect γ_track (design §8, math §2.1) | `track-evolution` | track | each | – | – | `track-evolution.fuel-evolution` |
| `track-evolution.fuelEffect.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-evolution.fuelEffect` | `track-evolution` | track | population | `track:population` | – | `track-evolution.fuel-evolution` |
| `track-evolution.evolution` | evolution evo_track (math §2.1) | `track-evolution` | track | each | – | – | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauSession` | τ_v,S, its session level (math §3.1) of `track-evolution.evolution` | `track-evolution` | track | population | `track:population` | – | `track-evolution.fuel-evolution` |
| `track-evolution.evolution.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-evolution.evolution` | `track-evolution` | track | population | `track:population` | – | `track-evolution.fuel-evolution` |
| `track-wetness.wetting` | wetting per rain lap (math §2.5) | `track-wetness` | track | each | – | – | `track-wetness.wetting` |
| `track-wetness.wetting.tauSession` | τ_v,S, its session level (math §3.1) of `track-wetness.wetting` | `track-wetness` | track | population | `track:population` | – | `track-wetness.wetting` |
| `track-wetness.wetting.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-wetness.wetting` | `track-wetness` | track | population | `track:population` | – | `track-wetness.wetting` |
| `track-wetness.drying` | drying per dry lap (math §2.5) | `track-wetness` | track | each | – | – | `track-wetness.drying` |
| `track-wetness.drying.tauSession` | τ_v,S, its session level (math §3.1) of `track-wetness.drying` | `track-wetness` | track | population | `track:population` | – | `track-wetness.drying` |
| `track-wetness.drying.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `track-wetness.drying` | `track-wetness` | track | population | `track:population` | – | `track-wetness.drying` |
| `tyre-pace.freshOffset` | `pace.freshOffset`, offset_k (math §7.1) | `tyre-pace` | tyre | each | – | – | `tyre-pace.fresh-offset` |
| `tyre-pace.freshOffset.tauSession` | τ_v,S, its session level (math §3.1) of `tyre-pace.freshOffset` | `tyre-pace` | tyre | population | `tyre:population` | – | `tyre-pace.fresh-offset` |
| `tyre-pace.freshOffset.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.freshOffset` | `tyre-pace` | tyre | population | `tyre:population` | – | `tyre-pace.fresh-offset` |
| `tyre-pace.lossPerPct` | `loss.perPct`, loss_k (math §7.1) | `tyre-pace` | tyre | each | – | – | `tyre-pace.loss-per-pct` |
| `tyre-pace.lossPerPct.tauSession` | τ_v,S, its session level (math §3.1) of `tyre-pace.lossPerPct` | `tyre-pace` | tyre | population | `tyre:population` | – | `tyre-pace.loss-per-pct` |
| `tyre-pace.lossPerPct.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-pace.lossPerPct` | `tyre-pace` | tyre | population | `tyre:population` | – | `tyre-pace.loss-per-pct` |
| `tyre-warmup.lap1` | `warmup.lap1`, warm_k (math §7.1) | `tyre-warmup` | tyre | each | – | – | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauSession` | τ_v,S, its session level (math §3.1) of `tyre-warmup.lap1` | `tyre-warmup` | tyre | population | `tyre:population` | – | `tyre-warmup.lap-1` |
| `tyre-warmup.lap1.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-warmup.lap1` | `tyre-warmup` | tyre | population | `tyre:population` | – | `tyre-warmup.lap-1` |
| `tyre-warmup.lap2` | `warmup.lap2`, warm_k (math §7.1) | `tyre-warmup` | tyre | each | – | – | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauSession` | τ_v,S, its session level (math §3.1) of `tyre-warmup.lap2` | `tyre-warmup` | tyre | population | `tyre:population` | – | `tyre-warmup.lap-2` |
| `tyre-warmup.lap2.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `tyre-warmup.lap2` | `tyre-warmup` | tyre | population | `tyre:population` | – | `tyre-warmup.lap-2` |
| `wear-factors.tyre` | `wear.factor`, factor_k (math §2.2, §7.1) | `wear-factors` | tyre | each | – | – | `wear-factors.tyre` |
| `wear-factors.tyre.tauSession` | τ_v,S, its session level (math §3.1) of `wear-factors.tyre` | `wear-factors` | tyre | population | `tyre:population` | – | `wear-factors.tyre` |
| `wear-factors.tyre.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.tyre` | `wear-factors` | tyre | population | `tyre:population` | – | `wear-factors.tyre` |
| `wear-factors.trackCorrection` | the track's overall wear correction (math §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction` |
| `wear-factors.trackCorrection.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction` |
| `wear-factors.trackCorrection.16` | track_k, the track's wear correction for compound 16 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.16.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.16` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.17` | track_k, the track's wear correction for compound 17 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.17.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.17` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.18` | track_k, the track's wear correction for compound 18 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.18.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.18` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.19` | track_k, the track's wear correction for compound 19 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.19.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.19` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.20` | track_k, the track's wear correction for compound 20 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.20.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.20` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.21` | track_k, the track's wear correction for compound 21 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.21.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.21` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.22` | track_k, the track's wear correction for compound 22 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.22.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.22` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.7` | track_k, the track's wear correction for compound 7 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.7.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.7` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.8` | track_k, the track's wear correction for compound 8 (math §2.2, §4.2) | `wear-factors` | track | each | – | – | `wear-factors.track-correction-compound` |
| `wear-factors.trackCorrection.8.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.trackCorrection.8` | `wear-factors` | track | population | `track:population` | – | `wear-factors.track-correction-compound` |
| `wear-factors.driver` | driver_d, the driver's wear factor (math §2.2) | `wear-factors` | driver | each | – | both | `wear-factors.driver` |
| `wear-factors.driver.tauSession.ai` | τ_v,S, its session level (math §3.1) of `wear-factors.driver`, AI drivers | `wear-factors` | driver | population | `driver:ai-population` | ai | `wear-factors.driver` |
| `wear-factors.driver.tauSession.human` | τ_v,S, its session level (math §3.1) of `wear-factors.driver`, persons | `wear-factors` | driver | population | `driver:defaults` | human | `wear-factors.driver` |
| `wear-factors.driver.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.driver`, AI drivers | `wear-factors` | driver | population | `driver:ai-population` | ai | `wear-factors.driver` |
| `wear-factors.driver.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `wear-factors.driver`, persons | `wear-factors` | driver | population | `driver:defaults` | human | `wear-factors.driver` |
| `wear-terms.dryingPerS` | `wear.dryingPerS` (math §7.1) | `wear-terms` | tyre | each | – | – | `wear-terms.drying` |
| `wear-terms.dryingPerS.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.dryingPerS` | `wear-terms` | tyre | population | `tyre:population` | – | `wear-terms.drying` |
| `wear-terms.heatPerC` | `wear.heatPerC` (math §7.1) | `wear-terms` | tyre | each | – | – | `wear-terms.heat` |
| `wear-terms.heatPerC.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.heatPerC` | `wear-terms` | tyre | population | `tyre:population` | – | `wear-terms.heat` |
| `wear-terms.neutralised.sc` | `neutralised.wearFactor`, qualifier sc (math §7.1) | `wear-terms` | tyre | each | – | – | `wear-terms.neutralised` |
| `wear-terms.neutralised.sc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.neutralised.sc` | `wear-terms` | tyre | population | `tyre:population` | – | `wear-terms.neutralised` |
| `wear-terms.neutralised.vsc` | `neutralised.wearFactor`, qualifier vsc (math §7.1) | `wear-terms` | tyre | each | – | – | `wear-terms.neutralised` |
| `wear-terms.neutralised.vsc.tauBetween` | τ between profiles of one kind (math §4.2–4.3) of `wear-terms.neutralised.vsc` | `wear-terms` | tyre | population | `tyre:population` | – | `wear-terms.neutralised` |
| `wet-pace.slope` | `wet.slope`, slope_k (design §4, math §7.1) | `wet-pace` | tyre | each | – | – | `wet-pace.slope` |
| `wet-pace.kappa` | κ_d (math §2.1, §7.3) | `wet-pace` | driver | each | – | both | `wet-pace.kappa` |
| `wet-pace.kappa.tauBetween.ai` | τ between profiles of one kind (math §4.2–4.3) of `wet-pace.kappa`, AI drivers | `wet-pace` | driver | population | `driver:ai-population` | ai | `wet-pace.kappa` |
| `wet-pace.kappa.tauBetween.human` | τ between profiles of one kind (math §4.2–4.3) of `wet-pace.kappa`, persons | `wet-pace` | driver | population | `driver:defaults` | human | `wet-pace.kappa` |

## 2. Defaults and expected values

Declared: the declared default (value ± spread, its `from` kind; the reference is in the entry's `from.note`). Neutral: the start of the from-neutral check. Expected: what our research found (value ± spread where known, source), or none known yet.

| Key | Unit | Range | Declared default | Neutral | Expected (source) |
|---|---|---|---|---|---|
| `car-pace.offset` | pctLap | [-0.03, 0.03] | 0 ± 0.015 (neutral) | 0 ± 0.015 | 0 ± 0.005 (car-sum-0 (mean 0); the AI field spans 0.4–0.7 % of lap (research 25)) |
| `car-pace.offset.tauRound` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | 0.0013 (research 26 §7a: 0–0.26 %, noisy) |
| `car-pace.offset.tauSession` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | 0.0016 (research 26 §3: the car’s own swing) |
| `car-pace.offset.tauBetween` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | none known yet |
| `driver-pace.offset` | pctLap | [-0.03, 0.03] | 0 ± 0.015 (neutral) | 0 ± 0.015 | 0 ± 0.004 (AI drivers about their rating parent, between sessions τ ≈ 0.37 % (research 26 §2, §3); persons none known yet) |
| `driver-pace.offset.tauRound.ai` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | 0.0022 (research 26 §7a: 0.17–0.26 %) |
| `driver-pace.offset.tauRound.human` | pctLap | [0, 0.03] | 0.015 ± 0.015 (neutral) | 0.015 ± 0.015 | none known yet |
| `driver-pace.offset.tauSession.ai` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | 0.0037 (research 26 §2, §3: an AI driver’s own swing 0.37 % of a 0.40 % per-session swing) |
| `driver-pace.offset.tauSession.human` | pctLap | [0, 0.03] | 0.015 ± 0.015 (neutral) | 0.015 ± 0.015 | none known yet |
| `driver-pace.offset.tauBetween.ai` | pctLap | [0, 0.03] | 0.0075 ± 0.0075 (neutral) | 0.0075 ± 0.0075 | none known yet |
| `driver-pace.offset.tauBetween.human` | pctLap | [0, 0.03] | 0.015 ± 0.015 (neutral) | 0.015 ± 0.015 | none known yet |
| `driver-pace.difficultySlope` | perPoint | [-0.003, 0.001] | -0.0008 ± 0.0004 (research) | 0 ± 0.001 | -0.0008 ± 0.0003 (research 26 §4, research 25 §4) |
| `driver-pace.difficultySlope.tauBetween` | perPoint | [0, 0.002] | 0.0005 ± 0.0005 (neutral) | 0.0005 ± 0.0005 | none known yet |
| `driver-pace.raceMode` | pctLap | [-0.02, 0.06] | 0 ± 0.02 (neutral) | 0 ± 0.02 | none known yet net of fuel and wear (the field’s race pace +3.6 % against qualifying gross, research 26 §5) |
| `driver-pace.raceMode.tauSession.ai` | pctLap | [0, 0.04] | 0.01 ± 0.01 (neutral) | 0.01 ± 0.01 | none known yet |
| `driver-pace.raceMode.tauSession.human` | pctLap | [0, 0.04] | 0.02 ± 0.02 (neutral) | 0.02 ± 0.02 | none known yet |
| `driver-pace.raceMode.tauBetween.ai` | pctLap | [0, 0.04] | 0.01 ± 0.01 (neutral) | 0.01 ± 0.01 | none known yet |
| `driver-pace.raceMode.tauBetween.human` | pctLap | [0, 0.04] | 0.02 ± 0.02 (neutral) | 0.02 ± 0.02 | none known yet |
| `fuel.base` | kgPerLap | [0.5, 4] | 1.8 ± 0.4 (research) | 2.25 ± 0.875 | 1.8 ± 0.1 (research 23c (AI dry 1.71–1.86 kg per lap)) |
| `fuel.base.tauSession` | kgPerLap | [0, 1.75] | 0.4375 ± 0.4375 (neutral) | 0.4375 ± 0.4375 | none known yet |
| `fuel.base.tauBetween` | kgPerLap | [0, 1.75] | 0.4375 ± 0.4375 (neutral) | 0.4375 ± 0.4375 | none known yet |
| `fuel.sc` | factor | [0, 1.5] | 0.57 ± 0.1 (research) | 1 ± 0.375 | 0.57 (research 19 §2 (123 SC laps)) |
| `fuel.sc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `fuel.vsc` | factor | [0, 1.5] | 0.62 ± 0.15 (research) | 1 ± 0.375 | 0.62 (research 19 §2 (70 partial VSC laps, thin)) |
| `fuel.vsc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `fuel.burnFactor` | factor | [0.5, 1.5] | 1 ± 0.25 (neutral) | 1 ± 0.25 | 1 (AI drivers about the field; humans 1.00–1.08 dry, 1.22 wet (research 23c)) |
| `fuel.burnFactor.tauBetween.ai` | factor | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `fuel.burnFactor.tauBetween.human` | factor | [0, 0.5] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `imperfection.scale` | ms | [0, 3000] | 250 ± 700 (research) | 1500 ± 750 | 200 (research 23b (AI σ 138–257 ms; humans DR 205–331, Asymetrisch 765–885)) |
| `imperfection.scale.tauSession.ai` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `imperfection.scale.tauSession.human` | ms | [0, 1500] | 750 ± 750 (neutral) | 750 ± 750 | none known yet |
| `imperfection.scale.tauBetween.ai` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `imperfection.scale.tauBetween.human` | ms | [0, 1500] | 750 ± 750 (neutral) | 750 ± 750 | none known yet |
| `imperfection.shape` | dimensionless | [0.2, 10] | 1 ± 2.45 (neutral) | 1 ± 2.45 | none known yet (the family is not chosen) |
| `imperfection.shape.tauBetween.ai` | dimensionless | [0, 4.9] | 1.225 ± 1.225 (neutral) | 1.225 ± 1.225 | none known yet |
| `imperfection.shape.tauBetween.human` | dimensionless | [0, 4.9] | 2.45 ± 2.45 (neutral) | 2.45 ± 2.45 | none known yet |
| `incident-rates.retirement` | perLap | [0, 0.05] | 0.0025 ± 0.005 (research) | 0 ± 0.0125 | 0.0025 (research 23b (AI drivers)) |
| `incident-rates.retirement.tauBetween.ai` | perLap | [0, 0.025] | 0.00625 ± 0.00625 (neutral) | 0.00625 ± 0.00625 | none known yet |
| `incident-rates.retirement.tauBetween.human` | perLap | [0, 0.025] | 0.0125 ± 0.0125 (neutral) | 0.0125 ± 0.0125 | none known yet |
| `incident-rates.bigMistake` | perLap | [0, 0.05] | 0.003 ± 0.005 (research) | 0 ± 0.0125 | 0.003 (research 23b (AI drivers)) |
| `incident-rates.bigMistake.tauBetween.ai` | perLap | [0, 0.025] | 0.00625 ± 0.00625 (neutral) | 0.00625 ± 0.00625 | none known yet |
| `incident-rates.bigMistake.tauBetween.human` | perLap | [0, 0.025] | 0.0125 ± 0.0125 (neutral) | 0.0125 ± 0.0125 | none known yet |
| `incident-rates.bigMistakeSize` | ms | [5000, 60000] | 11700 ± 6000 (research) | 32500 ± 13750 | 11700 (research 23b (median of 9 AI events)) |
| `incident-rates.bigMistakeSize.tauBetween.ai` | ms | [0, 27500] | 6875 ± 6875 (neutral) | 6875 ± 6875 | none known yet |
| `incident-rates.bigMistakeSize.tauBetween.human` | ms | [0, 27500] | 13750 ± 13750 (neutral) | 13750 ± 13750 | none known yet |
| `pit-loss.laneMs.green` | ms | [5000, 45000] | track file `defaults.pitLossMs.green` ± 4000 (file) | 25000 ± 10000 | 16500 ± 1600 (research 26 §7b (stretch measure): Austin 16.43–16.53 s over 3 races, Singapore 19.63 s) |
| `pit-loss.laneMs.green.tauSession` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | 100 (research 26 §7b: three Austin races within 0.1 s) |
| `pit-loss.laneMs.green.tauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.vsc` | ms | [5000, 45000] | track file `defaults.pitLossMs.vsc` ± 9000 (file) | 25000 ± 10000 | 19100 ± 1600 (research 26 §7b.6: Singapore VSC 19.1 s (few stops)) |
| `pit-loss.laneMs.vsc.tauSession` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.vsc.tauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.sc` | ms | [5000, 45000] | track file `defaults.pitLossMs.sc` ± 9000 (file) | 25000 ± 10000 | 16300 ± 1600 (research 26 §7b.6: Austin SC 16.0–16.5 s (few stops; Miami 14.4–21.5 s)) |
| `pit-loss.laneMs.sc.tauSession` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.laneMs.sc.tauBetween` | ms | [0, 20000] | 5000 ± 5000 (neutral) | 5000 ± 5000 | none known yet |
| `pit-loss.inLapShare` | share | [0, 1] | track file `defaults.pitLossInLapShare` ± 0.25 (file) | 0.5 ± 0.25 | none known yet (the stretch’s split per track is new; the old measure matched the file at 2 tracks, research 23c) |
| `pit-loss.inLapShare.tauBetween` | share | [0, 0.5] | 0.125 ± 0.125 (neutral) | 0.125 ± 0.125 | none known yet |
| `pit-stop.stopMs` | ms | [1500, 8000] | 3320 ± 1000 (research) | 4750 ± 1625 | 3320 ± 9 (research 26 §2 (AI drivers); humans 2.48–2.52 s, research 23c) |
| `pit-stop.stopMs.tauSession.ai` | ms | [0, 3250] | 812.5 ± 812.5 (neutral) | 812.5 ± 812.5 | 9 (research 26 §2: between races) |
| `pit-stop.stopMs.tauSession.human` | ms | [0, 3250] | 1625 ± 1625 (neutral) | 1625 ± 1625 | none known yet |
| `pit-stop.stopMs.tauBetween.ai` | ms | [0, 3250] | 812.5 ± 812.5 (neutral) | 812.5 ± 812.5 | 0 (research 26 §2: no AI driver effect) |
| `pit-stop.stopMs.tauBetween.human` | ms | [0, 3250] | 1625 ± 1625 (neutral) | 1625 ± 1625 | none known yet |
| `pit-stop.noiseMs` | ms | [0, 3000] | 300 ± 300 (research) | 1500 ± 750 | 250 ± 120 (research 26 §7b: Singapore 196, Austin 129–374 ms) |
| `pit-stop.noiseMs.tauSession` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `pit-stop.noiseMs.tauBetween` | ms | [0, 1500] | 375 ± 375 (neutral) | 375 ± 375 | none known yet |
| `race-hazard.sc` | perLap | [0, 0.1] | 0.01 ± 0.01 (research) | 0 ± 0.025 | 0.01 (research 23b (4 SCs in about 400 laps)) |
| `race-hazard.sc.tauBetween` | perLap | [0, 0.05] | 0.0125 ± 0.0125 (neutral) | 0.0125 ± 0.0125 | none known yet |
| `race-hazard.vsc` | perLap | [0, 0.1] | 0.0125 ± 0.01 (research) | 0 ± 0.025 | 0.0125 (research 23b (5 VSCs in about 400 laps)) |
| `race-hazard.vsc.tauBetween` | perLap | [0, 0.05] | 0.0125 ± 0.0125 (neutral) | 0.0125 ± 0.0125 | none known yet |
| `race-hazard.scLaps` | laps | [1, 15] | 3 ± 2 (research) | 8 ± 3.5 | 3 (research 23b (Miami laps 2–4, Texas laps 12–14)) |
| `race-hazard.scLaps.tauBetween` | laps | [0, 7] | 1.75 ± 1.75 (neutral) | 1.75 ± 1.75 | none known yet |
| `race-hazard.vscLaps` | laps | [1, 15] | 1.5 ± 1.5 (research) | 8 ± 3.5 | 1.5 (research 23b (Miami laps 13–14, Singapore 42–43)) |
| `race-hazard.vscLaps.tauBetween` | laps | [0, 7] | 1.75 ± 1.75 (neutral) | 1.75 ± 1.75 | none known yet |
| `race-interaction.passDifficulty` | logOdds | [-1, 6] | 2.629 ± 1.2 (research) | 0 ± 1.75 | 2.629 (research 19 pass-curve refit (level −2.629)) |
| `race-interaction.passDifficulty.tauBetween` | logOdds | [0, 3.5] | 0.875 ± 0.875 (neutral) | 0.875 ± 0.875 | none known yet |
| `race-interaction.racecraft` | logOdds | [-3, 3] | 0 ± 1.5 (neutral) | 0 ± 1.5 | 0 (ai-racecraft-0 (the AI field); per driver none known yet) |
| `race-interaction.racecraft.tauBetween.ai` | logOdds | [0, 3] | 0.75 ± 0.75 (neutral) | 0.75 ± 0.75 | none known yet |
| `race-interaction.racecraft.tauBetween.human` | logOdds | [0, 3] | 1.5 ± 1.5 (neutral) | 1.5 ± 1.5 | none known yet |
| `rating-slope.practice` | perPoint | [-0.002, 0.0005] | 0 ± 0.000625 (neutral) | 0 ± 0.000625 | none known yet (practice not measured, research 25) |
| `rating-slope.practice.tauBetween` | perPoint | [0, 0.00125] | 0.0003125 ± 0.0003125 (neutral) | 0.0003125 ± 0.0003125 | none known yet |
| `rating-slope.qualifying` | perPoint | [-0.002, 0.0005] | -0.00026 ± 0.0002 (research) | 0 ± 0.000625 | -0.00026 (research 26 §6 (25.1 ms per point, r 0.62)) |
| `rating-slope.qualifying.tauBetween` | perPoint | [0, 0.00125] | 0.0003125 ± 0.0003125 (neutral) | 0.0003125 ± 0.0003125 | none known yet |
| `rating-slope.race` | perPoint | [-0.002, 0.0005] | -0.00036 ± 0.0002 (research) | 0 ± 0.000625 | -0.00036 (research 26 §6 (35.9 ms per point, r 0.77)) |
| `rating-slope.race.tauBetween` | perPoint | [0, 0.00125] | 0.0003125 ± 0.0003125 (neutral) | 0.0003125 ± 0.0003125 | none known yet |
| `rating-slope.family` | perPoint | [-0.002, 0.0005] | -0.0003 ± 0.0003 (research) | 0 ± 0.000625 | -0.0003 (research 26 §6 (qualifying and race slopes)) |
| `ratings.overall` | points | [0, 100] | ratings file `overall` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.pace` | points | [0, 100] | ratings file `pace` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.awareness` | points | [0, 100] | ratings file `awareness` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.experience` | points | [0, 100] | ratings file `experience` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `ratings.racecraft` | points | [0, 100] | ratings file `racecraft` ± 0 (file) | game-stated (kept) | the ratings file’s value (game-stated, never learned; data/ratings/f1-25-2025.json) |
| `session-levels.tauS` | pctLap | [0, 0.02] | 0.0044 ± 0.0025 (research) | 0.005 ± 0.005 | 0.0044 ± 0.0019 (research 26 §5 (0.44 % [0.29, 0.66])) |
| `session-levels.tauW` | pctLap | [0, 0.02] | 0.0021 ± 0.0025 (research) | 0.005 ± 0.005 | 0.0021 ± 0.0022 (research 26 §5 (0.21 % [0.06, 0.50])) |
| `session-levels.difficultySlope` | perPoint | [-0.003, 0.001] | -0.0008 ± 0.0004 (research) | 0 ± 0.001 | -0.0008 ± 0.0002 (research 26 §4 (−0.8 % per 10 points)) |
| `session-levels.base` | ms | [40000, 160000] | 100000 ± 30000 (neutral) | 100000 ± 30000 | none known yet as a profile value (per track; AI medians e.g. Suzuka qualifying 91.5 s at difficulty 90, research 26 §4) |
| `session-levels.base.tauBetween` | ms | [0, 60000] | 15000 ± 15000 (neutral) | 15000 ± 15000 | none known yet |
| `track-evolution.fuelEffect` | msPerKg | [0, 100] | 30 ± 15 (literature) | 0 ± 25 | 20 ± 10 (research 12 §3 (Texas 20 ms/kg, 90 % −2…42; Mexico ≥ 21)) |
| `track-evolution.fuelEffect.tauBetween` | msPerKg | [0, 50] | 12.5 ± 12.5 (neutral) | 12.5 ± 12.5 | none known yet |
| `track-evolution.evolution` | pctLapPerLap | [-0.001, 0.001] | 0 ± 0.0005 (neutral) | 0 ± 0.0005 | none known yet |
| `track-evolution.evolution.tauSession` | pctLapPerLap | [0, 0.001] | 0.00025 ± 0.00025 (neutral) | 0.00025 ± 0.00025 | none known yet |
| `track-evolution.evolution.tauBetween` | pctLapPerLap | [0, 0.001] | 0.00025 ± 0.00025 (neutral) | 0.00025 ± 0.00025 | none known yet |
| `track-wetness.wetting` | msPerLap | [0, 20000] | 8500 ± 5000 (research) | 0 ± 5000 | 8500 (research 19 wetness dynamics (one onset)) |
| `track-wetness.wetting.tauSession` | msPerLap | [0, 10000] | 2500 ± 2500 (neutral) | 2500 ± 2500 | none known yet |
| `track-wetness.wetting.tauBetween` | msPerLap | [0, 10000] | 2500 ± 2500 (neutral) | 2500 ± 2500 | none known yet |
| `track-wetness.drying` | msPerLap | [0, 10000] | 3000 ± 2500 (research) | 0 ± 2500 | 3000 (research 19 wetness dynamics (one drying)) |
| `track-wetness.drying.tauSession` | msPerLap | [0, 5000] | 1250 ± 1250 (neutral) | 1250 ± 1250 | none known yet |
| `track-wetness.drying.tauBetween` | msPerLap | [0, 5000] | 1250 ± 1250 (neutral) | 1250 ± 1250 | none known yet |
| `tyre-pace.freshOffset` | pctLap | [-0.1, 0.2] | 0 ± 0.075 (neutral) | 0 ± 0.075 | 0 ± 0.01 (the slick family about C3; per compound research 22 §5 (the game’s lapDeltaTime between fresh sets), inter +3.7 %, wet +8.5 % (math §7.1, research 19)) |
| `tyre-pace.freshOffset.tauSession` | pctLap | [0, 0.15] | 0.0375 ± 0.0375 (neutral) | 0.0375 ± 0.0375 | none known yet |
| `tyre-pace.freshOffset.tauBetween` | pctLap | [0, 0.15] | 0.0375 ± 0.0375 (neutral) | 0.0375 ± 0.0375 | none known yet |
| `tyre-pace.lossPerPct` | msPerPct | [0, 200] | 45 ± 40 (research) | 0 ± 50 | 45 ± 25 (research 22 §6 (slick family; per compound C1 17–26 … C4 66–84, inter 10–12 ms/%)) |
| `tyre-pace.lossPerPct.tauSession` | msPerPct | [0, 100] | 25 ± 25 (neutral) | 25 ± 25 | none known yet |
| `tyre-pace.lossPerPct.tauBetween` | msPerPct | [0, 100] | 25 ± 25 (neutral) | 25 ± 25 | none known yet |
| `tyre-warmup.lap1` | ms | [-3000, 5000] | 0 ± 2000 (neutral) | 0 ± 2000 | none known yet (the out-lap outside the stretch; raw check 9: Singapore +0.9 s, Austin −0.6 to −1.9 s, holding the fresh-set gain, research 26 §7c) |
| `tyre-warmup.lap1.tauSession` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap1.tauBetween` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap2` | ms | [-3000, 5000] | 0 ± 2000 (neutral) | 0 ± 2000 | 0 ± 800 (research 21 §6: dry C3 −51 ms on lap 2 (22 stints); soft −2.1 s (a fresh-set peak); inters +776 ms) |
| `tyre-warmup.lap2.tauSession` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `tyre-warmup.lap2.tauBetween` | ms | [0, 4000] | 1000 ± 1000 (neutral) | 1000 ± 1000 | none known yet |
| `wear-factors.tyre` | factor | [0.1, 3] | 0.64 ± 0.4 (research) | 1 ± 0.725 | 0.64 ± 0.04 (research 26 §2 (0.56–0.69, mean of four corners); research 22 §1.2 worst corner 0.86) |
| `wear-factors.tyre.tauSession` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | 0.038 (research 26 §2: 0.059 in logs at 0.64) |
| `wear-factors.tyre.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet per track (it averages about 1, the zero point track-wear-1) |
| `wear-factors.trackCorrection.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.16` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.16.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.17` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.17.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.18` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.18.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.19` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.19.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.20` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.20.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.21` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.21.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.22` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.22.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.7` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.7.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.trackCorrection.8` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | none known yet |
| `wear-factors.trackCorrection.8.tauBetween` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.driver` | factor | [0.1, 3] | 1 ± 0.725 (neutral) | 1 ± 0.725 | 1 ± 0.024 (AI drivers: persistent effect ≈ 2.4 % (research 26 §2); humans 1.19 (DR) and 1.42 (Asym) × the game rate in the worst corner (research 22 §1.3)) |
| `wear-factors.driver.tauSession.ai` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | none known yet |
| `wear-factors.driver.tauSession.human` | factor | [0, 1.45] | 0.725 ± 0.725 (neutral) | 0.725 ± 0.725 | none known yet |
| `wear-factors.driver.tauBetween.ai` | factor | [0, 1.45] | 0.3625 ± 0.3625 (neutral) | 0.3625 ± 0.3625 | 0.024 (research 26 §2: persistent AI driver effect) |
| `wear-factors.driver.tauBetween.human` | factor | [0, 1.45] | 0.725 ± 0.725 (neutral) | 0.725 ± 0.725 | none known yet |
| `wear-terms.dryingPerS` | perS | [-0.05, 0.3] | 0 ± 0.0875 (neutral) | 0 ± 0.0875 | 0.06 ± 0.03 (research 21 §3: inters +3–9 % per s of wetness lost (pooled +0.076 %/lap per s), wets +0.03 (thin); slicks none known yet) |
| `wear-terms.dryingPerS.tauBetween` | perS | [0, 0.175] | 0.04375 ± 0.04375 (neutral) | 0.04375 ± 0.04375 | none known yet |
| `wear-terms.heatPerC` | pctPerLapPerC | [0, 0.5] | 0 ± 0.125 (neutral) | 0 ± 0.125 | 0.042 (research 20 §6: inters 0.042 %/lap per °C (404 corner-laps); slicks and wets 0) |
| `wear-terms.heatPerC.tauBetween` | pctPerLapPerC | [0, 0.25] | 0.0625 ± 0.0625 (neutral) | 0.0625 ± 0.0625 | none known yet |
| `wear-terms.neutralised.sc` | factor | [0, 1.5] | 0.36 ± 0.15 (research) | 1 ± 0.375 | 0.36 (research 19 §2 (123 SC laps, 4 SCs)) |
| `wear-terms.neutralised.sc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `wear-terms.neutralised.vsc` | factor | [0, 1.5] | 0.24 ± 0.25 (research) | 1 ± 0.375 | 0.24 (research 19 §2 (70 partial VSC laps, thin)) |
| `wear-terms.neutralised.vsc.tauBetween` | factor | [0, 0.75] | 0.1875 ± 0.1875 (neutral) | 0.1875 ± 0.1875 | none known yet |
| `wet-pace.slope` | msPerMs | [0, 2] | 0.5 ± 0.5 (research) | 1 ± 0.5 | 0.5 (research 19 §4 (inter 0.5, wet 0.25; slicks 1 by definition)) |
| `wet-pace.kappa` | msPerMs | [-1, 1] | 0 ± 0.5 (neutral) | 0 ± 0.5 | none known yet |
| `wet-pace.kappa.tauBetween.ai` | msPerMs | [0, 1] | 0.25 ± 0.25 (neutral) | 0.25 ± 0.25 | none known yet |
| `wet-pace.kappa.tauBetween.human` | msPerMs | [0, 1] | 0.5 ± 0.5 (neutral) | 0.5 ± 0.5 | none known yet |

## 3. Parents each estimator must declare

Per kind of profile holding the entry (`Estimator.parents`; math §4.2): `<profile> · <key>` (`self`: the same profile; `same`: the entry's own key), `rating` (an AI driver's rating slope × (`ratings.pace` − r_ref)), `zeroPoint <id>` (exact, spread 0) or `null` (a root on its declared default). Each-entries list every kind of their type, population entries their holder's kind.

| Key | Parents |
|---|---|
| `car-pace.offset` | car = zeroPoint car-sum-0; carPopulation = null |
| `car-pace.offset.tauRound` | carPopulation = null |
| `car-pace.offset.tauSession` | carPopulation = null |
| `car-pace.offset.tauBetween` | carPopulation = null |
| `driver-pace.offset` | aiDriver = rating; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `driver-pace.offset.tauRound.ai` | aiPopulation = null |
| `driver-pace.offset.tauRound.human` | driverDefaults = null |
| `driver-pace.offset.tauSession.ai` | aiPopulation = null |
| `driver-pace.offset.tauSession.human` | driverDefaults = null |
| `driver-pace.offset.tauBetween.ai` | aiPopulation = null |
| `driver-pace.offset.tauBetween.human` | driverDefaults = null |
| `driver-pace.difficultySlope` | aiDriver = driver:ai-population · session-levels.difficultySlope; person = driver:ai-population · session-levels.difficultySlope; aiPopulation = null; driverDefaults = null |
| `driver-pace.difficultySlope.tauBetween` | aiPopulation = null |
| `driver-pace.raceMode` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `driver-pace.raceMode.tauSession.ai` | aiPopulation = null |
| `driver-pace.raceMode.tauSession.human` | driverDefaults = null |
| `driver-pace.raceMode.tauBetween.ai` | aiPopulation = null |
| `driver-pace.raceMode.tauBetween.human` | driverDefaults = null |
| `fuel.base` | track = track:population · same; trackPopulation = null |
| `fuel.base.tauSession` | trackPopulation = null |
| `fuel.base.tauBetween` | trackPopulation = null |
| `fuel.sc` | track = track:population · same; trackPopulation = null |
| `fuel.sc.tauBetween` | trackPopulation = null |
| `fuel.vsc` | track = track:population · same; trackPopulation = null |
| `fuel.vsc.tauBetween` | trackPopulation = null |
| `fuel.burnFactor` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `fuel.burnFactor.tauBetween.ai` | aiPopulation = null |
| `fuel.burnFactor.tauBetween.human` | driverDefaults = null |
| `imperfection.scale` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.scale.tauSession.ai` | aiPopulation = null |
| `imperfection.scale.tauSession.human` | driverDefaults = null |
| `imperfection.scale.tauBetween.ai` | aiPopulation = null |
| `imperfection.scale.tauBetween.human` | driverDefaults = null |
| `imperfection.shape` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `imperfection.shape.tauBetween.ai` | aiPopulation = null |
| `imperfection.shape.tauBetween.human` | driverDefaults = null |
| `incident-rates.retirement` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.retirement.tauBetween.ai` | aiPopulation = null |
| `incident-rates.retirement.tauBetween.human` | driverDefaults = null |
| `incident-rates.bigMistake` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistake.tauBetween.ai` | aiPopulation = null |
| `incident-rates.bigMistake.tauBetween.human` | driverDefaults = null |
| `incident-rates.bigMistakeSize` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `incident-rates.bigMistakeSize.tauBetween.ai` | aiPopulation = null |
| `incident-rates.bigMistakeSize.tauBetween.human` | driverDefaults = null |
| `pit-loss.laneMs.green` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.green.tauSession` | trackPopulation = null |
| `pit-loss.laneMs.green.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.vsc` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.vsc.tauSession` | trackPopulation = null |
| `pit-loss.laneMs.vsc.tauBetween` | trackPopulation = null |
| `pit-loss.laneMs.sc` | track = track:population · same; trackPopulation = null |
| `pit-loss.laneMs.sc.tauSession` | trackPopulation = null |
| `pit-loss.laneMs.sc.tauBetween` | trackPopulation = null |
| `pit-loss.inLapShare` | track = track:population · same; trackPopulation = null |
| `pit-loss.inLapShare.tauBetween` | trackPopulation = null |
| `pit-stop.stopMs` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `pit-stop.stopMs.tauSession.ai` | aiPopulation = null |
| `pit-stop.stopMs.tauSession.human` | driverDefaults = null |
| `pit-stop.stopMs.tauBetween.ai` | aiPopulation = null |
| `pit-stop.stopMs.tauBetween.human` | driverDefaults = null |
| `pit-stop.noiseMs` | track = track:population · same; trackPopulation = null |
| `pit-stop.noiseMs.tauSession` | trackPopulation = null |
| `pit-stop.noiseMs.tauBetween` | trackPopulation = null |
| `race-hazard.sc` | track = track:population · same; trackPopulation = null |
| `race-hazard.sc.tauBetween` | trackPopulation = null |
| `race-hazard.vsc` | track = track:population · same; trackPopulation = null |
| `race-hazard.vsc.tauBetween` | trackPopulation = null |
| `race-hazard.scLaps` | track = track:population · same; trackPopulation = null |
| `race-hazard.scLaps.tauBetween` | trackPopulation = null |
| `race-hazard.vscLaps` | track = track:population · same; trackPopulation = null |
| `race-hazard.vscLaps.tauBetween` | trackPopulation = null |
| `race-interaction.passDifficulty` | track = track:population · same; trackPopulation = null |
| `race-interaction.passDifficulty.tauBetween` | trackPopulation = null |
| `race-interaction.racecraft` | aiDriver = zeroPoint ai-racecraft-0; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `race-interaction.racecraft.tauBetween.ai` | aiPopulation = null |
| `race-interaction.racecraft.tauBetween.human` | driverDefaults = null |
| `rating-slope.practice` | aiPopulation = self · rating-slope.family |
| `rating-slope.practice.tauBetween` | aiPopulation = null |
| `rating-slope.qualifying` | aiPopulation = self · rating-slope.family |
| `rating-slope.qualifying.tauBetween` | aiPopulation = null |
| `rating-slope.race` | aiPopulation = self · rating-slope.family |
| `rating-slope.race.tauBetween` | aiPopulation = null |
| `rating-slope.family` | aiPopulation = null |
| `ratings.overall` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.pace` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.awareness` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.experience` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `ratings.racecraft` | aiDriver = null; person = null; aiPopulation = null; driverDefaults = null |
| `session-levels.tauS` | trackPopulation = null |
| `session-levels.tauW` | trackPopulation = null |
| `session-levels.difficultySlope` | aiPopulation = null |
| `session-levels.base` | track = track:population · same; trackPopulation = null |
| `session-levels.base.tauBetween` | trackPopulation = null |
| `track-evolution.fuelEffect` | track = track:population · same; trackPopulation = null |
| `track-evolution.fuelEffect.tauBetween` | trackPopulation = null |
| `track-evolution.evolution` | track = track:population · same; trackPopulation = null |
| `track-evolution.evolution.tauSession` | trackPopulation = null |
| `track-evolution.evolution.tauBetween` | trackPopulation = null |
| `track-wetness.wetting` | track = track:population · same; trackPopulation = null |
| `track-wetness.wetting.tauSession` | trackPopulation = null |
| `track-wetness.wetting.tauBetween` | trackPopulation = null |
| `track-wetness.drying` | track = track:population · same; trackPopulation = null |
| `track-wetness.drying.tauSession` | trackPopulation = null |
| `track-wetness.drying.tauBetween` | trackPopulation = null |
| `tyre-pace.freshOffset` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.freshOffset.tauSession` | tyrePopulation = null |
| `tyre-pace.freshOffset.tauBetween` | tyrePopulation = null |
| `tyre-pace.lossPerPct` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-pace.lossPerPct.tauSession` | tyrePopulation = null |
| `tyre-pace.lossPerPct.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap1` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-warmup.lap1.tauSession` | tyrePopulation = null |
| `tyre-warmup.lap1.tauBetween` | tyrePopulation = null |
| `tyre-warmup.lap2` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `tyre-warmup.lap2.tauSession` | tyrePopulation = null |
| `tyre-warmup.lap2.tauBetween` | tyrePopulation = null |
| `wear-factors.tyre` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-factors.tyre.tauSession` | tyrePopulation = null |
| `wear-factors.tyre.tauBetween` | tyrePopulation = null |
| `wear-factors.trackCorrection` | track = zeroPoint track-wear-1; trackPopulation = null |
| `wear-factors.trackCorrection.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.16` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.16.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.17` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.17.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.18` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.18.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.19` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.19.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.20` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.20.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.21` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.21.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.22` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.22.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.7` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.7.tauBetween` | trackPopulation = null |
| `wear-factors.trackCorrection.8` | track = self · wear-factors.trackCorrection; trackPopulation = null |
| `wear-factors.trackCorrection.8.tauBetween` | trackPopulation = null |
| `wear-factors.driver` | aiDriver = zeroPoint ai-wear-1; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wear-factors.driver.tauSession.ai` | aiPopulation = null |
| `wear-factors.driver.tauSession.human` | driverDefaults = null |
| `wear-factors.driver.tauBetween.ai` | aiPopulation = null |
| `wear-factors.driver.tauBetween.human` | driverDefaults = null |
| `wear-terms.dryingPerS` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.dryingPerS.tauBetween` | tyrePopulation = null |
| `wear-terms.heatPerC` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.heatPerC.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.sc` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.neutralised.sc.tauBetween` | tyrePopulation = null |
| `wear-terms.neutralised.vsc` | slick = tyre:population · same; inter = null; wet = null; tyrePopulation = null |
| `wear-terms.neutralised.vsc.tauBetween` | tyrePopulation = null |
| `wet-pace.slope` | slick = null; inter = null; wet = null; tyrePopulation = null |
| `wet-pace.kappa` | aiDriver = driver:ai-population · same; person = driver:defaults · same; aiPopulation = null; driverDefaults = null |
| `wet-pace.kappa.tauBetween.ai` | aiPopulation = null |
| `wet-pace.kappa.tauBetween.human` | driverDefaults = null |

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
| `pit-stop.stopMs` | 1000 | 0 (no AI driver effect, research 26 §2) | 9 (research 26 §2) | 814 (humans 2.48–2.52 s against AI 3.32 s, research 23c) |
| `pit-stop.noiseMs` | 300 | 50 (Singapore 196 against Austin about 240 ms) | 245 (Austin 129–374 ms, research 26 §7b) | – |
| `race-hazard.sc` | 0.01 | 0.007 (the files’ real-F1 bins 0.005–0.019) | – | – |
| `race-hazard.vsc` | 0.01 | 0.003 (the files’ real-F1 bins 0.0045–0.0103) | – | – |
| `race-hazard.scLaps` | 2 | 1.6 (real F1 4.6 laps against the game’s 3) | – | – |
| `race-hazard.vscLaps` | 1.5 | 0.5 (1–2 laps) | – | – |
| `race-interaction.passDifficulty` | 1.2 | – | 1.0 (held-out races’ passes differ 2–3 ×, research 23c) | – |
| `rating-slope.qualifying` | 0.0002 | – (one global value) | – (not measured per session) | – (AI frames only) |
| `rating-slope.race` | 0.0002 | – (one global value) | – (not measured per session) | – (AI frames only) |
| `rating-slope.family` | 0.0003 | 0.0001 (between kinds: qualifying −0.00026, race −0.00036) | – | – (AI frames only) |
| `session-levels.tauS` | 0.0025 | – (one global value) | – (its interval [0.29, 0.66] %, research 26 §5) | – |
| `session-levels.tauW` | 0.0025 | – (one global value) | – (its interval [0.06, 0.50] %, research 26 §5) | – |
| `session-levels.difficultySlope` | 0.0004 | – (one global value) | 0.0002 (Suzuka steps −0.072 to −0.090; humans −0.064, research 26 §4) | – (AI frames only) |
| `track-wetness.wetting` | 5000 | – (one track measured) | 2834 (8 501 against 5 667 ms, research 19) | – |
| `track-wetness.drying` | 2500 | – (one track measured) | 1074 (3 104 against 2 030 ms, research 19) | – |
| `tyre-pace.lossPerPct` | 40 | 37 (half the compounds’ range, inter 10 … C4 84 ms/%, research 22 §6) | 15 (about 30 % by track, research 22 §6) | – |
| `wear-factors.tyre` | 0.4 | 0.36 (slicks 0.64 against inters about 1.0, research 26 §2, research 22) | 0.038 (6 %, research 26 §2) | – |
| `wear-terms.neutralised.sc` | 0.15 | – | 0.1 (dry 0.336 against Miami wet 0.44, research 19 §2) | – |
| `wear-terms.neutralised.vsc` | 0.25 | – | – (3 VSCs, thin) | – |
| `wet-pace.slope` | 0.5 | 0.5 (slick 1, inter 0.5, wet 0.25, research 19 §4) | – | – |
