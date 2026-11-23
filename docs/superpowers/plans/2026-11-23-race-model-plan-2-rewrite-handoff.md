# Race model: handoff for rewriting Plan 2 (2026-11-23)

Written at the end of the session that took Plan 2 through six review rounds and then revised the design. The next session rewrites Plan 2 from the approved spec. Read this file first, then the sources in §2.

## 0. The task and its rules

**Rewrite `docs/superpowers/plans/2026-11-22-race-model-plan-2-estimators.md`** (revision 6, now obsolete in many places) as revision 7. The plan **implements and cites** the approved spec, and **decides nothing about the model**.
- Where the spec is silent or contradicts itself, stop and ask the user. Ask one plain question at a time, with the explanation in plain text or inside the question; text written right before a question dialog does not reach the user (memory `feedback-explain-inside-question.md`).
- Do not add a plan "decision" (memory `feedback-plans-dont-design.md`). Revision 6's eleven decisions were spec work done inside a plan; that is why every review reopened the model.
- Use the `superpowers:writing-plans` skill and Plan 1's format (`2026-11-22-race-model-plan-1-foundation.md`: "How this plan runs", global constraints, review focus, tasks with Files, Interfaces, test-phase and implement-phase steps).
- The user approves the rewritten plan explicitly, then gives an explicit go (memories: spec approval is explicit; wait for go). A plan review by the user's reviewer is likely; expect findings and answer them against the spec.

## 1. State

- **main** `ea8a6330`: contract change 7 applied; design revision 3 approved (R15–R42); contract change 6 withdrawn. Contract change 5 is applied (C62a `observe`, refinement through the levels, the start snapshot's record index).
- **`race-model/integ`** `f3de214a`: Plan 1 complete (F1–F8, M1–M4, M11 and its fix round `97b6454a`), plus the learning-run mockup, approved as drawn (R37). It has not merged main's docs commits since Plan 1's H2: `git merge main` into integ first.
- **Ledger** `.superpowers/sdd/2026-11-22-race-model/` (gitignored): progress.md, status.tsv, launch.sh, check.sh, briefs/, reports/, reviews/. The progress page is https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt (`docs/superpowers/plans/race-model-progress/`); `progress.json` lists revision 6's task ids, so update it to revision 7's.
- **No Plan 2 task has started.** No worktree for Plan 2 exists.

## 2. What to read (in this order)

1. `CLAUDE.md` and `docs/architecture.md` (always loaded). The race model clauses are C31, C39, C41, C43, C47, C54, C59–C62d, C76, C80–C90.
2. **The spec**, approved:
   - `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (revision 3 header; §3, §6, §7, §8, §9, §10, §12, §14, §15);
   - `docs/superpowers/specs/2026-11-22-race-model-math.md`: §2.4 pit, §3.1 and **§3.2 (the three-kind table of every entry key)**, §7.5 wet laps, §8.1 chain uncertainty and `observe`, §9.6 age weighting, §11 snapshot, **§12 the Monte Carlo (two layers)**;
   - `docs/specs/2026-11-22-basis-profiles-planning.md` §2.
3. **The decisions:** `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` §3.18 and §3.19 (R15–R42). Each row says what changed and why.
4. **Contract changes 5 and 7:** `docs/superpowers/specs/2026-11-22-race-model-contract-change-5-observe-and-start-snapshot.md` and `2026-11-23-race-model-contract-change-7-snapshot-reads-no-stored-session.md`.
5. **Interfaces as built:** `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (Plan 1's code). §4 (owner units), §7 (expected values) and §8 (traps) also still hold, except where §5 below says otherwise.
6. **The review history:** `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` (rounds A–D, K/F/G, V, Y, Z, each with its resolution) and `docs/superpowers/specs/2026-11-23-race-model-design-revision-3-review.md` (DR, DT, DU, DV, DW, DX, DY). Read them to avoid repeating a fault, not as instructions.
7. **Revision 6 itself,** as a quarry: §4 says what to keep, change and drop.
8. **The binding keys:** `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` on integ. P0 changes it (§5).

## 3. The spec in brief (what the plan must implement)

- **Values:** learned value + parameter spread + sensitivities (by `ValueRef`, profile|key) + provenance. Provenance holds the sessions with their statistics fingerprints, every value the estimate used, and the pipeline's hyperparameters. No drift (R15).
- **Levels** (R30, R34): every entry has one of three kinds (math §3.2 lists each key):
  1. a term with its own level, either the field's (track, tyre or field entry) or a driver role's (driver entry), each with a round and a session spread;
  2. a value inside such a term;
  3. a shape, a spread or a game statement.

  Levels are Student-t with ν, a pipeline hyperparameter recorded with every value (R25, R25a). The τs are learned by each value's own estimator.
- **Measurements:** each level comes from its isolating measurement (R38), in a one-way order (R40):
  - a driver role against the other cars' laps in a race-clock window, as residuals against each car's learned prediction (R42);
  - the field's E outside warm-up windows, from learned values;
  - warm-up against E.

  Evolution and fuel are one term with one level; loss per % is the game's `lapDeltaTime` (R36).
- **In a run only kind-1 levels move;** values change only by learning (R24a, R30). A term's starting point carries its learned total spread plus its round and session spread (R35). The basis moves the round levels; this session moves the session levels.
- **Uncertainty along the chain:** each value's own spread plus central-secant sensitivities, and one joint two-layer covariance; no multiple imputation (R18).
- **The Monte Carlo:** first the learned values (own spreads and sensitivities), then each level from its posterior given those draws (R39).
- **Learning always fits everything** (R33). One run over the chosen sessions, with per-profile exclusions, learns every profile in chain order:
  - priors are the declared parents;
  - AI frames first, persons after (the cut);
  - each session's statistic is weighted by age through `discount` (R16, R26): two half-lives, AI and human, age to the run's newest session;
  - no game-version break; a value learned under another version is flagged stale (R22).

  The preview is the learning-run summary plus the per-profile drill-down; one save for the run (R37; mockup `docs/design/race-model/learning-run.html`).
- **Dry laps and wet values:** dry laps by the game's current weather (`m_weather`) and no AI car on inters or wets, by frames; without AI cars the weather alone decides (R19, R23). Wet-value learning is deferred: inter and wet values, wet slopes, κ, wetting and drying, the drying and heat wear terms (R31). The weather recorder stays, since `dryLap` needs it.
- **Pit** (R41, R41a, R41b): stop time and lane loss learn from routine stops only (not penalty-served, repair, or double-stack second car); no drive-throughs or stop-gos. New entries `pit-stop.repairMs` and `pit-stop.releaseGapMs` (kind 3). `stop-cost` composes lane + stationary + the double-stack wait = max(0, first car's box exit + release gap − second car's arrival), with the tyre part from the lap model. Repair time only for a stop whose policy says repair (deferred item 27: none in Plan 2).
- **The run snapshot** (contract change 7): built once the slots are known, reading no stored session; it holds values as resolved (no widening) and enters at a recorded record index. The start association comes from the seat's newest naming. The bridge records each association decision's **seat and commit time in its decisions-sidecar entry**, not in `DecisionRecord`; corrections are files with seat and time.
- **One feed per session** (R29), the one with most laps; values realism hid are skipped.
- **C61:** rebuild at first read, nothing at bridge start. The diagnostic CLIs refuse to rebuild beside a running bridge (handoff Q6 b, still the user's answer).

## 4. Revision 6, task by task

| Revision 6 task | In revision 7 |
|---|---|
| P0 contracts | **keep, change:** the domain types (`ValueRef`, provenance with stats fingerprints, used values and hyperparameters, `RunSnapshots.startAt`, `ChainedValue`, `LevelDraw` without drift, `StopCosts`, `CarImperfection`, `WeatherRecord` without forecast); remove `Profile.drift`; the `weather` fact list in engine core and storage; `Estimator.observe`; R0 (the log path imports the domain by subpath); the catalogue changes of §5; delete M2's `rubin` regression output. **Drop:** `ownFeeds`, `carSource`, `levelsWithin`, `levelKeys`, drift keys, `pace-levels` and `wear-levels` |
| R1 rebuild from bridge start | **drop** (C61 reverted). The data lock and the CLIs' refusal beside a running bridge (Q6 b) move to M12 |
| W1 weather recorder | **keep** (for `dryLap`) |
| S1 check data | **keep:** a copy with `cp --reflink=always` (btrfs, one volume), paths relocated by a script in pitwall-research, rebuilt once after P0 and W1 |
| M12 check follow-ups | **keep, change:** the one slice reader with one feed per session, the AI/human split (§7a), `weekendIds()`, the bridge lock and the refusal beside a bridge; no own feeds |
| M2b | **change:** no drift; Student-t scale-mixture fitting with recorded ν; the penalised marginal likelihood for ≥ 2 hyperparameters (design §6's Chung-type alternative), the grid for one; two-layer `chainCovariance` |
| M8 refinement | **change:** one round and one refined calculator per estimator (triggers `basis`, `profiles` derived by the scheduler); only kind-1 levels move; R35 start; Student-t update; isolating measurements in the R40 direction; the per-session values (`bySession`, leave-b-out); `liveFrom` for E16/E18 as a declared read |
| M7a chain runner | **change:** fit-everything only; priors = parents; age weights via `discount`; secant sensitivities; provenance with used values and hyperparameters; the check in chain order on training folds; `check --all` |
| M5 snapshot | **change:** no waiting, no widening, no ages; enters once the slots are known, at `startAt`; a recording without a snapshot sidecar gets a declared-defaults snapshot in memory at the same point, never written |
| M6 association | **change:** start association by the seat's newest naming; seat and time in the decisions-sidecar entry; corrections as files |
| M7 learning service | **change:** fit-everything run, the R37 summary and drill-down, save all, staleness by statistics fingerprint and used values |
| M9 garage panel | **keep:** round-1 mockups plus `learning-run.html` (learn tab) |
| M10 score with given profiles | **keep** |
| X1 closure check | **keep** (it also tests item 23 through the stint windows) |
| C7 Monte Carlo | **change** to R39's two layers |
| C1–C6 consumers | **keep** the pattern (new pure paths, not yet wired; new types where needed: `StopCosts`, `CarImperfection`); C2 `stop-cost` gains the double-stack wait; C1 has no level terms of its own; C6 as revision 6 |
| C8 wetness | **mostly defer** (R31): `wetnessObservations` is not needed; keep only what `dryLap` needs, which is W1 and P0's helper |
| E1–E22 | §6 |
| H3, H4 | **keep** |

## 5. Catalogue changes for P0 (entry-keys file and `packages/analysis/src/*/entries.ts` on integ)

- Generate round and session τ entries (`<key>.tauRound`, `<key>.tauSession`, `.ai`/`.human` for driver entries) **only for kind-1 entries** (math §3.2); remove them from every kind-2 and kind-3 entry, e.g. `car-pace.offset.tauRound|tauSession`. Every entry keeps its `tauBetween` where it has a non-root parent.
- `session-levels.tauW` → `session-levels.base.tauRound`, `session-levels.tauS` → `session-levels.base.tauSession` (decision 2 of revision 6, now design text).
- Q2: `rating-slope.family.tauBetween` replaces the three per-kind `tauBetween`.
- New: `pit-stop.repairMs` (default about 5200 ± 2000 ms, source the user's game observation, 2026-11-23) and `pit-stop.releaseGapMs` (neutral), kind 3, driver entries with parents per kind.
- Estimator ids split as in revision 6, P0 step 8 (lane loss per condition, fuel and wear neutralised per kind, per-compound track corrections); blocks keep `blockBecause` (fuel and evolution, the levels block, imperfection).
- Every entry records its kind (`kind: 1 | 2 | 3`) and `refined` follows from it (1: refined through its levels; 2, 3: never). Population entries are never refined.
- Mark the deferred wet entries (R31) as not learned (the learning run skips them; they keep their declared defaults).

## 6. The estimators

From revision 6's table, with these changes:
- **Drop** E21 and E22 (the level-components blocks).
- **Defer** E19 (wet slope, κ), E20 (wetting, drying), and E13's drying and heat terms (R31); E13 keeps only `wear-terms.neutralised.sc|vsc` (kind 3).
- **E1 (pit-stop):** stop time from routine stops only; new `repairMs` (from repair stops) and `releaseGapMs` (from double stacks).
- **E2 (pit-loss):** routine stops only (R41a), robust per condition, σ_stop from E1.
- **E3:** both entries game-stated (`lapDeltaTime`), kind 3, so no level.
- **E4:** the evolution-plus-fuel block, one level on `track-evolution.evolution` (R36).
- **E5:** learns `session-levels.base.tauSession`; E8 `base.tauRound`.
- **Every kind-1 estimator:** observes its level by its isolating measurement in the R40 order, uses the race-clock field window (R42), learns its own τ with Student-t, and applies `dryLap` for slick values.
- **E16 and E18:** read F6's `mistakes` live through `liveFrom` (a declared read).
- **Merges follow chain order;** two tasks on one unit run one after the other (E8 after E5, E9 after E11).
- **The data checks:** batched `check --all` runs, not merge gates (revision 6, "How this plan runs" point 5).

## 7. Known traps (besides handoff §8)

- **Recorders and domain are in the rules version.** P0's domain and log-list changes and W1 rebuild every stored session once; batch them before S1. R0 then narrows the walk.
- **Wording that must not come back:** drift, age in sessions driven, multiple imputation, level zero points, own feeds, "only pace and wear have levels", rebuilding at bridge start, one-profile learning.
- **The user's data dir:** never point a check at `~/.local/share/pitwall` (schema migration); use S1's copy.
- **Speed budgets:** keep revision 6's (refined ≤ 2 ms per pass with three basis sessions, round ≤ 150 ms, fit-everything ≤ 10 min, `check --all` ≤ 20 min, the chained draw ≤ 0.3 ms per race for 200 values) unless the spec says otherwise.
- **Item 23** (`lapDeltaTime` against real loss per wear) is the most important unvalidated number. The user agreed pit and wet matter most; X1's stint windows test item 23. Ask the user whether to put a validation of it first, as a spike before the estimators.

## 8. Open items (not for this plan unless the user says so)

- Wet-value learning, once wet races are recorded (R31).
- Damage in the model (deferred item 27), which brings repair stops into forecasts.
- AI pit behaviour and dirty air (interaction): outside the profiles redesign.
- Plan 3: switch, migrate, accept (the switch order is in revision 6's H3 text).
