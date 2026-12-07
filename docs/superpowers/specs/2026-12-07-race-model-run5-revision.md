# The race model after Euler run5: three new terms, one reversed ruling, the defects (draft, 2026-12-07)

Status: **draft, awaiting the user's explicit approval.** Decisions R82–R86 below were made with the user one question at a time (2026-12-07). Once approved, they amend the math spec (`2026-11-22-race-model-math.md`) and the entry keys (`2026-11-22-race-model-entry-keys.md`) as their own rows say, and task FIXRUN5 (two phases, C82) implements this document as a whole. Evidence: Euler run5 (race-model/euler 0c1433cb; jobs 23838959–63, 23841795–800), the three research reports in `.superpowers/sdd/2026-11-22-race-model/reports/run5/research-{spreads,skips,closure}.md`.

No change here adds a signal or a condition (C12, C12a), so none is a contract change. Every new entry is one model for humans and AI (user, 2026-11-26) and meets thin data only through its parent and its learned spread (user, 2026-11-23).

## 1. R82: the standing start (math §2.1, new term)

**Finding.** Over race laps 1–2 the model is 1.4–3.1 s per lap too optimistic on every track (closure start windows +2.9…+6.2 s per two laps); no term acts on those laps (`shared/closure/index.ts:83`), and tyre warm-up learns nothing from race lap 1.

**Decision (user, option a).** A new unit `race-start` (analysis), estimator `race-start.start`:

| Key | Meaning | Unit | Profile | Kind, level | Parent |
|---|---|---|---|---|---|
| `race-start.lap1Ms` | race lap 1's extra time against the full model | ms | track | 1, field | the track population's |
| `race-start.lap2Ms` | race lap 2's extra time against the full model | ms | track | 1, field | the track population's |
| `race-start.gridSlopeMs` | lap 1's extra time per grid slot behind pole | ms per slot | track population | 2, in `lap1Ms`'s term | 0 |
| `race-start.driverMs` | a driver role's own start, against the field's lap 1 (+ slope) | ms | driver | 1, driver role (R62: one event per race, its levels at the population's τ, R61) | 0, through the driver population (`tauBetween` learned) |

- **What teaches:** races only; laps 1 and 2 of cars that started from a grid slot (a pit-lane starter teaches neither the slope nor `driverMs`), each lap green (not neutralised) and without a big event (big events stay big events, math §2.7), as its residual against the car's full learned prediction with **no tyre warm-up at the race start** (formation-warmed tyres; the start term holds them; `tyre-warmup.*` stays out of race laps 1–2).
- **Field and driver:** the race's mean extra time (after the slope) is the field level of `lap1Ms` / `lap2Ms`; each driver's deviation from it is `driverMs` (pace's pattern, math §3.1, §3.2 "a driver role's level against the field").
- **Data check before FIXRUN5's test phase (supervisor, not a test):** whether the game's lap-1 time includes the distance from the grid slot to the line (it sets the slope's expected sign and size).
- **Simulator:** the race's start (`race-monte-carlo/start.ts`) draws laps 1–2 from these terms.

## 2. R83: SC and VSC pace and the SC queue (math §2.1 "neutralised lap time", §2.6)

**Finding.** Math §2.1 names a "neutralised lap time (SC / VSC), track entry", but no entry key exists. The simulator multiplies each car's green lap by config constants `scPaceFactor` 1.27 and `vscPaceFactor` 1.19 (`shared/forecast-field/config.ts:27,33`): a fact about the world in config, against C47. Nothing models the field closing up behind the SC. Closure: neutralised windows +79 s per car on track 15, +14 s on track 12.

**Decision (user, option a).** In `race-hazard`:

| Key | Meaning | Unit | Profile | Kind, level | Parent |
|---|---|---|---|---|---|
| `race-hazard.scPaceFactor` | an SC lap's time as a factor of the track's base lap `T` | factor (logs) | track | 1, field | the track population's |
| `race-hazard.vscPaceFactor` | a VSC lap's time as a factor of `T` | factor (logs) | track | 1, field | the track population's |
| `race-hazard.scQueueGapMs` | the gap each car keeps to the car ahead in the SC queue | ms | track population | 1, field | – (population; its declared default neutral) |

- Under SC every car runs the SC's pace or closes to the queue: a car's lap is the larger of `T · scPaceFactor` and the time to reach the car ahead's queue position at `scQueueGapMs`; its own tyre, car and driver terms do not act (wear and burn keep their neutralised factors, `wear-terms.neutralised.*`, `fuel.sc/.vsc`). Under VSC every car laps at `T · vscPaceFactor`.
- `scPaceFactor` and `vscPaceFactor` leave `shared/forecast-field/config.ts`.
- **What teaches:** each car's fully neutralised laps (not in-laps or out-laps), against `T`'s session value; the queue gap from consecutive cars' gaps after the field has closed up.

## 3. R84: a field level for noise entries (math §3.1, §3.2)

**Finding.** Within one race the held-out check's z of every car move together (intra-session correlation: `wear-factors.lapNoise` 0.60, `tyre-pace.lapNoiseMs` 0.46, `fuel.burnFactor.noise` 0.32, `pit-stop.stopMs` 0.20, racecraft 0.32; ≈ 0 for entries measured against the field). Today each driver role's own level absorbs it, so a run cannot learn "this race is noisier" from the other cars.

**Decision (user, option a; 3a a, 3b a).** Pace's pattern (`T` with the field's levels + `p_d` against the field with the driver role's): each of the four gets a **field entry** with the field's round and session levels, and its driver entry becomes **relative to the field** with the driver role's level. Every entry keeps exactly one level: the three-kind rule (R34) stands. An entry's key never changes meaning or unit (glossary), so the driver-relative values take **new keys** and the old keys are retired (a learned value under a key no longer declared is ignored, C62a):

| Old key (retired) | Field entry (new) | Driver entry (new) |
|---|---|---|
| `tyre-pace.lapNoiseMs` | `tyre-pace.fieldLapNoiseMs` (track, ms, kind 1 field, parent the track population's) | `tyre-pace.driverLapNoiseFactor` (driver, factor in logs against the field, kind 1 driver role, parent 1× through the driver population) |
| `wear-factors.lapNoise` | `wear-factors.fieldLapNoise` (track, kind 1 field) | `wear-factors.driverLapNoiseFactor` (driver, logs, kind 1 driver role, parent 1×) |
| `fuel.burnFactor.noise` | `fuel.fieldBurnNoise` (track, kind 1 field) | `fuel.driverBurnNoiseFactor` (driver, logs, kind 1 driver role, parent 1×) |
| `pit-stop.stopMs` | `pit-stop.fieldStopMs` (population, ms, kind 1 field) | `pit-stop.driverStopOffsetMs` (driver, ms against the field, kind 1 driver role, parent 0) |

- With consistent AI the driver spreads learn small and the field level takes the race's shared part; if races do not shift, the field τ learns ≈ 0. No fixed rule decides it.
- **Stop time, data first:** race `17704413186476131598/1321303722` has all 19 stops within 18 ms at 3,327 ms (other races: 300–400 ms around their mean). FIXRUN5 checks it first; a data problem → the race leaves learning (as the aborted restarts did, user 2026-12-03).
- **Racecraft: no field entry** (user, 3a a). Its zero point "AI field average = 0" (math §6) is not applied per race today, so a race's passing ease lands in every driver's racecraft (race means +1.20, +1.09, −0.74 against predicted 0.1–0.2; drivers' predictions differ only 0.14–0.30). Racecraft is observed against its race's field, so the shared part goes to `race-interaction.passDifficulty`'s field level: a defect (§6 D11), no spec change.

## 4. R85: a profile without data in a fold has its parent's value (reverses plan-2 ruling Q3 a)

**Decision (user, option a).** The learning chain gives every profile a value, including one with no data of its own: its estimator's estimate with no data = its parent ± its spread (C86), and the per-race-length path writes it too (§6 D5). The held-out check scores those rows like any other, so it tests the value a run reads on a new track or compound. Plan-2 ruling Q3 a ("no row, counted in skipped", handoff-plan-2:320) is void.

## 5. R86: the track files' lane loss (supervisor change, outside FIXRUN5)

**Decision (user, option a).** `defaults.pitLossMs.green` is the real-F1 total stop loss, so it holds the real stationary time (about 2.4–3.8 s high against the lane loss, research 26 §7b; `pit-loss/entries.ts` FILE_NOTE). The track-file generator (outside pitwall) writes the lane loss = the real total − the real stationary median of the same OpenF1 stops; the supervisor regenerates `data/tracks/*.json` (C78) and the entry's declared spread goes back to an honest one (about ± 1 s); the same pass checks the VSC and SC defaults (today 0.55 × green, a pitwall estimate).

## 6. The defects FIXRUN5 fixes (within the spec as it stands)

| # | Defect | Where | Fix |
|---|---|---|---|
| D1 | The held-out check scores a row against the parameter spread only, not the new session's predictive (math §3.1, §13) | `apps/bridge/src/profiles/check/held-out.ts` `zOf` :57-63, `foldRows` :207-215; normal `Z80` :16, :486 | predicted = R35's new-session start (`sessionValue(learned, termVar, fold τs at the held setting, [], 'new')`, `shared/refine/index.ts:241`), on the level's scale, the fold's own τs; coverage from that predictive's own distribution (t levels, ν; by PIT), not a normal quantile |
| D2 | Count entries never compared (retirement, big mistake, SC, VSC) | `held-out.ts:210` (skips every `counts` observation; no rate check exists) | per held race and profile: predict N given exposure E from the fold's rate at `#rl` ± its total on the log scale mixed over its τ (t, ν; the refinement's quadrature); randomised PIT, coverage80 = share in [0.1, 0.9]; meanAbs = \|N − E·λ̂\|; plus a pooled line ΣN against ΣE·λ̂ |
| D3 | `driver-pace.raceMode` never learned | `driver-pace/estimators.ts:1232-1235` (`pushRounds` from the same statistic) with `teaches: ['race']` (`entries.ts:60`, chain `chain.ts:478`) | a race teaches when its round has a push session, decided independently of what the chain combines (the race's own level session values, `modeData`'s `local`); a chain-level test with push sessions and a race |
| D4 | `track-evolution.evolution` and γ (`fuelEffect`) never learned | `chain.ts:476-480` groups roots by their sessions; `:752` drops a block not wholly owned | a block's entries fit as one group over the union of their sessions; `teaches` gates which sessions move each value (the estimator already drops the fuel column for qualifying, `track-evolution/estimators.ts:191,254`); never a partial block |
| D5 | The per-race-length path learns no population value and none for a named profile without data | `chain.ts:731-752, 785-805` | the population learns from the profiles below it (C62a), pooled toward the learned parent with the learned `tauBetween`; a named profile without data gets its parent ± spread (R85) |
| D6 | A held race never observes its own `T` (closure: Singapore at the declared 100 s) | `chain.ts:1093` (`observes` filters a held session by `teaches`); `:1169` | a held session observes itself exactly as the live refined calculator does (`shared/refine/index.ts:1145-1152`), one shared rule; the stale comment at `shared/closure/learned.ts:5-7` goes |
| D7 | Stops under SC/VSC sit uncosted inside neutralised windows | `shared/closure/index.ts:144-159` | the stop's cost for its own condition (`pit-loss.laneMs.sc/.vsc`, stop time) is subtracted inside the neutralised window; the neutralised window then tests R83's terms |
| D8 | A kind-2 wear value's spread counts laps; its rows are scored alone | `wear-factors/estimators.ts:253-260` (`glsValue(groups, {round: 0, session: 0})`); the check scores `wear-factors.tyre` / `.trackCorrection` rows apart from their term | the term's levels enter the GLS weights (1/(v + τ²) per session: spreads count sessions, math §3.2); a kind-2 row is scored at its term with the term's spread (R45) |
| D9 | `df` is 0 on every row of `wear-factors.*` and `fuel.burnFactor` | their estimators' `value()` | `df` from the sessions the value rests on |
| D10 | Closure reporting | `shared/closure/index.ts:328-334`; `--json` holds only the summary | per-row detail in `--json` (per stop: lane, stationary, remainder); the ± and an effective n by session (windows of one session are correlated) |
| D11 | Racecraft's zero point not applied per race | `race-interaction` estimator (observe) | racecraft observed against its race's field; the shared part in `passDifficulty`'s field level (R84) |
| D12 | Report quirks | `held-out.ts:444-449` `rootKey` files `session-levels.tauSession`'s values under `session-levels.levels`; `roleOf` :463 labels `driver:defaults` rows `none` | the estimator's own entry set; `driver:defaults` rows labelled human |
| D13 | Check coverage error understated | the check reports coverage over rows; rows cluster by session (5–16 held sessions per estimator) | a per-session (cluster) coverage beside it |

## 7. Data to check (supervisor, before or during FIXRUN5)

- Race `17704413186476131598/1321303722`: every stop within 18 ms (R84).
- Session `3233744252232662410`: among the worst rows of several estimators; `12222384041365312312` (fuel base noise 0.099 against 0.020).
- No big mistake (a mini-sector loss over 5 s) in any of 158 driver-races, where the declared 0.003 per lap predicts about 10: confirm the detector on a race segment.
- The game's lap-1 timing and the grid distance (R82).

## 8. Not decided here (open)

- The fresh-set pace on stint laps 1–3 and the out-lap's tyre part (closure stintStart field −0.6…−1.6 s, track-15 stops −1.7…−3.6 s against the field): sliced by set age and wear after D3, D4, D6 and R82 in the next Euler run, before any change.
- Racecraft's observation variance assumes independent zones (`race-interaction/curve.ts:45,53`); a cluster-robust variance per battle, if the next run still shows over-dispersion.
- `τ_round` equals `τ_session` exactly where a round holds one session with data (pit stop, driver pace, racecraft): not separable with today's data (a data gap).
