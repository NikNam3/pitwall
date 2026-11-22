# Race model on profiles, Plan 2 of 3: estimators, consumers, checks

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, adapted to this repo exactly as Plan 1 (`docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md` "How this plan runs"): every worker task runs as two separate `claude -p` processes (C82), a test worker, then an implement worker, each in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE`. Briefs follow `docs/tasks/_template.md`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** every value of the race model has its estimator, learned from stored sessions with preview and refined live from the basis and this session; the run snapshot, the association and learning work in the bridge and the garage panel; every consumer has its new path on refined values, the chained Monte Carlo draw exists, and two diagnostic checks (held-out, closure) plus scoring with given profiles measure all of it. Nothing switches today's model off: Plan 3 switches, migrates and accepts.

**Architecture:** the same integration branch `race-model/integ`, ledger, launch command and progress page as Plan 1. Four layers, bottom-up (C81): (0) Plan 2's contracts (P0, supervisor) and two shared pieces, the check-harness follow-ups (M12) and the live-refinement helper (M8); (1) the bridge mechanisms (run snapshot M5, association M6, panel M9) and, in parallel, the twenty estimators E1–E20 (one unit each, each replacing its F8 skeleton by a real refined calculator) and the seven consumers (each a new pure path in its unit, not yet wired); (2) learning (M7), scoring with given profiles (M10), the closure check (X1), the chained draw (C7). The chain order of the estimators is a merge order, not a build order: tests and implementations run in parallel against fixture values; a task merges only once every estimator it reads is merged (M1's `chainOrder` throws on an unregistered read).

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5 (M9).

**Spec:** the design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (revision 2; §8 the estimator table in chain order, §9 learning, §10 live refinement, §12 Monte Carlo, §13 checking, §14 snapshots, §15 the panel), the math `docs/superpowers/specs/2026-11-22-race-model-math.md` (§3 levels, §4 parents and pooling, §5 drivers, §6 zero points, §7 tyres, §8 the estimator, §9 learning, §10–§13), the binding keys `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` (§1 keys, §2 defaults and expected values, §3 parents per estimator), the decisions `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` (R1–R14), `docs/specs/2026-11-22-basis-profiles-planning.md` §2, §3, research 26 §7b, §7c. **Interfaces as built:** the handoff `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md` §2 (every signature this plan consumes is there; this plan does not repeat them). Contract: `docs/architecture.md` (C3, C26, C31, C38, C39, C41, C43, C47, C54, C55, C59, C61, C62, C62a, C62b, C62c, C62d, C65, C73, C76, C80–C88).

## How this plan runs

Plan 1's "How this plan runs" points 1–6 and 9 apply unchanged (read list, worktrees `../pitwall-wt/rm-<task>` from `race-model/integ` with `pnpm install && pnpm gen`, ledger `.superpowers/sdd/2026-11-22-race-model/`, the launch command, per-task sequence, progress page procedure, stop rules). Changes:

1. **Before the first task:** M11's fix round (`race-model/m11-fix`) merged and reviewed; Plan 1's Task H2 done; `git merge main` into `race-model/integ` (main's docs-only commits). The user has approved this plan explicitly and given an explicit go (memory: spec approval is explicit; wait for go).
2. **Progress page:** `progress.json` gains Plan 2's extra task ids (P0, M8, M12, H3, H4) and `plans[1].doc` = this file.
3. **The check data dir** (P0 Step 4): every `pitwall profiles check`, `closure` and `score` run of this plan reads `PITWALL_DATA_DIR=/home/nklx/dev/personal/pitwall/.superpowers/sdd/2026-11-22-race-model/check-data` (a copy, rebuilt once at schema 8), never the user's `~/.local/share/pitwall` (handoff §8: opening it with this branch migrates it and main's code then refuses it). Workers do not run checks against it (their tools cannot reach it, and C84 keeps tests off it): **the supervisor runs each task's check commands after the implement phase** and pastes the reports into the task's report file. One check, score or reprocess at a time; `free -g` ≥ 6 GB before each (memory: limit parallel compute).
4. **The ready marker of this plan:** M5, M6, M7, M10, X1 and C7 merged → **Task H3** (the handoff for Plan 3's writer) at once; tell the user Plan 3 can be written in a new session.
5. **The end:** Task H4 after the last merge; then stop.
6. **Worker priority** when a slot frees (at most 8 at once): ready-marker tasks and what they wait for first (M8, M12, M5, M6, C1, M7, M10, X1, C7), then the pace chain (E3, E4, E5, E6, E7, E11, E8, E9) because its merges are serial, then the rest.

## The user's answers to the handoff's questions (2026-11-22)

- **Q1 B:** the track files keep their total-loss `pitLossMs` fields; `pit-loss.laneMs.*` keep their wide declared spreads (±4000 ms green, ±9000 ms SC/VSC); learning carries the value. No track-file change in Plan 2.
- **Q2 one family τ:** `rating-slope.family.tauBetween` (the spread of the three kind slopes around the family value) replaces `rating-slope.practice|qualifying|race.tauBetween` (P0, before any profile file holds the keys). Reason given to the user: a noisy kind already shrinks more through its own standard error; three τs from one deviation each would only echo their priors.
- **Q3 B:** the first checks run with `--track`; the supervisor records peak memory (`/usr/bin/time -v`, "Maximum resident set size") in the run log; a per-session-statistics task is added only if a run comes within 2 GB of the free memory.
- **Q4 B:** learning and the checks read each car's own values from the feed whose player car it is (realism hides them in the other feeds, C8); every other car from the feed with the most laps (`feedOf`). P0's `SessionSlice.ownFeeds`, M12's slice reader, used by M7.
- **Q5 A:** F4's slicer stays as built (a confirmed lap record describing the crossing may slice a case).
- **Q6 (b):** a diagnostic CLI that would rebuild (`profiles check`, `profiles closure`, `score`, `reprocess`) refuses while a bridge holds the data dir, and checks only current sessions then (M12; within C61).

## Global constraints

- Plan 1's global constraints all hold (contract first, C0; supervisor-owned files, C78; no test reads profile files, the statistics cache, storage or `PITWALL_DATA_DIR` other than a temporary dir it made, C84; scripts read projections, never the `facts` table; old-mechanism names never reused: handoff §8 lists them; profile data names sessions by `SessionRef`; keys never change meaning once in a profile file; conventional commits with the `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` trailer).
- **Nothing in this plan changes a run's output.** No unit outside the estimator units reads a `<unit>-refined` output yet; consumers add new pure paths their unit does not call yet (Plan 3's I1 switches them, one group at a time, each guarded by `pitwall score`). `pnpm check` before every merge; `pnpm test:acceptance` not before Plan 3 (one gate).
- **Never hardcode what we learned** (user, 2026-11-22): declared defaults stay as F8 wrote them; research numbers are only `expected` values the checks compare with. No estimator, test fixture of a production path, or consumer holds a research number as a constant.
- **Neutralisation only through `lap-classes`** (`isNeutralisedLap`, `lapNeutralisationKind`, `neutralisedMsByKind`, `touchesNeutralisation`) and `shared/neutralised.ts`; **span coverage only through the projection module** (`situationAt`, `spansOverlapping`, `membershipOf`); **roles only through `roleFramesOf` / `driverRoleAt` / `profileFor`** (C26, C39, C43; the owners guard `packages/analysis/test/owners.guard.test.ts` and `packages/analysis/test/shared/neutralised.test.ts` enforce them). Every brief names these.
- Speed targets (memory: speed budgets in the spec): every refined calculator ≤ 2 ms per pass per estimator (mean over the passes of lap 70 of the long-race builder, 70 laps × 20 cars); learning one profile over the check data dir ≤ 60 s; fit-everything ≤ 10 min; the chained draw ≤ 0.2 ms per simulated race for the full chain. Each is a `*.budget.test.ts` in the task that builds it (M8, M7, C7).

## Review focus

1. **A basis session the profile value already rests on** (a practice learned before a round named it): refinement must not count it twice; it counts as history only (design §8 guard). Pinned in M8: "a basis session in the value's provenance enters only as history".
2. **A car slot whose driver changes mid-session (AI ↔ human handover)**: its laps go to the role the car-driver spans give each frame, in every estimator, learning, the checks and refinement. Pinned in M8 ("a handover splits the live slice by role") and E11 ("a handover's human laps never move the AI driver's value").
3. **A profile with no data of its own in a session** (a new AI driver, an unseen compound, a person's first session): its refined value is its parent ± τ_between (C86), never 0, never `unknown` unless the parent is unknown. Pinned by `checkEstimator`'s `noDataParent` in every E task, and in M8 ("an estimator whose live statistic is empty returns the round value").
4. **A recording made before Plan 2** (no snapshot sidecar, no association decisions): it replays, `view.profiles` is the bridge-built snapshot of declared defaults marked "not in this recording", and the topic stream equals today's (nothing reads it yet). Pinned in M5 ("a recording without a snapshot sidecar replays with declared defaults") and M6.
5. **Two feeds of one session in learning**: the session counts once, each car's own values come from its own feed (Q4 B). Pinned in M12 ("own feeds: a car's realism-hidden values come from its own feed") and M7 ("two feeds learn once").

---

## Wave 0 (start at once; P0 first, then M8 and M12 in parallel)

### Task P0: Plan 2's contracts (supervisor; may delegate to one in-process agent, C78)

**Files:**
- Modify: `packages/analysis/src/rating-slope/entries.ts` (Q2), `packages/analysis/src/pit-loss/entries.ts`, `packages/analysis/src/fuel/entries.ts`, `packages/analysis/src/wear-terms/entries.ts`, `packages/analysis/src/wear-factors/entries.ts` (estimator ids, below), `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` (§1, §3 rows of these keys), `packages/analysis/test/shared/entries.test.ts` (literal ports, C82).
- Modify: `packages/engine/src/calc/estimator-types.ts` (`SessionSlice.ownFeeds`), its ripple (`packages/engine/test/support/toy-estimators.ts` `toySlice`, `packages/analysis/src/shared/slices/slice.ts` `sliceOf` passes `ownFeeds: input.ownFeeds ?? []`, `apps/bridge/src/profiles/check/stored-slices.ts`), as one C82 port.
- Modify: `packages/domain/src/forecast.ts` (`StartingPoint.profileDraws?`, `ChainedValue`, for C7).
- Modify: `apps/bridge/test/helpers/not-yet-bound.ts` only when M5/M6 merge (their tasks).

- [ ] **Step 1: estimator ids.** C62a lets only entries no measurement can isolate share an estimator (handoff §4). Splits (ids only; no key changes, so no profile file is affected; each τ entry follows its entry):
  - `pit-loss.lane-loss` → `pit-loss.lane-loss-green`, `pit-loss.lane-loss-vsc`, `pit-loss.lane-loss-sc` (each condition's stops isolate its value);
  - `fuel.neutralised` → `fuel.sc-burn` (`fuel.sc`), `fuel.vsc-burn` (`fuel.vsc`);
  - `wear-terms.neutralised` → `wear-terms.neutralised-sc`, `wear-terms.neutralised-vsc`;
  - `wear-factors.track-correction-compound` → `wear-factors.track-correction-<compound id>` for 16–22, 7, 8 (nine ids).
  Blocks that stay one estimator, with the reason E4, E8, E18 write into `blockBecause`: `track-evolution.fuel-evolution` ("in a race fuel and evolution both run with the lap number; split once sessions with different fuel loads on one track state exist", design §8); `session-levels.levels` ("weekends differ by track base, round level and lobby difficulty at once; difficulty changes only between rounds", design §8); `imperfection.distribution` ("scale and shape are two parameters of one fitted distribution of the same losses; no measurement isolates one"). `ratings.game-stated` gets **no** `Estimator`: ratings are game-stated, never learned (math §5.1); M7 and the completeness check (H4) skip entries declared from the ratings file.
- [ ] **Step 2: Q2.** Remove `rating-slope.practice.tauBetween`, `rating-slope.qualifying.tauBetween`, `rating-slope.race.tauBetween`; add `rating-slope.family.tauBetween` (holder `driver:ai-population`, estimator `rating-slope.family`, unit `perPoint`, declared neutral per the F8 rule Q6: wide). Entry-keys §3: each kind slope's parent stays `self · rating-slope.family`, its τ_between is `rating-slope.family.tauBetween` (one documented exception to "`<key>.tauBetween` is the child key's", written in the Rules section).
- [ ] **Step 3: `SessionSlice.ownFeeds`** (Q4 B), in `estimator-types.ts`:
  ```ts
  /** Each other feed's player car with that feed's projection: the car's own values, which realism hides in `projection` (C8). Empty with one feed. */
  ownFeeds: readonly { car: CarId; projection: Projection }[];
  ```
  and in `packages/analysis/src/shared/slices/` (M3's folder, a delegated one-function change): `export function carProjection(slice: DeepReadonly<SessionSlice>, car: CarId): DeepReadonly<Projection>` (the car's own feed's projection if present, else `slice.projection`). Every estimator reads a car's own values (fuel, wear, tyre sets, damage) only through `carProjection`; field-wide lists (laps, pit stops, crossings) from `slice.projection`.
- [ ] **Step 3b: C7's types** in `packages/domain/src/forecast.ts`: `ChainedValue` (as C7's Interfaces) and `StartingPoint.profileDraws?: { values: ChainedValue[] }` (optional; no builder sets it in Plan 2).
- [ ] **Step 4: the check data dir.** `cp` the user's `pitwall.db` (and `-wal`, `-shm` with the bridge stopped) and `profiles/` into the ledger's `check-data/`; run `PITWALL_DATA_DIR=<ledger>/check-data pnpm pitwall reprocess` once (schema 7 → 8, every session rebuilt; one at a time, `free -g` first); log its duration and peak memory in the run log.
- [ ] **Step 5: verify and commit.** `pnpm gen && pnpm vitest related <changed files> --run --maxWorkers=3`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise`; commit on integ `feat(analysis): Plan 2 contracts: estimator ids split, one family τ, own feeds per slice (race model P0)`; docs part on integ too (the entry-keys file lives there).

### Task M12: check-harness follow-ups (worker, `apps/bridge/src/profiles/`)

**Scope:** `apps/bridge/src/profiles/check/`, `apps/bridge/src/profiles/slices.ts` (new), `apps/bridge/src/cli/commands/` (`profiles.ts`, `score.ts`, `reprocess.ts` only), `apps/bridge/src/cli/data-lock.ts` (new), `apps/bridge/src/cli/serve.ts` (delegated: take the lock), `apps/bridge/src/storage/weekend-repository.ts` (delegated: `weekendIds()`), tests `apps/bridge/test/profiles/`, `apps/bridge/test/cli/`.

**Interfaces:**
- Consumes: M11 as built (handoff §2), with the fix round's `Known<number>` `meanAbs`/`coverage80`; P0's `ownFeeds`, `carProjection`; M3's `feedOf`, `sliceOf`, `rounds`, `finalBasis`.
- Produces:
  ```ts
  // apps/bridge/src/profiles/slices.ts: the one reader of stored sessions as slices, for the checks (M11, X1) and learning (M7)
  export type StoredSliceSet = { sessions: HeldOutSession[]; skipped: { ref: SessionRef; why: 'stale' | 'noRecording' | 'incomplete' }[] };
  export async function readStoredSlices(o: ReadCheckOptions & { association: (ref: SessionRef, slots: StoredSlots) => Association }): Promise<StoredSliceSet>;
  // one slice per session uid + weekend id: projection of feedOf's feed; ownFeeds = every other feed's player car with its projection
  // check/held-out.ts
  export type HeldOutRow = { …as built; role: 'ai' | 'human' | 'none' };                 // §7a: the role the profile fills ('none': track, car, tyre, populations)
  export type HeldOutResult = { …as built; byRole: Record<'ai' | 'human' | 'none', { meanAbs: Known<number>; coverage80: Known<number>; n: number }> };
  // apps/bridge/src/cli/data-lock.ts
  export function holdBridgeLock(dataDir: string): () => void;                        // serve.ts takes it at start; <data dir>/bridge.lock with pid
  export function bridgeHolds(dataDir: string): boolean;                              // a live pid holds the lock
  // WeekendRepository
  weekendIds(): string[];                                                             // replaces check's SELECT DISTINCT
  ```
- `associationOf` stays the check's association until M6 merges; M6 passes the real final association into `readStoredSlices` (its `association` option).

- [ ] **Test phase** (temporary data dirs only): "own feeds: a car's realism-hidden values come from its own feed" (Review focus 5; two feeds of one session, fuel hidden in feed A for B's player car, the slice's `carProjection(slice, B)` gives B's fuel); "two feeds still count once"; "byRole splits AI and human held-out rows" (§7a: a toy driver estimator with AI and human cars, `byRole.human.n` = human rows); "with a bridge holding the data dir, profiles check rebuilds nothing and checks current sessions only, saying how many it skipped"; "score and reprocess refuse with exit 2 while a bridge holds the data dir"; "a stale lock (dead pid) does not block"; "weekendIds lists each weekend once". FAIL; commit `test(bridge): check harness follow-ups: own feeds, AI/human split, bridge lock (race model M12)`.
- [ ] **Implement phase:** PASS; the usage lines of the three commands say "refuses to rebuild while a bridge runs on the data dir"; commit.

### Task M8: live refinement (worker, `packages/analysis/src/shared/refine/`)

**Scope:** `packages/analysis/src/shared/refine/`, tests `packages/analysis/test/shared/refine/`.

**Interfaces:**
- Consumes: M1 (`Estimator`, `profileFor`, `roleFramesOf`, `valueOf`), M3 (`sliceOf`), F8 (`RefinedValues`, `EntryDeclaration`, `tauEntriesOf`), `view.basis` (`BasisContext`: projections + `carKey` per slot, no association).
- Produces:
  ```ts
  export type RefineSpec = {
    unit: string; roundId: CalculatorId; refinedId: CalculatorId;          // '<unit>-round', '<unit>-refined' (F8's id)
    entries: readonly EntryDeclaration[]; estimators: readonly Estimator<unknown>[];
    reads: readonly CalculatorId[];                                         // the refined calculators of the estimators' reads
    live: readonly ChangeTrigger[];                                         // the fact lists its estimators measure, e.g. ['laps'], ['pitStops'], ['miniSectors']
  };
  export function liveSlice(view: DeepReadonly<EngineView>): DeepReadonly<SessionSlice>;            // this session so far, view.profiles' association
  export function basisSlices(view: DeepReadonly<EngineView>): DeepReadonly<SessionSlice>[];        // view.basis sessions; association by seat (below)
  export function roundCalculator<Out extends RefinedValues>(spec: RefineSpec): QuickCalculator<Known<DeepReadonly<Out>>>;   // cadence { onChange: ['decisions'] }
  export function refinedCalculator<Out extends RefinedValues>(spec: RefineSpec): QuickCalculator<Known<DeepReadonly<Out>>>; // reads roundId + spec.reads; cadence { onChange: [...spec.live, 'decisions'] }
  export function refineStep(e: Estimator<unknown>, s: unknown, prior: ReadValue, read: ReadValue, level: 'round' | 'session', ctx: EstimatorCtx): ProfileValues;
  ```
- **The rule (design §10, math §10), per estimator in its unit, for the profiles the session's roles name:** round value = `estimate(⊕ measure(basis slices), prior: profile value widened by its round τ, read: the read units' round values)`; refined value = `estimate(measure(live slice), prior: round value widened by its session τ, read: the read units' refined values)`. "Widened" = total spread² + τ² (τ from `<key>.tauRound` / `<key>.tauSession`, `.ai` / `.human` by the profile's kind, read from `view.profiles`; an entry without that level is not widened). Output `spreadKind: 'predictive'`.
- **Basis association by seat** (C39 gives `view.basis` only projections and team + race number per slot; C62: same team + race number = same car): a basis slot's car, AI and human roles get the profiles the **current** association gives the current slot with the same `carKey`; a basis slot with no matching current slot is left out; track and tyres as the current association. No contract change.
- **Never twice** (design §8): a basis session whose `SessionRef` is in a value's provenance (`source.kind === 'learned'` and `sessions` holds it) is left out of that value's round update (Review focus 1).
- Refined calculators are **quick** (C31.1: `measure` reruns per pass; the round part runs only on `decisions`). An estimator whose read units are not registered yet is a startup error (the merge-order rule makes that impossible on integ).

- [ ] **Test phase** (toy estimators from `packages/engine/test/support/toy-estimators.ts`): "no basis, no live data: refined = profile value"; "an estimator whose live statistic is empty returns the round value" (Review focus 3); "round update widens the prior by tauRound, session update by tauSession" (toy normal estimator: prior 1.00 ± 0.10, τ_W 0.05, one basis session 1.20 ± 0.10 → round value 1.1111 ± 0.0745, i.e. prior variance 0.0125 and data variance 0.01 precision-weighted, to 1e-4); "a basis session in the value's provenance enters only as history" (Review focus 1); "basis association by seat: a basis slot whose team + race number match the current slot reads its current driver profile; an unmatched slot is left out"; "a handover splits the live slice by role" (Review focus 2); "the round calculator does not run on a lap" (cadence); "refined = from scratch at every frame, also after a rewind" (C33, through the scheduler's test support); budget `refine.budget.test.ts`: one toy normal estimator, ≤ 2 ms per pass at lap 70 of the long-race builder. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

---

## Wave 1: bridge mechanisms (after P0)

### Task M5: the run snapshot (worker, `apps/bridge/src/profiles/snapshot/`, `apps/bridge/src/pipeline/`)

**Scope:** `apps/bridge/src/profiles/snapshot/` (new), `apps/bridge/src/pipeline/{session-processor,feed-pipeline,decision-sidecars}.ts`, `apps/bridge/src/cli/process-recording.ts`, `apps/bridge/test/helpers/not-yet-bound.ts` (delegated: remove `profiles.active`), tests `apps/bridge/test/profiles/snapshot/`, `apps/bridge/test/pipeline/`.

**Interfaces:**
- Consumes: M4's `ProfileStore` (`resolvedAll`, `ensureFor`, `onChange`, `list`), F5's `ratingsFor(gameVersion)`, M1's `profilesOf`, M3's `isDriven`.
- Produces:
  ```ts
  // snapshot/build.ts
  export type DrivenCounts = (profile: ProfileId, after: SessionRef | null) => number;   // sessions driven (≥ minCleanLaps) by the profile's role since `after`
  export function buildSnapshot(values: Record<ProfileId, Record<EntryKey, ProfileValue>>, profiles: readonly Profile[], start: Association, driven: DrivenCounts): RunSnapshot;
  //   every learned value's total and own spread widened: √(s² + drift² · driven(profile, newest session of its provenance)); declared defaults unchanged; fingerprint = sha256 of the canonical JSON of { values, start }
  // snapshot/sidecar.ts
  export const SNAPSHOT_SIDECAR = '.snapshot.json';                                    // <recording>.snapshot.json, RunSnapshots
  export function readSnapshotSidecar(pwrecPath: string, declared: () => RunSnapshot): RunSnapshots;   // missing file → { start: declared().fingerprint, snapshots: { …: declared() } } ("not in this recording")
  export function appendSnapshot(pwrecPath: string, snap: RunSnapshot): void;
  // snapshot/decode.ts: generic decoding (design §14)
  export function decodeSnapshot(json: unknown, entries: readonly EntryDeclaration[], declared: (id: ProfileId, key: EntryKey) => ProfileValue): RunSnapshot;   // key the code declares but the snapshot lacks → declared default, source { kind: 'declared', from: 'not in this recording' }; key no longer declared → dropped (ignored)
  ```
- **At session start** (the feed's pipeline, once the slots are known): `ensureFor` with the track, every slot's team, **AI slots' driver ids only**, the compounds; `ratingsFor(gameVersion)` (unknown version → newest, `profiles.active` marks it); start association = M6's (until M6 merges: track, `car:<team>`, `tyre:<id>`, AI → `driver:ai:<id>`, human → null); `buildSnapshot`; write the sidecar; `SchedulerInput.profiles` = the sidecar's `RunSnapshots`. Replay and reprocess read the sidecar (C38) and never rebuild spreads.
- **Mid-session:** a store `onChange` while the session runs → new snapshot appended to the sidecar + a `snapshotChosen` decision committed on every feed of the session (C76 session-scoped), decoded by `decodeGivenDecision` (new case) in the same change (C59).
- `DrivenCounts` from the statistics cache: at each session's end the bridge stores, per profile its roles name, whether it was driven (`isDriven` with config `minCleanLaps`, default 3) under estimator id `driven` (C32: a cache; on a miss recomputed from the stored session's slice).
- Publishes `profiles.active` (`{ snapshot, changedAtFrame }`), and removes it from `NOT_YET_BOUND`.

- [ ] **Test phase:** "session start writes one snapshot sidecar and runs with it"; "a profile edit mid-session appends a snapshot and commits snapshotChosen on both feeds"; "replay reads the sidecar and never rebuilds spreads (a later learned value does not change the replay)"; "a recording without a snapshot sidecar replays with declared defaults, marked not in this recording" (Review focus 4); "decode: a missing key gets its declared default, an unknown key is ignored"; "drift widens a learned value by drift²·sessions driven since its newest session; a declared default is not widened"; "an unknown game version uses the newest ratings file and profiles.active says so"; "ensureFor gets AI driver ids only"; "decodeGivenDecision decodes snapshotChosen"; "topic stream hash of a fixture segment is unchanged" (nothing reads `view.profiles` yet). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M6: roles and the association (worker, `apps/bridge/src/profiles/association/`)

**Scope:** `apps/bridge/src/profiles/association/` (new), `apps/bridge/src/profiles/store.ts` (`association.set|correct` leave the `PLAN_2` set), `apps/bridge/src/profiles/check/stored-slices.ts` (replace `associationOf`), `apps/bridge/src/pipeline/{feed-pipeline,decision-sidecars}.ts`, `apps/bridge/test/helpers/not-yet-bound.ts` (delegated: remove `profiles.association`), tests `apps/bridge/test/profiles/association/`.

**Interfaces:**
- Consumes: M1's `profilesOf` (decisions applied), `roleFramesOf`; F2's `cars.driver_id`; M4's validation (track-null rejected).
- Produces:
  ```ts
  export type SeatHistory = (seat: CarKey, before: string /* startedAt */) => SessionRef | null;   // newest earlier session in which the seat had human frames
  export function startAssociation(slots: StoredSlots & { aiSlots: readonly boolean[]; carKeys: readonly CarKey[] }, seatHistory: SeatHistory, finalOf: (ref: SessionRef) => Association): Association;
  export function finalAssociation(start: Association, decisions: readonly DeepReadonly<DecisionRecord>[], correction: AssociationCorrection | null): Association;   // correction, else newest decisions, else start (C62c)
  export type AssociationCorrection = { session: SessionRef; roles: { role: ProfileRole; profile: ProfileId | null }[] };
  ```
- Corrections are user data (C62c), so never in SQLite, the rebuildable cache (C60): one file per corrected session, `PITWALL_DATA_DIR/profiles/associations/<sessionUid>_<weekendId>.json` (`AssociationCorrection`, temp + rename as M4's `writeProfileFile`); never a fact of the session's log (C24).
- `profiles.association.set { feedId, role, profile }` → an `association` decision on every feed of that feed's session (C76); `decodeGivenDecision` decodes `association`; a feed joining later gets the newest per role at its first frame with slots known. `profiles.association.correct` stores a correction; it marks values learned from that session stale (M4's `markStale` by the session's fingerprint).
- Today's seat links (`apps/bridge/src/drivers/`) are **not** migrated here (Plan 3's I2); `startAssociation` reads only the new data.
- Publishes `profiles.association` (`unassigned` = null human roles of slots with human frames so far).

- [ ] **Test phase:** "start association: the person the final association of the newest earlier session with human frames on the seat named; an empty restart in between does not reset it"; "no earlier human frames on the seat: null, unassigned 1"; "association.set on one feed commits on both feeds of the session, and a feed joining later gets it"; "a track role with profile null is rejected"; "a correction is written to its file, changes the final association, never the log or the database, and marks the session's learned values stale"; "final association: correction over decisions over start"; "decodeGivenDecision decodes association"; "the held-out check reads the final association". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M9: the garage panel (worker, `PITWALL_WORKER_UNIT=garage`, `apps/ui/src/widgets/garage/`)

**Scope:** `apps/ui/src/widgets/garage/`; supervisor-owned changes listed in the report (kit pieces, commands, the top-bar segment `profiles L12` and `unassigned n`).

**Interfaces:**
- Consumes: topics `profiles.list`, `profiles.values`, `profiles.preview`, `profiles.active`, `profiles.association`; uiActions `profiles.*` (handoff §2 F1); the approved mockups `docs/design/race-model/` (`profile-browser.html`, `learning-preview.html`, `association.html`, `association-correction.html`; Q1–Q5 = A: stale = the word `stale` in red; ratings rows plain, source `ratings file`; one selected entry drives the SESSIONS columns; top bar `profiles L12` while a non-start snapshot is in force; the running session's association = a `session` tab).
- Produces: one widget `garage` with tabs `profiles`, `learn`, `session`, `corrections`; `presentation.ts` (C66: value source → emphasis: declared amber, learned plain, override with marker, stale flagged); `text.ts`; `gallery.ts` with one case per tab; a declared `actions` list (C74).
- Displays compute nothing (C65): a human's equivalent rating is not shown in Plan 2 (it would need a calculator).

- [ ] **Test phase:** presentation completeness (C66, generic test); "each tab renders its gallery case at both display sizes"; "a value's source maps to its emphasis role"; "learn sends profiles.learn.preview with the chosen sessions, save sends profiles.learn.save with the preview fingerprint"; "the session tab's switch sends profiles.association.set with the feed id"; "an invalid override value shows the bridge's rejection". FAIL; commit.
- [ ] **Implement phase:** PASS; screenshots within the budget (2 per display); commit. The user looks at the screenshots once at H4.

---

## Wave 1: the estimators E1–E20 (after P0 and M8; in parallel; merges in chain order)

### Every estimator task

- **Owner and scope:** `PITWALL_WORKER_UNIT=<unit>` (its `packages/analysis/src/<unit>/`, its tests, its feature `apps/bridge/src/features/<unit>/`).
- **Files:** Create `packages/analysis/src/<unit>/estimators.ts` (one `defineEstimator` per id in the row, exported as `<UNIT>_ESTIMATORS`); Modify `<unit>/refined.ts` (F8's skeleton → M8's `roundCalculator` + `refinedCalculator` with the row's `live` tags; ids `<unit>-round`, `<unit>-refined`), `<unit>/index.ts`, `apps/bridge/src/features/<unit>/register.ts` (`estimators: <UNIT>_ESTIMATORS`, both calculators); Test `packages/analysis/test/<unit>/estimators.test.ts`, `packages/analysis/test/<unit>/refined.test.ts`.
- **Each estimator:** `entries` exactly as the catalogue assigns them (P0's ids); `isolatedBy` = the row's measurement (copied as the sentence shown in the panel); `reads` = the row's ids; `parents` exactly as entry-keys §3; `kind`: `quick` for robust, logistic, percentile and raw-value statistics, `incremental` only for fixed-size statistics (design §8); `version: 1`; `measure` uses no read value (C31); the family from M2 named in the row; **every driver estimator keeps AI and human statistics apart and, in `estimate`, solves AI-driver profiles first and persons second with the AI values fixed** (the cut, design §9: no stage machinery outside the estimator); per-car own values only through `carProjection` (P0, Q4 B); equal-car-performance sessions contribute nothing to car, `T` or level entries (design §4).
- [ ] **Test phase:** `checkEstimator(e, { gen, simulate, noData, values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, rating? })` passes for every estimator of the unit (C86: parents, fairness, associative, empty, subtract, fold, zero points, no data → parent, others unchanged, recovery in chain order with the reads fixed); `simulate` uses the row's "recover" values (never the expected values: recovery proves the estimator, the check proves the data); the row's own named tests; "the refined calculator equals the profile value with no basis and no live data" and "refined = from scratch after a rewind"; budget ≤ 2 ms per pass per estimator (M8's budget helper). FAIL; commit `test(analysis): <unit> estimators (race model E<n>)`.
- [ ] **Implement phase:** PASS; commit `feat(analysis): <unit> estimators and refined values (race model E<n>)`.
- [ ] **Supervisor after implement (before merge):** for each estimator id `pnpm pitwall profiles check <id> --track <a track with the most stored sessions>` then without `--track`, each plain and `--from-neutral`, `--json` into the ledger, `--against` today's numbers where the row names them; peak memory logged (Q3 B). The four reports go into the task's report; the task is done only with them (Plan 1 M11). A learned value outside its `expected` ± 2 spreads in the from-neutral run is a finding for the review (not a failed task by itself: it names the estimator or the expected value as wrong, and the supervisor rules which).
- **Merge order:** after every estimator in the row's reads is merged.
- **Two tasks, one unit** (C80: one worker per unit at a time): E8 starts after E5 is merged (`session-levels`), E9 after E11 (`driver-pace`); the second task adds its estimators to the unit's `estimators.ts` and refined calculators.

### The estimator table

Families: `normal`, `rate`, `linear`, `pooled`, `robust` (M2). "Recover" = the values `simulate` plants. Expected values and their sources: entry-keys §2 (not repeated).

| Task | Unit | Estimator id → entries | Family | Isolating measurement (`isolatedBy`) | Reads | Live tags | Own tests (beyond the common ones) |
|---|---|---|---|---|---|---|---|
| E1 | `pit-stop` | `stop-time` → `pit-stop.stopMs`; `stop-noise` → `pit-stop.noiseMs` | robust; pooled | the game's stationary time per stop (`pitStopTimerInMS`); the spread of a session's stops around their own robust centre | –; `stop-time` | `pitStops` | recover AI 3320, human 2500 ms; "two 116 s outliers among 16.5 s stops move the centre < 0.1 s"; "a person's stops never move an AI driver's value"; **today's number:** research 26 §2 (3.32 s ± 9 ms) |
| E2 | `pit-loss` | `lane-loss-green|vsc|sc` → `pit-loss.laneMs.<c>`; `in-lap-share` → `pit-loss.inLapShare` | robust (each condition); normal | the stretch (F7's `stretchLosses(view.history.pitStops, view.history.crossings, laps)` as is) minus the stationary time, per `stopCondition` (M3); the share of the stretch's loss before the timing line | `pit-stop.stop-time`, `pit-stop.stop-noise`; `lane-loss-*` | `pitStops`, `miniSectors` | "a stop with 2.1 s SC on its in-lap counts as SC"; "σ_stop from E1 sets the robust cutoff"; held-out by role (M12 `byRole`, §7a); **today's number:** `pit-loss` as-of on the same stops (`--against`) |
| E3 | `tyre-pace` | `fresh-offset` → `tyre-pace.freshOffset`; `loss-per-pct` → `tyre-pace.lossPerPct` | normal; linear | the game's `lapDeltaTime` on new sets against C3; `lapDeltaTime` against a compound's new set by wear % (research 22 §6) | –; – | `laps` | "C3's offset stays 0 exactly (tyre-c3-0)"; "inter and wet have no slick parent" |
| E4 | `track-evolution` | `fuel-evolution` → `track-evolution.fuelEffect`, `track-evolution.evolution` (block) | linear with τ grid | a session's laps against lap number and fuel, differenced against the field | `tyre-pace.*` | `laps` | **builds `linear`'s τ grid** (M2 Q1: τ_S, τ_W are inputs today): `linearTau(stat: LinearStat, priors: readonly Prior[], tau: { s: TauPrior; w: TauPrior }, sigma: Sigma): LinearEstimate & { tauS: TauPosterior; tauW: TauPosterior }` in `packages/analysis/src/shared/estimation/linear-tau.ts` (delegated to E4; E8 uses it): marginal likelihood over a 2-D grid of log τ (prior ± 8 log-sd, 121 × 121), estimate at the posterior median; "fuel and evolution recovered jointly with their covariance in `block`" |
| E5 | `session-levels` | `tau-session` → `session-levels.tauS` | pooled | the field level's spread between push sessions of one round (one per kind per round, the most laps; sessions with ≥ 10 drivers driven; pairs at different difficulties skipped) | `track-evolution.fuel-evolution` | – (no live value) | "two sessions of one kind in a round: only the one with most laps counts"; "different difficulties: pair skipped" |
| E6 | `rating-slope` | `family` → `rating-slope.family`, `rating-slope.family.tauBetween`; `slope-practice|qualifying|race` → `rating-slope.<kind>` | linear (teammate differences) | AI teammates' lap difference in one car and session against their `ratings.pace` difference; family: every kind's pairs pooled, τ between the kinds | `tyre-pace.*`, `track-evolution.fuel-evolution`; kinds also `rating-slope.family` | `laps` | recover qualifying 0.00026, race 0.00036 per point; "a kind with no sessions gives family ± family.tauBetween"; "humans never enter"; **today's number:** research 25 (β quali 25 ms, race 36 ms per point) |
| E7 | `car-pace` | `offset` → `car-pace.offset` (block over every car profile, `car-sum-0`) | linear | each team's AI mean against the field in a session, minus the rating-based pace | `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "mean over car:0…car:9 stays 0 exactly; My Team (id 41) learns without moving it"; "equal-car sessions contribute nothing" |
| E8 | `session-levels` | `levels` → `session-levels.base` (each track), `session-levels.tauW`, `session-levels.difficultySlope` (block) | linear with τ grid (E4's) | the rounds' field levels with every offset fixed, by track and lobby difficulty, one marginal-likelihood fit with τ_S fixed; human laps across lobbies as further data on the slope | `session-levels.tau-session`, `car-pace.offset`, `driver-pace.offset` (AI stage), `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | recover slope −0.0008 per point; "all sessions at one difficulty: difficultySlope unknown('insufficientData')" (math §9.5) |
| E9 | `driver-pace` | `difficulty-slope` → `driver-pace.difficultySlope`; `race-mode` → `driver-pace.raceMode` | pooled; pooled | the trend of a driver's round levels against lobby difficulty across rounds; race pace against push pace across rounds with both | `session-levels.levels`, `driver-pace.offset`; + `difficulty-slope` | `laps` | "one difficulty only: the deviation stays at the global slope ± τ"; "race mode from rounds with both kinds only" |
| E10 | `tyre-warmup` | `lap-1`, `lap-2` → `tyre-warmup.lap1`, `.lap2` | pooled | a set's first two laps against the driver's later laps on it; after a stop only the out-lap from the first mini-sector boundary after pit exit (F7's stretch end) | every pace estimator above, `driver-pace.race-mode` | `laps`, `miniSectors` | "the out-lap part inside the stretch never enters"; held-out by role (§7a) |
| E11 | `driver-pace` | `offset` → `driver-pace.offset` | pooled | AI frames: the driver against its rating-and-car prediction, push sessions only; human frames: human laps against the same car's prediction, AI values fixed | `car-pace.offset`, `rating-slope.*`, `tyre-pace.*`, `track-evolution.fuel-evolution` | `laps` | "a handover's human laps never move the AI driver's value" (Review focus 2); "races never teach offset"; recover AI τ 0.0040; "a person with 2 sessions keeps a wide spread (τ.human own prior)" |
| E12 | `wear-factors` | `tyre` → `wear-factors.tyre`; `track-correction` → `wear-factors.trackCorrection`; `track-correction-<id>` × 9; `driver` → `wear-factors.driver` | linear in logs; pooled | the AI field against 70/usableLife over every track (mean of four corners); the field on one track against the tyre factor; per compound; the driver against the field, same session and compound | –; `tyre`; `track-correction`; `tyre` + corrections | `laps` | "the mean-of-four-corners measure only"; recover AI field 0.64; "AI drivers' parent is ai-wear-1" |
| E13 | `wear-terms` | `drying` → `wear-terms.dryingPerS`; `heat` → `wear-terms.heatPerC`; `neutralised-sc|vsc` → `wear-terms.neutralised.<c>` | linear in logs | drying laps; inter carcass heat; SC and VSC laps (`lap-classes`) | `wear-factors.*` | `laps` | keep `dryingPerS` (per s of wetness; the ms/s conversion is in `estimate`, tested: "wetness in ms enters as seconds"); "a lap with < 2 s neutralised is green" |
| E14 | `fuel` | `base` → `fuel.base`; `sc-burn`, `vsc-burn` → `fuel.sc`, `fuel.vsc`; `burn-factor` → `fuel.burnFactor` | normal; normal; pooled | field burn on green laps; on neutralised laps; the driver against the field (own feed, Q4 B) | –; `base`; `base` | `laps` | "the formation lap burns nothing" (deferred item 28); "fuel hidden by realism is skipped, never read around" |
| E15 | `race-hazard` | `sc`, `vsc` → `race-hazard.sc`, `.vsc`; `sc-duration`, `vsc-duration` → `.scLaps`, `.vscLaps` | rate; rate | SC and VSC periods over race laps of exposure; their durations | – | `laps` | "a VSC that turns into an SC counts one VSC and one SC"; the track file's hazard shape stays the consumer's (C4), no new keys |
| E16 | `incident-rates` | `retirement` → `.retirement`; `big-mistake` → `.bigMistake`; `big-mistake-size` → `.bigMistakeSize` | rate; rate; robust | retirements over laps driven; `mistakes`' losses over 5 s or classified events over laps; their sizes | – | `laps` | "a retired span opening after the race is finished is no retirement"; `mistakes` is a calculator, not an estimator: `measure` runs F6's pure fold (`packages/analysis/src/mistakes/fold.ts`) over the slice's projection (C45), never `mistakes`' live output |
| E17 | `race-interaction` | `pass-difficulty` → `race-interaction.passDifficulty`; `racecraft` → `race-interaction.racecraft` | logistic (raw, quick); pooled | the field's passes per braking zone against the pace delta (raw laps of the session); the driver against the field | –; `pass-difficulty` | `laps` | "AI racecraft's parent is ai-racecraft-0"; quick (raw values) |
| E18 | `imperfection` | `distribution` → `imperfection.scale`, `imperfection.shape` (block) | robust over raw losses (quick) | per mini-sector losses against the driver's own reference (F6's fold over the slice, as E16) | – (ruling: F6's losses are against the driver's own reference; no model value enters) | `miniSectors` | "a one-sided distribution: no negative losses"; "neutralised and traffic losses never enter" |
| E19 | `wet-pace` | `slope` → `wet-pace.slope`; `kappa` → `wet-pace.kappa` | linear; pooled | wet laps against the dry prediction (field); the driver against the field on the same laps | every pace estimator, `tyre-warmup.*` | `laps` | "the slick's slope stays 1 exactly (slick-wet-1)"; "one tyre class only: crossover-relevant slope unknown('insufficientData')" |
| E20 | `track-wetness` | `wetting` → `.wetting`; `drying` → `.drying` | normal | wetness changes per lap against the weather (rain samples) | – | `laps` | **today's number:** `weather-paths/constants.ts` (8500, 3000 ms per lap) as `--against` |

---

## Wave 1: the consumers (after P0; in parallel with the estimators)

### Every consumer task

- **Owner:** `PITWALL_WORKER_UNIT=<unit>`. **Files:** Create `packages/analysis/src/<unit>/from-profiles.ts`; Test `packages/analysis/test/<unit>/from-profiles.test.ts`.
- **What it builds:** the unit's computation on refined values (`<estimator unit>-refined` outputs, typed by F8's `<Unit>Refined`), as pure functions the unit does **not** call yet; its `reads` and `cadence` unchanged. Plan 3's I1 switches each unit to its new path (one quantity group at a time).
- **Values per role** only through `profileFor(view.profiles, role)` and the refined output's `byProfile` (C39, C43); no consumer combines a profile value with live data itself (M8 does).
- [ ] **Test phase:** the row's tests, with refined outputs built from fixtures (never real profile files, C84). FAIL; commit `test(analysis): <unit> on profiles (race model C<n>)`.
- [ ] **Implement phase:** PASS; commit.

| Task | Unit(s) | New path (in `from-profiles.ts`) | Reads (refined) | Tests |
|---|---|---|---|---|
| C1 | `lap-model` (+ `shared/forecast-field/`, delegated: `lap-model-params-from-profiles.ts`, and `weekend-pace`) | `lapTimeOnProfiles(v: LapValues, s: LapState): Ms` = design §1's formula in % of lap (`T·(1 + W + E + evo + C_c + u_c + p_d + u_d + δ_diff·(D − 90)[AI] + m_d[race] + offset_k) + loss_k·wear% + warm_k(age) + (slope_k + κ_d)·w + γ·fuel`); `lapValuesOf(profiles: DeepReadonly<ProfilesView>, refined: Record<string /* unit */, RefinedValues>, car: CarId, role: 'ai' | 'human'): Known<LapValues>` and its wrapper `lapValuesFor(view, car)` (roles → refined values); weekend-pace's prior from `driver-pace`/`car-pace` refined values instead of `degradation.nuMsPerLap` | `session-levels`, `car-pace`, `driver-pace`, `tyre-pace`, `tyre-warmup`, `wet-pace`, `track-evolution` | "hand-computed lap at Austin values to 1 ms"; "the warm-up term applies on a set's laps 1 and 2 and, after a stop, only outside the stretch"; "AI difficulty term only on AI frames"; "race mode only in races"; "an unknown value gives unknown, never 0" (C3) |
| C2 | `pit-loss` | `pitLossesFromProfiles(view): PitLosses` (same `PitLosses` type, so crossover, rejoin, pit sweep and strategy need no change): `lossMs` = refined lane loss + refined stop time of the stopping car's driver role, `inLapShare` refined | `pit-loss`, `pit-stop` | "same shape as today's PitLosses"; "no (n·median + 2·prior)/(n + 2) left in the new path"; "SC stops use the SC lane loss" |
| C3 | `tyre-model` (+ `degradation`, `tyre-wear`, `stint-analysis`, delegated reads) | `wearRateFromProfiles(view, car, compound): Known<{ ratePct: number; sd: number }>` = 70/usableLife × tyre factor × track correction (per compound) × driver factor, wetness and neutralised terms in logs (math §2.2); replaces `profileK` and `humanWearFactor`/`aiWearFactor` in the new path | `wear-factors`, `wear-terms` | "an AI driver with no data wears at the field rate × corrections"; "the 3-lap/5 % switch is gone from the new path"; "wear % is the mean of four corners" |
| C4 | `race-hazard` (+ `sc-call` reads unchanged) | `raceHazardFromProfiles(view): RaceHazard` (same type): per-lap SC and VSC chances from the refined rates, the track file's shape (lap 1, by-fraction bins) kept as the shape, durations from refined `scLaps`/`vscLaps` | `race-hazard` | "same RaceHazard shape"; "a track without a track file gives unknown('notApplicable')"; "the lap-1 chance follows the file's shape scaled to the refined rate" |
| C5 | `race-interaction` | `passCurveFromProfiles(view, pair): PassCurve` (same type): level from refined `passDifficulty` and both drivers' racecraft, slope unchanged | `race-interaction` | "same PassCurve shape"; "no shrinkEpisodes (20 pseudo-episodes) in the new path" |
| C6 | `driver-noise` | `noiseFromProfiles(view, car): CarNoise` (same type): the symmetric σ replaced by the refined one-sided imperfection distribution, big events and retirements from `incident-rates` | `imperfection`, `incident-rates` | "imperfection never negative"; "no 8-lap shrink in the new path"; "same CarNoise shape (σ, ρ fields documented as derived from the distribution)" |
| C8 | `track-wetness` (+ `weather-paths`, delegated) | `wetnessRatesFromProfiles(view): Known<{ riseMsPerLap: number; fallMsPerLap: number }>` replacing `WETNESS_RISE_MS_PER_LAP`/`WETNESS_FALL_MS_PER_LAP` in the new path | `track-wetness` | "with refined values equal to 8500/3000 the weather paths equal today's"; "unknown rates give unknown" |

---

## Wave 2 (after their dependencies)

### Task M7: learning (worker, `apps/bridge/src/profiles/learn/`; after M6 and M12; implement after M8)

**Scope:** `apps/bridge/src/profiles/learn/` (new), `apps/bridge/src/profiles/store.ts` (`learn.preview|save` leave `PLAN_2`; stored-session lookup for refs, M4 Q5), `apps/bridge/src/cli/commands/profiles.ts` (subcommands `learn`, `preview`), `apps/bridge/src/cli/serve.ts` (delegated: publish `profiles.preview`), tests `apps/bridge/test/profiles/learn/`.

**Interfaces:**
- Consumes: M12's `readStoredSlices` (own feeds, Q4 B; association from M6's `finalAssociation`); M1's `chainOrder`; M3's `rounds`, `isDriven`, `finalBasis`; M2's `rubin`, `driftWeight`; M4's `saveLearned`, `markStale`, `stats`; every registered `Estimator` (from `FEATURES`).
- Produces:
  ```ts
  export type LearnRequest = { profiles: ProfileId[] | 'all'; sessions: SessionRef[]; exclude: SessionRef[] };
  export type LearnPreview = NonNullable<ProfilesPreview> & { flags: { session: SessionRef; z: number }[]; unknown: { key: EntryKey; why: 'insufficientData' }[] };
  export function learn(req: LearnRequest, deps: LearnDeps): Promise<LearnPreview[]>;     // runs in a worker thread (C58, C61): never on the frame thread
  export function save(preview: string /* fingerprint */, store: ProfileStore): { ok: true } | { ok: false; reason: 'stalePreview' | 'unknownPreview' };
  ```
- **The run** (design §9, math §9): `chainOrder` over the registered estimators (entries declared from the ratings file have none, P0); per estimator: per session `measure` (statistics cache by estimator id, version, `SessionRef`, feed car, rules version; C32), drift weighting `driftWeight` per session by age in sessions driven, `combine`, `estimate` with `prior` = the profile values being learned (fromValue of their current resolution) and `read` = earlier estimators' **new** values of this run; multiple imputation (`rubin`, m = 20 draws of the read values from their own spread + sensitivities, seeded by the request's fingerprint) gives `own`, `total`, `sensitivities`; one-profile learning holds every other profile at its saved values (the car block learns all cars together).
- **Guards** (basis-profiles-planning §2): sessions of an open round never (M3 `rounds`, with M11-fix's sidecar rule); excluded sessions; equal-car sessions for car and level entries; values hidden by realism skipped; a session counts for age only if driven (`minCleanLaps`); a session learned before a round named it counts as history (its provenance kept); the identifiability check (math §9.5): a coefficient whose input never varied → `unknown('insufficientData')`, never saved as a number; a session whose own estimate is > 3 total spreads off is flagged.
- Provenance on save: sessions, read fingerprints, `against` from `ZERO_POINTS` in force, game version, estimator version, date (M4's `ValueSource`).

- [ ] **Test phase** (temporary data dir, synthetic stored sessions through the storage writer): "learn then save writes learned values with provenance; a second learn with nothing new changes nothing"; "a session of an open round is skipped with skipped: openRound"; "two feeds learn once" (Review focus 5); "AI stage before humans: a person's laps never move an AI value"; "one-profile learning holds the others at their saved values"; "the car block learns all cars together"; "an input that never varied gives unknown, not a number"; "save of a stale preview is refused"; "a learned value whose read value changed is flagged stale, its statistics kept"; "multiple imputation: own < total and the sensitivity to a read value recovers a planted slope"; budget `learn.budget.test.ts`: one profile over 30 synthetic sessions ≤ 6 s (the 60 s target on the check data dir is measured by the supervisor and logged). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.
- [ ] **Supervisor after implement:** `pnpm pitwall profiles learn all --from-neutral --json <ledger>/learn-all.json` on the check data dir (stores nothing outside the check data dir); duration and peak memory in the run log; the learned values against `expected` in the report.

### Task M10: score with given profiles (worker, `apps/bridge/src/cli/commands/score.ts`; test any time, implement after M5 and M7)

**Interfaces:**
- CLI: `pitwall score <file> [--profiles <snapshots.json>] [--defaults <estimatorId>[,…]] [--leave-out-learn]` (C47's diagnostic rule: stores, publishes and writes nothing; no sidecar). `--profiles`: a `RunSnapshots` file in place of the recording's snapshot sidecar; `--defaults`: the named estimators' entries set back to their declared defaults in every snapshot used; `--leave-out-learn`: learn every profile from every complete stored race except the recording's own round (M7's `learn` with `exclude`), then score with that snapshot (the accuracy target's runner, design §16). The session's final association applies (M6).
- `pitwall score` keeps its output format (F4's breakdown included).

- [ ] **Test phase:** "--profiles replaces the snapshot sidecar for the run and writes no file"; "--defaults sets only the named estimators' entries back"; "--leave-out-learn never learns from the recording's own round"; "without the flags, the output equals today's". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task X1: the closure check (worker, `apps/bridge/src/profiles/closure/` + `packages/analysis/src/shared/closure/`; after C1 and M12)

**Interfaces:**
- `packages/analysis/src/shared/closure/`: `export type WindowKind = 'stop' | 'stintStart' | 'neutralised' | 'start'`; `export function windowsOf(projection, lapClasses): Window[]` (a stop's in- and out-lap; a stint's first 3 laps; an SC or VSC phase; laps 1–2 of a race); `export function closure(slice, values: (car: CarId, role: 'ai' | 'human') => Known<LapValues>, windows): ClosureRow[]` (the CLI passes C1's `lapValuesOf` over the check data dir's resolved values, `readProfiles` + `resolvedOf`, as `byProfile`) with `ClosureRow = { window: WindowKind; car: CarId; residualMs: number; fieldResidualMs: number; entries: EntryKey[] }` (what happened minus the model's terms summed, also against the field's same laps; `entries` = the window's covering entries, a fixed table per kind).
- CLI `pitwall profiles closure [--track id] [--json out]`: per window kind and track, mean residual ± SE against the field; reads stored projections through M12's `readStoredSlices`; stores nothing; refuses beside a bridge (M12).
- [ ] **Test phase:** "a synthetic race with the warm-up term left out shows the residual in stintStart and stop windows only"; "a stop's lane loss counted twice shows in the stop window"; "neutralised laps are their own window"; "a perfect model gives residuals within noise". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. **Supervisor:** one run on the check data dir, report in the run log (the overnight finding, research 26 §7c, should show in `stop` and `stintStart` today).

### Task C7: the chained Monte Carlo draw (worker, `packages/analysis/src/shared/chained-draw/` + `race-forecast`; after C1 and the consumer types)

**Interfaces:**
- `ChainedValue` (domain, P0) = `{ key: EntryKey; profile: ProfileId; value: number; own: number; df: number; sensitivities: Record<string /* '<profile>|<key>' */, number>; block?: { id: string; covariance: Record<EntryKey, number> }; tauSession?: number }`;
  `export function drawChain(values: readonly ChainedValue[] /* chain order */, rng: Rng): Float64Array`: `draw_i = v̂_i + Σ_j s_ij·(draw_j − v̂_j) + own_i·z_i` (z Student-t with df, normal for df 0 = declared default), a block jointly from its covariance (Cholesky), plus `u_v,s ~ 0 ± tauSession` per value; one seeded sub-stream per race index (`streamOf` of `race-forecast/draws.ts`, a new `PURPOSE.profiles`).
- `race-forecast/field.ts` `createField`: when `start.profileDraws` is present (P0's optional `StartingPoint` field), each car's pace and wear come from the drawn values through C1's `lapTimeOnProfiles` and C3's `wearRateFromProfiles`; absent (every run in Plan 2), today's draws unchanged. The DP uses point values (design §12).
- [ ] **Test phase:** "only own spread enters: a value with own 0 and total 1 draws exactly v̂ + its sensitivities' share"; "a high β draw moves the car values computed from it by s_ij"; "a block draws with its covariance (sample covariance within 5 % over 20 000 draws)"; "Student-t tails for df 3"; "same seed and race index: same draws; another index: independent"; "without profileDraws createField equals today's" (determinism hash of a fixture); budget ≤ 0.2 ms per simulated race for 200 values. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

---

## Handoff tasks (supervisor)

### Task H3: the handoff for Plan 3's writer (at the ready marker)

Run as soon as M5, M6, M7, M10, X1 and C7 are merged.

- [ ] Write `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-3.md` with Plan 1's H1 sections: integ head and merges; every interface as built with differences and rulings; open questions for the user; what is still running; the check reports so far (held-out per estimator, plain and from-neutral, against expected; closure; learn-all; peak memory); for Plan 3: the switch order of I1 (pace + lap model; tyres together with the stop: E2 and E10 switch on together, research 26 §7c; fuel; hazards, interaction, imperfection; the Monte Carlo through `profileDraws`; wet), each guarded by `pitwall score`; the migration list of I2 (contract change §5: seat links into M6's corrections, calibration sets and driver profiles into profiles, old sidecars decoded).
- [ ] `progress.json`: `plans[1].ready.reachedAt`; republish; commit on main; tell the user: "Plan 3 can be written now in a new session: start it with the handoff file."
- [ ] Memory `sp4-sections.md`: current state, the handoff path.

### Task H4: close Plan 2 (after the last merge)

- [ ] Supervisor test (minor change, C82): `packages/analysis/test/shared/entries-estimators.test.ts`: "every entry's estimator is registered by a feature, except entries declared from the ratings file"; "every registered estimator's entries are the catalogue's for its id".
- [ ] Run log rows, rulings, follow-ups; the handoff file's final state; `pnpm test:ui` once for M9 (screenshots shown to the user once).
- [ ] `progress.json` Plan 2 `done`; republish; commit on main; memory updated; stop.

## Order and parallelism

P0 first. Then M8 and M12 (wave 0). After P0: M5, M6, M9, every consumer, and every estimator's test phase; estimator implement phases after M8 merges; merges in chain order (each E row's reads). M7 after M6 and M12 (implement after M8; its supervisor run after at least E1–E3 are merged, so something learns). M10 after M5 (implement after M7). X1 after C1 and M12. C7 after C1 and C3. Ready marker (M5, M6, M7, M10, X1, C7) → H3. Last merge → H4. At most 8 workers at once; priority as in "How this plan runs" point 6.
