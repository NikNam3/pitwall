# The race model after Euler run5: new terms, parents from files, the defects (draft revision 2, 2026-12-07)

Status: **draft, awaiting the user's explicit approval.** Revision 2 folds in the spec review (`.superpowers/sdd/2026-11-22-race-model/reports/run5/spec-review-1.md`, 22 findings) and the user's decisions of 2026-12-07 (each named below). Once approved, §8's amendments go into the math spec (`2026-11-22-race-model-math.md`) and the entry keys (`2026-11-22-race-model-entry-keys.md`), and task FIXRUN5 (two phases, C82) implements this document as a whole.

Evidence: Euler run5 (race-model/euler 0c1433cb; jobs 23838959–63, 23841795–800); `reports/run5/research-{spreads,skips,closure}.md`.

No change here adds a signal or a condition (C12, C12a): none is a contract change. Every new entry is one model for humans and AI (user, 2026-11-26) and meets thin data only through its parent and its learned spread (user, 2026-11-23). A key never changes meaning or unit (glossary): a changed meaning takes a new key.

## 0. Sequence (user, 2026-12-07, decision 1 b)

1. **FIXRUN5** (this document): declares, learns and checks every new term (held-out check, closure, refined calculators of a run, C62a "In a run"); fixes D1–D13. No Euler run after it.
2. **The simulator switch** (a new session; everything Plan 3 reserved: `lap-model/from-profiles.ts:4`, `lap-model/index.ts:31-41`, `race-forecast`, `shared/forecast-field`): every lap the simulator draws comes from profiles, and every fact about the world leaves config at once (C47: `scPaceFactor`, `vscPaceFactor`, `scWearFactor`, `scFuelFactor`, `vscWearFactor`, `vscFuelFactor`, `coldTyreLap*`, `gridGapMsPerPlace`, the stop-cost path reading `defaults.pitLossMs` as a whole stop, `race-forecast/stop.ts:20-26`).
3. **One Euler run** confirms both.

## 1. R82: the standing start (math §2.1, new term)

**Finding.** Over race laps 1–2 the model is 1.4–3.1 s per lap too optimistic on every track (closure start windows +2.9…+6.2 s per two laps); no term acts on those laps (`shared/closure/index.ts:83`).

**Decision (user, option a).** A new calculator unit `race-start` (estimators with its round and refined calculators, as `tyre-warmup`; C42: no topic, no insight):

| Key | Meaning | Unit | Profile | Kind, level | Parent |
|---|---|---|---|---|---|
| `race-start.lap1Ms` | race lap 1's extra time | `ms` | track (each) | 1, field | §4 (file layer) if a track file holds one, else the track population's |
| `race-start.gridSlopeMs` | lap 1's extra time per grid slot behind pole | `msPerSlot` (new `EntryUnit`, C78) | track population | 2, in `lap1Ms`'s term | 0 |
| `race-start.lap2Ms` | race lap 2's extra time | `ms` | track (each) | 1, field | as `lap1Ms` |
| `race-start.driverMs` | a driver role's own start, against the field's lap 1 (after the slope) | `ms` | driver (each) | 1, driver role (R62: one event per race, its levels at the population's τ, R61) | AI: the AI population's, zero point `ai-start-0`; a person: driver defaults' |

- **Estimators** (math §8: one per value; a block only where no measurement isolates): `race-start.lap1` (block `lap1Ms` + `gridSlopeMs`: intercept and slope of one regression on the same laps, `blockBecause` stated), `race-start.lap2`, `race-start.driver`. Chain: after `session-levels`, `driver-pace`, `tyre-warmup`, `track-evolution` and `fuel` (it reads their values); `lap1`/`lap2` in the field stage, `driver` in the AI and human stages.
- **What each lap is measured against:** the car's full learned prediction (R46) **plus the race's field level `E` and the driver role's session level `u_d,s` at their session values** (`levelReads` of `session-levels` and `driver-pace`; the warm-up precedent, R38, `tyre-warmup/estimators.ts:15-16`), so neither the race's day nor the driver's day lands in the start term.
- **What teaches:** races only; laps 1 and 2 of a car that started from a grid slot (a pit-lane starter teaches neither the slope nor `driverMs`); each lap green (not neutralised), dry (wet pace is deferred, R31; math §7.5), neither an in-lap nor an out-lap, without a big event (big events stay big events, math §2.7). The field's laps 1–2 have no field reference (every car is starting), so `lap1Ms`/`lap2Ms` are measured as the race's mean residual, `driverMs` as each car's deviation from it (pace's pattern, math §3.1).
- **No tyre warm-up at the race start:** the start term holds the formation-warmed tyres. `tyre-warmup`'s estimator drops race lap 2 as it drops lap 1 today (`tyre-warmup/estimators.ts:8-9`); `LapState` gets the race-start state (a standing start's lap 1 or 2), and `lapFormulaMs` adds the start term instead of warm-up on those laps, so every consumer agrees (C43).
- **Interaction on laps 1–2:** the start term is learned against `fullResidualMs` (no interaction term, `lap-formula/index.ts:77`); on laps 1–2 the start term replaces the interaction's hold (the simulator's `minGapMs`, `race-forecast/index.ts:188`) at the simulator switch, so lap-1 traffic is counted once.
- **A grid-slot fact** (no stored fact holds the grid slot: `gridPosition` is live state only, `domain/src/car.ts:66-67`; formation's hidden facts are not readable, C28, C29): the race's first lap record of each car carries its grid slot and whether it started from the pit lane (a domain type change, C78, and a recorder change). This changes the rules version and rebuilds every stored session (C61, C90): planned, one rebuild.
- **Supervisor data check before the test phase** (`reports/run5/diag`): whether the game's lap-1 time includes the distance from the grid slot to the line (sets the slope's expected sign and size).
- **Open (not taught until decided):** a red-flag standing restart's first two laps.

## 2. R83: SC and VSC pace and the SC queue (math §2.1 "neutralised lap time", §2.6)

**Finding.** Math §2.1 names a "neutralised lap time (SC / VSC), track entry", but no entry key exists; the simulator uses config constants (`shared/forecast-field/config.ts:27,33`, against C47); nothing models the field closing up behind the SC. Closure: neutralised windows +79 s per car on track 15, +14 s on track 12.

**Decision (user, option a; decision 4 a).** In `race-hazard`, each `logFactor` of the race's base lap `T_s` (`T` at its session value: the race's own base lap, levels included):

| Key | Meaning | Unit | Profile | Kind, level | Parent |
|---|---|---|---|---|---|
| `race-hazard.scPaceFactor` | the SC queue's lap | `logFactor` | track (each) | 1, field | §4 if a file holds one, else the track population's |
| `race-hazard.scDeltaFactor` | the lap a car runs while it closes up to the queue (the game's SC delta) | `logFactor` | track (each) | 1, field | as `scPaceFactor` |
| `race-hazard.scQueueGapMs` | the gap each car keeps to the car ahead in the queue | `ms` | track (each) | 1, field | the track population's |
| `race-hazard.vscPaceFactor` | a VSC lap | `logFactor` | track (each) | 1, field | as `scPaceFactor` |

- **A neutralised lap replaces the lap formula** (math §2.1 amended): under SC the queue's leader laps at `T_s · scPaceFactor`; a car behind laps at `T_s · scDeltaFactor` until it reaches its queue slot (`scQueueGapMs` behind the car ahead), then at the queue's pace. Under VSC every car laps at `T_s · vscPaceFactor`. No car, driver, tyre, fuel, evolution, wetness, difficulty, race-mode or damage term acts on a neutralised lap; wear and burn keep their neutralised entries (`wear-terms.neutralised.*`, `fuel.sc`, `.vsc`). A partly neutralised lap mixes the green formula and the neutralised lap by their time shares (as `fuel` mixes burns, `fuel/estimators.ts:14-16`).
- **Estimators:** `race-hazard.sc-pace` (`scPaceFactor`), `race-hazard.sc-delta` (`scDeltaFactor`), `race-hazard.sc-queue` (`scQueueGapMs`), `race-hazard.vsc-pace` (`vscPaceFactor`); field stage, after `session-levels` (they read `T_s`).
- **What teaches:** fully neutralised laps only (neither in-laps nor out-laps). A lap is a **queue lap** when the car starts and ends it within a measuring knob of `scQueueGapMs` to the car ahead (config, C47: a knob, not a fact): queue laps teach `scPaceFactor`, the gaps on them `scQueueGapMs`; the other fully SC laps (closing up) teach `scDeltaFactor`.
- **The closure's neutralised window** tests these terms (§6 D7, D14).

## 3. R84: a field level for noise entries (math §3.1, §3.2)

**Finding.** Within one race the held-out check's z of every car move together (intra-session correlation: `wear-factors.lapNoise` 0.60, `tyre-pace.lapNoiseMs` 0.46, `fuel.burnFactor.noise` 0.32, `pit-stop.stopMs` 0.20; ≈ 0 for entries measured against the field). Each driver role's own level absorbs it, so a run cannot learn "this race is noisier" from the other cars.

**Decision (user, option a; 3a a, 3b a).** Pace's pattern (`T` with the field's levels + `p_d` against the field with the driver role's): a **field entry** with the field's round and session levels, and the driver entry **relative to the field** with the driver role's level. Every entry keeps one level: the three-kind rule (R34) stands.

| Retired key | Field entry | Driver entry (new key) |
|---|---|---|
| `tyre-pace.lapNoiseMs` | `tyre-pace.fieldLapNoiseMs` (new; track each, `ms`, kind 1 field, parent the track population's) | `tyre-pace.driverLapNoiseFactor` (driver each, `logFactor` against the field, kind 1 driver role; AI: zero point `ai-lap-noise-1`, 1×; a person: driver defaults') |
| `wear-factors.lapNoise` | `wear-factors.fieldLapNoise` (new; track each, `dimensionless` as today's key, kind 1 field, parent the track population's; no race-length condition, as today's key) | `wear-factors.driverLapNoiseFactor` (driver each, `logFactor`, kind 1 driver role; AI: zero point `ai-wear-noise-1`; a person: driver defaults') |
| `fuel.burnFactor.noise` | **`fuel.base.noise`, as it is** (already the track's kind-1 field entry: the scatter of a session's green dry laps' log burns net of each driver's burn factor, `fuel/estimators.ts:588-597`) | `fuel.driverBurnNoiseFactor` (driver each, `logFactor` against `fuel.base.noise`, kind 1 driver role; AI: zero point `ai-burn-noise-1`; a person: driver defaults') |
| `pit-stop.stopMs` | `pit-stop.fieldStopMs` (new; track each, `ms`, kind 1 field, parent the track population's) | `pit-stop.driverStopOffsetMs` (driver each, `ms` against the field, kind 1 driver role; AI: zero point `ai-stop-0`; a person: driver defaults', which learns the human crew's shorter stop, about −0.8 s, R14) |

- `pit-stop.noiseMs` (σ_stop, a driver's stop-to-stop scatter) stays as it is.
- **Estimators:** each field entry in the field stage before its driver entry; each driver entry reads its field entry's session value (`levelReads`, R40's direction). Their ids follow the unit's pattern (`tyre-pace.field-lap-noise`, `tyre-pace.driver-lap-noise`, `wear-factors.field-lap-noise`, `wear-factors.driver-lap-noise`, `fuel.driver-burn-noise`, `pit-stop.field-stop-time`, `pit-stop.driver-stop-time`).
- With consistent AI the driver spreads learn small and the field level takes the race's shared part; if races do not shift, the field τ learns ≈ 0. No fixed rule decides it.
- **Race 17704413186476131598/1321303722** (all 19 stops within 18 ms at 3,327 ms): checked before the test phase (`reports/run5/diag`); a data problem → the race leaves learning (as the aborted restarts did, user 2026-12-03).
- **Retired keys** (and their generated τ keys): `tyre-pace.lapNoiseMs`, `wear-factors.lapNoise`, `fuel.burnFactor.noise`, `pit-stop.stopMs`. The profile validator rejects an undeclared key and marks the whole file broken (`apps/bridge/src/profiles/validate.ts:128-130, 138-140`; `store.ts:500-502`), so a **one-time migration** in `apps/bridge/src/profiles/migrate/` drops retired keys and their τs from every profile file on load, keeping a dated `.bak` (the default-workbooks pattern); the entry keys list retired keys. Every reader moves to the new keys: `tyre-pace.lapNoiseMs` (car-pace, driver-pace, track-evolution, tyre-warmup, tyre-pace's loss scale), `wear-factors.lapNoise` (wear-factors, `wear-terms/estimators.ts`), `fuel.burnFactor.noise` (the burn-factor estimator), `pit-stop.stopMs` (stop-cost, the closure, `apps/ui/src/widgets/garage/fixtures.ts`).
- **Racecraft: no field entry** (user, 3a a). Its per-race shift has a cause still to be found (§6 D11).

## 4. R85: every profile has a value; a track file is a parent layer (user, Q2 a; decision 2 a)

- **Every profile gets a value in learning,** including one without data of its own: the estimate with no data = its parent ± its spread (C86); the per-race-length path writes it too (§6 D5). The held-out check scores those rows like any other: it tests the value a run reads on a new track or compound. Plan-2 ruling Q3 a ("no row, counted in skipped", handoff-plan-2:320) is void.
- **The file layer** (user's design, decision 2 a), for every entry whose declared default comes per track from the track file (`from: { kind: 'file' }`, per track: `pit-loss.laneMs.green/.vsc/.sc`, `pit-loss.inLapShare`, `race-hazard.sc/.vsc` and their durations, and every new entry above whose file gains a field; FIXRUN5's test phase lists them from the catalogue):
  ```
  track population    learns <key>.fileCorrection (logFactor; kind 3; parent 1×, no correction) and <key>.tauBetween (tracks around their corrected file value)
        ↓
  the track's file value (the per-track statement, like a rating)
        ↓
  the track's own value: its races, pulled toward  file value × fileCorrection  ± tauBetween
  ```
  A track without a file value: its parent is the population's value (as an AI driver missing from the ratings file). The population's own value of the entry is learned from the tracks below it (C62a). Math §4.2's rows for these entries change accordingly (§8).
- **Open, for the simulator-switch session:** the same layer for AI pace, a learned `β` correcting the rating guess instead of the declared `β_guess` (R60); the user decides there.

## 5. R86: the track files' lane loss (supervisor change, outside FIXRUN5's phases)

- `defaults.pitLossMs.*` stays what it is (the real-F1 total stop loss: the stop-cost path reads it as the whole stop until the simulator switch).
- **A new field** `defaults.pitLaneLossMs.{green,vsc,sc}` in `TrackData` (domain, C78): the lane loss = the real total − the real stationary median of the same OpenF1 stops, written by the track-file generator (outside pitwall); for VSC and SC the lane loss against a neutralised field (what the entry measures: `pit-loss/entries.ts` FILE_NOTE, research 26 §7b.6), not the real-F1 SC loss. The supervisor regenerates `data/tracks/*.json` before FIXRUN5's test phase (C81).
- `pit-loss.laneMs.*`'s declared `field` points at `defaults.pitLaneLossMs.*`; its declared spread returns to an honest one (about ± 1 s; FIXRUN5, the unit's `FILE_NOTE`).

## 6. The defects FIXRUN5 fixes (within the spec as it stands)

| # | Defect | Where | Fix |
|---|---|---|---|
| D1 | The held-out check scores a row against the parameter spread only, not the new session's predictive (math §3.1, §13) | `apps/bridge/src/profiles/check/held-out.ts` `zOf` :57-63, `foldRows` :207-215; normal `Z80` :16, :486 | predicted = R35's new-session start (`sessionValue(learned, termVar, the fold's τs at the held setting, [], 'new')`, `shared/refine/index.ts:241`) on the level's scale; the observation's variance convolved with that t predictive (ν); coverage by PIT from it, not a normal quantile |
| D2 | Count entries never compared (retirement, big mistake, SC, VSC) | `held-out.ts:210`; no rate check exists | per held race and profile: N given exposure E from the fold's rate at `#rl` ± its total on the log scale, mixed over its round and session τ (t, ν; the refinement's quadrature); randomised PIT, coverage80 = share in [0.1, 0.9]; meanAbs = \|N − E·λ̂\|; a pooled line ΣN against ΣE·λ̂ |
| D3 | `driver-pace.raceMode` never learned | `driver-pace/estimators.ts:1232-1235` (`pushRounds` from the same statistic) with `teaches: ['race']` (`entries.ts:60`; `chain.ts:478`) | a race teaches when its round has a push session, decided independently of what the chain combines (the race's own level session values, `modeData`'s `local`); a chain-level test with push sessions and a race |
| D4 | `track-evolution.evolution` and γ never learned | `chain.ts:476-480` groups roots by sessions; `:752` drops a block not wholly owned | a block's entries fit as one group over the union of their sessions; `teaches` gates which sessions move each value (`track-evolution/estimators.ts:191,254`); never a partial block |
| D5 | The per-race-length path learns no population value and none for a named profile without data | `chain.ts:731-752, 785-805` | a population learns from the profiles below it (C62a), its own parent its declared default (the root); a profile below pools toward its parent with the learned `tauBetween`; a profile without data gets its parent ± spread (R85) |
| D6 | A held race never observes its own `T` (closure: Singapore at the declared 100 s) | `chain.ts:1093`; `:1169` | a held session observes itself exactly as the live refined calculator does (`shared/refine/index.ts:1145-1152`; one shared rule), **as of each window's start** (only the laps before it, as a run at that moment), so the closure stays out of sample; the stale comment at `shared/closure/learned.ts:5-7` goes |
| D7 | Stops under SC/VSC uncosted inside neutralised windows | `shared/closure/index.ts:144-159` | the stop's cost for its own condition (`pit-loss.laneMs.sc/.vsc`, stop time) subtracted inside the neutralised window |
| D8 | Kind-2 wear spreads count laps | `wear-factors/estimators.ts:253-260` (`glsValue(groups, {round: 0, session: 0})`); the check scores `wear-factors.tyre` / `.trackCorrection` rows apart from their term | (user, decision 3 a) a new estimator `wear-factors.field-swing` learns first the τ of the field's wear swing per compound (the race-to-race scatter of the field's wear against the game's rate; `T`'s τ_S-first precedent, math §3); `wear-factors.tyre`, `.overall` and each `trackCorrection.<c>` weight each race by 1/(v + τ²) with it; a kind-2 row is scored at its term with the term's spread (R45) |
| D9 | `df` 0 on every row of `wear-factors.*` and `fuel.burnFactor` | their estimators' `value()` | `df` from the sessions the value rests on |
| D10 | Closure reporting | `shared/closure/index.ts:328-334`; `--json` holds only the summary | per-row detail in `--json` (per stop: lane, stationary, remainder); the ± and an effective n by session |
| D11 | Racecraft's per-race shift (race means +1.20, +1.09, −0.74 against predicted 0.1–0.2) | racecraft **is** observed against the race's pass difficulty (`race-interaction/estimators.ts:8-10, 176-177`; `curve.ts:52-58`); revision 1's cause was wrong | cause diagnosed before the test phase (`reports/run5/diag`: the held race's `passDifficulty` session value shrunk under a small τ_S, `chain.ts:1171`, or the per-driver logistic's small-sample bias); the fix follows the diagnosis and is added here before approval |
| D12 | Report quirks | `held-out.ts:444-449` `rootKey` files `session-levels.tauSession`'s values under `session-levels.levels`; `roleOf` :463 labels `driver:defaults` and `driver:ai-population` rows `none` | the estimator's own entry set; population rows labelled by their stage |
| D13 | Coverage error understated | rows cluster by session (5–16 held sessions per estimator) | a per-session (cluster) coverage beside the row coverage |
| D14 | The closure's window table points at no term for starts and neutralised laps | `shared/closure/index.ts:83-91` (`ENTRIES`) | start → `race-start.*`; neutralised → R83's keys; stop and stintStart drop `tyre-warmup.*` on race laps 1–2 |

## 7. Data to check before the test phase (supervisor; `reports/run5/diag`)

- Race `17704413186476131598/1321303722`: every stop within 18 ms (R84).
- The game's lap-1 timing and the grid distance; where a pit-lane start shows (R82).
- No big mistake in 158 driver-races where the declared 0.003 per lap predicts about 10: the detector on the data.
- D11's cause.
- Sessions `3233744252232662410` (among the worst rows of several estimators) and `12222384041365312312` (fuel base noise 0.099 against 0.020).

## 8. Amendments once approved

- **Math §2.1:** the start term (R82); a neutralised lap replaces the formula (R83); the noise terms' field part (R84).
- **Math §2.4, §4.2:** stop time split into field and driver (R84); the file layer's rows (R85); the new entries' parents and zero points.
- **Math §3.2:** table rows for every new entry and the retired keys.
- **Math §6.1 and `shared/entries/zero-points.ts`:** `ai-start-0`, `ai-lap-noise-1`, `ai-wear-noise-1`, `ai-burn-noise-1`, `ai-stop-0`.
- **Math §14:** none (no new condition).
- **Entry keys:** every new key (§1–§4), `<key>.fileCorrection` as a generated population entry of each file-defaulted entry, the retired keys, the new unit `msPerSlot`.
- **Decisions:** R82–R86 rows in `2026-11-22-race-model-review-decisions.md`.
- **Supervisor-owned changes before the test phase (C78, C81):** `EntryUnit` `msPerSlot`; `TrackData.defaults.pitLaneLossMs`; the lap record's grid slot and pit-lane-start fields; the regenerated track files.

## 9. Not decided here (open)

- The fresh-set pace on stint laps 1–3 and the out-lap's tyre part (closure stintStart field −0.6…−1.6 s; track-15 stops −1.7…−3.6 s against the field): sliced by set age and wear in the confirming Euler run, before any change.
- Racecraft's observation variance assumes independent zones (`race-interaction/curve.ts:45,53`); a cluster-robust variance per battle if the confirming run still shows over-dispersion.
- `τ_round` = `τ_session` where a round holds one session with data (pit stop, driver pace, racecraft, and the new race-only terms): not separable with today's data (a data gap).
- A red-flag standing restart's laps (R82).
- AI pace's learned `β` (R60; §4).
