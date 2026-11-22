# Race model on profiles, Plan 2 of 3: estimators, consumers, checks (revision 6)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, adapted to this repo exactly as Plan 1 (`docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md` "How this plan runs"): every worker task runs as two separate `claude -p` processes (C82), a test worker, then an implement worker, each in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE`. Briefs follow `docs/tasks/_template.md`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** every value of the race model has its estimator. Each value is learned from stored sessions with a preview and refined live from the round's basis and this session, exactly through the model's levels. The bridge builds the run snapshot, the association and learning, and the garage panel shows them. Every consumer has its new path on refined values, and the chained Monte Carlo draw exists. Three diagnostics measure the result: the held-out check, the closure check, and scoring with given profiles. Nothing switches today's model off; Plan 3 switches, migrates and accepts.

**Architecture:** the same integration branch `race-model/integ`, ledger, launch command and progress page as Plan 1. The structure is the model's.

**The model.** A value of profile `p` in session `s` of round `w` is `θ_s = v + u_w + u_s`:
- `v` is the value, learned;
- `u_w ~ 0 ± τ_W` and `u_s ~ 0 ± τ_S` are its levels;
- for a driver value that can change, `v` also walks by `drift` per session driven (pooled-family entries only, decision 1).

τ and drift are parameters of the value's own variance model. They are learned by **the value's own estimator**, jointly with `v`, by marginal likelihood. Nothing outside it sets them (review K1).

**One meaning of "a value in a session", used everywhere.** Learning, the held-out check, refinement and the Monte Carlo all read an upstream value in session `s` as its session value `θ̂_s`: its posterior given the other sessions of its round, then that session's own observation (review K3, K5).
- An estimator has two operations:
  - `estimate` (learning, many sessions) gives `v`, τ and drift;
  - `observe` (one session) gives that session's own value with its spread and its sensitivities to the reads' session values (contract change 5).
- Levels are nested random effects (a driver's within its car's, a car's within the field's), declared once per entry (`levelsWithin`) and honoured by every `observe` (decision 9; review K4, V1, Y3).

**Uncertainty flows through the chain, never as independent totals, by one method** (review K6, V8):
- every value is held **conditionally**: its `own` spread given its reads at their values, plus its direct `sensitivities` to them (central secants, step = the read's own spread, so a non-linear estimator is linearised at the scale that matters);
- two layers, as the model is built: learned values `v` with sensitivities to learned reads; session values `θ_s` with sensitivities to the reads' session values (review K7);
- every total is a diagonal of one joint covariance over both layers (`chainCovariance`, M7a), computed in analysis code only (M8, C7, M7a), never in the bridge or a display (review V9);
- the Monte Carlo draws exactly that joint distribution, so its spread equals the refined values' by construction (review B3).

**Computation follows the change rate.** Per estimator:
- a **round calculator** (runs when the basis or the profiles in force change: the scheduler's new `basis` and `profiles` triggers, M8) gives the round value and each basis session's value;
- a **refined calculator** (live: per lap, stop or mini-sector) gives this session's value.

Both read exactly their estimator's reads, so the calculator graph is the chain (review A3, G1). The unit aggregate `<unit>-refined` is read only by consumers.

**Consumers** add new pure paths their units do not call yet. Where today's output type cannot hold the model's quantity, they get a new type and a new owner, never a reinterpreted field.

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5 (M9).

**Spec:**
- Design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`, revision 2: §6 levels, §8 the estimator table, §9 learning, §10 live refinement, §12 Monte Carlo, §13 checking, §14 snapshots, §15 the panel.
- Math `docs/superpowers/specs/2026-11-22-race-model-math.md`: §3 and §3.1 levels (as nested random effects, decision 9), §4 parents, §5 drivers, §6 zero points, §7 tyres, §8 the estimator, §9 learning (§9.6 drift), §10–§13.
- Keys `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`; decisions R1–R14; `docs/specs/2026-11-22-basis-profiles-planning.md` §2, §3; research 26 §7b, §7c.
- **Contract change 5** `docs/superpowers/specs/2026-11-22-race-model-contract-change-5-observe-and-start-snapshot.md` (approved and applied 2026-11-22) and **contract change 6** `docs/superpowers/specs/2026-11-22-race-model-contract-change-6-rebuild-yields.md` (draft: background rebuilds yield to a served session).
- The reviews this revision answers: `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` (findings A–D, K, F, G, V, Y and Z; each "Resolution" table maps a finding to its fix).
- **Interfaces as built:** handoff `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (not repeated).
- Contract `docs/architecture.md`: C3, C24, C26, C31, C32, C38, C39, C41, C43, C45, C47, C54, C55, C59, C60, C61, C62–C62d, C65, C73, C76, C80–C90.

## How this plan runs

Plan 1's "How this plan runs" points 1–6 and 9 apply unchanged. Changes:

1. **Before the first task:**
   - contract change 5 approved and applied (2026-11-22); contract change 6 approved and applied; the user approves the decisions below, then this plan, each explicitly, and gives an explicit go;
   - M11's fix round and Plan 1's H2 are done;
   - `git merge main` into `race-model/integ`.
2. **Progress page:** `progress.json` carries Plan 2's task ids as below.
3. **The check data** (S1):
   - every `pitwall profiles check|closure|learn` and `score` run of this plan reads `PITWALL_DATA_DIR=<ledger>/check-data`, a self-contained copy: database, profiles **and recordings**, copied with `cp --reflink=always` (btrfs copy-on-write: a true copy, no extra space; `/home` and the ledger are one btrfs volume), with the recording paths pointing into the copy (review V11). Never the user's `~/.local/share/pitwall` or `recordings/` (review F2);
   - the supervisor runs every check and pastes the reports into the task's report file;
   - one check, score or reprocess at a time, with `free -g` ≥ 6 GB first; durations and peak memory go in the run log (Q3 B).
   - After P0's R0 step, the rules version's walk reaches only the modules the log path imports (protocol, engine `frame`, `step`, `situations`, `recorders`, `log`, `runner`, `state`, `signals`, `util`, and the domain files they import by subpath). A change to one of them makes every session of the check data stale: the supervisor batches such changes (workers' requests included) and runs S1's rebuild before the next check.
4. **Merge order = chain order.** Tests and implementations run in parallel against fixture values. A task merges only once every estimator it reads is merged.
5. **The data checks are measurements, batched, not merge gates** (review V10):
   - one `pnpm pitwall profiles check --all` runs the chain over the folds once and reports every merged estimator, plain and `--from-neutral` (budget: ≤ 20 min each);
   - the supervisor runs it after every third estimator merge and at H3, and appends each estimator's rows to its task's report;
   - an estimator task is done when merged and its rows are reported.
   - The merge gate stays `checkEstimator` (recovery on simulated data) and `pnpm check`.
6. **Ready marker:** M5, M6, M7, M10, X1 and C7 merged → H3 at once. **End:** H4, then stop.
7. **Worker priority** when a slot frees (at most 8): R1 (alone, first, on main), then W1, M12, M2b, M8, M7a, then M5, M6, C1, C2, M7, M10, X1, C7. Next the pace chain in order (E3, E4, E5, E6, E7, E11, E8, E9), then the rest.

## Decisions for the user (reasons in the review's "Resolution" tables)

1. **Drift belongs to each value's own estimator, per entry kind, beside its τ** (replaces the user's 2026-11-21 Q4 "one drift value per profile"; review K1, K2, V4).
   - **Which entries:** only driver entries whose estimator is of the pooled-sessions family: `driver-pace.raceMode`, `fuel.burnFactor`, `race-interaction.racecraft` and `wet-pace.kappa`, each with `<key>.drift.ai` and `<key>.drift.human` (population entries like its τs, in the entry's unit per √(session driven)); and the two nested ones, `driver-pace.offset` and `wear-factors.driver`, whose drift sits in their level-components block (decision 9).
   - **How it is learned:** the pooled family's statistic is the per-session list (`y_i`, `var_i`, round), and `combine` and `subtract` stay concatenation and removal. Ages enter only in `estimate`, from `ctx.ages` (sessions driven between each session and the newest), so they never sit in a cached statistic. The marginal likelihood is a Kalman filter over each profile's ordered sessions, the random walk and the round and session levels inside, multiplied over every profile of the kind (the τs and drift are population entries). With two or more hyperparameters it is maximised with boundary-avoiding log-normal priors on the log scale (Chung-type penalised marginal likelihood, which design §6 names beside the grid), and the spreads come from the Hessian (Laplace). A single τ keeps M2's grid posterior (M2b; review Y4). The two nested entries, `driver-pace.offset` and `wear-factors.driver`, learn their drift in their level-components block (decision 9).
   - **Not drifting**, a declared limit of the model: stop time, the mistake rates and sizes, imperfection (robust or rate families), and every car, track and tyre value (cars, tracks and tyres change only at a game version, the drift break; career-mode development is out, R8).
   - Declared default 0 with a wide prior. `Profile.drift` goes.
   - **Why per kind:** one value per profile would apply across entries of different units and couple every estimator of a profile into one circular fit. What this gives up: one person drifting faster than another, which two or three persons' few sessions could not identify anyway.
2. **The field levels are the track base's own levels:** `session-levels.tauW` and `.tauS` become `session-levels.base.tauRound` and `.tauSession`.
3. **One method for every spread:** conditional `own` plus direct sensitivities by central secants (step = the read's own spread), and every total is a diagonal of one joint two-layer covariance (`chainCovariance`). No multiple imputation and no refits, so M2's `rubin` goes. This replaces revision 3's refits for non-linear estimators (review V8) and revision 1's 20-draw regression (A10). **Provenance records every value an estimate used** (review Z2): its reads, its parents, its level τs and drift, and every population value held in one-profile learning, by `ValueRef` and fingerprint. Relearning a population flags every member value learned against the old one.
4. **A stop's cost gets its own owner, `stop-cost`** (review B1).
5. **Imperfection gets its own output type**, `CarImperfection`.
6. **Weather becomes a fact list** (W1). Wetness is measured raw (C8's `wetnessObservations`, review K8).
7. **Stale sessions rebuild from bridge start, while no session is served** (contract change 5, as amended by contract change 6, review V6). Waited-for sessions rebuild first, also during a served session.
8. **Dry and wet laps by the game's own statements: its weather and its AI drivers' tyre choice** (review V3, Y1, Y2, Z3, Z4).
   - A lap is **dry** when both hold:
     - the session's current weather (`m_weather`, the Session packet's own field, never the forecast's rain chance) has stayed below light rain in every weather record at or before it;
     - no AI-driven car is on an inter or a wet tyre on that lap.
     The game's AI picks tyres by the game's own track water, so a session starting on a wet track under `overcast` is not dry (Z3).
   - **Each tyre is learned in the regime it is used in** (Z4):
     - slick entries (E3–E12, E14 for slicks) learn from dry laps, where `w` = 0 by definition;
     - inter and wet entries (their warm-up, wear factor, track corrections, the inter carcass heat term of E13) learn from laps where `w` is observed: slick and inter laps in the same lap, `w` from `wetnessObservations`, which reads the dry-learned slick pace. This is the identification limit design §7.4 already names: no `w`, no inter or wet learning;
     - an inter or wet lap on a dry track (a human's choice) teaches nothing: it is outside both regimes;
     - fresh offsets come from the game's `lapDeltaTime` (E3), which states them for every set without a lap.
   - E13's drying wear, E19 and E20 learn from the laps with observed `w`.
   - No estimator reads a wetness estimate to decide dryness, so the chain has no cycle.
   - M3's `dryLap(lap, weather, laps)` and `observedWetLap(lap, …)` (P0, delegated) are the two rules.
9. **Levels are nested random effects, centred by their priors, not hard zero points** (replaces math §3.1's and design §6's "each level has a zero point" for levels; values keep their zero points: `car-sum-0` and the rest; review Y3, V1, K4).
   - A level is `0 ± its τ` by its prior. Nesting is declared per entry (`levelsWithin`): a driver's levels sit within its car's, a car's within the field's (`T`'s), a driver's wear level within the compound's correction.
   - The containing entry's observation counts the members' levels as noise (its variance + τ_member²/n_members). A member is observed against the container's session value, so the posterior splits a shared swing by the τs.
   - One AI driver at +x moves the car's session level by `τ_c² / (τ_c² + τ_d² + m²) · x`, not by all of x (about 0.16² / (0.16² + 0.37²) ≈ 16 %, math §3.1's measured τs). Two AI teammates sharing +x move it more.
   - A hard Σ = 0 over one or two members put one driver's whole swing into the car (Y3) and, with a person as a member, let human laps move AI values (V1).
   - The cut stays: container and AI levels come from AI frames only; a person is observed against them afterwards.
   - **Variance components before values** (review Z1). The τs of a nesting (container and members, session and round) and the members' drift are one variance model. Car and driver session levels separate only through AI teammates' covariance, and drift only through the age gaps. So each nesting gets one **level-components block** that learns them from the AI drivers' field-relative session deviations, with each driver's value integrated out as a random intercept. It needs no car or driver value:
     - `pace-levels.components` (unit `pace-levels`, E21): `pace-levels.car.tauSession`, `.car.tauRound`, `.driver.tauSession.ai|.human`, `.driver.tauRound.ai|.human`, `.driver.drift.ai|.human`; reads `tyre-pace.*`, `track-evolution.fuel-evolution`;
     - `wear-levels.components` (unit `wear-levels`, E22): `wear-levels.correction.tauSession`, `.correction.tauRound`, `.driver.tauSession.ai|.human`, `.driver.tauRound.ai|.human`, `.driver.drift.ai|.human`; reads `wear-factors.tyre`.

     Every container and member estimator reads its block in `reads`, so `chainOrder` and the guarded view see the τs (C41). The chain runs E3, E4, E21, E5, E6, E7, E11, E8 … and wear-factors.tyre, E22, the corrections, the driver factor. The keys replace the generated `<key>.tauSession`/`tauRound`/`drift` of those entries, through an explicit `EntryDeclaration.levelKeys` (P0). The human τs are solved inside the block after the AI ones (the cut).
10. **R1 runs on main** (review V7): the contract is on main, so the code it binds is adapted there first and merged into `race-model/integ` from main.
11. **One bridge per data dir, and diagnostic CLIs are clients of its one rebuild service** (C61; review Z5). Today a second bridge already refuses to start, because `drivers/.lock` is held (`apps/bridge/src/drivers/persons.ts:49`). R1 generalises that rule to `<data dir>/bridge.lock`. Beside a running bridge, `reprocess`, `score`, `profiles check|closure|learn` and research scripts through the storage modules rebuild nothing themselves: they ask the bridge (a `rebuild.request` message), which treats their sessions as waited-for, and they read once those are current. So nothing in today's workflow refuses.

## The user's answers to the handoff's questions (2026-11-22)

Q1 B (track files keep their total-loss fields; lane-loss defaults stay wide); Q2 one family τ, `rating-slope.family.tauBetween`; Q3 B (checks with `--track` first, peak memory logged, a fix only within 2 GB of free memory); Q4 B (each car's own values from its own feed); Q5 A (F4's slicer as built); Q6 (b) (diagnostic CLIs refuse to rebuild beside a running bridge).

## Global constraints

- Plan 1's global constraints all hold:
  - contract first (C0);
  - supervisor-owned files (C78);
  - tests touch no profile files, statistics cache, storage or `PITWALL_DATA_DIR` beyond a temporary dir they made (C84);
  - scripts read projections;
  - old-mechanism names are never reused (handoff §8);
  - profile data names sessions by `SessionRef`;
  - keys never change meaning once in a profile file;
  - commits carry the `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` trailer.
- **Nothing in this plan changes a run's output.** Only estimator units read `round:*` and `refined:*` outputs; consumers add paths their units do not call. `pnpm check` runs before every merge; `pnpm test:acceptance` waits for Plan 3.
- **Never hardcode what we learned.** Declared defaults are F8's; research numbers are only `expected` values.
- **One way per quantity:**
  - neutralisation only through `lap-classes` and `shared/neutralised.ts`;
  - span coverage only through the projection module;
  - roles only through `roleFramesOf`, `driverRoleAt` and `profileFor`;
  - a car's own values only through `carSource`;
  - frames never compared across feeds (two feeds join only by car and lap number);
  - a value in a session only through `sessionValue` (M8);
  - a value's total spread only through `chainCovariance` (M7a);
  - wetness per lap only through `wetnessObservations` (C8);
  - a dry lap only through `dryLap` (decision 8);
  - a round calculator's rerun only through the scheduler's `basis` and `profiles` triggers (M8).
  Every brief names these.
- **Replays, rebuilds and checks write nothing beside a recording** (C59: sidecars are written by live sessions only).
- **Speed targets** (each a `*.budget.test.ts` in the task that builds it):
  - a refined calculator ≤ 2 ms per pass (mean over lap 70 of the long-race builder, 70 laps × 20 cars, **with three full basis sessions loaded**);
  - a round calculator ≤ 150 ms per run (three full basis sessions; it runs only on decisions);
  - one profile learned over the check data ≤ 60 s; fit-everything ≤ 10 min;
  - one `profiles check --all` ≤ 20 min on the check data (the supervisor measures it; M7a has the synthetic budget);
  - the chained draw ≤ 0.3 ms per simulated race for 200 values.

## Review focus

1. **A basis session the value already rests on** (a practice learned before a round named it): it enters refinement only as history, never twice. Pinned in M8.
2. **An AI ↔ human handover mid-session:** every lap goes to the role its frames have, in its own feed's frame numbers. Pinned in M8, M12 and E11.
3. **A profile with no data of its own** (a new AI driver, an unseen compound, a person's first session): the learned value is its parent ± τ_between (C86); the refined value is the snapshot value widened by its levels; never 0. Pinned by `checkEstimator` and in M8.
4. **The first session after a code change in the log path:** frames flow, `view.profiles` is `notApplicable` until the sessions the snapshot reads are rebuilt, and the start snapshot enters at a recorded position that a replay repeats. Pinned in M5 and M6.
5. **A teammate pair sharing a bad car day, a lone AI driver's bad day, and a person's bad day beside an AI teammate:** the first goes mostly to the car's session level; the second is split between driver and car by their τs, never all to the car; the third stays the person's and moves no AI value. Pinned in E11, M8 and, for wear, E12.
6. **A session that turns wet:** its laps after the first rain teach no dry pace, and no estimator reads a wetness estimate to decide it. Pinned in P0's `dryLap` tests and E11.

## Wave 0 (contract change 6 applied; R1 on main first; then P0's other steps)

### Task P0: Plan 2's contracts (supervisor; may delegate to one in-process agent, C78)

**Files:**
- Contract change 5 is applied (main `4571857f`); contract change 6, word for word: `docs/architecture.md`, `docs/decisions/0015-the-pitwall-contract.md`.
- Domain: `packages/domain/package.json` (subpath exports), `packages/domain/src/{profiles,records,forecast}.ts`, `packages/domain/src/analyses/{stop-cost,imperfection}.ts` (new).
- Engine core:
  - the log-path modules' domain imports (R0);
  - `packages/engine/src/log/types.ts` and the projection module (the `weather` list);
  - the change-tag registry (C40);
  - `packages/engine/src/calc/estimator-types.ts`.
- Bridge: `apps/bridge/src/storage/` (the `weather` list's reader and writer, generic rows, C60); `apps/bridge/src/storage/rules-version.ts` (R0's test only).
- Contracts: `packages/contracts/src/topics/profiles.active.ts`.
- Analysis:
  - `packages/analysis/src/shared/slices/` (`carSource`, `dryLap`, delegated);
  - `packages/analysis/src/shared/estimation/impute.ts` (deleted: `rubin`, decision 3);
  - `packages/analysis/src/{rating-slope,pit-loss,fuel,wear-terms,wear-factors,session-levels,driver-pace}/entries.ts`;
  - `packages/analysis/src/shared/entries/` (generator: `refined`, `drift`, `levelsWithin`, `levelKeys`); `packages/analysis/src/{pace-levels,wear-levels}/entries.ts` (new units, entries only).
- `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
- The C82 ports these ripple into: `apps/bridge/src/profiles/{store,validate}.ts`, `packages/engine/test/support/{toy-estimators,profile-values}.ts`, `packages/analysis/test/shared/{entries,estimation/impute}.test.ts`, M11's `check/` literals.

Every domain, engine-core and storage change of Plan 2 is made here, in one commit, so the check data is rebuilt once (review D3, F4).

- [ ] **Step 1: contract change 6**, word for word, into `docs/architecture.md` and ADR 0015, on main; commit `docs: contract change 6 (background rebuilds yield to a served session)`. (Contract change 5 is already applied.)
- [ ] **Step 2: R0, the rules version covers the log path only** (C90: "every module that can change log").
  - Today the log path imports `@pitwall/domain`'s index, so the walk reaches all of `domain` (analysis output types included: `analyses/*`, `profiles.ts`, `forecast.ts`).
  - `packages/domain/package.json` exports subpaths (`"./*": "./src/*.ts"`). Every module in the walk's entries' import closure imports the domain by subpath (`@pitwall/domain/records`, …), never the index. A depcruise rule `log-path-imports-domain-by-subpath` keeps it.
  - Test (`apps/bridge/test/storage/rules-version.test.ts`, C90): "changing `packages/domain/src/analyses/forecast-score.ts` does not change the rules version; changing `packages/domain/src/records.ts` does".
- [ ] **Step 3: domain** (`profiles.ts`, review A6, A7, A8, K1):
  ```ts
  /** One value of one profile: what sensitivities and read fingerprints are keyed by (a driver value reads several compounds' and cars' values of one key). */
  export type ValueRef = `${ProfileId}|${EntryKey}`;
  // ProfileValue.sensitivities: Record<ValueRef, number>   // direct: ∂ this value / ∂ each learned value it read (never totals)
  // ValueSource 'learned': sessions: { ref: SessionRef; stats: string /* fingerprint of the session's statistic */ }[]; reads: Record<ValueRef, string>
  // Profile: `drift` removed
  // EntryDeclaration gains:
  //   refined: boolean                    // false for τ, drift and ratings entries: hyperparameters and game statements, never refined from one session (review D2)
  //   levels.drift: boolean               // the four non-nested pooled driver entries of decision 1 (raceMode, burnFactor, racecraft, kappa): generates <key>.drift.ai | .human
  //   levelsWithin?: EntryKey               // the entry whose session value contains this one's levels (decision 9): driver-pace.offset → car-pace.offset → session-levels.base; wear-factors.driver → wear-factors.trackCorrection
  //   levelKeys?: { round?: EntryKey; session?: EntryKey; drift?: EntryKey }   // where a nested entry's τs and drift live (a level-components block's keys, Z1); absent → the generated <key>.tauRound / .tauSession / .drift
  //   ValueSource 'learned'.reads: every value the estimate used, by ValueRef: reads, parents, level τs and drift, held population values (Z2)
  // RunSnapshots gains: startAt: number | null   // the record index the start snapshot entered at (null while none has)
  ```
  - `records.ts`: `WeatherRecord = { frame: FrameNumber; at: Ms; weather: Known<number> /* the Session packet's current m_weather, 0 clear … 5 storm */; trackTempC: Known<number>; airTempC: Known<number> }`. No forecast field: a forecast's rain chance is not rain (Y1).
  - `forecast.ts`: `ChainedValue = { ref: ValueRef; value: number; own: number; df: number; sensitivities: Record<ValueRef, number>; block?: { id: string; covariance: Record<ValueRef, number> } }`, `LevelDraw = { ref: ValueRef; tauRound: number; tauSession: number; observations: { session: string; value: number; variance: number; sensitivities: Record<ValueRef, number> }[]; live: boolean }`, and `StartingPoint.profileDraws?: { values: ChainedValue[]; levels: LevelDraw[] }`.
  - `analyses/stop-cost.ts`: `StopCost = { laneMs: Known<Ms>; stationaryMs: Known<Ms>; inLapShare: Known<number>; spreadMs: number }`, `StopCosts = Record<CarId, Record<StopCondition, StopCost>>` (the car's driver role at the frame).
  - `analyses/imperfection.ts`: `CarImperfection = { scale: Known<Ms>; shape: Known<number>; bigRatePerLap: Known<number>; bigSize: { medianMs: Known<Ms>; sigmaLog: Known<number> }; retireRatePerLap: Known<number> }`.
- [ ] **Step 4: engine core and storage: the `weather` fact list** (review F4):
  - `Lists` gains `weather: WeatherRecord[]` (`packages/engine/src/log/types.ts`);
  - the projection module skips voided entries as for every list (C27);
  - change tag `weather` (C40);
  - storage reads and writes it as generic rows (C60: rows, not tables).

  W1's recorder appends to it.
- [ ] **Step 5: contracts:** `ProfilesActive` gains `waiting: number` (stored sessions the start snapshot still waits for; 0 once it entered).
- [ ] **Step 6: engine, the estimator** (`estimator-types.ts`):
  ```ts
  export type Observation =
    | { kind: 'normal'; value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }   // sensitivities: to the reads' session values θ̂_s (never to learned v)
    | { kind: 'counts'; events: number; exposure: number };
  export type BlockObservation = { kind: 'normalBlock'; refs: ValueRef[]; values: number[]; covariance: number[][]; df: number; sensitivities: Record<ValueRef, Record<ValueRef, number>> };
  // Estimator<S> gains:
  /** One session's own value of each entry it concerns, θ_s = v + u_w + u_s, for the profiles the session's roles name (contract change 5); `read` gives the reads' session values in that session. A container entry's observation counts its nested members' levels as noise (decision 9). */
  observe(s: S, read: ReadValue, ctx: EstimatorCtx): { values: Record<ValueRef, Observation>; blocks: BlockObservation[] };
  // EstimatorCtx gains: ages?: (profile: ProfileId, session: SessionRef) => number   // set at estimate time by the chain runner: sessions driven between that session and the newest (drift, decision 1); measure never reads it
  // SessionSlice.ownFeeds: readonly { car: CarId; projection: Projection; roleFrames: { ai: FrameRange[]; human: FrameRange[] } }[]   // in that feed's own frame numbers (review A4)
  ```
  `shared/slices/`: `carSource(slice, car): { projection; roleFrames }`: the car's own feed's projection and role frames as a pair if present, else the slice's.
  `shared/slices/` (decision 8):
  - `dryLap(lap, weather, fieldLaps, roleOf): boolean`: every weather record at or before the lap's frame has a known code below 3 (light rain), and no AI-driven car is on an inter or wet tyre in that lap;
  - `observedWetLap(lap, fieldLaps): boolean`: not dry, and slick and inter laps both run in that lap (so `w` is observed).

  Tests: "the first lap after rain starts is not dry"; "a lap after the rain stopped is still not dry"; "a session starting under overcast with the AI field on inters is not dry" (Z3); "a human's inter lap in a dry session is neither dry nor observed-wet"; "a session without weather records gives no dry laps" (unknown is not dry, C3).
- [ ] **Step 7: delete M2's `rubin`** with its tests (decision 3; C82: a deleted mechanism's tests go with it).
- [ ] **Step 8: the catalogue:**
  - **Estimator ids that split** (C62a):
    - `pit-loss.lane-loss` → `-green`, `-vsc`, `-sc`;
    - `fuel.neutralised` → `fuel.sc-burn`, `fuel.vsc-burn`;
    - `wear-terms.neutralised` → `-sc`, `-vsc`;
    - `wear-factors.track-correction-compound` → `wear-factors.track-correction-<id>` for 16–22, 7, 8.
  - **Blocks**, with `blockBecause`:
    - `track-evolution.fuel-evolution`: "in a race fuel and evolution both run with the lap number";
    - `session-levels.levels`: "rounds differ by track base, round level and lobby difficulty at once";
    - `imperfection.distribution`: "scale and shape are two parameters of one fitted distribution of the same losses".
  - **Keys:**
    - Q2: `rating-slope.family.tauBetween` replaces the three per-kind `tauBetween`;
    - decision 2: `session-levels.base` gets levels `{ round, session, between }`; `session-levels.tauW` and `session-levels.tauS` go, and their generated `session-levels.base.tauRound` and `.tauSession` take their defaults, expected values and estimators;
    - decision 1: `driver-pace.raceMode`, `fuel.burnFactor`, `race-interaction.racecraft`, `wet-pace.kappa` get `levels.drift: true`, generating `<key>.drift.ai` (holder `driver:ai-population`) and `<key>.drift.human` (holder `driver:defaults`), unit = the entry's unit, declared `0 ± <the entry's tauSession default>` (`from: neutral`, "no walk until learned"), estimator = the entry's, `refined: false`;
    - decision 9 (Z1): new units `pace-levels` and `wear-levels` (entries only, estimators in E21, E22) with the keys decision 9 lists, all `refined: false`, population holders as their kind (`car:population`, `track:population`, `driver:ai-population`, `driver:defaults`), declared neutral (τ wide, drift 0 ± the τ default); `car-pace.offset`, `driver-pace.offset`, `session-levels.base` (its car members' τ), `wear-factors.trackCorrection` and `wear-factors.driver` name them in `levelKeys`; their generated `.tauSession`, `.tauRound`, `.drift` keys are not generated.
  - **Level nesting** (decision 9): `driver-pace.offset` within `car-pace.offset`; `car-pace.offset` within `session-levels.base`; `wear-factors.driver` within `wear-factors.trackCorrection`. Entry-keys gains a "Levels" table; the design's §6 and the math's §3.1 get a note that levels are nested random effects (decision 9).
  - **Rules:**
    - `refined: false` on every τ, drift and ratings entry;
    - a counts entry declares no levels;
    - `ratings.game-stated` has no `Estimator`.

  `pnpm gen:entries`; the entry-keys document updated in step.
- [ ] **Step 9: verify and commit.** `pnpm gen && pnpm vitest related <changed files> --run --maxWorkers=3`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise`; commit on integ `feat(domain): Plan 2 contracts: observe, value refs, own feeds, drift per entry, nested levels, weather list, rules version on the log path (race model P0)`. Step 1 goes on main; the rest on integ after `git merge main`.

### Task R1: one rebuild service from bridge start, yielding to a served session (worker, on **main**; the first code task, C0)

Contract changes 5 and 6 changed C61 on main. Today `apps/bridge/src/storage/rebuild-service.ts` rebuilds a stale session only when a reader needs it, and `apps/bridge/src/cli/serve.ts:223` rebuilds nothing at start. C0 adapts existing code before any further code. The contract is on main, so R1 branches from main, merges to main, and reaches `race-model/integ` by `git merge main` (decisions 10, 11; review V7).

**Scope:**
- `apps/bridge/src/storage/{rebuild-service,stale-sessions,data-lock,rebuild-client}.ts` (`data-lock.ts`, `rebuild-client.ts` new);
- `apps/bridge/src/cli/commands/{reprocess,score}.ts`;
- delegated: `apps/bridge/src/cli/serve.ts`, `apps/bridge/src/ws/server.ts` (the message), `packages/contracts/src/messages.ts` (supervisor-owned: `rebuild.request`);
- tests `apps/bridge/test/storage/{rebuild-service,data-lock,rebuild-client}.test.ts`.

**Interfaces:**
- **The lock** (`data-lock.ts`): `holdBridgeLock(dataDir: string, o?: { waitForExitMs: number /* 10 000 */ }): () => void`.
  - It writes `<data dir>/bridge.lock` with the pid. `serve.ts` takes it at start, generalising today's `drivers/.lock` rule (`drivers/persons.ts:49`).
  - It throws, naming the lock and the pid, while another live process holds it, so a second bridge refuses as it does today.
  - It waits up to `waitForExitMs` for a holder that is exiting (`pitwall dev`'s restart).
  - `bridgeHolds(dataDir): { pid: number; wsPort: number } | null`; a stale lock (dead pid) counts as none.
- **The queue** (`RebuildService`):
  - `startBackground(sessions /* every stale complete session, newest first */)`, one at a time, off the frame thread (C58);
  - `prioritise(refs)`: waited-for first;
  - `setServing(serving)`: background work starts only while no session is served (contract change 6); waited-for work runs in both states.
  - **A background rebuild in flight is never cancelled by serving**: it finishes (one thread, one recording). It is pre-empted only by a waited-for rebuild, which cancels it, discards its staged copy, and puts it back at the queue's front (review Y6, Z6). So each pre-emption needs a waiter, and no restart loop starves the head.
- **Clients** (`rebuild-client.ts`; decision 11): a process without the lock beside a live holder never rebuilds. `ensureCurrent(dataDir, refs): Promise<void>` sends `{ kind: 'rebuild.request'; sessions: SessionRef[] }` to the holder's WebSocket (`bridgeHolds().wsPort`), which prioritises them as waited-for and answers when they are current. With no holder, the process opens its own rebuild service and takes the lock for that time.
  - `reprocess` beside a bridge requests every stale session and waits;
  - `score` requests what it reads;
  - Plan 2's `profiles` commands use the same client (M12).

- [ ] **Test phase:**
  - "at bridge start with no session served, every stale complete session is rebuilt, newest first";
  - "while a session is served no background rebuild starts; a waited-for one does";
  - "serving starts mid-rebuild: the background rebuild finishes";
  - "a waited-for request pre-empts it: staged copy discarded, stored session unchanged, it goes back to the front and completes later";
  - "a second bridge on the data dir refuses to start, naming the lock";
  - "pitwall dev's restart waits for the old child's lock";
  - "a stale lock (dead pid) does not block";
  - "reprocess and score beside a running bridge ask it and wait; they rebuild nothing themselves; their output equals a run without the bridge";
  - "a rebuild writes nothing beside the recording".

  FAIL; commit.
- [ ] **Implement phase:** PASS; the comments at `rebuild-service.ts:2` and `serve.ts:223` state the new rule; commit; `pnpm check`; merge to main; `git merge main` into integ.

### Task W1: the weather recorder (worker, `packages/engine/src/recorders/weather/`; after P0)

**Scope:** `packages/engine/src/recorders/weather/` and its tests `packages/engine/test/recorders/weather.test.ts`. P0 made the list, its projection, its change tag and its storage; the recorder registry entry is delegated.
- A step 3 recorder (C10) appends a `WeatherRecord` to `weather` at the first frame with weather known and at every frame any of its three fields changes.
  - Values come from live state, which step 1 writes from the Session packet (C8; weather is a value, C12).
  - Session-wide, so no realism applies.
- [ ] **Test phase:**
  - "one record at the first known weather";
  - "a change of the current weather code appends one record, an unchanged frame none";
  - "a flashback voids the records after its target (C27)";
  - "shuffle within step 3 gives identical logs" (C11);
  - a rain fixture segment.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit. (It changes the rules version, so it merges before S1.)

### Task S1: the check data (supervisor; after P0 and W1 are merged, and again after any later change in the rules version's walk)

- [ ] **Copy, self-contained** (review F2), with the user's bridge stopped:
  - `pitwall.db` (with `-wal`, `-shm`) and `profiles/` from `~/.local/share/pitwall` into `<ledger>/check-data/`;
  - the recordings as hard links (`cp -al recordings <ledger>/check-data/recordings`; 2.6 GB, no extra space);
  - `sessions.pwrec_path` rewritten to the copy's paths, by a script kept in `~/dev/personal/pitwall-research/race-model-check-data/relocate.ts` (memory: aux tools separate), which opens the copy's database with `better-sqlite3` and checks every new path exists.
- [ ] **Rebuild:** `PITWALL_DATA_DIR=<ledger>/check-data pnpm pitwall reprocess` (schema 7 → 8, every session rebuilt with W1's recorder), `free -g` first. The reprocess writes nothing beside a recording (Global constraints); a test of M5's pins it. Log duration and peak memory.

### Task M12: check-harness follow-ups (worker, `apps/bridge/src/profiles/`)

**Scope:**
- `apps/bridge/src/profiles/{check,slices.ts}` (new: `slices.ts`);
- `apps/bridge/src/cli/commands/{profiles,score,reprocess}.ts`;
- delegated: `apps/bridge/src/storage/weekend-repository.ts` (`weekendIds()`);
- tests in `apps/bridge/test/profiles/`, `apps/bridge/test/cli/`.

**Interfaces:**
- Consumes: M11 as built (fix round merged: `meanAbs`, `coverage80` are `Known<number>`); P0's `ownFeeds`, `carSource`, `Observation`; M3's `feedOf`, `sliceOf`, `rounds`, `finalBasis`.
- Produces:
  ```ts
  // slices.ts: the one reader of stored sessions as slices (checks, closure, learning)
  export type StoredSliceSet = { sessions: HeldOutSession[]; skipped: { ref: SessionRef; why: 'stale' | 'noRecording' | 'incomplete' }[] };
  export async function readStoredSlices(o: ReadCheckOptions & { association: (ref: SessionRef, slots: StoredSlots) => Association }): Promise<StoredSliceSet>;
  //   per session uid + weekend id: projection of feedOf's feed; ownFeeds = every other feed's player car with its projection and its roleFramesOf on that projection
  // held-out.ts: `measured` is now observe(measure(session)) (contract change 5), not estimate(measure(session))
  export type HeldOutRow = { …as built; role: 'ai' | 'human' | 'none' };
  export type HeldOutResult = { …as built; byRole: Record<'ai' | 'human' | 'none', { meanAbs: Known<number>; coverage80: Known<number>; n: number }> };
  ```
- [ ] **Test phase** (temporary data dirs):
  - "own feeds: a car's realism-hidden fuel comes from its own feed, its role frames in that feed's frame numbers"; build feed B's frame numbers offset by 10 000 from feed A's (review A4);
  - "own feeds join the field by car and lap number only";
  - "two feeds still count once";
  - "byRole splits AI and human rows" (§7a);
  - "measured is observe's value";
  - "with a bridge holding the data dir, profiles check asks it for the stale sessions through R1's client and checks once they are current";
  - "weekendIds lists each weekend once".

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M2b: drift, nested levels and the joint covariance (worker, `packages/analysis/src/shared/estimation/`; after P0)

Built before the drifting estimators, E21 and E22 (C81: shared before parallel workers; review V4, Y4, Z1).

**Scope:** `packages/analysis/src/shared/estimation/{penalised,pooled-drift,nested-levels,chain-covariance}.ts`, tests `packages/analysis/test/shared/estimation/`.
- **Interfaces:**
  ```ts
  /** ≥ 2 hyperparameters (design §6: grid posterior or Chung-penalised): MAP on the log scale with log-normal priors (no boundary at 0), quasi-Newton, spreads from the Hessian; one hyperparameter → M2's grid. */
  export function penalisedMarginal(logLik: (logTaus: Float64Array) => number, priors: readonly TauPrior[]): { median: number[]; lo: number[]; hi: number[]; cov: number[][] };
  /** The pooled family with a random walk: the statistic is the per-session list, so combine and subtract stay concatenation and removal (exact). */
  export type PooledSession = { profile: ProfileId; session: string; round: string; y: number; v: number };
  export const pooledDrift: Mergeable<{ sessions: PooledSession[] }> & {
    estimate(s, priors: (profile: ProfileId) => Prior, tau: { session: TauPrior; round: TauPrior }, drift: TauPrior, age: (profile: ProfileId, session: string) => number, hold?: { tauSession: number; tauRound: number; drift: number }): PooledDriftEstimate;
  };
  //   per profile a Kalman filter of v_t over its sessions ordered by age (walk variance drift² per session driven, round and session levels inside), the log-likelihoods summed over the profiles of the kind;
  //   (τ_S, τ_W, drift) by penalisedMarginal (review Y4: no 3-D grid); each profile's value and spread given them;
  //   `hold` given (one-profile learning, Y7): no grid; the population's saved τs and drift used as they are
  /** A nesting's variance components (decision 9, Z1): members' field-relative session deviations, each member's value a random intercept integrated out; teammates' covariance separates container from member. */
  export type NestedSession = { container: ProfileId; member: ProfileId; role: 'ai' | 'human'; session: string; round: string; y: number; v: number };
  export const nestedLevels: Mergeable<{ sessions: NestedSession[] }> & {
    estimate(s, priors: { container: { session: TauPrior; round: TauPrior }; member: { session: TauPrior; round: TauPrior; drift: TauPrior } }, age: (member: ProfileId, session: string) => number): NestedLevelsEstimate;   // AI members first, human τs after with the AI ones fixed
  };
  export type NestedLevelsEstimate = { container: { tauSession: TauPosterior; tauRound: TauPosterior }; member: Record<'ai' | 'human', { tauSession: TauPosterior; tauRound: TauPosterior; drift: TauPosterior }> };
  export type PooledDriftEstimate = { values: Record<ProfileId, { value: number; spread: number; df: number }>; tauSession: TauPosterior; tauRound: TauPosterior; drift: TauPosterior };
  /** One joint covariance over both layers (decision 3): learned values (own, direct sensitivities to learned reads, block covariances) and session values (own given v and the reads' session values, sensitivities to those). */
  export function chainCovariance(learned: readonly ChainedValue[], levels: readonly LevelDraw[], refs: readonly ValueRef[]): number[][];
  ```
- [ ] **Test phase:**
  - "combine is concatenation, subtract removes exactly";
  - "a planted walk of 0.2 per √session over 20 sessions is recovered, τ_S at its planted value";
  - "no walk: drift's posterior median below its prior's median";
  - "ages that change with a new session change the estimate, never the statistic";
  - "chainCovariance: under Σ C_c = 0 the sum of every car's value has variance ~0 (1e-9)";
  - "a slope read directly and through the car counts once";
  - "the two layers' covariance of θ equals the predictive variance of sessionValue for a value with live data";
  - "with hold, one profile's value is estimated with the population's τs and drift unchanged";
  - "nestedLevels: planted car 0.16 and driver 0.37 session τs are recovered from 10 teams over 30 sessions, with 4 teams of one AI driver";
  - "nestedLevels: human deviations never move the AI τs";
  - "penalisedMarginal: a τ planted at 0 gives a small positive estimate, never 0 or a boundary";
  - budgets: `pooledDrift` over 20 profiles × 40 sessions ≤ 1 s, with hold ≤ 5 ms; `nestedLevels` over 20 drivers × 40 sessions ≤ 2 s.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M8: values in sessions and live refinement (worker, `packages/analysis/src/shared/refine/`)

**Scope:** `packages/analysis/src/shared/refine/`, tests `packages/analysis/test/shared/refine/`; delegated: `packages/engine/test/support/estimator-properties.ts` (`observe` and level zero-point properties in `checkEstimator`) and `packages/engine/src/calc/scheduler.ts` (the `basis` and `profiles` triggers, below).

**Interfaces:**
- Consumes: M1 (`Estimator`, `profileFor`, `roleFramesOf`), M2 (`levelsShift`, the families), M2b (`chainCovariance`), M3 (`sliceOf`), P0 (`Observation`, `BlockObservation`, `ValueRef`, `refined`, `levelZero`, `LevelDraw`), `view.basis` (`BasisContext`).
- Produces:
  ```ts
  /** The one meaning of "a value in a session" (review K3, K5): used by M8's calculators, M7a's chain and the check. */
  export function sessionValue(prior: ProfileValue, levels: { tauRound: number; tauSession: number }, round: readonly { session: string; obs: Observation }[], target: string | 'new'): ProfileValue;
  //   conditional on the reads at their values (review V8): μ = v + u_w: prior v̂, variance own_v² + τ_W², updated by every round observation except target's, each with variance var_k + τ_S²;
  //   θ_target: μ widened by τ_S², updated by target's own observation ('new': no observation; the next session's prediction)
  export type RoundOutput = { round: ProfileValues /* μ */; bySession: Record<string /* heldName */, ProfileValues> /* θ_b, leave-b-out then y_b */; observations: Record<ValueRef, { session: string; obs: Observation }[]> };
  export type LiveOutput = { live: ProfileValues /* θ_live: own = conditional spread, sensitivities to the reads' live θ, total = chainCovariance's diagonal (M2b) */; levels: LevelDraw[] /* what C7 draws from */ };
  export const roundId: (e: EstimatorId) => CalculatorId;    // 'round:<id>'; reads roundId of each of e.reads + 'decisions'; cadence { onChange: ['basis', 'profiles'] }
  export const refinedId: (e: EstimatorId) => CalculatorId;  // 'refined:<id>'; reads roundId(e), refinedId of each of e.reads, spec.liveFrom's unit; cadence { onChange: [...live, 'profiles'] }
  export function roundCalculator(e: Estimator<unknown>): QuickCalculator<Known<DeepReadonly<RoundOutput>>>;
  export function refinedCalculator(e: Estimator<unknown>, spec: { live: readonly ChangeTrigger[]; liveFrom?: { unit: CalculatorId; statistic: (output: unknown) => unknown } }): QuickCalculator<Known<DeepReadonly<LiveOutput>>>;   // liveFrom's unit is a declared read (C41; review V12)
  export function unitRefinedCalculator<Out extends RefinedValues>(id: CalculatorId, estimators: readonly Estimator<unknown>[]): QuickCalculator<Known<DeepReadonly<Out>>>;   // F8's `<unit>-refined`: the union of its estimators' `live`; read only by consumers
  export function liveSlice(view): DeepReadonly<SessionSlice>;
  export function basisSlices(view): DeepReadonly<SessionSlice>[];
  ```
- **What each calculator does:**
  - The **round calculator** observes each basis session `b` with its reads' `bySession[b]` and gives `μ` and every `θ_b`.
  - The **refined calculator** observes the live slice with its reads' `live` and gives `θ_live` = `sessionValue(…, 'live')` over the round's observations plus the live one.
  - A quick unit keeps nothing between passes (C31). The round part reruns only on the scheduler's two new triggers (review V2, G1); the scheduler hands its previous output to the refined calculator:
    - **`basis`**: the basis in `view.basis` differs from the previous pass's;
    - **`profiles`**: `view.profiles`' fingerprint or association differs from the previous pass's, which covers the start snapshot entering at `startAt`, a `snapshotChosen` and an `association` decision.
    These are `ChangeTrigger`s derived by the scheduler, like `leaderLap` and `sessionSettings`, not new C40 tags. A plan decision fires neither.
- **The algebra, per observation family:**
  - normal and normal blocks: closed form, with covariances; a container's observation variance carries its nested members' τ²/n (decision 9);
  - counts: gamma posterior from the snapshot value's mean and spread, plus events and exposure; counts entries have no levels (P0).
- τ and drift come from the run snapshot and are **never estimated here** (A2).
- **Basis association by seat:** a basis slot's roles get the profiles the current association gives the slot with the same `carKey` (C39, C62); unmatched slots are left out.
- **Never twice:** a basis session in a value's provenance (`source.sessions[].ref`) is left out of that value's round observations.
- **Not refined:** `refined: false` entries and every population entry pass through from the snapshot (D2).
- **`liveFrom`** (E16, E18: F6's `mistakes`): its unit is in the refined calculator's reads (V12). Pinned by a test: `statistic(view.outputs[unit])` = `measure(liveSlice(view))` at every frame of a fixture (C43: one detector).
- **`checkEstimator` gains three properties:**
  - "observe recovers a planted session value θ_s within 2 spreads in ≥ 90 % of draws";
  - "observe's sensitivities equal finite differences of its value (1e-6)";
  - "nested levels: planted car and driver session levels are split by their τs: one AI driver at +x moves the car by τ_c²/(τ_c² + τ_d² + m²)·x (±2 %)".
- [ ] **Test phase** (toy estimators):
  - "**one basis session at +600 ms with m 50, τ_W 210, τ_S 440 shifts μ by +110 ms, spread 190 ms (±1 ms)**" (math §3, A1);
  - "**θ_b uses y_b once: with two basis sessions, θ_b equals the leave-b-out μ widened by τ_S and updated by y_b, and its spread is never below that**" (K5);
  - "two basis sessions each keep their own session level";
  - "τ and drift are read from the snapshot";
  - "no basis, no live data: θ_live = snapshot widened by τ_W and τ_S";
  - "a basis session in the value's provenance enters only as history";
  - "basis association by seat";
  - "a handover splits the live slice by role";
  - "a downstream estimator observes basis session b with its reads' bySession[b], live with their live";
  - "population and refined:false entries pass through";
  - "two units whose estimators read each other in chain order register without a calculator cycle";
  - "the round calculator does not run on a lap or on a plan decision; it runs when the start snapshot enters at startAt, on snapshotChosen, on association and on basisChosen" (V2);
  - "liveFrom's unit is a declared read: the guarded view does not throw" (V12);
  - "θ_live's total equals chainCovariance's diagonal; own is conditional on the reads" (V8);
  - "refined = from scratch after a rewind";
  - budgets: refined ≤ 2 ms per pass and round ≤ 150 ms per run, both at lap 70 of the long-race builder with three full basis sessions.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M7a: the chain runner (worker, `apps/bridge/src/profiles/learn/`; after M12, M2b and M8)

**Scope:** `apps/bridge/src/profiles/learn/{chain,spreads,identify}.ts`, `apps/bridge/src/profiles/check/held-out.ts` (switch to the chain), `apps/bridge/src/cli/commands/profiles.ts` (`check --all`), tests `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Consumes: M1's `chainOrder`; M2's families, `tauPosterior`; M2b's `pooledDrift`, `chainCovariance`; M3's `rounds`, `isDriven`; M8's `sessionValue`; M12's `readStoredSlices`; P0's types.
- Produces:
  ```ts
  export type ChainInput = { estimators: readonly Estimator<unknown>[]; sessions: readonly HeldOutSession[]; learn: ReadonlySet<ProfileId> | 'all'; held: ReadValue /* values not learned: saved resolution */; ctx: EstimatorCtx; stats: StatsCache };
  export type ChainResult = { values: ProfileValues; bySession: Record<string /* heldName */, ProfileValues>; statsFingerprints: Record<string, string>; unknown: { ref: ValueRef; why: 'insufficientData' }[] };
  export function runChain(i: ChainInput): ChainResult;
  ```
  `pitwall profiles check --all [--from-neutral] [--json out]`: one chain run per fold, a row set per merged estimator (How this plan runs, point 5).
- **The run** (design §9, math §9; C62a):
  - one pass in `chainOrder`;
  - per session `measure`, cached by estimator id, version, `SessionRef`, feed car and rules version (C32);
  - **after each estimator, its `bySession` from `sessionValue` (the same function as live, review K3); a downstream `observe` of session `i` reads its reads' `bySession[i]`**;
  - `estimate` with:
    - `prior` = each value's declared parent (C86, review A9);
    - its own τ, round τ and drift learned inside it (the four non-nested drifting entries through M2b's `pooledDrift`; a nested entry's τs and drift come from its level-components block in its reads, Z1), with `ctx.ages` set from the sessions driven (review K1, V4);
  - `own` = the spread with reads fixed; `sensitivities` = central secants against each read's learned value, step = the read's own spread;
  - `total` = M2b's `chainCovariance` diagonal over the learned layer, computed once the chain has run (an estimator in the middle of the run uses only `own` and sensitivities, which is all `sessionValue` needs: V8);
  - one method for every estimator, linear or not (decision 3);
  - the AI-then-human cut inside each driver estimator;
  - **one-profile learning holds every population entry at its saved value** (its τs, drift, family values and slopes: what all profiles of the kind share is learned from all of them, review Y7). The profile's own values are estimated given those (`pooledDrift`'s `hold`). Population entries are relearned only when the user learns the population profile itself, from every profile below it, or fits everything.
- **Guards** (basis-profiles-planning §2): open rounds never; excluded sessions; equal-car sessions for car and level entries; realism-hidden values skipped; age counts driven sessions only; a session learned before a round named it is history; identifiability (a coefficient whose input never varied → `unknown('insufficientData')`).
- **The check in chain order:**
  - `heldOut` runs `runChain` on each training fold for the checked estimator's upstream, then the checked one (D1);
  - per fold only `estimate` reruns: statistics are cached once and a fold is a `subtract` (exact);
  - upstream results are shared by the folds of one round (G2).
- [ ] **Test phase** (synthetic sessions):
  - "a second learn with nothing new changes nothing, drift and τ included" (K1);
  - "the prior is the parent: learning twice over the same sessions gives the same spread";
  - "a downstream τ_S is learned without the upstream session swing: a planted car session level never shows in the drivers' τ_S" (K3);
  - "AI stage before humans";
  - "one-profile learning holds the others and every population entry; the car block learns all cars together";
  - "learning the AI driver population relearns its τs and drift from every AI driver's sessions";
  - "provenance lists every value the estimate used, held population values included; relearning the population flags every member value learned against the old one stale" (Z2);
  - "an input that never varied gives unknown";
  - "a drifting entry's estimate changes when ages change, its cached statistics do not";
  - "a non-linear read (a robust cutoff): secant sensitivities give 80 % ± 10 % coverage of the planted truth over 200 simulations";
  - "check --all runs the chain once per fold and reports every estimator";
  - budget `chain.budget.test.ts`: one profile over 30 synthetic sessions ≤ 6 s; a leave-round-out `check --all` over 30 sessions, 12 rounds, five estimators two with a τ grid ≤ 40 s.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Wave 1: bridge mechanisms (after P0)

### Task M5: the run snapshot (worker, `apps/bridge/src/profiles/snapshot/`, `apps/bridge/src/pipeline/`)

**Scope:**
- `apps/bridge/src/profiles/snapshot/` (new);
- `apps/bridge/src/pipeline/{session-processor,feed-pipeline,decision-sidecars}.ts`;
- `apps/bridge/src/cli/process-recording.ts`;
- delegated: `apps/bridge/test/helpers/not-yet-bound.ts` (remove `profiles.active`);
- tests in `apps/bridge/test/profiles/snapshot/`, `apps/bridge/test/pipeline/`.

**Interfaces:**
- Consumes: M4's `ProfileStore`, F5's `ratingsFor`, M1's `profilesOf`, M3's `isDriven`, the rebuild service (`StaleSessions`), M6's `startAssociation` (until M6 merges: track, `car:<team>`, `tyre:<id>`, AI → `driver:ai:<id>`, human → null).
- Produces:
  ```ts
  export type SnapshotNeeds = { sessions: SessionRef[] };   // seat history candidates (M6) + sessions after each learned value's newest session whose driven-ness is needed
  export function needsOf(profiles: readonly Profile[], slots: StoredSlots, history: SeatCandidates): SnapshotNeeds;
  export function buildSnapshot(values: Record<ProfileId, Record<EntryKey, ProfileValue>>, start: Association, age: (profile: ProfileId, after: SessionRef) => number): RunSnapshot;
  //   a drifting value (levels.drift) widened by its own walk: own² + drift²·age and total² + drift²·age, drift = its entry's `<key>.drift.ai|.human`; read values' walks reach it through the chain wherever analysis code computes a joint covariance (M8, C7), never here (C43, review V9); other entries unchanged; fingerprint = sha256 of the canonical JSON of { values, start }
  export const SNAPSHOT_SIDECAR = '.snapshot.json';   // <recording>.snapshot.json: RunSnapshots, startAt included
  export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot;   // missing key → declared default, from 'not in this recording'; unknown key ignored
  ```
- **Entering** (contract change 5):
  - once the slots are known, the bridge computes `needsOf` and moves the stale ones to the front of the rebuild service's queue (which has been rebuilding every stale session newest first since bridge start, one at a time, off the frame thread; contract change 5, C61), and publishes `profiles.active.waiting`;
  - `needsOf` is only what the snapshot reads: the seat-history candidates (M6), and the sessions after each drifting value's newest learned session (its age). Once drift is learned every drifting value needs its age, so the bound is "every session since each profile's last learning" (review V5). They are current already when the bridge idled since the last log-path change (R1, contract change 6); otherwise the wait is these replays, shown as `waiting n`;
  - once all are current: `ensureFor` (track, teams, AI driver ids only, compounds), `ratingsFor(gameVersion)` (unknown → newest, marked), `buildSnapshot`, and the sidecar written with `startAt` = the record index of the next record;
  - from that record on, `SchedulerInput.profiles` holds it; before it, `view.profiles` is `notApplicable`;
  - replay and reprocess hand it over at `startAt` (C38) and never rebuild spreads.
- **A recording without a snapshot sidecar** (made before Plan 2):
  - the same entering rule as live: the snapshot enters at the record where its slots become known (F3);
  - its values are declared defaults (no ages, nothing to wait for);
  - its start association is that session's own correction if one exists (M6), else ids with human roles null;
  - it is marked "not in this recording" and **built in memory, never written**: replays, rebuilds and checks write nothing beside a recording (F2; C59: sidecars come from live sessions only).
- **Mid-session:** a store change → snapshot appended + `snapshotChosen` on every feed of the session, decoded by `decodeGivenDecision` in the same change (C59, C76).
- **Age:** the per-session `driven` statistic (statistics cache, estimator id `driven`, rules-version keyed), from current sessions only. That is why the needed sessions are made current first.
- **The rebuild queue** is R1's: `prioritise(needs)` rebuilds the snapshot's needs first, also while the session is served (contract change 6).
- [ ] **Test phase:**
  - "the start snapshot waits for its stale sessions while frames flow, then enters at the recorded record index" (Review focus 4);
  - "replay hands it over at the same record index: the topic stream of live and replay are equal" (review A6);
  - "profiles.active.waiting counts down to 0";
  - "a profile edit mid-session appends a snapshot and commits snapshotChosen on both feeds";
  - "replay never rebuilds spreads";
  - "a recording without a snapshot sidecar replays with declared defaults from the record its slots are known, and no file is written beside it";
  - "a rebuild of a stored session writes no file in the recording's folder";
  - "the rebuild queue started at bridge start moves the snapshot's needs to its front";
  - "decode: missing key → declared default, unknown key ignored";
  - "drift widens a drifting value's own and total by drift²·age; an entry without levels.drift is not widened; the bridge imports no chainCovariance" (V9);
  - "an unknown game version uses the newest ratings file and says so";
  - "ensureFor gets AI driver ids only";
  - "decodeGivenDecision decodes snapshotChosen";
  - "a fixture segment's topic stream hash is unchanged".

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M6: roles and the association (worker, `apps/bridge/src/profiles/association/`)

**Scope:**
- `apps/bridge/src/profiles/association/` (new);
- `apps/bridge/src/profiles/store.ts` (`association.set|correct` leave `PLAN_2`);
- `apps/bridge/src/profiles/check/stored-slices.ts` (replace `associationOf`);
- `apps/bridge/src/pipeline/{feed-pipeline,decision-sidecars}.ts`;
- delegated: `apps/bridge/test/helpers/not-yet-bound.ts` (remove `profiles.association`);
- tests in `apps/bridge/test/profiles/association/`.

**Interfaces:**
- Produces:
  ```ts
  export type SeatCandidates = (seat: CarKey, before: string) => SessionRef[];   // earlier sessions with that seat, newest first (storage rows: cars + started_at; no projection needed)
  export function startAssociation(slots: StoredSlots & { aiSlots: readonly boolean[]; carKeys: readonly CarKey[] }, current: (ref: SessionRef) => { humanFramesOn: (seat: CarKey) => boolean; final: Association } | 'stale'): Association | { needs: SessionRef[] };
  //   per human-capable seat: the newest candidate with human frames on the seat → the person its final association names; a stale candidate newer than the answer → needs it (M5 waits)
  export function finalAssociation(start: Association, decisions: readonly DeepReadonly<DecisionRecord>[], correction: AssociationCorrection | null): Association;   // C62c
  export type AssociationCorrection = { session: SessionRef; roles: { role: ProfileRole; profile: ProfileId | null }[] };
  ```
- **Corrections are user data** (C62c), so never in SQLite, the rebuildable cache (C60): `PITWALL_DATA_DIR/profiles/associations/<sessionUid>_<weekendId>.json`, written temp + rename; never a fact (C24); a correction marks values learned from that session stale.
- `profiles.association.set { feedId, role, profile }` → an `association` decision on every feed of that feed's session (C76); `decodeGivenDecision` decodes it; a late feed gets the newest per role at its first frame with slots known. Today's seat links migrate in Plan 3 (I2). Publishes `profiles.association`.
- [ ] **Test phase:**
  - "start association: the person of the newest earlier session with human frames on the seat; an empty restart in between does not reset it";
  - "a stale newer candidate is needed before the answer is given" (Review focus 4);
  - "no earlier human frames: null, unassigned 1";
  - "set on one feed commits on both, and a late feed gets it";
  - "track null rejected";
  - "a correction is a file, changes the final association, never the log or the database, and marks learned values stale";
  - "final: correction over decisions over start";
  - "decodeGivenDecision decodes association";
  - "the held-out check reads the final association".

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M9: the garage panel (worker, `PITWALL_WORKER_UNIT=garage`)

Builds the panel from the approved mockups. Two additions:
- the top bar shows `profiles: waiting for n sessions` while `profiles.active.waiting` > 0 (a supervisor-owned change, listed in the report);
- sensitivities are shown per `ValueRef`;
- a value's spreads are shown as stored (learned `own` and `total`, M7a); the panel computes none (C65, C69; review V9).

The rest is unchanged:
- **Interfaces:** the `profiles.*` topics and actions (handoff §2 F1); the approved mockups `docs/design/race-model/` (Q1–Q5 = A); tabs `profiles`, `learn`, `session`, `corrections`; `presentation.ts` (C66), `text.ts`, `gallery.ts`, declared actions (C74); it computes nothing (C65).
- [ ] **Test phase:** presentation completeness; each tab's gallery case at both sizes; source → emphasis role; learn and save actions; the session tab's switch sends `profiles.association.set` with the feed id; the bridge's rejection shown. FAIL; commit.
- [ ] **Implement phase:** PASS; screenshots within the budget; commit.

---

## Wave 1: the estimators E1–E22 (after P0 and M8; in parallel; merges in chain order)

### Every estimator task

- **Owner and scope:** `PITWALL_WORKER_UNIT=<unit>` (its `packages/analysis/src/<unit>/`, tests, feature `apps/bridge/src/features/<unit>/`).
- **Files:**
  - create `packages/analysis/src/<unit>/estimators.ts` (`<UNIT>_ESTIMATORS`);
  - modify `<unit>/refined.ts` (F8's skeleton → M8's `unitRefinedCalculator`), `<unit>/index.ts`, and `register.ts` (`estimators`; per estimator M8's `roundCalculator` and `refinedCalculator` with the row's live tags; the unit calculator);
  - tests `packages/analysis/test/<unit>/{estimators,refined}.test.ts`.
- **Each estimator:**
  - `entries` as P0's catalogue; `isolatedBy` the row's sentence; `reads` the row's ids; `parents` exactly entry-keys §3;
  - `kind`: `quick` for raw-value statistics, `incremental` only for fixed-size ones; `version: 1`;
  - `measure` uses no read value (C31); `observe` and `estimate` apply them; `observe` reads its reads' **session values** (`read` as M7a and M8 pass it), never their learned `v`;
  - an entry with nested members (`levelsWithin` pointing at it) adds τ_member²/n_members to its observation's variance; a member is observed against the container's session value (decision 9);
  - an entry with `levels.drift` learns its drift with `τ_S` (M2b's `pooledDrift`, ages from `ctx.ages`);
  - slick entries count only `dryLap` laps; inter and wet entries, E13, E19 and E20 only `observedWetLap` laps (decision 8);
  - a nested entry reads its level-components block (E21, E22) in `reads` and takes its τs and drift from it, never from its own estimate (Z1);
  - a driver estimator keeps AI and human statistics apart and solves persons after AI profiles, with those fixed;
  - a car's own values only through `carSource`;
  - equal-car sessions contribute nothing to car, `T` or level entries.
- [ ] **Test phase:**
  - `checkEstimator(e, { gen, simulate, noData, values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, rating? })` for every estimator of the unit, M8's `observe` properties included; `simulate` plants the row's "recover" values;
  - the row's own tests;
  - "the estimator calculator with no basis and no live data gives the snapshot value widened by its levels";
  - "refined = from scratch after a rewind";
  - budget: refined ≤ 2 ms per pass and round ≤ 150 ms per run, with three full basis sessions (Global constraints).

  FAIL; commit `test(analysis): <unit> estimators (race model E<n>)`.
- [ ] **Implement phase:** PASS; commit `feat(analysis): <unit> estimators and refined values (race model E<n>)`.
- **Data check:** batched (How this plan runs, point 5): the supervisor's `profiles check --all` rows for this task's ids, plain and from-neutral, go in its report; a from-neutral value outside `expected` ± 2 spreads is a review finding, ruled by the supervisor (estimator or expected value). The first batch also runs `--track <the track with most sessions>` and records peak memory (Q3 B).
- **Merge order:** after every estimator in its reads. **Two tasks, one unit** (C80): E8 starts after E5 merges (`session-levels`), and E9 after E11 (`driver-pace`).

### The estimator table

Families: `normal`, `rate`, `linear`, `pooled`, `robust` (M2). "Recover" = values `simulate` plants. Expected values: entry-keys §2.

| Task | Unit | Estimator id → entries | Family | Isolating measurement (`isolatedBy`) | Reads | Live tags | Own tests |
|---|---|---|---|---|---|---|---|
| E1 | `pit-stop` | `stop-time` → `pit-stop.stopMs`; `stop-noise` → `pit-stop.noiseMs` | robust; pooled | the game's stationary time per stop; the spread of a session's stops around their own robust centre | –; `stop-time` | `pitStops` | recover AI 3320, human 2500 ms; "two 116 s outliers among 16.5 s stops move the centre < 0.1 s"; "a person's stops never move an AI value"; today: research 26 §2 |
| E2 | `pit-loss` | `lane-loss-green|vsc|sc` → `pit-loss.laneMs.<c>`; `in-lap-share` → `pit-loss.inLapShare` | robust; normal (σ_stop sets the cutoff: its sensitivity is a secant, decision 3) | F7's `stretchLosses(view.history.pitStops, view.history.crossings, laps)` minus the stationary time, per M3's `stopCondition`; the stretch's share before the timing line | `pit-stop.stop-time`, `pit-stop.stop-noise`; `lane-loss-*` | `pitStops`, `miniSectors` | "2.1 s SC on the in-lap counts as SC"; "σ_stop sets the robust cutoff"; held-out by role (§7a); today: `pit-loss` as-of on the same stops |
| E3 | `tyre-pace` | `fresh-offset` → `.freshOffset`; `loss-per-pct` → `.lossPerPct` | normal; linear | the game's `lapDeltaTime` on new sets against C3; against a compound's new set by wear % | –; – | `laps` | "C3 stays 0 exactly"; "inter and wet have no slick parent" |
| E4 | `track-evolution` | `fuel-evolution` → `.fuelEffect`, `.evolution` (block) | linear + τ grid | a session's laps against lap number and fuel, differenced against the field | `tyre-pace.*` | `laps` | builds `shared/estimation/linear-tau.ts` (delegated): `linearTau(stat, priors, tau: { s: TauPrior; w: TauPrior }, sigma): LinearEstimate & { tauS; tauW }` (2-D grid of log τ, prior ± 8 log-sd, 121 × 121), used **only by `estimate`** (learning); `observe` is the plain per-session solve; "fuel and evolution with their covariance" |
| E5 | `session-levels` | `tau-session` → `session-levels.base.tauSession` | pooled | the field level's spread between push sessions of one round (one per kind per round, most laps; ≥ 10 drivers driven; pairs at different difficulties skipped) | `track-evolution.fuel-evolution`, `pace-levels.components` (the car members' τ, decision 9) | – | "two sessions of one kind: only the one with most laps"; "different difficulties: skipped" |
| E6 | `rating-slope` | `family` → `.family`, `.family.tauBetween`; `slope-practice|qualifying|race` → `.<kind>` | linear | AI teammates' lap difference in one car and session against their `ratings.pace` difference; family: all kinds' pairs, τ between kinds | `tyre-pace.*`, `track-evolution.fuel-evolution`; kinds + `family` | `laps` | recover qualifying 0.00026, race 0.00036 per point; "a kind with no sessions: family ± family.tauBetween"; "humans never enter"; today: research 25 |
| E7 | `car-pace` | `offset` → `car-pace.offset` (block over every car, `car-sum-0`) | linear | each team's AI mean against the field in a session, minus the rating-based pace | `pace-levels.components`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "mean over car:0…9 stays 0; My Team (41) learns without moving it"; "car levels sum to 0 per session in observe's covariance"; "equal-car sessions contribute nothing" |
| E8 | `session-levels` | `levels` → `.base` (each track), `.base.tauRound`, `.difficultySlope` (block) | linear + τ grid (E4's) | the rounds' field levels with every offset fixed, by track and lobby difficulty, τ_S fixed; human laps across lobbies as further data on the slope | `session-levels.tau-session`, `car-pace.offset`, `driver-pace.offset`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | recover slope −0.0008; "one difficulty only: difficultySlope unknown"; "T's live value carries W and E through its own levels" |
| E9 | `driver-pace` | `difficulty-slope` → `.difficultySlope`; `race-mode` → `.raceMode` | pooled (`raceMode` with drift) | the trend of a driver's round levels against difficulty across rounds; race against push pace across rounds with both | `session-levels.levels`, `driver-pace.offset`; + `difficulty-slope` | `laps` | "one difficulty: the global slope ± τ"; "race mode only from rounds with both" |
| E10 | `tyre-warmup` | `lap-1`, `lap-2` → `.lap1`, `.lap2` | pooled | a set's first two laps against the driver's later laps on it; after a stop only the out-lap from the first mini-sector boundary after pit exit | every pace estimator above, `driver-pace.race-mode` | `laps`, `miniSectors` | "the out-lap part inside the stretch never enters"; held-out by role |
| E11 | `driver-pace` | `offset` → `driver-pace.offset` | pooled; `levelsWithin: car-pace.offset`, τs and drift from E21 | AI frames: the driver against its rating-and-car prediction (the car's session value θ̂_c,s), push sessions only; human frames: human laps against the same car's prediction, AI values fixed | `car-pace.offset`, `pace-levels.components`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "a handover's human laps never move the AI value"; "a teammate pair's shared bad day goes to the car's session level, not to both drivers' (Review focus 5)"; "a person's bad day beside an AI teammate moves no AI value (the cut)"; "one AI driver at +x moves the car's session level by τ_c²/(τ_c² + τ_d² + m²)·x (decision 9, Y3)"; "two AI teammates sharing +x move it by τ_c²/(τ_c² + (τ_d² + m²)/2)·x"; "wet laps teach nothing (dryLap)"; "races never teach offset"; "a person with 2 sessions keeps a wide spread"; "a planted human walk is recovered as drift.human" |
| E12 | `wear-factors` | `tyre` → `.tyre`; `track-correction` → `.trackCorrection`; `track-correction-<id>` × 9; `driver` → `.driver` | linear in logs; pooled (`driver`, `levelsWithin: wear-factors.trackCorrection`, τs and drift from E22) | the AI field against 70/usableLife (mean of four corners); the field on one track against the tyre factor; per compound; the driver against the field, same session and compound | –; `tyre`, `wear-levels.components`; `track-correction`; `tyre` + corrections + `wear-levels.components` | `laps` | "mean of four corners only"; recover 0.64; "AI parent ai-wear-1"; "a session's field-wide wear swing goes to the compound's session value, not to every driver's level"; "a person's wear moves no AI driver's level" |
| E13 | `wear-terms` | `drying` → `.dryingPerS`; `heat` → `.heatPerC`; `neutralised-sc|vsc` → `.neutralised.<c>` | linear in logs | drying laps (wetness per lap from C8's `wetnessObservations`); inter carcass heat; SC and VSC laps | `wear-factors.*` | `laps` | "wetness in ms enters as seconds"; "< 2 s neutralised is green" |
| E14 | `fuel` | `base` → `.base`; `sc-burn`, `vsc-burn` → `.sc`, `.vsc`; `burn-factor` → `.burnFactor` | normal; normal; pooled with drift (`burnFactor`) | field burn on green laps; on neutralised laps; the driver against the field (own feed, `carSource`) | –; `base`; `base` | `laps` | "the formation lap burns nothing"; "hidden fuel is skipped" |
| E15 | `race-hazard` | `sc`, `vsc` → `.sc`, `.vsc`; `sc-duration`, `vsc-duration` → `.scLaps`, `.vscLaps` | rate | SC and VSC periods over race laps; their durations | – | `laps` | "a VSC turning into an SC counts one of each"; counts observations |
| E16 | `incident-rates` | `retirement`, `big-mistake`, `big-mistake-size` | rate; rate; robust | retirements over laps driven; F6's losses over 5 s or classified events over laps; their sizes | – | `laps` | `measure` = summary of F6's fold over the slice; live = `liveStatistic` from `mistakes`' output (M8, equality test); "a retired span opening after the finish is no retirement" |
| E17 | `race-interaction` | `pass-difficulty` → `.passDifficulty`; `racecraft` → `.racecraft` | logistic (quick); pooled with drift (`racecraft`) | the field's passes per braking zone against the pace delta; the driver against the field | –; `pass-difficulty` | `laps` | "AI racecraft parent ai-racecraft-0" |
| E18 | `imperfection` | `distribution` → `.scale`, `.shape` (block) | robust over raw losses | per mini-sector losses against the driver's own reference (F6) | – | `miniSectors` | `liveStatistic` from `mistakes` (as E16); "no negative losses"; "neutralised and traffic losses never enter" |
| E19 | `wet-pace` | `slope` → `.slope`; `kappa` → `.kappa` | linear; pooled with drift (`kappa`) | per lap, the loss of inter and wet laps against their dry prediction, against the same lap's `w` from the field's slick laps (C8's `wetnessObservations`); the driver against the field on the same laps; only laps where two tyre classes run (design §7.4) | every pace estimator, `tyre-warmup.*` | `laps` | "the slick's slope stays 1"; "one tyre class only: slope unknown" |
| E20 | `track-wetness` | `wetting` → `.wetting`; `drying` → `.drying` | linear state-space | the per-lap raw `w` observations (`wetnessObservations`, with their SE) against the rain input (`weather` facts, W1): `w_{l+1} = w_l + wetting·rain_l − drying·[dry]_l`, fitted by likelihood on the raw observations, no filter knob (K8) | every pace estimator (the dry prediction) | `laps` | today: `weather-paths/constants.ts` (8500, 3000); "the result does not change with track-wetness's processNoiseMs" |
| E21 | `pace-levels` | `components` → the `pace-levels.*` keys of decision 9 (block) | nested levels (M2b, penalised marginal) | the AI drivers' field-relative session deviations, each driver's value integrated out: teammates' covariance gives the car's session τ, the rest the driver's; round τs by rounds; drift by the age gaps; human τs after with the AI ones fixed | `tyre-pace.*`, `track-evolution.fuel-evolution` | – (`refined: false`) | recover planted car 0.16 %, driver 0.37 %, drift 0.05 % per √session; "a second learn with nothing new changes nothing" (Z1); "one AI driver per team still identifies the driver τ through the teams with two" |
| E22 | `wear-levels` | `components` → the `wear-levels.*` keys (block) | nested levels (M2b) | the AI drivers' wear deviations from the field per compound and session, each driver's factor integrated out | `wear-factors.tyre` | – | recover planted correction and driver τs; human after AI |

E13, E19 and E20 merge after C8 (`wetnessObservations`). E21 merges before E5, E7, E11; E22 before the wear corrections and the driver factor. Drift: the four non-nested drifting entries' own estimators learn it (decision 1, M2b), the nested ones' come from E21, E22. Slick entries learn from `dryLap` laps, inter and wet entries, E13, E19 and E20 from `observedWetLap` laps (decision 8).

---

## Wave 1: the consumers (after P0; in parallel)

### Every consumer task

- **Owner:** `PITWALL_WORKER_UNIT=<unit>`.
- **Files:** `packages/analysis/src/<unit>/from-profiles.ts`; test `packages/analysis/test/<unit>/from-profiles.test.ts`.
- **What it builds:** pure functions on refined values: the `live` values of `refined:*` outputs, through the unit aggregates `<unit>-refined`. The unit does not call them yet; Plan 3's I1 switches each.
- **Rules:**
  - values per role only through `profileFor` (C39, C43);
  - **every refined value is this session's realised value `θ`: no consumer adds a level term** (`W`, `E`, `u`) of its own (review B2);
  - **today's output type is kept only where it holds the model's quantity;** otherwise the row names a new type (P0), never a reinterpreted field (review B1).
- [ ] **Test phase:** the row's tests on fixture refined outputs (C84). FAIL; commit. **Implement:** PASS; commit.

| Task | Unit(s) | New path | Reads | Tests; what Plan 3 deletes |
|---|---|---|---|---|
| C1 | `lap-model` (+ delegated `shared/forecast-field/lap-model-params-from-profiles.ts`) | `lapTimeOnProfiles(v: LapValues, s: LapState): Known<Ms>` = `T̃·(1 + evo·lap + C̃_c + p̃_d + δ̃_diff·(D − 90)[AI] + m̃_d[race] + offset_k) + loss_k·wear% + warm_k(age) + (slope_k + κ_d)·w + γ·fuel` (tildes: refined θ, levels inside); `outLapRemainderMs(v, set, stretchEndFraction)` (the warm-up and fresh-offset part outside the stretch, for C2); `lapValuesOf(profiles, refined, car, role): Known<LapValues>` | `session-levels`, `car-pace`, `driver-pace`, `tyre-pace`, `tyre-warmup`, `wet-pace`, `track-evolution` | "hand-computed Austin lap to 1 ms"; "no level term outside the refined values"; "warm-up on laps 1, 2, after a stop only outside the stretch"; "difficulty term only on AI frames"; "unknown → unknown"; deletes: `weekend-pace` (pace has one estimator chain, design §8) and its readers' use of it, `lapModelParams`' constants |
| C2 | **new unit `stop-cost`** (calculator `stop-cost`, output `StopCosts`) | per car and condition: lane loss + the car's driver role's stationary time (`profileFor` at the frame), in-lap share, spread; `stopCostOverLaps(c: StopCost, lap: LapValues, oldSet, newSet): Known<{ inLapMs; outLapMs; totalMs }>` composing C1's in- and out-lap remainders: the one place a stop's full cost is composed | `pit-loss`, `pit-stop`, C1's lap path | "a human and an AI car in one session get 2.5 s and 3.3 s stationary from their roles"; "the stop's tyre part comes only from the lap model"; "SC stops use the SC lane loss"; deletes: `pit-loss`'s blend and as-of, rejoin's `stopCostOfLoss(…, human)`, every reader of `PitLosses.lossMs` (rejoin, crossover, strategy-overview, pit-losses, forecast-field's `trackOf`): in I1 together with E2 and E10 (research 26 §7c) |
| C3 | `tyre-model` (+ delegated reads in `degradation`, `tyre-wear`, `stint-analysis`) | `wearRateFromProfiles(view, car, compound): Known<{ ratePct; sd }>` = 70/usableLife × tyre factor × track correction (per compound) × driver factor, wetness and neutralised terms in logs (math §2.2) | `wear-factors`, `wear-terms` | "an AI driver without data wears at the field rate × corrections"; "mean of four corners"; deletes: `profileK`, `humanWearFactor`/`aiWearFactor`, the 3-lap/5 % switch, `degradation`'s priors keys |
| C4 | `race-hazard` | `raceHazardFromProfiles(view): RaceHazard`: per-lap SC and VSC chances from the refined rates, the track file's lap-1 and by-fraction shape normalised to them, durations from `scLaps`/`vscLaps` (`RaceHazard` holds exactly these) | `race-hazard` | "same type"; "no track file → unknown"; deletes: the rates' use of the file's absolute numbers |
| C5 | `race-interaction` | `passCurveFromProfiles(view, pair): PassCurve`: level from `passDifficulty` and both drivers' racecraft, slope as fitted (`PassCurve` holds exactly level and slope) | `race-interaction` | "same type"; deletes: `shrinkEpisodes` (20 pseudo-episodes), the priors keys |
| C6 | `driver-noise` | `imperfectionFromProfiles(view, car): Known<CarImperfection>` (P0's new type) | `imperfection`, `incident-rates` | "never negative"; "big events and retirements per driver"; deletes (Plan 3, with race-forecast's lap draw reading `CarImperfection`): `CarNoise.sigmaMs`, `rho`, the small-mistake fields, the 8-lap shrink |
| C8 | `track-wetness` (+ delegated `weather-paths`) | `wetnessObservations(projection: DeepReadonly<Projection>, dry: (car, lap) => Known<Ms>): { lap: number; wMs: number; se: number; slickCars: number }[]`: per lap, the field's raw slick loss against the dry prediction (the quantity `w` is defined as, design §7; the one owner of wetness, C43), no filter; E13, E19, E20 measure through it. `wetnessRatesFromProfiles(view): Known<{ riseMsPerLap; fallMsPerLap }>` | `track-wetness` | "a lap without slick cars gives no observation"; "the observation does not depend on processNoiseMs"; "with refined 8500/3000 the weather paths equal today's"; deletes: `WETNESS_RISE_MS_PER_LAP`, `WETNESS_FALL_MS_PER_LAP`, `trackWetness.dryRefMs` priors (the live Kalman stays the live display's smoother) |

---

## Wave 2

### Task M7: learning in the bridge (worker, `apps/bridge/src/profiles/learn/`; after M7a and M6)

**Scope:**
- `apps/bridge/src/profiles/learn/{service,preview,worker}.ts`;
- `apps/bridge/src/profiles/store.ts` (`learn.preview|save` leave `PLAN_2`; stored-session lookup for refs, M4 Q5; staleness by statistics fingerprint);
- `apps/bridge/src/cli/commands/profiles.ts` (`learn`, `preview`);
- delegated: `apps/bridge/src/cli/serve.ts` (publish `profiles.preview`);
- tests in `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Produces: `learn(req: { profiles: ProfileId[] | 'all'; sessions: SessionRef[]; exclude: SessionRef[] }): Promise<LearnPreview[]>`, run in a worker thread (C58), and `save(fingerprint, store)`. `LearnPreview = NonNullable<ProfilesPreview> & { flags: { session: SessionRef; z: number }[]; unknown: { ref: ValueRef; why: 'insufficientData' }[] }`.
- **The preview:** each session's own value is `observe(measure(session))`, against the chain result `runChain(...)`.
- **Save:** writes provenance: sessions with their statistics fingerprints, `reads` per `ValueRef`, `against`, game version, estimator version, date.
- **Staleness:** flagged when a session's statistics fingerprint changed, a used value's fingerprint changed (reads, parents, level τs, drift, held population values; Z2), the estimator version changed, or a session was excluded or corrected (design §9.3; review A8).
- `TopicValue<'profiles.preview'>` and `null`: the preview publisher sends `{ preview: … | null }` (F1 Q2).
- [ ] **Test phase** (temporary data dir; synthetic stored sessions through the storage writer):
  - "learn then save writes provenance with statistics fingerprints";
  - "a rebuild that changes no statistic flags nothing; one that changes a session's statistic flags exactly the values resting on it";
  - "an open round's session is skipped: openRound";
  - "two feeds learn once" (M12's own feeds);
  - "a stale preview's save is refused";
  - "a correction flags the session's values".

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.
- [ ] **Supervisor:** `pnpm pitwall profiles learn all --from-neutral --json <ledger>/learn-all.json` on the check data (stores nothing elsewhere); duration and peak memory against the 10 min target; learned against expected in the report.

### Task M10: score with given profiles (worker, `apps/bridge/src/cli/commands/score.ts`; test any time, implement after M5 and M7)

- CLI `pitwall score <file> [--profiles <snapshots.json>] [--defaults <estimatorId>[,…]] [--leave-out-learn]` (C47's diagnostic rule: stores, publishes and writes nothing; beside a bridge it asks it for rebuilds, R1):
  - `--profiles` replaces the snapshot sidecar, entering at its `startAt`;
  - `--defaults` sets the named estimators' entries back to declared defaults;
  - `--leave-out-learn` runs M7a's chain over every complete stored race except the recording's own round, then scores with that snapshot (design §16).
  The session's final association applies.
- [ ] **Test phase:**
  - "--profiles replaces the sidecar and writes no file";
  - "--defaults only the named";
  - "--leave-out-learn never learns from the own round";
  - "no flags: today's output".

  FAIL; commit. **Implement:** PASS; commit.

### Task X1: the closure check (worker; after C1, C2 and M7a)

- `packages/analysis/src/shared/closure/`:
  - `WindowKind = 'stop' | 'stintStart' | 'neutralised' | 'start'`;
  - `windowsOf(projection): Window[]`: a stop's in- and out-lap; a stint's first 3 laps; an SC or VSC phase; race laps 1–2;
  - `closure(slice, values: (car, role) => Known<LapValues>, stop: (car, condition) => Known<StopCost>, windows): ClosureRow[]`, with `ClosureRow = { window; car; residualMs; fieldResidualMs; entries: EntryKey[] }`. The residual is what happened minus the model's terms (C1's lap formula, C2's stop cost), also against the field's same laps; `entries` comes from a fixed table per window kind.
- CLI `pitwall profiles closure [--track id] [--json out]`: values learned by M7a's chain on the other rounds (leave-round-out), per window kind and track, mean residual ± SE; stores nothing; beside a bridge it asks it for rebuilds (R1).
- [ ] **Test phase:**
  - "the warm-up term left out shows in stintStart and stop windows only";
  - "a lane loss counted twice shows in stop";
  - "neutralised laps are their own window";
  - "a perfect model gives residuals within noise".

  FAIL; commit. **Implement:** PASS; commit. **Supervisor:** one run on the check data, in the run log.

### Task C7: the chained Monte Carlo draw (worker; after C1, C3, C6, M2b and M8)

The draw follows the model's two layers (design §12; review K7, B3).

**Interfaces** (`packages/analysis/src/shared/chained-draw/`):
- `chainedInput(view): Known<{ values: ChainedValue[]; levels: LevelDraw[] }>`:
  - `values`: the snapshot's learned values of the profiles the roles name, in chain order, with `own`, direct `sensitivities` to the learned values they read, and block covariances;
  - `levels`: M8's `LevelDraw` per value (τs, the round's observations with their sensitivities to the reads' session values, and whether this session has its own).
- `drawRace(input, rng): Float64Array` (the race's `θ` per value):
  1. **learned values:** `v_i = v̂_i + Σ_j s_ij·(v_j − v̂_j) + own_i·z_i` in chain order (z Student-t with df, normal for df 0); a block jointly (Cholesky of its covariance);
  2. **levels:** per value in chain order, `θ_i` from `sessionValue` with prior `v_i` (drawn, spread 0) over its observations, each shifted by `Σ_j s^obs_ij·(θ_j − θ̂_j)` of the reads' drawn session values, then one draw from that posterior;
  3. no other level term.

  One seeded sub-stream per race index (`race-forecast/draws.ts`, new `PURPOSE.profiles`).
- `race-forecast/field.ts` `createField`: with `start.profileDraws`, each car's pace, wear and imperfection come from the drawn `θ` through C1, C3 and C6; without it (every run in Plan 2), today's draws are unchanged. The DP uses point values (design §12).

- [ ] **Test phase:**
  - "the draws' covariance equals M2b's chainCovariance over both layers (5 % over 20 000 draws)";
  - "a high β draw moves the car values computed from it by s_ij";
  - "the two layers together reproduce M8's live predictive spread for a value with live data (5 %)" (B3: no level counted twice);
  - "Σ C_c = 0 holds in every draw (1e-9)";
  - "Student-t tails for df 3";
  - "same seed and index: same draws; another index: independent";
  - "without profileDraws: today's output (determinism hash)";
  - budget ≤ 0.3 ms per race for 200 values.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Handoff tasks (supervisor)

### Task H3: the handoff for Plan 3's writer (at the ready marker)

- [ ] `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-3.md` with Plan 1's H1 sections:
  - merges, interfaces as built, rulings, open questions, what is still running;
  - the check reports (held-out per estimator plain and from-neutral, closure, learn-all, peak memory);
  - Plan 3's switch order: pace + lap model; stop cost with tyres (E2, E10, C2 together, research 26 §7c); fuel; hazards, interaction, imperfection; the Monte Carlo; wet. Each switch is guarded by `pitwall score` and deletes what its consumer row names;
  - I2's migrations (contract change §5: seat links into corrections, calibration sets and driver profiles into profiles, old sidecars decoded).
- [ ] `progress.json` ready marker; republish; commit on main; tell the user; memory updated.

### Task H4: close Plan 2 (after the last merge)

- [ ] Supervisor test (minor change): "every entry's estimator is registered, except ratings-file entries"; "every registered estimator's entries are the catalogue's".
- [ ] Run log; handoff final state; `pnpm test:ui` once for M9 (screenshots to the user); `progress.json` done; republish; commit; memory; stop.

## Order and parallelism

1. Contract change 6 and the decisions approved → P0's Step 1 on main, then R1 on main, then the rest of P0 on integ.
2. R1 first, on main (C0: existing code follows the changed C61 before further code; contract change 6 applied before it). Then W1, M12, M2b, M8 in parallel; S1 after P0 and W1; M7a after M12, M2b and M8.
3. After P0: M5, M6, M9, every consumer, and every estimator's test phase. Estimator implement phases come after M8, their merges in chain order, their checks at merge (after M7a and S1).
4. The drifting estimators (E9, E14, E17, E19) and E21, E22 implement after M2b; E21 merges before E5, E7, E11, E22 before E12's corrections. M7 after M7a and M6. M10 after M5 (implement after M7). X1 after C1, C2 and M7a. C7 after C1, C3, C6, M2b and M8.
5. Ready marker → H3. Last merge → H4. At most 8 workers.
