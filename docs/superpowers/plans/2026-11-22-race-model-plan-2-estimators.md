# Race model on profiles, Plan 2 of 3: estimators, consumers, checks (revision 12)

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
- **Basis laps count for a driver role only where that basis session's own final association names this role's profile** (R47); car and field terms match by seat. Each basis session's final association and settings reach the view through contract change 8; a planning round's practice sessions carry theirs as of when the round opens (contract change 9): the planning runner reads them when the round opens and the replay job carries them.
- **Session progress** is the field's mean completed laps at the lap's start, in a race the lap number (R48). A car with no learned values in the view leaves the field reference; in learning the leave-one-out bias of about 1/19 is accepted (R49). Every entry the race-length setting (the game's `m_sessionLength`, R56) could act on holds a value per setting, pulled toward its pooled value (R68); the checks report a slice per setting, pooled across tracks.
- **`T`, τ_W and `δ_diff` fit in two steps** (R51, R53, R54): `δ_diff` and τ_W (each track's, pulled toward the global one; R61 supersedes R53's single global τ_W) first, age-weighted, from AI laps where `T` cancels; then `T` per track, unweighted, with both fixed.
- A stop whose damage realism hides is routine; one with other unknown damage is unclassified and teaches nothing (R52).
- **Every driver, AI or person, has one learned push pace `p_d` and one learned race mode `m_d`** (R60). The game rating is only an AI driver's declared default, `β_guess · (rating.pace − r_ref)`, never learned; no rating slope exists and the lap formula has no rating term. AI drivers and persons differ only in their parents and declared defaults, the difficulty term (AI frames), the cut and the two half-lives.
- **No thin-data rules** (R61–R66): every spread is a learned value of each profile, pulled toward its population's (R61); values once held fixed "because too few events per session" have levels (R62); no data → its parent ± spread, flagged (R63); no minimum-data guards (R64); heavy tails between profiles instead of a cap (R65); the γ–evolution block separates itself (R66). Kept: wet deferral, ν fixed, the SC shape from the track file (R67).
- **Race-length setting** (R68, R69): a race reads its own setting's values; a practice or qualifying takes a setting only from a linked race, and without one teaches none of R68's values; a live practice or qualifying reads them pooled. A planning round's race assumptions hold the setting (contract change 10).
- An AI driver's starting push pace is written by its profile's declared default from the ratings file, `driver-pace.ratingGuess · (ratings.pace − r_ref)`, with `r_ref` declared once (R70). σ_stop is a driver value; lane loss's cutoff reads the stopping driver's (R71).
- Race mode treats each driver's race observation as independent (R55). A deferred value never moves, in learning or in a run (R57). The car offset learns from push sessions only (R58).
- **Learning always fits everything** (R33): one run, priors = declared parents, AI frames first, persons after (the cut), each session's statistic weighted by age through `discount` (R16, R26), one feed per session (R29).
- The Monte Carlo has two layers: learned values with own spreads and sensitivities, then each level from its posterior given those draws (R39).

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5 (M9).

**Spec:**
- Design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (revision 3): §3, §6, §7, §8, §9, §10, §12, §14, §15.
- Math `docs/superpowers/specs/2026-11-22-race-model-math.md`: §2.1, §2.4, §3.1, **§3.2 (the kind of every key)**, §4, §5, §6, §7.5, §8.1, §8.2, §9, §11, §12.
- `docs/specs/2026-11-22-basis-profiles-planning.md` §2.
- Decisions `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` §3.18–§3.20 (R15–R71; R48–R71 are the last rows of §3.20's table; R59 is replaced by R60).
- Contract changes 5 (`…-contract-change-5-observe-and-start-snapshot.md`) and 7 (`2026-11-23-race-model-contract-change-7-snapshot-reads-no-stored-session.md`), both applied; **contract change 8** (`2026-11-23-race-model-contract-change-8-basis-associations.md`: each basis session's final association, start time and settings reach `view.basis`), approved and applied 2026-11-23; P0 adapts the code; **contract change 9** (`2026-11-23-race-model-contract-change-9-planning-practice-association.md`: a planning round's practice sessions carry their final association as of when the round opens), approved and applied 2026-11-23; M5's planning loader implements it; **contract change 10** (`2026-11-24-race-model-contract-change-10-planning-race-length.md`: the race assumptions hold the race-length setting), approved and applied; P0, P1, M5 and U1 implement it.
- The reviews of revisions 7 and 8: `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` "Review of revision 7" (A1–A4 answered as R44–R47; B1–B6, C1–C11, D1–D5 applied in revision 8) and "Review of revision 8" (F1–F8, G1–G8, H1–H8 applied here; Q1–Q4 answered as contract change 9, R48, a corrections script (replaced by the seat-link migration, M13) and R49) and "Review of revision 9" (I1–I14 applied in revision 10; the user's answers R53–R57, the seat-link migration and R58) and "Review of revision 10" (J1–J8 applied in revision 11; R59, replaced by R60; AI and human drivers alike) and "Review of revision 11" (K1–K11 applied here; R69–R71, contract change 10).
- Keys `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` (on integ; P0 changes it).
- Interfaces as built: `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (not repeated here), its §4 (owner units), §7 (expected values) and §8 (traps).
- The rewrite handoff `docs/superpowers/plans/2026-11-23-race-model-plan-2-rewrite-handoff.md`.
- Contract `docs/architecture.md`: C3, C24, C26, C31, C32, C38, C39, C41, C43, C45, C47, C54, C55, C59–C62d, C65, C73, C76, C80–C90.

## How this plan runs

Plan 1's "How this plan runs" points 1–6 and 9 apply unchanged. Changes:

1. **Before the first task:** the user approves this plan explicitly and gives an explicit go (contract changes 8, 9 and 10 are approved and applied on main); then `git merge main` into `race-model/integ` (main's docs since Plan 1's H2, contract changes 7–10 included).
2. **Progress page:** `progress.json` carries this revision's task ids: P0, P1, W1, S1, S2, M12, M2b, L1, M8, M7a, M5, M6, M13, M9, U1, E1–E5, E7–E18 (E6 dropped, R60), C1–C7, M7, M10, X1, H3, H4.
3. **The check data** (S1):
   - every `pitwall profiles check|closure|learn` and `score` run of this plan reads `PITWALL_DATA_DIR=<ledger>/check-data`, a self-contained copy of the user's **whole data dir except backups** (`backup-*`, `*.bak-*`, `ui-backup`, `dumps`; `recordings-held` stays out, as in the user's own runs), its `recordings/` with every sidecar included, copied with `cp -r --reflink=always` (btrfs copy-on-write; `/home` and the ledger are one volume). Today's model reads `drivers/`, `calibration/`, `priors.sqlite`, `profiles.sqlite` and `basis/` from there, so `score` without flags gives the real output (review G2);
   - **human roles:** no stored recording has an association decision or a correction, so after M13 merges the supervisor runs `pnpm pitwall migrate seat-links --data-dir <ledger>/check-data --apply` on the copy (M13 refuses any data dir without S1's `check-data.marker`, review J1): it creates the person profiles from the copy's `drivers/*.json` and writes their corrections into the copy's `profiles/associations/` (user, 2026-11-23: the migration is Plan 2's; Plan 3 runs the same command on the user's data dir). The user's data dir is never touched;
   - never the user's `~/.local/share/pitwall` or `recordings/` (handoff §8: this branch migrates the database to schema 8);
   - the supervisor runs every check and pastes the reports into the task's report file;
   - one check, score or reprocess at a time, `free -g` ≥ 6 GB first; durations and peak memory in the run log (Q3 B).
4. **The rules version.** P0's and P1's log-path changes and W1's recorder change the rules version once; S1 rebuilds after all three. After P0's R0 step the walk reaches only the modules the log path imports. **After S1 no task edits a file of the walk** (`apps/bridge/src/storage/rules-version.ts` lists its entries: among them `pipeline/decision-sidecars.ts`, `contracts/src/ui/{types,decode}.ts`, `bridge/src/log.ts`, engine `state/`, and P0's domain leaf files; `pipeline/basis-sidecar.ts` is outside it). So P0 makes every type change those files need, P1 their logic with its own tests (review I13), and M5 and M6 put their writers in their own folders (review C3). A change found necessary later is batched by the supervisor, and S1's rebuild reruns before the next check.
5. **Merge order = chain order.** Tests and implementations run in parallel against fixture values; a task merges only once every estimator it reads is merged.
6. **The data checks are measurements, batched, not merge gates:**
   - the data checks start only after S1's human-roles step, so no rows are reported with every person unassigned (review J5);
   - one `pnpm pitwall profiles check --all` runs the chain over the folds once and reports every merged estimator, plain and `--from-neutral` (budget ≤ 20 min);
   - the supervisor runs it after every third estimator merge and at H3, and appends each estimator's rows to its task's report;
   - every check reports, beside its plain rows, a slice per race-length setting (R50, R56: the game's race-length setting, `settings.raceLength`, pooled across tracks);
   - the supervisor's learn-all (M7) and closure (X1) runs come at the ready marker, once the whole estimator chain is merged (point 7), never at M7's or X1's own merge, when no estimator exists yet (review G6, I10);
   - an estimator task is done when merged and its rows are reported. The merge gate stays `checkEstimator` (recovery on simulated data) and `pnpm check`.
7. **Ready marker:** M5, M6, M7, M10, M13, X1, C7 and every estimator (E1–E5, E7–E18) merged → the supervisor's learn-all and closure runs → H3 (review I10). **End:** H4, then stop.
8. **Worker priority** when a slot frees (at most 8): P1 (after P0), then W1, M12, M2b, L1, then M8, M6, M5, M13, M7a, U1, C1, C2, M7, M10, X1, C7. Then the estimators: E1, E2 and the pace chain in order (E3 … E10; their implement phases after S2), then the rest.

## The user's answers

- Handoff Plan 2 §5: Q1 B (track files keep their total-loss fields; lane-loss defaults stay wide); Q2 one family τ, `rating-slope.family.tauBetween` (void: R60 drops the rating slopes); Q3 B (checks with `--track` first, peak memory logged; a memory fix only within 2 GB of free memory); Q4 reverted by R29 (one feed per session); Q5 A (F4's slicer as built); Q6 (b) (diagnostic CLIs refuse to rebuild beside a running bridge and check only current sessions).
- **R43** (2026-11-23): a count entry's level is Student-t on the log-rate, like every other level; its update against counts is a one-dimensional numeric integration.
- **R44–R47** (2026-11-23, the review's A1–A4): observations subtract every learned value, `E` and the driver levels from push sessions only, the human stage after the whole AI chain; the whole term's start spread; the full-prediction field reference, AI-only in the AI stage; basis laps by seat and profile.
- **Contract change 8, option A** (2026-11-23): each basis session's final association, recorded in the basis sidecar when it entered the basis, reaches `view.basis` (with its start time and settings, review B2).
- **Item 23 spike first** (2026-11-23): S2, a research spike in `pitwall-research`, checks `lapDeltaTime` against real lap-time loss before E3 and E4 implement.
- **The review of revision 8** (2026-11-23): Q1 → contract change 9 (M5's planning loader); Q2 → **R48**, session progress = the field's mean completed laps at the lap's start (in a race the lap number), evolution linear in it; Q3 → a pitwall-research script writing corrections into the check-data copy (replaced by the seat-link migration, below); Q4 → **R49**, laps of cars with no learned values in the view leave a basis session's field reference, and learning holds the other cars' terms E7 and E11 estimate at their prior (bias about 1/19 accepted; no joint solve).
- **R50** (2026-11-23; superseded in part by R68): the race-length setting acts on wear only through `usableLife`. S2 also slices `lapDeltaTime` against real loss by race-length setting; if short ≠ full, loss per % gets the setting as its condition, a spec change for the user. The held-out and closure checks report a slice per setting; every other entry stays pooled.
- **R51, R52** (2026-11-23, asked while writing revision 9): `T`, τ_W and `δ_diff` fit in two steps (corrected by R53 below); a stop whose damage realism hides counts as routine.
- **The review of revision 9** (2026-11-23):
  - **R53:** R51's first step learns `δ_diff` and τ_W together where `T` cancels; the second fits only `T` per track (τ_W one global value; superseded by R61: per track, pulled toward the global one).
  - **R54:** `δ_diff` learns from AI laps only; human laps across lobbies are unused in Plan 2.
  - **R55:** race mode ignores the race's shared `E_race`.
  - **R56:** the race-length slice is the game's race-length setting (Session `m_sessionLength`), written by step 1 into live state and the stored settings, sliced pooled across tracks.
  - **R57:** a deferred value never moves, in learning or in a run.
  - **The seat-link migration** is Plan 2's: `pitwall migrate seat-links` (M13), run here on the check copy only.
  - **R58** (asked while writing revision 10): the car offset learns from push sessions only, like the driver offset.
- **The review of revision 10** (2026-11-23):
  - **R60** (replaces R59): every driver, AI or person, has one learned push pace `p_d` (`driver-pace.offset`) and one learned race mode `m_d`; an AI driver's `p_d` has the declared default `β_guess · (rating.pace − r_ref)` from the ratings file, `β_guess` a research figure with a wide spread, never learned; the `rating-slope` unit and E6 are dropped; E7 subtracts each AI driver's declared default.
  - **R61** (side review, asked while writing revision 11): every spread is a learned value like any other: each profile's round and session τ of a kind-1 entry, pulled toward its population's.
  - **R62–R67** (audit of thin-data workarounds, asked while writing revision 11): R62 levels for the values once fixed "because too few events per session"; R63 no data → parent ± spread, flagged; R64 no minimum-data guards; R65 Student-t between profiles in place of the limited-translation cap; R66 no later split of the γ–evolution block; R67 kept: wet deferral, ν fixed, the SC shape from the track file. 
  - **R68** (asked while writing revision 11; the league runs full GPs for important races and shorter ones for practice and fun events): one value per race-length setting for every entry it could act on, pulled toward the pooled value; supersedes R50's "pooled until a check shows a difference".
  - **AI and human drivers alike:** they differ only in parents and declared defaults, the difficulty term (AI frames, where the game applies it), the cut and the two half-lives (AI 365 days, human 90). No other AI/human branch on the driver-profile side.

- **The review of revision 11** (2026-11-23/24): **R69**, a practice or qualifying takes a race-length setting only from a linked race (its round, or the game's weekend link); unlinked, it teaches none of R68's values, nothing inferred; R68's list is the fixed set; a live practice or qualifying reads those values pooled. **Contract change 10**, the race assumptions hold the race-length setting. **R70**, each AI driver's starting push pace is its profile's declared default from the ratings file, `r_ref` declared once. **R71**, σ_stop is a driver value, and E2's cutoff reads the stopping driver's.
- **A reading this revision makes** (review K1; flagged to the user): a per-setting value `<key>#<rl>` shares its pooled key's round and session τs; only its value differs by setting.

## What Plan 1 built that changes

Plan 1's code was written to design revision 2. Revision 3 reworks these parts; every other Plan 1 interface stays as built (handoff §2). Tests go with their mechanism (C82): a deleted mechanism's tests are deleted, a kept behaviour's tests are ported.

| Plan 1 part | What changes | Where | Tests |
|---|---|---|---|
| F1 `Profile.drift`, the "drift-widened" and "drift break" comments (`domain/src/profiles.ts:54,115,126`), the M4 store (`store.ts:39`) and validator (`validate.ts:105`), M11's resolver (`check/resolved.ts:14`) | deleted (R15) | P0 | `apps/bridge/test/profiles/support.ts:178` ported |
| F1 `ProfileValue.sensitivities` and `block.covariance` by `EntryKey` | by `ValueRef` (math §8.1: the car block and a driver's reads cross profiles) | P0 | `engine/test/support/profile-values.ts`, bridge profile fixtures ported |
| F1 `ValueSource.learned` | sessions with statistics fingerprints, every used value by `ValueRef`, the pipeline's hyperparameters (math §9.2, R25a) | P0 | `validate.test.ts` ported |
| F1 `EntryDeclaration.levels` flags | `kind` (R34) and `between`; round and session τ only for kind 1 | P0 | `analysis/test/shared/entries.test.ts:266,291,494` ported |
| F1 `RunSnapshots` | gains `startAt` (contract change 5) | P0 | fixtures ported |
| Engine `StoredSession` (`state/basis-context.ts:5`), domain `BasisSidecar` (`basis.ts:33`), its builders `storage/weekend-repository.ts:316` (`#storedSession`) and `planning/replay.ts:43` (`basisOf`) | each basis session's final association, start time and settings (contract change 8, review B2): the builders fill `startedAt` and `settings` (with `raceLength`, R56) from the stored row (`pipeline/session-storage.ts:37-40`) and `association` from the slots, human frames none, so every caller typechecks (review H1) | P0 (types), P1 (decoder, builders), M5 (the recorded association from the basis sidecar; the planning round's final associations, contract change 9) | basis-context fixtures ported; the `StoredSession` literals in `grid.test.ts:78`, `dry-reference.test.ts:92`, `weekend-pace/support.ts`, `race-start.test.ts`, `rebuild-fixtures.ts`, `rules-version-rebuild.test.ts` (review I14) |
| F8 `rating-slope` unit (`packages/analysis/src/rating-slope/`, feature `apps/bridge/src/features/rating-slope/register.ts`, its exports in `analysis/src/index.ts`, the generated indexes) and the rating parent's slope key (`engine/test/support/estimator-properties.ts:55-61`: `rating-slope.race`) | the unit deleted (R60); the rating parent's slope is the declared `driver-pace.ratingGuess` | P0 | the unit's tests deleted; `entries.test.ts`, `estimators.test.ts`, `toy-estimators.ts`, `estimator-properties.ts` ported |
| F1 `CONDITIONS` (`domain/src/profiles.ts:18`: `'raceDistance'`) | `'raceLength'`: the condition is named "race-length setting" (C12a as renamed by the user, 2026-11-23; ADR 0015) | P0 | `profiles` tests ported; the comment in `analysis/test/shared/tyre-prior.test.ts:22` |
| Domain `RaceAssumptions` (`basis.ts:58`), its decoder (`contracts/src/ui/decode.ts:352`, a walk file), `planning/saved-plans.ts`, `cli/commands/plans.ts`, the plan board's input (`apps/ui/src/widgets/plan-board/`) | gains `raceLength: RaceLength` (contract change 10); the planning view's live state takes it | P0 (type, ports), P1 (decoder), M5 (planning view), U1 (input) | decoder and plan-board tests |
| M4 `declaredValue` (`profiles/defaults.ts:131`) and the τ holder (`shared/entries/tau.ts:29`: one `holder`; `.ai`/`.human` suffixes) | an AI driver's `driver-pace.offset` default computed from the ratings file (R70; it follows the file when the file changes); τ `tauBetween` entries held by both driver populations through `holders` (R61; review K9) | P0 (types), P1 (generator), M5 (`declaredValue`, delegated) | `defaults.test.ts`, `entries.test.ts` ported |
| F8 `teaches` of `session-levels.base`, `.base.tauRound`, `.difficultySlope` (`session-levels/entries.ts:47,67,84`) and `car-pace.offset` (`car-pace/entries.ts:20`): practice, qualifying and race | push sessions only, `['practice', 'qualifying']` (R44; `car-pace.offset` by R58; math §9.4 "practice and qualifying teach push pace"; review F4) | P0 | the entry tests ported |
| M4 store notifications (`store.ts:204,216`: `markStale`, `ensureFor`) | no longer a run snapshot each: a snapshot only when the fingerprint of the resolved values changes (every profile, populations and new profiles included; `stale` normalised out, `profiles.ts:110`; C62a, design §14; review G3, I4) | M5 | added |
| Step 1's game settings (`GameSettings`, `domain/src/session.ts:23`; written by `settingsFrom`, `engine/src/step/state-update/session.ts:34`) | gain `raceLength: RaceLength \| 'unknown'` (plain, like every `GameSettings` field) from the Session packet's `m_sessionLength` (R56), stored in the session row's settings JSON (`storage/db.ts:73`; no schema change, C60; review J3) | P0 (type), P1 (step 1) | step 1 tests added |
| The builders that read a recording's sidecars into a `FeedPipeline` (`cli/process-recording.ts`, `pipeline/stream-hash.ts:137`, `moments/capture.ts:124`, `planning/replay.ts`) | also pass the snapshot sidecar (`recordingSnapshot`), as they pass `recordingProfiles` today (review I12) | M5 | the stream-hash reference |
| Planning `ReplayJob` (`storage/rebuild-service-types.ts:17`: `profiles: ProfileSnapshot \| null`, the old drivers snapshot) and `planning/runner.ts:303,402` | gains `snapshot: RunSnapshot` (the current resolved snapshot with the qualifying's final association as its start, C62d) and `associations` (each practice session's final association as of round open, contract change 9); `basisOf` only applies them: it runs in the rebuild worker, which has no data dir (review I2) | M5 | added |
| `pipeline/decision-sidecars.ts` `decodeGivenDecision` (no `snapshotChosen`, `association`; `RecordedDecision` without seat and time) | the two cases and `seat`, `committedAt` (C76, R27) | P0 (types), P1 (decoding; in the rules version's walk, review C3, I13) | added |
| F1 `profiles.learn.preview { profiles }` and `ProfilesPreview` (one profile) | fit everything (R33, R37): sessions and hyperparameters in, the run summary plus every profile's drill-down out | P0 | `contracts/test/ui/decode.profiles.test.ts:17,41`, `bridge/test/ws/profile-action.test.ts:49`, `validate.test.ts:115,147` ported |
| F8 τ entries (`shared/entries/tau.ts`, every `entries.ts`) | generated from `kind`, on every profile of the type with its population's τ as parent, no `.ai`/`.human` suffix (R61): kind 1 gains its missing round or session τ, kinds 2 and 3 lose theirs (handoff §5; the audit's per-entry list in P0 step 7); renames, new pit entries, id splits, deferred wet entries | P0 | the entry-keys parity test ported |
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
  - a profile's level τs only through `profileTaus`, a profile's pull toward its parent only through `tShrink` (M2b; R61, R65);
  - age weights only through `ageWeight` and each estimator's `discount` (M2b, M7a);
  - a warm-up window only through `warmupWindow`, session progress only through `progressLapsAt` (L1; R48);
  - a per-setting value only through `valueAt`, a session's setting only through its slice's `settings.raceLength` (P0, P1; R68, R69);
  - an AI driver's rating default only through `declaredValue`, `r_ref` only through `ratings.paceRef` (R70);
  - a deferred value only through `isDeferred(entry, profile, key)` (P0, P1: by key and by profile; it never moves, in learning or in a run, R31, R57);
  - a stored session's association only through M5's `storedAssociation` (M6's `storedStartAssociation` and `finalAssociation` over the snapshot sidecar's start; review I3);
  - a session-scoped decision's routing only through M6's `SessionFeeds` (review I9);
  - a level's scale only through `levelScale` (M8: `pctLap` divides by `T`, logs for wear, fuel and rates);
  - a round calculator's rerun only through the scheduler's `basis` and `profiles` triggers (M8).
- **AI drivers and persons alike** (R60; user, 2026-11-23): on the driver-profile side they differ only in their parents and declared defaults, the difficulty term (AI frames), the cut (human laps after the whole AI stage, never moving a shared or AI value) and the two half-lives. No task adds another AI/human branch.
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
5. **A session that turns wet:** its laps from the first rain record on teach no slick value, no inter or wet value moves, in learning or in a run (R31, R57, `isDeferred`), and no estimator reads a wetness estimate to decide it (R19). Pinned in L1, M7a, M8 and E11.

---

## Wave 0

### Task P0: Plan 2's contracts (supervisor; may delegate to one in-process agent, C78)

**Files:**
- Domain: `packages/domain/package.json` (subpath exports), `packages/domain/src/{profiles,records,forecast,basis,session}.ts`, leaf files `packages/domain/src/profile-refs.ts` (`ProfileId`, `EntryKey`, `ProfileRole`, `Association`, `ValueRef`, `EntryKind`, `LearnHyper`; `profiles.ts` re-exports them; `LEARN_HYPER_DEFAULTS`, a runtime constant, stays in `profiles.ts`, outside the walk, so a changed half-life rebuilds nothing) and `packages/domain/src/policy.ts` (`Policy` and the runtime `NOISE_COMPOUNDS`, which `contracts/src/ui/decode.ts:3` imports; `forecast.ts` re-exports both) (review C3, G1, I1), `packages/domain/src/analyses/{stop-cost,imperfection}.ts` (new).
- Engine core: the log-path modules' domain imports (R0); `packages/engine/src/log/{types,log}.ts` (`FACT_LISTS`, `log.ts:8`) and the projection module (the `weather` list); the change-tag registry (C40); `packages/engine/src/calc/estimator-types.ts`; `packages/engine/src/state/basis-context.ts` (contract change 8); `packages/domain/src/session.ts` `GameSettings.raceLength` (R56; step 1 writes it, P1; review J3). No new live `weekendId`: `SessionState.link.weekend` exists (review I14).
- Bridge pipeline: the walk's `apps/bridge/src/pipeline/decision-sidecars.ts` (`decodeGivenDecision`: `snapshotChosen`, `association`; `RecordedDecision.seat`, `.committedAt`; review C3); outside the walk, `apps/bridge/src/pipeline/basis-sidecar.ts` (decode the recorded associations; M5 writes them).
- Bridge storage: `apps/bridge/src/storage/` (the `weather` list as generic rows, C60; `weekend-repository.ts` `#storedSession` fills the new `StoredSession` fields, review H1); `apps/bridge/src/planning/replay.ts` (`basisOf`, the same); `apps/bridge/test/storage/rules-version.test.ts` (R0).
- Ports: `apps/ui/src/widgets/feed-status/gallery.ts` (implement workers cannot edit a `gallery.ts`; review K11), `apps/bridge/src/planning/saved-plans.ts`, `apps/bridge/src/cli/commands/plans.ts` (`RaceAssumptions.raceLength`).
- Contracts: `packages/contracts/src/topics/profiles.preview.ts`, `packages/contracts/src/ui/{types,decode}.ts` (`profiles.learn.preview`; both import the domain by subpath, review G1), `packages/contracts/src/version.ts` (`CONTRACT_VERSION` 16 → 17, review B6).
- Analysis: `packages/analysis/src/shared/estimation/{impute,levels,index}.ts` (deletions); `packages/analysis/src/shared/entries/` (generator); every `packages/analysis/src/<unit>/entries.ts` step 7 names.
- `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
- The C82 ports the type changes ripple into (the rework table above).

Every domain, engine-core, storage and walk-file change of Plan 2 is made here and in P1, before S1, so the check data is rebuilt once. P0 commits types, signatures and declarations; the logic behind them that a test must pin (decoders, storage rows, builders, step 1's race-length setting, `chainOrder`'s check, `isDeferred`, the τ generator, the depcruise rule) is P1's, in two phases (review I13). The catalogue (step 7) is the supervisor's as F8 was: entry declarations are contracts that every estimator test agent reads (C81).

- Contract change 8 is already applied on main (C39, C62, C62c, ADR 0015); P0 adapts the code to it (C0: existing code before further code).
- [ ] **Step 1: R0, the rules version covers the log path only** (C90: "every module that can change log"). Today the log path imports `@pitwall/domain`'s index, so the walk reaches all of `domain`; 77 walk files move to subpaths. `packages/domain/package.json` exports subpaths (`"./*": "./src/*.ts"`); every module in the walk's import closure imports the domain by subpath (`@pitwall/domain/records`, …); a depcruise rule `log-path-imports-domain-by-subpath` keeps it (P1). `records.ts` and `basis.ts` import `ProfileId`, `ProfileRole`, `Association` and `Policy` from the leaf files (`basis.ts` no longer imports `forecast.ts`), and `contracts/src/ui/{types,decode}.ts` import `EntryKey`, `ProfileId`, `ProfileRole`, `LearnHyper`, `Policy`, `NOISE_COMPOUNDS` and the rest by subpath, so `profiles.ts`, `forecast.ts` and the domain index leave the closure (review C3, G1, I1). Every type P0 adds to a walk file (`BasisSidecar.associations`, `StoredSession.association`, `LearnHyper` in the UI types) comes from a leaf file. Tests: "changing `packages/domain/src/analyses/forecast-score.ts`, `profiles.ts` (`LEARN_HYPER_DEFAULTS` included) or `forecast.ts` does not change the rules version; changing `packages/domain/src/records.ts`, `profile-refs.ts` or `policy.ts` does"; "the walk's file list holds no `profiles.ts`, `forecast.ts` or `index.ts` of the domain".
- [ ] **Step 2: domain, profiles** (`profile-refs.ts` for the first three types, `profiles.ts` for the rest):
  ```ts
  /** One value of one profile (math §8.1): what sensitivities, block covariances and used-value fingerprints are keyed by. */
  export type ValueRef = `${ProfileId}|${EntryKey}`;
  /** Math §3.2's three-kind rule (R34); 'deferred': a wet value not learned for now (R31), it keeps its declared default. */
  export type EntryKind = 1 | 2 | 3 | 'deferred';
  /** The learning pipeline's hyperparameters (R16, R25): recorded with every learned value. */
  export type LearnHyper = { halfLifeAiDays: number; halfLifeHumanDays: number; nu: number };
  export const LEARN_HYPER_DEFAULTS: LearnHyper = { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 };   // design §9, math §3.2; in profiles.ts, outside the walk (review I1)
  // EntryDeclaration: `levels` is replaced by
  //   kind: EntryKind;
  //   between: boolean;              // has <key>.tauBetween (a non-root parent, math §4.2)
  //   levelUnit?: EntryUnit;         // its round and session τ's unit when not the entry's: 'pctLap' for session-levels.base (math §0: W, E are % offsets);
  //                                  // 'dimensionless' (logs) also for every positive value: noiseMs, repairMs, releaseGapMs, imperfection.scale, .shape, scLaps, vscLaps (review K5: no negative draw),
  //                                  // 'dimensionless' (logs) for entries fitted in logs: wear, fuel, rates (math §2.2, §2.3, §4.1)
  //   in?: EntryKey;                 // kind 2 only: the kind-1 term it lies inside (math §3.2's "Level" column, R45), e.g. car-pace.offset → driver-pace.offset
  //   conditions already lists 'raceLength' for R68's entries (renamed from 'raceDistance'); isPerRaceLength(e) = e.conditions.includes('raceLength')
  //   holders?: readonly ProfileId[];  // a population-only entry held by several populations (the driver τ's tauBetween: driver:ai-population and driver:defaults; R61, review K9)
  export const isPerRaceLength: (e: EntryDeclaration) => boolean;
  /** R68, review K1: EntryKey (and so ValueRef) may end in `#<raceLength>`; the generator declares `<key>#<rl>` for the six settings of every isPerRaceLength entry: same estimator, kind, unit and teaches, parent the pooled key, spread `<key>.raceLengthBetween` (population, neutral weak prior, learned, R61); its round and session τs are the pooled key's. */
  export type RaceLengthKey = `${EntryKey}#${RaceLength}`;
  /** R68: the value a session with race-length `rl` reads: `<key>#<rl>`, else the pooled `<key>` ('unknown' reads the pooled). Resolution: an absent per-setting value resolves to the pooled value, never to the declared default (review K1). */
  export const valueAt: (values: Readonly<Record<EntryKey, ProfileValue>>, key: EntryKey, rl: RaceLength | 'unknown') => ProfileValue;
  export const isRefined: (e: EntryDeclaration) => boolean;   // e.kind === 1 (population entries are never kind 1; design §10)
  /** R31, R57 ("inter and wet tyre values … stay at their declared defaults"; never moved, in learning or in a run; review F3): by key (kind 'deferred') and by profile: every value of `tyre:7` and `tyre:8`, and `wear-factors.trackCorrection.7|8`. Body: P1. */
  export const isDeferred: (e: EntryDeclaration, profile: ProfileId, key: EntryKey) => boolean;
  // ProfileValue.sensitivities: Record<ValueRef, number>; ProfileValue.block?: { id: string; covariance: Record<ValueRef, number> }
  // ValueSource 'learned': { sessions: { ref: SessionRef; stats: string /* the session statistic's fingerprint */ }[];
  //   used: Record<ValueRef, string /* fingerprint */>;   // every value the estimate used: reads, parents, level τs (math §9.3)
  //   hyper: LearnHyper; against: string; gameVersion: string | null; estimatorVersion: number; learnedAt: string; noData?: true /* no data of its own: its parent ± spread (R63) */ }
  // Profile: `drift` removed. RunSnapshot's comment: "every profile resolved and frozen as resolved (no widening, R15)".
  // RunSnapshots: { start: string; startAt: number | null /* record index the start snapshot entered at (contract change 5) */; snapshots: Record<string, RunSnapshot> }
  ```
- [ ] **Step 3: domain, records, basis and analysis types:**
  - `basis.ts` (contract change 8): `BasisSidecar` gains `associations?: { session: SessionRef; association: Association; at: number /* record index it entered at */ }[]`; engine `StoredSession` gains `association: Association`, `startedAt: string`, `settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number>; raceLength: RaceLength | 'unknown' }`. Its builders (`weekend-repository.ts` `#storedSession`, `planning/replay.ts` `basisOf`) fill `startedAt` and `settings` from the stored row (`session-storage.ts:37-40`; a row stored before P1 has no `raceLength`: `'unknown'`) and `association` from the slots (track's, each slot's team's, each compound's, each AI driver's profile; human frames none, C62), bodies P1's; M5 then puts in the recorded one (review H1).
  - `session.ts` (R56; review J3): `export type RaceLength = 'veryShort' | 'short' | 'medium' | 'mediumLong' | 'long' | 'full';` `GameSettings.raceLength: RaceLength | 'unknown'` (plain, like every `GameSettings` field and the stored row's settings); step 1's `settingsFrom` (`step/state-update/session.ts:34`) writes it from the Session packet's `m_sessionLength` (2 very short … 7 full; 0 and any other code `'unknown'`), P1.
  - `decision-sidecars.ts`: `RecordedDecision` gains, for an association decision of a human role, `seat?: CarKey` and `committedAt?: string` (R27), read and written; `decodeGivenDecision` decodes `snapshotChosen` and `association`; entries without seat decode (C38: every past sidecar replays); decoding is P1's. M5 and M6 only pass these in.
  - `basis.ts` (contract change 10): `RaceAssumptions` gains `raceLength: RaceLength`.
  - `records.ts`: `WeatherRecord = { frame: FrameNumber; at: Ms; weather: Known<Weather> /* live state's current weather, the domain's union 'clear' … 'storm' (review I14) */; trackTempC: Known<number>; airTempC: Known<number> }`. No forecast field (R19: the forecast's rain chance is not rain).
  - `forecast.ts`: `ChainedValue = { ref: ValueRef; value: number; own: number; df: number; sensitivities: Record<ValueRef, number>; block?: { id: string; covariance: Record<ValueRef, number> } }`; `LevelDraw = { ref: ValueRef; tauRound: number; tauSession: number; nu: number; rate: boolean; observations: { session: string; value: number; variance: number; events?: number; exposure?: number; sensitivities: Record<ValueRef, number> }[] }`; `StartingPoint.profileDraws?: { values: ChainedValue[]; levels: LevelDraw[] }`.
  - `analyses/stop-cost.ts`: `StopCost = { laneMs: Known<Ms>; stationaryMs: Known<Ms>; releaseGapMs: Known<Ms>; inLapShare: Known<number>; spreadMs: number }`; `StopCosts = Record<CarId, Record<'green' | 'vsc' | 'sc', StopCost>>` (the car's driver role at the frame).
  - `analyses/imperfection.ts`: `CarImperfection = { scale: Known<Ms>; shape: Known<number>; bigRatePerLap: Known<number>; bigSize: { medianMs: Known<Ms>; sigmaLog: Known<number> }; retireRatePerLap: Known<number> }`.
- [ ] **Step 4: engine core and storage, the `weather` fact list:** `Lists` gains `weather: WeatherRecord[]` (`log/types.ts`, `FACT_LISTS` in `log/log.ts:8`); the projection skips voided entries as for every list (C27); change tag `weather` (C40); storage reads and writes it as generic rows (C60; P1). W1's recorder appends to it.
- [ ] **Step 5: engine, the estimator** (`estimator-types.ts`; contract change 5, R40):
  ```ts
  export type Observation =
    | { kind: 'normal'; value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }   // to the values `read` gave
    | { kind: 'counts'; events: number; exposure: number; sensitivities: Record<ValueRef, number> };
  export type BlockObservation = { kind: 'normalBlock'; refs: ValueRef[]; values: number[]; covariance: number[][]; df: number; sensitivities: Record<ValueRef, Record<ValueRef, number>> };
  // Estimator<S> gains:
  /** One session's own value of each entry it concerns, θ_s = v + u_w + u_s (contract change 5, math §8.1), for the profiles the session's roles name. `read` gives learned values, except for `levelReads`, whose session values it gives. */
  observe(s: S, read: ReadValue, ctx: EstimatorCtx): { values: Record<ValueRef, Observation>; blocks: BlockObservation[] };
  /** The estimators among `reads` whose session values (levels) this one's observation uses, in math §3.2's one-way order (R40): `tyre-warmup`'s (`session-levels.levels`) and `driver-pace.difficulty-slope` / `.race-mode`'s (`driver-pace.offset`, whose round levels they trend; review C9), and race mode's `session-levels.levels`, whose round level its push prediction holds (review F1, I5). Acyclic; checked by chainOrder (P1). */
  levelReads?: readonly EstimatorId[];
  /** Learned values its observation subtracts beyond `reads`, also of estimators later in the chain (R44): read from the snapshot in a run, from the stage before in learning. Not an ordering edge. */
  subtracts?: readonly EntryKey[];
  // EstimatorCtx gains: hyper: LearnHyper   // ν for estimate and observe (R25a); age weights enter only through discount (R26), never through ctx;
  //   checkEstimator's default ctx gets hyper: LEARN_HYPER_DEFAULTS (review H8)
  // SessionSlice.settings gains raceLength: RaceLength | 'unknown'   // a race's own; a practice or qualifying its linked race's (R69), else 'unknown' (review K2)
  // SessionSlice gains: gameVersion: string | null   // the recording header's, for provenance and staleness (R22); null in the live and basis slices (no header there; review H8)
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
  - **`kind` on every entry** exactly as math §3.2's table; τ entries are kind 3; `ratings.*` kind 3; the deferred rows (`wet-pace.*`, `track-wetness.*`, `wear-terms.dryingPerS`, `.heatPerC`) `'deferred'`; every kind-2 entry names its term in `in` (R45): `track-evolution.fuelEffect` → `track-evolution.evolution`; `car-pace.offset`, `driver-pace.raceMode`, `driver-pace.difficultySlope`, `session-levels.difficultySlope` → `driver-pace.offset` (R45 names the difficulty term inside the driver role's term; R60: no rating term); `wear-factors.tyre`, `wear-factors.trackCorrection` → `wear-factors.trackCorrection.<compound>` (the compound's key at use).
  - **τ generation** (the generator's change and its tests are P1's; P0 sets `kind` and `between`): `<key>.tauRound` and `<key>.tauSession` **only for kind 1**, on every profile of the entry's type (R61): each profile's own pair, its parent the same key on its population profile (an AI driver's `driver:ai-population`, a person's `driver:defaults`, a track's, car's or compound's its type's population), and `<key>.tauRound.tauBetween`, `<key>.tauSession.tauBetween` on the population (the spread of log τ between profiles; weak prior); no `.ai`/`.human` suffix (the holding population says which); `<key>.tauBetween` where `between`. So kind 1 gains what it lacks (`fuel.base`, `fuel.burnFactor`, `imperfection.scale`, `incident-rates.*`, `pit-loss.laneMs.*`, `pit-stop.stopMs`, `race-hazard.sc|vsc`, `race-interaction.passDifficulty|racecraft`, `track-evolution.evolution`, `tyre-warmup.lap1|2`, `wear-factors.trackCorrection.<compound>`, `wear-factors.driver`, and by R62 `pit-stop.noiseMs`, `.repairMs`, `.releaseGapMs`, `imperfection.shape`, `pit-loss.inLapShare`, `race-hazard.scLaps`, `.vscLaps`, `fuel.sc`, `.vsc`, `wear-terms.neutralised.sc`, `.vsc`), and kinds 2 and 3 lose theirs (`car-pace.offset`, `driver-pace.raceMode`, `wear-factors.tyre`, `tyre-pace.*`, the deferred entries). New τ entries are declared neutral (ruling F8 Q6) with research τs only as `expected`. The generator makes no τ that an entry of the catalogue already declares by name: `session-levels.base`'s are the renamed `.base.tauSession` (E5's `tau-session`) and `.base.tauRound` (E8's `levels`) (review J6).
  - **Renames:** `session-levels.tauS` → `session-levels.base.tauSession`, `session-levels.tauW` → `session-levels.base.tauRound` (unit `pctLap` through `levelUnit`, their defaults and expected values kept); 
  - **R60:** the `rating-slope` unit is deleted with its entries, `refined.ts`, feature and tests (C82; rework table). New `driver-pace.ratingGuess` (`β_guess`): kind 3, on `driver:ai-population`, no estimator (declared, never learned), declared 0.00026 of lap per pace-rating point ± 0.00013 (`from: { kind: 'research', note: 'research 25, 26 §6: about 25 ms per point in push sessions; a wide spread, R60' }`). The AI drivers' parent of `driver-pace.offset` is the rating parent `driver-pace.ratingGuess · (ratings.pace − r_ref)` (Plan 1's `RatingParent`, its slope key now this entry), shrink spread `driver-pace.offset.tauBetween` held by `driver:ai-population` (no suffix, R61; review K9); persons' parent is driver defaults' value, shrink spread the same key held by `driver:defaults`. New `ratings.paceRef` (`r_ref`, R70): kind 3, on `driver:ai-population`, no estimator, declared from the ratings file as the grid's mean pace rating (source: ratings file); E7, E11, C7 and `declaredValue` read it. Each AI driver's `driver-pace.offset` declared default is `ratingGuess · (ratings.pace − paceRef)` (R70), computed by `declaredValue` (M5) and following the ratings file. Entry keys §1 and §3 change to match.
  - **New entries** (R41): `pit-stop.repairMs` (declared 5200 ± 2000 ms, `from: { kind: 'game', note: 'the user\'s game observation 2026-11-23: 2.5 s → 7.7 s with a front-wing change' }`) and `pit-stop.releaseGapMs` (neutral), kind 1 (R62), driver entries `frames: 'both'`, `between: true`, parents per kind (AI population, driver defaults) in entry-keys §3.
  - **Estimator ids split** (C62a: only entries no measurement isolates share one): `pit-loss.lane-loss` → `pit-loss.lane-loss-green|-vsc|-sc`; `fuel.neutralised` → `fuel.sc-burn`, `fuel.vsc-burn`; `wear-terms.neutralised` → `wear-terms.neutralised-sc|-vsc`; `wear-factors.track-correction-compound` → `wear-factors.track-correction-<id>` for 16–22 (7 and 8 deferred, R31; review F3); new `pit-stop.repair`, `pit-stop.release-gap`.
  - **`teaches`** (R44, R58; math §9.4; review F4): `session-levels.base`, `.base.tauRound`, `.difficultySlope`, `car-pace.offset` and `driver-pace.offset` push sessions only, `['practice', 'qualifying']`; `driver-pace.raceMode` races, as built.
  - **`conditions: ['raceLength', …]`** (R68; `isPerRaceLength`) on `tyre-pace.lossPerPct`, `wear-factors.*`, `wear-terms.neutralised.*`, `fuel.base`, `.burnFactor`, `.sc`, `.vsc`, `track-evolution.evolution`, `.fuelEffect`, `race-hazard.sc`, `.vsc`, `incident-rates.retirement`, `.bigMistake`, `driver-pace.raceMode`; the generator adds `<key>#<rl>` for the six settings and `<key>.raceLengthBetween` on the population (P1; review K1). The `#<raceLength>` values and the pooled one share the key's meaning and unit.
  - **Blocks** with `blockBecause`: `track-evolution.fuel-evolution` ("in a race fuel and evolution both run with the lap number", R36); `session-levels.levels` ("rounds differ by track base, round level and lobby difficulty at once"; fitted in two steps, R51, R53); `imperfection.distribution` ("scale and shape are two parameters of one fitted distribution of the same losses").
  - `ratings.game-stated` has no `Estimator`. `pnpm gen:entries`; the entry-keys document updated in step (a "Kinds" column in §1).
- [ ] **Step 8: delete** M2's `rubin` (`impute.ts`) and `driftWeight` with their tests (R18, R15; C82).
- [ ] **Step 9: the ports** of the rework table (fixtures, validators, the entry tests, the `StoredSession` literals it lists), tests and code together (C82).
- [ ] **Step 10: verify and commit.** A body P1 owns is a stub that throws `new Error('P1')`, except the τ generator (`shared/entries/tau.ts:62,68`, run when the entry modules load and by `pnpm gen`): P0 writes a provisional body from `kind` and `between`, which P1 tests and corrects (review J2). `pnpm gen`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise`, and `pnpm vitest related <changed files> --run --maxWorkers=3` except P1's files; commit on branch `race-model/p0` `feat(domain): Plan 2 contracts: value refs, entry kinds, observe, fit-everything preview, weather list, rules version on the log path (race model P0)`. P0 and P1 merge into integ together, after `pnpm check` on P1's result.

### Task P1: P0's logic (two phases, delegated by the supervisor by name, C78; on P0's branch, before W1 merges and before S1)

These files are in the walk or are helpers every estimator reads, so a fault found after S1 would cost another rebuild of the check data (review I13).

**Scope (delegated, each named):** `apps/bridge/src/pipeline/decision-sidecars.ts` (decoding); `apps/bridge/src/storage/` (the `weather` rows); `apps/bridge/src/storage/weekend-repository.ts` `#storedSession` and `apps/bridge/src/planning/replay.ts` `basisOf` (the new `StoredSession` fields); step 1's `packages/engine/src/step/state-update/session.ts` (`settingsFrom`: `raceLength`) and its tests (review J3, K11); `packages/engine/src/calc/` (`chainOrder`'s check); `packages/domain/src/profiles.ts` (`isDeferred`, `isPerRaceLength`, `valueAt` bodies); `apps/bridge/src/profiles/{validate,resolve}.ts` (per-setting keys validate; an absent one resolves to the pooled value; review K1); the `RaceAssumptions` decoder in `contracts/src/ui/decode.ts` (contract change 10); `packages/analysis/src/shared/entries/` (correcting P0's provisional τ generator, then `pnpm gen:entries`); `.dependency-cruiser.cjs` (`log-path-imports-domain-by-subpath`); their tests.

- [ ] **Test phase:** "decodeGivenDecision decodes snapshotChosen and association with seat and committedAt; an entry without seat decodes (C38)"; "a weather record round-trips through storage as generic rows; a void hides it"; "#storedSession and basisOf fill startedAt and settings from the row and the association from the slots, human frames none"; "step 1 writes raceLength from m_sessionLength: 2 → veryShort … 7 → full, 0, 1 and any other code → 'unknown' (R56)"; "chainOrder throws naming an estimator whose levelReads are not in its reads"; "isDeferred holds for every key of tyre:7 and tyre:8, for trackCorrection.7 and .8 on any track and for every 'deferred' entry, and for nothing else (R31, R57)"; "the τ generator: kind 1 gets a round and a session τ on every profile of its type, parented by its population's, with their tauBetween on the population (R61); kinds 2 and 3 none; between → tauBetween; a byRaceLength entry gets raceLengthBetween on its population (R68)"; "valueAt reads the setting's value, else the pooled one; 'unknown' reads the pooled (R68)"; "generated <key>#<rl> entries validate, an absent one resolves to the pooled value, and they reach the run snapshot (review K1)"; "the τ tauBetween of a driver entry is held by driver:ai-population and driver:defaults (review K9)"; "#storedSession and basisOf give a practice or qualifying its linked race's setting (its round, or the game's weekend link), else 'unknown' (R69)"; "the RaceAssumptions decoder requires raceLength and rejects an unknown value (contract change 10, C73)"; "no τ is generated that the catalogue declares by name: session-levels.base gets none beside .base.tauSession and .base.tauRound (review J6)"; "a walk file importing @pitwall/domain's index fails the depcruise rule". FAIL; commit.
- [ ] **Implement phase:** PASS; `pnpm check`; then P0 and P1 merge into integ. With W1 they change the rules version once; S1 rebuilds after.

### Task W1: the weather recorder (worker, `packages/engine/src/recorders/weather/`; after P0 and P1)

**Scope:** `packages/engine/src/recorders/weather/`, test `packages/engine/test/recorders/weather.test.ts`; delegated: the recorder registry entry.

- A step-3 recorder (C10) appends a `WeatherRecord` to `weather` at the first frame with the weather known, at every frame any of its three fields changes, and **at the first frame after the formation span closes** (C29 hides a record described inside formation; without this a race whose weather never changes would have no visible record, and `dryLap` would be false all race; review C4). Values from live state, which step 1 writes from the Session packet (C8; weather is a value, C12); session-wide, so no realism applies.
- [ ] **Test phase:** "one record at the first known weather"; "a change of the current weather appends one record, an unchanged frame none"; "a flashback voids the records after its target (C27)"; "shuffle within step 3 gives identical logs (C11)"; a rain fixture segment (≤ 1 MB, C84); "a race whose weather never changes has one visible record after formation". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. It changes the rules version, so it merges before S1. The check over every recording is S1's (`scan-situations` prints transitions only; review H3).

### Task S1: the check data (supervisor; after P0, P1 and W1 are merged, and again after any later log-path change)

- [ ] **Copy**, with the user's bridge stopped: the whole data dir except backups (How this plan runs, point 3) into `<ledger>/check-data/` with `cp -r --reflink=always`; the recordings stay in its `recordings/` with every sidecar (`reprocess` lists that folder, `rebuild-database.ts:16,82`; review D4). No path is rewritten (review G2). Then write `<ledger>/check-data/check-data.marker`: M13 refuses any data dir without it (review J1).
- [ ] **Rebuild:** `PITWALL_DATA_DIR=<ledger>/check-data pnpm pitwall reprocess`. The copied database is schema 7, so `reprocessAll` deletes it and rebuilds it from the recordings (`rebuild-database.ts:76-104`; schema 8, every session with W1's recorder); `free -g` first; nothing written beside a recording. Duration and peak memory in the run log.
- [ ] **Weather check** (W1; review H3): a read-only query over the rebuilt projections: every stored race holds at least one visible weather record; counts in the run log.
- [ ] **Human roles** (after M13 merges): `pitwall migrate seat-links` on the copy (How this plan runs, point 3); the persons created, sessions corrected and exclusions carried over in the run log.

### Task S2: the item 23 spike (supervisor or one research agent; in `~/dev/personal/pitwall-research/race-model-item-23/`, never in pitwall's code)

R36 makes loss per % of wear the game's `lapDeltaTime` (E3, kind 3), and the wear levels and the evolution term rest on it; deferred strategy item 23 says it is unvalidated (math §3.2 "Wear within a stint").
- [ ] On S1's check data (projections only), per compound: the lap-time difference between cars on different set ages **in the same laps** (R38's fallback measurement, which cancels evolution and fuel), against the difference `lapDeltaTime` and wear % predict; dry, clean laps only.
- [ ] **By race-length setting** (R50, R56): the same comparison sliced by the game's race-length setting (`settings.raceLength`, which S1's rebuild fills from the recordings), pooled across tracks.
- [ ] Report in `docs/research/27-item-23-lap-delta-time.md`: slope ratio measured / stated with its spread, per compound and track, and per race-length setting.
- [ ] **Stop for the user** with the report. If the ratio is 1 within its spread, the pace chain runs as planned. E3 learns loss per % from `lapDeltaTime`, so its per-setting values cannot pick up a setting difference in the real loss (review K7): if any setting's measured-to-stated ratio is not 1 within its spread, math §3.2 says loss per % is learned from lap times and joins the evolution term as a within-stint block: a spec change the user approves first. E4's block then changes, and with it the reads of E5–E10 (review D1). So **the implement phases of E3–E10, and with them C1 and C7, wait for S2**; their test phases may run. Nothing else waits.

### Task M12: the stored-slice reader and check follow-ups (worker, `apps/bridge/src/profiles/`)

**Scope:** `apps/bridge/src/profiles/{check,slices.ts,data-lock.ts}` (new: `slices.ts`, `data-lock.ts`; `associationOf` moves from `check/stored-slices.ts` into `slices.ts` as the `association` argument's default, ids with humans null, where M5 replaces it with `storedAssociation`; review H2, I3); `apps/bridge/src/cli/commands/{profiles,score,reprocess}.ts`; delegated: `apps/bridge/src/storage/weekend-repository.ts` (`weekendIds()`), `apps/bridge/src/cli/serve.ts` (take the lock); tests in `apps/bridge/test/profiles/`, `apps/bridge/test/cli/`. M12 merges before M6, which edits `profiles/check/` after it (review D3).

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
  //   held beside today's `drivers/.lock` (`drivers/persons.ts:52`, taken by `drivers/store.ts:114-118` and `pitwall drivers`), which stays until Plan 3 migrates the drivers store: the bridge holds both (review D5, H7)
  export function bridgeHolds(dataDir: string): { pid: number } | null;   // a dead pid counts as none
  // held-out.ts
  export type HeldOutRow = { …as built; role: 'ai' | 'human' | 'none' };
  export type HeldOutResult = { …as built; byRole: Record<'ai' | 'human' | 'none', { meanAbs: Known<number>; coverage80: Known<number>; n: number }>;   // handoff §7a
    byRaceLength: Record<RaceLength | 'unknown' /* the race's race-length setting, pooled across tracks (R50, R56) */, { meanAbs: Known<number>; coverage80: Known<number>; n: number }> };
  ```
  `measured` becomes the held-out session's `observe(measure(session))` (contract change 5). Beside a live bridge (`bridgeHolds`), `profiles check|learn` and `score` rebuild nothing: they read current sessions only and list the stale ones they skipped (Q6 b; C61 "one rebuild service"); `reprocess`, a storage writer, refuses outright, naming the lock (review G7); `profiles learn` beside a bridge never saves (the store is the bridge's; its `snapshotChosen` would not fire; review B4).
- [ ] **Test phase** (temporary data dirs): "two feeds count once, read from the feed with most laps"; "a realism-hidden value is skipped, never read around"; "byRole splits AI and human rows"; "measured is observe's value"; "with a bridge holding the data dir, profiles check rebuilds nothing, checks the current sessions and lists the stale ones"; "a second bridge on the data dir refuses to start, naming the lock"; "a dead pid's lock does not block"; "reprocess beside a bridge refuses, naming the lock"; "the bridge holds bridge.lock and drivers/.lock"; "byRaceLength slices races by race-length setting, pooled across tracks (R56)"; "weekendIds lists each weekend once"; "gameVersion comes from the recording header"; "with stale: wait, a stale session is handed to wait and read once current"; "profiles learn beside a bridge refuses to save". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M2b: Student-t levels, age weights and the chain covariance (worker, `packages/analysis/src/shared/estimation/`; after P0 and P1)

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
/** The linear family with its levels' τs learned (E4, E8; M2 ruling Q1: the grid is Plan 2's): penalisedMarginal over (τ_S, τ_W), t levels; a τ given as a number is fixed (E8: E5's τ_S, so τ_S has one estimator, review F6; E8's step 2 fixes τ_W too, review J7); one τ learned → the grid, none → neither. */
export function linearTau(s: LinearStat, priors: readonly Prior[], tau: { session: number | TauPrior; round: number | TauPrior }, sigma: number, nu: number): LinearEstimate & { tauSession: TauPosterior | null /* null when fixed */; tauRound: TauPosterior | null /* null when fixed */ };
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
`levelsShift` stays (math §3's worked example) and is `tUpdate`'s normal step. `tShrink` is for scalar per-profile estimates only; the linear family's solve (E4, E7, E8, E12) takes each coefficient's parent as a Student-t penalty inside the solve (scale mixture, iteratively reweighted), applied once, so `Σ C_c = 0` holds and nothing is shrunk twice (review K6). Every family that learns a kind-1 entry's τs (`pooled`, `perSessionPooled`, `linearTau`, `rateLevel`) learns them per profile through `profileTaus` (R61); its single-τ outputs are the population's.
```ts
/** R68, review K2: the pooled value and each setting's from the settings' own estimates, pooled under `raceLengthBetween` (Student-t, ν), so no session counts twice; learns `raceLengthBetween` (grid on log scale, neutral weak prior). The block form shrinks a vector with its covariance jointly (E4's fuelEffect and evolution). */
export function settingPool(bySetting: readonly { rl: RaceLength; value: number; se: number }[], prior: Prior, between: TauPrior, nu: number): { pooled: { value: number; sd: number }; bySetting: Record<RaceLength, { value: number; sd: number }>; between: TauPosterior };
export function settingPoolBlock(bySetting: readonly { rl: RaceLength; value: number[]; cov: number[][] }[], prior: readonly Prior[], between: readonly TauPrior[], nu: number): { pooled: { value: number[]; cov: number[][] }; bySetting: Record<RaceLength, { value: number[]; cov: number[][] }>; between: TauPosterior[] };
/** R65 (replaces the limited-translation cap): a scalar per-profile estimate's pull toward its parent with a Student-t deviation (ν; scale mixture, Gauss–Laguerre as tMarginal), so a profile its data puts far from the parent escapes the pull. */
export function tShrink(own: { value: number; se: number }, parent: { mean: number; tauBetween: number }, nu: number): { value: number; sd: number };
/** R61: each profile's round and session τ of a kind-1 entry, pulled toward its population's on the log scale. Per profile a 41 × 41 grid in (log τ_round, log τ_session) of its levels' marginal likelihood (Student-t, ν); the population's pair and the spread of log τ between profiles by maximising the product of the grid-integrated marginals (weak log-normal priors, no boundary at 0); each profile's posterior on its grid given them. A profile with no sessions has the population's. */
export function profileTaus(profiles: readonly { id: ProfileId; logLik: (logTauRound: number, logTauSession: number) => number }[], parent: { round: TauPrior; session: TauPrior }, spread: TauPrior): { population: { round: TauPosterior; session: TauPosterior }; spread: TauPosterior; byProfile: Record<ProfileId, { round: TauPosterior; session: TauPosterior }> };
```
- [ ] **Test phase:**
  - "ageWeight(365, 365) = 0.5; ageWeight(0, h) = 1";
  - "pooled: discount(s, a) carries a into w_i and the effective session count" (ported `pooled.test.ts:22`);
  - "tMarginal with ν = 1000 equals the normal marginal to 1e-4";
  - "a planted bad session (6 τ away) among 12 moves the pooled value by < 0.2 τ with ν 4 and widens τ" (R17: a bad day widens, barely moves);
  - "penalisedMarginal: τ_S 0.44 and τ_W 0.21 planted over 12 rounds of 2–3 sessions are recovered within [lo, hi] in ≥ 80 % of 200 simulations; a τ planted at 0 gives a small positive estimate, never 0";
  - "linearTau recovers a planted evolution slope and its two τs; with τ_S given as a number it learns τ_W only and returns tauSession null; with both given it learns neither and returns both null (review J7)";
  - "rateLevel: overdispersed counts (planted session τ 0.5 in logs) give τ within [lo, hi]; Poisson counts give a τ near 0";
  - "tUpdate: one observation 8 τ off moves the level less than the normal update; one within 1 τ moves it as the normal does (±2 %)";
  - "chainCovariance: under Σ C_c = 0 the sum of every car's value has variance < 1e-9; a slope read directly and through the car counts once; a chain of two equals the hand computation";
  - "perSessionPooled over robust per-session centres recovers a planted value and session τ";
  - "logistic recovers a planted level and slope; combine is associative";
  - "profileTaus: a profile with 3 sessions keeps the population's τ within its prior; one with 40 sessions planted at twice the population's recovers its own within [lo, hi] in ≥ 80 % of 200 simulations; a profile with none has the population's (R61)";
  - "tShrink: an own value 6 τ from its parent moves toward it less than the normal shrink; one within 1 τ moves as the normal does (±2 %) (R65)";
  - "settingPool: one short race leaves the short value at the pooled; 20 planted 50 % above split it; the pooled value counts each session once (review K2)"; "settingPoolBlock keeps the block's covariance";
  - "the linear solve with t penalties keeps Σ C_c = 0 and equals the normal solve with ν 1000 (review K6)";
  - "normal-case results of M2's existing tests unchanged".
  - Budgets: `penalisedMarginal` over 20 profiles × 40 sessions ≤ 1 s; `profileTaus` over 40 profiles × 30 sessions ≤ 1 s; `rateLevel` ≤ 2 ms per profile.
  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task L1: shared measurement helpers (worker, `packages/analysis/src/shared/{slices,field-reference,lap-formula}/`; after P0 and P1)

The rules several estimators and consumers share, built once (C81, C43). Delegated: `packages/analysis/src/index.ts` exports them and M3's `isDriven`, `cleanLap`, `stopCondition` (review B5).

**Interfaces:**
```ts
// shared/slices/dry.ts (R19, R23; math §7.5)
/** A car's lap is dry when every weather record up to its last frame has a known weather that is neither `lightRain`, `heavyRain` nor `storm` (review I14) and no AI-driven car is on an inter (7) or wet (8) at any frame of it; in a lobby without AI cars the weather alone decides. Unknown weather is not dry (C3). */
export function dryLap(lap: DeepReadonly<LapRecord>, weather: readonly DeepReadonly<WeatherRecord>[], source: MembershipSource): boolean;
// shared/slices/stops.ts (R41, R41a; math §2.4)
export type DoubleStack = { first: DeepReadonly<PitStopRecord>; second: DeepReadonly<PitStopRecord>; firstBoxExit: Ms; secondBoxArrival: Ms; secondBoxExit: Ms };
export type StopClasses = { routine: PitStopRecord[]; penalty: PitStopRecord[]; repair: PitStopRecord[]; doubleStacks: DoubleStack[]; unclassified: PitStopRecord[] /* teaches nothing (math §2.4, R52; review I7) */ };
/** penalty: `penaltyServed`; repair: front-wing damage at the in-lap's end, none at the out-lap's end (`LapRecord.damageAtEnd`); a stop whose damage is `unknown('realism')` (a rival's hidden bodywork): the hidden value is skipped (C8) and the stop counts as routine (R52); a stop with damage unknown for any other reason: `unclassified`, never `repair`; a double stack: two cars of one team whose `boxStop` spans (car-activity-race) overlap, the second = the later arrival; routine = every other stop. Box times from the spans (race clock, C35). */
export function stopClasses(source: MembershipSource, teamOf: (car: CarId) => number | null): StopClasses;
// shared/field-reference/index.ts (R42; math §3.2)
export type LapResidual = { car: CarId; lap: number; startAt: Ms; residualMs: number /* against the car's FULL learned prediction, fullResidualMs (R46) */; clean: boolean; ai: boolean; warmup: boolean /* in a warm-up window */ };
/** Per clean lap: the mean residual of the OTHER cars' clean laps outside warm-up windows that started within ± windowMs / 2 of it (leave-one-out), with its SE; `aiOnly` (learning's AI stage, R46) keeps AI-driven laps only; no such lap in the window → absent. */
export function fieldReference(laps: readonly LapResidual[], windowMs: number, o: { aiOnly: boolean }): Map<string /* car/lap */, { refMs: number; se: number; n: number }>;
//   a car with no learned values in the view has no LapResidual, so its laps leave the reference (R49)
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
/** Session progress (R48): the field's mean completed laps at the lap's start (in a race the lap number); a pause adds none. */
export function progressLapsAt(laps: readonly DeepReadonly<LapRecord>[], at: Ms): number;
/** The one warm-up window (design §8, math §3.2; review F8): a set's laps 1 and 2 and every out-lap. What `E`, the driver levels and E4 leave out, and what `LapResidual.warmup` marks. */
export function warmupWindow(lap: DeepReadonly<LapRecord>, stints: readonly DeepReadonly<StintRecord>[]): boolean;
```
Wet terms (`(slope_k + κ_d) · w`) are absent: wet values are deferred (R31) and slick values learn from dry laps, where `w` = 0.
- [ ] **Test phase:** "the first lap after the first light-rain record is not dry; a lap after the rain stopped is still not dry"; "a session under overcast with the AI field on inters is not dry (R19)"; "a human's inter lap in a dry session: dryLap is true for the others' laps"; "no weather records: no dry lap"; "a lobby without AI cars: the weather alone decides"; "a penalty-served stop, a front-wing change and a double stack's second car are not routine; the first car of a double stack is"; "double stack box times come from the boxStop spans"; "fieldReference leaves the lap's own car and warm-up laps out, widens with fewer laps, gives nothing for an empty window, and with aiOnly holds no human lap"; "a slow person's full residual is near 0, so it does not shift the reference (R46)"; "realism-hidden damage counts as routine (R52)"; "a stop with damage unknown for another reason is unclassified, never routine or repair (review I7)"; "progressLapsAt is the field's mean completed laps at the lap's start, the lap number in a race (R48)"; "warmupWindow marks a set's laps 1–2 and out-laps, nothing else"; "a car without a LapResidual leaves the reference (R49)"; "lapFormulaMs on a hand-computed Austin lap to 1 ms"; "statePartMs has no car, driver or level term"; "the difficulty term acts only with difficulty set". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M8: refinement through the levels (worker, `packages/analysis/src/shared/refine/`; after M2b and L1, whose helpers it consumes; review I8)

**Scope:** `packages/analysis/src/shared/refine/`, tests `packages/analysis/test/shared/refine/`; delegated: `packages/engine/test/support/estimator-properties.ts` (`observe` properties in `checkEstimator`), `packages/engine/src/calc/types.ts` (the `ChangeTrigger` union) with `packages/engine/src/calc/scheduler.ts` (the `basis` and `profiles` triggers, counted in `isAffected` too, `scheduler.ts:203–209`: else the round calculator never runs when the snapshot enters; review B1), and `packages/analysis/src/index.ts` (exports, review B5).

**Interfaces:**
- Consumes: M1 (`Estimator`, `profileFor`, `roleFramesOf`, `chainOrder`), M2b (`tUpdate`, `rateLevel`, `chainCovariance`), M3 (`sliceOf`), L1 (`lapFormulaMs`, `fullResidualMs`, `fieldReference`), P0 (`Observation`, `ValueRef`, `isRefined`, `EntryDeclaration.in`, `LevelDraw`), `view.basis` with each basis session's association, start time and settings (contract change 8).
- Produces:
  ```ts
  /** R45: the whole term's start variance: the variance of the sum of the kind-1 value and every kind-2 value with `in: term`, for this car and session (the car driven now, race mode only in a race, the difficulty term at this lobby; no rating term, R60), coefficients from L1's lap formula linearised at `state` (so γ's coefficient is the lap's fuel load, from `fuel.base` × `fuel.burnFactor`), by chainCovariance over those refs and the **whole read closure** of their estimators, transitively (every value they read, and every value those read; review C8, F7). */
  export function termMembers(entries: readonly EntryDeclaration[], estimators: readonly Estimator<unknown>[], term: EntryKey, slot: { car: ProfileId; driver: ProfileId; role: 'ai' | 'human' }, session: { kind: SessionKind; difficulty: number | null }, state: LapState): { ref: ValueRef; coef: number }[];
  export function termVariance(members: readonly { ref: ValueRef; coef: number }[], values: ReadValue): number;   // pure: the same in a run (the snapshot's values) and in learning (M7a's)
  /** The one meaning of "a value in a session" (math §3.2, R35): a kind-1 term starts at its learned value with the variance `termVariance` gives, widened by its round and session τ (Student-t, its recorded ν); the round level is updated by every round observation except `target`'s (each with variance + τ_S², t weights by tUpdate); θ_target = that, widened by τ_S, updated by target's own observation ('new': none, the next session's prediction). */
  export function sessionValue(learned: ProfileValue, termVar: number, levels: { tauRound: number; tauSession: number; nu: number; scale: LevelScale }, round: readonly { session: string; obs: Observation }[], target: string | 'new'): ProfileValue;
  /** The level's scale (P0's `levelUnit`; math §0, §2.2; review F2): the learned value, `termVar` and every observation go onto it, are updated there and come back in the entry's unit. 'pctLap': x / T, variance / T² (`session-levels.base` in ms, its τs in % of lap); 'log': ln x, variance / x² (wear, fuel, rates); 'entry': as is. */
  export type LevelScale = { unit: 'entry' } | { unit: 'pctLap'; baseMs: number } | { unit: 'log' };
  export function levelScale(e: EntryDeclaration, baseMs: number | null): LevelScale;
  /** The same for a count entry (R43), through M2b's rateLevel (already on the log-rate). */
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
  export function liveSlice(view): DeepReadonly<SessionSlice>;   // weekend id `String(session.link.weekend)`, as the bridge keys it; gameVersion null (review H8); startedAt '' (a unit has no clock, C2; a live slice is never age-weighted; review I14)
  export function basisSlices(view): DeepReadonly<SessionSlice>[];
  ```
- **The session's setting** (R68): every learned value a session reads, kind 1 or not, is its race-length setting's (`valueAt`), the pooled one when the setting is unknown; a basis session reads its own setting's, which for a practice or qualifying the race names is that race's (R69); a live practice or qualifying, whose race does not exist yet, reads the pooled values.
- **What moves:** only kind-1 entries (`isRefined`) of the profiles the roles name that are not deferred (`isDeferred` by key and by profile: `trackCorrection.7|8` is kind 1 but never moves, R57); every kind-2, kind-3, deferred and population value passes through from the snapshot unchanged (R24a, R30; design §10). A refined value = its learned value plus its levels.
- **What each observation reads** (R40, R44): its `levelReads`' session values (`bySession[b]` for basis session `b`, `live` for this session); race mode's observation reads instead its `levelReads`' `round` output, the round level given the round's push sessions (review I5); every learned value it subtracts (its `reads` and `subtracts`, also of estimators later in the chain) from the snapshot. Learned values are no calculator output, so the calculator graph has no cycle.
- **`E` and the field reference use the same laps** (R44, R46): every car's clean laps outside warm-up windows, each as its full residual (L1). So a car whose learned value is off (a person on driver defaults) shifts `E` by its error / n and every other car's level by about −error / n, which cancel in each other car's forecast; the error stays in that car's own level. In a basis session, a car whose driver no role of this session names has no learned values in the view (C39), so its laps leave the reference (R49).
- **The triggers:** the round part reruns only on two scheduler-derived `ChangeTrigger`s (like `leaderLap`, not new C40 tags): `basis` (the basis in `view.basis` differs from the previous pass's) and `profiles` (`view.profiles`' fingerprint or association differs: the start snapshot entering at `startAt`, a `snapshotChosen`, an `association` decision). A plan decision fires neither. A quick unit keeps nothing between passes (C31); the scheduler hands the round output to the refined calculator through its declared read.
- **τ and ν** come from the run snapshot and are never estimated here; each level's τs are its profile's own (R61). Every update runs on the level's scale (`levelScale`), never on the entry's unit when they differ (review F2).
- **Basis frames by seat and profile** (R47, contract change 8): a driver role's round level takes a basis session's frames only through `basisRoleFrames`, by that session's recorded final association; car and field terms match by seat (C62). A basis session's lobby difficulty and equal-car flag come from its recorded settings.
- **Never twice:** a basis session in a value's provenance (`source.sessions[].ref`) is left out of that value's round observations (design §8).
- **`liveFrom`** (E16, E18: F6's `mistakes`): its unit is a declared read (C41). Pinned: `statistic(view.outputs[unit])` = `measure(liveSlice(view))` at every frame of a fixture (C43: one detector).
- **`checkEstimator` gains:** "with no data of its own a profile's τs are its population's (R61)"; "observe recovers a planted session value θ_s within 2 spreads in ≥ 90 % of draws"; "observe's sensitivities equal central finite differences of its value (1e-6)".
- [ ] **Test phase** (toy estimators):
  - "one basis session at +600 ms with m 50, τ_W 210, τ_S 440 and ν 1000 shifts the round level by +110 ms, spread 190 ms (±1 ms)" (math §3);
  - "with ν 4 a basis session 6 τ off moves the round level less than with ν 1000" (R25);
  - "R35: a term whose learned value is wide (lane loss ±4 s) starts wide, and one live observation moves its session value to within 10 % of what it shows";
  - "R45: a person learned in another car, now in My Team's car 41 on its default, starts with the car's spread in the term, and their first laps move it most of the way"; "race mode's spread enters the start in a race only";
  - "a person on defaults 1 % off among 19 AI cars: every AI car's forecast (its learned value + E + its level) stays within 0.01 % of its truth, and the person's own error lands in their level";
  - "θ_b uses y_b once: with two basis sessions θ_b = the leave-b-out round level, widened by τ_S, updated by y_b";
  - "no basis, no live data: θ_live = the learned value with total² + τ_W² + τ_S² (t predictive sd)";
  - "a kind-2 value (car-pace.offset) and a population value pass through unchanged"; "a short race refines its short-setting value, a full race its full-setting value; an unknown setting reads the pooled (R68)"; "a deferred value (every value of tyre:7, trackCorrection.8) never moves, whatever the basis and live data (R57)";
  - "a basis session in the value's provenance enters only as history" (Review focus 1);
  - "basis frames by seat and profile: another driver's practice day on this seat never enters this role's round level; an AI-then-human seat splits; car and field terms match by seat";
  - "a handover splits the live slice by role; the human laps move no AI value" (Review focus 2);
  - "warm-up's observation reads E's session value, E reads no driver level: two units register without a calculator cycle";
  - "the round calculator does not run on a lap or a plan decision; it runs when the start snapshot enters at startAt, on snapshotChosen, on association and on basisChosen" (through `isAffected`, review B1);
  - "liveFrom's unit is a declared read: the guarded view does not throw";
  - "a count entry's session value follows rateSessionValue"; "levelScale pctLap: session-levels.base in ms with τ_W 0.21 % and τ_S 0.44 % of a 100 s T: one basis session at +600 ± 50 ms moves E by +110 ms (math §3's example on the stored scale)"; "levelScale log: a wear factor's level multiplies the factor"; "termMembers of track-evolution.evolution holds fuelEffect with the lap's fuel load as its coefficient and fuel.base, fuel.burnFactor through the read closure"; "a basis session's car whose driver no role names leaves the reference (R49)";
  - "θ_live's total equals chainCovariance's diagonal; own is conditional on the reads";
  - "refined = from scratch after a rewind";
  - budgets: refined ≤ 2 ms per pass, round ≤ 150 ms per run (Global constraints).
  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M7a: the chain runner (worker, `apps/bridge/src/profiles/learn/`; after M12, M2b, M8, M6 and M5)

**Scope:** `apps/bridge/src/profiles/learn/{chain,spreads,identify}.ts`, `apps/bridge/src/profiles/check/held-out.ts` (onto the chain), `apps/bridge/src/cli/commands/profiles.ts` (`check --all`; `readStoredSlices`' default association is M5's `storedAssociation`, the final association, review H2, I3), tests `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Consumes: M1's `chainOrder`; M2b's families, `ageWeight`, `chainCovariance`; M3's `rounds`, `isDriven`; M8's `sessionValue`, `rateSessionValue`; M12's `readStoredSlices`; P0's types.
- Produces:
  ```ts
  export type ChainInput = { estimators: readonly Estimator<unknown>[]; sessions: readonly StoredSlice[]; hyper: LearnHyper; excluded: (profile: ProfileId, ref: SessionRef) => boolean; declared: ReadValue /* every value's declared default: the parents' roots */; ctx: EstimatorCtx; stats: StatsCache };
  export type ChainResult = { values: ProfileValues; bySession: Record<string /* heldName */, ProfileValues>; statsFingerprints: Record<string /* estimator/held */, string>; noData: ValueRef[] /* saved as parent ± spread, flagged (R63) */; newestSession: SessionRef; gameVersion: string | null };
  export function runChain(i: ChainInput): ChainResult;
  export type StatsCache = { get(key: string): unknown | undefined; set(key: string, stat: unknown): void };
  export function memoryStatsCache(): StatsCache;   // every CLI command (check, closure, learn, score): a diagnostic stores nothing (C47; review I11)
  export function diskStatsCache(dataDir: string): StatsCache;   // the bridge's learning only (M7): the per-session statistics cache (C32)
  ```
  `pitwall profiles check --all [--from-neutral] [--json out]`: one chain run per fold, a row set per merged estimator.
- **The run** (design §9, math §9; C62a; basis-profiles-planning §2), always every profile (R33):
  - one pass in `chainOrder` over AI-driven frames; **then** the whole human stage, each estimator again on human-driven frames with every AI-stage value fixed, `δ_diff` and race mode included (the cut, math §9.4, R44);
  - an observation subtracts every learned value (R44): in the AI stage the game-stated stage's and the estimators already run, never a later one's and never a previous run's (the data rules make later AI-stage values unneeded: `E` and the driver levels learn from push sessions only, warm-up windows are left out, difficulty is one per lobby); in the human stage every AI-stage value; the field reference holds AI-driven laps only in the AI stage, every car's in the human stage (R46); the other cars' terms that E7 and E11 are estimating enter the reference at their prior (R49: a leave-one-out bias of about 1/19 accepted, no joint solve);
  - per session `measure`, cached by estimator id, version, `SessionRef`, feed car, rules version and the fingerprint of the session's final association (a correction re-cuts the slices; review C7) (C32); a learn after one race measures only the new sessions (R37);
  - **per race-length setting** (R68, R69; review K2): for an `isPerRaceLength` entry the statistics are combined per setting and `estimate` runs per setting group with that group's reads (`valueAt`), its sensitivities keyed to `#rl` `ValueRef`s; the pooled and per-setting values come from M2b's `settingPool` (blocks: `settingPoolBlock`, E4 jointly with its covariance), so no session counts twice; a session with setting `'unknown'` (a practice or qualifying with no linked race) teaches none of these entries, pooled or per setting (R69); the estimator itself is unchanged, its per-session statistic carries the slice's setting;
  - **weights** (R16, R26): each session's statistic is `discount(s, a_i)` before `combine`, `a_i = ageWeight(days from the session to the run's newest session, hyper.halfLifeAiDays | halfLifeHumanDays)` by the frames' kind. The runner calls every estimator's `discount`; an unweighted value's estimator has the identity as its `discount` (track, car and tyre values, R16), never a skipped call. E8's statistic carries step 1's sums, which its `discount` weights (`δ_diff`, τ_W; AI frames only, R54), beside step 2's, which it leaves unweighted (`T`) (R51, R53; review J7);
  - `estimate` with `prior` = each value's declared parent (C86: never a previously learned value, so learning twice over the same sessions gives the same values); each profile's round and session τ learned inside it with the run's ν (M2b's `profileTaus`, R61);
  - after each estimator, its `bySession` from `sessionValue` (the same function as in a run); a downstream `observe` of session `i` reads its `levelReads`' `bySession[i]` (race mode: the round level given the round's push sessions, `sessionValue(…, 'new')`, review I5) and every other read's learned value;
  - `own` = the spread with reads fixed; `sensitivities` = central secants against each read's learned value, step = the read's own spread (math §8.1); `total` = `chainCovariance`'s diagonal over the learned layer once the chain has run;
  - **guards:** an entry learns only from sessions of its `teaches` kinds (design §9); sessions of an open round never (R6; M3's `rounds`); excluded sessions per profile; equal-car-performance sessions only for driver values (design §4); realism-hidden values skipped; slick values only on `dryLap` laps; deferred values skipped through `isDeferred`, by key and by profile (`tyre:7|8`, `trackCorrection.7|8`; they keep their declared defaults; R31, review F3); a session learned before a round named it counts as history (design §8);
  - **identifiability** (math §9.5): a coefficient whose input never varied in its data is saved as its parent ± spread with `noData` in its provenance (R63; never `unknown`); no minimum of data anywhere (R64);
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
  - "an open round's session is never learned from"; "an equal-car session teaches only driver values"; "a wet lap teaches no slick value"; "a deferred entry keeps its declared default"; "a wet lap changes no inter or wet value: every value of tyre:7, tyre:8 and trackCorrection.7|8 keeps its declared default" (review F3); "E8: an old lobby at 365 days halves its pull on δ_diff and τ_W and leaves T unchanged (R51, R53)"; "human laps never move δ_diff (R54)"; "race mode's observation reads the round level given the push sessions, never one push session's value (review I5)"; "check, closure, learn and score write no statistics cache (review I11)"; "check --all reads the final association: a correction moves a human row" (review H2); "check --all reports byRaceLength (R50)";
  - "an input that never varied gives its parent ± spread, flagged noData (R63)"; "one short race leaves loss per % at the pooled value; 20 short races planted 50 % above the full ones split it within its spread (R68)"; "an unlinked practice teaches no per-setting entry and still teaches the others (R69)"; "one session with two laps moves a value a little, never skipped (R64)";
  - "a non-linear read (a robust cutoff): secant sensitivities give 80 % ± 10 % coverage of the planted truth over 200 simulations";
  - "check --all runs the chain once per fold and reports every estimator"; "an entry never learns from a session kind outside its teaches";
  - budget `chain.budget.test.ts`: fit everything over 30 synthetic sessions and five estimators ≤ 40 s; a leave-round-out `check --all` over 30 sessions, 12 rounds ≤ 40 s.
  FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Wave 1: bridge mechanisms (after P0 and P1)

### Task M5: the run snapshot (worker, `apps/bridge/src/profiles/snapshot/`, `apps/bridge/src/pipeline/`)

**Scope:** `apps/bridge/src/profiles/snapshot/` and `apps/bridge/src/profiles/basis/` (new); `apps/bridge/src/profiles/slices.ts` (the default association, after M12 and M6; review I3); `apps/bridge/src/pipeline/{session-processor,feed-pipeline,basis-run,session-storage,basis-sidecar,stream-hash}.ts`; `apps/bridge/src/moments/capture.ts` (review I12); `apps/bridge/src/planning/{replay,runner}.ts` (contract change 9; review I2); `apps/bridge/src/cli/process-recording.ts`; delegated: `apps/bridge/src/storage/rebuild-service-types.ts` (`ReplayJob`; M7 edits the file after M5 merges, review I2), `apps/bridge/src/cli/serve.ts` and `apps/bridge/src/pipeline/team-feeds.ts` (the race-model store reaches the pipelines: today only the old drivers store does, `serve.ts:263-275`; review H1), `apps/bridge/test/helpers/not-yet-bound.ts` (remove `profiles.active`); tests in `apps/bridge/test/profiles/snapshot/`, `apps/bridge/test/pipeline/`. After M6 (it uses `finalAssociation`, and both edit `feed-pipeline.ts`; review D3). A file this task needs that `rules-version.ts` lists is reported, not edited (How this plan runs, point 4).

**Interfaces:**
- Consumes: M4's `ProfileStore` (`resolvedAll`, `ensureFor`), F5's `ratingsFor`, M1's `profilesOf`, M6's `startAssociation`, `storedStartAssociation`, `finalAssociation` and `SessionFeeds`.
- Produces:
  ```ts
  export function buildSnapshot(values: Record<ProfileId, Record<EntryKey, ProfileValue>>, start: Association): RunSnapshot;   // values as resolved, no widening (R15); fingerprint = sha256 of the canonical JSON of { values, start }
  export const SNAPSHOT_SIDECAR = '.snapshot.json';   // <recording>.snapshot.json: RunSnapshots, startAt included
  export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot;   // a key the code wants and the snapshot lacks → declared default, from 'not in this recording'; an unknown key ignored (design §14)
  export function gameVersionOf(header: PacketHeader): string;   // `<gameMajorVersion>.<gameMinorVersion>`
  export function readSnapshotSidecar(recordingPath: string, log: Logger): RunSnapshots | null;
  export function recordingSnapshot(recordingPath: string, log: Logger): RunSnapshots | null;   // what every FeedPipeline builder passes beside recordingProfiles (review I12)
  /** profiles/basis/stored-association.ts: a stored session's final association (C62c): M6's finalAssociation over storedStartAssociation(readSnapshotSidecar(its recording), slots), its decisions sidecar and its correction file. readStoredSlices' default (review I3). */
  export function storedAssociation(dataDir: string): (ref: SessionRef, slots: StoredSlots) => Association;
  ```
- **Entering** (C62a as changed by contract change 7): once the session's slots are known, the bridge calls `ensureFor` (track, teams, AI driver ids only, compounds; M4 review note 2), `ratingsFor(gameVersion)` (unknown → newest, marked), builds the start association and the snapshot, reading no stored session, and writes the sidecar with `startAt` = the record index of the next record. From that record on `SchedulerInput.profiles` holds it; before it `view.profiles` is `notApplicable`. Replay and reprocess hand it over at `startAt` (C38).
- **A recording without a snapshot sidecar** (made before Plan 2): the snapshot enters at the record where its slots become known, as live; every key gets its declared default (C62a: a key missing from the snapshot → declared default), marked "not in this recording"; its start association = ids with human roles null (a correction is not a sidecar, so it never reaches a replay, C38; review C2). It is built in memory and **never written**: replays, rebuilds and checks write nothing beside a recording (C59).
- **M5 only resolves** (review C1): replays, rebuilds and checks never call `ensureFor` and never write the store; game-version staleness is M7's.
- **A late feed or a restart** (review C10): a feed joining later is handed the newest run snapshot at its first frame with slots known (C76); a continued recording (C59) reuses its sidecar's `start` and `startAt` and writes no new start snapshot.
- **Mid-session** (C62a: "profile edit or learning save while session runs → new snapshot"; design §14: new profiles and population values reach the session; review G3, I4): on every store notification (`onChange` gives only ids) M5 resolves every profile again (`resolvedAll`), fingerprints the values with `stale` normalised out, and only when that fingerprint differs from the snapshot in force appends a snapshot to the sidecar and commits `snapshotChosen` on every feed of the session through M6's `SessionFeeds` (C76). So `markStale` makes none; an edit, override or learning save of any profile, or a profile another session's `ensureFor` created, makes one.
- **Old priors and profiles sidecars** (design §14; 153 and 54 recordings): not decoded in Plan 2, such a recording replays with declared defaults; decoding where keys match is Plan 3's migration (review G8).
- **Basis associations** (contract change 8): when a basis session enters this run's basis (at start, or by the basis-chosen decision naming it), the bridge reads its final association (M6's `finalAssociation`) and appends it to the basis sidecar with the record index; the loader puts the recorded association into `StoredSession.association` (P0's builders already fill `startedAt`, `settings` and the slots' association); a replay reads the recorded association; a basis session without one keeps the association from its slots, human frames none.
- **The planning round** (C62d, contract change 9; review I2): when the round opens (its uiAction), `planning/runner.ts` reads each practice session's final association (`storedAssociation`) and resolves the current run snapshot with the qualifying's final association as its start; `ReplayJob` carries both (structured-cloneable); in the rebuild worker, which has no data dir, `basisOf` only puts the carried associations into `StoredSession.association`, and the replay hands the carried snapshot to the pipeline in place of the qualifying's `.snapshot.json`.
- **The AI drivers' rating default** (R70): `declaredValue` (delegated `profiles/defaults.ts`) computes each AI driver's `driver-pace.offset` default `ratingGuess · (ratings.pace − paceRef)` from the ratings file, source "ratings file"; it follows the file. Tests: "an AI driver's default is its rating × ratingGuess against paceRef"; "a changed ratings file changes the default, not a learned value".
- **The planning round's race-length setting** (contract change 10): the planning view's live state takes `RaceAssumptions.raceLength` in place of the qualifying's setting (`planning/replay.ts` `asOfEnded`). Test: "a planning round reads its race assumptions' race-length setting".
- **Ratings by game version:** one ratings file exists today, so `ratingsFor(gameVersion)` changes no value yet (review I14).
- [ ] **Test phase:** "the start snapshot enters once the slots are known, at the recorded record index, while frames flow; nothing waits" (Review focus 4); "replay hands it over at the same record index: the topic streams of live and replay are equal"; "a profile edit mid-session appends a snapshot and commits snapshotChosen on both feeds"; "a population value's change and a new profile made by another session's ensureFor make a snapshot; markStale makes none (review I4)"; "the snapshot holds values exactly as resolved"; "a recording without a snapshot sidecar replays with declared defaults from the record its slots are known, and no file is written beside it"; "a rebuild writes no file in the recording's folder"; "decode: missing key → declared default, unknown key ignored; committed sidecars of every past format decode"; "an unknown game version uses the newest ratings file and says so"; "ensureFor gets AI driver ids only"; "a replay or rebuild never writes the store"; "a late feed gets the newest snapshot"; "a restarted session reuses start and startAt"; "a basis session's association is recorded when it enters and a later correction does not change the replay"; "a basis session without a recorded association: from its slots, humans none"; "a stale flag does not change the snapshot's fingerprint"; "a planning round's practice laps count for the person its correction names" (contract change 9); "a correction made after the round opened does not change that round"; "the planning replay uses the current resolved snapshot with the qualifying's final association as its start, never the qualifying's .snapshot.json (C62d)"; "basisOf reads no file (review I2)"; "readStoredSlices' default association is the stored final association: the snapshot sidecar's start, else the slots with humans none; never recomputed by naming (C38; review I3)"; "stream-hash and moment capture read the snapshot sidecar (review I12)"; "a recording with an old priors sidecar replays with declared defaults"; "a fixture segment's topic stream hash equals the reference committed on integ at P1's merge, with and without a snapshot sidecar of declared defaults (no unit reads view.profiles yet; review I14)". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M6: roles and the association (worker, `apps/bridge/src/profiles/association/`)

**Scope:** `apps/bridge/src/profiles/association/` (new); `apps/bridge/src/profiles/store.ts` (`association.set|correct` leave `PLAN_2`); `apps/bridge/src/pipeline/feed-pipeline.ts` (passes seat and time into P0's `RecordedDecision`); delegated: `apps/bridge/src/cli/serve.ts` (routes `profiles.association.set|correct` through `SessionFeeds`), `apps/bridge/test/helpers/not-yet-bound.ts` (remove `profiles.association`); `readStoredSlices`' default association is M5's (review H2, I3); after M12; tests in `apps/bridge/test/profiles/association/`.

**Interfaces:**
```ts
/** C62c, contract change 7, R27: one naming of a person for a seat, from a decisions-sidecar entry or a correction file. */
export type SeatNaming = { seat: CarKey; profile: ProfileId | null; committedAt: string /* ISO time */; from: 'decision' | 'correction' };
export function seatNamings(dataDir: string, recordingsDir: string): SeatNaming[];   // every decisions sidecar's association entries + every correction file; a decision a flashback voided still counts (contract change 7 §3)
export function startAssociation(slots: StoredSlots & { aiSlots: readonly boolean[]; carKeys: readonly CarKey[] }, namings: readonly SeatNaming[]): Association;   // per human role: the newest naming for its seat made before this session started, else null
export function finalAssociation(start: Association, decisions: readonly DeepReadonly<DecisionRecord>[], correction: AssociationCorrection | null): Association;   // correction, else newest decision per role, else start (C62c)
export type AssociationCorrection = { session: SessionRef; roles: { role: ProfileRole; profile: ProfileId | null; seat: CarKey | null; committedAt: string }[] };
/** A stored session's start association (review I3): the run snapshot's start from its recording's snapshot sidecar, else from the slots with human roles none; never recomputed by naming (C38: a replay sees what the run saw). Pure: M5 reads the sidecar. */
export function storedStartAssociation(snapshots: DeepReadonly<RunSnapshots> | null, slots: StoredSlots): Association;
/** The one reader and writer of correction files (review J5): M5's storedAssociation and M13 use them. Written temp + rename. */
export function readCorrection(dataDir: string, ref: SessionRef): AssociationCorrection | null;
export function writeCorrection(dataDir: string, c: AssociationCorrection): void;
/** C76's session scope (review I9): `TeamFeeds` routes team-scoped decisions only. Every feed of a session (same session uid) gets a session-scoped decision; a feed joining later is handed the newest per key (per role: association; the run snapshot) when it joins, at its first frame with slots known. M5 reuses it for snapshotChosen. */
export class SessionFeeds { join(feed: FeedId, session: SessionUid, commit: (d: SessionDecision) => void): () => void; commit(session: SessionUid, d: SessionDecision): void }
export type SessionDecision = Extract<GivenDecision, { kind: 'association' | 'snapshotChosen' }>;
```
- **Corrections are user data** (C62c), so never in SQLite (C60): `PITWALL_DATA_DIR/profiles/associations/<sessionUid>_<weekendId>.json`, written temp + rename; never a fact (C24); a correction marks values learned from that session stale (math §9.3).
- "Track null rejected" lives in the bridge's routing (`profiles/association/`), never in `decode.ts`, which is in the rules version's walk (review H2).
- `profiles.association.set { feedId, role, profile }` → an `association` decision on every feed of that feed's session (C76), the sidecar entry with seat and time; `decodeGivenDecision` decodes it; a late feed gets the newest per role at its first frame with slots known. Publishes `profiles.association`. Today's seat links migrate through M13's command.
- [ ] **Test phase:** "start association: the newest earlier naming for the seat, decision or correction, by commit time"; "an empty restart in between does not reset it"; "a naming on a seat that never had human frames counts"; "a voided decision still counts as a naming"; "no naming: null, unassigned 1"; "set on one feed commits on both, a late feed gets it"; "track null rejected"; "a correction is a file, changes the final association, never the log or the database, and marks learned values stale"; "final: correction over decisions over start"; "decodeGivenDecision decodes association; old sidecar entries without seat decode"; "storedStartAssociation takes the snapshot sidecar's start, else the slots with humans none, and never reads a naming"; "SessionFeeds: a decision reaches every feed of its session and no feed of another session; a late feed gets the newest per key". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M13: the seat-link migration (worker, `apps/bridge/src/profiles/migrate/`; after M6 and M5, whose `storedAssociation` its last test reads; review J5)

The user moved it into Plan 2 (2026-11-23, review of revision 9). Plan 2 runs it on the check copy only (S1); Plan 3 runs the same command on the user's data dir.

**Scope:** `apps/bridge/src/profiles/migrate/` (new), `apps/bridge/src/cli/commands/migrate.ts` (new); delegated: `apps/bridge/src/cli/pitwall.ts` (`COMMANDS`, `:50-65`) and `apps/bridge/src/cli/usage.ts` (review J4); tests `apps/bridge/test/profiles/migrate/`, `apps/bridge/test/cli/`.

**Interfaces:**
- Consumes: today's `drivers/*.json` (`DriverPerson`: `links`, `excluded`), M4's store (`profiles.person.create`, per-profile exclusions), M6's `readCorrection` and `writeCorrection`, M12's `bridgeHolds`, M1's `roleFramesOf` over the stored projection.
- Produces:
  ```ts
  export type SeatLinkMigration = { persons: { from: PersonId; profile: ProfileId; created: boolean }[]; corrections: { session: SessionRef; seat: CarKey; profile: ProfileId; committedAt: string }[]; exclusions: { profile: ProfileId; session: SessionRef }[] };
  /** Pure. Throws naming the seat and both persons when two persons link to one seat. */
  export function planSeatLinks(persons: readonly DriverPerson[], sessions: readonly { ref: SessionRef; startedAt: string; humanSeats: readonly CarKey[] }[], existing: { persons: Record<PersonId, ProfileId>; corrected: ReadonlySet<string /* session/role */> }): SeatLinkMigration;
  export function applySeatLinks(dataDir: string, m: SeatLinkMigration): void;
  ```
- `pitwall migrate seat-links --data-dir <path> [--apply]` (review J1): without `--apply` it prints the plan and writes nothing; `--data-dir` is required, never `PITWALL_DATA_DIR` or the default data dir (`storage/data-dir.ts:8`); in Plan 2 it refuses any data dir without S1's `check-data.marker` (the user's main-branch bridge takes no `bridge.lock`, so `bridgeHolds` cannot protect the real data dir); Plan 3 lifts the marker rule for its real run. With `--apply`:
  - creates one person profile per person of `drivers/*.json`, with its display name; the old id → profile id map is kept in `profiles/migrations/seat-links.json`;
  - for every stored session and every seat a link names that has human-driven frames in it (C17's car-driver spans), one correction naming that person, `committedAt` = the session's start; an existing correction of that role is kept (C62c: the user's own correction wins);
  - carries each person's `excluded` sessions over as that profile's per-profile exclusions (C62a);
  - refuses, writing nothing, when two persons link to one seat (naming both), or beside a running bridge (`bridgeHolds`, naming the lock);
  - a second run changes nothing; `drivers/` is never changed (today's model reads it until Plan 3).
- [ ] **Test phase** (temporary data dirs): "one profile per person"; "a linked seat's human frames get a correction committed at the session's start"; "a linked seat driven only by the AI gets none"; "two persons on one seat: refused, nothing written"; "excluded sessions become per-profile exclusions"; "an existing correction is kept"; "a second run changes nothing"; "beside a bridge it refuses"; "without --apply it prints the plan and writes nothing"; "without --data-dir it refuses"; "it refuses the default data dir"; "it refuses a data dir without check-data.marker"; "drivers/ is unchanged"; "after the migration the final association names the person: readStoredSlices puts their laps on their role". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M9: the garage panel (worker, `PITWALL_WORKER_UNIT=garage`)

- **Interfaces:** the `profiles.*` topics and actions (handoff §2 F1, P0 step 6); the approved mockups `docs/design/race-model/` (round 1 answers Q1–Q5 = A; `learning-run.html` for the `learn` tab, `learning-preview.html` as its per-profile drill-down); tabs `profiles`, `learn`, `session`, `stored`; `presentation.ts` (C66), `text.ts`, `gallery.ts`, declared actions (C74).
- It computes nothing (C65): spreads as stored (`own`, `total`), Δσ from the topic, sensitivities per `ValueRef`.
- [ ] **Test phase:** presentation completeness; each tab's gallery case at both sizes; source → emphasis role (declared amber, C68); the learn tab sends `profiles.learn.preview { sessions, hyper }` and `profiles.learn.save`; its filters (new, moved ≥ 0.5σ, all) are window-local (C73); the session tab's switch sends `profiles.association.set` with the feed id; the bridge's rejection shown. FAIL; commit.
- [ ] **Implement phase:** PASS; screenshots within the budget; commit.

### Task U1: the plan board's race-length input (worker, `PITWALL_WORKER_UNIT=plan-board`; after P0 and P1)

Contract change 10: the race assumptions hold the race-length setting. The plan board (`apps/ui/src/widgets/plan-board/PlanBoard.svelte`) gains its input; it computes nothing (C65).
- [ ] **Test phase:** "the race assumptions input offers the six race-length settings and sends the chosen one in `RaceAssumptions.raceLength`"; "the bridge's rejection is shown (C73)"; the gallery case carries the setting. FAIL; commit.
- [ ] **Implement phase:** PASS; screenshots within the budget; commit.

---

## Wave 1: the estimators E1–E18 without E6 (after P0, P1, L1 and M8; in parallel; merges in chain order; E6 `rating-slope` is dropped, R60)

### Every estimator task

- **Owner and scope:** `PITWALL_WORKER_UNIT=<unit>` (its `packages/analysis/src/<unit>/`, tests, feature `apps/bridge/src/features/<unit>/`).
- **Files:** create `packages/analysis/src/<unit>/estimators.ts` (`<UNIT>_ESTIMATORS`); modify `<unit>/refined.ts` (F8's skeleton → M8's `unitRefinedCalculator`), `<unit>/index.ts`, `<unit>/config.ts` where it uses `fieldWindowMs`, and `register.ts` (`estimators`; per estimator M8's `roundCalculator` and `refinedCalculator` with the row's live tags; the unit calculator); tests `packages/analysis/test/<unit>/{estimators,refined}.test.ts`.
- **Each estimator:**
  - `entries` as P0's catalogue; `isolatedBy` the row's measurement; `reads` and `levelReads` the row's; `parents` exactly entry-keys §3;
  - `kind`: `quick` for raw-value statistics, `incremental` only for fixed-size ones (design §8); `version: 1`;
  - `measure` uses no read value (C31); `observe` and `estimate` apply them;
  - a kind-1 entry learns each profile's round and session τ inside `estimate` through `profileTaus`, toward its population's (M2b, the run's ν; R61), except `session-levels.base`, whose session τ E5 learns and round τ E8, each track's toward the global one (design §8, math §3); kinds 2 and 3 learn none;
  - a profile's value is pulled toward its parent through `tShrink` (Student-t between profiles, R65; math §4.3);
  - slick values count only `dryLap` laps (L1); inter and wet values none, in learning or in a run (`isDeferred`, R31, R57); pit values only the stop classes the row names (L1; realism-hidden damage routine, R52; `unclassified` never, review I7);
  - a driver role's level is observed against `fieldReference` (R42, R46: the other cars' full residuals, outside warm-up windows, AI-driven laps only in learning's AI stage; cars without learned values left out, R49), never against `E`; nothing else uses `fieldReference` (E4 and E9 do not: review F1, F5);
  - an `isPerRaceLength` entry needs nothing of its own: M7a learns it per setting and M8 reads it per setting (R68, R69);
  - a kind-1 entry's level runs on its `levelUnit` through M8's `levelScale`; `observe` reports in the entry's unit (review F2);
  - its observation subtracts every learned value the lap formula holds for that lap, declaring those beyond `reads` in `subtracts` (R44); `E` and the driver levels learn from push sessions only (R44);
  - a kind-1 entry of the robust or logistic family learns its value and τs per session through `perSessionPooled` (design §6; review B3);
  - a driver estimator keeps AI and human statistics apart and solves persons after AI profiles, with those fixed;
  - equal-car sessions contribute nothing to car, `T` or level entries (design §4).
- **AI drivers and persons alike** (R60): a driver estimator measures an AI driver and a person the same way; they differ only in parents and declared defaults, the difficulty term (AI frames), the stage they are learned in (the cut) and the half-life of their age weights.
- **Start:** the test phase starts after M8 and L1 are merged (it uses their `checkEstimator` properties and helpers; review D2); E3–E10's implement phases also wait for S2.
- [ ] **Test phase:** `checkEstimator(e, { gen, simulate, noData, values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, rating? })` for every estimator of the unit, M8's `observe` properties included, `simulate` planting the row's "recover" values; the row's own tests; "with no basis and no live data the refined value is the learned value widened by its levels (kind 1) or unchanged (kinds 2, 3)"; "refined = from scratch after a rewind"; the budgets. FAIL; commit `test(analysis): <unit> estimators (race model E<n>)`.
- [ ] **Implement phase:** PASS; commit `feat(analysis): <unit> estimators and refined values (race model E<n>)`.
- **Data check:** batched (How this plan runs, point 6), with a slice per race-length setting (R50); a from-neutral value outside `expected` ± 2 spreads is a review finding, ruled by the supervisor (estimator or expected value). The first batch also runs `--track <the track with most sessions>` and records peak memory (Q3 B).
- **Merge order:** after every estimator in its reads. Two tasks on one unit run one after the other (C80): E8 after E5 (`session-levels`), E9 after E11 (`driver-pace`).

### The estimator table

Families: M2/M2b's `normal`, `rate` (with `rateLevel`), `linear` (`linearTau` where it learns τs), `pooled`, `robust`. Kind per math §3.2. "Recover" = values `simulate` plants; expected values: entry-keys §2.

| Task | Unit | Estimator id → entries (kind) | Family | Isolating measurement (`isolatedBy`) | Reads (`levelReads`) | Live tags | Own tests |
|---|---|---|---|---|---|---|---|
| E1 | `pit-stop` | `stop-time` → `.stopMs` (1, driver role); `stop-noise` → `.noiseMs` (1, driver role); `repair` → `.repairMs` (1, driver role); `release-gap` → `.releaseGapMs` (1, driver role) (R62) | robust per session + `perSessionPooled`; per session + `perSessionPooled`; robust per session + `perSessionPooled`; the same | the game's stationary time, routine stops only (realism-hidden damage routine, R52); the spread of a session's routine stops around their own robust centre; a repair stop's stationary time minus the driver's stop time; a double stack where the second car arrived before the first left: (second's box exit − its stop time) − first's box exit (math §2.4's wait, solved for the gap) | –; `stop-time`; `stop-time`; `stop-time` | `pitStops`, `spans:car-activity-race` | recover AI 3320, human 2500 ms; "two 116 s outliers among 16.5 s stops move the centre < 0.1 s"; "a penalty-served stop, a repair and a double stack's second car never enter stopMs"; "a person's stops never move an AI value"; "a repair stop teaches repairMs"; "a session with one repair keeps repairMs's τs at the population's (R62)" |
| E2 | `pit-loss` | `lane-loss-green\|vsc\|sc` → `.laneMs.<c>` (1, field); `in-lap-share` → `.inLapShare` (1, field, R62) | robust per session (the stopping driver's σ_stop sets the cutoff, R71: a secant sensitivity) + `perSessionPooled`; normal per session + `perSessionPooled` | F7's `stretchLosses` over **routine stops only** (R41, R41a), per M3's `stopCondition`; the stretch's share before the timing line | `pit-stop.stop-time`, `pit-stop.stop-noise`; `lane-loss-*` | `pitStops`, `miniSectors` | "2.1 s SC on the in-lap counts as SC"; "drive-throughs and stop-gos never enter"; "the first stop moves a ±4 s default to within 10 % of what it shows (R35)"; held-out by role (§7a); today: `pit-loss` as-of on the same stops |
| E3 | `tyre-pace` | `fresh-offset` → `.freshOffset` (3); `loss-per-pct` → `.lossPerPct` (3) | normal; linear | the game's `lapDeltaTime` on new sets against C3; against a compound's new set by wear % (no lap rule applies, R23) | – | `laps` | "C3 stays 0 exactly"; "inter and wet have no slick parent"; "no level, never refined". **Implements after S2.** |
| E4 | `track-evolution` | `fuel-evolution` → `.fuelEffect` (2), `.evolution` (1, field) (block) | linear + `linearTau` | a session's dry clean laps outside warm-up windows (`warmupWindow`) against session progress (R48) and fuel, as **within-car contrasts**: each car's laps against its own session mean, so car and driver offsets cancel (design §8's "differenced against the field"; never `fieldReference`, which cancels evolution in its race-clock window; review F5), `statePartMs`'s tyre terms subtracted | `tyre-pace.*` | `laps` | "fuel and evolution with their covariance"; "one level on the evolution term (R36)". **Implements after S2.** |
| E5 | `session-levels` | `tau-session` → `.base.tauSession` (3; each track's, toward the global one, R61) | pooled (t) + `profileTaus` | the field level's spread between push sessions of one round: one per kind per round (most laps; no minimum of drivers, R64), pairs at different difficulties skipped (design §8) | `track-evolution.fuel-evolution` | – | "two sessions of one kind: only the one with most laps"; "different difficulties: skipped" |
| E7 | `car-pace` | `offset` → `.offset` (2) (block over every car, `car-sum-0`) | linear | each team's AI laps in push sessions only (R58) against the field reference (R42; the other teams' car values at their prior, R49), minus each of its AI drivers' declared default `β_guess · (rating.pace − r_ref)`, a fixed number (R60) | `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "mean over car:0…9 stays 0; My Team (41) learns without moving it (Review focus 3)"; "equal-car sessions contribute nothing"; "races never teach the car offset (R58)"; "the AI drivers' declared defaults are subtracted as fixed numbers, never learned (R60)"; "no level, never refined" |
| E11 | `driver-pace` | `offset` → `.offset` (1, driver role) | pooled (t, two τs) | every driver alike (R60): its residual against the field reference (R42, R46; the other drivers' offsets at their prior, R49) minus its car's offset, push sessions only, laps outside warm-up windows; AI drivers in the AI stage (the reference holds AI-driven laps only), persons after the whole AI stage with every AI-stage value fixed, `δ_diff` included (the cut, R44); parent: an AI driver's declared default `driver-pace.ratingGuess · (ratings.pace − r_ref)`, a person's driver defaults' value; `subtracts`: race mode, the difficulty terms | `car-pace.offset`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "a handover's human laps never move the AI value"; "a person's bad day beside an AI teammate moves no AI value"; "a teammate's slow day does not move the other car's session value (R17)"; "a lap from the first rain on teaches nothing (Review focus 5)"; "races never teach the offset"; "a person with 2 sessions keeps a wide spread"; "an AI driver missing from the ratings file sits at the AI population mean with the widened τ (design §2)"; "an AI driver's learned pace moves away from its rating default with its own push laps; ratingGuess never moves (R60)"; "an AI driver and a person with the same laps against the same car get the same value from the same parent (R60)" |
| E8 | `session-levels` | `levels` → `.base` (1, field), `.base.tauRound` (3), `.difficultySlope` (2) (block) | linear + `linearTau` over rounds, τ_S fixed (E5's, passed as a number; review F6), **in two steps** (R51, R53) | the rounds' field levels from **push sessions only** (R44), laps outside warm-up windows, every offset fixed; step 1: `δ_diff` and τ_W together (each track's τ_W toward the global one, R61), age-weighted by frame kind, AI laps only (R54), from one track's rounds at different lobby difficulties (`T` cancels, `W` integrated out with that τ_W; design §8, math §5.4), their joint covariance the block's; step 2: `T` per track, unweighted, with `δ_diff` and τ_W fixed, carrying secant sensitivities to them (math §8.1); the block holds no `T`–`δ_diff` covariance, so `chainCovariance` counts the link once (review I6); E8's statistic carries step 1's sums (age-weighted by its `discount`) beside step 2's (unweighted); step 2 calls `linearTau` with τ_S and τ_W as numbers (review J7); in a run `E` subtracts race mode and the difficulty terms (`subtracts`) | `session-levels.tau-session`, `car-pace.offset`, `driver-pace.offset`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | recover slope −0.0008; "one difficulty only: difficultySlope is its parent ± spread, flagged noData (R63)"; "a track whose rounds share one difficulty adds nothing to δ_diff, its rounds still feed its τ_W; a track with a single round adds nothing to either (R51, R53; review K8)"; "T is unweighted, δ_diff and τ_W age-weighted (R51, R53)"; "human laps never move δ_diff (R54)"; "T's total counts δ_diff's spread once (review I6)"; "discount weights step 1's sums and leaves step 2's unchanged (review J7)"; "E is observed from laps outside warm-up windows with every car's learned values fixed (R40)" |
| E9 | `driver-pace` | `difficulty-slope` → `.difficultySlope` (2); `race-mode` → `.raceMode` (2) | pooled | the trend of a driver's round levels against difficulty across rounds; race mode: a round's race laps outside warm-up windows against the round's **absolute** push prediction (every learned value plus the round levels `W` and `u_d,w` given the round's push sessions: M8's `RoundOutput.round` of `session-levels.levels` and `driver-pace.offset`, never a `bySession` entry, which is one push session's own value; review I5), never against `fieldReference`, which would learn only `m_d − mean(m)` (review F1); each driver's race observation independent, the race's shared `E_race` ignored (R55) | `session-levels.levels`, `driver-pace.offset`; + `difficulty-slope` (`levelReads`: `driver-pace.offset`, whose round levels it trends, review C9, and `session-levels.levels`, review F1) | `laps` | "one difficulty: the global slope ± τ"; "race mode only from rounds with both"; "recover a planted population race mode of +2 %" (review F1); "race mode reads the round level, not a push session's own value (review I5)"; "no level, never refined" |
| E10 | `tyre-warmup` | `lap-1`, `lap-2` → `.lap1`, `.lap2` (1, field, per compound) | pooled (t, two τs) | a set's first two laps against the driver's later laps on it; after a stop only the out-lap from the first mini-sector boundary after pit exit (design §8) | every pace estimator above, `driver-pace.race-mode` (`levelReads`: `session-levels.levels`) | `laps`, `miniSectors` | "the out-lap part inside the stretch never enters"; "laps 1–2 read E's session value"; held-out by role (§7a) |
| E12 | `wear-factors` | `tyre` → `.tyre` (2); `track-correction` → `.trackCorrection` (2); `track-correction-<id>` × 7 (16–22; 7 and 8 deferred, R31) → `.trackCorrection.<id>` (1, field); `driver` → `.driver` (1, driver role) | linear in logs; pooled in logs (t) | the AI field's wear (mean of four corners, telemetry) against 70/usableLife over every track; the field on one track against the tyre factor; per compound; the driver against the leave-one-out field, same session and compound (R36: from wear data, never from the lap-time slope) | –; `tyre`; `track-correction`; `tyre` + corrections | `laps` | "mean of four corners only"; recover 0.64; "AI parent ai-wear-1"; "a session's field-wide wear swing goes to the compound's field level, not to every driver's"; "a person's wear moves no AI value" |
| E13 | `wear-terms` | `neutralised-sc\|vsc` → `.neutralised.<c>` (1, field, R62) | linear in logs per session + `perSessionPooled` | wear on SC and VSC laps against the green prediction | `wear-factors.*` | `laps` | "< 2 s neutralised is green"; drying and heat stay deferred (R31) |
| E14 | `fuel` | `base` → `.base` (1, field); `sc-burn`, `vsc-burn` → `.sc`, `.vsc` (1, field, R62); `burn-factor` → `.burnFactor` (1, driver role) | normal in logs (t), its τs through `perSessionPooled` (review J8); normal per session + `perSessionPooled`; pooled in logs (t) | field burn on green laps; on neutralised laps; the driver against the leave-one-out field | –; `base`; `base` | `laps` | "the formation lap burns nothing"; "hidden fuel is skipped" |
| E15 | `race-hazard` | `sc`, `vsc` → `.sc`, `.vsc` (1, field, R43); `sc-duration`, `vsc-duration` → `.scLaps`, `.vscLaps` (1, field, R62) | rate (`rateLevel`); robust per session + `perSessionPooled` | SC and VSC periods over race laps; their durations | – | `laps` | "a VSC turning into an SC counts one of each"; "an overdispersed track gets a wider session level" |
| E16 | `incident-rates` | `retirement`, `big-mistake` → `.retirement`, `.bigMistake` (1, driver role, R43); `big-mistake-size` → `.bigMistakeSize` (1, driver role) | rate (`rateLevel`); robust per session + `perSessionPooled` | retirements over laps driven; F6's losses over 5 s or classified events over laps; their sizes | – | `laps` | `measure` = summary of F6's fold over the slice; live through `liveFrom` `mistakes`; "a retired span opening after the finish is no retirement" |
| E17 | `race-interaction` | `pass-difficulty` → `.passDifficulty` (1, field); `racecraft` → `.racecraft` (1, driver role) | logistic per session (quick) + `perSessionPooled`; pooled (t) | the field's passes per braking zone against the pace delta; the driver against the field | –; `pass-difficulty` | `laps` | "AI racecraft parent ai-racecraft-0" |
| E18 | `imperfection` | `distribution` → `.scale` (1, driver role), `.shape` (1, driver role, R62) (block) | robust over raw losses per session + `perSessionPooled` (the scale's and the shape's levels) | per mini-sector losses against the driver's own reference (F6) | the pace chain (design §8's "pace"): `driver-pace.offset` and its reads (review F8) | `miniSectors` | live through `liveFrom` `mistakes`; "no negative losses"; "neutralised and traffic losses never enter" |

Chain and merge order (each after its reads): E1 → E2; S2 → E3 → E4 → E5 → E7 → E11 → E8 → E9 → E10; E12 → E13; E14; E15; E16, E18 (after F6, merged); E17. Not in Plan 2 (R31): E19 (wet slope, κ), E20 (wetting, drying) and E13's drying and heat terms; their entries are `'deferred'`.

---

## Wave 1: the consumers (after P0, P1 and L1; in parallel)

### Every consumer task

- **Owner:** `PITWALL_WORKER_UNIT=<unit>`.
- **Files:** `packages/analysis/src/<unit>/from-profiles.ts`; test `packages/analysis/test/<unit>/from-profiles.test.ts`.
- **What it builds:** pure functions on refined values (the `live` values of `refined:*` outputs, through the unit aggregates `<unit>-refined`). The unit does not call them yet; Plan 3 switches each.
- **Rules:** values per role only through `profileFor` (C39, C43); **every refined value already carries its levels: no consumer adds a level term of its own**; today's output type is kept only where it holds the model's quantity, otherwise the row names P0's new type, never a reinterpreted field.
- [ ] **Test phase:** the row's tests on fixture refined outputs (C84). FAIL; commit. **Implement:** PASS; commit.

| Task | Unit(s) | New path | Reads | Tests; what Plan 3 deletes |
|---|---|---|---|---|
| C1 | `lap-model` | `lapValuesOf(view, car, role): Known<LapValues>` from the refined outputs; `lapTimeOnProfiles(view, car, role, s: LapState): Known<Ms>` = L1's `lapFormulaMs`; `outLapRemainderMs(v, set, stretchEndFraction)` (warm-up and fresh offset outside the stretch, for C2) | `session-levels`, `car-pace`, `driver-pace`, `tyre-pace`, `tyre-warmup`, `track-evolution` | "equals lapFormulaMs on the refined values"; "no level term of its own"; "warm-up on laps 1, 2, after a stop only outside the stretch"; "unknown → unknown"; deletes `weekend-pace` and `lapModelParams`' constants |
| C2 | **new unit `stop-cost`** (calculator `stop-cost`, output `StopCosts`; its feature `apps/bridge/src/features/stop-cost/register.ts` registers the calculator, no topic, C42; delegated: its root export in `packages/analysis/src/index.ts`, review H6); implements after C1 (review D5) | per car and condition: lane loss + the car's driver role's stationary time (`profileFor` at the frame) + the double-stack wait `max(0, first car's box exit + releaseGap − this car's box arrival)` when the team's other car is in the box (math §2.4); `stopCostOverLaps(c: StopCost, lap: LapValues, oldSet, newSet, wait: Ms): Known<{ inLapMs; outLapMs; totalMs }>`, the tyre part from C1 only; repair time only for a stop whose policy says repair, which none does in Plan 2 (R41b) | `pit-loss`, `pit-stop`, C1's lap path | "a human and an AI car in one session get 2.5 s and 3.3 s stationary from their roles"; "a double stack adds the wait, a lone stop none"; "no forecast stop carries repairMs"; "SC stops use the SC lane loss"; deletes (with E2 and E10, research 26 §7c) `pit-loss`'s blend and as-of, rejoin's `stopCostOfLoss(…, human)`, every reader of `PitLosses.lossMs` |
| C3 | `tyre-model` (+ delegated reads in `degradation`, `tyre-wear`, `stint-analysis`) | `wearRateFromProfiles(view, car, compound): Known<{ ratePct; sd }>` = 70/usableLife × tyre factor × track correction (per compound) × driver factor × neutralised term, in logs (math §2.2); no wetness terms (R31) | `wear-factors`, `wear-terms` | "an AI driver without data wears at the field rate × corrections"; "mean of four corners"; deletes `profileK`, `humanWearFactor`/`aiWearFactor`, the 3-lap/5 % switch |
| C4 | `race-hazard` | `raceHazardFromProfiles(view): RaceHazard`: per-lap SC and VSC chances from the refined rates, the track file's lap-1 and by-fraction shape normalised to them, durations from `scLaps`/`vscLaps` | `race-hazard` | "same type"; "no track file → unknown"; deletes the rates' use of the file's absolute numbers |
| C5 | `race-interaction` | `passCurveFromProfiles(view, pair): PassCurve`: level from `passDifficulty` and both drivers' racecraft, slope as fitted | `race-interaction` | "same type"; deletes `shrinkEpisodes` (20 pseudo-episodes) |
| C6 | `driver-noise` | `imperfectionFromProfiles(view, car): Known<CarImperfection>` | `imperfection`, `incident-rates` | "never negative"; "big events and retirements per driver"; deletes (Plan 3) `CarNoise.sigmaMs`, `rho`, the small-mistake fields, the 8-lap shrink |

---

## Wave 2

### Task M7: learning in the bridge (worker, `apps/bridge/src/profiles/learn/`; after M7a and M6)

**Scope:** `apps/bridge/src/profiles/learn/{service,preview,worker}.ts`; `apps/bridge/src/profiles/store.ts` (`learn.preview|save` leave `PLAN_2`; `saveRun`; stored-session lookup for refs, M4 Q5; staleness); `apps/bridge/src/cli/commands/profiles.ts` (`learn`); delegated: `apps/bridge/src/cli/serve.ts` (publish `profiles.preview`), `apps/bridge/src/storage/{rebuild-service,rebuild-service-types}.ts` (`onRebuilt(listener: (session: SessionKey) => void)`: today the service has no completion event, `rebuild-service-types.ts:19`; review H4; after M5's `ReplayJob` edit to the same file); tests in `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Produces: `learn(req: { sessions: SessionRef[]; hyper: LearnHyper }): Promise<ProfilesPreviewRun>` in a worker thread (C58, design §9), publishing `progress` while it runs. Chosen sessions that are stale are handed to the bridge's one rebuild service and read once current (`readStoredSlices` with `stale: { wait }`; C61; review B4). `ProfileStore.saveRun(preview: string): void` saves every profile of the run all or none (R33, R37), by a roll-forward journal (review C6, G4; one directory rename fails with ENOTEMPTY and would drop `associations/`, persons and overrides written meanwhile):
  1. stage the run's profile files in `profiles/.run-<fingerprint>/`;
  2. write `profiles/.commit-<fingerprint>.json` listing them, fsync;
  3. rename file by file into `profiles/`;
  4. delete the journal and the staging folder.
  At bridge start a present journal is finished; a staging folder without one is discarded. Only the run's profile files are touched. Refused when the preview is stale (a store change since).
- **The preview** (R37): each session's own value per profile = `observe(measure(session))`, against `runChain`'s result; the summary per profile: entries that move, the largest move in units of its old total spread (Δσ), `fresh` (data in sessions new since the last run), `stale`.
- **Save:** writes P0's provenance; records the run's hyper and game version.
- **Staleness** (math §9.3, R22, R25a), computed only at a learn or preview and when a session's rebuild completes (`onRebuilt`), for current sessions only (never by re-measuring at bridge start; review C11), measured in the learning worker, never on the thread that applies frames (C58; review I14): flagged, never recomputed, when a session's statistics fingerprint changed (a rules-version rebuild that changes nothing flags nothing), a used value's fingerprint changed, the estimator version changed, a session was excluded or its association corrected, the game version differs from the newest stored session's, or the hyperparameters differ from the newest run's.
- [ ] **Test phase** (temporary data dir; synthetic stored sessions through the storage writer): "learn then save writes provenance with statistics fingerprints, used values and hyper for every profile"; "one save saves all profiles or none"; "a rebuild that changes no statistic flags nothing; one that changes a session's statistic flags exactly the values resting on it"; "an open round's session is skipped: openRound"; "two feeds learn once"; "a stale preview's save is refused"; "a correction flags the session's values"; "a learn after one more race measures only its sessions"; "a stale chosen session is rebuilt first, then learned from"; "a crash after the journal is written: the next start finishes the save"; "a crash before it: the previous values stay in force and the staging is discarded"; "a person or an association written during a save survives it"; "onRebuilt flags the values resting on the rebuilt session". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.
- [ ] **Supervisor, at the ready marker** (the whole estimator chain merged; review G6, I10): `pnpm pitwall profiles learn --from-neutral --json <ledger>/learn-all.json` on the check data (stores nothing elsewhere); duration and peak memory against the 10 min target; learned against expected in the report.

### Task M10: score with given profiles (worker, `apps/bridge/src/cli/commands/score.ts`; test any time, implement after M5 and M7)

- CLI `pitwall score <file> [--profiles <snapshots.json>] [--defaults <estimatorId>[,…]] [--leave-out-learn]` (C47's diagnostic rule: stores, publishes and writes nothing; beside a bridge it rebuilds nothing, M12):
  - `--profiles` replaces the snapshot sidecar, entering at this recording's start record (where its slots become known, as M5 enters a snapshot), never at the file's `startAt` (review G5);
  - `--defaults` sets the named estimators' entries back to declared defaults;
  - `--leave-out-learn` runs M7a's chain over every session of every other complete round (practice and qualifying included: `E` and the driver levels learn from push sessions only, R44; review G5), then scores with that snapshot (design §16).
  The session's final association applies, over the file's start association (design §16).
- [ ] **Test phase:** "--profiles replaces the sidecar and writes no file"; "--defaults only the named"; "--leave-out-learn never learns from the own round, and learns from the other rounds' practice and qualifying"; "--profiles enters at this recording's start record; the final association wins"; "no flags: today's output". FAIL; commit. **Implement:** PASS; commit.

### Task X1: the closure check (worker; after C1, C2, M7a and M7)

**Scope:** `packages/analysis/src/shared/closure/`, tests `packages/analysis/test/shared/closure/`; `apps/bridge/src/cli/commands/profiles.ts` (`closure`; after M7, which edits it first; review H6); delegated: `packages/analysis/src/index.ts` (export).

- `packages/analysis/src/shared/closure/`: `WindowKind = 'stop' | 'stintStart' | 'stint' | 'neutralised' | 'start'`; `windowsOf(projection): Window[]` (a stop's in- and out-lap; a stint's first 3 laps; a stint's later laps; an SC or VSC phase; race laps 1–2); `closure(slice, values: (car, role) => Known<LapValues>, stop: (car, condition) => Known<StopCost>, windows): ClosureRow[]`, `ClosureRow = { window; car; residualMs; fieldResidualMs; entries: EntryKey[] }`: what happened minus the model's terms (C1's lap formula, C2's stop cost), also against the field's same laps; `entries` from a fixed table per window kind.
- The `stint` windows test item 23 a second time, on the learned model (math §3.2 "Wear within a stint").
- CLI `pitwall profiles closure [--track id] [--json out]`: values learned by M7a's chain on the other rounds (leave-round-out), per window kind and track, and per race-length setting pooled across tracks (R50, R56), mean residual ± SE; stores nothing; beside a bridge it rebuilds nothing.
- [ ] **Test phase:** "the warm-up term left out shows in stintStart and stop windows only"; "a lane loss counted twice shows in stop"; "a wrong loss per % shows as a slope in stint windows"; "neutralised laps are their own window"; "a perfect model gives residuals within noise"; "rows split by race-length setting". FAIL; commit. **Implement:** PASS; commit. **Supervisor:** one run on the check data at the ready marker (review G6, I10), in the run log.

### Task C7: the two-layer Monte Carlo draw (worker; after C1, C3, C6, M2b and M8)

**Scope:** `packages/analysis/src/shared/chained-draw/`, `packages/analysis/src/race-forecast/` (`draws.ts`, `field.ts`; review D5), tests in `packages/analysis/test/shared/chained-draw/`.

**Interfaces** (math §12, R39, R45):
- `chainedInput(view): Known<{ values: ChainedValue[]; levels: LevelDraw[] }>`: `values` = the snapshot's learned values of the profiles the roles name **and every population value any of them reads** (`δ_diff`, `driver-pace.ratingGuess`; review C8, R60), in chain order, with `own`, `sensitivities` and block covariances; each term's members as `termMembers` names them (R45; the whole read closure, review F7); `levels` = M8's `LevelDraw` per kind-1 value.
- `drawRace(input, rng): Float64Array`, the race's value per `ValueRef`:
  1. **learned values:** `draw_i = v̂_i + Σ_j s_ij · (draw_j − v̂_j) + σ_own,i · z_i` in chain order (`z` Student-t with its df, normal for df 0); a block jointly (Cholesky of its covariance);
  2. **levels:** each kind-1 level from its posterior given the drawn values: prior `0 ±` its own round and session τ (Student-t with its ν), never the total; its observations shifted by their sensitivities to the drawn values and to earlier levels' draws; count levels through `rateLevel`.
  One seeded sub-stream per race index (`race-forecast/draws.ts`, new `PURPOSE.profiles`).
- `race-forecast/field.ts` `createField`: with `start.profileDraws`, each car's pace, wear and imperfection come from the draw through C1, C3 and C6; without it (every run in Plan 2) today's draws are unchanged. The DP uses point values.
- [ ] **Test phase:** "the draws' covariance equals chainCovariance over both layers (5 % over 20 000 draws)"; "only σ_own enters layer 1: a later value's spread is not counted twice"; "integrated over layer 1, a term's session value has R35's start and update (5 %)"; "a high δ_diff draw moves the values computed from it by s_ij"; "Σ C_c = 0 holds in every draw (1e-9)"; "a δ_diff drawn high widens every AI driver's term: population values are drawn"; "Student-t tails for df 3"; "same seed and index: same draws; another index: independent"; "without profileDraws: today's output (determinism hash)"; budget ≤ 0.3 ms per race for 200 values. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Handoff tasks (supervisor)

### Task H3: the handoff for Plan 3's writer (at the ready marker)

- [ ] `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-3.md` with Plan 1's H1 sections: merges, interfaces as built, rulings, open questions, what is still running; the check reports (held-out per estimator plain and from-neutral, by role and by race-length setting, closure, learn-all, S2 with its race-length slices, peak memory; E7's car values carry R49's accepted 1/19 leave-one-out bias, a systematic car scale of about +5 %, which the held-out car rows are read against, review I14); Plan 3's switch order (pace + lap model; stop cost with tyres: E2, E10, C2 together, research 26 §7c; fuel; hazards, interaction, imperfection; the Monte Carlo), each switch guarded by `pitwall score` and deleting what its consumer row names; Plan 3's migrations (M13's `pitwall migrate seat-links` on the user's data dir; calibration sets and driver profiles into profiles, old priors and profiles sidecars decoded where keys match, design §14; review G8).
- [ ] `progress.json` ready marker; republish; commit on main; tell the user; memory updated.

### Task H4: close Plan 2 (after the last merge)

- [ ] Supervisor test (minor change): "every non-deferred entry's estimator is registered, except ratings-file entries and driver-pace.ratingGuess (R60: declared, never learned)"; "no rating-slope key is declared"; "every registered estimator's entries are the catalogue's".
- [ ] Run log; handoff final state; `pnpm test:ui` once for M9 (screenshots to the user); `progress.json` done; republish; commit; memory; stop.

## Order and parallelism

1. The user approves this plan and gives the go → `git merge main` into integ → P0 on branch `race-model/p0` → P1's two phases on that branch → `pnpm check` → P0 and P1 merge into integ together.
2. After P1: W1, M12, M2b, L1 in parallel; S1 after W1; S2 after S1; M8 after M2b and L1 (review I8). M2b, L1, M8, C2 and X1 all add exports to `packages/analysis/src/index.ts`: the supervisor resolves those merge conflicts (review H8).
3. After P1: M6 after M12; then M5; then M13 (review J5); M7a after M12, M2b, M8, M6 and M5 (it reads M5's `storedAssociation`, review I3); M9, U1 and every consumer's test phase at any time. Every estimator's test phase after M8 and L1; implement phases after them too, E3–E10's after S2; merges in chain order; data checks batched after M7a and after S1's human-roles step (review J5).
4. M7 after M7a (so after M5, whose `rebuild-service-types.ts` edit comes first, review I2). M10 after M5 (implement after M7). C2 implements after C1. X1 after C1, C2, M7a and M7 (both edit `cli/commands/profiles.ts`). S1's human-roles step after M13. C7 after C1, C3, C6, M2b and M8 (so after S2).
5. `apps/bridge/src/cli/serve.ts` is delegated to M12, M5, M6 and M7: the supervisor makes their edits in merge order and resolves the conflicts (review I14).
6. Ready marker (How this plan runs, point 7: every estimator merged) → the supervisor's learn-all and closure runs → H3. Last merge → H4. At most 8 workers.
