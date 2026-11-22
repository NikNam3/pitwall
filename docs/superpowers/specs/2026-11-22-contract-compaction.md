# Contract change: compaction (draft, 2026-11-22)

Status: **Parts A, B1–B3, D and E applied for review on branch `docs/contract-compaction` (user, 2026-11-22); not merged.** Part E's equivalence check (fresh agent): 0 rules changed, 3 ambiguous, 8 minor readings, all fixed back to the old meaning. Part C open. It shortens `docs/architecture.md`, which every agent loads, by removing duplicate statements (Part A) and, item by item, by moving product detail into a product spec (Part B). Part C (an annex) is an option, not drafted as text. Part D cleans duplicates out of `CLAUDE.md` (not the contract; no C0 needed). Part E (the user's idea) rewrites the contract in telegraphic style.

Measured on a copy of the contract with every edit applied: today 9,957 words; after Part A 9,248 (−709, −7 %); after Parts A and B 9,096 (−861, −9 %). Part C would take about 1,750 more words out of the part every agent loads; Part E about 15–20 % of the tokens left.

**What changes in force.** Part A changes no rule: every rule stays in the contract, stated once. Part B moves rules out of the contract. Once moved, the after-task review (C89: "did this change violate the contract?") **no longer checks them**: only the product spec's tests and the spec's own revision process (user approval) hold them. The race-model tests that would hold B2 do not exist yet (the pit-loss pilot is the first plan). So approve B1, B2 and B3 one by one; anything not approved stays in the contract word for word.

On approval, in this order (C0): the contract and ADR 0015 change as below; the product spec of Appendix 1 is committed (for the Part B items approved); `CLAUDE.md` changes as Part D. No code changes: Part A is wording; Part B moves rules whose code is not yet written (B2) or that the code already follows (B1, B3). `apps/bridge/src/pipeline/topic-publisher.ts` cites C57 and the old calibration code cites C34; both numbers stay as pointers, so no citation breaks.

## Part A: wording only, no rule changes

### A1. Status line

Replace the status paragraph by:

> Status: approved by the user, 2026-11-02. It is loaded into every agent's context through CLAUDE.md. Reasons per clause: ADR 0015 (`docs/decisions/0015-the-pitwall-contract.md`). Until the race-model migration is done, code it replaces remains; `docs/superpowers/specs/2026-11-22-race-model-contract-change.md` §5 lists where.

Removed: the "How it came about" pointer to `docs/history/` (CLAUDE.md forbids reading it unless a brief names it), and the note on the first migration (done 2026-11-04).

### A2. C0

Remove the last sentence: "Approving this contract is such a change: the migration plan adapts the existing code, and no other code is written until it is done." (It is history; the C0 rule before it still holds.)

### A3. Glossary: definitions only, with the rule left in its clause

| Term | New meaning | Where the removed text is still stated |
|---|---|---|
| recording | A `.pwrec` file: the raw packets of a session as received. With its sidecars (C59) it is the source of truth for everything stored. | C59 (it lists five sidecars; the old row said "config, decisions" and was stale) |
| frame number | The engine's count of the frames it applied in a session: one more per applied frame; a flashback restores it (C27). Several frames can share one race-clock time; no two share a frame number. | C27, C33 |
| hidden fact | A fact the projection skips (C27, C29). | C27, C29 |
| profile | One named, stored set of entries about one thing: a track, a car (a team), an actual compound, or a driver (an AI driver, a person, or the default human) (C62a). | C62a (one per thing, owned by the bridge) |
| entry | One named constant of the race model, declared by a unit for every profile of a type (C62a). A key never changes meaning or unit. | C62a (the declaration's fields) |
| declared default | An entry's value and spread when nothing is learned or overridden, with its source (C62a, C62b). | C62a, C62b |
| estimator | An entry's one way to turn data into a value and its spreads, the same for learning, the basis and live (C62a); entries no measurement can isolate share one, a **block**. | C62a |
| profile value | An entry's value in one profile (C62a). | C62a (its parts and resolution) |
| level | A value's variation between rounds and between sessions, never stored itself; its spread is stored. | the symbols `W`, `u_v,w`, `E`, `u_v,s`, τ: `2026-11-22-race-model-math.md` |
| learning | The user's manual fit of profiles to chosen sessions (C62a). | C62a |
| profile role | A part of a session one profile describes (C62c). | C62c (the list, word for word the same) |
| saved plan | A named, stored set of the team's slot choices per car (slots, active slot), tied to no session (C62d). | the display-only notes: SP4.3f spec |
| planning round | The planning of one team's cars from a qualifying, a practice basis and race assumptions (C62d). | C62d |

The other rows stay as they are. The track file row keeps its list of contents; C62b stops repeating it (A4).

### A4. Clauses

Each item is either the full new wording or an exact cut or replacement.

- **C1a**, new wording: "**C1a. Several feeds.** No code assumes a single feed: engine state, the view, topics and storage are per feed. The team's feeds share the team-scoped decisions (C76) and the saved plans (C62d); every feed of one session shares the session-scoped decisions (C76); feeds share nothing else. `[review]`"
- **C14**, cut: " (seen once: type 15 in structure [15, 16])". This is evidence, and the situations catalogue (row `none → race`) holds it.
- **C17**, replace "and in the situations catalogue, which the migration writes from `docs/research/09-situations-inventory.md`; not in this contract." with "and in the situations catalogue (`docs/research/10-situations-catalogue.md`); not in this contract."
- **C28**, append before the tag: "No code reads hidden facts until a contract change adds a reader." **C34** becomes "- **C34.** Merged into C28." (C28 already states its other sentence: the storage read API is the projection.)
- **C38**, replace "with its sidecars (config, run snapshots, track file, decisions, basis)" with "with its sidecars (C59)".
- **C39**:
  - Replace the `profiles` item with "`profiles` (per profile role, the value of the profile the association names at the frame, from the run snapshot in force; C62a, C62c)". C62a now defines "in force".
  - Append before the tag: "A unit that reads `basis` or `profiles` declares `decisions` in its `reads`." This replaces the two copies in C62 and C62a.
- **C47**:
  - Cut "A diagnostic command of the CLI may override config entries for its own call; it stores and publishes nothing and writes no sidecar."
  - Replace the last sentence with: "A diagnostic command of the CLI may run with config entries overridden or with given profiles in place of its run snapshots, for its own call only: it stores and publishes nothing and writes no sidecar."
- **C51**, cut "The job runner also runs the planning job on an ended session's as-of view (C62d); its result is excluded from the determinism hash. Learning (C62a) is not a job: the bridge runs it in a worker, off the thread that applies frames." C62d gets the hash exclusion; C62a and C58 already cover learning.
- **C52**, cut "Alarms are the insights of the `alarms` analysis." The glossary row "alarm" says it.
- **C53**, replace "its mode (`state` or `append`), `maxHz` and its params. `[gen]`" with "its mode (`state`, or `append`: it appends new projection entries and is resent whole on `rewound`, C30), `maxHz` and its params. `[gen, test]`". **C57** becomes "- **C57.** Merged into C53."
- **C54**, new wording: "**C54. Two kinds.** A core topic publishes, as they are, projection lists, sub-machine spans (open and closed), parts of the live state, state the bridge owns (UI state, C70; profiles, learned values and learning previews, C62a; associations, C62c; saved plans, planning results and the stored sessions, C62d), or a feed's run inputs (its run snapshot in force, basis and plan choice, effective config). An analysis topic publishes one analysis's output. No topic value contains a signal. `[type]`"
- **C55**, replace the third sentence with: "The bridge's state and a feed's run inputs (C54) are published by the module that owns them, typed by their topic files, not through a binding."
- **C58**, insert after "UI-state files.": "Rebuilds (C61), learning (C62a), a planning round's replay (C62d) and jobs run off the thread that applies frames; a running session never waits for them." This replaces five copies of "off the thread that applies frames", in C51, C61 (twice), C62a and C62d.
- **C59**, replace "with its effective config, its run snapshots, its track file, its decisions and its basis as sidecars." with "with its sidecars: its effective config, its run snapshots, its track file, its decisions and its basis." C59 is now the one list.
- **C61**:
  - Replace the first sentence with: "Storage records the rules version (glossary) that produced each session, computed, never kept by hand (C90)." The glossary row lists the modules; C61 was the third copy.
  - Replace "one rebuild service, one session at a time, off the thread that applies frames;" with "one rebuild service, one session at a time (C58);".
  - Replace "A planning round replays its qualifying itself, off the thread that applies frames too." with "A planning round replays its qualifying itself."
- **C62**:
  - Replace "naming the sessions by session uid and weekend id, or none, per kind; a choice on one feed is committed on each of the team's feeds, each loading the named sessions of its own player's seat (a session the feed has not stored is missing from its context); a feed that joins the team later is handed the team's newest basis-chosen decision at its first frame with its team known." with "naming the sessions by session uid and weekend id, or none, per kind; each of the team's feeds loads the named sessions of its own player's seat (a session the feed has not stored is missing from its context)." The spreading moves to C76.
  - Replace " A unit that reads `view.basis` declares `decisions` in its `reads`; no accumulator holds it (C31)." with " No accumulator holds it (C31)." The `decisions` rule moves to C39.
  - Replace "**Rounds.** The basis defines the round: a race and the sessions its basis names, and the sessions their bases name, whatever their weekend ids; a session no later session names is a round of one. Where" with "**Rounds.** A round (glossary) holds its sessions whatever their weekend ids. Where". The glossary row "round" is the same definition.
- **C62a**:
  - Replace "the bridge runs it in a worker off the thread that applies frames, reading stored projections (C34)." with "the bridge runs it in a worker, reading stored projections (C28)."
  - Replace "which the bridge adds to the sidecar and names by a snapshot-chosen decision on every feed of the session (C76)." with "which the bridge adds to the sidecar and names by a snapshot-chosen decision (C76). The run snapshot in force is the one the projection's newest snapshot-chosen decision names, else the session-start one."
  - Cut " A unit that reads `view.profiles` declares `decisions` in its `reads`." It moves to C39.
- **C62b**, replace "in `data/tracks/<trackId>.json` (outline, official turns, braking and DRS zones, and per-track declared defaults with their sources), and one ratings file" with "in `data/tracks/<trackId>.json` and one ratings file". The glossary row "track file" lists the contents.
- **C62c**:
  - Replace "(which applies at a frame is the car-driver sub-machine's, C17)." with "(which applies at a frame: C39)."
  - Cut " The association is shared by every feed of the session." C1a and C76 state it.
- **C62d**:
  - Replace "its result is published as a `plans.*` core topic and never stored." with "its result is published as a `plans.*` core topic, never stored and excluded from the determinism hash."
  - Cut "the replay runs off the thread that applies frames, so a running session never waits for it; " (now in C58).
  - Replace "saved plans belong to the team, and the team's feeds share them (C1a); the bridge" with "saved plans belong to the team (C1a); the bridge".
  - Replace "as plan decisions on each of the team's feeds then running (C76), by race number:" with "as plan decisions (C76), by race number:".
- **C75**, cut everything after "except a decision (C76) and ending a session's recording (C59)", up to the tag. The four cases it listed (profile edit, association correction, basis change, saved-plan edit) each act only through a decision, or after the session, and their own clauses state it.
- **C76**, new wording. The four copies of the spreading rule (C62, C62a, C62c, old C76) become one:

  > **C76. Decisions are recorded facts.** A committed decision goes as a uiAction to the bridge. Each decision has a scope: plan and basis-chosen decisions the team's feeds (team-scoped), association and snapshot-chosen decisions every feed of the session (session-scoped). The bridge writes it to the decisions sidecar of each feed of its scope and hands it to each of their engines with that engine's current frame; each feed's decision recorder appends it (C10), so each recording replays alone. A feed that joins its scope later is handed the newest decision per key (per car its newest plan decision per plan slot and its active plan; the basis; per role the association; the run snapshot) at its first frame with its team (team-scoped) or its slots (session-scoped) known. A replay or reprocess feeds the sidecar back at the same position in the recording (record index), not at a frame id. A decision names, never carries data: a basis its sessions (or none), a run snapshot its fingerprint, an association a profile role and a profile or none. Choosing a saved plan commits its slots as plan decisions (C62d). A flashback voids decisions like any fact (C27a). Analyses read decisions from the projection. `[test: determinism]`

  One point is now explicit: a late-joining feed is handed the newest snapshot-chosen decision. The old text did not say so, but C1a already required it ("every feed of one session shares … its snapshot-chosen decisions"). No code exists for it yet, so nothing changes.

## Part B: product detail moved to a product spec (approve each)

Each moved text goes word for word into `docs/specs/2026-11-22-basis-profiles-planning.md` (Appendix 1), and the clause keeps a pointer. **A moved rule leaves the review question (C89).**

### B1. The basis preselection rule (C62), recommended: move

- **Moves:** "the newer of the session's own weekend's earlier sessions of that kind of the player's seat (those whose player car has the player car's team and race number) and the team's last confirmed choice of that kind on the track; without either, none."
- **C62 keeps:** "Once the session's team is known, the bridge preselects it per kind (practice, qualifying; the rule: `docs/specs/2026-11-22-basis-profiles-planning.md` §1)." It also keeps the rest: the start with current sessions, the stale preselection entering by decision, the sidecar's `start`, the user's decision, and `view.basis`.
- **Why it's safe:** the sidecar's `start` and the decisions record what was chosen, so the rule never affects determinism (C38); it is a UX default.
- **Held by:** the SP4.3e tests of the preselection (bridge).

### B2. What learning reads and how spreads are widened (C62a), recommended: move

- **Moves:**
  - "the session kinds that teach it" (a field of the entry declaration);
  - "Estimators run once, in the order of their reads, on AI-driven frames, then on human-driven frames with the AI values fixed.";
  - "Learning skips … sessions the user excludes, equal-car-performance sessions for car and level entries, and values hidden by realism; a session counts for a profile's age only if its role had at least the configured number of clean laps.";
  - "with each spread widened by its drift for the sessions since it was learned";
  - "a session learned before a round named it counts, for each value learned from it, as history only."
- **C62a keeps:** "Learning never reads a session of a round whose race is not stored complete; the order of the estimators and which frames and sessions each learns from: `docs/specs/2026-11-22-basis-profiles-planning.md` §2." The run snapshot is resolved "with its spreads as of that start (… §2)". C62a also keeps the rule that no session counts twice.
- **Why it's safe:** these are race-model rules (math spec §9, design §9), and the model will be tuned often. In the contract, every tuning is a C0 change that stops the sub-project.
- **Cost:** no test holds them yet. Until the race-model plans add tests, a violation would only show up in a plan review. Realism stays held by C8 in any case: a hidden value is `unknown('realism')` in every fact.

### B3. Planning defaults (C62d), recommended: move

- **Moves:**
  - "At a qualifying's end the bridge opens its round with that qualifying, its own basis's practice, the assumptions `carried` and the qualifying's race forecast as the conditions.";
  - "the team's last chosen or saved plan on the track at the first frame with the weekend phase decided and the team known, and any plan chosen later; choosing none commits nothing."
- **C62d keeps:** "…as plan decisions (C76), by race number; which round opens at a qualifying's end and which plan a race starts with: `docs/specs/2026-11-22-basis-profiles-planning.md` §3."
- **Why it's safe:** both are preselections, and their results are recorded as decisions, so replays are unaffected (C38).
- **Held by:** the SP4.3e and SP4.3f tests.

## Part C (option, not drafted): a race-model annex

C62, C62a–C62d and their glossary rows (profile through planning round, round, basis, track file, ratings file) would move into `docs/architecture-race-model.md`. That is about 1,750 words after Parts A and B, which would bring the always-loaded contract to about 7,350 words (−26 % against today).

- **How:**
  - C0 and the glossary say "the contract is this document and its annex".
  - CLAUDE.md loads the annex for work on the bridge, on analyses that read `basis` or `profiles`, on strategy, and for every C89 review.
  - Protocol, sub-machine, recorder and display workers don't load it.
- **Cost:** a worker who doesn't load it can't see a conflict it causes there. Today every clause is visible to everyone; the review still catches the conflict, one step later.
- **Recommendation:** decide after A and B are applied, by whether the race-model migration's briefs still need the full text.

## Part D: CLAUDE.md (not the contract)

- Commands, `pnpm check`: cut ", except of a minor change, which runs its related tests (C82)". C82 and C88 state it.
- Workflow, first paragraph, replace with: "Each task has two phases, done by two separate agents (C82); task briefs follow `docs/tasks/_template.md` (C83)."
- Reviews, replace the paragraph with: "The review after every task asks the one question of C89."
- What to read, add a row (if any Part B item is approved): "| basis, profiles, learning or planning (bridge or analysis) | `docs/specs/2026-11-22-basis-profiles-planning.md` |".

## Part E (option, user's idea): telegraphic style

The whole contract is rewritten without the words that only make the prose read smoothly: articles, most of "is/are", and connecting phrases. Symbols carry the structure (`→`, `=`, `:`, `+`, `/`). The rules stay the same, clause by clause.

**Measured on C76** (after Part A): 203 → 153 words (−25 %), 1,234 → 1,063 characters (−14 %); tokens about −15 to −20 %, since each dropped short word is about one token. Articles alone are 1,118 of the 9,096 words left after Parts A and B. Over the whole contract, Part E would save about 1,500–1,800 tokens on top of A and B.

> **C76. Decisions = recorded facts.** Committed decision: uiAction → bridge. Scope per decision: plan, basis-chosen → team's feeds (team-scoped); association, snapshot-chosen → every feed of session (session-scoped). Bridge writes it to decisions sidecar of each feed in scope, hands it to each engine with that engine's current frame; each feed's decision recorder appends it (C10); each recording replays alone. Feed joining scope later: handed newest decision per key (per car: newest plan decision per plan slot, active plan; basis; per role: association; run snapshot) at first frame with team (team-scoped) or slots (session-scoped) known. Replay/reprocess feeds sidecar back at same recording position (record index), not frame id. Decision names, never carries data: basis → sessions (or none); run snapshot → fingerprint; association → profile role + profile or none. Choosing saved plan commits its slots as plan decisions (C62d). Flashback voids decisions like any fact (C27a). Analyses read decisions from projection. `[test: determinism]`

**Risk: articles sometimes carry the rule.** "the session" (this one) and "a session" (any) differ: "a session's final association … the newest earlier session" (C62c), "every feed of one session" (C1a). Dropping them can turn a rule into a guess. Two safeguards:

1. **A reading convention** at the top of the glossary: "Terse style. A bare noun means the one in context (this session, this feed, this car); `any X` means any; `each X` means each one separately."
2. **An independent equivalence check:** one agent that has not seen this spec compares each old clause with its terse version and lists every reading that changed. The user rules on each one before the switch.

**Recommendation:** worth doing, as a separate step after A and B, so the meaning check compares clauses that already state each rule once. The ADR, specs and CLAUDE.md keep normal prose.

## ADR 0015

Add a line to Decision:

> - **Compaction (2026-11-22).** The contract is loaded into every agent's context and had grown to about 10,000 words, half of it added for the basis, profiles and planning; each rule is stated once and the glossary only defines. Preselection defaults and the race model's learning choices are product rules that change with the model and the UX, not the architecture; in the contract each change of them stopped the sub-project (C0), so they live in a product spec and leave the review question (user, 2026-11-22). [Only the Part B items approved.]

## Not changed (checked)

C12 and C12a (closed lists, checked by every review), C1 and C6 (dependency rules), C26 (membership), C31 (the accumulator's numbers stay: they are the test's target), C82/C88 (the minor-change exception is in both, but each needs it), C84–C87.

## Appendix 1: `docs/specs/2026-11-22-basis-profiles-planning.md` (for the Part B items approved)

> # Basis, profiles and planning: product rules
>
> Status: moved from the contract (C62, C62a, C62d) on 2026-11-22, word for word; changes need the user's approval like any spec. The contract keeps the architecture and points here.
>
> ## 1. The basis preselection (C62)
>
> Per kind (practice, qualifying), the preselection is the newer of the session's own weekend's earlier sessions of that kind of the player's seat (those whose player car has the player car's team and race number) and the team's last confirmed choice of that kind on the track; without either, none.
>
> ## 2. Learning (C62a)
>
> - An entry declares the session kinds that teach it.
> - Estimators run once, in the order of their reads, on AI-driven frames, then on human-driven frames with the AI values fixed.
> - Learning skips sessions the user excludes, equal-car-performance sessions for car and level entries, and values hidden by realism; a session counts for a profile's age only if its role had at least the configured number of clean laps.
> - The run snapshot's spreads are each widened by its drift for the sessions since it was learned.
> - A session learned before a round named it counts, for each value learned from it, as history only.
>
> Details and reasons: `docs/superpowers/specs/2026-11-22-race-model-math.md` §9, `2026-11-20-race-model-profiles-design.md` §9.
>
> ## 3. Planning defaults (C62d)
>
> - At a qualifying's end the bridge opens its round with that qualifying, its own basis's practice, the assumptions `carried` and the qualifying's race forecast as the conditions.
> - In a race or sprint, the plan committed is the team's last chosen or saved plan on the track at the first frame with the weekend phase decided and the team known, and any plan chosen later; choosing none commits nothing.
