# Race model on profiles, Plan 2 of 3: estimators, consumers, checks (revision 8)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, adapted to this repo exactly as Plan 1 (`docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md` "How this plan runs"): every worker task runs as two separate `claude -p` processes (C82), a test worker, then an implement worker, each in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE`. Briefs follow `docs/tasks/_template.md`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** every value of the race model has its one estimator. Each value is learned in one fit-everything run with a preview, and refined in a run only through its term's levels. The bridge builds the run snapshot, the association and learning, and the garage panel shows them. Every consumer has a new path on refined values, and the two-layer Monte Carlo draw exists. Three diagnostics measure the result: the held-out check, the closure check, and scoring with given profiles. Nothing switches today's model off; Plan 3 switches, migrates and accepts.

**Architecture:** the same integration branch `race-model/integ`, ledger, launch command and progress page as Plan 1. **This plan implements and cites the approved spec and decides nothing about the model.** Where a step needs a model rule, it names the spec section that states it. Where the spec was silent, the user answered (listed below).

**The model in brief** (design revision 3; math §3.2, §8.1, §9.6, §12):
- A stored value = learned value + parameter spread + own spread + sensitivities by `ValueRef` + provenance (R15, R18). No drift.
- Every entry is of one kind (R34, math §3.2): **1** a term with its own level (the field's or a driver role's), with a round and a session spread; **2** a value inside a kind-1 term; **3** a shape, a spread or a game statement. Wet values are deferred (R31).
- Levels are Student-t with ν, a pipeline hyperparameter recorded with every value (R25, R25a), on the log-rate for count entries (R43).
- **In a run only kind-1 levels move** (R24a, R30): the basis moves the round levels, this session the session levels. A term starts from its learned total spread widened by its round and session spread (R35).
- Each level comes from its isolating measurement (R38). A driver role is observed against the other cars' laps in a race-clock window: its own lap as a residual against its learned prediction, each other car's lap as a residual against that car's **full** learned prediction (R42, R46). The field's `E` is observed outside warm-up windows; warm-up is observed against `E`.
- **An observation subtracts every learned value**, also one learned later in the chain; only session values (levels) keep R40's one-way order `E` → warm-up (R44). `E` and the driver levels learn from push sessions only.
- **A term starts from the whole term's spread**: the variance of the sum of its kind-1 value and every kind-2 value inside it for this car and session, widened by its round and session spread (R45).
- **Basis laps count for a driver role only where that basis session's own final association names this role's profile** (R47); car and field terms match by seat. Each basis session's final association and settings reach the view through contract change 8.
- **Learning always fits everything** (R33): one run, priors = declared parents, AI frames first, persons after (the cut), each session's statistic weighted by age through `discount` (R16, R26), one feed per session (R29).
- The Monte Carlo has two layers: learned values with own spreads and sensitivities, then each level from its posterior given those draws (R39).

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5 (M9).

**Spec:**
- Design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (revision 3): §3, §6, §7, §8, §9, §10, §12, §14, §15.
- Math `docs/superpowers/specs/2026-11-22-race-model-math.md`: §2.1, §2.4, §3.1, **§3.2 (the kind of every key)**, §4, §5, §6, §7.5, §8.1, §8.2, §9, §11, §12.
- `docs/specs/2026-11-22-basis-profiles-planning.md` §2.
- Decisions `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` §3.18–§3.20 (R15–R47).
- Contract changes 5 (`…-contract-change-5-observe-and-start-snapshot.md`) and 7 (`2026-11-23-race-model-contract-change-7-snapshot-reads-no-stored-session.md`), both applied; **contract change 8** (`2026-11-23-race-model-contract-change-8-basis-associations.md`: each basis session's final association, start time and settings reach `view.basis`), a draft the user approves before P0.
- The review of revision 7: `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` "Review of revision 7" (A1–A4 answered as R44–R47; B1–B6, C1–C11, D1–D5 applied here).
- Keys `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` (on integ; P0 changes it).
- Interfaces as built: `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (not repeated here), its §4 (owner units), §7 (expected values) and §8 (traps).
- The rewrite handoff `docs/superpowers/plans/2026-11-23-race-model-plan-2-rewrite-handoff.md`.
- Contract `docs/architecture.md`: C3, C24, C26, C31, C32, C38, C39, C41, C43, C45, C47, C54, C55, C59–C62d, C65, C73, C76, C80–C90.

## How this plan runs

Plan 1's "How this plan runs" points 1–6 and 9 apply unchanged. Changes:

1. **Before the first task:** the user approves contract change 8's text and this plan, each explicitly, and gives an explicit go. Then contract change 8 is applied on main (P0 step 0; C0: contract and ADR first), and `git merge main` into `race-model/integ` (main's docs since Plan 1's H2, contract changes 7 and 8 included).
2. **Progress page:** `progress.json` carries this revision's task ids: P0, W1, S1, S2, M12, M2b, L1, M8, M7a, M5, M6, M9, E1–E18, C1–C7, M7, M10, X1, H3, H4.
3. **The check data** (S1):
   - every `pitwall profiles check|closure|learn` and `score` run of this plan reads `PITWALL_DATA_DIR=<ledger>/check-data`, a self-contained copy: database, profiles **and recordings**, copied with `cp --reflink=always` (btrfs copy-on-write; `/home` and the ledger are one volume), with the recording paths pointing into the copy;
   - never the user's `~/.local/share/pitwall` or `recordings/` (handoff §8: this branch migrates the database to schema 8);
   - the supervisor runs every check and pastes the reports into the task's report file;
   - one check, score or reprocess at a time, `free -g` ≥ 6 GB first; durations and peak memory in the run log (Q3 B).
4. **The rules version.** P0's log-path changes and W1's recorder change the rules version once; S1 rebuilds after both. After P0's R0 step the walk reaches only the modules the log path imports. **After S1 no task edits a file of the walk** (`apps/bridge/src/storage/rules-version.ts` lists its entries: among them `pipeline/decision-sidecars.ts`, `contracts/src/ui/{types,decode}.ts`, `bridge/src/log.ts`, engine `state/`). So P0 makes every decoder and type change those files need, and M5 and M6 put their writers in their own folders (review C3). A change found necessary later is batched by the supervisor, and S1's rebuild reruns before the next check.
5. **Merge order = chain order.** Tests and implementations run in parallel against fixture values; a task merges only once every estimator it reads is merged.
6. **The data checks are measurements, batched, not merge gates:**
   - one `pnpm pitwall profiles check --all` runs the chain over the folds once and reports every merged estimator, plain and `--from-neutral` (budget ≤ 20 min);
   - the supervisor runs it after every third estimator merge and at H3, and appends each estimator's rows to its task's report;
   - an estimator task is done when merged and its rows are reported. The merge gate stays `checkEstimator` (recovery on simulated data) and `pnpm check`.
7. **Ready marker:** M5, M6, M7, M10, X1 and C7 merged → H3 at once. **End:** H4, then stop.
8. **Worker priority** when a slot frees (at most 8): W1, M12, M2b, L1 (after P0), then M8, M7a, M6, M5, C1, C2, M7, M10, X1, C7. Then the estimators: E1, E2 and the pace chain in order (E3 … E10; their implement phases after S2), then the rest.

## The user's answers

- Handoff Plan 2 §5: Q1 B (track files keep their total-loss fields; lane-loss defaults stay wide); Q2 one family τ, `rating-slope.family.tauBetween`; Q3 B (checks with `--track` first, peak memory logged; a memory fix only within 2 GB of free memory); Q4 reverted by R29 (one feed per session); Q5 A (F4's slicer as built); Q6 (b) (diagnostic CLIs refuse to rebuild beside a running bridge and check only current sessions).
- **R43** (2026-11-23): a count entry's level is Student-t on the log-rate, like every other level; its update against counts is a one-dimensional numeric integration.
- **R44–R47** (2026-11-23, the review's A1–A4): observations subtract every learned value, `E` and the driver levels from push sessions only, the human stage after the whole AI chain; the whole term's start spread; the full-prediction field reference, AI-only in the AI stage; basis laps by seat and profile.
- **Contract change 8, option A** (2026-11-23): each basis session's final association, recorded in the basis sidecar when it entered the basis, reaches `view.basis` (with its start time and settings, review B2).
- **Item 23 spike first** (2026-11-23): S2, a research spike in `pitwall-research`, checks `lapDeltaTime` against real lap-time loss before E3 and E4 implement.

## What Plan 1 built that changes

Plan 1's code was written to design revision 2. Revision 3 reworks these parts; every other Plan 1 interface stays as built (handoff §2). Tests go with their mechanism (C82): a deleted mechanism's tests are deleted, a kept behaviour's tests are ported.

| Plan 1 part | What changes | Where | Tests |
|---|---|---|---|
| F1 `Profile.drift`, the "drift-widened" and "drift break" comments (`domain/src/profiles.ts:54,115,126`), the M4 store (`store.ts:39`) and validator (`validate.ts:105`), M11's resolver (`check/resolved.ts:14`) | deleted (R15) | P0 | `apps/bridge/test/profiles/support.ts:178` ported |
| F1 `ProfileValue.sensitivities` and `block.covariance` by `EntryKey` | by `ValueRef` (math §8.1: the car block and a driver's reads cross profiles) | P0 | `engine/test/support/profile-values.ts`, bridge profile fixtures ported |
| F1 `ValueSource.learned` | sessions with statistics fingerprints, every used value by `ValueRef`, the pipeline's hyperparameters (math §9.2, R25a) | P0 | `validate.test.ts` ported |
| F1 `EntryDeclaration.levels` flags | `kind` (R34) and `between`; round and session τ only for kind 1 | P0 | `analysis/test/shared/entries.test.ts:266,291,494` ported |
| F1 `RunSnapshots` | gains `startAt` (contract change 5) | P0 | fixtures ported |
| Engine `StoredSession` (`state/basis-context.ts:5`), domain `BasisSidecar` (`basis.ts:33`) | each basis session's final association, start time and settings (contract change 8, review B2) | P0 (types, decoder), M5 (writer, loader) | basis-context fixtures ported |
| `pipeline/decision-sidecars.ts` `decodeGivenDecision` (no `snapshotChosen`, `association`; `RecordedDecision` without seat and time) | the two cases and `seat`, `committedAt` (C76, R27) | P0 (in the rules version's walk, review C3) | added |
| F1 `profiles.learn.preview { profiles }` and `ProfilesPreview` (one profile) | fit everything (R33, R37): sessions and hyperparameters in, the run summary plus every profile's drill-down out | P0 | `contracts/test/ui/decode.profiles.test.ts:17,41`, `bridge/test/ws/profile-action.test.ts:49`, `validate.test.ts:115,147` ported |
| F8 τ entries (`shared/entries/tau.ts`, every `entries.ts`) | generated from `kind`: kind 1 gains its missing round or session τ, kinds 2 and 3 lose theirs (handoff §5; the audit's per-entry list in P0 step 7); renames, new pit entries, id splits, deferred wet entries | P0 | the entry-keys parity test ported |
| M2 `rubin` (`estimation/impute.ts`) and `driftWeight` (`levels.ts:13`) | deleted (R18, R15) | P0 | `impute.test.ts` and `levels.test.ts:21-35` deleted |
| M2 `pooled.discount` (`pooled.ts:33,48`: divides variances) | carries the age weight `a_i` into `w_i = a_i / (SE_i² + τ²)` and the effective session count (math §9.6, R26) | M2b | `pooled.test.ts:22` ported |
| M2 normal levels in `tau.ts`, `pooled.ts`, `linear.ts`; no level in `rate.ts` | Student-t scale mixture with ν; penalised marginal likelihood for two τs; a τ grid in `linear`; a level on rates (R25, R43) | M2b | normal-case results stay; new tests added |
| M4 staleness (`resolve.ts:27`, `store.ts:186`) | also: another game version (R22), other hyperparameters (R25a), a changed session statistic or used value (math §9.3) | P0 (types), M7 (flagging) | `store.test.ts` ported |
| M4 `saveLearned(id, values)` | one atomic save for the whole run (R37) | M7 | added |
| M11 `heldOut` (`check/held-out.ts:61`): own value by `estimate(measure(s))`, prior = `read`, one estimator, no AI/human split; `associationOf` with humans unassigned; the CLI rebuilds beside a bridge | `observe` (contract change 5), priors = parents, age weights, the chain in order (`check --all`), split by role (handoff §7a), M6's final association, refusal beside a bridge (Q6 b) | M12, M7a | `check.test.ts` ported |
| F7 `stretchLosses` | unchanged; its callers pass only routine stops (R41) | L1, E2 | – |

Nothing of revision 6's own feeds, drift keys, nested levels, level-components blocks or rebuild from bridge start exists in code (audit of integ `f3de214a`), so nothing of it needs removing.

## Global constraints

- Plan 1's global constraints all hold: contract first (C0); supervisor-owned files (C78); tests touch no profile files, statistics cache, storage or `PITWALL_DATA_DIR` beyond a temporary dir they made (C84); scripts read projections; old-mechanism names never reused (handoff §8); profile data names sessions by `SessionRef`; keys never change meaning once in a profile file; commits carry `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Nothing in this plan changes a run's output.** Only estimator units read `round:*` and `refined:*` outputs; consumers add paths their units do not call. `pnpm check` before every merge; `pnpm test:acceptance` waits for Plan 3.
- **Never hardcode what we learned.** Declared defaults are F8's (and P0's for the new keys); research numbers are only `expected` values.
- **One way per quantity** (every brief names these):
  - neutralisation only through `lap-classes` and `shared/neutralised.ts`;
  - span coverage only through the projection module (`situationAt`, `spansOverlapping`, `membershipOf`);
  - roles only through `roleFramesOf`, `driverRoleAt`, `profileFor`;
  - a dry lap only through `dryLap`, routine stops only through `stopClasses`, the field reference only through `fieldReference`, a lap's prediction only through `lapFormulaMs`, `statePartMs` and `fullResidualMs` (L1);
  - a value in a session only through `sessionValue`, a count level only through `rateSessionValue`, a term's start spread only through `termVariance` (M8);
  - a basis session's frames for a driver role only through `basisRoleFrames` (M8: by seat and profile, R47);
  - a value's total spread only through `chainCovariance` (M2b);
  - age weights only through `ageWeight` and each estimator's `discount` (M2b, M7a);
  - a round calculator's rerun only through the scheduler's `basis` and `profiles` triggers (M8).
- **One feed per session** (R29): stored sessions are read only through M12's `readStoredSlices` (M3's `feedOf`); values realism hid are skipped, never read around (C8).
- **Replays, rebuilds and checks write nothing beside a recording** (C59: sidecars are written by live sessions only).
- **Words that must not come back** (rewrite handoff §7): drift, age in sessions driven, multiple imputation, level zero points, own feeds, "only pace and wear have levels", rebuilding at bridge start, one-profile learning, `waiting` sessions.
- **Speed targets** (each a `*.budget.test.ts` in the task that builds it):
  - a refined calculator ≤ 2 ms per pass (mean over lap 70 of the long-race builder, 70 laps × 20 cars, with three full basis sessions loaded);
  - a round calculator ≤ 150 ms per run (three full basis sessions; it runs only on its triggers);
  - fit-everything over the check data ≤ 10 min, and a learn after one race (only the new sessions measured) within the same target (R37);
  - one `profiles check --all` ≤ 20 min on the check data;
  - the chained draw ≤ 0.3 ms per simulated race for 200 values.

## Review focus

1. **A basis session the value already rests on** (a practice learned before a round named it): it enters refinement only as history, never twice (design §8 "a session counts once"). Pinned in M8.
2. **An AI ↔ human handover mid-session:** every lap goes to the role its frames have; the human laps move no AI value (the cut). Pinned in M8 and E11.
3. **A profile with no data of its own, or a person in a new car** (a new AI driver, My Team's car, a person's first session, a person changing team): the learned value is its parent ± τ_between (C86); the term starts from the whole term's spread (R45: the car driven now included) widened by its round and session spread, and the race's own laps move its session value almost all the way (R35). Pinned by `checkEstimator`, in M8 and E7.
4. **A recording without a snapshot sidecar, and the first session after a log-path change:** the snapshot never waits; it enters once the slots are known, at a record index a replay repeats; an old recording replays with declared defaults and nothing is written beside it. Pinned in M5.
5. **A session that turns wet:** its laps from the first rain record on teach no slick value, and no estimator reads a wetness estimate to decide it (R19). Pinned in L1 and E11.

---

## Wave 0

### Task P0: Plan 2's contracts (supervisor; may delegate to one in-process agent, C78)

**Files:**
- Contract change 8 (after the user approves its text): `docs/architecture.md` (C39, C62, C62c), `docs/decisions/0015-the-pitwall-contract.md`, on main.
- Domain: `packages/domain/package.json` (subpath exports), `packages/domain/src/{profiles,records,forecast,basis,session}.ts`, leaf files for `Policy`, `ProfileId`, `ProfileRole`, `SessionRef` (review C3), `packages/domain/src/analyses/{stop-cost,imperfection}.ts` (new).
- Engine core: the log-path modules' domain imports (R0); `packages/engine/src/log/types.ts` and the projection module (the `weather` list); the change-tag registry (C40); `packages/engine/src/calc/estimator-types.ts`; `packages/engine/src/state/basis-context.ts` (contract change 8); live state's `weekendId` (step 1 writes it from the Session packet, a value, C12; review B2).
- Bridge pipeline, the walk's files (review C3): `apps/bridge/src/pipeline/decision-sidecars.ts` (`decodeGivenDecision`: `snapshotChosen`, `association`; `RecordedDecision.seat`, `.committedAt`), `apps/bridge/src/pipeline/basis-sidecar.ts` (decode the recorded associations).
- Bridge storage: `apps/bridge/src/storage/` (the `weather` list as generic rows, C60); `apps/bridge/test/storage/rules-version.test.ts` (R0).
- Contracts: `packages/contracts/src/topics/profiles.preview.ts`, `packages/contracts/src/ui/{types,decode}.ts` (`profiles.learn.preview`), `packages/contracts/src/version.ts` (`CONTRACT_VERSION` 16 → 17, review B6).
- Analysis: `packages/analysis/src/shared/estimation/{impute,levels,index}.ts` (deletions); `packages/analysis/src/shared/entries/` (generator); every `packages/analysis/src/<unit>/entries.ts` step 7 names.
- `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
- The C82 ports the type changes ripple into (the rework table above).

Every domain, engine-core, storage and walk-file change of Plan 2 is made here, in one commit, so the check data is rebuilt once. The catalogue (step 7) is the supervisor's as F8 was: entry declarations are contracts that every estimator test agent reads (C81).

- [ ] **Step 0: contract change 8**, word for word, into `docs/architecture.md` and ADR 0015, on main; docs test; commit `docs: contract change 8 (each basis session's final association and settings reach the view)`; then `git merge main` into integ.
- [ ] **Step 1: R0, the rules version covers the log path only** (C90: "every module that can change log"). Today the log path imports `@pitwall/domain`'s index, so the walk reaches all of `domain`. `packages/domain/package.json` exports subpaths (`"./*": "./src/*.ts"`); every module in the walk's import closure imports the domain by subpath (`@pitwall/domain/records`, …); a depcruise rule `log-path-imports-domain-by-subpath` keeps it. `records.ts` imports `ProfileId`, `ProfileRole`, `SessionRef` and `Policy` from leaf files, so `profiles.ts` and `forecast.ts` leave the closure (review C3). Tests: "changing `packages/domain/src/analyses/forecast-score.ts`, `profiles.ts` or `forecast.ts` does not change the rules version; changing `packages/domain/src/records.ts` does".
- [ ] **Step 2: domain, profiles** (`profiles.ts`):
  ```ts
  /** One value of one profile (math §8.1): what sensitivities, block covariances and used-value fingerprints are keyed by. */
  export type ValueRef = `${ProfileId}|${EntryKey}`;
  /** Math §3.2's three-kind rule (R34); 'deferred': a wet value not learned for now (R31), it keeps its declared default. */
  export type EntryKind = 1 | 2 | 3 | 'deferred';
  /** The learning pipeline's hyperparameters (R16, R25): recorded with every learned value. */
  export type LearnHyper = { halfLifeAiDays: number; halfLifeHumanDays: number; nu: number };
  export const LEARN_HYPER_DEFAULTS: LearnHyper = { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 };   // design §9, math §3.2
  // EntryDeclaration: `levels` is replaced by
  //   kind: EntryKind;
  //   between: boolean;              // has <key>.tauBetween (a non-root parent, math §4.2)
  //   levelUnit?: EntryUnit;         // its round and session τ's unit when not the entry's: 'pctLap' for session-levels.base (math §0: W, E are % offsets),
  //                                  // 'dimensionless' (logs) for entries fitted in logs: wear, fuel, rates (math §2.2, §2.3, §4.1)
  //   in?: EntryKey;                 // kind 2 only: the kind-1 term it lies inside (math §3.2's "Level" column, R45), e.g. car-pace.offset → driver-pace.offset
  export const isRefined: (e: EntryDeclaration) => boolean;   // e.kind === 1 (population entries are never kind 1; design §10)
  // ProfileValue.sensitivities: Record<ValueRef, number>; ProfileValue.block?: { id: string; covariance: Record<ValueRef, number> }
  // ValueSource 'learned': { sessions: { ref: SessionRef; stats: string /* the session statistic's fingerprint */ }[];
  //   used: Record<ValueRef, string /* fingerprint */>;   // every value the estimate used: reads, parents, level τs (math §9.3)
  //   hyper: LearnHyper; against: string; gameVersion: string | null; estimatorVersion: number; learnedAt: string }
  // Profile: `drift` removed. RunSnapshot's comment: "every profile resolved and frozen as resolved (no widening, R15)".
  // RunSnapshots: { start: string; startAt: number | null /* record index the start snapshot entered at (contract change 5) */; snapshots: Record<string, RunSnapshot> }
  ```
- [ ] **Step 3: domain, records, basis and analysis types:**
  - `basis.ts` (contract change 8): `BasisSidecar` gains `associations?: { session: SessionRef; association: Association; at: number /* record index it entered at */ }[]`; engine `StoredSession` gains `association: Association`, `startedAt: string`, `settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number> }`.
  - `decision-sidecars.ts`: `RecordedDecision` gains, for an association decision of a human role, `seat?: CarKey` and `committedAt?: string` (R27), read and written; `decodeGivenDecision` decodes `snapshotChosen` and `association`; entries without seat decode (C38: every past sidecar replays). M5 and M6 only pass these in.
  - `records.ts`: `WeatherRecord = { frame: FrameNumber; at: Ms; weather: Known<number> /* the Session packet's current m_weather, 0 clear … 5 storm */; trackTempC: Known<number>; airTempC: Known<number> }`. No forecast field (R19: the forecast's rain chance is not rain).
  - `forecast.ts`: `ChainedValue = { ref: ValueRef; value: number; own: number; df: number; sensitivities: Record<ValueRef, number>; block?: { id: string; covariance: Record<ValueRef, number> } }`; `LevelDraw = { ref: ValueRef; tauRound: number; tauSession: number; nu: number; rate: boolean; observations: { session: string; value: number; variance: number; events?: number; exposure?: number; sensitivities: Record<ValueRef, number> }[] }`; `StartingPoint.profileDraws?: { values: ChainedValue[]; levels: LevelDraw[] }`.
  - `analyses/stop-cost.ts`: `StopCost = { laneMs: Known<Ms>; stationaryMs: Known<Ms>; releaseGapMs: Known<Ms>; inLapShare: Known<number>; spreadMs: number }`; `StopCosts = Record<CarId, Record<'green' | 'vsc' | 'sc', StopCost>>` (the car's driver role at the frame).
  - `analyses/imperfection.ts`: `CarImperfection = { scale: Known<Ms>; shape: Known<number>; bigRatePerLap: Known<number>; bigSize: { medianMs: Known<Ms>; sigmaLog: Known<number> }; retireRatePerLap: Known<number> }`.
- [ ] **Step 4: engine core and storage, the `weather` fact list:** `Lists` gains `weather: WeatherRecord[]` (`log/types.ts`); the projection skips voided entries as for every list (C27); change tag `weather` (C40); storage reads and writes it as generic rows (C60). W1's recorder appends to it.
- [ ] **Step 5: engine, the estimator** (`estimator-types.ts`; contract change 5, R40):
  ```ts
  export type Observation =
    | { kind: 'normal'; value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }   // to the values `read` gave
    | { kind: 'counts'; events: number; exposure: number; sensitivities: Record<ValueRef, number> };
  export type BlockObservation = { kind: 'normalBlock'; refs: ValueRef[]; values: number[]; covariance: number[][]; df: number; sensitivities: Record<ValueRef, Record<ValueRef, number>> };
  // Estimator<S> gains:
  /** One session's own value of each entry it concerns, θ_s = v + u_w + u_s (contract change 5, math §8.1), for the profiles the session's roles name. `read` gives learned values, except for `levelReads`, whose session values it gives. */
  observe(s: S, read: ReadValue, ctx: EstimatorCtx): { values: Record<ValueRef, Observation>; blocks: BlockObservation[] };
  /** The estimators among `reads` whose session values (levels) this one's observation uses, in math §3.2's one-way order (R40): `tyre-warmup`'s (`session-levels.levels`) and `driver-pace.difficulty-slope` / `.race-mode`'s (`driver-pace.offset`, whose round levels they trend; review C9). Acyclic; checked by chainOrder. */
  levelReads?: readonly EstimatorId[];
  /** Learned values its observation subtracts beyond `reads`, also of estimators later in the chain (R44): read from the snapshot in a run, from the stage before in learning. Not an ordering edge. */
  subtracts?: readonly EntryKey[];
  // EstimatorCtx gains: hyper: LearnHyper   // ν for estimate and observe (R25a); age weights enter only through discount (R26), never through ctx
  // SessionSlice gains: gameVersion: string | null   // the recording header's, for provenance and staleness (R22)
  ```
  `chainOrder` also checks `levelReads ⊆ reads` and throws naming the estimator otherwise.
- [ ] **Step 6: contracts, fit everything** (R33, R37; mockup `docs/design/race-model/learning-run.html`). `TopicValue` is `NonNullable` (`contracts/src/topics.ts:29`), so the topic's value wraps the run: `{ preview: ProfilesPreviewRun | null }` (as F1 Q2's publisher does; review B6):
  ```ts
  // ui/types.ts: | { kind: 'profiles.learn.preview'; sessions: SessionRef[]; hyper: LearnHyper }   (no `profiles`: one run fits every profile)
  //              `profiles.learn.save { preview }` saves the whole run; `profiles.exclude|include` stay per profile (a change means a rerun)
  // topics/profiles.preview.ts:
  export type ProfilesPreview = { preview: ProfilesPreviewRun | null };
  export type ProfilesPreviewRun = {
    fingerprint: string; hyper: LearnHyper; ranAt: string; durationMs: number;
    sessions: { used: SessionRef[]; chosen: number; fresh: SessionRef[] };
    progress?: { rebuilt: number; toRebuild: number; measured: number; toMeasure: number; estimated: number; toEstimate: number };   // while the run is computing (stale chosen sessions are rebuilt first, review B4)
    summary: { profile: ProfileId; type: ProfileType; moved: number; largest: { key: EntryKey; previous: ProfileValue; next: ProfileValue; dSigma: number }; fresh: boolean; stale: boolean }[];   // dSigma = |next − previous| / previous.total (R37)
    profiles: Record<ProfileId, { perSession: { session: SessionRef; own: Record<EntryKey, number | null>; skipped?: 'openRound' | 'excluded' | 'notDriven' | 'equalCars' | 'realism' | 'notDry' }[]; next: Record<EntryKey, ProfileValue>; previous: Record<EntryKey, ProfileValue> }>;
  };
  ```
  The decoder rejects `nu ≤ 2` and half-lives ≤ 0 (C73).
- [ ] **Step 7: the catalogue** (rewrite handoff §5; math §3.2):
  - **`kind` on every entry** exactly as math §3.2's table; τ entries are kind 3; `ratings.*` kind 3; the deferred rows (`wet-pace.*`, `track-wetness.*`, `wear-terms.dryingPerS`, `.heatPerC`) `'deferred'`; every kind-2 entry names its term in `in` (R45): `track-evolution.fuelEffect` → `track-evolution.evolution`; `car-pace.offset`, `driver-pace.raceMode`, `driver-pace.difficultySlope`, `session-levels.difficultySlope`, `rating-slope.*` → `driver-pace.offset` (R45 names the difficulty and rating terms inside the driver role's term); `wear-factors.tyre`, `wear-factors.trackCorrection` → `wear-factors.trackCorrection.<compound>` (the compound's key at use).
  - **τ generation:** `<key>.tauRound` and `<key>.tauSession` (`.ai`/`.human` for driver entries, holders `driver:ai-population` and `driver:defaults`; AI-only entries one unsuffixed pair, ruling F8 Q1) **only for kind 1**; `<key>.tauBetween` where `between`. So kind 1 gains what it lacks (`fuel.base`, `fuel.burnFactor`, `imperfection.scale`, `incident-rates.*`, `pit-loss.laneMs.*`, `pit-stop.stopMs`, `race-hazard.sc|vsc`, `race-interaction.passDifficulty|racecraft`, `track-evolution.evolution`, `tyre-warmup.lap1|2`, `wear-factors.trackCorrection.<compound>`, `wear-factors.driver`, `session-levels.base`), and kinds 2 and 3 lose theirs (`car-pace.offset`, `driver-pace.raceMode`, `wear-factors.tyre`, `tyre-pace.*`, `pit-stop.noiseMs`, the deferred entries). New τ entries are declared neutral (ruling F8 Q6) with research τs only as `expected`.
  - **Renames:** `session-levels.tauS` → `session-levels.base.tauSession`, `session-levels.tauW` → `session-levels.base.tauRound` (unit `pctLap` through `levelUnit`, their defaults and expected values kept); Q2: `rating-slope.family.tauBetween` replaces the three per-kind `tauBetween`.
  - **New entries** (R41): `pit-stop.repairMs` (declared 5200 ± 2000 ms, `from: { kind: 'game', note: 'the user\'s game observation 2026-11-23: 2.5 s → 7.7 s with a front-wing change' }`) and `pit-stop.releaseGapMs` (neutral), kind 3, driver entries `frames: 'both'`, `between: true`, parents per kind (AI population, driver defaults) in entry-keys §3.
  - **Estimator ids split** (C62a: only entries no measurement isolates share one): `pit-loss.lane-loss` → `pit-loss.lane-loss-green|-vsc|-sc`; `fuel.neutralised` → `fuel.sc-burn`, `fuel.vsc-burn`; `wear-terms.neutralised` → `wear-terms.neutralised-sc|-vsc`; `wear-factors.track-correction-compound` → `wear-factors.track-correction-<id>` for 16–22, 7, 8; new `pit-stop.repair`, `pit-stop.release-gap`.
  - **Blocks** with `blockBecause`: `track-evolution.fuel-evolution` ("in a race fuel and evolution both run with the lap number", R36); `session-levels.levels` ("rounds differ by track base, round level and lobby difficulty at once"); `imperfection.distribution` ("scale and shape are two parameters of one fitted distribution of the same losses").
  - `ratings.game-stated` has no `Estimator`. `pnpm gen:entries`; the entry-keys document updated in step (a "Kinds" column in §1).
- [ ] **Step 8: delete** M2's `rubin` (`impute.ts`) and `driftWeight` with their tests (R18, R15; C82).
- [ ] **Step 9: the ports** of the rework table (fixtures, validators, decoders, the entry tests), tests and code together (C82).
- [ ] **Step 10: verify and commit.** `pnpm gen && pnpm vitest related <changed files> --run --maxWorkers=3`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise`, then `pnpm check`; commit on integ `feat(domain): Plan 2 contracts: value refs, entry kinds, observe, fit-everything preview, weather list, rules version on the log path (race model P0)`.

### Task W1: the weather recorder (worker, `packages/engine/src/recorders/weather/`; after P0)

**Scope:** `packages/engine/src/recorders/weather/`, test `packages/engine/test/recorders/weather.test.ts`; delegated: the recorder registry entry.

- A step-3 recorder (C10) appends a `WeatherRecord` to `weather` at the first frame with the weather known, at every frame any of its three fields changes, and **at the first frame after the formation span closes** (C29 hides a record described inside formation; without this a race whose weather never changes would have no visible record, and `dryLap` would be false all race; review C4). Values from live state, which step 1 writes from the Session packet (C8; weather is a value, C12); session-wide, so no realism applies.
- [ ] **Test phase:** "one record at the first known weather"; "a change of the current weather code appends one record, an unchanged frame none"; "a flashback voids the records after its target (C27)"; "shuffle within step 3 gives identical logs (C11)"; a rain fixture segment (≤ 1 MB, C84); "a race whose weather never changes has one visible record after formation". FAIL; commit.
- [ ] **Implement phase:** PASS; `pitwall scan-situations` over every recording confirms one visible record per race (C85's rule for a recorded rule, in the report); commit. It changes the rules version, so it merges before S1.

### Task S1: the check data (supervisor; after P0 and W1 are merged, and again after any later log-path change)

- [ ] **Copy**, with the user's bridge stopped: `pitwall.db` (with `-wal`, `-shm`) and `profiles/` into `<ledger>/check-data/`, and the recordings **flat** into `<ledger>/check-data/recordings/` (`reprocess` lists that folder, `rebuild-database.ts:16,115`; review D4), all with `cp --reflink=always`; `sessions.pwrec_path` rewritten to the copy by `~/dev/personal/pitwall-research/race-model-check-data/relocate.ts` (memory: aux tools separate), which checks every new path exists.
- [ ] **Rebuild:** `PITWALL_DATA_DIR=<ledger>/check-data pnpm pitwall reprocess` (schema 7 → 8; every session rebuilt with W1's recorder), `free -g` first; nothing written beside a recording. Duration and peak memory in the run log.

### Task S2: the item 23 spike (supervisor or one research agent; in `~/dev/personal/pitwall-research/race-model-item-23/`, never in pitwall's code)

R36 makes loss per % of wear the game's `lapDeltaTime` (E3, kind 3), and the wear levels and the evolution term rest on it; deferred strategy item 23 says it is unvalidated (math §3.2 "Wear within a stint").
- [ ] On S1's check data (projections only), per compound: the lap-time difference between cars on different set ages **in the same laps** (R38's fallback measurement, which cancels evolution and fuel), against the difference `lapDeltaTime` and wear % predict; dry, clean laps only.
- [ ] Report in `docs/research/27-item-23-lap-delta-time.md`: slope ratio measured / stated with its spread, per compound and track.
- [ ] **Stop for the user** with the report. If the ratio is 1 within its spread, the pace chain runs as planned. If not, math §3.2 says loss per % is learned from lap times and joins the evolution term as a within-stint block: a spec change the user approves first. E4's block then changes, and with it the reads of E5–E10 (review D1). So **the implement phases of E3–E10, and with them C1 and C7, wait for S2**; their test phases may run. Nothing else waits.

### Task M12: the stored-slice reader and check follow-ups (worker, `apps/bridge/src/profiles/`)

**Scope:** `apps/bridge/src/profiles/{check,slices.ts,data-lock.ts}` (new: `slices.ts`, `data-lock.ts`); `apps/bridge/src/cli/commands/{profiles,score,reprocess}.ts`; delegated: `apps/bridge/src/storage/weekend-repository.ts` (`weekendIds()`), `apps/bridge/src/cli/serve.ts` (take the lock); tests in `apps/bridge/test/profiles/`, `apps/bridge/test/cli/`. M12 merges before M6, which edits `profiles/check/` after it (review D3).

**Interfaces:**
- Consumes: M11 as built (fix round merged); P0's `Observation`, `SessionSlice.gameVersion`; M3's `feedOf`, `sliceOf`, `rounds`, `finalBasis`.
- Produces:
  ```ts
  // slices.ts: the one reader of stored sessions as slices (checks, closure, learning); one feed per session (R29)
  export type StoredSlice = HeldOutSession & { gameVersion: string | null };
  export type StoredSliceSet = { sessions: StoredSlice[]; skipped: { ref: SessionRef; why: 'stale' | 'noRecording' | 'incomplete' }[] };
  export async function readStoredSlices(o: ReadCheckOptions & { association: (ref: SessionRef, slots: StoredSlots) => Association; stale: 'skip' | { wait: (refs: SessionRef[]) => Promise<void> } }): Promise<StoredSliceSet>;
  //   per session uid + weekend id: the projection of feedOf's feed; gameVersion from the recording's first packet header (`<major>.<minor>`), null without one;
  //   stale sessions: 'skip' (the diagnostic CLIs beside a bridge) or handed to `wait`, the bridge's one rebuild service, and read once current (in-bridge learning, M7; C61 "every other reader waits at its first read"; review B4)
  // data-lock.ts (Q6 b)
  export function holdBridgeLock(dataDir: string): () => void;   // <data dir>/bridge.lock with the pid; throws naming lock and pid while a live process holds it
  //   it replaces today's `drivers/.lock` check (`drivers/persons.ts:49`), which already makes a second bridge refuse: behaviour unchanged (review D5)
  export function bridgeHolds(dataDir: string): { pid: number } | null;   // a dead pid counts as none
  // held-out.ts
  export type HeldOutRow = { …as built; role: 'ai' | 'human' | 'none' };
  export type HeldOutResult = { …as built; byRole: Record<'ai' | 'human' | 'none', { meanAbs: Known<number>; coverage80: Known<number>; n: number }> };   // handoff §7a
  ```
  `measured` becomes the held-out session's `observe(measure(session))` (contract change 5). Beside a live bridge (`bridgeHolds`), `profiles check|learn`, `score` and `reprocess` rebuild nothing: they read current sessions only and list the stale ones they skipped (Q6 b; C61 "one rebuild service"); `profiles learn` beside a bridge never saves (the store is the bridge's; its `snapshotChosen` would not fire; review B4).
- [ ] **Test phase** (temporary data dirs): "two feeds count once, read from the feed with most laps"; "a realism-hidden value is skipped, never read around"; "byRole splits AI and human rows"; "measured is observe's value"; "with a bridge holding the data dir, profiles check rebuilds nothing, checks the current sessions and lists the stale ones"; "a second bridge on the data dir refuses to start, naming the lock"; "a dead pid's lock does not block"; "weekendIds lists each weekend once"; "gameVersion comes from the recording header"; "with stale: wait, a stale session is handed to wait and read once current"; "profiles learn beside a bridge refuses to save". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M2b: Student-t levels, age weights and the chain covariance (worker, `packages/analysis/src/shared/estimation/`; after P0)

Built before any estimator (C81: shared before parallel workers). Delegated: `packages/analysis/src/index.ts` exports `shared/estimation` (supervisor-owned, review B5).

**Interfaces:**
```ts
/** R16: 0.5^(age / half-life); age in days to the newest session of the run (R26). */
export function ageWeight(ageDays: number, halfLifeDays: number): number;
/** The pooled family's `discount(s, a)` carries a_i: w_i = a_i / (SE_i² + τ²), effective sessions (Σa_i)² / Σa_i² set the df (math §9.6). */
// pooled.estimate(s, prior, tau: { session: TauPrior; round: TauPrior }, nu): PooledEstimate & { tauRound: TauPosterior }
/** A level's Student-t likelihood as a scale mixture of normals (math §3.2): Gauss–Laguerre quadrature over the gamma(ν/2, ν/2) mixing variable, 16 nodes. */
export function tMarginal(y: number, se: number, tau: number, nu: number): number;   // log density
// tauPosterior(groups, prior, gridN = 1201, nu?: number): one τ on the grid, t likelihood when nu is given
/** Two or more hyperparameters (a term's round and session τ; design §6's Chung-type alternative): MAP on the log scale with log-normal priors (no boundary at 0), quasi-Newton, spreads from the Hessian. One hyperparameter keeps the grid. */
export function penalisedMarginal(logLik: (logTaus: Float64Array) => number, priors: readonly TauPrior[]): { median: number[]; lo: number[]; hi: number[]; cov: number[][] };
/** The linear family with its levels' τs learned (E4, E8; M2 ruling Q1: the grid is Plan 2's): penalisedMarginal over (τ_S, τ_W), t levels. */
export function linearTau(s: LinearStat, priors: readonly Prior[], tau: { session: TauPrior; round: TauPrior }, sigma: number, nu: number): LinearEstimate & { tauSession: TauPosterior; tauRound: TauPosterior };
/** Kind-1 entries of the robust and logistic families (design §6: "each levelled value is estimated by the pooled-sessions family"; review B3): the family per session (its estimate ± SE), then pooled with its two τs (t, ν). */
export function perSessionPooled<S>(family: { estimate(s: S): { value: number; se: number } }, sessions: readonly { s: S; weight: number; round: string }[], prior: Prior, tau: { session: TauPrior; round: TauPrior }, nu: number): PooledEstimate & { tauRound: TauPosterior };
/** The logistic family (E17's pass difficulty): per session the passes per braking zone against the pace delta, a penalised logistic fit (raw events kept, so quick, C31.1). */
export const logistic: Mergeable<LogisticStat> & { of(rows: readonly { x: number; passed: boolean }[]): LogisticStat; estimate(s: LogisticStat, prior: readonly Prior[]): { beta: number[]; cov: number[][] } };
/** A count level (R43): log-rate level Student-t, posterior by 1-D quadrature against the Poisson counts of each session. */
export function rateLevel(prior: { logMean: number; logSd: number }, tau: { round: number; session: number }, nu: number, sessions: readonly { events: number; exposure: number; weight: number }[]): { logMean: number; logSd: number; tauRound?: TauPosterior; tauSession?: TauPosterior };
/** The scale-mixture fixed point (math §3.2): three iterations of the closed-form normal update, each observation's weight (ν + 1) / (ν + r²). */
export function tUpdate(prior: { mean: number; sd: number }, obs: readonly { value: number; variance: number }[], tau: number, nu: number): { mean: number; sd: number };
/** Math §8.1 and §12: one joint covariance, A Aᵀ with A = (I − S)⁻¹ diag(σ_own), blocks inside (ties such as Σ C_c = 0 kept), over the learned layer; with `levels`, the second layer's level posteriors added given layer 1 (R39). */
export function chainCovariance(values: readonly ChainedValue[], levels: readonly LevelDraw[], refs: readonly ValueRef[]): number[][];
```
`levelsShift` stays (math §3's worked example) and is `tUpdate`'s normal step.
```ts
/** Math §4.3: an extreme thing's move from its own data is capped (limited translation, Efron–Morris): |shrunk − raw| ≤ c · se. */
export function limitedTranslation(shrunk: number, raw: number, se: number, c = 0.8): number;
```
- [ ] **Test phase:**
  - "ageWeight(365, 365) = 0.5; ageWeight(0, h) = 1";
  - "pooled: discount(s, a) carries a into w_i and the effective session count" (ported `pooled.test.ts:22`);
  - "tMarginal with ν = 1000 equals the normal marginal to 1e-4";
  - "a planted bad session (6 τ away) among 12 moves the pooled value by < 0.2 τ with ν 4 and widens τ" (R17: a bad day widens, barely moves);
  - "penalisedMarginal: τ_S 0.44 and τ_W 0.21 planted over 12 rounds of 2–3 sessions are recovered within [lo, hi] in ≥ 80 % of 200 simulations; a τ planted at 0 gives a small positive estimate, never 0";
  - "linearTau recovers a planted evolution slope and its two τs";
  - "rateLevel: overdispersed counts (planted session τ 0.5 in logs) give τ within [lo, hi]; Poisson counts give a τ near 0";
  - "tUpdate: one observation 8 τ off moves the level less than the normal update; one within 1 τ moves it as the normal does (±2 %)";
  - "chainCovariance: under Σ C_c = 0 the sum of every car's value has variance < 1e-9; a slope read directly and through the car counts once; a chain of two equals the hand computation";
  - "perSessionPooled over robust per-session centres recovers a planted value and session τ";
  - "logistic recovers a planted level and slope; combine is associative";
  - "normal-case results of M2's existing tests unchanged".
  - Budgets: `penalisedMarginal` over 20 profiles × 40 sessions ≤ 1 s; `rateLevel` ≤ 2 ms per profile.
  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task L1: shared measurement helpers (worker, `packages/analysis/src/shared/{slices,field-reference,lap-formula}/`; after P0)

The rules several estimators and consumers share, built once (C81, C43). Delegated: `packages/analysis/src/index.ts` exports them and M3's `isDriven`, `cleanLap`, `stopCondition` (review B5).

**Interfaces:**
```ts
// shared/slices/dry.ts (R19, R23; math §7.5)
/** A car's lap is dry when every weather record up to its last frame has a known code below 3 (light rain) and no AI-driven car is on an inter (7) or wet (8) at any frame of it; in a lobby without AI cars the weather alone decides. Unknown weather is not dry (C3). */
export function dryLap(lap: DeepReadonly<LapRecord>, weather: readonly DeepReadonly<WeatherRecord>[], source: MembershipSource): boolean;
// shared/slices/stops.ts (R41, R41a; math §2.4)
export type DoubleStack = { first: DeepReadonly<PitStopRecord>; second: DeepReadonly<PitStopRecord>; firstBoxExit: Ms; secondBoxArrival: Ms; secondBoxExit: Ms };
export type StopClasses = { routine: PitStopRecord[]; penalty: PitStopRecord[]; repair: PitStopRecord[]; doubleStacks: DoubleStack[] };
/** penalty: `penaltyServed`; repair: front-wing damage at the in-lap's end, none at the out-lap's end (`LapRecord.damageAtEnd`); damage `unknown('realism')` (a rival's hidden bodywork) counts as routine, any other unknown as not routine (review C5); a double stack: two cars of one team whose `boxStop` spans (car-activity-race) overlap, the second = the later arrival; routine = every other stop. Box times from the spans (race clock, C35). */
export function stopClasses(source: MembershipSource, teamOf: (car: CarId) => number | null): StopClasses;
// shared/field-reference/index.ts (R42; math §3.2)
export type LapResidual = { car: CarId; lap: number; startAt: Ms; residualMs: number /* against the car's FULL learned prediction, fullResidualMs (R46) */; clean: boolean; ai: boolean; warmup: boolean /* in a warm-up window */ };
/** Per clean lap: the mean residual of the OTHER cars' clean laps outside warm-up windows that started within ± windowMs / 2 of it (leave-one-out), with its SE; `aiOnly` (learning's AI stage, R46) keeps AI-driven laps only; no such lap in the window → absent. */
export function fieldReference(laps: readonly LapResidual[], windowMs: number, o: { aiOnly: boolean }): Map<string /* car/lap */, { refMs: number; se: number; n: number }>;
export const FIELD_WINDOW_DEFAULT_MS = 180_000;   // "a few minutes" (R42); a measuring knob each unit's config.ts declares as `fieldWindowMs` (C47)
// shared/lap-formula/index.ts (design §1, math §2.1 stored form; "one formula", design §8)
export type LapValues = { baseMs: number; fieldLevel: number; evolution: number; car: number; driver: number; difficulty: number; raceMode: number; freshOffset: number; lossPerPctMs: number; warmupMs: readonly [number, number]; fuelEffectMsPerKg: number };   // %-offsets as fractions of T
export type LapState = { progressLaps: number; fuelKg: number; setAgeLaps: number; wearPct: number; difficulty: number | null /* AI frames only */; race: boolean };
export function lapFormulaMs(v: LapValues, s: LapState): number;
//   T · (1 + fieldLevel + evolution · progressLaps + car + driver + difficulty · (D − 90)[AI] + raceMode[race] + freshOffset) + lossPerPct · wear% + warmup(setAge) + γ · fuel
/** The state part R42's residual subtracts: fuel, compound, set age and wear, evolution by session progress (no car, driver or level terms). */
export function statePartMs(v: Pick<LapValues, 'baseMs' | 'evolution' | 'freshOffset' | 'lossPerPctMs' | 'warmupMs' | 'fuelEffectMsPerKg'>, s: LapState): number;
/** R46: a lap's residual against its car's full learned prediction (state part, car, driver, difficulty, race mode), levels at 0. */
export function fullResidualMs(lapMs: number, v: LapValues, s: LapState): number;
/** Session progress: the field's mean completed laps at the lap's start (in a race the lap number). */
export function progressLapsAt(laps: readonly DeepReadonly<LapRecord>[], at: Ms): number;
```
Wet terms (`(slope_k + κ_d) · w`) are absent: wet values are deferred (R31) and slick values learn from dry laps, where `w` = 0.
- [ ] **Test phase:** "the first lap after the first light-rain record is not dry; a lap after the rain stopped is still not dry"; "a session under overcast with the AI field on inters is not dry (R19)"; "a human's inter lap in a dry session: dryLap is true for the others' laps"; "no weather records: no dry lap"; "a lobby without AI cars: the weather alone decides"; "a penalty-served stop, a front-wing change and a double stack's second car are not routine; the first car of a double stack is"; "double stack box times come from the boxStop spans"; "fieldReference leaves the lap's own car and warm-up laps out, widens with fewer laps, gives nothing for an empty window, and with aiOnly holds no human lap"; "a slow person's full residual is near 0, so it does not shift the reference (R46)"; "realism-hidden damage counts as routine"; "lapFormulaMs on a hand-computed Austin lap to 1 ms"; "statePartMs has no car, driver or level term"; "the difficulty term acts only with difficulty set". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M8: refinement through the levels (worker, `packages/analysis/src/shared/refine/`; after M2b)

**Scope:** `packages/analysis/src/shared/refine/`, tests `packages/analysis/test/shared/refine/`; delegated: `packages/engine/test/support/estimator-properties.ts` (`observe` properties in `checkEstimator`), `packages/engine/src/calc/types.ts` (the `ChangeTrigger` union) with `packages/engine/src/calc/scheduler.ts` (the `basis` and `profiles` triggers, counted in `isAffected` too, `scheduler.ts:203–209`: else the round calculator never runs when the snapshot enters; review B1), and `packages/analysis/src/index.ts` (exports, review B5).

**Interfaces:**
- Consumes: M1 (`Estimator`, `profileFor`, `roleFramesOf`, `chainOrder`), M2b (`tUpdate`, `rateLevel`, `chainCovariance`), M3 (`sliceOf`), L1 (`lapFormulaMs`, `fullResidualMs`, `fieldReference`), P0 (`Observation`, `ValueRef`, `isRefined`, `EntryDeclaration.in`, `LevelDraw`), `view.basis` with each basis session's association, start time and settings (contract change 8).
- Produces:
  ```ts
  /** R45: the whole term's start variance: the variance of the sum of the kind-1 value and every kind-2 value with `in: term`, for this car and session (the car driven now, race mode only in a race, the difficulty and rating terms at this lobby), coefficients from L1's lap formula, by chainCovariance over those refs and every population value they read (review C8). */
  export function termMembers(entries: readonly EntryDeclaration[], term: EntryKey, slot: { car: ProfileId; driver: ProfileId; role: 'ai' | 'human' }, session: { kind: SessionKind; difficulty: number | null; ratingPace: Known<number> }): { ref: ValueRef; coef: number }[];
  export function termVariance(members: readonly { ref: ValueRef; coef: number }[], values: ReadValue): number;   // pure: the same in a run (the snapshot's values) and in learning (M7a's)
  /** The one meaning of "a value in a session" (math §3.2, R35): a kind-1 term starts at its learned value with the variance `termVariance` gives, widened by its round and session τ (Student-t, its recorded ν); the round level is updated by every round observation except `target`'s (each with variance + τ_S², t weights by tUpdate); θ_target = that, widened by τ_S, updated by target's own observation ('new': none, the next session's prediction). */
  export function sessionValue(learned: ProfileValue, termVar: number, levels: { tauRound: number; tauSession: number; nu: number }, round: readonly { session: string; obs: Observation }[], target: string | 'new'): ProfileValue;
  /** The same for a count entry (R43), through M2b's rateLevel. */
  export function rateSessionValue(learned: ProfileValue, termVar: number, levels: { tauRound: number; tauSession: number; nu: number }, round: readonly { session: string; obs: Observation }[], target: string | 'new'): ProfileValue;
  /** R47: the frames of basis session `b` that count for a driver role whose profile is now `profile`: the seat's (same carKey) role frames (roleFramesOf) where b's recorded final association names `profile` for that role; none otherwise. Car and field terms use the seat's frames. */
  export function basisRoleFrames(b: DeepReadonly<StoredSession>, seat: CarKey, role: 'ai' | 'human', profile: ProfileId): FrameRange[];
  export type RoundOutput = { round: ProfileValues /* the round level given the basis */; bySession: Record<string /* heldName */, ProfileValues> /* θ_b: leave-b-out, then y_b */; observations: Record<ValueRef, { session: string; obs: Observation }[]> };
  export type LiveOutput = { live: ProfileValues /* θ_live: own conditional on the reads, total = chainCovariance's diagonal */; levels: LevelDraw[] /* what C7 draws */ };
  export const roundId: (e: EstimatorId) => CalculatorId;    // 'round:<id>'; reads roundId of each of e.levelReads + 'decisions'; cadence { onChange: ['basis', 'profiles'] }
  export const refinedId: (e: EstimatorId) => CalculatorId;  // 'refined:<id>'; reads roundId(e), refinedId of each of e.levelReads, spec.liveFrom's unit, 'decisions' (C39; review D5); cadence { onChange: [...live, 'profiles'] }
  export function roundCalculator(e: Estimator<unknown>): QuickCalculator<Known<DeepReadonly<RoundOutput>>>;
  export function refinedCalculator(e: Estimator<unknown>, spec: { live: readonly ChangeTrigger[]; liveFrom?: { unit: CalculatorId; statistic: (output: unknown) => unknown } }): QuickCalculator<Known<DeepReadonly<LiveOutput>>>;
  export function unitRefinedCalculator<Out extends RefinedValues>(id: CalculatorId, estimators: readonly Estimator<unknown>[]): QuickCalculator<Known<DeepReadonly<Out>>>;   // F8's `<unit>-refined`: the union of its estimators' `live`; read only by consumers
  export function liveSlice(view): DeepReadonly<SessionSlice>;
  export function basisSlices(view): DeepReadonly<SessionSlice>[];
  ```
- **What moves:** only kind-1 entries (`isRefined`) of the profiles the roles name; every kind-2, kind-3, deferred and population value passes through from the snapshot unchanged (R24a, R30; design §10). A refined value = its learned value plus its levels.
- **What each observation reads** (R40, R44): its `levelReads`' session values (`bySession[b]` for basis session `b`, `live` for this session); every learned value it subtracts (its `reads` and `subtracts`, also of estimators later in the chain) from the snapshot. Learned values are no calculator output, so the calculator graph has no cycle.
- **`E` and the field reference use the same laps** (R44, R46): every car's clean laps outside warm-up windows, each as its full residual (L1). So a car whose learned value is off (a person on driver defaults) shifts `E` by its error / n and every other car's level by about −error / n, which cancel in each other car's forecast; the error stays in that car's own level.
- **The triggers:** the round part reruns only on two scheduler-derived `ChangeTrigger`s (like `leaderLap`, not new C40 tags): `basis` (the basis in `view.basis` differs from the previous pass's) and `profiles` (`view.profiles`' fingerprint or association differs: the start snapshot entering at `startAt`, a `snapshotChosen`, an `association` decision). A plan decision fires neither. A quick unit keeps nothing between passes (C31); the scheduler hands the round output to the refined calculator through its declared read.
- **τ and ν** come from the run snapshot and are never estimated here.
- **Basis frames by seat and profile** (R47, contract change 8): a driver role's round level takes a basis session's frames only through `basisRoleFrames`, by that session's recorded final association; car and field terms match by seat (C62). A basis session's lobby difficulty and equal-car flag come from its recorded settings.
- **Never twice:** a basis session in a value's provenance (`source.sessions[].ref`) is left out of that value's round observations (design §8).
- **`liveFrom`** (E16, E18: F6's `mistakes`): its unit is a declared read (C41). Pinned: `statistic(view.outputs[unit])` = `measure(liveSlice(view))` at every frame of a fixture (C43: one detector).
- **`checkEstimator` gains:** "observe recovers a planted session value θ_s within 2 spreads in ≥ 90 % of draws"; "observe's sensitivities equal central finite differences of its value (1e-6)".
- [ ] **Test phase** (toy estimators):
  - "one basis session at +600 ms with m 50, τ_W 210, τ_S 440 and ν 1000 shifts the round level by +110 ms, spread 190 ms (±1 ms)" (math §3);
  - "with ν 4 a basis session 6 τ off moves the round level less than with ν 1000" (R25);
  - "R35: a term whose learned value is wide (lane loss ±4 s) starts wide, and one live observation moves its session value to within 10 % of what it shows";
  - "R45: a person learned in another car, now in My Team's car 41 on its default, starts with the car's spread in the term, and their first laps move it most of the way"; "race mode's spread enters the start in a race only";
  - "a person on defaults 1 % off among 19 AI cars: every AI car's forecast (its learned value + E + its level) stays within 0.01 % of its truth, and the person's own error lands in their level";
  - "θ_b uses y_b once: with two basis sessions θ_b = the leave-b-out round level, widened by τ_S, updated by y_b";
  - "no basis, no live data: θ_live = the learned value with total² + τ_W² + τ_S² (t predictive sd)";
  - "a kind-2 value (car-pace.offset) and a population value pass through unchanged";
  - "a basis session in the value's provenance enters only as history" (Review focus 1);
  - "basis frames by seat and profile: another driver's practice day on this seat never enters this role's round level; an AI-then-human seat splits; car and field terms match by seat";
  - "a handover splits the live slice by role; the human laps move no AI value" (Review focus 2);
  - "warm-up's observation reads E's session value, E reads no driver level: two units register without a calculator cycle";
  - "the round calculator does not run on a lap or a plan decision; it runs when the start snapshot enters at startAt, on snapshotChosen, on association and on basisChosen" (through `isAffected`, review B1);
  - "liveFrom's unit is a declared read: the guarded view does not throw";
  - "a count entry's session value follows rateSessionValue";
  - "θ_live's total equals chainCovariance's diagonal; own is conditional on the reads";
  - "refined = from scratch after a rewind";
  - budgets: refined ≤ 2 ms per pass, round ≤ 150 ms per run (Global constraints).
  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M7a: the chain runner (worker, `apps/bridge/src/profiles/learn/`; after M12, M2b and M8)

**Scope:** `apps/bridge/src/profiles/learn/{chain,spreads,identify}.ts`, `apps/bridge/src/profiles/check/held-out.ts` (onto the chain), `apps/bridge/src/cli/commands/profiles.ts` (`check --all`), tests `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Consumes: M1's `chainOrder`; M2b's families, `ageWeight`, `chainCovariance`; M3's `rounds`, `isDriven`; M8's `sessionValue`, `rateSessionValue`; M12's `readStoredSlices`; P0's types.
- Produces:
  ```ts
  export type ChainInput = { estimators: readonly Estimator<unknown>[]; sessions: readonly StoredSlice[]; hyper: LearnHyper; excluded: (profile: ProfileId, ref: SessionRef) => boolean; declared: ReadValue /* every value's declared default: the parents' roots */; ctx: EstimatorCtx; stats: StatsCache };
  export type ChainResult = { values: ProfileValues; bySession: Record<string /* heldName */, ProfileValues>; statsFingerprints: Record<string /* estimator/held */, string>; unknown: { ref: ValueRef; why: 'insufficientData' }[]; newestSession: SessionRef; gameVersion: string | null };
  export function runChain(i: ChainInput): ChainResult;
  ```
  `pitwall profiles check --all [--from-neutral] [--json out]`: one chain run per fold, a row set per merged estimator.
- **The run** (design §9, math §9; C62a; basis-profiles-planning §2), always every profile (R33):
  - one pass in `chainOrder` over AI-driven frames; **then** the whole human stage, each estimator again on human-driven frames with every AI-stage value fixed, `δ_diff` and race mode included (the cut, math §9.4, R44);
  - an observation subtracts every learned value (R44): in the AI stage the game-stated stage's and the estimators already run, never a later one's and never a previous run's (the data rules make later AI-stage values unneeded: `E` and the driver levels learn from push sessions only, warm-up windows are left out, difficulty is one per lobby); in the human stage every AI-stage value; the field reference holds AI-driven laps only in the AI stage, every car's in the human stage (R46);
  - per session `measure`, cached by estimator id, version, `SessionRef`, feed car, rules version and the fingerprint of the session's final association (a correction re-cuts the slices; review C7) (C32); a learn after one race measures only the new sessions (R37);
  - **weights** (R16, R26): each session's statistic is `discount(s, a_i)` before `combine`, `a_i = ageWeight(days from the session to the run's newest session, hyper.halfLifeAiDays | halfLifeHumanDays)` by the frames' kind; track, car and tyre values unweighted;
  - `estimate` with `prior` = each value's declared parent (C86: never a previously learned value, so learning twice over the same sessions gives the same values); its round and session τ learned inside it with the run's ν (M2b);
  - after each estimator, its `bySession` from `sessionValue` (the same function as in a run); a downstream `observe` of session `i` reads its `levelReads`' `bySession[i]` and every other read's learned value;
  - `own` = the spread with reads fixed; `sensitivities` = central secants against each read's learned value, step = the read's own spread (math §8.1); `total` = `chainCovariance`'s diagonal over the learned layer once the chain has run;
  - **guards:** an entry learns only from sessions of its `teaches` kinds (design §9); sessions of an open round never (R6; M3's `rounds`); excluded sessions per profile; equal-car-performance sessions only for driver values (design §4); realism-hidden values skipped; slick values only on `dryLap` laps; deferred entries skipped (they keep their declared defaults); a session learned before a round named it counts as history (design §8);
  - **identifiability** (math §9.5): a coefficient whose input never varied in its data → `unknown('insufficientData')`, not saved as a number;
  - provenance per value: sessions with their statistics fingerprints, every used value by `ValueRef` with its fingerprint, `hyper`, `against`, the newest session's game version, estimator version, date.
- **The check in chain order:** `heldOut` runs `runChain` on each training fold (upstream first, then the checked estimator); per fold only `estimate` reruns, statistics are cached once and a fold is a `subtract` (exact); upstream results are shared by the folds of one round.
- [ ] **Test phase** (synthetic sessions):
  - "a second learn with nothing new changes nothing, τs included";
  - "the prior is the declared parent: learning twice over the same sessions gives the same values and spreads";
  - "a session 365 days older than the newest weighs 0.5 for AI frames and 0.06 for human frames (half-lives 365, 90)"; "track, car and tyre values are unweighted";
  - "a new session changes the weights, never a cached statistic";
  - "AI stage before humans: a person's laps move no AI value"; "the human stage reads δ_diff and race mode"; "an AI-stage observation reads no value learned later in its stage and no previous run's value"; "E and the driver levels learn from push sessions only"; "a correction changes the statistics' cache key";
  - "a downstream observe reads its levelReads' bySession and the other reads' learned values";
  - "provenance lists every value the estimate used, with fingerprints and hyper";
  - "an open round's session is never learned from"; "an equal-car session teaches only driver values"; "a wet lap teaches no slick value"; "a deferred entry keeps its declared default";
  - "an input that never varied gives unknown";
  - "a non-linear read (a robust cutoff): secant sensitivities give 80 % ± 10 % coverage of the planted truth over 200 simulations";
  - "check --all runs the chain once per fold and reports every estimator"; "an entry never learns from a session kind outside its teaches";
  - budget `chain.budget.test.ts`: fit everything over 30 synthetic sessions and five estimators ≤ 40 s; a leave-round-out `check --all` over 30 sessions, 12 rounds ≤ 40 s.
  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Wave 1: bridge mechanisms (after P0)

### Task M5: the run snapshot (worker, `apps/bridge/src/profiles/snapshot/`, `apps/bridge/src/pipeline/`)

**Scope:** `apps/bridge/src/profiles/snapshot/` and `apps/bridge/src/profiles/basis/` (new); `apps/bridge/src/pipeline/{session-processor,feed-pipeline,basis-run}.ts`; `apps/bridge/src/cli/process-recording.ts`; delegated: `apps/bridge/test/helpers/not-yet-bound.ts` (remove `profiles.active`); tests in `apps/bridge/test/profiles/snapshot/`, `apps/bridge/test/pipeline/`. After M6 (it uses `finalAssociation`, and both edit `feed-pipeline.ts`; review D3). A file this task needs that `rules-version.ts` lists is reported, not edited (How this plan runs, point 4).

**Interfaces:**
- Consumes: M4's `ProfileStore` (`resolvedAll`, `ensureFor`), F5's `ratingsFor`, M1's `profilesOf`, M6's `startAssociation` (until M6 merges: track, `car:<team>`, `tyre:<id>`, AI → `driver:ai:<id>`, human → null).
- Produces:
  ```ts
  export function buildSnapshot(values: Record<ProfileId, Record<EntryKey, ProfileValue>>, start: Association): RunSnapshot;   // values as resolved, no widening (R15); fingerprint = sha256 of the canonical JSON of { values, start }
  export const SNAPSHOT_SIDECAR = '.snapshot.json';   // <recording>.snapshot.json: RunSnapshots, startAt included
  export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot;   // a key the code wants and the snapshot lacks → declared default, from 'not in this recording'; an unknown key ignored (design §14)
  export function gameVersionOf(header: PacketHeader): string;   // `<gameMajorVersion>.<gameMinorVersion>`
  ```
- **Entering** (C62a as changed by contract change 7): once the session's slots are known, the bridge calls `ensureFor` (track, teams, AI driver ids only, compounds; M4 review note 2), `ratingsFor(gameVersion)` (unknown → newest, marked), builds the start association and the snapshot, reading no stored session, and writes the sidecar with `startAt` = the record index of the next record. From that record on `SchedulerInput.profiles` holds it; before it `view.profiles` is `notApplicable`. Replay and reprocess hand it over at `startAt` (C38).
- **A recording without a snapshot sidecar** (made before Plan 2): the snapshot enters at the record where its slots become known, as live; every key gets its declared default (C62a: a key missing from the snapshot → declared default), marked "not in this recording"; its start association = ids with human roles null (a correction is not a sidecar, so it never reaches a replay, C38; review C2). It is built in memory and **never written**: replays, rebuilds and checks write nothing beside a recording (C59).
- **M5 only resolves** (review C1): replays, rebuilds and checks never call `ensureFor` and never write the store; game-version staleness is M7's.
- **A late feed or a restart** (review C10): a feed joining later is handed the newest run snapshot at its first frame with slots known (C76); a continued recording (C59) reuses its sidecar's `start` and `startAt` and writes no new start snapshot.
- **Mid-session:** a store change → a snapshot appended to the sidecar + `snapshotChosen` on every feed of the session (C76).
- **Basis associations** (contract change 8): when a basis session enters this run's basis (at start, or by the basis-chosen decision naming it), the bridge reads its final association (M6's `finalAssociation`) and appends it to the basis sidecar with the record index; the loader fills `StoredSession.association`, `startedAt` and `settings`; a replay reads the recorded association; a basis session without one gets the association from its slots, human frames none.
- [ ] **Test phase:** "the start snapshot enters once the slots are known, at the recorded record index, while frames flow; nothing waits" (Review focus 4); "replay hands it over at the same record index: the topic streams of live and replay are equal"; "a profile edit mid-session appends a snapshot and commits snapshotChosen on both feeds"; "the snapshot holds values exactly as resolved"; "a recording without a snapshot sidecar replays with declared defaults from the record its slots are known, and no file is written beside it"; "a rebuild writes no file in the recording's folder"; "decode: missing key → declared default, unknown key ignored; committed sidecars of every past format decode"; "an unknown game version uses the newest ratings file and says so"; "ensureFor gets AI driver ids only"; "a replay or rebuild never writes the store"; "a late feed gets the newest snapshot"; "a restarted session reuses start and startAt"; "a basis session's association is recorded when it enters and a later correction does not change the replay"; "a basis session without a recorded association: from its slots, humans none"; "a fixture segment's topic stream hash is unchanged". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M6: roles and the association (worker, `apps/bridge/src/profiles/association/`)

**Scope:** `apps/bridge/src/profiles/association/` (new); `apps/bridge/src/profiles/store.ts` (`association.set|correct` leave `PLAN_2`); `apps/bridge/src/profiles/check/stored-slices.ts` (replace `associationOf`; after M12, review D3); `apps/bridge/src/pipeline/feed-pipeline.ts` (passes seat and time into P0's `RecordedDecision`); delegated: `apps/bridge/test/helpers/not-yet-bound.ts` (remove `profiles.association`); tests in `apps/bridge/test/profiles/association/`.

**Interfaces:**
```ts
/** C62c, contract change 7, R27: one naming of a person for a seat, from a decisions-sidecar entry or a correction file. */
export type SeatNaming = { seat: CarKey; profile: ProfileId | null; committedAt: string /* ISO time */; from: 'decision' | 'correction' };
export function seatNamings(dataDir: string, recordingsDir: string): SeatNaming[];   // every decisions sidecar's association entries + every correction file; a decision a flashback voided still counts (contract change 7 §3)
export function startAssociation(slots: StoredSlots & { aiSlots: readonly boolean[]; carKeys: readonly CarKey[] }, namings: readonly SeatNaming[]): Association;   // per human role: the newest naming for its seat made before this session started, else null
export function finalAssociation(start: Association, decisions: readonly DeepReadonly<DecisionRecord>[], correction: AssociationCorrection | null): Association;   // correction, else newest decision per role, else start (C62c)
export type AssociationCorrection = { session: SessionRef; roles: { role: ProfileRole; profile: ProfileId | null; seat: CarKey | null; committedAt: string }[] };
```
- **Corrections are user data** (C62c), so never in SQLite (C60): `PITWALL_DATA_DIR/profiles/associations/<sessionUid>_<weekendId>.json`, written temp + rename; never a fact (C24); a correction marks values learned from that session stale (math §9.3).
- `profiles.association.set { feedId, role, profile }` → an `association` decision on every feed of that feed's session (C76), the sidecar entry with seat and time; `decodeGivenDecision` decodes it; a late feed gets the newest per role at its first frame with slots known. Publishes `profiles.association`. Today's seat links migrate in Plan 3.
- [ ] **Test phase:** "start association: the newest earlier naming for the seat, decision or correction, by commit time"; "an empty restart in between does not reset it"; "a naming on a seat that never had human frames counts"; "a voided decision still counts as a naming"; "no naming: null, unassigned 1"; "set on one feed commits on both, a late feed gets it"; "track null rejected"; "a correction is a file, changes the final association, never the log or the database, and marks learned values stale"; "final: correction over decisions over start"; "decodeGivenDecision decodes association; old sidecar entries without seat decode"; "the held-out check reads the final association". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M9: the garage panel (worker, `PITWALL_WORKER_UNIT=garage`)

- **Interfaces:** the `profiles.*` topics and actions (handoff §2 F1, P0 step 6); the approved mockups `docs/design/race-model/` (round 1 answers Q1–Q5 = A; `learning-run.html` for the `learn` tab, `learning-preview.html` as its per-profile drill-down); tabs `profiles`, `learn`, `session`, `stored`; `presentation.ts` (C66), `text.ts`, `gallery.ts`, declared actions (C74).
- It computes nothing (C65): spreads as stored (`own`, `total`), Δσ from the topic, sensitivities per `ValueRef`.
- [ ] **Test phase:** presentation completeness; each tab's gallery case at both sizes; source → emphasis role (declared amber, C68); the learn tab sends `profiles.learn.preview { sessions, hyper }` and `profiles.learn.save`; its filters (new, moved ≥ 0.5σ, all) are window-local (C73); the session tab's switch sends `profiles.association.set` with the feed id; the bridge's rejection shown. FAIL; commit.
- [ ] **Implement phase:** PASS; screenshots within the budget; commit.

---

## Wave 1: the estimators E1–E18 (after P0, L1 and M8; in parallel; merges in chain order)

### Every estimator task

- **Owner and scope:** `PITWALL_WORKER_UNIT=<unit>` (its `packages/analysis/src/<unit>/`, tests, feature `apps/bridge/src/features/<unit>/`).
- **Files:** create `packages/analysis/src/<unit>/estimators.ts` (`<UNIT>_ESTIMATORS`); modify `<unit>/refined.ts` (F8's skeleton → M8's `unitRefinedCalculator`), `<unit>/index.ts`, `<unit>/config.ts` where it uses `fieldWindowMs`, and `register.ts` (`estimators`; per estimator M8's `roundCalculator` and `refinedCalculator` with the row's live tags; the unit calculator); tests `packages/analysis/test/<unit>/{estimators,refined}.test.ts`.
- **Each estimator:**
  - `entries` as P0's catalogue; `isolatedBy` the row's measurement; `reads` and `levelReads` the row's; `parents` exactly entry-keys §3;
  - `kind`: `quick` for raw-value statistics, `incremental` only for fixed-size ones (design §8); `version: 1`;
  - `measure` uses no read value (C31); `observe` and `estimate` apply them;
  - a kind-1 entry learns its round and session τ inside `estimate` (M2b, the run's ν), except `session-levels.base`, whose session τ E5 learns and round τ E8 (design §8, math §3); kinds 2 and 3 learn none;
  - an each-entry's shrunk value goes through `limitedTranslation` (math §4.3);
  - slick values count only `dryLap` laps (L1); pit values only the stop classes the row names (L1);
  - a driver role's level is observed against `fieldReference` (R42, R46: the other cars' full residuals, outside warm-up windows, AI-driven laps only in learning's AI stage), never against `E`;
  - its observation subtracts every learned value the lap formula holds for that lap, declaring those beyond `reads` in `subtracts` (R44); `E` and the driver levels learn from push sessions only (R44);
  - a kind-1 entry of the robust or logistic family learns its value and τs per session through `perSessionPooled` (design §6; review B3);
  - a driver estimator keeps AI and human statistics apart and solves persons after AI profiles, with those fixed;
  - equal-car sessions contribute nothing to car, `T` or level entries (design §4).
- **Start:** the test phase starts after M8 and L1 are merged (it uses their `checkEstimator` properties and helpers; review D2); E3–E10's implement phases also wait for S2.
- [ ] **Test phase:** `checkEstimator(e, { gen, simulate, noData, values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, rating? })` for every estimator of the unit, M8's `observe` properties included, `simulate` planting the row's "recover" values; the row's own tests; "with no basis and no live data the refined value is the learned value widened by its levels (kind 1) or unchanged (kinds 2, 3)"; "refined = from scratch after a rewind"; the budgets. FAIL; commit `test(analysis): <unit> estimators (race model E<n>)`.
- [ ] **Implement phase:** PASS; commit `feat(analysis): <unit> estimators and refined values (race model E<n>)`.
- **Data check:** batched (How this plan runs, point 6); a from-neutral value outside `expected` ± 2 spreads is a review finding, ruled by the supervisor (estimator or expected value). The first batch also runs `--track <the track with most sessions>` and records peak memory (Q3 B).
- **Merge order:** after every estimator in its reads. Two tasks on one unit run one after the other (C80): E8 after E5 (`session-levels`), E9 after E11 (`driver-pace`).

### The estimator table

Families: M2/M2b's `normal`, `rate` (with `rateLevel`), `linear` (`linearTau` where it learns τs), `pooled`, `robust`. Kind per math §3.2. "Recover" = values `simulate` plants; expected values: entry-keys §2.

| Task | Unit | Estimator id → entries (kind) | Family | Isolating measurement (`isolatedBy`) | Reads (`levelReads`) | Live tags | Own tests |
|---|---|---|---|---|---|---|---|
| E1 | `pit-stop` | `stop-time` → `.stopMs` (1, driver role); `stop-noise` → `.noiseMs` (3); `repair` → `.repairMs` (3); `release-gap` → `.releaseGapMs` (3) | robust per session + `perSessionPooled`; pooled; robust; robust | the game's stationary time, routine stops only; the spread of a session's routine stops around their own robust centre; a repair stop's stationary time minus the driver's stop time; a double stack where the second car arrived before the first left: (second's box exit − its stop time) − first's box exit (math §2.4's wait, solved for the gap) | –; `stop-time`; `stop-time`; `stop-time` | `pitStops`, `spans:car-activity-race` | recover AI 3320, human 2500 ms; "two 116 s outliers among 16.5 s stops move the centre < 0.1 s"; "a penalty-served stop, a repair and a double stack's second car never enter stopMs"; "a person's stops never move an AI value"; "a repair stop teaches repairMs" |
| E2 | `pit-loss` | `lane-loss-green\|vsc\|sc` → `.laneMs.<c>` (1, field); `in-lap-share` → `.inLapShare` (3) | robust per session (σ_stop sets the cutoff: a secant sensitivity) + `perSessionPooled`; normal | F7's `stretchLosses` over **routine stops only** (R41, R41a), per M3's `stopCondition`; the stretch's share before the timing line | `pit-stop.stop-time`, `pit-stop.stop-noise`; `lane-loss-*` | `pitStops`, `miniSectors` | "2.1 s SC on the in-lap counts as SC"; "drive-throughs and stop-gos never enter"; "the first stop moves a ±4 s default to within 10 % of what it shows (R35)"; held-out by role (§7a); today: `pit-loss` as-of on the same stops |
| E3 | `tyre-pace` | `fresh-offset` → `.freshOffset` (3); `loss-per-pct` → `.lossPerPct` (3) | normal; linear | the game's `lapDeltaTime` on new sets against C3; against a compound's new set by wear % (no lap rule applies, R23) | – | `laps` | "C3 stays 0 exactly"; "inter and wet have no slick parent"; "no level, never refined". **Implements after S2.** |
| E4 | `track-evolution` | `fuel-evolution` → `.fuelEffect` (2), `.evolution` (1, field) (block) | linear + `linearTau` | a session's dry clean laps outside warm-up windows against session progress and fuel, `statePartMs`'s tyre terms subtracted, differenced against the field (design §8) | `tyre-pace.*` | `laps` | "fuel and evolution with their covariance"; "one level on the evolution term (R36)". **Implements after S2.** |
| E5 | `session-levels` | `tau-session` → `.base.tauSession` (3) | pooled (t) | the field level's spread between push sessions of one round: one per kind per round (most laps), ≥ 10 drivers driven, pairs at different difficulties skipped (design §8) | `track-evolution.fuel-evolution` | – | "two sessions of one kind: only the one with most laps"; "different difficulties: skipped" |
| E6 | `rating-slope` | `slope-practice\|qualifying\|race` → `.<kind>` (2); `family` → `.family`, `.family.tauBetween` (2, 3) | linear | AI teammates' lap difference in one car and session against their `ratings.pace` difference, in sessions of that kind; family: all kinds, τ between kinds | `tyre-pace.*`, `track-evolution.fuel-evolution`; kinds + `family` | `laps` | recover qualifying 0.00026, race 0.00036 per point; "a kind with no sessions: family ± family.tauBetween"; "humans never enter" |
| E7 | `car-pace` | `offset` → `.offset` (2) (block over every car, `car-sum-0`) | linear | each team's AI laps against the field reference (R42), minus the rating-based pace | `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "mean over car:0…9 stays 0; My Team (41) learns without moving it (Review focus 3)"; "equal-car sessions contribute nothing"; "no level, never refined" |
| E11 | `driver-pace` | `offset` → `.offset` (1, driver role) | pooled (t, two τs) | AI frames: the driver's residual against the field reference (R42, R46; AI-driven laps only) minus its rating-and-car prediction, push sessions only, laps outside warm-up windows; human frames, after the whole AI stage: against the same car's prediction with every AI value fixed, `δ_diff` included (R44); `subtracts`: race mode, the difficulty terms | `car-pace.offset`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "a handover's human laps never move the AI value"; "a person's bad day beside an AI teammate moves no AI value"; "a teammate's slow day does not move the other car's session value (R17)"; "a lap from the first rain on teaches nothing (Review focus 5)"; "races never teach the offset"; "a person with 2 sessions keeps a wide spread"; "an AI driver missing from the ratings file sits at the AI population mean with the widened τ (design §2)" |
| E8 | `session-levels` | `levels` → `.base` (1, field), `.base.tauRound` (3), `.difficultySlope` (2) (block) | linear + `linearTau` over rounds, τ_S fixed | the rounds' field levels from **push sessions only** (R44), laps outside warm-up windows, every offset fixed, by track and lobby difficulty; human laps across lobbies as further data on the slope (design §8, math §5.4); in a run `E` subtracts race mode and the difficulty terms (`subtracts`) | `session-levels.tau-session`, `car-pace.offset`, `driver-pace.offset`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | recover slope −0.0008; "one difficulty only: difficultySlope unknown"; "E is observed from laps outside warm-up windows with every car's learned values fixed (R40)" |
| E9 | `driver-pace` | `difficulty-slope` → `.difficultySlope` (2); `race-mode` → `.raceMode` (2) | pooled | the trend of a driver's round levels against difficulty across rounds; race against push pace across rounds with both | `session-levels.levels`, `driver-pace.offset`; + `difficulty-slope` (`levelReads`: `driver-pace.offset`, whose round levels it trends; review C9) | `laps` | "one difficulty: the global slope ± τ"; "race mode only from rounds with both"; "no level, never refined" |
| E10 | `tyre-warmup` | `lap-1`, `lap-2` → `.lap1`, `.lap2` (1, field, per compound) | pooled (t, two τs) | a set's first two laps against the driver's later laps on it; after a stop only the out-lap from the first mini-sector boundary after pit exit (design §8) | every pace estimator above, `driver-pace.race-mode` (`levelReads`: `session-levels.levels`) | `laps`, `miniSectors` | "the out-lap part inside the stretch never enters"; "laps 1–2 read E's session value"; held-out by role (§7a) |
| E12 | `wear-factors` | `tyre` → `.tyre` (2); `track-correction` → `.trackCorrection` (2); `track-correction-<id>` × 9 → `.trackCorrection.<id>` (1, field); `driver` → `.driver` (1, driver role) | linear in logs; pooled in logs (t) | the AI field's wear (mean of four corners, telemetry) against 70/usableLife over every track; the field on one track against the tyre factor; per compound; the driver against the leave-one-out field, same session and compound (R36: from wear data, never from the lap-time slope) | –; `tyre`; `track-correction`; `tyre` + corrections | `laps` | "mean of four corners only"; recover 0.64; "AI parent ai-wear-1"; "a session's field-wide wear swing goes to the compound's field level, not to every driver's"; "a person's wear moves no AI value" |
| E13 | `wear-terms` | `neutralised-sc\|vsc` → `.neutralised.<c>` (3) | linear in logs | wear on SC and VSC laps against the green prediction | `wear-factors.*` | `laps` | "< 2 s neutralised is green"; drying and heat stay deferred (R31) |
| E14 | `fuel` | `base` → `.base` (1, field); `sc-burn`, `vsc-burn` → `.sc`, `.vsc` (3); `burn-factor` → `.burnFactor` (1, driver role) | normal in logs (t); normal; pooled in logs (t) | field burn on green laps; on neutralised laps; the driver against the leave-one-out field | –; `base`; `base` | `laps` | "the formation lap burns nothing"; "hidden fuel is skipped" |
| E15 | `race-hazard` | `sc`, `vsc` → `.sc`, `.vsc` (1, field, R43); `sc-duration`, `vsc-duration` → `.scLaps`, `.vscLaps` (3) | rate (`rateLevel`); robust | SC and VSC periods over race laps; their durations | – | `laps` | "a VSC turning into an SC counts one of each"; "an overdispersed track gets a wider session level" |
| E16 | `incident-rates` | `retirement`, `big-mistake` → `.retirement`, `.bigMistake` (1, driver role, R43); `big-mistake-size` → `.bigMistakeSize` (1, driver role) | rate (`rateLevel`); robust per session + `perSessionPooled` | retirements over laps driven; F6's losses over 5 s or classified events over laps; their sizes | – | `laps` | `measure` = summary of F6's fold over the slice; live through `liveFrom` `mistakes`; "a retired span opening after the finish is no retirement" |
| E17 | `race-interaction` | `pass-difficulty` → `.passDifficulty` (1, field); `racecraft` → `.racecraft` (1, driver role) | logistic per session (quick) + `perSessionPooled`; pooled (t) | the field's passes per braking zone against the pace delta; the driver against the field | –; `pass-difficulty` | `laps` | "AI racecraft parent ai-racecraft-0" |
| E18 | `imperfection` | `distribution` → `.scale` (1, driver role), `.shape` (3) (block) | robust over raw losses per session + `perSessionPooled` (the scale's level) | per mini-sector losses against the driver's own reference (F6) | – | `miniSectors` | live through `liveFrom` `mistakes`; "no negative losses"; "neutralised and traffic losses never enter" |

Chain and merge order (each after its reads): E1 → E2; S2 → E3 → E4 → E5, E6 → E7 → E11 → E8 → E9 → E10; E12 → E13; E14; E15; E16, E18 (after F6, merged); E17. Not in Plan 2 (R31): E19 (wet slope, κ), E20 (wetting, drying) and E13's drying and heat terms; their entries are `'deferred'`.

---

## Wave 1: the consumers (after P0 and L1; in parallel)

### Every consumer task

- **Owner:** `PITWALL_WORKER_UNIT=<unit>`.
- **Files:** `packages/analysis/src/<unit>/from-profiles.ts`; test `packages/analysis/test/<unit>/from-profiles.test.ts`.
- **What it builds:** pure functions on refined values (the `live` values of `refined:*` outputs, through the unit aggregates `<unit>-refined`). The unit does not call them yet; Plan 3 switches each.
- **Rules:** values per role only through `profileFor` (C39, C43); **every refined value already carries its levels: no consumer adds a level term of its own**; today's output type is kept only where it holds the model's quantity, otherwise the row names P0's new type, never a reinterpreted field.
- [ ] **Test phase:** the row's tests on fixture refined outputs (C84). FAIL; commit. **Implement:** PASS; commit.

| Task | Unit(s) | New path | Reads | Tests; what Plan 3 deletes |
|---|---|---|---|---|
| C1 | `lap-model` | `lapValuesOf(view, car, role): Known<LapValues>` from the refined outputs; `lapTimeOnProfiles(view, car, role, s: LapState): Known<Ms>` = L1's `lapFormulaMs`; `outLapRemainderMs(v, set, stretchEndFraction)` (warm-up and fresh offset outside the stretch, for C2) | `session-levels`, `car-pace`, `driver-pace`, `tyre-pace`, `tyre-warmup`, `track-evolution` | "equals lapFormulaMs on the refined values"; "no level term of its own"; "warm-up on laps 1, 2, after a stop only outside the stretch"; "unknown → unknown"; deletes `weekend-pace` and `lapModelParams`' constants |
| C2 | **new unit `stop-cost`** (calculator `stop-cost`, output `StopCosts`); implements after C1 (review D5) | per car and condition: lane loss + the car's driver role's stationary time (`profileFor` at the frame) + the double-stack wait `max(0, first car's box exit + releaseGap − this car's box arrival)` when the team's other car is in the box (math §2.4); `stopCostOverLaps(c: StopCost, lap: LapValues, oldSet, newSet, wait: Ms): Known<{ inLapMs; outLapMs; totalMs }>`, the tyre part from C1 only; repair time only for a stop whose policy says repair, which none does in Plan 2 (R41b) | `pit-loss`, `pit-stop`, C1's lap path | "a human and an AI car in one session get 2.5 s and 3.3 s stationary from their roles"; "a double stack adds the wait, a lone stop none"; "no forecast stop carries repairMs"; "SC stops use the SC lane loss"; deletes (with E2 and E10, research 26 §7c) `pit-loss`'s blend and as-of, rejoin's `stopCostOfLoss(…, human)`, every reader of `PitLosses.lossMs` |
| C3 | `tyre-model` (+ delegated reads in `degradation`, `tyre-wear`, `stint-analysis`) | `wearRateFromProfiles(view, car, compound): Known<{ ratePct; sd }>` = 70/usableLife × tyre factor × track correction (per compound) × driver factor × neutralised term, in logs (math §2.2); no wetness terms (R31) | `wear-factors`, `wear-terms` | "an AI driver without data wears at the field rate × corrections"; "mean of four corners"; deletes `profileK`, `humanWearFactor`/`aiWearFactor`, the 3-lap/5 % switch |
| C4 | `race-hazard` | `raceHazardFromProfiles(view): RaceHazard`: per-lap SC and VSC chances from the refined rates, the track file's lap-1 and by-fraction shape normalised to them, durations from `scLaps`/`vscLaps` | `race-hazard` | "same type"; "no track file → unknown"; deletes the rates' use of the file's absolute numbers |
| C5 | `race-interaction` | `passCurveFromProfiles(view, pair): PassCurve`: level from `passDifficulty` and both drivers' racecraft, slope as fitted | `race-interaction` | "same type"; deletes `shrinkEpisodes` (20 pseudo-episodes) |
| C6 | `driver-noise` | `imperfectionFromProfiles(view, car): Known<CarImperfection>` | `imperfection`, `incident-rates` | "never negative"; "big events and retirements per driver"; deletes (Plan 3) `CarNoise.sigmaMs`, `rho`, the small-mistake fields, the 8-lap shrink |

---

## Wave 2

### Task M7: learning in the bridge (worker, `apps/bridge/src/profiles/learn/`; after M7a and M6)

**Scope:** `apps/bridge/src/profiles/learn/{service,preview,worker}.ts`; `apps/bridge/src/profiles/store.ts` (`learn.preview|save` leave `PLAN_2`; `saveRun`; stored-session lookup for refs, M4 Q5; staleness); `apps/bridge/src/cli/commands/profiles.ts` (`learn`); delegated: `apps/bridge/src/cli/serve.ts` (publish `profiles.preview`); tests in `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Produces: `learn(req: { sessions: SessionRef[]; hyper: LearnHyper }): Promise<ProfilesPreviewRun>` in a worker thread (C58, design §9), publishing `progress` while it runs. Chosen sessions that are stale are handed to the bridge's one rebuild service and read once current (`readStoredSlices` with `stale: { wait }`; C61; review B4). `ProfileStore.saveRun(preview: string): void` saves every profile of the run all or none (R33, R37): the run is staged in `profiles/.run-<fingerprint>/` and committed by one directory rename; a staged run left by a crash is completed or discarded at bridge start (review C6); refused when the preview is stale (a store change since).
- **The preview** (R37): each session's own value per profile = `observe(measure(session))`, against `runChain`'s result; the summary per profile: entries that move, the largest move in units of its old total spread (Δσ), `fresh` (data in sessions new since the last run), `stale`.
- **Save:** writes P0's provenance; records the run's hyper and game version.
- **Staleness** (math §9.3, R22, R25a), computed only at a learn or preview and when a session's rebuild completes, for current sessions only (never by re-measuring at bridge start; review C11): flagged, never recomputed, when a session's statistics fingerprint changed (a rules-version rebuild that changes nothing flags nothing), a used value's fingerprint changed, the estimator version changed, a session was excluded or its association corrected, the game version differs from the newest stored session's, or the hyperparameters differ from the newest run's.
- [ ] **Test phase** (temporary data dir; synthetic stored sessions through the storage writer): "learn then save writes provenance with statistics fingerprints, used values and hyper for every profile"; "one save saves all profiles or none"; "a rebuild that changes no statistic flags nothing; one that changes a session's statistic flags exactly the values resting on it"; "an open round's session is skipped: openRound"; "two feeds learn once"; "a stale preview's save is refused"; "a correction flags the session's values"; "a learn after one more race measures only its sessions"; "a stale chosen session is rebuilt first, then learned from"; "a crash between staging and the rename leaves the previous values in force and the run recoverable". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.
- [ ] **Supervisor:** `pnpm pitwall profiles learn --from-neutral --json <ledger>/learn-all.json` on the check data (stores nothing elsewhere); duration and peak memory against the 10 min target; learned against expected in the report.

### Task M10: score with given profiles (worker, `apps/bridge/src/cli/commands/score.ts`; test any time, implement after M5 and M7)

- CLI `pitwall score <file> [--profiles <snapshots.json>] [--defaults <estimatorId>[,…]] [--leave-out-learn]` (C47's diagnostic rule: stores, publishes and writes nothing; beside a bridge it rebuilds nothing, M12):
  - `--profiles` replaces the snapshot sidecar, entering at its `startAt`;
  - `--defaults` sets the named estimators' entries back to declared defaults;
  - `--leave-out-learn` runs M7a's chain over every complete stored race except the recording's own round, then scores with that snapshot (design §16).
  The session's final association applies.
- [ ] **Test phase:** "--profiles replaces the sidecar and writes no file"; "--defaults only the named"; "--leave-out-learn never learns from the own round"; "no flags: today's output". FAIL; commit. **Implement:** PASS; commit.

### Task X1: the closure check (worker; after C1, C2 and M7a)

- `packages/analysis/src/shared/closure/`: `WindowKind = 'stop' | 'stintStart' | 'stint' | 'neutralised' | 'start'`; `windowsOf(projection): Window[]` (a stop's in- and out-lap; a stint's first 3 laps; a stint's later laps; an SC or VSC phase; race laps 1–2); `closure(slice, values: (car, role) => Known<LapValues>, stop: (car, condition) => Known<StopCost>, windows): ClosureRow[]`, `ClosureRow = { window; car; residualMs; fieldResidualMs; entries: EntryKey[] }`: what happened minus the model's terms (C1's lap formula, C2's stop cost), also against the field's same laps; `entries` from a fixed table per window kind.
- The `stint` windows test item 23 a second time, on the learned model (math §3.2 "Wear within a stint").
- CLI `pitwall profiles closure [--track id] [--json out]`: values learned by M7a's chain on the other rounds (leave-round-out), per window kind and track, mean residual ± SE; stores nothing; beside a bridge it rebuilds nothing.
- [ ] **Test phase:** "the warm-up term left out shows in stintStart and stop windows only"; "a lane loss counted twice shows in stop"; "a wrong loss per % shows as a slope in stint windows"; "neutralised laps are their own window"; "a perfect model gives residuals within noise". FAIL; commit. **Implement:** PASS; commit. **Supervisor:** one run on the check data, in the run log.

### Task C7: the two-layer Monte Carlo draw (worker; after C1, C3, C6, M2b and M8)

**Scope:** `packages/analysis/src/shared/chained-draw/`, `packages/analysis/src/race-forecast/` (`draws.ts`, `field.ts`; review D5), tests in `packages/analysis/test/shared/chained-draw/`.

**Interfaces** (math §12, R39, R45):
- `chainedInput(view): Known<{ values: ChainedValue[]; levels: LevelDraw[] }>`: `values` = the snapshot's learned values of the profiles the roles name **and every population value any of them reads** (β, `δ_diff`; review C8), in chain order, with `own`, `sensitivities` and block covariances; each term's members as `termMembers` names them (R45); `levels` = M8's `LevelDraw` per kind-1 value.
- `drawRace(input, rng): Float64Array`, the race's value per `ValueRef`:
  1. **learned values:** `draw_i = v̂_i + Σ_j s_ij · (draw_j − v̂_j) + σ_own,i · z_i` in chain order (`z` Student-t with its df, normal for df 0); a block jointly (Cholesky of its covariance);
  2. **levels:** each kind-1 level from its posterior given the drawn values: prior `0 ±` its own round and session τ (Student-t with its ν), never the total; its observations shifted by their sensitivities to the drawn values and to earlier levels' draws; count levels through `rateLevel`.
  One seeded sub-stream per race index (`race-forecast/draws.ts`, new `PURPOSE.profiles`).
- `race-forecast/field.ts` `createField`: with `start.profileDraws`, each car's pace, wear and imperfection come from the draw through C1, C3 and C6; without it (every run in Plan 2) today's draws are unchanged. The DP uses point values.
- [ ] **Test phase:** "the draws' covariance equals chainCovariance over both layers (5 % over 20 000 draws)"; "only σ_own enters layer 1: a later value's spread is not counted twice"; "integrated over layer 1, a term's session value has R35's start and update (5 %)"; "a high β draw moves the car values computed from it by s_ij"; "Σ C_c = 0 holds in every draw (1e-9)"; "a β drawn high widens every AI driver's term: population values are drawn"; "Student-t tails for df 3"; "same seed and index: same draws; another index: independent"; "without profileDraws: today's output (determinism hash)"; budget ≤ 0.3 ms per race for 200 values. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Handoff tasks (supervisor)

### Task H3: the handoff for Plan 3's writer (at the ready marker)

- [ ] `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-3.md` with Plan 1's H1 sections: merges, interfaces as built, rulings, open questions, what is still running; the check reports (held-out per estimator plain and from-neutral, closure, learn-all, S2, peak memory); Plan 3's switch order (pace + lap model; stop cost with tyres: E2, E10, C2 together, research 26 §7c; fuel; hazards, interaction, imperfection; the Monte Carlo), each switch guarded by `pitwall score` and deleting what its consumer row names; Plan 3's migrations (seat links into corrections, calibration sets and driver profiles into profiles, old sidecars decoded).
- [ ] `progress.json` ready marker; republish; commit on main; tell the user; memory updated.

### Task H4: close Plan 2 (after the last merge)

- [ ] Supervisor test (minor change): "every non-deferred entry's estimator is registered, except ratings-file entries"; "every registered estimator's entries are the catalogue's".
- [ ] Run log; handoff final state; `pnpm test:ui` once for M9 (screenshots to the user); `progress.json` done; republish; commit; memory; stop.

## Order and parallelism

1. The user approves contract change 8 and this plan, and gives the go → contract change 8 on main → `git merge main` into integ → P0.
2. After P0: W1, M12, M2b, L1 in parallel; S1 after W1; S2 after S1; M8 after M2b; M7a after M12, M2b and M8.
3. After P0: M6 after M12, then M5 (review D3); M9, every consumer's test phase. Every estimator's test phase after M8 and L1; implement phases after them too, E3–E10's after S2; merges in chain order; data checks batched after M7a and S1.
4. M7 after M7a and M6. M10 after M5 (implement after M7). C2 implements after C1. X1 after C1, C2 and M7a. C7 after C1, C3, C6, M2b and M8 (so after S2).
5. Ready marker → H3. Last merge → H4. At most 8 workers.
