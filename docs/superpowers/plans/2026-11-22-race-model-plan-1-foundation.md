# Race model on profiles, Plan 1 of 3: the foundation

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, adapted to this repo: every worker task runs as two separate `claude` processes (C82), a test worker, then an implement worker, each in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE` (CLAUDE.md "Workflow"). Briefs follow `docs/tasks/_template.md`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** everything the estimators and their readers build on exists on the integration branch: the profile types and contracts, the ratings file, the entry catalogue with an output skeleton per estimator unit, storage schema 8, the engine's estimator registry and `view.profiles`, the shared statistic families, slices, rounds and conditions, the bridge's profile store, the held-out check harness, plus four independent pieces (forecast-score's breakdown, the mistake detector, the stretch helper, the panel mockups).

**Architecture:** one sub-project on one integration branch `race-model/integ`, three plans written one after another (this one; Plan 2: estimators, consumers, checks; Plan 3: integrate, migrate, accept), one acceptance gate at the end of Plan 3. Today's model stays in place and running: nothing in this plan changes what a race shows (`view.priors`, `view.drivers`, calibration sets and driver profiles stay until Plan 3's I2, contract change §5). The build order and why: the dependency graph page https://claude.ai/artifact/9YB2aeARC9AJL9LpPHWQMT (generator `~/dev/personal/pitwall-research/race-model-plan-2026-11-22/graph.py`).

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5 (mockups only here).

**Spec:** contract changes 2 and 3 (population profiles, driver defaults; approved 2026-11-22); `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (revision 2, approved 2026-11-22), `docs/superpowers/specs/2026-11-22-race-model-math.md` (formulas; §3, §4.3, §8, §9, §11 matter here), `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` (decisions R1–R13), `docs/specs/2026-11-22-basis-profiles-planning.md` §2, research 26 (§7b, §7c: the stretch measure and the overnight lesson). Contract: `docs/architecture.md` (C62, C62a, C62b, C62c, C12a, C31, C39, C41, C43, C47, C54, C58, C60, C61, C76, C78, C80, C81, C84, C86, C88) and `docs/superpowers/specs/2026-11-22-race-model-contract-change.md` §5.

## How this plan runs (read first; the session that wrote it is gone)

1. **Read:** `CLAUDE.md`, `docs/architecture.md`, this plan, the design and math documents above (the sections named), `docs/superpowers/plans/2026-11-22-race-model-run-log.md`, and memory `sp4-sections.md` and `race-model-review-decisions.md`.
2. **Integration branch:** `git branch race-model/integ main` (once; if it exists, `git merge main` into it first). Worktrees `../pitwall-wt/rm-<task>` on branches `race-model/<task>` from `race-model/integ`; `pnpm install && pnpm gen` in each (a fresh worktree without `pnpm gen` fails with `ERR_MODULE_NOT_FOUND` on `index.generated.ts`).
3. **Ledger (gitignored, survives reboots):** `.superpowers/sdd/2026-11-22-race-model/` with `launch.sh`, `briefs/`, `reports/`, `status.tsv`. Never only in the scratchpad (memory: save everything on stop).
4. **Workers:** `cd ../pitwall-wt/rm-<task> && PITWALL_PHASE=<test|implement> PITWALL_WORKER_SCOPE=<folders> [PITWALL_WORKER_UNIT=<unit>] PITWALL_FIXTURES_DIR=/home/nklx/dev/personal/pitwall/recordings claude -p "$(cat <brief>)" --permission-mode acceptEdits --allowedTools "Read" "Edit" "Write" "Glob" "Grep" "Bash(pnpm:*)" "Bash(git add:*)" "Bash(git commit:*)" "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" "Bash(ls:*)" "Bash(grep:*)" "Bash(sed -n:*)" "Bash(head:*)" "Bash(tail:*)" "Bash(wc:*)" > <ledger>/reports/<task>-<phase>.md` (each pattern its own quoted argument; the final message is the report). At most 8 workers at once; every brief says `vitest --maxWorkers=3`; check `free -g` ≥ 6 GB before launching (memory: limit parallel compute).
5. **Per task:** test worker commits failing tests → supervisor reads the report → implement worker (brief names the test commit and the supervisor's rulings) → `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support '**/gallery.ts'` empty → `pnpm check` on the task branch → merge `--no-ff` into `race-model/integ` → the review question of C89 (memory: THE REVIEW RULE) → a row in the run log → **update the progress page** (below).
6. **Progress page** (https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt; procedure in `docs/superpowers/plans/race-model-progress/README.md`): after every state change of a task (test committed, implement started, merged), edit `docs/superpowers/plans/race-model-progress/progress.json` (the task's `state`: `todo` → `test` → `implement` → `review` → `merged`; `updated` to the current time), commit it on main (docs only, `pnpm vitest run test/docs/agent-docs.test.ts`), and republish with `publish_files` (slug and the current `base_version` from `get_artifact`; files `index.html` and `progress.json` from that folder). The page shows the **ready marker** of each plan: the moment the next plan can be written.
7. **The ready marker of this plan:** when F1, F2, F5, F8, M1, M2, M3, M4 and M11 are merged, run **Task H1** at once (the handoff for Plan 2's writer) and tell the user that Plan 2 can be written in a new session while F3, F4, F6 and F7 finish. Plan 2 names only these tasks' interfaces, plus F6's and F7's, which this plan fixes in advance.
8. **The end of this plan:** **Task H2**, after the last merge. Then stop; the user clears the session.
9. **Stop for the user only at:** F3 (mockup approval), a contract gap (C0), a failed review that cannot be fixed within the contract, or a test level that cannot pass. Everything else is ruled by the supervisor and logged (`Ruling:` lines in the run log).

## Global constraints

- The contract binds every change (C0); a need it blocks is a contract gap, reported under "Contract gaps", never worked around.
- Supervisor-owned files (C78): `packages/domain/**`, the contracts package except a unit's own topic files, the engine core, every `package.json`, the lockfile, root configs, generated indexes, `data/tracks/**`, `data/ratings/**`. F1, F5 and F8 are the supervisor's (C81: contracts before any test agent). A worker that needs a change there lists it under "Requested changes to supervisor-owned files".
- Nothing in this plan changes a run's output: no unit reads `view.profiles` yet except tests; `pnpm test:acceptance` is not run until Plan 3 (one gate, C88), but `pnpm check` runs before every merge.
- No test reads profile files, the statistics cache, storage or `PITWALL_DATA_DIR` other than a fresh temporary directory it made (C84). Real data only as segments ≤ 1 MB.
- Research and check scripts read stored sessions as projections (`projectionOfLog(logOfRows(rows))`), never the `facts` table directly (research 26 §0).
- Names that already exist and mean the old mechanism (do not reuse): `DriverProfile`, `ProfileEntry`, `ProfileSnapshot`, `view.drivers`, `drivers.*` topics, `packages/engine/src/calc/profiles.ts`, `apps/bridge/src/drivers/`. The new mechanism uses `Profile`, `ProfileValue`, `EntryDeclaration`, `RunSnapshot`, `view.profiles`, `profiles.*` topics, `packages/engine/src/calc/estimators.ts`, `apps/bridge/src/profiles/`.
- **Profile data names a session by `SessionRef`** (`packages/domain/src/basis.ts`: session uid + weekend id, as C62 names sessions), never by `StoredSessionRef` (`drivers.ts`: it includes the feed and belongs to the old mechanism). Everything saved in profile files (provenance, exclusions), the preview, the actions and the association corrections use `SessionRef`, so one session stored by two feeds is one reference. Only the statistics cache, which is not user data, also records the feed whose projection it read. Which feed a session is read from: the feed with the most laps (as the research scripts), one rule in M3 (`feedOf(rows)`).
- Entry keys are `<unit>.<name>[.<qualifier>]` and never change meaning or unit (a changed meaning is a new key). Pace offsets in % of lap (fractions, `pctLap`), wear and rates in logs where the estimator says so, everything else in the units of C4.
- Commits: conventional (`feat(domain): …`), ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never `git commit -a` on main; never force-push.

## Review focus

1. **A hand-edited or broken profile file** (bad JSON, an unknown key, a value outside its entry's range): the store loads every other profile, keeps the broken file untouched, reports it once as a `system` insight-style log line, and resolves that profile to declared defaults. Pinned in M4 (`store.test.ts`, "a broken file").
2. **A stored session without a basis sidecar** (recordings before SP4.3e): its start basis is NULL in storage, and its round falls back to its own weekend's earlier sessions (C62), never to nothing. Pinned in F2 (`storage-writer.test.ts`, "no basis sidecar") and M3 (`rounds.test.ts`, "no start basis").
3. **An AI driver the ratings file does not know** (a replacement driver): a default profile is still created; its `rating.*` values are `unknown`, not 0 (C3). Pinned in F5 (`ratings-files.test.ts`) and M4 (`store.test.ts`, "unrated AI driver").
4. **A flashback that voids a `snapshotChosen` decision:** `view.profiles` falls back to the snapshot before it (C27a). Pinned in M1 (`run-snapshot.test.ts`, "a voided decision falls back").
5. **One session stored by two feeds:** rounds, held-out checks and statistics count it once (by session uid + weekend id), using one feed's projection. Pinned in M3 (`rounds.test.ts`, "two feeds") and M11 (`check.test.ts`, "two feeds count once").

---

## Wave 0 (start at once; F1 first, the rest in parallel)

### Task F1: types and contracts (supervisor)

**Files:**
- Create: `packages/domain/src/profiles.ts`, `packages/domain/src/ratings-file.ts`, `packages/domain/src/mistakes.ts`, `packages/engine/src/calc/estimator-types.ts`
- Modify: `packages/domain/src/records.ts` (`DecisionRecord`), `packages/domain/src/index.ts`, `packages/engine/src/readers.ts` (export the estimator types)
- Modify (the view's type ripple, a C82 port the supervisor makes in one commit, tests and code together): `packages/engine/src/calc/types.ts` (`EngineView.profiles: Known<DeepReadonly<RunSnapshot>>`), `calc/scheduler.ts` (`SchedulerInput.profiles: DeepReadonly<RunSnapshots> | null`, and a stub that always gives `unknown('notApplicable')`; M1 replaces the stub), `calc/as-of.ts` (`AsOfView` carries `profiles`; `asOfNow` copies it, `asOfStored(session, ctx, profiles = unknown('notApplicable'))`), and every place that builds a `SchedulerInput`, an `EngineView` or an `AsOfView`: `apps/bridge/src/pipeline/{session-processor,feed-pipeline}.ts` pass `profiles: null` (until M5 in Plan 2 builds real snapshots), `test-support/builders` (`NO_PROFILES = null`, `engineView({ profiles? })`), and the test helpers and tests that build them (`rg -l "priors: " packages apps test-support`: `packages/engine/test/**`, `packages/analysis/test/race-hazard/support.ts`, `apps/bridge/test/features/*/`, …).
- Create: `packages/contracts/src/topics/profiles.list.ts`, `profiles.values.ts`, `profiles.preview.ts` (global, owner `core`), `profiles.active.ts`, `profiles.association.ts` (feed scope, owner `core`)
- Modify: `packages/contracts/src/ui/types.ts` (the actions below)

**Types (exact; the comments are part of the deliverable):**

```ts
// packages/domain/src/profiles.ts
export const PROFILE_TYPES = ['track', 'car', 'tyre', 'driver'] as const;
export type ProfileType = (typeof PROFILE_TYPES)[number];
/** `track:<trackId>`, `car:<teamId>`, `tyre:<actualCompound>` (game id, inter 7, wet 8), `driver:ai:<driverId>`, `driver:person:<slug>`; the population profiles (contract change 2) `track:population`, `car:population`, `tyre:population`, `driver:ai-population`, and `driver:defaults` (the root of the driver profiles: contract change 3). */
export type ProfileId = string;
/** `<unit>.<name>[.<qualifier>]`; never changes meaning or unit. */
export type EntryKey = string;
export const SESSION_KINDS = ['practice', 'qualifying', 'race'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
/** The closed condition list (C12a). */
export const CONDITIONS = ['wetness', 'neutralisation', 'sessionKind', 'raceDistance', 'aiDifficulty', 'equalCars'] as const;
export type EntryUnit = 'ms' | 'pctLap' | 'share' | 'factor' | 'logFactor' | 'msPerPct' | 'msPerMs' | 'kgPerLap' | 'perLap' | 'perPoint' | 'count';
/** Which kind of profile holds a value: an estimator declares its parents per kind (contract change 4), never by the frames a car is driven in this lap. */
export type ProfileKind = 'track' | 'trackPopulation' | 'car' | 'carPopulation' | 'slick' | 'inter' | 'wet' | 'tyrePopulation' | 'aiDriver' | 'aiPopulation' | 'person' | 'driverDefaults';
/**
 * A value's parent for one kind of profile, declared by its estimator (contract change 4; math §4.2 row by row): a key in a profile (`self`: the same profile; the
 * key may differ: a track's wear correction per compound → its overall correction; an AI driver's difficulty slope →
 * the AI population's `session-levels.difficultySlope`); `rating`, AI drivers only: rating slope of the session kind ×
 * (`ratings.pace` − `r_ref`), applied by the owning estimator (a game input, design §5); or `null`: a root resting on its
 * declared default. A family value (the slick family) is the each-entry's own key in the population profile.
 */
export type ParentRef = { profile: ProfileId | 'self'; key: EntryKey } | { rating: true } | { zeroPoint: string } | null;
/**
 * A zero point (design §6, math §6.1): a constraint that fixes the frame values are learned in, never a stored value.
 * Defined in one place (`ZERO_POINTS`, F8), kept exactly by every estimator whose entries it concerns (C86, M1).
 * `on`: one profile (C3's fresh offset = 0) or a kind (a slick's wet slope = 1), kept exactly; the mean over a fixed
 * reference set, kept exactly, only where values would otherwise be inseparable (Σ C_c = 0 against the track base T);
 * or `asParentOf` a kind: not a constraint but the exact parent its values shrink toward (the AI drivers' wear factor
 * toward 1, their racecraft toward 0, a track's wear correction toward 1), so a new profile with no data sits at the
 * zero point ± τ_between and moves no other profile. As a parent (`{ zeroPoint: id }`) it is the exact
 * value with spread 0, so a value with no data of its own is the zero point ± its between spread.
 */
export type ZeroPoint = { id: string; key: EntryKey; value: number; on: { profile: ProfileId } | { kind: ProfileKind } | { meanOver: ReferenceSet } | { asParentOf: ProfileKind }; note: string };
/**
 * The fixed set a mean-over zero point averages over: never "every profile of a kind", which grows whenever a profile is
 * created (My Team, an F2 car) and would shift every learned value without an error. Profiles outside the set are
 * measured in its frame and never move it. The set belongs to a game version (a season pack adding an eleventh team
 * changes it only at a version change, already a deliberate drift break, design §2, §9); every learned value records
 * the set's version in `against`.
 */
export type ReferenceSet = { kind: ProfileKind; version: string; members: readonly ProfileId[] };
/** One entry, declared by its owner unit (C62a). */
export type EntryDeclaration = {
  key: EntryKey; type: ProfileType; owner: string; estimator: string; unit: EntryUnit; range: readonly [number, number];
  /**
   * `each`: the entry exists in every profile of its type, the type's population profiles included (C62a); `population`:
   * it exists only in `holder` (what the profiles below it share: a τ, a family value, a slope).
   */
  scope: 'each' | 'population';
  /** `scope: 'population'` only: the one profile that holds it (`track:population`, `driver:ai-population`, `driver:defaults`, …). */
  holder?: ProfileId;
  /**
   * Driver entries only (required there, absent otherwise): the frames the entry concerns (C62c roles). Each-entry: the
   * frames it acts on and learns from; population entry: the frames it learns from (`both`: every driver's, pooled).
   * `ai` only where the game makes the difference (it rates AI drivers and applies the difficulty to them): F8's guard
   * lists those entries.
   */
  frames?: 'ai' | 'human' | 'both';
  /**
   * The entry's one declared default (C62a): its value and spread when nothing is learned or overridden, the same for
   * every profile of the type, except that a value a committed file holds per thing comes from that thing's file (C62b):
   * a track's from its track file, an AI driver's from the ratings file; a thing whose file lacks it gets
   * `unknown('notApplicable')`. Differences between kinds (AI against human) are learned, never declared.
   */
  declared:
    | { value: Known<number>; spread: number; from: { kind: 'game' | 'literature' | 'research' | 'neutral'; note: string } }
    | { file: 'track' | 'ratings'; field: string; spread: number; from: { kind: 'file'; note: string } };
  /** What our own research found (math §15, research 19–26): never used by the model, only by the checks that learning rediscovers it. */
  expected?: { value: number; spread?: number; source: string };
  /**
   * Which spreads the entry has, each its own population entry, never stored inside a value:
   * `round`, `session`: how its value varies between rounds and sessions (math §3.1) → `<key>.tauRound`, `<key>.tauSession`;
   * `between`: how profiles of one kind differ around their parent, what an estimator shrinks with (math §4.2–4.3) →
   * `<key>.tauBetween`. Held by the type's population; for driver entries two of each, `.ai` (holder
   * `driver:ai-population`, AI frames) and `.human` (holder `driver:defaults`, human frames), e.g.
   * `pit-stop.stopMs.tauBetween.human`. F8 declares them from these flags.
   */
  levels: { round: boolean; session: boolean; between: boolean };
  teaches: readonly SessionKind[];
  conditions: readonly (typeof CONDITIONS)[number][];
};
export type ValueSource =
  | { kind: 'declared'; from: string }
  | { kind: 'learned'; sessions: SessionRef[]; reads: Record<EntryKey, string>; /** the zero points and reference-set versions it was learned in, e.g. `car-sum-0@f1-25-teams` (a zero-point parent is recorded by its id: `ai-wear-1`) */ against: string; gameVersion: string | null; estimatorVersion: number; learnedAt: string }
  | { kind: 'override'; note: string };
/** An entry's value in one profile (C62a, math §9.2). Spreads in the entry's unit. */
export type ProfileValue = {
  /** C3: missing = `unknown(reason)`, never null or 0. `at` is always 0 (profile values are not on the race clock). Reasons: `notApplicable` = no source holds a value (an unrated AI driver's rating, a track without its track file, an entry no research has measured); `insufficientData` = learned from too few sessions, or from an input that never varied (math §9.5). When unknown, the spreads are 0 and nothing reads them. */
  value: Known<number>;
  total: number;               // total spread
  own: number;                 // own spread given the values it read (what the chained draw uses)
  df: number;                  // degrees of freedom of the predictive (sessions, not laps)
  spreadKind: 'parameter' | 'predictive';
  sensitivities: Record<EntryKey, number>;
  block?: { id: string; covariance: Record<EntryKey, number> };
  source: ValueSource; stale: boolean;
};
export type Profile = {
  id: ProfileId; type: ProfileType; name: string; createdBy: 'pitwall' | 'user'; drift: number;
  values: Record<EntryKey, ProfileValue>;                      // learned values only
  overrides: Record<EntryKey, { value?: number; total?: number; note: string }>;
  excluded: SessionRef[];
};
/** A part of a session one profile describes (C62c). */
export type ProfileRole =
  | { kind: 'track' } | { kind: 'car'; car: CarId } | { kind: 'tyre'; compound: number }
  | { kind: 'aiDriver'; car: CarId } | { kind: 'humanDriver'; car: CarId };
/** Which profile each role names; index = car slot; `null` human = unassigned (reads `driver:defaults`, C62c). */
export type Association = { track: ProfileId; car: (ProfileId | null)[]; tyre: Record<number, ProfileId>; aiDriver: (ProfileId | null)[]; humanDriver: (ProfileId | null)[] };
/** Every profile resolved, drift-widened at session start and frozen (C62a, C38). */
export type RunSnapshot = { fingerprint: string; values: Record<ProfileId, Record<EntryKey, ProfileValue>>; start: Association };
/** The snapshot sidecar `<recording>.snapshot.json`. */
export type RunSnapshots = { start: string; snapshots: Record<string, RunSnapshot> };
/**
 * The profile above in the tree (contract changes 3, 4: "above", never "parent"): `track:<id>` → `track:population`, `car:<id>` → `car:population`,
 * `tyre:<id>` → `tyre:population`, `driver:ai:<id>` → `driver:ai-population` → `driver:defaults`, `driver:person:<slug>` →
 * `driver:defaults`; a root (`track:population`, `car:population`, `tyre:population`, `driver:defaults`) → `null`.
 * Structure only: it never computes a value and is not a parent (parents are the estimators', contract change 4).
 */
export function profileAbove(id: ProfileId): ProfileId | null;
/** The kind of profile an id names (structure only). */
export function profileKindOf(id: ProfileId): ProfileKind;
```

```ts
// packages/domain/src/ratings-file.ts — one file per game version (C62b)
export type DriverRatings = { name: string; idFrom: 'participants' | 'pdf'; overall: number | null; pace: number | null; awareness: number | null; experience: number | null; racecraft: number | null };
export type RatingsFile = { version: string; gameVersions: string[]; source: string; publishedAt: string; drivers: Record<string /* game driver id */, DriverRatings> };
```

```ts
// packages/domain/src/mistakes.ts — the mistake detector's output (F6), read by Plan 2's E16 and E18
export const LOSS_KINDS = ['own', 'contact', 'traffic', 'neutralised'] as const;
export type MiniSectorLoss = { carId: CarId; lap: number; segment: number; at: SessionTime; frame: FrameNumber; lossMs: Ms; kind: (typeof LOSS_KINDS)[number]; big: boolean };
export type MistakesOutput = { byCar: MiniSectorLoss[][]; referenceLaps: number[] };
```

```ts
// packages/engine/src/calc/estimator-types.ts (math §8.1; C31: measure and combine use no read value)
export type EstimatorId = string;
/** One stored or live session as an estimator reads it: its projection and what the final association gives each role. */
export type SessionSlice = {
  ref: SessionRef; feedCar: CarId; kind: SessionKind | 'none'; startedAt: string; projection: Projection;   // feedCar: whose stored projection was read
  settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number> };
  track: Known<DeepReadonly<TrackData>>; association: Association;
  /** frames per car slot that belong to its AI and to its human role (car-driver spans, C17, C26) */
  roleFrames: { car: CarId; ai: FrameRange[]; human: FrameRange[] }[];
};
export type FrameRange = { from: FrameNumber; to?: FrameNumber };
export type ReadValue = (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
/** Values by profile and entry: what `estimate` returns and `fromValue` takes. */
export type ProfileValues = Record<ProfileId, Record<EntryKey, ProfileValue>>;
/**
 * One estimator (math §8.1). Its entries may belong to profiles of different types and to population profiles: each
 * entry carries its own type and scope (F1's `EntryDeclaration`), so the estimator has no type of its own. A block
 * (several entries, `blockBecause` stated) solves all its values at once, across profiles: the cars (Σ C_c = 0), γ with
 * evolution, the levels T (each track), τ_W (track population) and δ_diff (AI driver population) (design §8).
 */
export type Estimator<S> = {
  id: EstimatorId; unit: string; entries: readonly EntryKey[]; blockBecause?: string; isolatedBy: string;
  reads: readonly EstimatorId[]; kind: 'quick' | 'incremental'; version: number;
  /** What each of its values shrinks toward, per kind of profile (C62a, contract change 4); `estimate` applies exactly this, which C86's "no data → parent" property checks. A kind left out: a root on its declared default. */
  parents: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>>;
  /** One session's statistic, over every profile the session's roles name for this estimator; uses no read value (C31). */
  measure(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx): S;
  empty: S; combine(a: S, b: S): S; subtract(a: S, b: S): S; discount(s: S, factor: number): S;
  /** Every profile the statistic concerns, solved together (a block's covariance in each value's `block`); `prior` gives the current values it starts from, `read` the values it fixes. */
  estimate(s: S, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues;
  fromValue(v: Readonly<ProfileValues>): S;
};
export type EstimatorCtx = { config: EngineView['config'] };
```

**Decisions** (`records.ts`, C76): add `{ kind: 'snapshotChosen'; snapshot: string; frame: FrameNumber }` and `{ kind: 'association'; role: ProfileRole; profile: ProfileId | null; frame: FrameNumber }`.

**Topic values:** `profiles.list` `{ profiles: { id: ProfileId; type: ProfileType; name: string; createdBy: 'pitwall' | 'user'; stale: number }[] }`; `profiles.values` `{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue & { resolvedFrom: 'override' | 'learned' | 'declared' }>>; entries: EntryDeclaration[] }`; `profiles.preview` (Plan 2 fills it) `{ fingerprint: string; profile: ProfileId; perSession: { session: SessionRef; own: Record<EntryKey, number | null>; skipped?: 'openRound' | 'excluded' | 'notDriven' | 'equalCars' | 'realism' }[]; next: Record<EntryKey, ProfileValue>; previous: Record<EntryKey, ProfileValue> } | null`; `profiles.active` `{ snapshot: string | null; changedAtFrame: FrameNumber | null }`; `profiles.association` `{ association: Association | null; unassigned: number }`.

**uiActions:** `profiles.person.create { name: string }`, `profiles.override.set { profile; key; value?: number; total?: number; note: string }`, `profiles.override.clear { profile; key }`, `profiles.exclude | profiles.include { profile; session: SessionRef }`, `profiles.learn.preview { profiles: ProfileId[] | 'all'; sessions: SessionRef[] }`, `profiles.learn.save { preview: string }`, `profiles.association.set { role: ProfileRole; profile: ProfileId | null }`, `profiles.association.correct { session: SessionRef; role: ProfileRole; profile: ProfileId | null }`. `ProfileAction = Extract<UiAction, { kind: `profiles.${string}` }>`.

- [ ] **Step 1:** Write the files (`profileAbove` and `profileKindOf` with their test `packages/domain/test/profiles.test.ts`: every id form above, and a cycle-free walk to a root from each); make the type ripple above (no behaviour change: every view's `profiles` is `unknown('notApplicable')`); `pnpm gen:topics`; port every exhaustive switch over `DecisionRecord['kind']` (`rg "case 'basisChosen'" packages apps`) with the two new kinds doing nothing (a port, C82); the bridge rejects the new actions with `{ ok: false, reason: 'notYet' }` until M4 handles them.
- [ ] **Step 2:** `pnpm check` PASS. Commit `feat(domain): profile, entry, run snapshot, ratings and mistake types; profiles topics and actions (C62a, C62b, C62c, C76)` on `race-model/integ`. Progress: F1 merged.

### Task F2: storage schema 8 (worker, `apps/bridge/src/storage/`)

**Files:** Modify `apps/bridge/src/storage/db.ts` (`SCHEMA_VERSION` 7 → 8; `cars` gains `driver_id INTEGER`; `sessions` gains `start_basis TEXT` (JSON `SessionBasis`, NULL without a basis sidecar)), `storage-writer.ts`, `weekend-repository.ts`. Tests: `apps/bridge/test/storage/{db,storage-writer,weekend-repository}.test.ts` (ported and new).

**Interfaces:**
- Produces: `StoredCar` gains `driverId: number | null` (255 → `null`); `StoredSession` gains `startBasis: SessionBasis | null`; `WeekendRepository.finalBasisInputs(key: SessionKey): { startBasis: SessionBasis | null; decisions: DecisionRecord[] }` (the projection's `basisChosen` decisions, C28).

- [ ] **Test phase:** "driver id stored per slot, 255 as NULL"; "start basis stored from the basis sidecar"; "no basis sidecar: start_basis NULL" (Review focus 2); "a schema 7 database rebuilds on first use, not at start" (C61; port the existing schema-6 test's pattern). FAIL; commit.
- [ ] **Implement phase:** the writer takes `driverId` from the live state's `cars[i].driverId` and the start basis from the run's basis sidecar. PASS (`pnpm vitest related`, typecheck, lint, depcruise); commit.

### Task F3: garage panel mockups (supervisor; the user approves)

- [ ] Write HTML mockups in `docs/design/race-model/`: (1) the profile browser (types as tabs; a profile's entries with value ± total spread, source, parent, stale mark; declared defaults amber, learned plain, override with a marker), (2) the learning preview (per session its own values and skipped reasons; old → new per value), (3) the association panel for a running session and the top bar's `unassigned n`, (4) a stored session's association correction. Real entry keys from F8 once merged (placeholders before). Numbers and shapes only, no explaining sentences; colour only to highlight (memory). Screenshot each with the cached headless Chromium (`~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome --headless --screenshot`) before showing; publish as a page; ask the user for approval; commit after approval. M9 (Plan 2) builds from them.

### Task F4: forecast-score breakdown (worker, `PITWALL_WORKER_UNIT=forecast-score`)

**Files:** Modify `packages/analysis/src/forecast-score/{job.ts,tables.ts,forecasts.ts,experiments.ts}`, `packages/domain/src/analyses/forecast-score.ts` (supervisor change, delegated by name to this task), `apps/bridge/src/cli/commands/score.ts`. Tests: `packages/analysis/test/forecast-score/breakdown.test.ts`.

**Interfaces:**
- Produces: `ForecastScoreReport` gains `breakdown: { row: string; horizon: number | null; slice: SliceKey; value: string; ai: Summary; human: Summary }[]` and `coverage: { row: string; horizon: number | null; level: 0.5 | 0.9; ai: { n: number; covered: number }; human: { n: number; covered: number } }[]` and `pit: { row: string; bins: number[] }[]` (10 bins, where the forecast has samples). `SliceKey = 'lapOfRace' | 'lapsSinceStop' | 'compound' | 'driver' | 'neutralised'`. Buckets: lap of race 1–5, 6–15, 16–30, 31+; laps since stop 0 (in-lap), 1 (out-lap), 2, 3–5, 6–15, 16+; compound = actual compound id; driver = the slot's driver name; neutralised yes/no. Slices use only what was known at the forecast's frame (design §13). `pitwall score --json` writes the whole report; the text output prints the breakdown under each row.
- Rows sliced: rejoin, undercut, scStop, every `forecasts[h].lapTime` and `.position`.

- [ ] **Test phase:** on synthetic `ScoreCase`s: "a rejoin on an out-lap lands in lapsSinceStop 1"; "slices sum to the row's n"; "a slice uses the case's predict-frame state, not a later one" (a stop after the predict frame does not change the bucket); "coverage counts a case inside its 50 % interval"; "pit bins sum to n". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. (The pre-race planning forecast's score is Plan 3's, with the Monte Carlo.)

### Task F5: the ratings file (supervisor)

**Files:** Create `data/ratings/f1-25-2025.json` (`RatingsFile`), `apps/bridge/src/ratings-files/load.ts` (`ratingsFor(gameVersion: string | null): { file: RatingsFile; newest: boolean }`: the file listing the version, else the newest by `publishedAt`, `newest: true`), test `apps/bridge/test/ratings-files/ratings-files.test.ts`.

- [ ] **Step 1, ids from the game itself:** the id ↔ name pairs come from the game's own Participants packets, never from a hand-copied or PDF-extracted table alone (a wrong pairing raises no error and ends up in learned user data). Write `~/dev/personal/pitwall-research/ratings-2026-11-22/participants.ts`: over every recording in `~/.local/share/pitwall/recordings/` (read-only; one at a time, memory: limit parallel compute), decode the Participants packets with `packages/protocol` and collect, per AI-controlled slot, `(driverId, name)` with the number of recordings it was seen in. Report every id seen with two names and every name seen with two ids: any such conflict stops the task and goes to the user.
- [ ] **Step 2, the cross-check:** extract the driver id table of `external/Data Output from F1 25 v3-1.pdf` (its driver id appendix, around line 2439 of `pdftotext -layout`) and compare it with Step 1 for every id Step 1 saw. Any disagreement stops the task and goes to the user. Ids only the PDF has (drivers never seen in a recording) go into the file from the PDF, marked `"idFrom": "pdf"`; the others `"idFrom": "participants"`.
- [ ] **Step 3, the ratings:** every driver of the 2025 grid, all twenty, from EA's table "EA SPORTS F1 25: 2026 SEASON PACK – 2025 SEASON DRIVER RATINGS" (2026-05-20, https://www.ea.com/games/f1/f1-25/news/f1-25-final-driver-ratings, research 25), every field the table publishes (overall, pace, and awareness, experience, racecraft where given), joined by name. `ratings.py`'s dict `R` holds 18 of them (no Russell, no Antonelli: research 25 left Mercedes out) and serves as a check of those 18, never as the source. If the page cannot be read, ask the user for the missing values; a driver of the grid is never left `null` for want of looking. `null` only for a field the table does not publish (the file's own JSON format); the profile value made from such a field is `unknown('notApplicable')`, never null (C3). `version: 'f1-25-2025'`, `gameVersions: []` (unknown yet; the loader then uses it as the newest), `source` = the page's title and URL. The scripts and their outputs are committed in pitwall-research.
- [ ] **Step 4, tests:** "every committed ratings file validates against `RatingsFile`" (C62b); "every AI driver id in the committed fixture segments' Participants packets has the same name in the newest ratings file" (fixtures are committed test data, C84; this pins the pairing); "the 2025 grid's twenty drivers all have overall and pace"; "an unknown game version gets the newest file, `newest: true`"; "a driver id missing from the file has no entry, so ratings are unknown" (Review focus 3). No module that can change the log imports the loader (depcruise rule beside the track files', C62b).
- [ ] **Step 5:** `pnpm check` PASS; commit `feat(data): ratings file f1-25-2025 and its loader (C62b)`. Progress: F5 merged.

### Task F6: the mistake detector (worker, `PITWALL_WORKER_UNIT=mistakes`)

**Files:** Create `packages/analysis/src/mistakes/{index.ts,calculator.ts,config.ts,behaviour.ts}`, `apps/bridge/src/features/mistakes/register.ts`. Tests `packages/analysis/test/mistakes/*.test.ts`. Reuses `packages/analysis/src/shared/time-loss/`.

**Interfaces:**
- Produces: calculator `mistakes`, output `MistakesOutput` (F1). Incremental (C31), reads `miniSectors`, `laps`, `events`, `spans:car-status`, `spans:session-phase-race`, `spans:car-location`. Per mini-sector per car: loss = time − the car's own reference for that segment, the reference being the 20th percentile of its segment times over its last 5 clean green laps (a rolling window stands in for state correction: a model-based correction would read the lap model, which an accumulator may not, C31.2). Classified, first match wins: `neutralised` (segment under SC/VSC or yellow in its zone), `contact` (a collision event or a damage jump in that segment), `traffic` (within `trafficGapMs` (config, 1000) behind another car at the segment's start), else `own`. `big`: loss > `bigLossMs` (config, 5000). Behaviour table over every kind it reads (C44).
- [ ] **Test phase:** builders: "a clean lap gives losses near 0"; "a 6 s off on one segment: own, big"; "a segment behind a car within 1 s: traffic"; "an SC segment: neutralised"; "incremental equals from scratch across a rewind" (C31.3); the C31.1 work test on the long-race builder. FAIL; commit.
- [ ] **Implement phase:** PASS; commit. No other unit reads it in this plan.

### Task F7: the stretch helper (worker, `packages/analysis/src/shared/pit-stretch/`)

**Files:** Create `packages/analysis/src/shared/pit-stretch/index.ts`, test `packages/analysis/test/shared/pit-stretch.test.ts`. Start from `~/dev/personal/pitwall-research/pit-loss-experiment-2026-11-22/experiment.patch` (the experiment's helper and its four tests; read research 26 §7b, §7c.6 first).

**Interfaces:**
- Produces: `stretchLosses(pitStops, crossings, laps, opts = STRETCH_DEFAULTS): Map<string /* carId/lap */, { laneMs: Ms; inLapMs: Ms | undefined }>`, `STRETCH_DEFAULTS = { windowMs: 200_000, minField: 3, paceLaps: 3, maxNeutralisedMs: 2000 }`. Raw values only (C31: it reads no profile value). A stop without a boundary on either side, a penalty stop, or fewer than `minField` comparison cars has no entry (never 0, C3).
- [ ] **Test phase:** the experiment's four tests, plus "no crossings at all: an empty map" (unit tests built without crossings, §7c.6); "a car 0.5 % slower than the field is scaled (exact ms)"; "superseded crossings are ignored (`currentCrossings`)". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. Nothing reads it yet (E2 and E10 in Plan 2).

## Wave 1 (after F1; F8 after F1 and F5; M4 after F1 and F2)

### Task F8: the entry catalogue and the output skeletons (supervisor)

Every entry of the design declared once, by its owner unit, so Plan 2's 20 estimators and 8 consumers build against fixed keys, defaults and output types.

**Files:** Create per owner unit `packages/analysis/src/<unit>/entries.ts` (`export const <UNIT>_ENTRIES: readonly EntryDeclaration[]`) and `packages/analysis/src/<unit>/refined.ts` (the output type `<Unit>Refined = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }` and a quick calculator `<unit>-refined` that returns the snapshot's values unrefined); `packages/analysis/src/shared/entries/index.ts` (`ALL_ENTRIES`, `entryOf(key)`, collected by `pnpm gen` like features, C63); `apps/bridge/src/features/<unit>/register.ts` gains `entries` and the skeleton calculator. Test: `packages/analysis/test/shared/entries.test.ts`.

**Owner units** (one per estimator task of Plan 2, so its workers never share a unit, C80):

| Unit | Estimator task | Entries (profile type) |
|---|---|---|
| `pit-stop` | E1 | `pit-stop.stopMs` (driver), `pit-stop.noiseMs` (track) |
| `pit-loss` (exists) | E2 | `pit-loss.laneMs.green\|vsc\|sc`, `pit-loss.inLapShare` (track) |
| `tyre-pace` | E3 | `tyre-pace.freshOffset`, `tyre-pace.lossPerPct` (tyre) |
| `track-evolution` | E4 | `track-evolution.fuelEffect`, `track-evolution.evolution` (track; block) |
| `session-levels` | E5, E8 | `session-levels.tauS`, `session-levels.tauW` (track population), `session-levels.difficultySlope` (AI driver population), `session-levels.base` (track `T`) |
| `rating-slope` | E6 | `rating-slope.practice\|qualifying\|race` (AI driver population) |
| `car-pace` | E7 | `car-pace.offset` (car; block) |
| `driver-pace` | E9, E11 | `driver-pace.offset` (every driver: one pace entry, AI frames then human frames; parent of an AI driver's the rating slope times its rating, of a person's driver defaults; design §5), `driver-pace.difficultySlope`, `driver-pace.raceMode` (driver) |
| `tyre-warmup` | E10 | `tyre-warmup.lap1`, `tyre-warmup.lap2` (tyre) |
| `wear-factors` | E12 | `wear-factors.tyre` (tyre), `wear-factors.trackCorrection` and `wear-factors.trackCorrection.<compound>` (track), `wear-factors.driver` (driver) |
| `wear-terms` | E13 | `wear-terms.dryingPerS`, `wear-terms.heatPerC`, `wear-terms.neutralised.sc\|vsc` (tyre) |
| `fuel` (exists) | E14 | `fuel.base`, `fuel.sc`, `fuel.vsc` (track), `fuel.burnFactor` (driver) |
| `race-hazard` (exists) | E15 | `race-hazard.sc`, `race-hazard.vsc`, `race-hazard.scLaps`, `race-hazard.vscLaps` (track) |
| `incident-rates` | E16 | `incident-rates.retirement`, `incident-rates.bigMistake`, `incident-rates.bigMistakeSize` (driver) |
| `race-interaction` (exists) | E17 | `race-interaction.passDifficulty` (track), `race-interaction.racecraft` (driver) |
| `imperfection` | E18 | `imperfection.scale`, `imperfection.shape` (driver) |
| `wet-pace` | E19 | `wet-pace.slope` (tyre), `wet-pace.kappa` (driver) |
| `track-wetness` (exists) | E20 | `track-wetness.wetting`, `track-wetness.drying` (track) |

Plus the ratings as entries: `ratings.overall`, `ratings.pace`, `ratings.awareness`, `ratings.experience`, `ratings.racecraft` (driver, `scope: 'each'`), owner unit `ratings` (`packages/analysis/src/ratings/entries.ts`, `refined.ts`), estimator `ratings.game-stated`: declared from the ratings file, never learned (learning skips it; its `estimate` returns the profile value), so the key-prefix test holds for them too.

**The catalogue's keys are binding.** The design and the math document name entries descriptively (`pace.ratingSlope.practice`, `pace.freshOffset`, `wear.factor`, `wet.slope`, `warmup.lap1`, …); those names are not keys. Keys follow `<owner unit>.<name>[.<qualifier>]` (design §2) and are the ones in the table above; once in a profile file or a snapshot sidecar a key never changes meaning (C62a). F8 also writes `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`, one row per entry: the design's or math's name (with its section), the key, owner unit, profile type, scope; Plan 2's briefs cite that file, never the design's names. Known renames:

| Design / math name | Key |
|---|---|
| `pace.ratingSlope.practice\|qualifying\|race` (design §5, math §5.2) | `rating-slope.practice\|qualifying\|race` |
| `pace.freshOffset`, `loss.perPct` (math §7.1) | `tyre-pace.freshOffset`, `tyre-pace.lossPerPct` |
| `wear.factor` (math §7.1) | `wear-factors.tyre` |
| `wear.dryingPerS`, `wear.heatPerC`, `neutralised.wearFactor` (math §7.1) | `wear-terms.dryingPerS`, `wear-terms.heatPerC`, `wear-terms.neutralised.sc\|vsc` |
| `wet.slope` (design §4, math §7.1) | `wet-pace.slope` |
| `warmup.lap1`, `warmup.lap2` (math §7.1) | `tyre-warmup.lap1`, `tyre-warmup.lap2` |
| `pit-loss.stopMs`, `pit-loss.stopNoiseMs` (the dropped pilot) | `pit-stop.stopMs`, `pit-stop.noiseMs` |

**Holders, and the parents each estimator must declare** (contract changes 2–4; math §4.2 row by row): every population entry names its `holder` (and `frames` for drivers) in the catalogue. The parent columns below are not catalogue fields: they go into the entry-keys document as **the parents Plan 2's estimators must declare** (`Estimator.parents`), checked there by M1's `checkEstimator`. Below, "P · K" = key K in profile P, "· same" = the entry's own key, "self" = the same profile. A value shared by several types lives in the population of the type its estimator concerns (`docs/specs/2026-11-22-basis-profiles-planning.md` §2). The driver rows:

| Entry | Scope | `frames` | `parents.aiDriver` | `parents.person` | `parents.aiPopulation` | `parents.driverDefaults` |
|---|---|---|---|---|---|---|
| `pit-stop.stopMs` | each | both | `driver:ai-population` · same | `driver:defaults` · same | null | null |
| `driver-pace.offset` | each | both | `rating` | `driver:defaults` · same | null | null |
| `driver-pace.raceMode`, `fuel.burnFactor`, `imperfection.*`, `incident-rates.*`, `wet-pace.kappa` | each | both | `driver:ai-population` · same | `driver:defaults` · same | null | null |
| `wear-factors.driver` | each | both | `{ zeroPoint: 'ai-wear-1' }` | `driver:defaults` · same | null | null |
| `race-interaction.racecraft` | each | both | `{ zeroPoint: 'ai-racecraft-0' }` | `driver:defaults` · same | null | null |
| `driver-pace.difficultySlope` (the driver's own slope; its deviation from δ_diff is what learning moves) | each | ai | `driver:ai-population` · `session-levels.difficultySlope` | the same | null | null |
| `ratings.*` | each | ai | null | null | null | null |

| Population entry | `holder` | `frames` |
|---|---|---|
| `rating-slope.practice\|qualifying\|race` (its estimator's parent: self · `rating-slope.family`) | `driver:ai-population` | ai |
| `rating-slope.family` (a root), `session-levels.difficultySlope` (δ_diff, a root) | `driver:ai-population` | ai |
| each driver entry's τ, AI: `<key>.tauSession.ai`, `<key>.tauRound.ai`, `<key>.tauBetween.ai` (how AI drivers differ) | `driver:ai-population` | ai |
| each driver entry's τ, humans: `<key>.tauSession.human`, `<key>.tauRound.human`, `<key>.tauBetween.human` (how persons differ: wide, 2–3 persons cannot pin it) | `driver:defaults` | human |
| `session-levels.tauS`, `session-levels.tauW` | `track:population` | – |
| each tyre entry's τ: `<key>.tauSession`, `<key>.tauRound`, `<key>.tauBetween` (how compounds differ around the slick family; the family value is the each-entry's own key in `tyre:population`, below) | `tyre:population` | – |
| each track and car entry's τ: `<key>.tauSession`, `<key>.tauRound`, `<key>.tauBetween` (how tracks or cars differ; for a track's per-compound wear correction: how compounds differ around its overall correction) | `track:population`, `car:population` | – |

The tyre and track rows with a parent other than "one level up, same key":

| Entry | `parents.slick` | `parents.inter`, `parents.wet` | `parents.tyrePopulation` |
|---|---|---|---|
| `tyre-pace.freshOffset`, `tyre-pace.lossPerPct`, `wear-factors.tyre`, `tyre-warmup.*`, `wear-terms.*` | `tyre:population` · same (the slick family value) | null (inter and wet stand alone) | null |
| `wet-pace.slope` | none: `definition` 1 for slicks | null | null |

| Entry | `parents.track` | `parents.trackPopulation` |
|---|---|---|
| `wear-factors.trackCorrection.<compound>` | self · `wear-factors.trackCorrection` (the track's overall correction) | null |
| `wear-factors.trackCorrection` (overall; add it to the `wear-factors` row of the owner table) | `{ zeroPoint: 'track-wear-1' }` | null |

| Entry | `parents.car` | `parents.carPopulation` |
|---|---|---|
| `car-pace.offset` | `{ zeroPoint: 'car-sum-0' }` (0; the car block also keeps the sum over `f1-25-teams` exactly) | null |

Stop time is the game's behaviour by who drives (the game's crew is faster for a human-driven car), so a person's profile put on AI frames would still predict 2.5 s; a known limit (design §3 allows it, nobody does it), recorded in the run log.

**Zero points** (design §6, math §6.1) are constraints, never stored values or declared defaults, an exact mean only where values would otherwise be inseparable (the cars, over a fixed reference set), everywhere else a zero point is the parent the values shrink toward: F8 writes them once, in `packages/analysis/src/shared/entries/zero-points.ts` (`ZERO_POINTS: readonly ZeroPoint[]`): `car-pace.offset` mean over the reference set `f1-25-teams` (`car:0` … `car:9`, the game's ten F1 teams, `TEAM_IDS`; the set of the session's game version) = 0 (`car-sum-0`; Σ C_c = 0: all ten teams race in every normal session, so the sum rests on well-measured cars); `tyre-pace.freshOffset` on `tyre:18` (C3) = 0; `wet-pace.slope` on kind `slick` = 1; `wear-factors.driver` as parent of `aiDriver` = 1 (`ai-wear-1`); `race-interaction.racecraft` as parent of `aiDriver` = 0 (`ai-racecraft-0`); `wear-factors.trackCorrection` as parent of `track` = 1 (`track-wear-1`). AI drivers' and tracks' values shrink toward these through their declared parents (`{ zeroPoint }`) and average about, not exactly, the zero point: the tyre factor then means "for a typical AI driver", negligible for the forecasts; AI pace at `r_ref` (the rating parent's reference) and AI difficulty 90 (the difficulty slope's reference) as notes on those entries. The parents Plan 2's estimators declare point to them (an AI driver's wear factor: `{ zeroPoint: 'ai-wear-1' }`), and no profile holds a fixed value for them.

**Declared defaults: honest starting points; learning must not need them** (user, 2026-11-22: the amended rule, replacing "never cite our research"). The system holds how to measure and learn; a declared default is only where a value starts before learning, named in `from` by kind:
- `file`: a committed file per thing (track file: lane loss per condition from its `defaults.pitLossMs.<c>`, in-lap share, compound offsets; ratings file: the ratings), C62b;
- `game`: what the game states (`lapDeltaTime`, `usableLife` as the wear prior's base);
- `literature`: a published or real-F1 value, with its reference;
- `research`: pitwall's own research (math §15, research 19–26), with the section;
- `neutral`: nothing better is known: offsets 0, factors 1×, rates and slopes 0, each τ a wide log-normal prior of its own (AI and human apart).

The four rules:
1. A declared default may use our research, with its source in `from`.
2. **Its spread covers how much the profiles it serves may differ, AI against human included, plus the value's variation between sessions and rounds; never the research's standard error.** Research that saw AI drivers only counts as "humans unknown": a wide spread. Example: stop time, research 26 §2, 3.32 s ± 9 ms between races on AI drivers; the default serves every driver profile, so 3.32 s ± 1.0 s (humans stop in about 2.5 s, R14), never ± 9 ms.
3. Every entry keeps its **expected** value (what our research found, with its source) in the entry-keys document, for the checks.
4. **The rediscovery check starts from neutral:** Plan 2's held-out checks and Plan 3's first learning run once with every default replaced by its neutral value (a check-only option of the learning runner and of `pitwall profiles check`, `--from-neutral`), and must rediscover the expected values; so a good default can never hide a broken estimator. Differences between kinds (AI against human) are still found by learning (driver defaults from human frames, the AI driver population from AI frames), never declared.


- [ ] **Step 1:** Write the files and `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`; `pnpm gen`. Test `entries.test.ts`: "every key is unique and matches `<owner>.…`"; "every declared default lies in its range or is unknown with a reason"; "every entry's estimator id is owned by its owner unit"; "a scope-population entry has a key no scope-each entry of its type uses"; "every driver entry declares frames, no other entry does"; "the entry-keys document lists, per entry, the parents its estimator must declare (math §4.2)"; "frames ai only on the game-input list (ratings.*, driver-pace.difficultySlope, rating-slope.*, session-levels.difficultySlope)"; "every driver τ learned from one kind's frames has its counterpart for the other kind"; "every population entry names a holder, every each-entry no holder"; "every entry with a level or a between spread has exactly its τ entries (driver entries: .ai and .human, in their two holders), and no τ entry without its entry"; "every entry the entry-keys document gives a parent other than a root has levels.between, and an entry with only root parents has none"; "no value stores a τ: ProfileValue has no level field"; **the no-hardcoding guard:** "every declared default's from is file, game, literature, research or neutral, with its reference"; "every research default's spread is at least its entry's between-profile and between-session variation as the entry-keys document records it, and an AI-only research default on a driver entry is at least the AI–human gap where one is known (stop time: ≥ 0.8 s)"; "every entry has a neutral value for the from-neutral check"; "a spread of 0 only on ratings-file defaults"; "every zero point names an existing key, and each key has at most one zero point per profile, kind or mean"; "every mean-over zero point names an explicit reference set with a game version and only existing profile ids, and only the car offsets have one"; "for every zero point asParentOf a kind (and car-sum-0 for cars), the entry-keys document gives exactly that zero point as the parent for that kind, never a population profile's learned value of the key"; "every neutral default has a wide spread (the entry's range / 4 or more)"; "a file-based default names a field the file's type has"; "every human τ has its own prior, not the AI's"; "every entry has an expected value with its source in the entry-keys document, or the note that none is known yet"; "every skeleton returns the snapshot's value unrefined"; "every key in the entry-keys document exists in the catalogue and the other way round".
- [ ] **Step 2:** `pnpm check` PASS; commit `feat(analysis): the race model's entry catalogue and refined-output skeletons (C62a, C81)`. Progress: F8 merged.

### Task M1: `view.profiles` and the estimator registry (worker, `packages/engine/src/calc/`)

**Scope:** `packages/engine/src/calc/`, `packages/engine/test/calc/`, `packages/engine/test/support/`, `apps/bridge/src/features/feature.ts` (delegated: the `estimators` field). The view's fields already exist (F1's type ripple), so nothing outside this scope needs to change.

**Files:** Create `packages/engine/src/calc/estimators.ts`, `run-snapshot.ts`, `roles.ts`; Modify `calc/scheduler.ts` (F1's stub replaced by `profilesOf`), `readers.ts`; Test `packages/engine/test/calc/{estimators,run-snapshot,roles}.test.ts`, `packages/engine/test/support/estimator-properties.ts`.

**Interfaces:**
- Produces: `defineEstimator<S>(unit: string, e: Omit<Estimator<S>, 'unit'>): Estimator<S>` (throws when `entries.length > 1` without `blockBecause`); `chainOrder(es: readonly Estimator<unknown>[]): Estimator<unknown>[]` (by `reads`; throws on a cycle naming both ids); `profilesOf(decisions, run: DeepReadonly<RunSnapshots>): Known<DeepReadonly<RunSnapshot>>` (newest `snapshotChosen` in the projection, else `run.start`; a fingerprint missing from `snapshots` → `unknown('notApplicable')`; `at` 0); `valueOf(snapshot, profile, key): ProfileValue | undefined`; `driverRoleAt(history, car, frame): 'ai' | 'human' | undefined`, `roleFramesOf(history, car): { ai: FrameRange[]; human: FrameRange[] }` and `profileFor(snapshot, association, role): ProfileId | null` in `roles.ts`, exported from `@pitwall/engine/readers` (the one reader helper of C39: no other code derives roles from the car-driver spans); `Feature.estimators?: readonly Estimator<unknown>[]`; `checkEstimator(e, gen, simulate)` in `estimator-properties.ts`: fast-check, `combine` associative, `combine(empty, a) = a`, `subtract(combine(a, b), b) = a`, folding sessions one by one = combining all, and recovery (`simulate(known)` → estimates within 2 total spreads in ≥ 90 % of 200 draws); **no data → parent** (C86), exactly (math §4.3 with no data of its own), for a value `v` of profile `p` whose declared parent is `P` (the parent's resolved value `P.value`, total spread `P.total`, own spread `P.own`) and whose between spread is `τ_b` (`<key>.tauBetween[.ai|.human]`, read from the snapshot): `v.value = P.value`; `v.total = √(τ_b² + P.total²)`; `v.own = τ_b`; `v.sensitivities = { [P's key]: 1 }`; `spreadKind 'parameter'` (a new session's predictive spread adds the session and round τ in refinement, not here). For `{ rating: true }`: `v.value = β_kind · (ratings.pace − r_ref)`, `v.total = √(τ_b² + ((ratings.pace − r_ref) · β_kind.total)²)`, `v.own = τ_b`, `v.sensitivities = { [β_kind's key]: ratings.pace − r_ref }`; with the rating unknown, the AI driver population's value of the key and `v.total = √(τ_b² + (sd of the ratings · β_kind.value)² + its total²)` (design §2). For a zero-point parent (`{ zeroPoint }`): `v.value` = its value, `v.total = v.own = τ_b`. For a root parent (`null`): the declared default and its spread. A zero-point parent at 1 ± 0 thus gives `v.total = τ_b`, never 0; **zero points hold** (C86 with design §6): every estimate keeps exactly every `ZERO_POINTS` row of the forms profile, kind and mean over a reference set that concerns the estimator's entries (to 1e-9); an `asParentOf` row is checked as a parent (no data → zero point ± τ_between); and **the fairness guard** on `parents` (contract change 4): for every driver entry, `aiDriver` and `person` take one of three shapes: the same reference for both; `driver:ai-population` and `driver:defaults` with the same key; a game input or zero point for AI drivers (`{ rating: true }` or `{ zeroPoint }`) and `driver:defaults` with the same key for persons (the human population is measured against the AI field's frame); every reference names a key the named profile can hold. Plan 2's estimators all call it.
- [ ] **Test phase:** "no run snapshots (null): notApplicable on every frame"; "start snapshot without a decision"; "newest snapshotChosen wins"; "a voided decision falls back" (Review focus 4); "unknown fingerprint is notApplicable"; "at is 0 on every frame"; "chainOrder sorts by reads"; "chainOrder throws on a cycle naming both ids"; "a block needs blockBecause"; "checkEstimator fails a toy estimator whose estimate shrinks toward something other than its declared parent"; "no data → parent: a zero-point parent 1 with τ_b 0.05 gives 1 ± 0.05 (total) and own 0.05"; "checkEstimator fails a toy estimator that breaks a mean-over zero point after one session"; "a profile outside the reference set (My Team) learns its value without moving the set's mean: adding it leaves the mean over the set exactly at its value"; "a new AI driver with no data sits at 1 ± τ_between for the wear factor and leaves every other AI driver's estimate unchanged"; "no data → parent: a parent 3.0 ± 0.2 with τ_b 0.15 gives total 0.25"; "no data → parent with a rating parent: value β·(rating − r_ref), sensitivity to β = rating − r_ref"; "checkEstimator fails a toy driver estimator whose AI and person parents take a fourth shape"; "a toy block whose entries live in a track profile, the track population and the AI driver population estimates all three in one call and registers without a type of its own"; "reading view.profiles without 'decisions' throws UndeclaredReadError" (C39); "driverRoleAt follows the car-driver spans across a handover"; "roleFramesOf gives the same frames driverRoleAt answers, an open span included"; `checkEstimator` on a toy normal-mean estimator passes and on a broken (non-associative) one fails. FAIL; commit.
- [ ] **Implement phase:** the scheduler resolves `profilesOf` once per pass, like `priorsOf`, when `SchedulerInput.profiles` is not null. The engine never builds a snapshot itself: entry declarations live in analysis, which the engine may not import (C1); a snapshot of declared defaults is the bridge's (M5, Plan 2, from M4's `resolvedAll`). As-of views get the profiles their caller passes. PASS; commit.

### Task M2: statistic families (worker, `packages/analysis/src/shared/estimation/`)

**Files:** Create `packages/analysis/src/shared/estimation/{normal.ts,rate.ts,linear.ts,pooled.ts,robust.ts,tau.ts,shrink.ts,levels.ts,impute.ts,index.ts}`; tests `packages/analysis/test/shared/estimation/*.test.ts`.

**Interfaces (math §4.3, §8.2, §9.6, §8.1):**
- Each family exports `{ empty, combine, subtract, discount, estimate }` over its statistic: `normal` (Chan–Golub–LeVeque `(n, mean, M2)`; Student-t predictive), `rate` (events, exposure; gamma–Poisson, negative binomial predictive), `linear` (`XᵀWX, XᵀWy, yᵀWy, n` and the level sums; penalised solve, covariance), `pooled` (per-session `(estimate, variance)` list; τ by `tauPosterior`; predictive `√(τ² + SE²)`), `robust` (raw values; Huber weights with cutoffs from the prior).
- `tauPosterior(groups: { y: number; v: number }[], prior: { logMean: number; logSd: number }, gridN = 1201): { median: number; lo: number; hi: number }` (one-dimensional grid, normal–normal likelihood; never DerSimonian–Laird).
- `shrink(y, se, mu, tau): { value; spread }`; `levelsShift(x, m, tauW, tauS): { shift; spread }` (math §3); `driftWeight(se, tauS, drift, age) = 1 / (se² + tauS² + drift²·age)`; `sumToZero(values: number[], weights?: number[]): number[]` (zero points of the levels, math §6.1); `rubin(refits: { value; variance }[], draws: number[][]): { value; own; total; sensitivities: number[] }` (math §8.1).
- [ ] **Test phase:** "shrink(30, 20, 18, 5) = 18.7 ± 4.85"; "levelsShift(600, 50, 210, 440) = +110 ms, spread 190 ms (±1)"; "driftWeight grows the spread with age"; "rubin: total² = W + (1 + 1/m)·B and sensitivities recover a known slope"; "tauPosterior: 8 groups with τ 0.4 recover it within [lo, hi] in ≥ 90 % of 200 simulations, and 3 identical groups give a median > 0"; "tauPosterior with 2 groups and a wide prior stays wide (its median within the prior's middle half, never collapsing to the groups' small spread)"; "robust: two 116 s outliers among 16.5 s stops move the centre by < 0.1 s" (research 26 §7b.5); every family: `combine` associative, `subtract` undoes `combine` (fast-check). FAIL; commit.
- [ ] **Implement phase:** pure functions, no I/O (C2). PASS; commit.

### Task M3: slices, rounds, conditions (worker, `packages/analysis/src/shared/slices/`)

**Files:** Create `packages/analysis/src/shared/slices/{slice.ts,rounds.ts,conditions.ts,driven.ts,index.ts}`; tests `packages/analysis/test/shared/slices/*.test.ts`.

**Interfaces:**
- `sliceOf(input: { ref; feedCar; kind; startedAt; projection; settings; track; association }): SessionSlice`: `roleFrames` straight from M1's `roleFramesOf` per car slot. **M3 never reads the car-driver spans itself** (C39: one reader helper); its brief says so, and its implement phase starts only after M1 is merged.
- `stopCondition(stop, laps): 'green' | 'vsc' | 'sc'`: a stop whose in-lap or out-lap has ≥ 2000 ms under SC or VSC is not green; the larger share's kind wins (design §4, R3-Q4).
- `cleanLap(lap, maxNeutralisedMs = 2000): boolean` (valid, not in- or out-lap, < 2 s neutralised, slick or wet tyre known); `isDriven(slice, car, role, minCleanLaps): boolean`.
- `finalBasis(startBasis: SessionBasis | null, decisions, ownWeekendEarlier: SessionRef[]): SessionBasis` (newest `basisChosen`, else start basis, else the own weekend's earlier sessions, C62).
- `feedOf(rows: { playerCar: CarId; laps: number }[]): CarId`: the one feed a session is read from (most laps, then the lower player car), used by M11 and Plan 2's learning.
- `rounds(sessions: { ref: SessionRef; kind: SessionKind | 'none'; complete: boolean; basis: SessionBasis }[]): { members: SessionRef[]; races: SessionRef[]; open: boolean }[]`: a race's round = its basis + its qualifying's basis practice (R12); rounds that share a session merge (a sprint and its grand prix: one round, open until every race in it is complete; ruling of this plan on the open item "rounds with a sprint", log it); a session no race names = a round of one, never open; keyed by session uid + weekend id, so two feeds count once (Review focus 5).
- [ ] **Test phase:** "a race names its qualifying and practice, the qualifying names another practice: one round of four"; "no start basis: the own weekend's earlier sessions" (Review focus 2); "a sprint and a grand prix sharing a qualifying: one round, open until both are complete"; "an unnamed practice is a round of one, closed"; "two feeds"; "stop with 2.1 s SC on the in-lap: sc; 1.9 s: green"; "a handover: frames before go to the AI role, after to the human"; "feedOf: most laps wins, a tie goes to the lower player car". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

### Task M4: the profile store (worker, `apps/bridge/src/profiles/`)

**Files:** Create `apps/bridge/src/profiles/{store.ts,files.ts,defaults.ts,resolve.ts,stats-cache.ts,validate.ts,publish.ts}`; Modify `apps/bridge/src/cli/serve.ts` (open the store, route `profiles.*` actions), tests `apps/bridge/test/profiles/{store,resolve,stats-cache,validate}.test.ts`.

**Interfaces:**
- Produces:
```ts
export class ProfileStore {
  /** `stored`: every track, team and AI driver id the stored sessions name (the weekend repository's `cars` and `sessions` rows, F2's `driver_id`). */
  static open(dataDir: string, deps: { entries: readonly EntryDeclaration[]; tracks: TrackFiles; ratings: RatingsFile; stored: () => { trackIds: number[]; teamIds: number[]; aiDriverIds: number[] } }): ProfileStore;
  list(): Profile[];
  resolved(id: ProfileId): Record<EntryKey, ProfileValue & { resolvedFrom: 'override' | 'learned' | 'declared' }>;
  resolvedAll(): Record<ProfileId, Record<EntryKey, ProfileValue>>;   // M5 builds the run snapshot from it
  apply(action: ProfileAction): { ok: true } | { ok: false; reason: string };   // validates (C73); learn.* and association.* answer 'notYet' until Plan 2
  saveLearned(id: ProfileId, values: Record<EntryKey, ProfileValue>): void;      // for M7
  markStale(changedFingerprints: ReadonlySet<string>): number;                   // flags, never drops (math §9.3)
  stats: StatsCache;                                                             // the per-session statistics cache
  /** Creates any missing profile a session's slots name (track, every slot's team, every AI slot's driver id, every compound); returns the ids it created. M5 (Plan 2) calls it at session start before building the run snapshot, so a new team or driver never reads 'no profile'. */
  ensureFor(session: { trackId: number; teamIds: readonly number[]; aiDriverIds: readonly number[]; compounds: readonly number[] }): ProfileId[];
  onChange(listener: (ids: ProfileId[]) => void): () => void;
  close(): void;
}
export type StatsCache = { get(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string): unknown | undefined; put(…same…, stat: unknown): void; clear(): void };   // one statistic per estimator and session (the estimator's own `S`)
```
- Files: `PITWALL_DATA_DIR/profiles/<type>/<id-with-colons-as-underscores>.json` (`Profile`); the cache `PITWALL_DATA_DIR/profile-stats.sqlite` (`stats(estimator, version, session_key, feed_car, rules_version, stat_json)`; a cache, so it may record the feed it read), rebuilt freely (C32).
- Profiles exist for **every** track, team, compound and AI driver a session can name (C62a: one per team, not only the ten F1 teams: My Team, F2 and custom-lobby cars have other team ids). Created once each (R5, no copies), by one idempotent function both paths call (`ensure(ids)` inside the store: the open's scan of `stored()`, and `ensureFor` at session start): on open, every track with a track file or seen in storage, every team id seen in storage plus the F1 teams 0–9, actual compounds 16–22 plus inter 7 and wet 8, every AI driver id in the ratings file or seen in storage, the four population profiles (`track:population`, `car:population`, `tyre:population`, `driver:ai-population`) and `driver:defaults` (contract changes 2, 3: created by the bridge). Persons only by `profiles.person.create`. Where a value resolves and where a learned value is saved: an each-entry in its own profile, a population entry in its `holder`; both straight from the declaration. **Resolution never fills in a parent's value** (C62a: override, else learned, else declared default): an unlearned value is its declared default. The parent's value enters only through the entry's owning estimator, which reads it from the run snapshot when it computes the refined value (C43; with no data of its own its estimate is the parent ± τ, math §4.3), from Plan 2 on; until then F8's skeletons pass the profile value through unrefined.
- Resolution per value and spread independently: override, else learned, else declared (C62a).
- Publishes `profiles.list` and `profiles.values` on open and on every change (C54).
- [ ] **Test phase** (temporary data dir only, C84): "open creates each default once, the four population profiles and driver defaults included; a second open creates none"; "a team id beyond 0–9 seen in storage gets a car profile on open"; "ensureFor creates a profile for a team, track or AI driver never seen, once; a second call creates none"; "an id that open already created from storage is not created again by ensureFor"; "a track without a track file gets a profile whose file-based defaults are unknown('notApplicable') (C3)"; "a population entry resolves and is saved only in its holder"; "a human τ (holder driver:defaults) and the AI τ of the same value kind (holder driver:ai-population) are saved separately, and saving one leaves the other unchanged"; "an each-entry is saved in its own profile only"; "an unlearned value resolves to its declared default, never to its parent's value (C62a), for an AI driver and for a person alike"; "person.create makes `driver:person:<slug>`, a second with the same name gets `-2`"; "override value with learned spread resolves each independently"; "an override outside the range is rejected" (C73); "a broken file: other profiles load, the file stays untouched, the profile resolves to declared defaults" (Review focus 1); "unrated AI driver: profile exists, rating values unknown('notApplicable')" (Review focus 3); "markStale flags only values whose read fingerprints changed"; "a value learned against another reference-set version is flagged stale (its against differs from the zero points in force)"; "the stats cache returns nothing after clear and equal results after a rebuild"; "a file-based default resolves per thing: two tracks get their own files' values, a track without a file unknown('notApplicable')"; "a ratings-based default resolves per AI driver from the ratings file". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Wave 2 of this plan (after M1, M3 and M4)

### Task M11: the held-out check harness (worker, `apps/bridge/src/profiles/check/`)

**Files:** Create `apps/bridge/src/profiles/check/{held-out.ts,stored-slices.ts,report.ts}`, `apps/bridge/src/cli/commands/profiles.ts` (subcommand `check`); tests `apps/bridge/test/profiles/check.test.ts`.

**Interfaces:**
- Produces: `heldOut(estimator: Estimator<unknown>, sessions: { ref; slice: SessionSlice; round: string }[], leave: 'session' | 'round', read: ReadValue, ctx): { perHeldOut: { held: string; profile: ProfileId; key: EntryKey; predicted: ProfileValue; measured: Known<number>; z: Known<number> }[]; meanAbs: number; coverage80: number; n: number }`: for each held-out unit, `combine` the rest (through `subtract` from the total, exact on per-session statistics), `estimate`, compare, per profile and entry the held-out session concerns, with that session's own `estimate(measure(session))` in the estimator's own measurement; `coverage80` = the share of held-out values inside the 80 % predictive interval (design §13: τ checked by leaving one out).
- CLI: `pitwall profiles check <estimatorId> [--leave session|round] [--track <id>] [--from-neutral] [--json <file>] [--against <file of today's numbers>]` (`--from-neutral`: every declared default replaced by its entry's neutral value, the rediscovery check of rule 4): reads complete stored sessions read-only through the weekend repository (projections, C28), reads the values the estimator fixes from the profile store (M4, resolved), builds slices (M3) with each session's association (until M6: AI frames → `driver:ai:<driverId>`, human frames → unassigned), one feed per session uid + weekend id (Review focus 5), prints the report; stores and publishes nothing (C47's diagnostic rule).
- Every estimator task of Plan 2 is done only when its `checkEstimator` tests pass **and** its `pitwall profiles check` report is in the task's report, against today's number where one exists.
- [ ] **Test phase:** synthetic slices with a toy estimator: "leave-one-session-out equals refitting without that session"; "coverage80 of well-specified simulated data is 0.8 ± 0.1"; "two feeds count once"; "--from-neutral starts every value at its neutral default and the report compares the learned value with the entry's expected value"; "a session of an open round is left out of the training sets (never learned from, C62a) but may be predicted". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Handoff tasks (supervisor)

### Task H1: the handoff for Plan 2's writer (at the ready marker)

Run as soon as F1, F2, F5, F8, M1, M2, M3, M4 and M11 are merged, without waiting for F3, F4, F6, F7.

- [ ] Write `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md`: (1) the integration branch's head and what is merged; (2) **every interface as built**, with file paths and exact signatures, where it differs from this plan (and why); (3) the rulings of the run (sprint rounds, anything else); (4) the owner-unit table of F8 as committed, with the skeleton calculators' ids; (5) open questions for the user; (6) what is still running (F3, F4, F6, F7) with their interfaces as fixed here; (7) the expected values (entry-keys document): Plan 2's held-out reports compare each learned value with its expected value; (7a) for Plan 2's E2 (lane loss) and E10 (warm-up): their held-out checks report AI and human stops and laps separately; a difference that shows is a candidate for a per-driver entry, added only by a deliberate design change (design §13); (8) what Plan 2's writer must read (this list, the graph page, the design §8 table, the math sections) and the known traps (names of the old mechanism; `pnpm gen` in worktrees; one score run at a time; research 26 §7c: E2 and E10 switch on together in Plan 3).
- [ ] Mark the ready marker reached in `progress.json` (`plans[0].readyReached` = now), republish, commit on main; tell the user: "Plan 2 can be written now in a new session: start it with the handoff file."
- [ ] Update memory `sp4-sections.md` (current state, the handoff file's path).

### Task H2: close Plan 1 (after the last merge)

- [ ] Run log: every task's row, rulings, follow-ups. Handoff file: the final state of F3 (approved mockups, paths), F4, F6, F7, and anything that changed since H1.
- [ ] `progress.json`: Plan 1 `done`; republish; commit on main.
- [ ] Memory: `sp4-sections.md` and `race-model-review-decisions.md` (Plan 1 done, where the handoff is); stop. Plan 2's session starts from the handoff file.

## Order and parallelism

F1 first (it gates everything). Then in parallel: F2, F4, F6, F7 (workers), F5 and F3 (supervisor). After F1 + F5: F8. After F1: M1, M2, and M3's test phase; M3's implement phase after M1 is merged (it calls M1's `roleFramesOf`); after F1 + F2: M4. After M1 + M3 + M4: M11. Ready marker → H1. Last merge → H2. At most 8 workers at once; prefer the ready-marker tasks (F2, M1–M4, M11) whenever a slot frees, so Plan 2 can be written while F3, F4, F6, F7 finish.
