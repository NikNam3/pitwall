# Race model Plan 2: review findings (2026-11-22)

Review of `docs/superpowers/plans/2026-11-22-race-model-plan-2-estimators.md` against the handoff (`2026-11-22-race-model-handoff-plan-2.md`), the design (§1–§17), the math (§3–§13) and the code on `race-model/integ` (`97b6454a`). Scope: bad decisions, and things that become costly to fix later and that the implementation agents would not find. Findings only; no fixes.

## A. Interfaces and saved data (shape what every estimator, profile file and recording builds on)

**A1. M8's round update omits τ_S: the basis moves the race prior about 5× too much.** M8's pinned toy test (`prior 1.00 ± 0.10, τ_W 0.05, one basis session 1.20 ± 0.10 → 1.1111 ± 0.0745`) gives the basis session data variance 0.01, with no session-level term. Math §3: `W ≈ x · τ_W² / (τ_W² + τ_S² + m²)`. With the measured τ_W 0.21 %, τ_S 0.44 %, m 0.05 % the design's weight is about 0.18; the plan's is about 0.95. Design §6's "earlier sessions shift priors by about a third of what they showed" becomes "almost all of it". The test pins the wrong number; E tasks test refinement only with no data. Every refined value inherits it, visible only as worse scores in Plan 3.

**A2. The `Estimator` interface has no refine mode.** `estimate(s, prior, read, ctx)` with `EstimatorCtx = { config }` (`packages/engine/src/calc/estimator-types.ts`) serves learning (where τ is estimated) and live refinement (where τ is known). `pooled.estimate(s, prior, tauPrior)` re-estimates τ from one live session on top of M8's widening by τ (τ counted twice). E4 and E8's `linearTau` (121 × 121 grid) would run in `estimate` on every live pass, against the 2 ms budget per estimator. The E tasks' budget tests then fail with nothing in the workers' scope to change.

**A3. A calculator cycle between `driver-pace` and `session-levels`.** E8 (`session-levels.levels`) reads `driver-pace.offset`; E9 (`driver-pace.difficulty-slope`, `race-mode`) reads `session-levels.levels`. The estimator chain has no cycle, but M8's `RefineSpec` makes one `<unit>-round` and one `<unit>-refined` calculator per unit, each reading the refined calculators of its estimators' reads, so the units read each other; `packages/engine/src/calc/registry.ts` throws `cycle`. It surfaces at E9's merge, the last of the pace chain.

**A4. `ownFeeds` mixes frame numbers of different feeds.** `SessionSlice.roleFrames` is in the main feed's frame numbers; facts from `carProjection(slice, B)` carry feed B's own frame numbers (each feed's engine counts its own frames; feeds come from separate game clients). An estimator splitting B's own values by role through `slice.roleFrames` attributes them wrongly (C26). M12's test checks only that B's fuel comes from B's feed. `SessionSlice` is read by all twenty estimators.

**A5. Session start depends on stored sessions that are stale after any code change.** The rules version keys all of `packages/protocol/src`, `packages/domain/src`, `packages/engine/src` (`apps/bridge/src/storage/rules-version.ts:54`); after any change there every stored session is stale, nothing rebuilds at bridge start (C61), and the statistics cache is keyed by rules version too. M5's `DrivenCounts` ("on a miss recomputed from the stored session's slice") and M6's `SeatHistory` / `finalOf` (human frames and association decisions come from projections) then either make the running session wait for rebuilds (C61: running session never waits) or start without them (drift counts missing; every human role null, reassigned by hand after every update). What comes out is frozen in the snapshot sidecar for good. No M5 or M6 test covers a stale store.

**A6. The run snapshot takes effect at different frames live and in replay.** Live builds it "once the slots are known", so `view.profiles` is `notApplicable` for the first frames; replay reads the sidecar from frame 0. The sidecar format (`RunSnapshots { start, snapshots }`) records no position. Nothing reads `view.profiles` in Plan 2, so M5's topic-hash test passes; once Plan 3 reads it, live ≠ replay (C38). The format is written into every new recording.

**A7. Drift has no source.** `Profile.drift` is a plain field of the profile file (`packages/domain/src/profiles.ts:115`), written `0` by the store (`apps/bridge/src/profiles/store.ts:39`); it is no entry, has no declared default, no override path and no estimator. M5's widening (`√(s² + drift² · driven)`) and M7's `driftWeight` are no-ops; the design's per-type defaults (§9.6: humans high, AI low, tracks and tyres zero) never apply. The field lives in the user's profile files.

**A8. The saved value format cannot hold what C7 and staleness need.**
- `ProfileValue.sensitivities: Record<EntryKey, number>` and `ValueSource.reads: Record<EntryKey, string>` are keyed by entry only. A driver value reads `tyre-pace.freshOffset` of several compound profiles and, for a person who drove two cars, `car-pace.offset` of two car profiles: one sensitivity and one fingerprint per key. C7's `ChainedValue.sensitivities` is keyed `'<profile>|<key>'`.
- `ValueSource.learned` holds no fingerprint of the per-session statistics, so design §9.3's first staleness rule ("the per-session statistics it rests on changed, by fingerprint") cannot be evaluated for any value saved by M7.
- Both are learned values = user data in profile files.

**A9. M7's learning prior counts sessions twice.** "`prior` = the profile values being learned (fromValue of their current resolution)": relearning over sessions already in the value's provenance uses them as prior and as data, narrowing the spread on every learn. It contradicts M7's own test "a second learn with nothing new changes nothing" and the from-neutral rule; the implement worker gets tests it cannot pass by the brief.

**A10. Rubin sensitivities from 20 draws with more read values than draws.** M7 computes `sensitivities` as the regression of m = 20 refits on the draws of the read values. E11 alone reads its car's `C_c`, four rating slopes, tyre values per compound and γ and evolution per track: more than 20 read values, so the regression is underdetermined. M7's test plants one read value. The sensitivities are saved as user data and drive C7's chained draw.

## B. Consumers

**B1. C2's "same `PitLosses` type, consumers need no change" is wrong twice.** `PitLosses` is per condition only (`packages/domain/src/analyses/pit-losses.ts:22`): it has no place for "refined stop time of the stopping car's driver role" (human 2.5 s, AI 3.3 s, R14). Rejoin applies today's human stop saving itself (`stopCostOfLoss(lossMs.value, ctx.human)`, `packages/analysis/src/rejoin/calculator.ts:149`), so a per-role stop time in `lossMs` counts it twice. `lossMs` also changes meaning silently (stretch only, no cold out-lap) while rejoin, crossover, strategy-overview and pit-losses read it raw without the lap model: research 26 §7c's failure ("alone it made rejoin worse"), hidden behind an unchanged type.

**B2. C1's formula holds level terms nothing produces.** `lapTimeOnProfiles` adds `W`, `E`, `u_c,s`, `u_d,s` as separate terms, while M8 folds the levels into each refined value (refined `T` is this session's `T + W + E`; refined `C_c`, `p_d` include their own levels). No unit outputs `W` or `E`. C1's fixture tests pass either way; Plan 3's wiring then double-counts or zero-fills. C1 also keeps `weekend-pace` as a live pace estimator primed from refined values, which already contain this session's laps: those laps count twice, and pace has two estimators (design §8 invariant).

**B3. C7's session level may count τ_S twice.** `drawChain` adds `u_v,s ~ 0 ± tauSession` per value. If it draws from M8's refined values (already widened by τ_S), that counts τ_S twice; if from profile values, live data is ignored. The plan does not say which. M8's refined outputs carry no own spread or sensitivities after refinement, which `ChainedValue` needs.

## C. Blockers the workers will hit and cannot resolve in their scope

**C1. E16 and E18 cannot meet their budget.** Their `measure` runs F6's `mistakes` fold from scratch over the slice; M8's refined calculators are quick, so live it reruns every pass. The from-scratch fold takes about 5 s (handoff §8, `packages/analysis/test/mistakes/mistakes.work.test.ts`) against ≤ 2 ms per pass.

**C2. E20 has no data.** Its measurement is "wetness changes per lap against the weather (rain samples)". Weather and `rainPct` are live state only (`packages/domain/src/session.ts`); no fact list holds them (`packages/domain/src/records.ts`, `packages/engine/src/log/types.ts`), so neither stored sessions (learning, checks) nor `view.basis` can measure it.

## D. Process

**D1. Estimator checks run before anything is learned.** Each E task's four `pitwall profiles check` runs read upstream values as resolved in the check data dir, which are declared defaults until M7's learn-all. For downstream estimators "learned vs expected" then mostly measures the defaults' errors, and the supervisor rules estimators or expected values wrong on that basis. About 35 ids × 4 runs, one at a time, on the merge path.

**D2. Population values in live refinement are unspecified.** M8 refines "the profiles the session's roles name"; block estimators also return population entries (E8: `session-levels.tauW`, `session-levels.difficultySlope` with each track's `base`; E6: the family). Whether a live block estimate moves them from one session is left to each worker.

**D3. Domain or engine changes during Plan 2 make check-data stale again.** P0 changes `packages/domain/src/forecast.ts` and `packages/engine/src/calc/estimator-types.ts`, both keyed by the rules version; Step 4's reprocess precedes Step 5's commit. Any later supervisor change to `domain` or `engine` (worker requests) makes every session of the check data dir stale, and the next check rebuilds all of them first.

## Resolution (Plan 2 revision 2, 2026-11-22)

Root cause shared by A1, A2, A3, B2, B3, D2: revision 1 ran refinement through `estimate` (learning's many-session operation) and built calculators per unit instead of following the model's structure (`θ = v + u_w + u_s`, τ learned once, each session its own level). Revision 2 rebuilds on that structure; three points need the user (contract change 5, decisions 1–6 in the plan).

| Finding | Fix (plan section) |
|---|---|
| A1 | M8's algebra: each basis observation carries `τ_S²`; the pinned test is math §3's `levelsShift(600, 50, 210, 440)` = +110 ± 190 ms |
| A2 | contract change 5: `observe` (one session's own value); refinement = closed-form update with τ fixed from the snapshot; the τ grid only in `estimate` (learning) |
| A3 | one calculator per estimator (`refined:<id>`) reading exactly its reads: the calculator graph is the chain; unit aggregates read only by consumers |
| A4 | `ownFeeds` carry their own role frames (P0); `carSource` returns projection and role frames as a pair; feeds joined only by car and lap number |
| A5 | contract change 5: the start snapshot waits for the stored sessions it reads (rebuilt newest first, off thread) while frames flow; `profiles.active.waiting` |
| A6 | `RunSnapshots.startAt` (record index); replay hands over at the same record |
| A7 | decision 1: drift entries `drift.car`, `drift.driver`, dimensionless (step = d·τ_S), learned by E21; `Profile.drift` removed |
| A8 | `ValueRef` (`profile|key`) keys sensitivities and read fingerprints; learned provenance records each session's statistics fingerprint; staleness uses it (M7) |
| A9 | M7a: the learning prior is the declared parent, never the value's own resolution |
| A10 | decision 3: delta method (one extra `estimate` per read value), exact for read-linear models |
| B1 | decision 4: new owner `stop-cost` with `StopCosts` per car, condition and driver role; `PitLosses.lossMs` keeps its meaning until Plan 3 deletes its readers |
| B2 | refined values are realised `θ` with levels inside; consumers add no level terms; `weekend-pace` listed for deletion (one estimator chain for pace) |
| B3 | C7 draws from M8's live values with own spread and sensitivities; no extra session-level term |
| C1 | `liveStatistic` (M8): E16, E18 take the live statistic from F6's `mistakes` output, pinned equal to `measure(liveSlice)` |
| C2 | decision 6: W1 records weather facts; C8's `wetnessHistory` is the one wetness per lap for E13, E19, E20 |
| D1 | M7a: the held-out check learns every upstream estimator on the training fold first; checks run at merge in chain order, two runs per id |
| D2 | `EntryDeclaration.refined` (false for τ, drift, ratings) and population entries are never refined from one session |
| D3 | all of Plan 2's domain changes in P0's one commit; S1 rebuilds the check data after P0 and W1 and again after any later change in the rules version's walk. Correction to the finding: `engine/src/calc` is not in the walk (208 files: protocol, domain through its index, engine frame/step/situations/recorders/log/runner/state/signals/util), so an estimator-type change alone stales nothing |

## Review of revision 2 (2026-11-22)

Revision 2 (`2ded1129`) and contract change 5 (`docs/superpowers/specs/2026-11-22-race-model-contract-change-5-observe-and-start-snapshot.md`), against the same sources. The resolution closes A1–A10, B1–B3, C1, C2, D1, D2; D3's correction is right (`engine/src/calc` is outside the rules version's walk). New findings only; no fixes.

### K. Statistics

**K1. Drift is circular in learning.** M7a weights every session by `1 / (SE² + τ_S² + (d·τ_S)² · age)` with `d` the profile's `drift.*` value, and E21 (`drift.variogram`) learns `d` last, from the same chain's observations. The first learn uses the declared `d`, saves a learned one; the next learn with nothing new uses the learned `d`, so the weights and every value change. M7a's "a second learn with nothing new changes nothing" holds only in a synthetic test without E21 registered. The `d` a value was learned with is not in its provenance (`reads` covers read values, not weights), so a changed `d` stales nothing.

**K2. The declared drift default is not neutral in effect.** `d` 0.5 ± 0.25 gives a walk variance of 0.25·τ_S² per session driven. AI drivers drive every session, so a value learned 4 sessions ago carries a whole extra session level and one learned 20 sessions ago about ±2.2 τ_S. Until E21 has learned, this default decides how much history counts in learning and how wide every run snapshot is.

**K3. Learning reads upstream at `v`, refinement at `θ_s`.** M7a: `read` = this run's values of earlier estimators (the learned `v`). M8: observing basis session `b` reads the upstream `bySession[b]`, the live session reads upstream `live`. In learning, each session's observation of a downstream value therefore carries the upstream value's session level (the car's `u_c,s` in each driver's per-session offset), and the downstream `τ_S` is learned with it inside. Refinement then applies the upstream `θ_s` explicitly and widens by the inflated downstream `τ_S`: the upstream session swing is counted twice in spreads of sums such as `C̃_c + p̃_d`.

**K4. Level zero points appear only for the car block.** Math §3.1: driver levels sum to 0 over a team's drivers per session, and driver wear levels over the session's drivers per compound. Revision 2 pins only "car levels sum to 0 per session in observe's covariance" (E7). E11 and E12 have no such rule or test, so a car's session level can land in both drivers' levels.

**K5. `bySession[b]` uses `y_b` twice.** "`bySession[b]`: the round value, widened by `τ_S²`, updated by `y_b` alone." The round value already contains `y_b`. A downstream estimator observing basis session `b` reads an upstream `θ_b` pulled twice toward `y_b` and with too small a spread.

**K6. Delta-method totals ignore covariances between read values.** `deltaSpreads(…, readsTotal: (ref) => number)` takes one variance per `ValueRef`.
- Block reads lose their covariance: E8 fixes every car's `car-pace.offset`; under `Σ C_c = 0` their sum has almost no variance, the diagonal sum a large one.
- Shared upstream paths count twice: E11 reads `rating-slope.*` and `car-pace.offset`, and `car-pace` itself read `rating-slope`. The slope's uncertainty enters through the car's total and directly, as if independent.
- "Exact for read-linear models" does not hold for E2 (σ_stop sets the robust cutoff), the pooled τ, or E17's logistic.

Totals are saved in profile files and are what `coverage80` judges. M7a's test plants one linear slope among 30 independent reads.

**K7. M8's sensitivities mix derivatives with respect to different quantities.** An observation's sensitivities are to the reads' session values (`bySession`, `live`); the prior's are the snapshot value's, to the reads' learned `v`. Both are summed under one `ValueRef`. C7 applies the sum to `draw_j − v̂_j` of the live values.

**K8. The wetness measurement depends on a filter knob.** E13, E19 and E20 measure through C8's `wetnessHistory`, which is to equal live track-wetness, a random-walk Kalman filter whose `processNoiseMs` is config. The learned wetting and drying rates then depend on that knob and on the filter's lag on a rise: not an isolating measurement.

### F. Bridge and data

**F1. The start snapshot's wait is unbounded; contract change 5 states "a few seconds".** `needsOf` includes, for every learned value, the sessions after its newest learned session (age in sessions driven). AI drivers drive every session, so after any change in the rules version's walk this is nearly every session stored since the last learn, across all tracks. They rebuild one at a time, each a whole-recording replay. Meanwhile `view.profiles` is `notApplicable`, and `ensureFor` waits too. In Plan 3 every consumer on profiles is unknown for that time, possibly a whole race. The contract change is approved on its §3 cost statement.

**F2. Check-data rebuilds act on the user's real recordings.** Stored rows hold the absolute `pwrec_path` (`apps/bridge/src/storage/db.ts:36`); S1 copies the database and `profiles/`, not the recordings. Every rebuild in the check data replays the user's real recordings, and whatever sidecar a rebuild writes lands beside them. M5 does not say whether the declared-defaults snapshot of a recording without a snapshot sidecar is written; if it is, the user's own bridge reads it later as the recording's snapshot.

**F3. A recording without a snapshot sidecar enters at record 0, before its slots are known.** The declared-defaults snapshot carries a start association, which needs the slots (M6's `startAssociation`).

**F4. W1's scope cannot add a fact list.** A `weather` list touches the log's `Lists` type and the projection (`packages/engine/src/log/types.ts`, the projection module), storage's reader and writer, and the change tags (C40): engine core and storage, supervisor-owned (C78), the engine part inside the rules version's walk. P0's single commit covers the domain only. S1's order (after P0 and W1) waits on these.

### G. Speed

**G1. The refine budget leaves out the basis.** Revision 2 merges the round part into the one estimator calculator, cadence `[...live, 'decisions']`, so `round` and `bySession` (an `observe` over each basis session) are recomputed on every live pass. A quick unit keeps nothing between passes (C31). The ≤ 2 ms budget is set at lap 70 of the long-race builder with no basis sessions; two or three full basis sessions are not in it.

**G2. A check run has no budget.** `heldOut` now reruns the whole upstream chain on every training fold. Leave-round-out has a fold per round, and rounds of one are rounds. A downstream check (E10, E19: every pace estimator upstream) reruns nearly every estimator per fold, E4's and E8's 121 × 121 τ grids included. These runs are serial, at merge, on the chain's merge path.

## Resolution of the review of revision 2 (Plan 2 revision 3, 2026-11-22)

Three structural causes:
- drift was a profile-wide number learned by a separate estimator, outside the values' own variance models (K1, K2);
- learning and refinement each had their own idea of an upstream value in a session (K3, K5, K7);
- uncertainty moved as independent totals instead of through the chain (K6).

Revision 3 gives each a single definition: drift inside each value's estimator beside its τ; `sessionValue` (M8) used by learning, the check, refinement and the Monte Carlo; `chainCovariance` (M7a) for every total.

| Finding | Fix (plan section) |
|---|---|
| K1 | decision 1: drift per entry kind (`<key>.drift.ai|.human`), learned inside each value's own estimator with τ_S by marginal likelihood (2-D grid); no separate drift estimator, nothing set from outside the run; test "a second learn with nothing new changes nothing, drift and τ included" (M7a) |
| K2 | drift's declared default is 0 with a wide prior: it widens nothing until learned |
| K3 | `sessionValue` is the one meaning of a value in a session; M7a's chain reads upstream `bySession[i]` exactly as refinement does; test "a planted car session level never shows in the drivers' τ_S" |
| K4 | `levelZero` per entry (P0: `teams`, `teamDrivers`, `sessionDriversPerCompound`), honoured in `observe`'s block covariance, checked by `checkEstimator`; E11 and E12 tests (Review focus 5) |
| K5 | `bySession[b]` = leave-b-out μ widened by τ_S, then y_b; M8 test pins it |
| K6 | `chainCovariance` (A Aᵀ, A = (I − S)⁻¹ diag(own), blocks inside) gives every total; non-linear estimators (`nonLinearReads`: E2, E5, E17) take their total from 32 refits with reads drawn jointly; tests: Σ C_c variance ~0, a shared slope counts once, refit coverage 80 % |
| K7 | sensitivities have one meaning per layer: learned values to learned reads; observations to the reads' session values. C7 draws the two layers in order; refined live values carry no sensitivities |
| K8 | decision 6: wetness measured raw (`wetnessObservations`: the field's per-lap slick loss against the dry prediction, the definition of w); E20 fits the dynamics by likelihood on those; the Kalman stays the live smoother only |
| F1 | contract change 5 revision 2: C61 rebuilds from bridge start, newest first, a waited-for session first; the cost is stated without a time bound; R0 narrows the rules version to the log path's actual imports; drift default 0 |
| F2 | S1 copies the recordings (hard links) and relocates paths; replays, rebuilds and checks write nothing beside a recording (Global constraints, M5 tests) |
| F3 | a recording without a snapshot sidecar enters like live, at the record its slots are known; its association = its own correction, else ids with humans null |
| F4 | P0 makes the `weather` list (log types, projection, change tag, storage); W1 only the recorder |
| G1 | round and refined calculators per estimator; the round part runs only on decisions; budgets include three full basis sessions |
| G2 | per fold only `estimate` reruns (statistics cached, folds by `subtract`), upstream shared per round; budget for a downstream check (10 min on the check data, 20 s synthetic) |

## Review of revision 3 (2026-11-22)

Revision 3 (`4ba5cb8a`), with contract change 5 as applied (`4571857f`) and Task R1. The resolution closes K1–K8, F1–F4, G1, G2 as far as their own text goes. New findings only; no fixes.

**V1. Level zero points include humans, so a person's laps move AI values.** `driver-pace.offset` gets `levelZero: teamDrivers` (Σ over a team's drivers in the session), `wear-factors.driver` gets `sessionDriversPerCompound`. In the usual team of one human and one AI driver, the human's session level is then minus the AI teammate's: a person's bad day raises the AI driver's session value, and the person's wear moves every AI driver's wear level. This breaks the AI-then-human cut (design §9, "a person's laps never move an AI value"). E11's handover test concerns one slot, and Review focus 5 a shared bad day, so neither covers it.

**V2. Round calculators miss the start snapshot, and run on every decision.**
- They run only on the `decisions` change tag. The start snapshot enters at `startAt` by `SchedulerInput.profiles`, not by a decision, so a round calculator that ran before it keeps its `notApplicable` output until some decision arrives. The refined values then rest on no round for the session.
- `decisions` changes on every decision, plan decisions included (plan slot and active slot during a race). Each one reruns every round calculator: about 40 estimators × up to 150 ms (the budget) on the frame thread.

**V3. Pace estimators have no dry-lap rule, and adding one would close a cycle.** M3's `cleanLap` (valid, not in- or out-lap, not neutralised, known compound) does not exclude wet laps, and no E3–E11 row does either. Stored wet sessions therefore teach `T`, car and driver offsets with wet laps on slicks counted as dry. Excluding them needs `w`, but `wetnessObservations` measures `w` against the dry prediction of those same pace estimators (E20 reads "every pace estimator").

**V4. The drift interface does not fit the estimators.**
- A drift likelihood needs every session's age. `estimate` gets one combined statistic and `EstimatorCtx.session` gives one session's age. `measure` may not read the age, so the combined statistic does not carry ages either. The ages also change with every new session, so they cannot live in the cached statistic.
- A random walk correlates sessions by their age gap. The likelihood is then not a sum over sessions, which is what `combine` and `subtract` assume.
- `levels.drift` goes on every driver entry with a session level, including `pit-stop.stopMs` (robust), `imperfection.*` (robust block) and `incident-rates.bigMistakeSize` (robust). The rule says "M2 `pooled` with the 2-D grid", and those estimators are not pooled.
- The 2-D (τ_S × drift) grid helper has no owner, and about eight parallel estimator tasks need it (C81).

**V5. Once drift is learned, the snapshot's wait is unbounded again.** `needsOf` takes the sessions after each learned value "whose entry has a drift > 0". Drift's declared default is 0, but a grid posterior's median is never exactly 0 ("near 0"). After the first learn, every driver entry has drift > 0, so the snapshot needs every session since each AI driver's newest learned session. Contract change 5 §3 names default 0 as one of the two things that keep the wait rare.

**V6. C61 as applied starts a full reprocess at every bridge start after a log-path change, and keeps it running during live sessions.** It works through every stale session from bridge start, one whole-recording replay at a time, while a live session and its jobs run (8–16 worker threads, memory: limit parallel compute). It has no pause or limit for a running session. `pitwall dev` restarts the bridge on every source change (`apps/bridge/src/cli/commands/dev.ts`), so every engine edit starts the queue again.

**V7. Main is out of contract until R1 reaches main.** C61's new text is applied on main (`4571857f`), but R1, the code that follows it, runs on `race-model/integ`, which merges to main only after Plan 3. Until then main's `rebuild-service.ts` and `serve.ts:223` violate C61, and C0 ("existing code adapted; only then further code") binds every task on main.

**V8. Which spread `sessionValue`'s prior uses is not stated.**
- Its "prior v̂, variance σ_v² + τ_W²" can mean the value's `own` spread or its `total` (from the chain).
- C7's test "the two layers together reproduce M8's live predictive spread (5 %)" holds only if M8 uses `total`. The learning chain (M7a) calls the same function in the middle of a run, where `total` (from `chainCovariance` over the whole chain) is not yet known.
- For the `nonLinearReads` estimators (E2, E5, E17) the total comes from refits. A downstream value's covariance through `chainCovariance` still uses their first-order `own` and sensitivities.

**V9. Showing `chainCovariance` in the panel breaks C65 and C69, or C43.** It is "also used by M9 (display)". A widget may import only kit, theme, emphasis and its own folder (C69) and computes nothing (C65). The garage panel works with no session running, where no calculator exists. The total would then be computed by the bridge, which makes no judgement (C43).

**V10. The checks add up to many hours on the merge path.** Each check is budgeted at ≤ 10 min, run twice (plain and from-neutral) per estimator id. There are about 40 ids, run one at a time, at merge, in chain order. No budget covers the total.

**V11. The hard-linked recordings are not a copy.** `cp -al` shares inodes. A recording the user's bridge appends to (C59: a restarted run continues its session's recording) changes in the check data too. `cp -al` also needs the ledger and `~/.local/share/pitwall` on one filesystem.

**V12. `liveStatistic` reads a unit not in its reads.** E16 and E18 take their live statistic from `mistakes`' output. M8's `refinedId` reads only `roundId(e)` and the refined calculators of `e.reads`, so the guarded view (C41) throws on `mistakes`.

## Resolution of the review of revision 3 (Plan 2 revision 4, 2026-11-22)

| Finding | Fix (plan section) |
|---|---|
| V1 | decision 9: level zero points over the AI drivers (`teamAiDrivers`, `sessionAiDriversPerCompound`); a person's level is measured afterwards with the AI values fixed; tests in E11 and E12, Review focus 5 |
| V2 | the scheduler's derived triggers `basis` and `profiles` (M8, delegated `scheduler.ts`): round calculators rerun when the start snapshot enters, on snapshotChosen, association and basisChosen, never on a plan decision |
| V3 | decision 8: pace, wear and fuel learn only from `dryLap` laps, judged by the game's weather facts (no rain so far in the session, slicks); no estimator reads a wetness estimate for it; E19 and E20 read dry-learned pace, so no cycle |
| V4 | decision 1 narrowed: drift only on the six pooled driver entries; the pooled statistic is the per-session list (combine and subtract exact); ages only at `estimate` through `ctx.ages`; Kalman marginal likelihood on the (τ_S, drift) grid in the new shared task M2b, built before those estimators |
| V5 | stated honestly in M5 and contract change 5 §3 (correction): after learning the bound is the sessions since each drifting profile's last learning; they are current already when the bridge idled (contract change 6) |
| V6 | contract change 6 (draft): background rebuilds only while no session is served; waited-for sessions any time; R1 builds `setServing` |
| V7 | decision 10: R1 runs on main, merges to main, reaches integ by `git merge main` |
| V8 | one method (decision 3): every value held conditionally (own + secant sensitivities, linear or not); `sessionValue` uses `own`; every total is a diagonal of M2b's two-layer `chainCovariance`; no refits, `rubin` deleted |
| V9 | the bridge widens only a value's own walk (own² and total² + drift²·age); joint covariances only in analysis code (M8, C7); the panel shows stored spreads |
| V10 | the data checks are batched measurements (`check --all`, one chain run per fold, ≤ 20 min, after every third merge and at H3), not merge gates; the gate stays `checkEstimator` and `pnpm check` |
| V11 | `cp --reflink=always` on the one btrfs volume: a true copy-on-write copy |
| V12 | `liveFrom: { unit, statistic }`: the unit is a declared read of the refined calculator (C41) |

## Review of revision 4 (2026-11-22)

Revision 4 (`52aa527a`) and contract change 6 (draft). The resolution closes V1–V12 as far as their own text goes; the scheduler's derived triggers have precedent (`leaderLap`, `sessionSettings`, `packages/engine/src/calc/scheduler.ts:146–152`). New findings only; no fixes.

**Y1. `dryLap` reads a forecast's chance as rain.** Decision 8: a lap is dry only if every weather record so far has a code below light rain **and rain 0 %**. `WeatherRecord.rainPct` is "the nearest forecast sample's", the game's `m_rainPercentage` of a `WeatherForecastSample`: a chance of rain in a forecast slot, not rain that fell. A dry session whose forecast ever shows a chance above 0 % teaches no pace, wear or fuel from that record on, for the rest of the session.

**Y2. `dryLap`'s "on slicks" removes every inter and wet tyre's data, and all of E13's.** E3–E14 count only `dryLap` laps, and a dry lap must be on slicks. So:
- `tyre:7` and `tyre:8` never teach their fresh offset (E3), warm-up (E10), wear factor or track corrections (E12);
- E13's drying wear ("drying laps") and inter carcass heat are wet or inter laps by definition, so they get no data at all.

E13's row still names those measurements.

**Y3. With one AI driver in a team, that driver's whole session swing goes to the car.** `teamAiDrivers` sums a team's AI drivers' session levels to 0. In a team of one human and one AI driver (the user's own team, usually) that forces the AI driver's level to 0, so the car's session level takes the AI driver's whole swing (≈ 0.37 % against the car's ≈ 0.16 %, math §3.1).
- The human's prediction uses that car value, so the AI teammate's form on the day moves the human's predicted pace.
- The car τ_S learned across such teams carries the driver swing.

**Y4. M2b's grid is 2-D, but it estimates three hyperparameters.** `pooledDrift.estimate` returns `tauSession`, `tauRound` and `drift` posteriors from "a 2-D grid of (τ_S, drift), 121 × 121". A third axis at 121 points is about 1.8 million points, each a Kalman pass over the sessions, against the budget of ≤ 50 ms per estimate over 40 sessions.

**Y5. R1 on main brings background rebuilds without the data lock.** R1 merges to main: main's idle bridge then rebuilds every stale session in the background. M12's data lock (`holdBridgeLock`, refusal beside a bridge) lives only on `race-model/integ`. On main, `pitwall reprocess`, `score` and the research scripts that rebuild open their own rebuild service on the same database beside it. That makes two rebuild services, against C61's "one rebuild service": the handoff's Q6, reopened on main.

**Y6. A rebuild already running when a session starts keeps running.** `setServing(true)` pauses the queue, but the replay in flight (a whole recording) continues. The snapshot's prioritised needs wait behind it.

**Y7. It is not stated whether one-profile learning relearns population τ and drift.** The six drifting entries' `drift.ai` and `drift.human` and every τ are population entries, estimated jointly across all profiles' session sequences. "One-profile learning holds the others at their saved values" does not say whether learning one AI driver or one person re-estimates them.

## Resolution of the review of revision 4 (Plan 2 revision 5, 2026-11-23)

The root of Y3 (and of V1 and K4 before it): levels were given hard zero points like values, so a sum over one or two members fixed one member's swing. Levels are random effects, centred by their priors; revision 5 models them so.

| Finding | Fix (plan section) |
|---|---|
| Y1 | `WeatherRecord` holds the Session packet's current `m_weather`, no forecast field; `dryLap` reads only it (decision 8, P0) |
| Y2 | dry = no rain so far, on any tyre (inters and wets on a dry track teach their offset, warm-up, wear); E13, E19, E20 learn from the non-dry laps with `w` from `wetnessObservations` (decision 8) |
| Y3 | decision 9: levels are nested random effects (`levelsWithin`), no hard level zero points; a container's observation carries its members' τ²/n; one AI driver at +x moves the car by τ_c²/(τ_c² + τ_d² + m²)·x (E11, M8 tests); values keep their zero points |
| Y4 | M2b's grid is 3-D (τ_S, τ_W, drift), 41 per axis, likelihood summed over the kind's profiles; budget 1.5 s per estimator over 20 profiles × 40 sessions |
| Y5 | R1 carries the data lock into the rebuild service itself: any other process's rebuild service beside a running bridge rebuilds nothing; reprocess and score exit 2 (on main with R1) |
| Y6 | R1: serving starts → the background rebuild in flight is cancelled, its staged copy discarded; waited-for sessions start at once |
| Y7 | M7a: one-profile learning holds every population entry (τs, drift, family values, slopes) at its saved value (`pooledDrift`'s `hold`); populations relearn only when learned themselves or in fit-everything |

## Review of revision 5 (2026-11-23)

Revision 5 (`21fc3ed8`). The resolution closes Y1–Y7 as far as their own text goes. New findings only; no fixes.

**Z1. Two of the three nestings run against the chain.** A container's observation carries its members' `τ_member²/n` (decision 9), so the container's estimator needs the members' session τ.
- `driver-pace.offset` sits within `car-pace.offset`. E7 (car) is upstream of E11 (driver), since E11 reads `car-pace.offset`, so E7 needs `driver-pace.offset.tauSession.ai`, a value E11 learns.
- `wear-factors.driver` sits within `wear-factors.trackCorrection`. The correction's estimator is upstream of the driver estimator, which reads it.

Only `car-pace.offset` within `session-levels.base` runs with the chain (E8 reads E7). τ comes through `view.profiles` or `held`, not through `reads`, so neither `chainOrder` nor the guarded view (C41) sees it. In one learn, E7 uses the member τ saved by the previous learn, and E11 then relearns that τ. The next learn with nothing new therefore changes the car values: M7a's "a second learn with nothing new changes nothing" fails the way K1 did. Live, the car's refinement uses the snapshot's τ_d, which is consistent but rests on the previous learn.

**Z2. Held population τs and drift are not in a value's provenance.** One-profile learning holds every population entry at its saved value (`pooledDrift`'s `hold`, Y7), and a profile's value is estimated given those. They are not recorded in `ValueSource.reads` (read values of upstream estimators only) or anywhere else. Relearning the population profile changes the τ and drift every member value was estimated with, and flags none of them stale (design §9.3: "a value it was learned against changed").

**Z3. Dry is judged by the weather code alone.** A lap is dry while `m_weather` has stayed below light rain in every record so far, on any tyre. Nothing checks the track itself: a session that starts on a wet track under `overcast` (after rain in an earlier session, if the game carries water over) counts as dry from its first lap. The field running on inters is not evidence either way, because tyres no longer count. The plan cites no recording that shows a session cannot start wet.

**Z4. Inter and wet tyre values are learned on a dry track and applied on a wet one.** E12 learns `tyre:7` and `tyre:8` wear factors and their track corrections from dry laps only, so from inters and wets on a dry track, where they wear and overheat fastest. E10 does the same for their warm-up. E13's inter carcass heat term learns only from not-dry laps, so the dry-track overheating it exists for never enters it. In a wet race the model applies the dry-track factors.

**Z5. A second bridge on one data dir is not specified.** `serve.ts` takes the lock at start, and a rebuild service in a process without the lock beside a live holder rebuilds nothing, waited-for sessions included. The plan does not say what a second bridge does at start: the desktop bridge and a `pitwall replay` in a terminal, or `pitwall dev`'s new child while the old one is still exiting. If it starts without the lock, it can never rebuild, so its snapshot's needs and its basis wait forever (C61: does without). On main, `reprocess` and `score` exit 2 whenever the desktop bridge is open, a change to today's workflow.

**Z6. The newest stale session can starve.** Serving cancels the background rebuild in flight and discards its staged copy. Newest first, the same long recording heads the queue after every cancellation. With sessions started and stopped often (`pitwall dev` restarts, short test sessions), the head restarts from zero each time and may never finish, and nothing behind it runs.

## Resolution of the review of revision 5 (Plan 2 revision 6, 2026-11-23)

Root of Z1: a nesting's τs and drift are one variance model and were split across the container's and the members' estimators, against the chain. They are now their own block, learned before every value that uses them.

| Finding | Fix (plan section) |
|---|---|
| Z1 | decision 9 "variance components before values": level-components blocks E21 `pace-levels.components` (car and driver session and round τs, driver drift) and E22 `wear-levels.components`, from the AI drivers' field-relative session deviations with each driver's value integrated out, upstream of E5, E7, E11 and of the wear corrections and driver factor; nested entries name the block's keys in `levelKeys` and read it in `reads` (C41); M2b's `nestedLevels` |
| Z2 | provenance records every value an estimate used (reads, parents, level τs, drift, held population values), by `ValueRef` and fingerprint; relearning a population flags its members' values stale (decision 3, P0, M7a, M7) |
| Z3 | decision 8: a dry lap also needs no AI-driven car on an inter or wet tyre: the game's AI picks tyres by its own track water; test "a session starting under overcast with the AI field on inters is not dry" |
| Z4 | decision 8: each tyre is learned in its regime: slicks on dry laps; inters and wets (warm-up, wear, corrections, carcass heat) on `observedWetLap` laps where `w` is observed; a human's inter lap on a dry track teaches nothing |
| Z5 | decision 11 and R1: one bridge per data dir (generalising today's `drivers/.lock` refusal, with a wait for `pitwall dev`'s exiting child); diagnostic CLIs and scripts beside a bridge are clients of its one rebuild service (`rebuild.request`), so nothing in today's workflow refuses |
| Z6 | R1: serving never cancels a background rebuild in flight; only a waited-for request pre-empts it, which puts it back at the front; no restart loop starves the head |
| (Y4, revisited) | hyperparameter fits with ≥ 2 dimensions use the penalised marginal likelihood (design §6's Chung-type alternative to the grid), Hessian spreads; one dimension keeps the grid |

## Review of revision 7 (2026-11-23)

Three independent reviews of revision 7 (`e011e330`): against the math spec, against the design, decisions R15–R43, contract changes 5 and 7 and the contract, and against Plan 1's code on integ `f3de214a`. The supervisor checked the main claims (B1, B2, C3). Small items are left to the workers.

**What holds:**
- Every interface the plan consumes exists on integ, and the rework table is accurate. The table misses only `drift: 0` at `store.ts:39`.
- Every entry's kind matches math §3.2.
- These are faithful to the spec: the two-layer Monte Carlo (R39), the age weights (§9.6, R26), the dry-lap rule (§7.5), the stop classes and the double-stack wait (R41), start association by naming (contract change 7), priors equal to parents, and one feed per session (R29).
- Schema 8 is already built on integ; P0 needs no bump.

### A. Spec questions for the user

**A1. An observation cannot subtract values learned later in the chain.**
- E8 (`E`) and E11 (driver levels) cannot read `driver-pace.race-mode` (E9), because E9 reads both. Nor can they read warm-up (E10).
- In a race, `E` therefore absorbs the field's mean race mode, and each `u_d,s` absorbs `m_d − mean(m)`. C1's `lapFormulaMs` then adds `raceMode` again: a bias of about 1–2 % of a lap on every race-lap forecast.
- E11's human stage cannot read `δ_diff` (E8 reads E11), so a person's pace against an AI field at D 65 absorbs the lobby difficulty.
- `statePartMs` includes `warmupMs`, but E7 and E11 do not read `tyre-warmup`.
- The spec does not say how the population's race mode is kept apart from `E` and `T` when races enter E8's round levels.

**A2. R35's start spread is one value's total, not the term's.**
- `sessionValue(learned: ProfileValue, …)` takes `driver-pace.offset`'s own total.
- Math §3.2 R35 says the start "carries every kind-2 value inside the term (… the car offset, race mode, the difficulty and rating terms)", with My Team's drivers on their first laps as its example.
- A person learned on another car has no sensitivity to `C_41`, so the term starts narrow and the first laps barely move it.
- The only R35 test uses lane loss, a term with a single value.

**A3. What the field reference subtracts.**
- `statePartMs` excludes the car, driver and difficulty terms by definition (L1).
- R40's "with about 19 of them their own levels average out" implies the other cars' learned car, driver and difficulty terms are removed, so that only their levels remain.
- Taken literally, every slow human in the lobby shifts every AI level by about `p_h/19`, AI references mixed with human laps carry `δ_diff·(D − 90)` per human share, and `C_c` is scaled by about 10/9.
- Open: does the AI stage's reference use AI-driven laps only (§9.4)?

**A4. Basis association by seat (M8, line 346) is a rule the plan made.**
- A basis slot's roles get the profiles the *current* association gives the same `carKey`.
- If another AI driver or another person drove that seat in practice, their day goes into this role's round level (R17: "a driver role's day is that role's").
- Related: line 310 makes evolution linear in the field's mean completed laps; the spec says only "evolution by session progress".

### B. Blockers

**B1. M8's `basis` and `profiles` triggers never fire as written.**
- `scheduler.ts:369` runs a calculator only when it is due and `isAffected` (`:203–209`): a read tag changed, or a dependency ran.
- Adding the triggers to `hasChange` only, as `leaderLap` is, leaves the round calculator skipped when the snapshot enters at `startAt`.
- Fix: the derived triggers count in `isAffected` too. Delegate `calc/types.ts` (the `ChangeTrigger` union) together with `scheduler.ts`.

**B2. `view.basis` cannot produce a `SessionSlice`.**
- `StoredSession` (`engine/src/state/basis-context.ts:5`) holds only the uid, weekend id, player car, car keys and the projection.
- It has no kind, no `startedAt`, no settings (lobby difficulty, equal cars, total laps) and no AI driver ids.
- So `basisSlices` cannot be built, and E8, E10 and E11 cannot be refined in a run. Live state has no `weekendId` either.
- Fix: P0 extends this supervisor-owned type and the bridge's loader (C78).

**B3. Kind-1 entries of the robust and logistic families have no τ mechanism.**
- Affected: `pit-stop.stopMs`, `pit-loss.laneMs.*`, `incident-rates.bigMistakeSize`, `imperfection.scale` (robust); `race-interaction.passDifficulty` (logistic).
- M2b gives levels only to pooled, linear and rate. No logistic family exists on integ, and line 483 does not list one.
- Design §6: "each levelled value is estimated by the pooled-sessions family: per session its own estimate ± its within-session SE, then the value and its τ".
- Fix: each of these is its family per session, then pooled (t, two τs). Add the logistic family to M2b, or name its owner.

**B4. In-bridge learning skips stale sessions instead of waiting.**
- M7 reads only through `readStoredSlices`, which skips `'stale'` sessions and rebuilds nothing while `bridgeHolds`, and inside the bridge the lock is always held.
- After any change to the log path, a learn fits few or no sessions, and `ProfilesPreview.skipped` has no `'stale'` reason. C61: "every other reader waits at its first read".
- The CLI `profiles learn` saving beside a running bridge writes the store behind the bridge, so the `snapshotChosen` of C62a never fires.
- Fix: M7 requests rebuilds of the chosen stale sessions and waits, with progress shown. Give `readStoredSlices` a wait mode. The CLI learn refuses to save while `bridgeHolds`.

**B5. No task owns the exports from `@pitwall/analysis`.**
- `packages/analysis/src/index.ts` (supervisor's) exports neither `shared/estimation`, nor `isDriven`, `cleanLap` or `stopCondition`, nor anything of `refine`, `closure`, `field-reference` or `lap-formula`.
- Every E task's `register.ts`, M7a and X1's CLI need them.
- Fix: mark them delegated in M2b, L1, M8 and X1.

**B6. `profiles.preview` is `| null`, but `TopicValue` is `NonNullable`** (`contracts/src/topics.ts:29`). P0 settles it. The `UiAction` change also needs a `CONTRACT_VERSION` bump.

### C. Costly mistakes and contradictions

**C1. M5 writes game-version stale flags at session start** (line 428), which contradicts M7 (line 541: the newest stored session's version).
- By line 427, writing a flag is a store change, which appends a snapshot and commits `snapshotChosen` in every session.
- In a replay or rebuild it would change the user's profiles (C38).
- Fix: keep only M7's rule. M5 only resolves; replays and rebuilds never call `ensureFor` and never write the store.

**C2. Old recordings take their start association from the correction file** (line 426).
- A correction is not a sidecar, so correcting a session changes its replay output (C38).
- Fix: ids with human roles null. The final association is used only in M10, M12/M7a and M7.

**C3. The rules version.**
- `decision-sidecars.ts`, `contracts/ui/{types,decode}.ts` and `bridge/src/log.ts` are entries of the walk (`rules-version.ts:17–18`).
- M5 and M6 each edit them after S1, which costs another full reprocess of the check data, against line 42 and R27.
- R0 leaves `profiles.ts` and `forecast.ts` in the closure (`records.ts` imports them; `forecast.ts` reaches `analyses/*`), so later type edits, C7 and Plan 3 rebuild everything.
- Fix:
  - move `decodeGivenDecision`'s `snapshotChosen` and `association` cases and `RecordedDecision.seat|committedAt` into P0;
  - move `Policy`, `ProfileId`, `ProfileRole` and `SessionRef` into leaf files;
  - add R0 tests for `profiles.ts` and `forecast.ts`.

**C4. W1 (not verified on recordings).** If a race's first frame lies in formation and the weather never changes, C29 hides its only weather record. `dryLap` is then false all race, and the race teaches no slick value. Fix: W1 also appends a record at the first frame after the formation span closes. Check with `scan-situations`.

**C5. L1: "unknown damage → not routine"** drops every rival stop in realism sessions, because `realism.ts:35` hides bodywork. E1 and E2 lose most of their data. Fix: realism-hidden damage counts as routine, or repairs are taken from damage-change events.

**C6. `saveRun` with temp files and renames** is not all-or-none on a crash between renames (R33). Fix: stage the run in a directory or journal, commit it with one rename, and recover at bridge start. Test with a crash injected between renames.

**C7. The statistics cache key misses the association** (M7a, line 385). After a correction, learning reuses statistics cut along the old association. Fix: add the final association's fingerprint to the key.

**C8. C7 leaves population values out of the draw** (line 565: "the profiles the roles name").
- β (`rating-slope.*`) and `δ_diff` are not drawn, and their sensitivities drop out, so layer 1 is too narrow. M8's `chainCovariance` total has the same issue.
- Fix: include every population value any included value reads.

**C9. E9 needs `levelReads: ['driver-pace.offset']`** for the round levels it trends, against line 167 ("only `tyre-warmup`'s estimators declare one"). Without it E9 has to compute driver levels a second time (design §8: one estimator).

**C10. M5 has no rule for a late feed or a restart.**
- C76: a feed joining later is handed the newest run snapshot.
- C59: a continued recording reuses its sidecar's `start` and `startAt` and never writes a new one.

**C11. The fingerprint staleness check (M7, line 541) has no trigger.** A worker may re-measure, and so rebuild, everything at bridge start. Fix: compute the flags only at a learn or preview, or when a session's rebuild completes, and only for current sessions.

### D. Order and process

**D1. S2 blocks the whole pace chain** (E3 → E10, then C1 and C7), but line 217 says "nothing else waits for S2". If S2 fails, E4's block changes, and with it the reads of E5–E10. Say so; E5–E10's test phases may run, their implement phases wait.

**D2. Estimator test phases start "after P0"** (lines 49, 590), but they need M8's `checkEstimator` properties and L1's helpers, and the Wave 1 heading says "after P0, L1 and M8". Start them after M8 and L1.

**D3. Parallel edits of the same files** (C81).
- M5 and M6 both edit `pipeline/{feed-pipeline,decision-sidecars}.ts` and `test/helpers/not-yet-bound.ts`.
- M6 and M12 both edit `profiles/check/`.
- Fix: sequence M6 → M5, or split them by file.

**D4. S1.** `reprocess` reads `<data dir>/recordings/*.pwrec` by listing the folder (`rebuild-database.ts:16,115`), not through `pwrec_path`. The copied recordings must sit flat there.

**D5. Smaller questions:**
- M12's lock makes a second bridge on the same data dir refuse to start. That goes beyond Q6 b and is close to revision 6's Z5.
- P0 step 7 (the whole catalogue in every unit's `entries.ts`, done by the supervisor in one phase): is it C81 contract work, or a task that needs both phases (C82)?
- C2 needs C1's `outLapRemainderMs`, so its implement phase runs after C1.
- `refinedId` must declare `decisions` (C39).
- C7's scope must name `race-forecast/`.

### The user's answers to A1–A4 (2026-11-23)

- **A1: subtract every learned value.**
  - An observation may subtract any learned value, including those of estimators later in the chain. In a run they come from the snapshot (no calculator cycle: learned values are not calculator outputs); in learning, from the earlier stage.
  - In learning, `E` and the driver levels learn from push sessions only, so race mode does not enter them.
  - The whole human stage runs after the whole AI chain, so it reads the difficulty slope.
  - Driver levels and the field reference skip warm-up windows, as `E` does.
  - Only `levelReads` (session values) stay strictly one-way.
- **A2: the start spread is the whole term's.**
  - A term's start variance is the variance of the sum of its kind-1 value and every kind-2 value in it for this car and session: the car driven now, race mode only in a race, the difficulty and rating terms. It comes from `chainCovariance` over those refs and is then widened by the round and session spread.
  - P0: kind-2 entries gain `in: <kind-1 key>` (from math §3.2).
  - M8: `termVariance(term, car, session)`, with coefficients from L1's lap formula.
  - Tests: a person changes team (My Team, car 41), and the race-mode start.
  - C7's layer 1 draws the same members.
- **A3: the full prediction, AI-only in the AI stage.**
  - Each other car's lap in the field reference is its residual against its full learned prediction (state part, car, driver, difficulty, race mode), so only their levels remain.
  - In learning's AI stage the reference uses AI-driven laps only; in the human stage and in a run, every car's laps.
  - L1 adds a full-prediction residual beside `statePartMs`.
- **A4: same seat and same profile.**
  - A basis session's frames count for a role only where that basis session's own final association names the profile this role has now, frame by frame through `roleFramesOf`; every other frame is left out.
  - Car and field terms still match by seat.
  - This needs each basis session's final association in `view.basis` (with B2's extension of `StoredSession`).

## Review of revision 8 (2026-11-23)

Three independent reviews of revision 8 (`304cd571`): against the math spec and R44–R47; against the design, the decisions, contract changes 5, 7 and 8 and the contract; against Plan 1's code on integ `f3de214a`, with the rules-version walk run read-only (208 files). The supervisor checked F1, F3, F4 and F7.

**Revision 7's findings:** most are fixed. Not, or not fully:
- C3: R0's leaf list is short (G1).
- B2: the loader is in no task's scope (H1).
- B5: X1's and C2's exports (H6).
- C6: `saveRun` (G4).
- C11: the trigger now fires snapshots mid-session (G3).
- The D5 lock (H7).
- A4's side note on evolution (Q2).

Contract change 8 is consistent with C38, C59, C61 and C62c, but not with C62d (Q1).

### F. Model (against the math spec)

**F1. Race mode's absolute level is never identified** (E9, line 536).
- Problem:
  - with `T`, `W`, `E` and every `u_d` push-only (R44), race mode must be learned against the round's absolute push prediction;
  - "race against push pace", following the generic rule of line 510 (`fieldReference`), learns only `m_d − mean(m)`;
  - in a run, E8 and E11 then subtract a race mode of mean about 0, and `E_race` (prior ± 0.44 %) has to absorb about +3.6 %. That is A1's bias again.
- Fix:
  - E9 observes race laps outside warm-up windows against the absolute push prediction, with the round levels from the push sessions' `bySession` (`levelReads` gains `session-levels.levels`);
  - never against `fieldReference`;
  - recovery test: a planted population race mode of +2 %.

**F2. Level units.** P0's `levelUnit` (`pctLap` for `session-levels.base`, whose value is in ms; logs for wear, fuel and rates) never reaches M8's `sessionValue` or `termVariance`. Implemented literally, ms values are widened by τ = 0.0044 (so `E` never moves). Fix: M8 updates on the level's scale; one test per unit.

**F3. Inter and wet values are learned against R31.**
- What learns: E12's `track-correction-<id>` covers 7 and 8; `wear-factors.tyre` and `tyre-warmup.*` exist on `tyre:7|8`; M7a filters only slick values by `dryLap`.
- R31: "inter and wet tyre values … stay at their declared defaults".
- Fix: defer by profile (`tyre:7`, `tyre:8`, `trackCorrection.7|8`) as well as by key; test "a wet lap changes no inter or wet value".

**F4. `teaches` contradicts R44.**
- On integ, `session-levels.base`, `.tauW` and `.difficultySlope` (and `car-pace.offset`) teach `['practice', 'qualifying', 'race']`. P0 step 7 leaves `teaches` as is, and M7a's guard reads it.
- Fix: P0 sets push-only on the E8 block. `car-pace.offset`: math §9.4 ("practice and qualifying teach push pace and the components of race pace") points to push-only too; P0 sets it so.

**F5. E4's "differenced against the field" (line 530)** read as `fieldReference` cancels evolution exactly (same race-clock window), so the block learns nothing. Design §8 means car and driver offsets removed. Fix: within-car contrasts (each car's laps against its own session mean, tyre terms subtracted); never `fieldReference`.

**F6. τ_S has two estimators.** `linearTau` is documented as "penalisedMarginal over (τ_S, τ_W)", while E8 has "τ_S fixed" (E5 owns it). Fix: `linearTau` takes a fixed τ (`session: number | TauPrior`).

**F7. `termMembers` for the evolution term** lacks γ's coefficient (the burn per lap, from `fuel.base` × burn factor). "Every population value they read" must mean the whole read closure, transitively.

**F8. Smaller.**
- E18 reads nothing, but design §8 lists "pace".
- The warm-up window has no single helper; add it to L1's "one way" list (a set's laps 1–2 and out-laps).
- Age weights inside the mixed `T` (track) + `δ_diff` (population) block are undefined.
- Counting realism-hidden damage as routine is a plan rule; mark it as a ruling.

### G. Bridge and contract

**G1. R0 is incomplete, and P0's own types undo it.** The walk reaches `profiles.ts` through:
- `basis.ts` (`BasisSidecar.associations: Association[]`; `Policy` from `forecast.ts`);
- `basis-context.ts` (`StoredSession.association`);
- `contracts/ui/types.ts` (`EntryKey`, `ProfileId`, `ProfileRole`, and now `LearnHyper`); `contracts/ui/{types,decode}.ts` import the domain index.

Step 1's own test fails. Fix:
- `Association`, `EntryKey`, `ProfileId`, `ProfileRole`, `LearnHyper` and `Policy` go to leaf files;
- `basis.ts` and the contracts files are re-pointed;
- step 1 names them.

**G2. S1's check data.**
- The user's data dir has no `profiles/`; today's model reads `drivers/`, `calibration/`, `priors.sqlite`, `profiles.sqlite` and `basis/`, so `score` without flags (Plan 3's guard) differs from the real output.
- The database is schema 7, so `reprocessAll` deletes and rebuilds it from `<data dir>/recordings` (`rebuild-database.ts:76-104`). Copying `pitwall.db` and `relocate.ts` is wasted work.
- Fix: copy the whole data dir except backups, the recordings with every sidecar.
- Humans: see Q3.

**G3. A store notification mid-session commits `snapshotChosen`.**
- What notifies: `markStale` (rebuild completed, correction), and `ensureFor` at another session's start, both call `#notify`. `stale` is part of `ProfileValue`, so of the fingerprint.
- C62a makes a snapshot only on "profile edit or learning save".
- Fix: M5 makes a snapshot only on edits, overrides and saves that change a value of a profile the session's association names; flags are kept out of the snapshot.

**G4. `saveRun` "by one directory rename"** fails with ENOTEMPTY, and swapping `profiles/` would drop `associations/`, persons and overrides written meanwhile.
- Fix, a roll-forward journal:
  1. stage the files;
  2. write `profiles/.commit-<fp>.json` (fsync);
  3. rename file by file;
  4. delete the journal.
- At bridge start, a present journal is finished and staging without one is discarded. Only the run's profile files are touched.

**G5. M10 `--leave-out-learn` learns from races only** (line 591). Under R44 `E` and the driver levels then stay at their parents. Fix: every session of every other complete round. `--profiles` enters at this recording's start record, not the file's `startAt`; say which association wins (the session's final one, design §16).

**G6. The supervisor's learn-all (M7) and closure (X1) runs come at their own merge,** before the estimators exist. Run them after the estimator chain, and at H3.

**G7. M12 reprocess beside a bridge** "reads current sessions only", which means nothing for a storage writer. It refuses outright.

**G8. Old recordings' priors and profiles sidecars** (design §14: "decode where keys match"; 153 and 54 exist) get declared defaults in M5. State the deferral to Plan 3.

### H. Code and scope

**H1. M5's scope misses the loader and the wiring.**
- What is outside its scope:
  - `StoredSession` is built in `storage/weekend-repository.ts:316` through `pipeline/session-storage.ts:149,170`;
  - the race-model store reaches no pipeline (`serve.ts:263-275`; feed-pipeline's `profiles` is the old drivers store);
  - P0's required fields break the loader's typecheck.
- Fix:
  - P0 fills `startedAt` and `settings` from the row (`session-storage.ts:40`) and `association` from the slots (humans null);
  - M5 overrides `association` from the basis sidecar;
  - M5's scope gains `session-storage.ts`, `basis-sidecar.ts`, and delegated `serve.ts` and `team-feeds.ts`.

**H2. M6's scope.**
- It routes through `serve.ts` (delegated).
- `associationOf` moves to M12's `slices.ts`, so M6 edits that.
- The CLI wiring of the final association goes to M7a.
- "Track null rejected" goes in the bridge's routing, never in `decode.ts` (in the walk).

**H3. W1's check** ("one visible weather record per race") can't be done with `scan-situations`, which prints transitions only. Delegate a `--weather` mode, or the supervisor checks the projections after S1.

**H4. M7's "when a session's rebuild completes"** has no hook: `RebuildService` has no completion event. Delegate `onRebuilt`, or flag only at a learn or preview.

**H5. A basis session's full-prediction reference** needs the values of cars whose drivers this session's association does not name. `profilesOf` (`run-snapshot.ts:76-91`) holds only the roles' profiles plus the populations (C39). See Q4.

**H6. X1** has no scope line or delegated export, and both X1 and M7 edit `cli/commands/profiles.ts` in parallel: sequence X1 after M7. C2's `stop-cost` needs its root export; say whether it gets a feature and a registered calculator.

**H7. M12's lock:** "replaces `drivers/.lock`" needs `drivers/store.ts:118`, `persons.ts:52` and `commands/drivers.ts`, all outside its scope. Replacing it in the bridge alone lets `pitwall drivers` write beside a bridge. Fix: keep both locks.

**H8. Smaller.**
- `liveSlice` takes the weekend id from `session.link.weekend` as `String(...)`, as the bridge does.
- `gameVersion` is null in the live and basis slices.
- `checkEstimator`'s default `ctx` needs `hyper` (P0 port).
- M2b, L1 and M8 all edit `analysis/src/index.ts`: trivial conflicts.

### Q. Questions for the user

- **Q1. Contract gap, C62d with contract change 8.** The planning job uses "practice basis as its `basis` in place of recording's basis sidecar", and changed C62 gives a basis session without a recorded association its slots only (human frames none). So the user's own practice laps never move their role in a planning round. Amend C62d: the planning round reads each practice session's final association when the round opens?
- **Q2. Evolution's progress** (open since A4): the plan makes evolution linear in the field's mean completed laps (in a race, the lap number); the spec says only "by session progress".
- **Q3. Human data in the check data:** no stored recording has an association decision or a correction, and seat links migrate only in Plan 3, so every human role is unassigned. Options: a pitwall-research script writes correction files from `drivers/*.json` into the copy, or the human rows wait for Plan 3.
- **Q4. The field reference without the other cars' values:**
  - in a basis session, cars whose drivers this session does not name have no learned values in the view (C39);
  - in learning, E7's and E11's own terms of the other cars are what they estimate (a leave-one-out bias of about 1/19).
  - Options: leave such laps out and accept the 1/19 bias (as R40 accepted it for levels), or solve them jointly.

### The user's answers to Q1–Q4

- **Q1** (2026-11-23): yes. Applied as contract change 9 (C62d: each practice session of a planning round carries its final association as of when the round opens; `5e7dc5fc`). Plan 2's planning loader implements it.
- **Q2** (2026-11-23): **the field's mean completed laps.** Session progress is the field's mean completed laps at the lap's start (in a race, the lap number), and evolution is linear in it. Recorded as R48.
- **Q3** (2026-11-23): **a script writes corrections.** A pitwall-research script reads the old seat links (`drivers/*.json`) and writes correction files into the check-data copy only. The user's data dir is untouched; Plan 3 still does the real migration.
- **Q4** (2026-11-23): **leave out, and accept 1/19.** Laps of cars with no learned values in the view are left out of a basis session's field reference. In learning, E7 and E11 accept the leave-one-out bias of about 1/19, as R40 accepts it for levels; there is no joint solve. Recorded as R49.
- **Race distance** (asked directly, 2026-11-23; recorded as R50):
  - S2 also slices `lapDeltaTime` against real loss by race-distance setting; if short ≠ full, loss per % gets the race-distance setting as its condition (a spec change then).
  - The held-out check (M12/M7a) and the closure check (X1) report a slice per race-distance setting.
  - Every other entry stays pooled across distances until such a slice shows a difference.

## Resolution of the review of revision 8 (Plan 2 revision 9, 2026-11-23)

Revision 9 applies F1–F8, G1–G8 and H1–H8 as the review states them, with the user's answers (contract change 9, R48, R49, the corrections script, R50). Two points of F8 needed the user, asked while writing: **R51** (`T`, τ_W and `δ_diff` fit in two steps, `δ_diff` age-weighted first where `T` cancels, then `T` and τ_W unweighted) and **R52** (a stop whose damage realism hides counts as routine); both are recorded in the decisions table and R51 in math §3, §5.4.

| Finding | Where revision 9 applies it |
|---|---|
| F1 | E9's race mode against the absolute push prediction, `levelReads` gains `session-levels.levels`, recovery test +2 % |
| F2 | M8 `LevelScale` / `levelScale`; `sessionValue` updates on the level's scale; a test per unit |
| F3 | P0 `isDeferred` by key and profile; E12's corrections for 16–22 only; M7a test |
| F4 | P0 step 7 `teaches` push-only; rework table row |
| F5 | E4 within-car contrasts, never `fieldReference` |
| F6 | `linearTau` takes a fixed τ_S as a number |
| F7 | `termMembers` over the whole read closure, linearised at a `LapState` |
| F8 | E18 reads the pace chain; L1 `warmupWindow`; R51; R52 |
| G1 | P0 leaf files `profile-refs.ts`, `policy.ts`; `basis.ts` and the contracts files re-pointed; walk tests |
| G2 | the whole data dir copied except backups; no relocation; reprocess rebuilds schema 7 |
| G3 | M5 snapshots only on edits, overrides and saves of named profiles; flags out of the fingerprint |
| G4 | M7 `saveRun` by a roll-forward journal |
| G5 | M10 `--leave-out-learn` over every session of the other rounds; `--profiles` at the start record; final association wins |
| G6 | learn-all and closure runs after the chain is merged, and at H3 |
| G7 | `reprocess` beside a bridge refuses |
| G8 | old priors and profiles sidecars deferred to Plan 3 (M5, H3) |
| H1 | P0 fills the `StoredSession` builders; M5's scope gains `session-storage.ts`, `basis-sidecar.ts`, `planning/replay.ts`, delegated `serve.ts`, `team-feeds.ts` |
| H2 | `associationOf` in M12's `slices.ts`; M6 delegated `serve.ts`; CLI wiring in M7a (after M6); track-null in the routing |
| H3 | the weather check is S1's query |
| H4 | M7 delegated `onRebuilt` |
| H5 | R49 |
| H6 | X1 scope, after M7; C2's feature and export |
| H7 | both locks kept |
| H8 | `liveSlice` weekend id, `gameVersion` null, `checkEstimator`'s `hyper`, `index.ts` conflicts by the supervisor |


## Review of revision 9 (2026-11-23)

Three independent reviews of revision 9 (`2f3654ef`): against the math spec and R15–R52; against the design, contract changes 5, 7, 8 and 9 and the contract; against Plan 1's code on integ `f3de214a`, with the rules-version walk simulated read-only.

**What is correctly applied:**
- Revision 8's model findings: F1–F7, F8's E18 reads and `warmupWindow`.
- Q1–Q4 and R48–R50.
- From G2–G8 and H1–H8 (G1 is not fully applied, I1): G2, G4–G8, H1–H4, H6–H8.
- R52 is consistent with C8. Realism hides bodywork, wear and fuel, not timing, so a routine stop reads no hidden value.
- No later task's file is in the walk.

### The user's answers (asked directly, 2026-11-23)

- **R53:** R51's first step learns `δ_diff` and the global τ_W together where `T` cancels; the second step fits only `T` per track. τ_W is global; R51's "per track" was wrong.
- **R54:** `δ_diff` learns from AI laps only. The cut holds; human laps across lobbies are not used in Plan 2.
- **R55:** E9 ignores the race's shared `E_race`; a narrower race-mode spread is accepted.
- **R56:** the race-distance slice is the game's race-length setting (Session `m_sessionLength`).
  - Step 1 writes it to live state and the stored session settings. P0 does this before S1.
  - S2 and the held-out and closure checks slice by it, pooled across tracks, with no per-track slice.
- **R57:** deferred values never move, in learning or in a run, by key or by profile (`tyre:7`, `tyre:8`, `trackCorrection.7|8`).
- **The seat-link migration moves into Plan 2** (replaces Q3's research script). A bridge command, `pitwall migrate seat-links`:
  - it creates the person profiles from `drivers/*.json`;
  - it writes one correction per stored session for each human-driven seat a link names, with `committedAt` = that session's start;
  - it carries the old exclusions over as per-profile exclusions;
  - it refuses if two people link to one seat.

  Plan 2 runs it on the check copy only. Plan 3 runs the same command on the user's data dir.

The spec is amended: math §3 l.172 and §5.4 (R53, R54), §2.4 "Clean data" (R52, unclassified stops), the §3.2 deferred row (R57), the §14 race-distance row (R56); design §8's levels-block bullet and table row (R51, R53, R54).

### I. Findings for revision 10

**I1. R0: `forecast.ts` stays in the walk** (verified by closure simulation).
- `contracts/src/ui/decode.ts:3` imports the runtime value `NOISE_COMPOUNDS` from `forecast.ts:12`, so step 1's own test fails.
- Fix: move `NOISE_COMPOUNDS` into `policy.ts`, re-exported by `forecast.ts`.
- Keep `LEARN_HYPER_DEFAULTS` (a runtime constant) out of the walk leaf `profile-refs.ts`, so a changed half-life rebuilds nothing.
- 77 walk files move from the domain index to subpaths.

**I2. The contract change 9 loader.**
- `basisOf` runs in the rebuild worker without a data dir, so it cannot read corrections or honour "as of when the round opens".
- Fix:
  - `planning/runner.ts` computes the associations at round open, `ReplayJob` (`storage/rebuild-service-types.ts:18`) carries them, and `basisOf` only applies them. Both files go to M5 as delegated.
  - The planning replay uses the current resolved snapshot plus the qualifying's `finalAssociation` (C62d), never the qualifying's `.snapshot.json`.
  - `rebuild-service-types.ts` is also M7's (`onRebuilt`): sequence M5 and M7, or the supervisor makes both edits.

**I3. A stored session's start association has no source.** `finalAssociation(start, …)` is used by M5, M6, M7a and M12. Fix: M6's helper takes the start association from the recording's snapshot sidecar `start`, else the slots with human roles none; never recomputed by naming (C38).

**I4. M5's mid-session snapshot rule is too narrow** (lines 84, 492). C62a: "profile edit or learning save while session runs → new snapshot"; design §14: new profiles and population values reach the session.
- Fix: make a snapshot when the fingerprint of the resolved values changes, any profile, populations and new profiles included, with `stale` normalised out (`ProfileValue.stale` is required, `profiles.ts:110`).
- M5 compares fingerprints on its own side (`onChange` gives only ids; `store.ts` is not in its scope).

**I5. The race's field-level argument in E9** (line 567).
- "with the round levels `E` and `u_d` from the push sessions' `bySession`": `bySession` is each push session's own value. The race needs the round level given the push sessions (`sessionValue` target `'new'`, `RoundOutput.round`).
- Fix: use the round output, never a `bySession` entry. P0's `levelReads` comment (line 196) names `session-levels.levels` for race mode.

**I6. `T`'s link to `δ_diff` could count twice** in `chainCovariance` if E8 fills both a sensitivity and the block covariance. Fix: one of the two, with a `chainCovariance` test.

**I7. Unknown-damage stops other than realism-hidden have no class.** Add an `unclassified` list to `StopClasses` that teaches nothing; it never enters `repair`.

**I8. M8 runs before L1** (lines 371, 669), yet it consumes L1's `lapFormulaMs`, `fullResidualMs`, `fieldReference` and lap-formula linearisation. Fix: M8 after M2b and L1.

**I9. Association routing has no home.** Only `TeamFeeds` exists (team-scoped, plan only), and it is delegated to M5, which runs after M6. Fix: M6 builds a session-feeds router in `profiles/association/`, reused by M5 for `snapshotChosen`.

**I10. The ready marker** (point 7) does not wait for the estimators, but point 6 runs learn-all and closure "once the chain is merged, and again at H3". Fix: the ready marker adds E1–E18 merged, or H3's reports are marked partial and H4 adds the final ones.

**I11. The diagnostic CLIs write the statistics cache** (M7a's `StatsCache`), against C47 ("stores and publishes nothing"). Fix: an in-memory cache, or read-only use.

**I12. Other pipeline builders.** `pipeline/stream-hash.ts:137` and `moments/capture.ts:124` build `FeedPipeline`s from sidecars. Fix: the pipeline reads `.snapshot.json` itself, or both files go into M5's scope (uncertain).

**I13. P0 holds tested logic.**
- What: the decoder cases, the `weather` storage rows, the association from slots, `chainOrder`'s check, `isDeferred`, the τ generator, the depcruise rule.
- Why it matters: these files are in the walk, so a fault found after S1 costs another full rebuild of the check data.
- Suggestion: delegate those parts by name, as one two-phase task before S1.

**I14. Smaller.**
- Drop P0's new live `weekendId` (`SessionState.link.weekend` exists).
- `WeatherRecord.weather` is `Known<Weather>` (string union `'clear' … 'storm'`), with `dryLap` wet on `lightRain`, `heavyRain`, `storm`.
- `FACT_LISTS` is in `engine/src/log/log.ts:8`.
- `StoredSession` literals to port: `grid.test.ts:78`, `dry-reference.test.ts:92`, `weekend-pace/support.ts`, `race-start.test.ts`, `rebuild-fixtures.ts`, `rules-version-rebuild.test.ts`.
- `liveSlice.startedAt` placeholder.
- M7's staleness on `onRebuilt` measures in the worker (C58).
- `serve.ts` is delegated to four tasks; the supervisor resolves it.
- M5's "topic stream hash unchanged" needs its reference (with and without snapshot).
- Ratings by game version: only one file exists, so say it changes nothing.
- R52 wording: the hidden damage value is skipped, the stop used; `isDeferred` has three arguments.
- Mark F4's push-only `car-pace.offset` as a ruling in the decisions table.
- E7's 1/19 bias is a systematic +5 % car scale (R49 accepted); note it for H3.

## Resolution of the review of revision 9 (Plan 2 revision 10, 2026-11-23)

Revision 10 applies I1–I14, the user's answers R53–R57 and the seat-link migration, and R58 (asked while writing it: the car offset learns from push sessions only; decisions table, design §8's `C_c` row, math §9.4).

| Finding | Where revision 10 fixes it |
|---|---|
| I1 `forecast.ts` stays in the walk | P0 files and step 1: `NOISE_COMPOUNDS` moves into `policy.ts` (re-exported by `forecast.ts`); `LEARN_HYPER_DEFAULTS` stays in `profiles.ts`, outside the walk; tests that changing it or `forecast.ts` changes no rules version |
| I2 the contract change 9 loader | Rework table (`ReplayJob`); M5 "The planning round": `planning/runner.ts` reads the associations and resolves the snapshot at round open, `ReplayJob` carries both, `basisOf` only applies them; the replay uses the current snapshot with the qualifying's final association; M5 edits `rebuild-service-types.ts` before M7 |
| I3 a stored session's start association | M6 `storedStartAssociation` (the snapshot sidecar's start, else the slots with humans none, never by naming); M5 `readSnapshotSidecar` and `storedAssociation`, `readStoredSlices`' default; M7a after M5 |
| I4 the mid-session snapshot rule | Rework table; M5 "Mid-session": a snapshot when the fingerprint of every resolved profile changes, `stale` normalised out, compared on M5's side |
| I5 race mode's field level | E9 row, M8 "What each observation reads", M7a: the round level given the push sessions (`RoundOutput.round`), never a `bySession` entry; P0 step 5's `levelReads` comment |
| I6 `T`'s link to `δ_diff` | E8 row: `T` carries secant sensitivities, the block holds no `T`–`δ_diff` covariance; test "T's total counts δ_diff's spread once" |
| I7 other unknown damage | L1 `StopClasses.unclassified` (teaches nothing, never `repair`); every estimator task |
| I8 M8 before L1 | M8 after M2b and L1; Order point 2 |
| I9 association routing | M6 `SessionFeeds` (session-scoped decisions), reused by M5 for `snapshotChosen`; Global constraints |
| I10 the ready marker | How this plan runs points 6 and 7: every estimator merged → learn-all and closure → H3; M7 and X1 supervisor steps |
| I11 diagnostic CLIs write the cache | M7a `memoryStatsCache` for every CLI command, `diskStatsCache` for the bridge's learning only |
| I12 other pipeline builders | Rework table; M5 scope `stream-hash.ts`, `moments/capture.ts`, `recordingSnapshot` |
| I13 P0 holds tested logic | New Task P1 (two phases, delegated by name, on P0's branch; P0 and P1 merge together before S1) |
| I14 smaller | No new `weekendId`; `WeatherRecord.weather: Known<Weather>` and `dryLap` on `lightRain`/`heavyRain`/`storm`; `FACT_LISTS` in `log/log.ts:8`; the `StoredSession` literals in P0 step 9; `liveSlice.startedAt` ''; M7's staleness in the worker; `serve.ts` edits by the supervisor in merge order (Order point 5); the stream-hash reference at P1's merge; ratings note in M5; R52 wording in L1; `isDeferred` with three arguments; R58 for the push-only car offset; E7's +5 % car scale noted for H3 |
| R53, R54 | E8 row, M7a weights and tests, Model in brief |
| R55 | E9 row |
| R56 | P0 step 3 (`RaceLength`, `SessionSettings.raceLength`), P1 (step 1), M12 `byDistance`, S2, X1, How this plan runs point 6 |
| R57 | Global constraints, Review focus 5, P0 `isDeferred`, M8 "What moves" and test, every estimator task |
| Seat-link migration | New Task M13 (`pitwall migrate seat-links`); S1's human-roles step and How this plan runs point 3 run it on the check copy; H3: Plan 3 runs it on the user's data dir |

## Review of revision 10 (2026-11-23)

Three independent reviews of revision 10 (`628ae67d`), against the math spec, against the design and the contract, and against integ `f3de214a`.

**What holds:**
- Every reviewer calls the plan close to approval.
- No contract violation was found.
- R0 is verified: the simulated walk holds no `profiles.ts`, `forecast.ts` or domain `index.ts`.
- One rebuild of the check data holds: P0 and P1 merge, then W1, then S1, and no later task edits a walk file.
- Correctly implemented: I1–I14 and R53–R58. R56's setting reaches the stored row with no schema change.
- M13 is workable on the real `drivers/*.json`: no shared seats, the 224 exclusions map to `SessionRef`s, and the migration is idempotent through its map file.

### The user's answer (asked directly)

- **R59:** an AI driver's `driver-pace.offset` stores `δ_d` only (parent 0 ± τ).
  - The lap formula adds `β_kind·(rating.pace − r_ref)` on AI frames from `rating-slope.<kind>` and the ratings file.
  - C1 and E9 read `rating-slope` and the ratings; E9 uses β_race.
  - Entry keys §1 and §3 change to match (P0).

### J. Findings for revision 11

**J1. M13 can write into the user's real data dir.**
- Problem:
  - with `PITWALL_DATA_DIR` unset, `storage/data-dir.ts:8` falls back to `~/.local/share/pitwall`;
  - `bridgeHolds` does not protect it, because the user's main-branch bridge never takes `bridge.lock`;
  - Plan 3's run would then keep those corrections as "the user's own".
- Fix:
  - `--dry-run` is the default, and `--apply` requires `--data-dir <path>`;
  - in Plan 2 the command refuses any data dir without S1's `check-data.marker`; Plan 3 adds the flag for the real run;
  - test: "refuses the default data dir".

**J2. P0 can't verify with a throwing τ generator.** `tauEntriesOf` and `withTau` (`shared/entries/tau.ts:62,68`) run when 18 `entries.ts` modules load, and in `pnpm gen`. Fix: P0 writes a provisional generator body from `kind` and `between`; P1 tests and corrects it. The generator is exempt from the stub rule.

**J3. R56's type and path.**
- The type: there is no `SessionSettings`. The type is `GameSettings` (`domain/src/session.ts:23`), which has plain values, as does the stored row's settings (`storage/db.ts:73`). Fix: `GameSettings.raceLength: RaceLength | 'unknown'`, never `Known`.
- The path: step 1 is `packages/engine/src/step/state-update/{session,initial}.ts` (`settingsFrom`, `:34`), not `state/`. Fix: P1's scope delegates those files and their tests, otherwise the guard blocks P1 before S1.

**J4. M13's command can't be registered.** `cli/pitwall.ts:50-65` (`COMMANDS`) and `cli/usage.ts` are outside its scope. Fix: delegate both.

**J5. M13's interfaces and order.**
- M13 consumes "M6's correction writer", and M5's `storedAssociation` reads correction files, but M6's Produces declares neither.
- Fix: M6 produces `writeCorrection(dataDir, c)` and `readCorrection(dataDir, ref)`.
- M13's last test needs M5's `storedAssociation` as `readStoredSlices`' default, but M13 runs in parallel with M5. Fix: M13 after M5, or the test passes the association explicitly.
- The data checks start only after S1's human-roles step (after M13), so no rows are reported with every person unassigned.

**J6. The τ generator against E5's and E8's τ entries.**
- `session-levels.base` is on P0 step 7's "gains" list, while its τs are the renamed `.base.tauSession` (E5's `tau-session`) and `.base.tauRound` (E8's `levels`).
- Fix: take it off the list; the generator skips kind-1 entries whose τs named estimators declare; add a P1 test for that exception.

**J7. E8's two weightings and a fixed τ_W.**
- "Track values unweighted" must not make the runner skip `discount` for E8.
- Fix:
  - the runner always calls each estimator's `discount`, and "unweighted" means that estimator's `discount` is the identity;
  - E8's statistic carries the step-1 sums (age-weighted) beside the step-2 sums (unweighted);
  - M2b's `linearTau` accepts a fixed number for `round` too (step 2 fixes τ_W), with a test.

**J8. Not material, noted.**
- M5 makes a snapshot when another session's `ensureFor` creates a profile, which records a `snapshotChosen` that changes nothing this session reads. This is defensible under C62a ("every profile resolved"). If it is unwanted, the fingerprint covers only the profiles the roles name plus the populations.
- `driver-pace.difficultySlope` still teaches races, which is harmless.
- E14's `fuel.base` takes its τs through `perSessionPooled`.

### R59 replaced by R60 (user, 2026-11-23, after discussion)

The user's point: the push-to-race translation differs per driver, not per session kind, so it belongs to each driver's race mode. A starting value is never learned.

**R60:**
- Every driver, AI or person, has one learned push pace `p_d` and one learned race mode `m_d`.
- An AI driver's `p_d` has a declared default `β_guess · (rating − r_ref)` from the ratings file: a research figure with a wide spread, never learned.
- The `rating-slope` unit and E6 are dropped, and the lap formula has no rating term.
- E7 subtracts each AI driver's declared default.

The spec is amended: math §3.2 table, §4.2 table, §5.1, §5.2, §9.4; design §5, §8 table, the conditions table. Revision 11 implements R60 in place of R59 (P0 catalogue and entry keys, E6 removed, E7, E9, E11, C1, M8's `termMembers`).
- **AI and human drivers are treated alike** (user, 2026-11-23). The only differences are:
  - the parents and starting values: the AI population for AI drivers, driver defaults for persons;
  - the difficulty term, which acts on AI frames because the game applies it there.

  Confirmed to stay: the cut (human laps never move shared values; a person's own values learn exactly as an AI driver's) and the two half-lives (AI 365 days, human 90). Revision 11 must add no other AI/human branch on the driver-profile side.

## Resolution of the review of revision 10 (Plan 2 revision 11, 2026-11-23)

Revision 11 applies J1–J8, R60 (in place of R59) and the rule that AI and human drivers are treated alike. While writing it the user decided R61 (every spread is a learned value of each profile, pulled toward its population's; a side review found the plan's AI/human τ split) and, after an audit of thin-data workarounds, R62–R67. R61 supersedes R53's single global τ_W (per track, pulled toward the global one).

| Finding or decision | Where revision 11 applies it |
|---|---|
| J1 M13 could write the real data dir | M13: `--data-dir` required, dry run unless `--apply`, refuses the default data dir and any dir without S1's `check-data.marker` (S1 writes it); How this plan runs point 3 |
| J2 throwing τ generator | P0 step 10: the generator gets a provisional body from `kind` and `between`; P1 tests and corrects it |
| J3 R56's type and path | `GameSettings.raceLength: RaceLength \| 'unknown'` (plain); step 1 in `step/state-update/{session,initial}.ts`, delegated to P1; rework table; `StoredSession.settings.raceLength` plain |
| J4 M13's command registration | M13 scope delegates `cli/pitwall.ts` (`COMMANDS`) and `cli/usage.ts` |
| J5 M13's interfaces and order | M6 produces `readCorrection`, `writeCorrection`; M13 after M5; data checks after S1's human-roles step |
| J6 the generator against E5's and E8's τs | `session-levels.base` off the gains list; the generator makes no τ the catalogue declares by name; P1 test |
| J7 E8's two weightings | M7a: every estimator's `discount` is called, identity where unweighted; E8's statistic carries step 1's and step 2's sums; `linearTau` accepts a fixed `round`, with a test |
| J8 noted | E14's `fuel.base` τs through `perSessionPooled`; the snapshot on another session's new profile is kept (C62a) |
| R60 | `rating-slope` unit and E6 deleted (rework table, P0 step 7); `driver-pace.ratingGuess` declared, never learned; E7 subtracts the AI drivers' declared defaults; E11 one measurement for every driver; M8 `termMembers` without a rating term; C7; H4 |
| AI and human alike | Global constraints; every estimator task; E11 tests |
| R61 | P0 τ generation (per profile, parent the population's, no `.ai`/`.human`); M2b `profileTaus`; every estimator task; M7a; M8; E5, E8 per-track τs; Global constraints |
| R62 | P0 step 7 kinds and τ list; E1, E2, E13, E14, E15, E18 rows |
| R63 | P0 provenance `noData`; M7a identifiability and `ChainResult.noData`; E8 test |
| R64 | M7a; E5 row |
| R65 | M2b `tShrink` replaces `limitedTranslation`; every estimator task |
| R66, R67 | spec only (design §8; decisions table) |
| "Race-distance setting" → "race-length setting" (user, 2026-11-23) | C12a and ADR 0015 (contract wording, approved); design, math, decisions, research 21–23; plan wording, `byRaceLength`; P0 renames `CONDITIONS`' `raceDistance` |
| R68 (asked while writing revision 11) | P0 `byRaceLength`, `valueAt`, the flagged entries; P1 tests; M7a per-setting estimates; M8 reads the session's setting; S2; Model in brief |

## Review of revision 11 (2026-11-23/24)

Three independent reviews of revision 11 (`2436770b`), against the math spec and R15–R68, against the design, the contract (C12a renamed) and the contract changes, and against integ `f3de214a`.

**What holds:**
- J1–J8 are correctly implemented.
- R60 is applied (E6 and `rating-slope` gone; no rating term in the lap formula). Removing the unit breaks nothing: it has no topic and no reader.
- The AI/human rule holds, with no extra branch.
- The C12a rename is consistent everywhere.
- R68 needs no contract change: per-setting keys are not profile copies, the same pattern as `laneMs.<c>`.
- R0 is clean: no task after S1 edits a walk file.
- Shared files are edited in sequence.

### The user's answers (asked in plain text, 2026-11-23/24)

- **R69:** a practice or qualifying session takes a race-length setting only from a linked race.
  - Unlinked, it teaches no value that might depend on the race length; nothing is inferred.
  - The fixed set is R68's list (option A).
  - A live practice or qualifying reads those values pooled.
- **Contract change 10** (`267f8a11`): the race assumptions hold the race-length setting (glossary, C62d, ADR 0015).
- **R70:** the bridge writes each AI driver's starting push pace `β_guess · (rating.pace − r_ref)` into its profile at creation (source: ratings file). `r_ref` is declared once.
- **R71:** σ_stop stays a driver value (R62); E2's cutoff reads the stopping driver's σ_stop.

### K. Findings for revision 12

**K1. R68's `<key>#<rl>` values are never declared** (blocker, found by two reviews).
- Problem:
  - `validate.ts:24-26,109-113` rejects any key the catalogue does not declare, so a profile file holding one is marked broken;
  - `resolve` iterates declared entries only;
  - `decodeSnapshot` drops unknown keys, so live and replay would differ (C38);
  - M7's `saveRun` would write files the store then rejects.
- Fix:
  - the generator declares `<key>#<rl>` for the six settings: same estimator, kind, unit and `teaches`, parent the pooled key, spread `<key>.raceLengthBetween`;
  - say whether they share the pooled key's τs (recommended) or get their own;
  - an absent per-setting value resolves to the pooled value, never to the declared default;
  - `EntryKey`, `ValueRef` and the parity test accept the suffix;
  - M2b names the function that learns `raceLengthBetween`, with a declared default and source per entry;
  - P1 tests that generated per-setting entries validate, resolve and reach the snapshot;
  - derive `byRaceLength` from `EntryDeclaration.conditions` so the two cannot drift.

**K2. R68 inside the estimators** (M7a line 502).
- The reads differ by setting, so statistics are combined per setting and `estimate` runs per setting group with that group's reads. Sensitivities are keyed to `ValueRef`s with `#rl`.
- The pooled value must not count each setting's sessions twice: pool the settings' own estimates under `raceLengthBetween`.
- The E4 block (`fuelEffect`, `evolution`) is shrunk jointly with its covariance, not with a scalar `tShrink`.
- `SessionSlice.settings` gains `raceLength` (P0 step 5). The slice builder in `stored-slices.ts` fills it, and with R69 a practice or qualifying takes its linked race's setting.

**K3. R69 and contract change 10 to implement.**
- P1's `#storedSession` and `basisOf` fill a session's setting from its linked race (round, or the game's weekend link), else none; P1 tests it.
- A session with no setting teaches no per-setting entry.
- `RaceAssumptions.raceLength`; the planning view's live state takes it; the planning panel's input sends it (C73).

**K4. R70 to implement.**
- `ensureFor` writes each AI driver's `driver-pace.offset` declared default from the ratings file; `defaults.ts` (`declaredValue`) gains the computed form.
- `r_ref` is declared once, read by E7, E11, C7 and the default.
- If the ratings file changes, a profile's default changes with it (it is a default, not a learned value).

**K5. Positive values get levels in logs** (`levelUnit: 'dimensionless'`): `noiseMs`, `repairMs`, `releaseGapMs`, `imperfection.scale`, `.shape`, `scLaps`, `vscLaps`. Otherwise the Monte Carlo can draw negative values.

**K6. `tShrink` only for scalar per-profile estimates.** In the linear blocks (E4, E7, E8, E12) the Student-t penalty goes inside the solve, applied once; a scalar shrink after the solve shrinks twice and breaks `Σ C_c = 0`.

**K7. S2's rule against R68.** E3 learns loss per % from `lapDeltaTime`, so per-setting values cannot pick up a setting difference in the real loss. If any setting's measured-to-stated ratio is not 1, take the "learn from lap times" branch (a spec change).

**K8. E8's test on τ_W.** Two rounds of one track at the same difficulty feed τ_W, though not `δ_diff`. Only a track with a single round adds nothing.

**K9. Driver τ names and holders.**
- Line 258's `driver-pace.offset.tauBetween.ai` contradicts R61's no-suffix rule.
- Driver population τ entries are declared on both `driver:ai-population` and `driver:defaults` (two declarations or a holder list); P1 tests it.

**K10. Spec texts left behind by R60–R71** (the plan cites them):
- design §6: the limited-translation cap (R65), global τ_W and τ_S (R61);
- design §8's chain table: `C_c` "minus the rating-based pace", `δ_d` "against its rating-and-car prediction", a separate human-pace row, the global τ_W, σ_stop as a track value;
- design §5: human laps across lobbies feeding `δ_diff` (R54);
- math §3: "τ_W and τ_S (global, shared by all tracks)" (R61);
- math §2.4 and entry keys: σ_stop as a track value (R71).

The supervisor corrects them before revision 12, or the plan states that its estimator table overrides them.

**K11. Smaller.**
- P0 must port `apps/ui/src/widgets/feed-status/gallery.ts`, since implement workers cannot edit `gallery.ts` files.
- `initial.ts` holds no settings, so its scope entry is harmless.

**K10 done** (supervisor, 2026-11-24). Design §5, §6 and the §8 chain table, and math §2.4, §3, §4.2, §9.4 are corrected for R54, R60, R61, R65 and R71:
- the push pace `p_d` row covers AI drivers and persons alike;
- `C_c` subtracts the declared defaults;
- τ_W and τ_S are per track with the global value as parent;
- heavy tails replace the cap;
- σ_stop is a driver value;
- human laps no longer feed `δ_diff`.

The entry keys (on integ) change in P0.

## Resolution of the review of revision 11 (Plan 2 revision 12, 2026-11-24)

Revision 12 applies K1–K11 (K10 was done in the spec beforehand), R69–R71 and contract change 10. One reading is flagged to the user: a per-setting value `<key>#<rl>` shares its pooled key's round and session τs.

| Finding or decision | Where revision 12 applies it |
|---|---|
| K1 per-setting keys never declared | P0 step 2 (`RaceLengthKey`, `isPerRaceLength` from `conditions`, `valueAt` resolving an absent value to the pooled one) and step 7 (generator declares `<key>#<rl>` and `raceLengthBetween`); P1 scope `validate.ts`, `resolve.ts` and tests; M2b `settingPool` learns `raceLengthBetween` |
| K2 R68 inside the estimators | M7a: statistics per setting, `estimate` per setting group, `#rl` sensitivities, `settingPool`/`settingPoolBlock` (E4 jointly); `SessionSlice.settings.raceLength` (P0) |
| K3 R69, contract change 10 | P1: linked race's setting, else `'unknown'`, and the `RaceAssumptions` decoder; M7a: an unlinked session teaches no per-setting entry; M8: live practice or qualifying reads pooled; `RaceAssumptions.raceLength` (P0), the planning view (M5), the plan board's input (new U1) |
| K4 R70 | P0 step 7 (`ratings.paceRef`, the default's form); M5 `declaredValue` (delegated `defaults.ts`), with tests; rework table; Global constraints |
| K5 positive values in logs | P0 step 2 `levelUnit: 'dimensionless'` for the seven values |
| K6 `tShrink` scalar only | M2b: t penalty inside the linear solve, applied once; test |
| K7 S2 against R68 | S2: a ratio ≠ 1 in any setting takes the lap-time branch (a spec change) |
| K8 E8's τ_W test | E8 row test |
| K9 τ names and holders | P0 step 7 (no `.ai` suffix), `holders` on population-only entries (P0 step 2), P1 test; rework table |
| K10 | done in the spec (`2b6a2116`) |
| K11 | P0 ports `feed-status/gallery.ts`; `initial.ts` dropped from P1's scope |
| R71 | E2 row: the stopping driver's σ_stop sets the cutoff |

## Review of revision 12 (2026-11-24)

Three independent reviews of revision 12 (`bc94d76a`).

**What holds:**
- K1–K11 are applied (K10 in the spec). K1 and K2's pooling mechanics have the gaps in L3–L5.
- The estimator rows hold.
- The R0 walk is clean (`engine/calc` is outside it).
- `plans.race.set` is already a declared action (C74).
- No parallel edits of the same file, and no task before its producers.

### The user's answers (plain text, 2026-11-24)

- **R72:** in a race run or a planning round, this weekend's basis practice and qualifying take the setting of the race being run (the live state's, or the race assumptions'). R69's stored link applies only to learning and checks over stored sessions.
- **R73:** a planning round opens with the race-length setting empty, and no planning job runs until the user enters it (as laps). A saved plan from before Plan 2 loads with the setting "not set".

### L. Findings for revision 13

**L1. R72 in code.**
- M8's `basisSlices` gives a basis session of this round the running race's setting: the live `GameSettings.raceLength`, or in planning the race assumptions'. M5's `basisOf` does the same in planning.
- Test: "live and reprocess give a basis practice the same setting".
- Say which race wins when a practice is in more than one race's round.

**L2. R69 for stored slices.** `check/stored-slices.ts:231-235` (M12's `slices.ts`) fills `settings` from the session's own row. One shared pure helper (written and tested in P1) gives a practice or qualifying its linked race's setting, else `'unknown'`, for `#storedSession`, `basisOf` (learning) and `readStoredSlices`. M12 test: "a practice takes its round's race's setting; unlinked → 'unknown'".

**L3. `RoundRace` carries the setting** (blocker).
- Where the setting travels and is lost today:
  - the round's race state is `RoundRace` (`basis.ts:55`), published on `plans.prepared` and taken by `plans.round.open`;
  - `planning.ts:131` casts the action's assumptions to it;
  - the runner keeps it (`runner.ts:59-231`);
  - `ReplayJob` carries only laps, sets and conditions (`rebuild-service-types.ts:17`; `replay.ts:64`).
- Fix, by task:
  - **P0:** `RoundRace.raceLength: RaceLength | null` (empty until entered, R73);
  - **P1:** `decodeRoundRace` (a walk file, before S1);
  - **M5:** `ReplayJob.raceLength` and the runner's carry-over; the planning job does not run while it is null;
  - **P0 ports:** `planning.ts` (`#defaults`, `PENDING_RACE`), `PlanBoard.svelte`'s four commits, `fixtures.ts`, `gallery.ts`, `cli/commands/plans.ts` with a `--race-length` flag, `planning-commands.test.ts`, `forecast-field/index.ts:160` (a live race's `RaceAssumptions` with an `'unknown'` setting).

**L4. Saved plans must still load.** `raceOf` (`saved-plans.ts:77-82`) rejects a malformed race, and `savedPlanOf` then skips the whole file. Fix: a file without the field reads "not set" (R73); test "a saved plan from before Plan 2 still loads".

**L5. `settingPool`'s inputs.**
- The prior must not be counted once per setting group: `settingPool` takes each group's data-only likelihood (a flat-prior estimate, or the statistic itself) and applies the parent once.
- Count entries (`race-hazard.sc|vsc`, `incident-rates.*`) need a rate form, integrated on the log-rate (R43). A setting with zero events gives a finite value.
- Tests:
  - "one setting with data: pooled = that group's estimate, prior counted once";
  - "zero SC periods in a setting: finite value".

**L6. The shared τs of a per-setting entry have no learner.** One `profileTaus` call per pooled key, over every setting's sessions, each session's deviation against its own setting's value. The groups take those τs as given (M7a, M2b).

**L7. The start spread and the Monte Carlo take the setting.**
- `termMembers`' `session` gains `raceLength`, with members through `valueAt`.
- `chainedInput` takes the race's setting, so values and `LevelDraw`s are `#rl` refs.
- C7 test: "in a short race the draw's mean wear factor is the `#short` value".
- An absent `<key>#<rl>` is widened by the declared `raceLengthBetween` (or the jump before and after the first learn is stated as accepted).

**L8. U1.**
- Name a mockup row: the supervisor adds the race-length select to `docs/design/2026-11-16-sp4.3d/plan-board.html` (`gen.mjs`, screenshot) and names it.
- Tests:
  - the current value from `round.race.raceLength`;
  - empty shows "not set" and blocks the job (R73);
  - every other `plans.race.set` sender keeps the setting.

**L9. Scope gaps.**
- `profiles/defaults.ts` `holds()` (`:78-81`) checks one `holder`; K9's `holders` needs it in P1's delegated scope, or P0 ports it.
- M5 needs `packages/engine/src/calc/as-of.ts` (`AsOfRace`, the settings getters, `:93-181`) delegated.
- `ratings.paceRef` ("the grid's mean") needs a declared form beyond `fileValue`'s per-driver fields (P0).

**L10. Smaller.**
- M5's `decodeSnapshot`: a missing `<key>#<rl>` takes the snapshot's pooled `<key>`, never the declared default (as K1).
- R70 says the default is written at profile creation; the plan computes it in `declaredValue`, so it follows the ratings file. The values are the same, and K4 asked for this. The decision text is aligned.

## Resolution of the review of revision 12 (Plan 2 revision 13, 2026-11-24)

Revision 13 applies L1–L10, R72 and R73. Two readings are flagged to the user: a stored practice or qualifying linked to two races takes their setting only when they agree, else `'unknown'`; a missing `<key>#<rl>` reads the pooled value widened by its declared `raceLengthBetween`.

| Finding or decision | Where revision 13 applies it |
|---|---|
| L1 R72 in code | M8 `basisSlices` (the race being run's setting); M5 `basisOf` in planning; tests "live and reprocess give a basis practice the race's setting", "a planning round's practice basis takes the round's setting"; Model in brief |
| L2 R69 for stored slices | P1 `linkedRaceLength` (shared, tested), used by `#storedSession`, `basisOf` (learning) and `readStoredSlices`; M12 test |
| L3 `RoundRace` carries the setting | P0 types (`RoundRace.raceLength: RaceLength \| null`, `RaceAssumptions.raceLength: RaceLength \| 'unknown'`) and ports; P1 `decodeRoundRace`; M5 `ReplayJob.raceLength`, the runner's carry-over, no job while null; rework table |
| L4 saved plans still load | M5 `raceOf` reads a missing field as "not set"; test |
| L5 `settingPool`'s inputs | M2b: data-only group likelihoods, the parent once; `settingPoolRate` on the log-rate; tests |
| L6 shared τs' learner | M2b: one `profileTaus` call per pooled key over every setting's sessions |
| L7 start spread and Monte Carlo | M8 `termMembers` `session.raceLength`; C7 `chainedInput` by setting, test; `valueAt` widens a missing per-setting value |
| L8 U1 | mockup row first (the supervisor, shown to the user); U1 tests |
| L9 scope gaps | P1 `defaults.ts` `holds()`; M5 delegated `engine/src/calc/as-of.ts`; P0 `ratingsMean` declared form for `ratings.paceRef` |
| L10 | M5 `decodeSnapshot` (missing `#rl` → the snapshot's pooled key); R70 text already aligned |

## Review of revision 13 (2026-11-24)

Three independent reviews of revision 13 (`d388f7dc`).

**What holds:**
- L3, L8, L9 and L10 are applied.
- L1, L2, L6 and L7 are mostly applied.
- L5 is right in M2b but contradicted in M7a (M1).
- R0 is clean.
- Both of the user's saved plans (`plans/0/`) still decode under "missing → not set".
- No contract gap.

### The user's answers (plain text, 2026-11-24)

- **R74:** each per-setting value has its own round and session τ, learned like every spread (R61). This replaces revision 13's "shares the pooled key's τs".
- **R75 (amended after discussion):** a sprint and its grand prix share one race-length setting by definition; a practice or qualifying shared by both takes it. Stored data where they differ is flagged as a data error, and such a session teaches no per-setting value.
- **R76 (amended after discussion):** an unlearned per-setting value follows the existing rule for unlearned values (C86: its parent ± its spread), so the pooled value widened by `raceLengthBetween`. There is no special case. Revision 13's `valueAt` and `decodeSnapshot` reading stays.

### M. Findings for revision 14

**M1. The order of per-setting learning** (blocker).
- M7a line 533 runs the full `estimate` per setting group (parent, `tShrink`, `profileTaus` each time), against M2b's `settingPool`, which takes data-only estimates and applies the parent once.
- Fix:
  - P0 step 5 adds a data-only group estimate (flat prior, no `tShrink`, τs passed in);
  - M7a states the order:
    1. each setting's τs (R74), through `profileTaus` per `<key>#<rl>`, from that setting's sessions;
    2. the data-only group estimates;
    3. `settingPool` applies the parent once;
  - line 535 is limited to entries that are not per setting.

**M2. `raceLengthBetween` is a population value**, learned once over every profile of the key (as `profileTaus`) and passed to each `settingPool` call. It is never learned per profile.

**M3. R73's gate.**
- `plans.race.set` may carry the setting unset (`null`). The board's laps, sets and conditions commits work before a setting is chosen.
- The planning job never runs while `RoundRace.raceLength` is null. `planning.ts` maps an unset setting to `null` (supervisor's reading of R73; it settles the reviewers' disagreement).
- The decoder rejects every value other than a `RaceLength` or null (C73).
- `'unknown'` appears only in a live race's assumptions (`forecast-field`) and in old saved plans' `computedOn` (display only).
- Tests:
  - "`plans.race.set` with 'unknown' is rejected";
  - "laps set with the setting empty runs no job".

**M4. `linkedRaceLength` only in `readStoredSlices`.**
- `#storedSession` fills the row's own setting (a practice or qualifying row gets `'unknown'`), so `view.basis` never depends on what is stored later (C38). It would also cost every basis load a projection of every stored session (`weekend-repository.ts:300-367`).
- `basisOf` fills the planning round's setting (R72).
- Drop the test "#storedSession and basisOf use it".
- With R75, `linkedRaceLength` has no disagreement case; two links are flagged as a data error.

**M5. One rule in M8 for "this run's setting."** The planning view's live state carries the race assumptions' setting (contract change 10; `AsOfFixed.raceLength`, P0's getter, M5's override).
- M8 reads the live state's setting for this session and for this round's basis sessions.
- `'unknown'` (a live practice or qualifying) reads the pooled value.
- Each other basis session reads its `settings.raceLength` as the bridge filled it.
- The refined calculators re-run on the planning view (C62d), so they see the assumption.

**M6. Sensitivities to per-setting values.** M7a takes them against each `<key>#<rl>` the sessions read (pooled for `'unknown'`). C7's `chainedInput` includes every ref any sensitivity names.

**M7. `settingPoolRate`** uses a per-session likelihood with that setting's τs (`rateLevel`'s), not total counts, so the settings don't look falsely different.

**M8. M5's scope.**
- Add `apps/bridge/src/planning/planning.ts` and `apps/bridge/test/planning/` to the Scope line.
- Move the delegated `as-of.ts` and `defaults.ts` into the Scope line.
- `saved-plans.ts`' "missing → not set" rule and test go to P0, which ports the file.

**M9. P0's port list.**
- `PENDING_RACE` is at `runner.ts:138`.
- `runner.ts:493`, `replay.ts:64` and `rebuild-service-types.ts:17` build the types: minimal ports in P0.
- `forecast-field/index.ts:160` is in `buildStartingPoint(view: AsOfView)` and needs P0's `AsOfFixed.raceLength` getter in `as-of.ts`.
- About 40 test, gallery and fixture files build these types (e.g. `apps/ui/src/gallery/planning-cases.ts`, `plan-save-cases.ts`, `strategy-table/fixtures.ts`, `apps/bridge/test/planning/*`, `contracts/test/ui/decode.planning.test.ts`, `apps/ui/test/shell/planning-commands.test.ts`).

**M10. R74–R76 in the catalogue.**
- The generator declares each `<key>#<rl>`'s own `tauRound` and `tauSession` (R74).
- An absent `<key>#<rl>` follows C86 (its parent, the pooled value, ± `raceLengthBetween`; R76); the resolver, `valueAt` and `decodeSnapshot` share that one rule.
- P1 tests both.

## Resolution of the review of revision 13 (Plan 2 revision 14, 2026-11-24)

Revision 14 applies M1–M10 and R74–R76. It makes no new reading of its own.

| Finding or decision | Where revision 14 applies it |
|---|---|
| M1 per-setting order | P0 step 5 `estimateGroup` (data-only); M7a's order: each setting's τs, data-only groups, the parent once in `settingPool`; non-per-setting entries keep `estimate` with the parent; test |
| M2 `raceLengthBetween` a population value | M2b `raceLengthBetween` (once per key over every profile), passed to `settingPool*` as a number; P0 step 2 wording; test |
| M3 R73's gate | P0 step 3 (`plans.race.set` carries `RoundRace` with a null setting; `'unknown'` only in a live race's assumptions and old `computedOn`); P1 decoder test; M5 `planning.ts` maps unset to null, no job while null; tests |
| M4 `linkedRaceLength` only in `readStoredSlices` | moved from P1 to M12 (`linked-race-length.ts`); `#storedSession` fills the row's own setting (P1 test); the dropped test |
| M5 one rule for this run's setting | M8 "The session's setting"; P0 `SessionSlice` comment; Global constraints |
| M6 sensitivities per setting | M7a; C7 `chainedInput` includes every ref any sensitivity names; test |
| M7 `settingPoolRate` | M2b: per-session counts with each setting's τs; test |
| M8 M5's scope | M5 Scope adds `planning.ts`, `test/planning/`, `as-of.ts`, `defaults.ts`; `raceOf`'s rule and test to P0 |
| M9 P0's port list | `PENDING_RACE` at `runner.ts:138`, `runner.ts:493`, `replay.ts:64`, `rebuild-service-types.ts:17`, `AsOfFixed.raceLength`, the about 40 fixture and test files |
| M10 R74–R76 in the catalogue | P0 step 2 (each `<key>#<rl>`'s own τs; one C86 rule for an absent value); P1 tests |
| R74 | P0 step 2, M2b, M7a step 1 |
| R75 | M12 `linkedRaceLength` (`dataError`), test; M7a |
| R76 | P0 `valueAt`; P1 test |

## Review of revision 14 (2026-11-24)

Three independent reviews of revision 14 (`2aafbef5`), as the approval round.

**What holds:**
- Applied: M1 (data-only `estimateGroup`, the order τs → groups → parent once), M3, M4, M5 in the bridge, M6, M7, M8 (scope), M9 (port list), M10/R76 (one rule in the resolver, `valueAt` and `decodeSnapshot`), and R75's `dataError` flag.
- The R0 walk is clean, and every walk-file change lands in P0 or P1.
- Shared files are edited in a set order, and no task runs before its producers.
- The user's saved plans still load.
- No contract gap and no risk to user data.

### The user's answers (plain text, 2026-11-24)

- **R77:** a per-setting kind-1 entry's pooled-key τs are learned over every linked session, each against the pooled value. It is M7a step 1b, with a test.
- **R78:** refined values reach the planning round through one more scheduler pass on the replay engine. The race assumptions, the race-length setting among them, are written into its live state at the replay's end (C62d's wording), and the forecast units take their outputs from that pass. No as-of form of the refined calculators.

### N. Findings for revision 15

**N1. R78 in M5 and M8.**
- **M5 (planning replay):**
  - at the end, write the race assumptions into the replay engine's live state (laps, `raceLength`, race forecast, fresh sets) and run one scheduler pass, forced, so every refined calculator recomputes;
  - `runAsOf(FORECAST_UNITS, …)` reads the refined outputs from that pass through `outputs`;
  - remove line 481's and line 591's claim that the as-of view carries the setting to the refined calculators.
- **M8:** "the setting from the live state" is the single rule (live race, planning's final pass; `'unknown'` reads pooled).
- **Test:** "a planning round with the setting `short`: the planning job's refined wear factor is `#short`'s".

**N2. R74's τs only for kind 1.** Line 213, M7a step 1 (line 535) and the P1 test declare and learn per-setting τs for every `isPerRaceLength` entry. Kind-2 and kind-3 entries on R68's list (`lossPerPct`, `fuelEffect`, `raceMode`, `wear-factors.tyre`, `.trackCorrection`) get none (math §3.2), and `estimateGroup` takes no τs for them.

**N3. `raceLengthBetween` for driver entries respects the cut.**
- It is held through `holders` by `driver:ai-population` and `driver:defaults` (as K9): the AI one is learned in the AI stage over AI drivers, the defaults one in the human stage over persons.
- R76's widening uses the role's own population's value.
- Test: "a person's per-setting data moves no AI `raceLengthBetween`".

**N4. `valueAt` needs the spread.** `valueAt(values, key, rl, between: number)`, or it takes `ProfilesView['values']` with the profile id. One profile's map does not hold the population's `raceLengthBetween`, so P1's R76 test cannot pass as typed.

**N5. P1's tests against R76.**
- Line 293 and two tests in line 295 still say "an absent one resolves to the pooled value". Reword both to R76's rule (pooled ± `raceLengthBetween`).
- `decodeRaceAssumptions` has no caller once `plans.race.set` carries `RoundRace`: drop it and its test, or name its caller. If it stays, it accepts `'unknown'`.
- M5's test "plans.race.set with 'unknown' is rejected" belongs to P1, where it already exists.

**N6. Saving a round without a setting.** `runner.save` (`runner.ts:473-490`) refuses only when laps are null. It also refuses while `raceLength` is null (R73: no job has run, so there is no plan to save). Test: "a round with laps but no race-length setting cannot be saved". This is the supervisor's reading of R73.

**N7. Paths.**
- `packages/analysis/src/shared/forecast-field/index.ts:160`.
- `apps/ui/test/shell/planning-commands.test.ts` (not under `apps/bridge/test`).

## Resolution of the review of revision 14 (Plan 2 revision 15, 2026-11-24)

Revision 15 applies N1–N7, R77 and R78. One reading is flagged to the user: N6, a planning round with laps but no race-length setting cannot be saved.

| Finding or decision | Where revision 15 applies it |
|---|---|
| N1, R78 | M5: the race assumptions written into the replay engine's live state, one forced scheduler pass, the forecast units read the refined outputs from it; test "a planning round with the setting short …"; M8's one rule (the live state's setting); the as-of claims removed |
| N2 per-setting τs kind 1 only | P0 step 2 doc; `estimateGroup`'s `taus`; M7a step 1; P1 test |
| N3 the cut for `raceLengthBetween` | P0 step 2 (held by both driver populations, each learned in its stage); M7a step 3; M2b test |
| N4 `valueAt` needs the spread | `valueAt(…, between)`, the role's own population's value |
| N5 P1's tests | R76 wording in P1's scope and tests; `decodeRaceAssumptions` removed (no caller once `plans.race.set` carries `RoundRace`); M5's duplicate test dropped |
| N6 saving without a setting | M5 `runner.save` refuses while `raceLength` is null; test |
| N7 paths | `analysis/src/shared/forecast-field/index.ts:160`; `apps/ui/test/shell/planning-commands.test.ts` |
| R77 | M7a step 1b; test; P0 step 2 |

## Review of revision 15 (2026-11-24)

Three independent reviews of revision 15 (`02efb736`), as the approval round.

**What holds:**
- N1–N7 are applied: M8's one live-state rule, kind-1-only τs, `raceLengthBetween` respecting the cut, `valueAt` with `between`, P1 reworded to R76 with `decodeRaceAssumptions` removed, `runner.save` refusing without a setting, and the paths.
- R77 is M7a step 1b, with its test.
- R78 is sound against the code:
  - the scheduler's state is alive inside the replay's synchronous `onEnded`, and `Scheduler.run` takes a `SchedulerInput` whose `live` can be a copy, so a pass needs no frame and appends no fact (C22, C24);
  - the replay's storage is the in-memory scratch database, and no sidecar is written;
  - the planning result stays outside the determinism hash (C38);
  - `scheduler.ts`, `as-of.ts`, `session-processor.ts` and `feed-pipeline.ts` are outside the walk.
- No contract gap and no risk to user data. No user decision is needed this round.

### O. Findings for revision 16

**O1. Where and how R78's pass runs** (M5, lines 571 and 595).
- **Where:** in `replayForPlanning`'s `onEnded` (`replay.ts:90`), before `planningInputFrom(asOfEnded(…))`. Not "the planning job": it runs in the main thread's `JobRunner` on a cloned input and never sees the replay engine.
- **How:**
  - a `SessionProcessor` method (`session-processor.ts`, M5's scope) runs one pass with a **copy** of the ended live state (laps, `settings.raceLength`, race forecast, fresh sets replaced) as the `SchedulerInput`'s `live`;
  - the runner's state is never mutated, and nothing under `state/` is written (C8, C78);
  - it is reachable only through the replay's `onEnded` hook, never on a live feed's ended session (`feed-pipeline.ts:1414-1429` is shared).
- **Forcing:**
  - `Scheduler.run` gains a `force` option (every registered calculator needed and due), added to the delegated `scheduler.ts` edit with a test;
  - the forced pass includes the `round:*` calculators: their `basis`/`profiles` triggers do not watch the setting.
- **Outputs:** `planningInputFrom` hard-codes `outputs: new Map()` (`analysis/src/shared/strategy-input/planning.ts:35`), so the pass's outputs would never reach `runAsOf`. Delegate that file to M5 by name, so the pass's outputs are kept.
- **Old path:** drop the leftover `as-of.ts` "raceLength override" from M5's scope line (R78 rejected the as-of path).
- **Tests:**
  - "the final pass appends nothing: projection lengths and the scratch storage are unchanged";
  - "a live feed's ended session runs no final pass";
  - M5's R78 test reads the pass's outputs exposed on `PlanningReplay` (in Plan 2 no forecast unit reads `refined:*` yet).

**O2. The planning pass must forecast the race as a new session** (math §3, §3.1; follows the spec, so no user decision).
- In the planning replay the qualifying is the live session, so `LiveOutput.live` is the qualifying's own session value: E, each `u_d,s`, warm-up and wear levels.
- The race is a **new** session. Its prior is "T + W ± √(τ_S² + var(W))" (math §3), i.e. `sessionValue(…, 'new')` with the live session counted as one more round observation, built with the race's session kind (race mode in the term, R45).
- Fix: M8's `LiveOutput` gains `next` (that value), and the planning pass reads `next`.
- Test: "planning: a qualifying at +600 ± 50 moves the race's field level ≈ +110, spread ≈ 479 (math §3); race mode's spread is in the term".
- This is the supervisor's reading of R78's "as in a live race": in a live race the qualifying is a basis session.

**O3. τs of a per-setting level.**
- `valueAt(values, '<key>.tauRound', rl)` builds a key that does not exist, and an absent per-setting τ's parent is its population's τ (R61), not pooled ± `raceLengthBetween`.
- Fix:
  - one helper `tausAt(values, key, rl)`: `<key>#<rl>.tauRound|tauSession` for a known setting (R74), the pooled key's (R77) for `'unknown'`;
  - name it in "One way per quantity", M8 and C7.
- Test: "a short race's level uses `#short`'s τs; an unknown setting the pooled key's".

## Resolution of the review of revision 15 (Plan 2 revision 16, 2026-11-24)

Revision 16 applies O1–O3. Readings flagged to the user: N6 (no save without a race-length setting) and O2 (the planning pass forecasts the race as a new session).

| Finding | Where revision 16 applies it |
|---|---|
| O1 where and how R78's pass runs | M5: in `replayForPlanning`'s `onEnded`, a `SessionProcessor` method with a copy of the ended live state, reachable only from the replay; M8's delegated `scheduler.ts` gains `force` (round calculators included), with a test; `planningInputFrom` delegated to M5 so the pass's outputs are kept; the as-of override dropped from M5's scope (P0's `asOfEnded` override carries the setting for the forecast units); tests: the pass appends nothing, a live feed runs no final pass, the outputs on `PlanningReplay`; M5 after M8 |
| O2 the race as a new session | M8 `LiveOutput.next` (`sessionValue(…, 'new')`, race kind); M5's pass reads `next`; M8 test (math §3's numbers) |
| O3 per-setting τs | `tausAt` (P0, body P1, test); One way per quantity; M8; C7 |

## Review of revision 16 (2026-11-24)

Three independent reviews of revision 16 (`eb5c4e09`), as the approval round.

**What holds:**
- Nothing blocks approval.
- O1–O3 are applied. O1 is contract-clean (C8, C22, C24, C38, C58, C62d, C78), and workable against the code:
  - `onEnded` is set only by `replay.ts:90`, so the pass stays off live feeds;
  - the session processor keeps its scheduler after the end;
  - `runAsOf` keeps the pass's outputs and overwrites only the forecast units.
- O2's numbers match math §3 (W ≈ 110 ms, prior spread ≈ 479 ms) and §3.1.
- The rules-version walk is clean: none of the edited planning or scheduler files is in it.
- One editor per file, and order kept (M5 after M8).

### The user's answer (plain text, 2026-11-24)

- **R79:** a planning round's qualifying counts as a round observation, with no special rule. Learning never reads a session of a round whose race is not stored complete, so a planned race's qualifying is not in any learned value. Planning on a past, complete round may count it twice; accepted.

### P. Findings for revision 17 (wording, no model change)

**P1. `force` takes a set and ignores the gates.**
- `Scheduler.run({ force: ids })`: the given calculators run in dependency order, ignoring `#needed`, cadence and `isAffected`. A calculator downstream of a failed one is still skipped.
- M5 passes the read closure of `FORECAST_UNITS` plus every `round:*` and `refined:*`, which keeps C49's "only what the job reads".
- Line 459 ("needed and due") and line 507 ("every registered calculator") are both replaced by this.
- M8 test: "force with a set runs exactly that set, `round:*` included, ignoring cadence and need".

**P2. The pass's input after `finish`.** `runner.finish` closes every span, and the scheduler never ran on that closing delta.
- The pass's situation is `situationAtEnd(history)`, as `asOfEnded` presents it.
- Its delta runs from the last scheduler pass's list lengths to now, with `finish`'s change tags, so incremental accumulators stay equal to from-scratch (C31.3).
- Alternatively, `force` re-runs `init` for incrementals. Say which.

**P3. The Monte Carlo draws the race's level as a new session.**
- `LevelDraw` gains `target: string | 'new'`.
- M8's `LiveOutput` gains `nextLevels`, built with target `'new'`, and the planning pass hands `nextLevels` to C7.
- C7 test: "with target 'new', a level's drawn mean and spread equal `next`'s (5 %)".
- `LevelDraw` is a P0 domain type, so it is fixed now.

**P4. `next`'s session kind.** `next` is always built with session kind race (a sprint is race kind too), so race mode's spread is in the term (R45). One line in M8.

**P5. M5's R78 test uses a toy kind-1 estimator** registered in the test (as M8's toy estimators), since `wear-factors` (E12) does not exist when M5 runs.

**P6. Smaller.**
- O2's test fixes T's spread at 0 and ν = 1000 to hit 479 (say so).
- Say which τ `tausAt`'s population fallback uses.

## Resolution of the review of revision 16 (Plan 2 revision 17, 2026-11-24)

Revision 17 applies P1–P6 (wording) and R79. P2's choice: the final pass's delta runs from the last pass's list lengths with `finish`'s change tags (incremental accumulators stay equal to from-scratch); `force` does not re-run `init`.

| Finding or decision | Where revision 17 applies it |
|---|---|
| P1 `force` takes a set | M8's delegated `Scheduler.run({ force: ids })` and test; M5 passes the read closure of `FORECAST_UNITS` plus every `round:*` and `refined:*` |
| P2 the pass's input after `finish` | M5: `situationAtEnd(history)`, the delta from the last pass with `finish`'s tags; test "an incremental calculator after the final pass equals from scratch" |
| P3 the race's level as a new session in the Monte Carlo | P0 `LevelDraw.target`; M8 `LiveOutput.nextLevels`; M5 hands them to C7; C7 test |
| P4 `next`'s session kind | M8: always race kind |
| P5 M5's R78 test | a toy kind-1 per-setting estimator registered in the test |
| P6 smaller | O2's test states T's spread 0 and ν 1000; `tausAt`'s fallback is the population profile's same `<key>#<rl>` τ |
| R79 | the user's answers (the O2 reading confirmed) |

## Check of revision 17 (2026-11-24, supervisor alone; wording-only changes)

P1–P6 and R79 are applied in `90d5b689`:
- **P1:** `force: ids`, ignoring the gates, with M5 passing the read closure of `FORECAST_UNITS` plus every `round:*` and `refined:*`.
- **P2:** the final pass takes `situationAtEnd` and a delta with `finish`'s change tags; it has a test.
- **P3:** `LevelDraw.target`, and the planning pass hands `nextLevels` to C7; C7 has a test.
- **P4:** `next` is always race kind.
- **P5:** M5's test uses a toy kind-1 estimator.
- **P6:** the O2 test fixes T's spread at 0 and ν at 1000, and `tausAt`'s fallback is the population's `<key>#<rl>` τ.

No leftover contradicting text. **Revision 17 is ready for the user's approval.**
