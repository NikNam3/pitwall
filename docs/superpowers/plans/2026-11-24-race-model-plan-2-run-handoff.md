# Race model Plan 2: handoff for the implementation run (2026-11-24)

Written by the session that took Plan 2 from revision 7 to revision 17. A fresh session starts the implementation **overnight**, as supervisor. Read this file first, then the sources it names.

## 0. The task and the go

- **Run Plan 2 revision 17:** `docs/superpowers/plans/2026-11-22-race-model-plan-2-estimators.md`. The user **approved it on 2026-11-24** (main `280ff280`). The user gave the go for this overnight run by asking for this handoff ("a fresh session will start the implementation overnight").
- The plan implements the approved spec and decides nothing about the model. A worker that needs a model rule the plan or the spec does not state stops and reports it; the supervisor never invents one (memory `feedback-plans-dont-design.md`).
- The user is asleep. Keep going without stopping, unless a stop point in §5 is reached, or every remaining task is blocked.

## 1. State

- **main** `280ff280`: the spec (design revision 3, R15–R79), contract changes 5 and 7–10 applied, the plan approved. No code of Plan 2 exists.
- **`race-model/integ`** `f3de214a` (worktree `../pitwall-wt/rm-integ`): Plan 1 complete (F1–F8, M1–M4, M11 and its fix round). It has **not** merged main since Plan 1; the plan's first step does that.
- **Stale worktrees** `../pitwall-wt/rm-f2` … `rm-f8` (Plan 1) and `../pitwall-wt/c49-t1`: unused. Remove the `rm-f*` ones with `git worktree remove` once their branches are confirmed merged into integ; leave `c49-t1` alone.
- **Ledger** `.superpowers/sdd/2026-11-22-race-model/` (gitignored; Plan 1's, reused as the plan says): `progress.md` (chronological ledger: append, never rewrite), `status.tsv`, `launch.sh`, `check.sh`, `prog.py`, `briefs/`, `reports/`, `reviews/`.
- **Progress page:** `docs/superpowers/plans/race-model-progress/{progress.json,index.html}`, published as https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt. Its Plan 2 task list is revision 6's: replace it with revision 17's ids (How this plan runs, point 2), then republish. `prog.py <id>=<state> …` updates states.

## 2. What to read (in this order)

1. `CLAUDE.md` and `docs/architecture.md` (always loaded). Note `CLAUDE.md`'s "Asking the user": never the question dialog.
2. **The plan**, all of it. "How this plan runs", "Global constraints", "Review focus", then the tasks you start first (P0, P1, W1, S1).
3. Plan 1's "How this plan runs" (`docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md`), points 1–6 and 9, which Plan 2 keeps.
4. `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (interfaces as built), §4 (owner units), §7 (expected values), §8 (traps).
5. The spec, as each task needs it: design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`, math `docs/superpowers/specs/2026-11-22-race-model-math.md` (§3.2 lists every entry's kind), decisions `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` (R15–R79; each row says what and why), `docs/specs/2026-11-22-basis-profiles-planning.md` §2, contract changes 8, 9, 10 (`docs/superpowers/specs/2026-11-23-…-8-…`, `…-9-…`, `2026-11-24-…-10-…`).
6. The review history `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` only when a brief needs the reason behind a rule (each finding names where the plan applies it).
7. `docs/tasks/_template.md` for every brief; the old briefs in `briefs/` show the house style.

## 3. How to run it

- **Workers** (C82): every task with a test phase and an implement phase is two separate `claude -p` processes, one worktree per task under `../pitwall-wt/rm-<task>` (lower case), branched from `race-model/integ`, then `pnpm install && pnpm gen`.
- **Launch:** `.superpowers/sdd/2026-11-22-race-model/launch.sh <task> <test|implement> <scope> [unit]`, in the background (Bash `run_in_background: true`). It sets `PITWALL_PHASE`, `PITWALL_WORKER_SCOPE`, `PITWALL_WORKER_UNIT` and `PITWALL_FIXTURES_DIR`, uses `--permission-mode acceptEdits` with the quoted `--allowedTools` list (bypass is refused), reads `briefs/<task>-<phase>.md` and writes the final message to `reports/<task>-<phase>.md`. The worktree path is `rm-<task>` lower-cased. Memories `worker-launch.md`, `worker-launch-command.md`.
- **Briefs:** in `briefs/`, from `_template.md`, citing the clauses (C83) and the plan's task text, with "your final message is your report". The implement brief names the test commit and carries your rulings on the test phase's open questions.
- **After each implement phase:** `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support '**/gallery.ts' '**/fixtures.ts'` is empty; then `check.sh <task>` (`pnpm check`, failing files rerun alone; load timeouts that pass alone are known, never raise a timeout); then merge `--no-ff` into integ; then the C89 review (memory `review-rule-architecture-only.md`: one question, did this change violate the contract?). A finding is fixed in two phases before the next task of that area; a contract gap stops the run (§5).
- **Supervisor-owned files** (C78): P0 is the supervisor's own work (it may be delegated to one in-process agent); a worker gets a supervisor-owned path only as a named delegation in its brief. `serve.ts` and `packages/analysis/src/index.ts` are edited by several tasks: the supervisor makes or merges those edits in merge order (plan, Order points 2 and 5).
- **Minor changes** (C82): wording, a literal, a test ported to a changed type, a one-liner: the supervisor makes them in one commit, `vitest related` + typecheck, lint, depcruise.
- **Ledger discipline:** every launch, merge, ruling, check result and review goes into `progress.md` as it happens; `status.tsv` and `progress.json` follow. If the run stops for any reason, everything needed to resume is in the ledger, never only in the scratchpad (memory `save-everything-on-stop.md`).
- **Lean context** (memory `supervisor-lean-context.md`): read reports and diffs, take verdicts; don't load whole files a worker already handled.

## 4. The first steps, in order

1. `cd ../pitwall-wt/rm-integ && git merge main` (docs only on main's side; resolve nothing by hand in code). Commit.
2. Replace the progress page's Plan 2 task list with revision 17's ids; republish.
3. **P0** on branch `race-model/p0` (worktree `../pitwall-wt/rm-p0`), the supervisor's own task, steps 1–10. Bodies P1 owns are stubs that throw `new Error('P1')`, except the τ generator (a provisional body). Verify with gen, typecheck, lint, depcruise and related tests except P1's files; commit on the branch, **not** on integ.
4. **P1** on the same branch: test worker, then implement worker (scopes delegated by name, plan P1). Then `pnpm check`, then P0 and P1 merge into integ together.
5. Then in parallel (at most 8 workers): **W1**, **M12**, **M2b**, **L1**; after them **M8** (needs M2b and L1), **M6** (after M12), the consumers' and estimators' test phases as their producers merge (plan, Order).
6. **S1** after W1 merges: see §5 for the user's bridge. `free -g` ≥ 6 first; one reprocess, check or score at a time.

## 5. Stop points and what to do overnight

- **Contract gap** (C0): a worker reports one, or a review finds one that is not fixable within the contract. Stop that task and, at its next commit, every task of the sub-project; write the gap as a question (below); save the ledger; stop.
- **S1 needs the user's bridge stopped.** Before copying, check that no bridge runs on the user's data dir (`pgrep -af "pitwall|apps/bridge"`, and whether `~/.local/share/pitwall` shows recent writes). If one runs, do not copy and do not stop it: skip S1 and everything that waits for it (S2, the data checks), and go on with the rest. Never write to `~/.local/share/pitwall` or the main checkout's `recordings/`: the copy is `cp -r --reflink=always` into `<ledger>/check-data/`, then `check-data.marker` is written there.
- **S2** ends with a report for the user. E3–E10's implement phases (and so C1, C7) wait for the user's reading of it; every test phase may run.
- **U1** needs the race-length row added to the plan-board mockup and shown to the user before its test phase: prepare the mockup (`docs/design/2026-11-16-sp4.3d/plan-board.html` through its `gen.mjs`, screenshot with the cached headless Chromium, memory `verify-mockups-by-screenshot.md`), then leave U1 waiting.
- **M13's `--apply`** runs only on `<ledger>/check-data` (with its marker), never on the user's data dir.
- **A question only the user can answer** (a spec silence, a stop point's decision): do not use the question dialog; write it to `docs/superpowers/plans/2026-11-24-race-model-plan-2-questions.md` in the questions-file format (memory `questions-file-format.md`: a heading phrased as a question, two or three sentences of context, lettered options with consequences, a recommendation, an empty `**Answer:**` line). Park only the tasks the question blocks; the rest go on.
- **Every remaining task blocked:** save the ledger, write the morning report (§7), stop.

## 6. Compute limits (memory `limit-parallel-compute.md`)

- At most 8 workers at once; `vitest --maxWorkers=3` in every brief's commands; keep `free -g` ≥ 6 GB before any check, reprocess or score, and one of those at a time.
- `pnpm check` per merge (C88); docs-only merges run only the docs test; `pnpm test:acceptance` waits for Plan 3; `pnpm test:ui` once at H4.

## 7. The morning report

When you stop (done, blocked or out of budget), leave for the user:
- `progress.md` up to date and the progress page republished;
- a short summary at the top of the questions file (or a note in `progress.md` if there are no questions): what merged, what is running or waiting and why, the stop point reached, and the S2 report if it exists;
- the memory `sp4-sections.md` "CURRENT WORK" line updated, and `MEMORY.md`'s START HERE line.
