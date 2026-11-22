# Race model on profiles, Plan 2 of 3: estimators, consumers, checks (revision 2)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, adapted to this repo exactly as Plan 1 (`docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md` "How this plan runs"): every worker task runs as two separate `claude -p` processes (C82), a test worker, then an implement worker, each in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE`. Briefs follow `docs/tasks/_template.md`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** every value of the race model has its estimator. Each value is learned from stored sessions with a preview and refined live from the round's basis and this session, exactly through the model's levels. The bridge builds the run snapshot, the association and learning, and the garage panel shows them. Every consumer has its new path on refined values, and the chained Monte Carlo draw exists. Three diagnostics measure the result: the held-out check, the closure check, and scoring with given profiles. Nothing switches today's model off; Plan 3 switches, migrates and accepts.

**Architecture:** the same integration branch `race-model/integ`, ledger, launch command and progress page as Plan 1. The structure follows the model:
- **The model:** a value `v` of a profile, its round level `u_w ~ 0 ± τ_W`, its session level `u_s ~ 0 ± τ_S`, then noise.
- **Each estimator** has two operations. **Learning** (`estimate`, many sessions) gives `v` and the τs. **Observation** (`observe`, one session) gives that session's own value of `v + u_w + u_s` (contract change 5).
- **Refinement** is one closed-form update per observation family, in `shared/refine`, with τ fixed from the run snapshot. Each basis session keeps its own session level.
- **Learning** is one chain runner. Estimators run in chain order, each prior is its declared parent, and the spreads come from the delta method. The held-out check and learning share it, so a check always sees upstream values learned on the same training sessions.
- **Refined values** are one calculator per estimator, reading exactly its estimator's reads, so the calculator graph is the estimator chain and cannot cycle. A unit-level aggregate (F8's `<unit>-refined`) is read only by consumers.
- **Consumers** add new pure paths that their units do not call yet. Where today's output type cannot hold the model's quantity, they get a new type and a new owner, never a reinterpreted old field.

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5 (M9).

**Spec:**
- Design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`, revision 2: §6 levels, §8 the estimator table in chain order, §9 learning, §10 live refinement, §12 Monte Carlo, §13 checking, §14 snapshots, §15 the panel.
- Math `docs/superpowers/specs/2026-11-22-race-model-math.md`: §3 levels (`levelsShift`), §4 parents, §5 drivers, §6 zero points, §7 tyres, §8 the estimator, §9 learning, §10–§13.
- Keys `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`; decisions R1–R14; `docs/specs/2026-11-22-basis-profiles-planning.md` §2, §3; research 26 §7b, §7c.
- **Contract change 5** `docs/superpowers/specs/2026-11-22-race-model-contract-change-5-observe-and-start-snapshot.md`, approved first.
- The review this revision answers: `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` (its "Resolution" section maps each finding to its fix).
- **Interfaces as built:** handoff `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (not repeated here).
- Contract `docs/architecture.md`: C3, C24, C26, C31, C32, C38, C39, C41, C43, C45, C47, C54, C55, C59, C60, C61, C62–C62d, C65, C73, C76, C80–C90.

## How this plan runs

Plan 1's "How this plan runs" points 1–6 and 9 apply unchanged. Changes:

1. **Before the first task:**
   - the user approves contract change 5 and the design decisions below, then this plan, each explicitly, and gives an explicit go;
   - M11's fix round merged (done, `97b6454a`) and Plan 1's H2 done (done);
   - `git merge main` into `race-model/integ`.
2. **Progress page:** `progress.json` carries Plan 2's task ids as below.
3. **The check data dir:**
   - every `pitwall profiles check|closure|learn` and `score` run of this plan reads `PITWALL_DATA_DIR=<ledger>/check-data`, built by S1, never the user's `~/.local/share/pitwall` (handoff §8);
   - the supervisor runs every check (workers' tools and C84 keep them off it) and pastes the reports into the task's report file;
   - one check, score or reprocess at a time, with `free -g` ≥ 6 GB first; peak memory goes in the run log (Q3 B);
   - **any change to a file in the rules version's walk** (all of `packages/domain/src`, through its index; protocol; engine `frame`, `step`, `situations`, `recorders`, `log`, `runner`, `state`, `signals`, `util`) makes every session of the check data stale. The supervisor batches such changes (workers' requests included) and runs S1 again before the next check.
4. **Merge order = chain order.** Tests and implementations run in parallel against fixture values. A task merges only once every estimator it reads is merged, and its checks run at its merge, with the upstream already learnable.
5. **Ready marker:** M5, M6, M7, M10, X1 and C7 merged → Task H3 at once. **End:** H4, then stop.
6. **Worker priority** when a slot frees (at most 8): W1, M12, M8, M7a, then M5, M6, C1, C2, M7, M10, X1, C7. Next the pace chain in its order (E3, E4, E5, E6, E7, E11, E8, E9), then the rest.

## Decisions for the user (with contract change 5; reasons in the review's "Resolution")

1. **Drift is an entry**, `drift.car` and `drift.driver`, dimensionless: a profile's random-walk step per session driven = `d · τ_v,S` for each of its entries with a session level (math §9.6 said "one drift value per profile" without a unit). Tracks and tyres get none (they change only at a game version, which is the drift break). `Profile.drift` (a bare file field, always 0) goes. Declared neutral (one default per entry, user rule); learned by E21 from the variogram of session observations (math §9.6).
2. **The field levels are the track base's own levels.** `W` and `E` are the round and session levels of `T`: `session-levels.tauW` becomes `session-levels.base.tauRound`, and `session-levels.tauS` becomes `session-levels.base.tauSession`. `session-levels.base` declares round and session levels, so refinement treats `T` like every other entry. Keys renamed in P0, before any profile file holds them.
3. **Read uncertainty by the delta method**, not 20-draw multiple imputation. Every model is linear in its read values (in logs for wear; design §8), so `s_ij = ∂v_i/∂v_j` by one extra `estimate` per read value is exact; `own` is the spread with reads fixed; `total² = own² + sᵀ Σ_reads s`. Math §8.1 allows this ("sensitivities from the estimator's own derivative"); a 20-draw regression is underdetermined with more read values than draws (review A10).
4. **A stop's cost gets its own owner, `stop-cost`.** It is per car, condition and driver role: lane loss + that role's stationary time over the stretch, with in- and out-lap tyre terms from the lap model. `PitLosses.lossMs` keeps today's meaning until Plan 3 removes its readers; no field changes meaning (review B1).
5. **Imperfection gets its own output type** (`CarImperfection`): the one-sided distribution is not forced into `CarNoise`'s symmetric σ and ρ.
6. **Weather becomes a fact list** (a new recorder, W1), so wetting, drying and the wet slope can be learned from stored sessions (review C2).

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
- **Nothing in this plan changes a run's output.** Only estimator units read `refined:*` outputs; consumers add paths their units do not call. `pnpm check` runs before every merge; `pnpm test:acceptance` waits for Plan 3.
- **Never hardcode what we learned.** Declared defaults are F8's; research numbers are only `expected` values. No production path holds a research number.
- **One way per quantity:**
  - neutralisation only through `lap-classes` and `shared/neutralised.ts`;
  - span coverage only through the projection module;
  - roles only through `roleFramesOf`, `driverRoleAt` and `profileFor`;
  - a car's own values only through P0's `carSource`;
  - frames never compared across feeds: two feeds are joined only by car and lap number.
  The owners guard and `packages/analysis/test/shared/neutralised.test.ts` enforce the first three; every brief names them.
- **Speed targets:**
  - each refined calculator ≤ 2 ms per pass (mean over lap 70 of the long-race builder, 70 laps × 20 cars);
  - one profile learned over the check data ≤ 60 s; fit-everything ≤ 10 min;
  - the chained draw ≤ 0.2 ms per simulated race for 200 values.
  Each is a `*.budget.test.ts` in the task that builds it (M8, M7a, C7).

## Review focus

1. **A basis session the value already rests on** (a practice learned before a round named it): it enters refinement only as history, never twice. Pinned in M8.
2. **An AI ↔ human handover mid-session:** every lap goes to the role its frames have, in its own feed's frame numbers. Pinned in M8, M12 and E11.
3. **A profile with no data of its own** (a new AI driver, an unseen compound, a person's first session): the learned value is its parent ± τ_between (C86); the refined value is the snapshot value widened by its levels; never 0. Pinned by `checkEstimator` and in M8.
4. **The first session after a code change** (every stored session stale): frames flow, `view.profiles` is `notApplicable` until the needed sessions are rebuilt, and the start snapshot enters at a recorded position that a replay repeats. Pinned in M5 and M6.
5. **Two feeds of one session:** counted once; each car's own values from its own feed with that feed's frames. Pinned in M12 and M7.

---

## Wave 0 (after contract change 5 is applied; P0 first)

### Task P0: Plan 2's contracts (supervisor; may delegate to one in-process agent, C78)

**Files:** `docs/architecture.md`, `docs/decisions/0015-the-pitwall-contract.md` (contract change 5, word for word); `packages/domain/src/{profiles,records,forecast}.ts`, `packages/domain/src/analyses/{stop-cost,imperfection}.ts` (new); `packages/contracts/src/topics/profiles.active.ts`; `packages/engine/src/calc/estimator-types.ts`; `packages/analysis/src/shared/slices/` (one helper, delegated); `packages/analysis/src/{rating-slope,pit-loss,fuel,wear-terms,wear-factors,session-levels}/entries.ts`, `packages/analysis/src/drift/entries.ts` (new unit, entries only), `packages/analysis/src/shared/entries/` (generator flag); `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`; the C82 ports these ripple into (`apps/bridge/src/profiles/{store,validate}.ts`, `packages/engine/test/support/{toy-estimators,profile-values}.ts`, `packages/analysis/test/shared/entries.test.ts`, M11's `check/` literals).

All domain changes of Plan 2 are made here, in one commit, so the check data is rebuilt once (review D3).

- [ ] **Step 1: contract change 5**, word for word, into `docs/architecture.md` and ADR 0015; commit `docs: contract change 5 (observe; start snapshot once current)`.
- [ ] **Step 2: domain** (`packages/domain/src/profiles.ts`; review A6, A7, A8):
  ```ts
  /** One value of one profile: what sensitivities and read fingerprints are keyed by (a driver value reads several compounds' and cars' values of one key). */
  export type ValueRef = `${ProfileId}|${EntryKey}`;
  // ProfileValue.sensitivities: Record<ValueRef, number>
  // ValueSource 'learned': sessions: { ref: SessionRef; stats: string /* fingerprint of the session's statistic */ }[]; reads: Record<ValueRef, string>
  // Profile: `drift` removed
  // EntryDeclaration gains: refined: boolean   // false for τ, drift and ratings entries: hyperparameters and game statements, never refined from one session (review D2)
  // RunSnapshots gains: startAt: number | null  // the record index the start snapshot entered at (null while none has)
  ```
  `records.ts`: `WeatherRecord = { frame: FrameNumber; at: Ms; weather: Known<number> /* the game's code */; trackTempC: Known<number>; airTempC: Known<number>; rainPct: Known<number> /* the nearest forecast sample's */ }`, a fact list `weather` (W1 records it). `forecast.ts`: `ChainedValue = { ref: ValueRef; value: number; own: number; df: number; sensitivities: Record<ValueRef, number>; block?: { id: string; covariance: Record<ValueRef, number> } }`; `StartingPoint.profileDraws?: { values: ChainedValue[] }`. `analyses/stop-cost.ts`: `StopCost = { laneMs: Known<Ms>; stationaryMs: Known<Ms>; inLapShare: Known<number>; spreadMs: number }`, `StopCosts = Record<CarId, Record<StopCondition, StopCost>>` (the car's driver role at the frame). `analyses/imperfection.ts`: `CarImperfection = { scale: Known<Ms>; shape: Known<number>; bigRatePerLap: Known<number>; bigSize: { medianMs: Known<Ms>; sigmaLog: Known<number> }; retireRatePerLap: Known<number> }`.
- [ ] **Step 3: contracts:** `ProfilesActive` gains `waiting: number` (stored sessions the start snapshot still waits for; 0 once it entered).
- [ ] **Step 4: engine, the estimator** (`estimator-types.ts`):
  ```ts
  export type Observation =
    | { kind: 'normal'; value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }
    | { kind: 'counts'; events: number; exposure: number };
  export type BlockObservation = { kind: 'normalBlock'; refs: ValueRef[]; values: number[]; covariance: number[][]; df: number; sensitivities: Record<ValueRef, Record<ValueRef, number>> };
  // Estimator<S> gains:
  /** One session's own value of each entry it concerns, for the profiles the session's roles name: θ = v + u_w + u_s (contract change 5); applies read values like `estimate`. */
  observe(s: S, read: ReadValue, ctx: EstimatorCtx): { values: Record<ValueRef, Observation>; blocks: BlockObservation[] };
  // SessionSlice.ownFeeds: readonly { car: CarId; projection: Projection; roleFrames: { ai: FrameRange[]; human: FrameRange[] } }[]   // in that feed's own frame numbers (review A4)
  ```
  `shared/slices/`: `carSource(slice, car): { projection; roleFrames }`: the car's own feed's projection and role frames as a pair if present, else the slice's.
- [ ] **Step 5: the catalogue:**
  - **Estimator ids that split** (C62a: only entries no measurement isolates may share one):
    - `pit-loss.lane-loss` → `pit-loss.lane-loss-green`, `pit-loss.lane-loss-vsc`, `pit-loss.lane-loss-sc`;
    - `fuel.neutralised` → `fuel.sc-burn`, `fuel.vsc-burn`;
    - `wear-terms.neutralised` → `wear-terms.neutralised-sc`, `wear-terms.neutralised-vsc`;
    - `wear-factors.track-correction-compound` → `wear-factors.track-correction-<id>` for 16–22, 7, 8.
  - **Blocks that stay one estimator**, with the `blockBecause` text E4, E8, E18 write:
    - `track-evolution.fuel-evolution`: "in a race fuel and evolution both run with the lap number";
    - `session-levels.levels`: "rounds differ by track base, round level and lobby difficulty at once";
    - `imperfection.distribution`: "scale and shape are two parameters of one fitted distribution of the same losses".
  - **Keys:**
    - Q2: remove `rating-slope.{practice,qualifying,race}.tauBetween`; add `rating-slope.family.tauBetween`;
    - decision 2: `session-levels.base` gets levels `{ round: true, session: true, between: true }`; `session-levels.tauW` and `session-levels.tauS` go, and their generated `session-levels.base.tauRound` and `.tauSession` take their declared defaults, expected values and estimators (`levels`, `tau-session`);
    - decision 1: new unit `drift` with `drift.car` (car, each) and `drift.driver` (driver, each, frames both), unit `dimensionless`, range [0, 1], neutral 0.5 ± 0.25, estimator `drift.variogram`, parents per entry-keys §3 (each kind → its population's same key; populations: null), `refined: false`.
  - **Rules:**
    - `refined: false` on every τ entry, every drift entry and every ratings entry;
    - a counts entry (family `rate`) declares no round or session level (an entries test);
    - `ratings.game-stated` gets no `Estimator` (game-stated, never learned).
  - The entry-keys document is updated in step; `pnpm gen:entries`.
- [ ] **Step 5b: delete M2's `rubin`** (`packages/analysis/src/shared/estimation/impute.ts`) with its tests: decision 3 replaces multiple imputation, and a deleted mechanism's tests go with it (C82).
- [ ] **Step 6: verify and commit.** `pnpm gen && pnpm vitest related <changed files> --run --maxWorkers=3`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise`; commit on integ `feat(domain): Plan 2 contracts: observe, value refs, own feeds per feed, drift entries, field levels on T (race model P0)`.

### Task W1: the weather recorder (worker, `packages/engine/src/recorders/weather/`)

**Scope:** `packages/engine/src/recorders/weather/`, its registration (delegated, the recorder registry), tests `packages/engine/test/recorders/weather.test.ts`.
- Step 3 recorder (C10): appends a `WeatherRecord` to the `weather` fact list at the first frame with weather known and at every frame any of its four fields changes. Values come from live state, which step 1 already writes from the Session packet (C8; weather is a value, not a signal, C12). Rival realism does not apply (session-wide).
- [ ] **Test phase:** "one record at the first known weather"; "a change of rain % appends one record, an unchanged frame none"; "a flashback voids the records after its target (C27)"; "shuffle within step 3 gives identical logs" (C11); a fixture segment with rain. FAIL; commit.
- [ ] **Implement phase:** PASS; commit. (Changes the rules version: merged before S1.)

### Task S1: the check data (supervisor; after P0 and W1 are merged, and again after any later change in the rules version's walk)

- [ ] With the user's bridge stopped, copy `pitwall.db` (with `-wal`, `-shm`) and `profiles/` from `~/.local/share/pitwall` into `<ledger>/check-data/`. Run `PITWALL_DATA_DIR=<ledger>/check-data pnpm pitwall reprocess` (schema 7 → 8, every session rebuilt with W1's recorder) with `free -g` first. Log duration and peak memory in the run log.

### Task M12: check-harness follow-ups (worker, `apps/bridge/src/profiles/`)

**Scope:**
- `apps/bridge/src/profiles/{check,slices.ts}` (new: `slices.ts`);
- `apps/bridge/src/cli/data-lock.ts` (new);
- `apps/bridge/src/cli/commands/{profiles,score,reprocess}.ts`;
- delegated: `apps/bridge/src/cli/serve.ts` (take the lock), `apps/bridge/src/storage/weekend-repository.ts` (`weekendIds()`);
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
  // data-lock.ts
  export function holdBridgeLock(dataDir: string): () => void;   // <data dir>/bridge.lock with the pid; serve.ts at start
  export function bridgeHolds(dataDir: string): boolean;          // a live pid holds it
  ```
- [ ] **Test phase** (temporary data dirs):
  - "own feeds: a car's realism-hidden fuel comes from its own feed, its role frames in that feed's frame numbers"; build feed B's frame numbers offset by 10 000 from feed A's (review A4);
  - "own feeds join the field by car and lap number only";
  - "two feeds still count once";
  - "byRole splits AI and human rows" (§7a);
  - "measured is observe's value";
  - "with a bridge holding the data dir, profiles check rebuilds nothing and checks current sessions only, saying how many it skipped";
  - "score and reprocess refuse with exit 2 beside a bridge";
  - "a stale lock (dead pid) does not block";
  - "weekendIds lists each weekend once".

  FAIL; commit.
- [ ] **Implement phase:** PASS; the three commands' usage lines say "refuses to rebuild while a bridge runs on the data dir"; commit.

### Task M8: live refinement (worker, `packages/analysis/src/shared/refine/`)

**Scope:** `packages/analysis/src/shared/refine/`, tests `packages/analysis/test/shared/refine/`, delegated `packages/engine/test/support/estimator-properties.ts` (`observe` properties in `checkEstimator`).

**Interfaces:**
- Consumes: M1 (`Estimator`, `profileFor`, `roleFramesOf`), M2 (`levelsShift`, the families), M3 (`sliceOf`), P0 (`Observation`, `BlockObservation`, `ValueRef`, `refined` flag), `view.basis` (`BasisContext`).
- Produces:
  ```ts
  export type EstimatorRefined = {
    live: ProfileValues;                         // θ for this session: v + u_w + u_s, predictive, with own and sensitivities (to the reads' live values)
    round: ProfileValues;                        // v + u_w, from the snapshot and the basis
    bySession: Record<string /* heldName */, ProfileValues>;  // θ in each basis session: what a downstream estimator reads when it observes that session
  };
  export const refinedId: (estimator: EstimatorId) => CalculatorId;          // 'refined:<estimator id>'
  export function estimatorCalculator(e: Estimator<unknown>, spec: { live: readonly ChangeTrigger[]; liveStatistic?: (view: DeepReadonly<EngineView>) => unknown }): QuickCalculator<Known<DeepReadonly<EstimatorRefined>>>;
  //   reads: refinedId of each of e.reads, 'decisions'; cadence { onChange: [...live, 'decisions'] }
  export function unitRefinedCalculator<Out extends RefinedValues>(id: CalculatorId, estimators: readonly Estimator<unknown>[]): QuickCalculator<Known<DeepReadonly<Out>>>;   // F8's `<unit>-refined`: the union of its estimators' `live`; read only by consumers
  export function liveSlice(view): DeepReadonly<SessionSlice>;
  export function basisSlices(view): DeepReadonly<SessionSlice>[];            // association by seat, below
  export function update(prior: ProfileValue, observations: readonly { obs: Observation; tauSession: number }[], tauRound: number): ProfileValue;  // the normal and counts algebra, below
  ```
- **The algebra:**
  - **Normal entries with levels**, for a value with snapshot `v̂ ± σ_v` and round and session τ (`<key>.tauRound`, `<key>.tauSession`, `.ai` or `.human` by the profile's kind):
    - the **round** value is the posterior of `v + u_w`: prior `v̂`, variance `σ_v² + τ_W²`; each basis observation `y_b` with variance `var_b + τ_S²` (each session keeps its own session level; with one session this is M2's `levelsShift`);
    - the **live** value is the posterior of `v + u_w + u_l`: prior the round value, variance `σ_round² + τ_S²`; the live observation with variance `var_l`;
    - `bySession[b]`: the round value, widened by `τ_S²`, updated by `y_b` alone.
  - **Blocks:** the same, jointly with covariances (the car block's Σ = 0 rides in the observation's covariance).
  - **Counts** (no levels, P0): gamma posterior from the snapshot value's mean and spread, plus basis and live events and exposure.
  - **Spreads:** `own` = posterior spread with reads fixed; sensitivities to reads = each observation's weight × its sensitivities, plus the prior's weight × the snapshot value's sensitivities; `spreadKind 'predictive'`.
  - **τ is never estimated here** (review A2).
- **Read values per session:** an estimator observing basis session `b` reads its reads' `bySession[b]`, and the live session reads their `live`. This is exact under the model, and every update is closed form.
- **Basis association by seat:** C39 gives `view.basis` only projections and team + race number per slot. Same team + race number = same car (C62), so a basis slot's roles get the profiles the current association gives the slot with the same `carKey`; unmatched slots are left out.
- **Never twice:** a basis session in a value's provenance (`source.sessions[].ref`) is left out of that value's round update.
- **Not refined:** entries with `refined: false` and every population entry (hyperparameters: τ, drift, family values, slopes; review D2) pass through from the snapshot.
- **`liveStatistic`:** an estimator whose session statistic another unit already maintains live (E16 and E18: F6's `mistakes`) may declare it. A test then pins `liveStatistic(view)` = `measure(liveSlice(view))` at every frame of a fixture (C43: one detector, F6).
- **`checkEstimator` gains two properties:** "observe recovers a planted session value within 2 spreads in ≥ 90 % of draws" and "observe's sensitivities equal finite differences of its value (1e-6)".
- [ ] **Test phase** (toy estimators of `packages/engine/test/support/toy-estimators.ts`):
  - "no basis, no live data: live = snapshot value widened by τ_W and τ_S";
  - "**one basis session at +600 ms with m 50, τ_W 210, τ_S 440 shifts the round value by +110 ms, spread 190 ms (±1 ms), math §3**" (review A1);
  - "two basis sessions each keep their own session level";
  - "τ is read from the snapshot, never estimated";
  - "a basis session in the value's provenance enters only as history";
  - "basis association by seat";
  - "a handover splits the live slice by role";
  - "a downstream estimator observes basis session b with its reads' bySession[b]";
  - "population and refined:false entries pass through";
  - "two units whose estimators read each other in chain order register without a calculator cycle" (review A3);
  - "refined = from scratch after a rewind" (C33);
  - budget `refine.budget.test.ts`: ≤ 2 ms per pass per estimator at lap 70 of the long-race builder.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M7a: the chain runner (worker, `apps/bridge/src/profiles/learn/`; after M12)

**Scope:** `apps/bridge/src/profiles/learn/{chain,delta,drift,identify}.ts`, `apps/bridge/src/profiles/check/held-out.ts` (switch to the chain), tests `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Consumes: M1's `chainOrder`; M2's families, `tauPosterior`, `driftWeight`; M3's `rounds`, `isDriven`; M12's `readStoredSlices`; P0's types.
- Produces:
  ```ts
  export type ChainInput = { estimators: readonly Estimator<unknown>[]; sessions: readonly HeldOutSession[]; learn: ReadonlySet<ProfileId> | 'all'; held: ReadValue /* every value not learned: its saved resolution */; ctx: EstimatorCtx; stats: StatsCache };
  export type ChainResult = { values: ProfileValues; statsFingerprints: Record<string /* heldName */, string>; unknown: { ref: ValueRef; why: 'insufficientData' }[] };
  export function runChain(i: ChainInput): ChainResult;
  export function deltaSpreads(e: Estimator<unknown>, s: unknown, prior: ReadValue, read: ReadValue, readsTotal: (ref: ValueRef) => number, ctx: EstimatorCtx): ProfileValues;   // decision 3
  ```
- **The run** (design §9, math §9; contract C62a):
  - one pass in `chainOrder`;
  - per session `measure`, cached by estimator id, version, `SessionRef`, feed car and rules version (C32);
  - weight per session `1 / (SE² + τ_S² + (d·τ_S)² · age)`, with `d` the profile's `drift.*` value and age in sessions driven;
  - `combine`, then `estimate` with:
    - **`prior` = each value's declared parent** (C86; `Estimator.parents`), **never the value's own current resolution** (review A9);
    - `read` = this run's values of earlier estimators, else `held`;
  - `deltaSpreads` for `own`, `total`, `sensitivities` (review A10).
  - The AI-then-human cut sits inside each driver estimator (its `estimate` solves AI profiles first, persons with those fixed).
  - `drift.variogram` runs last: it reads every estimator's session observations.
- **Guards** (basis-profiles-planning §2): sessions of an open round never count; excluded sessions; equal-car sessions for car and level entries; realism-hidden values skipped; age counts driven sessions only; a session learned before a round named it is history. **Identifiability:** a coefficient whose input never varied → `unknown('insufficientData')`, never saved.
- **Check in chain order:** `heldOut` runs `runChain` on each training fold for every estimator upstream of the checked one, then the checked one (review D1).
- [ ] **Test phase** (synthetic sessions):
  - "a second learn with nothing new changes nothing";
  - "the prior is the parent: learning twice over the same sessions gives the same spread";
  - "AI stage before humans: a person's laps never move an AI value";
  - "one-profile learning holds the others at their saved values; the car block learns all cars together";
  - "an input that never varied gives unknown";
  - "delta spreads: a planted read slope of 0.7 is recovered as the sensitivity, with 30 read values" (more than any draw count);
  - "own < total when reads are uncertain";
  - "drift: with d 0.5 an old session weighs (SE² + τ²)/(SE² + τ² + 0.25·τ²·age) of a new one";
  - "the check learns upstream on the training fold: a downstream check with a wrong upstream default still recovers the planted value";
  - budget `chain.budget.test.ts`: one profile over 30 synthetic sessions ≤ 6 s.

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

---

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
  //   a learned value's own and total spread widened by √(s² + (d·τ_v,S)² · age), d the profile's drift.* value (decision 1); declared defaults and entries without a session level unchanged; fingerprint = sha256 of the canonical JSON of { values, start }
  export const SNAPSHOT_SIDECAR = '.snapshot.json';   // <recording>.snapshot.json: RunSnapshots, startAt included
  export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot;   // missing key → declared default, from 'not in this recording'; unknown key ignored
  ```
- **Entering** (contract change 5):
  - once the slots are known, the bridge computes `needsOf`, asks the rebuild service for the stale ones (newest first, one at a time, off the frame thread; C61), and publishes `profiles.active.waiting`;
  - once all are current: `ensureFor` (track, teams, AI driver ids only, compounds), `ratingsFor(gameVersion)` (unknown → newest, marked), `buildSnapshot`, and the sidecar written with `startAt` = the record index of the next record;
  - from that record on, `SchedulerInput.profiles` holds it; before it, `view.profiles` is `notApplicable`;
  - replay and reprocess hand it over at `startAt` (C38) and never rebuild spreads.
- **A recording without a snapshot sidecar** (made before Plan 2): the bridge builds a declared-defaults snapshot entering at record 0, marked "not in this recording".
- **Mid-session:** a store change → snapshot appended + `snapshotChosen` on every feed of the session, decoded by `decodeGivenDecision` in the same change (C59, C76).
- **Age:** the per-session `driven` statistic (statistics cache, estimator id `driven`, rules-version keyed) of current sessions only. That is why the needed sessions are made current first.
- [ ] **Test phase:**
  - "the start snapshot waits for its stale sessions while frames flow, then enters at the recorded record index" (Review focus 4);
  - "replay hands it over at the same record index: the topic stream of live and replay are equal" (review A6);
  - "profiles.active.waiting counts down to 0";
  - "a profile edit mid-session appends a snapshot and commits snapshotChosen on both feeds";
  - "replay never rebuilds spreads";
  - "a recording without a snapshot sidecar replays with declared defaults from record 0";
  - "decode: missing key → declared default, unknown key ignored";
  - "drift widens a learned value by (d·τ_S)²·age; an entry without a session level is not widened";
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
- sensitivities are shown per `ValueRef`.

The rest is unchanged:
- **Interfaces:** the `profiles.*` topics and actions (handoff §2 F1); the approved mockups `docs/design/race-model/` (Q1–Q5 = A); tabs `profiles`, `learn`, `session`, `corrections`; `presentation.ts` (C66), `text.ts`, `gallery.ts`, declared actions (C74); it computes nothing (C65).
- [ ] **Test phase:** presentation completeness; each tab's gallery case at both sizes; source → emphasis role; learn and save actions; the session tab's switch sends `profiles.association.set` with the feed id; the bridge's rejection shown. FAIL; commit.
- [ ] **Implement phase:** PASS; screenshots within the budget; commit.

---

## Wave 1: the estimators E1–E21 (after P0 and M8; in parallel; merges in chain order)

### Every estimator task

- **Owner and scope:** `PITWALL_WORKER_UNIT=<unit>` (its `packages/analysis/src/<unit>/`, tests, feature `apps/bridge/src/features/<unit>/`).
- **Files:**
  - create `packages/analysis/src/<unit>/estimators.ts` (`<UNIT>_ESTIMATORS`);
  - modify `<unit>/refined.ts` (F8's skeleton → M8's `unitRefinedCalculator`), `<unit>/index.ts`, and `register.ts` (`estimators`, one `estimatorCalculator` per estimator with the row's live tags, the unit calculator);
  - tests `packages/analysis/test/<unit>/{estimators,refined}.test.ts`.
- **Each estimator:**
  - `entries` as P0's catalogue; `isolatedBy` the row's sentence; `reads` the row's ids; `parents` exactly entry-keys §3;
  - `kind`: `quick` for raw-value statistics, `incremental` only for fixed-size ones; `version: 1`;
  - `measure` uses no read value (C31); `observe` and `estimate` apply them;
  - a driver estimator keeps AI and human statistics apart and solves persons after AI profiles, with those fixed;
  - a car's own values only through `carSource`;
  - equal-car sessions contribute nothing to car, `T` or level entries.
- [ ] **Test phase:**
  - `checkEstimator(e, { gen, simulate, noData, values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, rating? })` for every estimator of the unit, M8's `observe` properties included; `simulate` plants the row's "recover" values;
  - the row's own tests;
  - "the estimator calculator with no basis and no live data gives the snapshot value widened by its levels";
  - "refined = from scratch after a rewind";
  - budget ≤ 2 ms per pass per estimator.

  FAIL; commit `test(analysis): <unit> estimators (race model E<n>)`.
- [ ] **Implement phase:** PASS; commit `feat(analysis): <unit> estimators and refined values (race model E<n>)`.
- [ ] **Supervisor at merge** (upstream merged, M7a's chain in the check):
  - for each estimator id, `pnpm pitwall profiles check <id> --leave round --json …`, once plain and once `--from-neutral`;
  - the first E task also runs `--track <the track with most sessions>` and records peak memory (Q3 B);
  - `--against` today's number where the row names one;
  - the reports go in the task's report. A from-neutral value outside `expected` ± 2 spreads is a review finding, ruled by the supervisor: estimator or expected value.
- **Merge order:** after every estimator in its reads. **Two tasks, one unit** (C80): E8 starts after E5 merges (`session-levels`), and E9 after E11 (`driver-pace`).

### The estimator table

Families: `normal`, `rate`, `linear`, `pooled`, `robust` (M2). "Recover" = values `simulate` plants. Expected values: entry-keys §2.

| Task | Unit | Estimator id → entries | Family | Isolating measurement (`isolatedBy`) | Reads | Live tags | Own tests |
|---|---|---|---|---|---|---|---|
| E1 | `pit-stop` | `stop-time` → `pit-stop.stopMs`; `stop-noise` → `pit-stop.noiseMs` | robust; pooled | the game's stationary time per stop; the spread of a session's stops around their own robust centre | –; `stop-time` | `pitStops` | recover AI 3320, human 2500 ms; "two 116 s outliers among 16.5 s stops move the centre < 0.1 s"; "a person's stops never move an AI value"; today: research 26 §2 |
| E2 | `pit-loss` | `lane-loss-green|vsc|sc` → `pit-loss.laneMs.<c>`; `in-lap-share` → `pit-loss.inLapShare` | robust; normal | F7's `stretchLosses(view.history.pitStops, view.history.crossings, laps)` minus the stationary time, per M3's `stopCondition`; the stretch's share before the timing line | `pit-stop.stop-time`, `pit-stop.stop-noise`; `lane-loss-*` | `pitStops`, `miniSectors` | "2.1 s SC on the in-lap counts as SC"; "σ_stop sets the robust cutoff"; held-out by role (§7a); today: `pit-loss` as-of on the same stops |
| E3 | `tyre-pace` | `fresh-offset` → `.freshOffset`; `loss-per-pct` → `.lossPerPct` | normal; linear | the game's `lapDeltaTime` on new sets against C3; against a compound's new set by wear % | –; – | `laps` | "C3 stays 0 exactly"; "inter and wet have no slick parent" |
| E4 | `track-evolution` | `fuel-evolution` → `.fuelEffect`, `.evolution` (block) | linear + τ grid | a session's laps against lap number and fuel, differenced against the field | `tyre-pace.*` | `laps` | builds `shared/estimation/linear-tau.ts` (delegated): `linearTau(stat, priors, tau: { s: TauPrior; w: TauPrior }, sigma): LinearEstimate & { tauS; tauW }` (2-D grid of log τ, prior ± 8 log-sd, 121 × 121), used **only by `estimate`** (learning); `observe` is the plain per-session solve; "fuel and evolution with their covariance" |
| E5 | `session-levels` | `tau-session` → `session-levels.base.tauSession` | pooled | the field level's spread between push sessions of one round (one per kind per round, most laps; ≥ 10 drivers driven; pairs at different difficulties skipped) | `track-evolution.fuel-evolution` | – | "two sessions of one kind: only the one with most laps"; "different difficulties: skipped" |
| E6 | `rating-slope` | `family` → `.family`, `.family.tauBetween`; `slope-practice|qualifying|race` → `.<kind>` | linear | AI teammates' lap difference in one car and session against their `ratings.pace` difference; family: all kinds' pairs, τ between kinds | `tyre-pace.*`, `track-evolution.fuel-evolution`; kinds + `family` | `laps` | recover qualifying 0.00026, race 0.00036 per point; "a kind with no sessions: family ± family.tauBetween"; "humans never enter"; today: research 25 |
| E7 | `car-pace` | `offset` → `car-pace.offset` (block over every car, `car-sum-0`) | linear | each team's AI mean against the field in a session, minus the rating-based pace | `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "mean over car:0…9 stays 0; My Team (41) learns without moving it"; "car levels sum to 0 per session in observe's covariance"; "equal-car sessions contribute nothing" |
| E8 | `session-levels` | `levels` → `.base` (each track), `.base.tauRound`, `.difficultySlope` (block) | linear + τ grid (E4's) | the rounds' field levels with every offset fixed, by track and lobby difficulty, τ_S fixed; human laps across lobbies as further data on the slope | `session-levels.tau-session`, `car-pace.offset`, `driver-pace.offset`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | recover slope −0.0008; "one difficulty only: difficultySlope unknown"; "T's live value carries W and E through its own levels" |
| E9 | `driver-pace` | `difficulty-slope` → `.difficultySlope`; `race-mode` → `.raceMode` | pooled | the trend of a driver's round levels against difficulty across rounds; race against push pace across rounds with both | `session-levels.levels`, `driver-pace.offset`; + `difficulty-slope` | `laps` | "one difficulty: the global slope ± τ"; "race mode only from rounds with both" |
| E10 | `tyre-warmup` | `lap-1`, `lap-2` → `.lap1`, `.lap2` | pooled | a set's first two laps against the driver's later laps on it; after a stop only the out-lap from the first mini-sector boundary after pit exit | every pace estimator above, `driver-pace.race-mode` | `laps`, `miniSectors` | "the out-lap part inside the stretch never enters"; held-out by role |
| E11 | `driver-pace` | `offset` → `driver-pace.offset` | pooled | AI frames: the driver against its rating-and-car prediction, push sessions only; human frames: human laps against the same car's prediction, AI values fixed | `car-pace.offset`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "a handover's human laps never move the AI value"; "races never teach offset"; "a person with 2 sessions keeps a wide spread" |
| E12 | `wear-factors` | `tyre` → `.tyre`; `track-correction` → `.trackCorrection`; `track-correction-<id>` × 9; `driver` → `.driver` | linear in logs; pooled | the AI field against 70/usableLife (mean of four corners); the field on one track against the tyre factor; per compound; the driver against the field, same session and compound | –; `tyre`; `track-correction`; `tyre` + corrections | `laps` | "mean of four corners only"; recover 0.64; "AI parent ai-wear-1" |
| E13 | `wear-terms` | `drying` → `.dryingPerS`; `heat` → `.heatPerC`; `neutralised-sc|vsc` → `.neutralised.<c>` | linear in logs | drying laps (wetness per lap from C8's `wetnessHistory`); inter carcass heat; SC and VSC laps | `wear-factors.*` | `laps` | "wetness in ms enters as seconds"; "< 2 s neutralised is green" |
| E14 | `fuel` | `base` → `.base`; `sc-burn`, `vsc-burn` → `.sc`, `.vsc`; `burn-factor` → `.burnFactor` | normal; normal; pooled | field burn on green laps; on neutralised laps; the driver against the field (own feed, `carSource`) | –; `base`; `base` | `laps` | "the formation lap burns nothing"; "hidden fuel is skipped" |
| E15 | `race-hazard` | `sc`, `vsc` → `.sc`, `.vsc`; `sc-duration`, `vsc-duration` → `.scLaps`, `.vscLaps` | rate | SC and VSC periods over race laps; their durations | – | `laps` | "a VSC turning into an SC counts one of each"; counts observations |
| E16 | `incident-rates` | `retirement`, `big-mistake`, `big-mistake-size` | rate; rate; robust | retirements over laps driven; F6's losses over 5 s or classified events over laps; their sizes | – | `laps` | `measure` = summary of F6's fold over the slice; live = `liveStatistic` from `mistakes`' output (M8, equality test); "a retired span opening after the finish is no retirement" |
| E17 | `race-interaction` | `pass-difficulty` → `.passDifficulty`; `racecraft` → `.racecraft` | logistic (quick); pooled | the field's passes per braking zone against the pace delta; the driver against the field | –; `pass-difficulty` | `laps` | "AI racecraft parent ai-racecraft-0" |
| E18 | `imperfection` | `distribution` → `.scale`, `.shape` (block) | robust over raw losses | per mini-sector losses against the driver's own reference (F6) | – | `miniSectors` | `liveStatistic` from `mistakes` (as E16); "no negative losses"; "neutralised and traffic losses never enter" |
| E19 | `wet-pace` | `slope` → `.slope`; `kappa` → `.kappa` | linear; pooled | wet laps (C8's `wetnessHistory`) against the dry prediction; the driver against the field on the same laps | every pace estimator, `tyre-warmup.*` | `laps` | "the slick's slope stays 1"; "one tyre class: slope unknown" |
| E20 | `track-wetness` | `wetting` → `.wetting`; `drying` → `.drying` | normal | wetness change per lap (`wetnessHistory`) against the `weather` facts (W1) | – | `laps` | today: `weather-paths/constants.ts` (8500, 3000) |
| E21 | `drift` | `variogram` → `drift.car`, `drift.driver` | pooled | `var(y_i − y_j) − se_i² − se_j² − 2τ_S² = d²τ_S²·|age_i − age_j|` over a profile's session observations of every entry with a session level (math §9.6) | every estimator with session-level entries | – (`refined: false`) | recover d 0.3 for a planted walk; "no walk: d near 0, never negative" |

E13, E19 and E20 merge after C8 (`wetnessHistory`).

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
| C8 | `track-wetness` (+ delegated `weather-paths`) | `wetnessHistory(projection: DeepReadonly<Projection>, track): Known<{ lap: number; car: CarId; wetnessMs: number }[]>` (pure, from laps and the `weather` facts; the one owner of wetness, C43; E13, E19, E20 measure through it); `wetnessRatesFromProfiles(view): Known<{ riseMsPerLap; fallMsPerLap }>` | `track-wetness` | "wetnessHistory over a stored projection equals the live track-wetness estimate at each lap of a rain fixture"; "with refined 8500/3000 the weather paths equal today's"; deletes: `WETNESS_RISE_MS_PER_LAP`, `WETNESS_FALL_MS_PER_LAP`, `trackWetness.dryRefMs` priors |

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
- **Staleness:** flagged when a session's statistics fingerprint changed, a read value's fingerprint changed, the estimator version changed, or a session was excluded or corrected (design §9.3; review A8).
- `TopicValue<'profiles.preview'>` and `null`: the preview publisher sends `{ preview: … | null }` (F1 Q2).
- [ ] **Test phase** (temporary data dir; synthetic stored sessions through the storage writer):
  - "learn then save writes provenance with statistics fingerprints";
  - "a rebuild that changes no statistic flags nothing; one that changes a session's statistic flags exactly the values resting on it";
  - "an open round's session is skipped: openRound";
  - "two feeds learn once" (Review focus 5);
  - "a stale preview's save is refused";
  - "a correction flags the session's values".

  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.
- [ ] **Supervisor:** `pnpm pitwall profiles learn all --from-neutral --json <ledger>/learn-all.json` on the check data (stores nothing elsewhere); duration and peak memory against the 10 min target; learned against expected in the report.

### Task M10: score with given profiles (worker, `apps/bridge/src/cli/commands/score.ts`; test any time, implement after M5 and M7)

- CLI `pitwall score <file> [--profiles <snapshots.json>] [--defaults <estimatorId>[,…]] [--leave-out-learn]` (C47's diagnostic rule: stores, publishes and writes nothing; refuses beside a bridge, M12):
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
- CLI `pitwall profiles closure [--track id] [--json out]`: values learned by M7a's chain on the other rounds (leave-round-out), per window kind and track, mean residual ± SE; stores nothing; refuses beside a bridge.
- [ ] **Test phase:**
  - "the warm-up term left out shows in stintStart and stop windows only";
  - "a lane loss counted twice shows in stop";
  - "neutralised laps are their own window";
  - "a perfect model gives residuals within noise".

  FAIL; commit. **Implement:** PASS; commit. **Supervisor:** one run on the check data, in the run log.

### Task C7: the chained Monte Carlo draw (worker; after C1, C3, C6)

- `packages/analysis/src/shared/chained-draw/`: `chainedValues(refined: readonly EstimatorRefined[] /* chain order */): ChainedValue[]`, built from M8's `live` values, which already hold this session's levels; **no extra session-level term** (review B3). `drawChain(values, rng): Float64Array`: `draw_i = v̂_i + Σ_j s_ij·(draw_j − v̂_j) + own_i·z_i` (z Student-t with df, normal for df 0); a block jointly (Cholesky of its covariance); one seeded sub-stream per race index (`race-forecast/draws.ts`, new `PURPOSE.profiles`).
- `race-forecast/field.ts` `createField`: with `start.profileDraws`, each car's pace, wear and imperfection come from the drawn values through C1, C3 and C6. Without it (every run in Plan 2), today's draws are unchanged. The DP uses point values (design §12).
- [ ] **Test phase:**
  - "only own spread enters: own 0 draws exactly v̂ plus its sensitivities' share";
  - "a high β draw moves the car values computed from it by s_ij";
  - "no extra session level: the draw's spread equals the live value's predictive spread";
  - "a block draws its covariance (within 5 % over 20 000 draws)";
  - "Student-t tails for df 3";
  - "same seed and index: same draws; another index: independent";
  - "without profileDraws: today's output (determinism hash)";
  - budget ≤ 0.2 ms per race for 200 values.

  FAIL; commit. **Implement:** PASS; commit.

---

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

1. Contract change 5 and the decisions approved → P0.
2. Then W1, M12, M8 in parallel; S1 after P0 and W1; M7a after M12.
3. After P0: M5, M6, M9, every consumer, and every estimator's test phase. Estimator implement phases come after M8, their merges in chain order, their checks at merge (after M7a and S1).
4. M7 after M7a and M6. M10 after M5 (implement after M7). X1 after C1, C2 and M7a. C7 after C1, C3 and C6.
5. Ready marker → H3. Last merge → H4. At most 8 workers.
