# Race model migration, plan 1: the pit-loss pilot

> **Void (user, 2026-11-22):** the pilot is dropped as its own step after Task 0a (GO, research 26 §7b) and the overnight experiment (research 26 §7c); the full project is planned per sub-project instead. Its mechanism tasks are input for the first of those plans.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repo every task runs as two separate `claude` processes (C82): a test worker, then an implement worker, each started in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE` (CLAUDE.md "Workflow"; memory: worker launch command). Briefs follow `docs/tasks/_template.md`.

**Goal:** pit loss runs end to end on the profile mechanism of the new C62a: its four estimators (stop time, stop noise, lane loss per condition, in-lap share) learn from stored sessions with a preview, save into profiles, reach a run through the run snapshot, and give the refined values `pit-loss` publishes; the calibration set no longer holds pit loss.

**Architecture:**
- Domain types for profiles, values, the run snapshot and the snapshot-chosen decision; `view.profiles` beside today's `view.priors` and `view.drivers`, which stay until their last reader moves (contract change §5).
- An engine estimator API (`defineEstimator`) registered through features, like `priors:` today; one generic property test over every registered estimator (C86).
- A bridge profile store (`apps/bridge/src/profiles/`): profile files, the per-session statistics cache, learning in a worker with preview and save, the run snapshot and its sidecar, `profiles.*` topics.
- `pit-loss` keeps its output type (`PitLosses`), so its readers (crossover, rejoin, strategy-overview, pit-losses, forecast-field and through it every strategy job) need no change; only its inputs change.
- Lane loss is measured over the stretch against the field (design R10, findings 35, 43); stops are located by matching their pit-lane times against mini-sector crossings.

**Tech stack:** TypeScript (Node type stripping: no enums, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5, worker threads.

**Spec:** `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (revision 2, approved 2026-11-22), with `2026-11-22-race-model-math.md` (formulas) and `2026-11-22-race-model-review-decisions.md` (decisions R1–R12, findings 1–43). Contract: `docs/architecture.md` as changed on 2026-11-22 (`4554d71d`): read C62a, C62c, C12a, C62 (rounds), C39, C43, C31, C32, C47, C51, C54, C59, C76, C84, C86, and `docs/superpowers/specs/2026-11-22-race-model-contract-change.md` §5.

## Global constraints

- The contract binds every change (C0); a need it blocks is a contract gap, reported, never worked around.
- Two phases per task (C82); after every implement phase the supervisor checks `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support` is empty.
- Supervisor-owned files (C78): `packages/domain/**`, the contracts package except a unit's own topic files, the engine core, the UI kit, shell, connection, theme, emphasis, every `package.json`, the lockfile, root configs, generated indexes, `data/tracks/**`, `data/ratings/**`.
- A worker runs `pnpm vitest related <files>`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise` (C88); the supervisor runs `pnpm check` before every merge.
- Compute (memory): at most 8 workers at once; `vitest --maxWorkers=3`; one reprocess or replay at a time; keep ≥ 6 GB free.
- No test reads the profile files, the statistics cache, storage or `PITWALL_DATA_DIR` other than a fresh temporary one it made (C84). Real data only as segments.
- Research scripts read stored sessions through `projectionOfLog(logOfRows(rows))`, never the `facts` table directly (research 26 §0).
- `recordings/` is missing in worktrees: `PITWALL_FIXTURES_DIR=/home/nklx/dev/personal/pitwall/recordings`.
- New entry keys (a changed meaning is a new key): `pit-loss.stopMs` (driver), `pit-loss.stopNoiseMs` (track, parent global), `pit-loss.laneMs.green|vsc|sc` (track), `pit-loss.inLapShare` (track). Units: ms, share 0–1 (C4).
- Pace offsets are not part of this plan; nothing here is in % of lap.
- No explaining sentences in displays; colour only to highlight (memory). Screenshot budget per display (`screenshot-budget.test.ts`).
- Conventional commits ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never `git commit -a` on main.

## Review focus

1. **A stop whose pit entry or exit has no crossing nearby** (a restarted lap whose crossings superseded, a stop on lap 1, the session's last lap): the stop's lane loss is `unknown('insufficientData')` and the stop is not counted; nothing reads 0 (C3). Pinned in Task 3 (`stretch.test.ts`, "no boundary after the exit").
2. **A lap where most of the field pits** (SC, five or more stops in one lap): the field median uses only cars that did not pit in that lap; with fewer than 3 such cars the stop is not counted. Pinned in Task 3 (`stretch.test.ts`, "SC lap, pitters left out").
3. **A recording from before this plan, replayed** (no snapshot sidecar): the run starts on a snapshot of declared defaults for every key, `pit-loss` gives the track file's lane losses with its declared spread, and the replay does not throw. Pinned in Task 6 (`snapshot-sidecar.test.ts`, "old recording").
4. **Learning with only open-round or excluded sessions picked**: the preview lists them as skipped with the reason and changes no value; saving is refused. Pinned in Task 5 (`learn.test.ts`, "nothing to learn").
5. **A profile edit while a race runs on both feeds**: one new snapshot, a snapshot-chosen decision on each feed at that feed's current frame, the sidecar holds both snapshots, and a replay of either recording switches at the same record index. Pinned in Task 6 (`mid-session-edit.test.ts`).

---

## Wave 0 (supervisor, serial, before any worker)

### Task 0a: validate the stretch measure on the stored races (research; go/no-go)

The design adopted R10 without data (design open items). Before any code depends on it:

**Files:**
- Create: `~/dev/personal/pitwall-research/race-model-spike-2026-11-22/check8_stretch_lane_loss.py` (+ extend `extract-sessions.ts` to write each race's crossings and stops to `crossings.json`)

- [ ] **Step 1:** Extract per stored race (projection, one feed per session uid) the crossings (`history.crossings`, `currentCrossings`) and pit stops.
- [ ] **Step 2:** Per stop: the last boundary the car crossed at or before `pitLaneEntry` and the first at or after `pitLaneExit`; the car's elapsed time between them; the same boundaries' elapsed time for every car that made no stop in those laps; the median, scaled by the car's ratio to the field over its last 3 green laps before the in-lap; loss = elapsed − scaled median − stationary.
- [ ] **Step 3:** Report per race and condition: n, median, robust SD (σ_stop), against research 26 §1's in-lap + out-lap values; and today's leave-one-race-out score with the new measure.
- [ ] **Step 4:** Add the result to research 26 as §7b and commit both repos.

**Go:** σ_stop with the stretch measure is at most research 26's (1.1–1.9 s green) and no race's median moves by more than its own spread without a reason found. **No-go:** stop and report to the user (a design question, not a contract gap: R10 is the design's).

### Task 0b: types, topics, actions (supervisor, C78, C81)

**Files:**
- Create: `packages/domain/src/profiles.ts`
- Modify: `packages/domain/src/records.ts` (`DecisionRecord`: add `{ kind: 'snapshotChosen'; snapshot: string; frame: FrameNumber }`), `packages/domain/src/estimates.ts` (`EstimateSource`: add `{ kind: 'learned'; profile: string; sessions: number; sessionShare: number; parts: string }`), `packages/domain/src/index.ts`
- Create: `packages/contracts/src/topics/profiles.list.ts`, `profiles.values.ts`, `profiles.preview.ts` (global, owner `core`, `maxHz: Infinity`), `profiles.active.ts` (feed scope, owner `core`)
- Modify: `packages/contracts/src/ui/types.ts` (uiActions below); `apps/bridge/src/storage/db.ts` (`SCHEMA_VERSION` 7 → 8; `cars` gains `driver_id INTEGER`)

**Types (exact):**

```ts
// packages/domain/src/profiles.ts
export const PROFILE_TYPES = ['track', 'car', 'tyre', 'driver'] as const;
export type ProfileType = (typeof PROFILE_TYPES)[number];
/** `track:<trackId>`, `car:<teamId>`, `tyre:<actualCompound>`, `driver:ai:<driverId>`, `driver:person:<personId>`, `driver:default-human`. */
export type ProfileId = string;
/** `<unit>.<name>[.<qualifier>]`; never changes meaning or unit. */
export type EntryKey = string;
export type ValueSource =
  | { kind: 'declared'; note: string }
  | { kind: 'learned'; sessions: StoredSessionRef[]; reads: Record<EntryKey, string>; gameVersion: string | null; estimatorVersion: number; learnedAt: string }
  | { kind: 'override'; note: string };
/** An entry's value in one profile (C62a). Spreads in the entry's unit; `own` excludes what the read values pass on. */
export type ProfileValue = {
  value: number; total: number; own: number; df: number;
  sensitivities: Record<EntryKey, number>;
  levels: { round: number; session: number };   // τ_v,W, τ_v,S
  source: ValueSource; stale: boolean;
};
export type Profile = {
  id: ProfileId; type: ProfileType; name: string; drift: number;
  values: Record<EntryKey, ProfileValue>;
  overrides: Record<EntryKey, { value?: number; total?: number }>;
  excluded: StoredSessionRef[];
};
/** Which profile each role names at session start (C62c). Index = car slot. */
export type StartAssociation = { track: ProfileId; aiDriver: (ProfileId | null)[]; humanDriver: (ProfileId | null)[] };
/** Every profile resolved, drift-widened at session start and frozen (C62a, C38). */
export type RunSnapshot = { fingerprint: string; values: Record<ProfileId, Record<EntryKey, ProfileValue>>; start: StartAssociation };
/** The snapshot sidecar `<recording>.snapshot.json`. */
export type RunSnapshots = { start: string; snapshots: Record<string, RunSnapshot> };
```

(Car and tyre roles are added by the plans that give those types entries; the pilot's entries are track and driver only.)

**uiActions:** `profiles.learn.preview { profile: ProfileId; sessions: StoredSessionRef[] }`, `profiles.learn.save { profile: ProfileId; preview: string }` (the preview's fingerprint), `profiles.override.set { profile; key: EntryKey; value?: number; total?: number }`, `profiles.override.clear { profile; key }`, `profiles.exclude|include { profile; session: StoredSessionRef }`.

**Topic values:** `profiles.list`: `{ profiles: { id; type; name; stale: number }[] }`; `profiles.values`: `{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }`; `profiles.preview`: `{ fingerprint; profile; perSession: { session: StoredSessionRef; own: Record<EntryKey, number | null>; skipped?: 'openRound' | 'excluded' | 'notDriven' | 'equalCars' }[]; next: Record<EntryKey, ProfileValue>; previous: Record<EntryKey, ProfileValue> } | null`; `profiles.active`: `{ snapshot: string; changedAtFrame: FrameNumber | null }`.

- [ ] **Step 1:** Write the files; `pnpm gen:topics`; `pnpm typecheck` PASS. `ProfileAction = Extract<UiAction, { kind: `profiles.${string}` }>` in `packages/contracts/src/ui/types.ts`. Every exhaustive switch over `EstimateSource['kind']` (`rg "source.kind" packages apps`) gets the `learned` case (a port, C82), shown like `calibration` ("learned · N sessions") through the readers' own `text.ts`.
- [ ] **Step 2:** Storage: the writer stores `driver_id` from the live state's `cars[i].driverId` (255 = none → NULL); the schema bump rebuilds stored sessions on use (C61). Port `apps/bridge/test/storage/*` to the new column.
- [ ] **Step 3:** `pnpm check` PASS; commit `feat(domain): profiles, run snapshot, snapshot-chosen decision; storage keeps the driver id (C62a, C62c)`.

### Task 0c: mockup of the profiles panel (supervisor; the user approves before Task 8's test phase)

- [ ] Two HTML mockups in `docs/design/race-model/`: the pit-loss rows of a track profile (value, total ± spread, source, stale mark, declared default amber), and the learning preview (per-session own values, skipped sessions with reasons, old → new). Screenshot each with the cached headless Chromium before showing (memory); commit after approval.

---

## Wave 1 (after Wave 0; Tasks 1, 2, 3 in parallel)

### Task 1: estimators and `view.profiles` in the engine

**Scope:** `packages/engine/src/calc/`, `packages/engine/test/calc/`, `packages/engine/test/support/`, `test-support/builders/`

**Files:**
- Create: `packages/engine/src/calc/estimators.ts`, `packages/engine/src/calc/run-snapshot.ts`
- Modify: `packages/engine/src/calc/types.ts` (`EngineView.profiles`), `calc/scheduler.ts` (`SchedulerInput.profiles: DeepReadonly<RunSnapshots>`), `calc/as-of.ts` (`AsOfView` adds `'profiles'`; `asOfStored` gives declared defaults), `packages/engine/src/readers.ts` (exports), `packages/engine/test/support/scheduler.ts` (guard: `profiles` only with `'decisions'`), `test-support/builders/index.ts` (`NO_PROFILES: RunSnapshots`, `engineView({ profiles? })`)
- Test: `packages/engine/test/calc/estimators.test.ts`, `run-snapshot.test.ts`, `estimator-properties.ts` (the generic property suite, exported for Task 3 and every later unit)

**Interfaces:**
- Produces:
```ts
export type SessionSlice = { ref: StoredSessionRef; phase: WeekendPhase; projection: Projection; aiDifficulty: Known<number>; track: Known<DeepReadonly<TrackData>>;
  /** per car slot, the profile its AI-driven and its human-driven frames name in this session */ roles: { aiDriver: (ProfileId | null)[]; humanDriver: (ProfileId | null)[] }; };
export type EstimatorCtx = { config: EngineView['config'] };
export type Estimator<S> = {
  id: string; unit: string; entries: readonly EntryKey[]; blockBecause?: string; isolatedBy: string;
  profileType: ProfileType; reads: readonly EntryKey[]; teaches: readonly ('practice' | 'qualifying' | 'race')[];
  levels: { round: boolean; session: boolean }; version: number;
  declared(id: ProfileId, ctx: { track: Known<DeepReadonly<TrackData>>; config: EngineView['config'] }): Record<EntryKey, ProfileValue>;
  measure(slice: SessionSlice, ctx: EstimatorCtx): Record<ProfileId, S>;   // uses no read value (C31)
  empty: S; combine(a: S, b: S): S; subtract(a: S, b: S): S;
  estimate(s: S, prior: Record<EntryKey, ProfileValue>, reads: Readonly<Record<EntryKey, ProfileValue>>, ctx: EstimatorCtx): Record<EntryKey, ProfileValue>;
};
export function defineEstimator<S>(unit: string, e: Omit<Estimator<S>, 'unit'>): Estimator<S>;
export function chainOrder(estimators: readonly Estimator<unknown>[]): Estimator<unknown>[];   // by reads; throws on a cycle
export function profilesOf(decisions: readonly DeepReadonly<DecisionRecord>[], run: DeepReadonly<RunSnapshots>): Known<DeepReadonly<RunSnapshot>>;
export function valueOf(snapshot: DeepReadonly<RunSnapshot>, profile: ProfileId, key: EntryKey): ProfileValue | undefined;
```
- `EngineView.profiles: Known<DeepReadonly<RunSnapshot>>`, resolved like `priorsOf` (newest `snapshotChosen`, else `run.start`; a fingerprint missing from `snapshots` → `unknown('notApplicable')`; `at` fixed at 0).

- [ ] **Step 1: Write failing tests:** `run-snapshot.test.ts`: "start snapshot without a decision", "newest snapshotChosen wins", "a voided decision falls back" (with a void range), "unknown fingerprint is notApplicable", "at is 0 on every frame". `estimators.test.ts`: "chainOrder sorts by reads", "chainOrder throws on a cycle naming both ids", "a block declares blockBecause" (a two-entry estimator without it throws at define). `scheduler` guard: reading `view.profiles` without `'decisions'` throws `UndeclaredReadError`.
- [ ] **Step 2: Write `estimator-properties.ts`:** `checkEstimator(e, gen)` with fast-check over random session statistics: `combine` associative; `combine(empty, a) = a`; `subtract(combine(a, b), b) = a`; folding sessions one by one equals combining all (incremental = from scratch); and `recovers(e, simulate)`: data simulated from known values gives estimates within 2 total spreads in ≥ 90 % of 200 draws.
- [ ] **Step 3: Run** `pnpm vitest run packages/engine/test/calc/estimators.test.ts packages/engine/test/calc/run-snapshot.test.ts`: FAIL. Commit the tests.
- [ ] **Step 4 (implement):** the API above; the scheduler resolves `profilesOf` once per pass like `priorsOf`; `asOfStored` gives a snapshot of declared defaults (`NO_PROFILES` resolved).
- [ ] **Step 5: Run** the tests and `pnpm vitest related` on the changed files: PASS. Commit.

### Task 2: locate a stop on the track (shared helper)

**Scope:** `packages/analysis/src/shared/stretch/`, `packages/analysis/test/shared/stretch/`

**Files:** Create `packages/analysis/src/shared/stretch/index.ts`; Test `packages/analysis/test/shared/stretch/stretch.test.ts`

**Interfaces:**
- Produces:
```ts
/** The boundaries around a stop: the car's last crossing at or before pit entry, its first at or after pit exit. */
export type Stretch = { from: { lap: number; segment: number; at: SessionTime }; to: { lap: number; segment: number; at: SessionTime }; lineAt?: SessionTime };
export function stretchOf(stop: DeepReadonly<PitStopRecord>, crossings: readonly DeepReadonly<MiniSectorCrossing>[]): Stretch | undefined;
/** Elapsed time of `car` between the stretch's boundaries, from its crossings. */
export function elapsedOver(car: CarId, s: Stretch, crossings: readonly DeepReadonly<MiniSectorCrossing>[]): Ms | undefined;
/** The stop's lane loss: car elapsed − median of non-pitting cars' elapsed over the same boundaries × the car's ratio to the field over its last `paceLaps` green laps − stationary. */
export function stretchLoss(stop: DeepReadonly<PitStopRecord>, ctx: { crossings: readonly DeepReadonly<MiniSectorCrossing>[]; laps: readonly DeepReadonly<LapRecord>[]; pitStops: readonly DeepReadonly<PitStopRecord>[]; paceLaps: number; minField: number }): { lossMs: Known<Ms>; inLapMs: Known<Ms> };
```
- [ ] **Step 1: Failing tests** with the `crossings()` and `lap()` builders: "a green stop: loss = elapsed − field median − stationary"; "a car 0.5 % slower than the field is scaled" (expected exact ms); "SC lap, pitters left out" (5 pitters, 4 others: median of the 4); "fewer than minField non-pitting cars → insufficientData"; "no boundary after the exit → insufficientData"; "stretch across the line: inLapMs is the part before it"; "superseded crossings are ignored (currentCrossings)".
- [ ] **Step 2:** Run: FAIL; commit tests. **Step 3:** implement. **Step 4:** PASS; commit.

### Task 3: the pit-loss estimators

**Scope:** `packages/analysis/src/pit-loss/`, `packages/analysis/test/pit-loss/` (`PITWALL_WORKER_UNIT=pit-loss`)

**Files:** Create `packages/analysis/src/pit-loss/estimators.ts`; Test `packages/analysis/test/pit-loss/estimators.test.ts`

**Interfaces:**
- Consumes: Task 1 (`defineEstimator`, `checkEstimator`), Task 2 (`stretchLoss`).
- Produces: `PIT_LOSS_ESTIMATORS: readonly Estimator<unknown>[]` in chain order:
  1. `stop` → `pit-loss.stopMs` (driver; the game's `stationaryTimeMs` of non-penalty stops; pooled toward the driver population; robust centre; quick, raw values);
  2. `stopNoise` → `pit-loss.stopNoiseMs` (track, parent global; robust SD of a session's stretch losses around their own centre; reads `stopMs`);
  3. `lane` → `pit-loss.laneMs.green|vsc|sc` (track; a block: one estimator for the three conditions, `blockBecause: 'one stop sample split by condition; σ_stop shared'`; stretch losses by condition (C12a: by in-lap and out-lap); robust precision-weighted with the prior's spread; reads `stopMs`, `stopNoiseMs`; levels round and session);
  4. `inLapShare` → `pit-loss.inLapShare` (track; `inLapMs / lossMs` of counted green stops, clamped 0–1; reads `laneMs.green`).
- Declared defaults: `laneMs.*` from the track file's `defaults.pitLossMs` with **total spread 15 % of the value** (R3-Q4), `own` = total; `inLapShare` from `defaults.pitLossInLapShare`, else config `inLapShare` 0.26, spread 0.1; `stopMs` 3320 ± 300 (research 26 §2); `stopNoiseMs` 1500 ± 500 (research 26 §1). Each `note` names its source.
- `teaches: ['race']`; `measure` reads `slice.projection.pitStops`, `laps`, `crossings` only; no read value (C31).

- [ ] **Step 1: Failing tests:** `checkEstimator` on each (Task 1's suite); "a lane estimate from 0 stops is the declared default"; "with the track file 3 s off, two stops move the estimate most of the way" (k ≈ σ²/τ² ≈ 0.25 with the declared spreads; exact expected value from the formula in math §4.3); "an SC stop never counts as green"; "a penalty stop is not counted"; "inLapShare of a stretch that ends before the line is 1".
- [ ] **Step 2:** FAIL; commit. **Step 3:** implement. **Step 4:** PASS; commit.

---

## Wave 2 (after Wave 1; Tasks 4–7 in parallel, Task 8 after the mockup is approved)

### Task 4 ★: `pit-loss` reads the profiles

**Scope:** `packages/analysis/src/pit-loss/`, `packages/analysis/test/pit-loss/`, `apps/bridge/src/features/pit-loss/` (`PITWALL_WORKER_UNIT=pit-loss`)

**Files:** Modify `pit-loss/as-of.ts`, `calculator.ts`, `index.ts`; delete `pit-loss/priors.ts` and `PIT_LOSS_PRIORS` from `apps/bridge/src/features/pit-loss/register.ts` (which gains `estimators: PIT_LOSS_ESTIMATORS`); port `test/pit-loss/{pit-loss,as-of,fallback}.test.ts` (C82: ported, never dropped).

**Interfaces:**
- Consumes: Task 1 (`view.profiles`, `valueOf`), Task 3 (estimators).
- Produces: `pitLossAsOf(view: AsOfView): PitLosses` unchanged in type. Per condition: the track profile's `laneMs.<c>` value ⊕ the round's basis sessions (C62 rounds: the race's `view.basis` sessions, as the round level) ⊕ this session's stops (the session level), each by spread (math §3, §3.1). `lossMs` = lane + the stationary median of the session's stops, else the snapshot's `stopMs`; `source` `{ kind: 'learned', … }` when the track value is learned, `'default'` when declared, `'session'` when the session's share > 0.5. `calculator.reads`: `['pitStops', 'laps', 'miniSectors', 'decisions', 'spans:weekend-phase', 'drivers']` (`drivers` stays while `asOfNow` spreads every getter: agent map §10.3). The unit is quick (raw-value statistics, finding 39).

- [ ] **Step 1: Failing tests (ported and new):** "no snapshot: the track file's lane loss and its declared spread"; "learned value, no stops: the learned value"; "two green stops pull toward the session as the spreads say"; "a basis practice has no stops: the round level stays 0"; "an SC stop changes only the sc condition"; "rewind: equal to a run without the undone frames" (C33). Port every behaviour the old tests pinned that stays (penalty stops, weekend phase rows, fallback without a track file).
- [ ] **Step 2:** FAIL; commit. **Step 3:** implement. **Step 4:** PASS; `pnpm vitest related` on `packages/analysis/src/shared/forecast-field/index.ts` and the strategy units PASS (readers unchanged); commit.

### Task 5: the profile store and learning

**Scope:** `apps/bridge/src/profiles/`, `apps/bridge/test/profiles/`

**Files:** Create `apps/bridge/src/profiles/{store.ts,files.ts,stats-cache.ts,learn.ts,learn-worker.ts,validate.ts}`; Tests `apps/bridge/test/profiles/{store,learn,stats-cache,validate}.test.ts`

**Interfaces:**
- Consumes: Task 0b types and actions, Task 1 (`chainOrder`, `Estimator`), `FEATURES` (`estimators`), the weekend repository (stored projections, `driver_id` per slot).
- Produces:
```ts
export class ProfileStore {
  static open(dataDir: string, deps: ProfileStoreDeps): ProfileStore;
  apply(action: ProfileAction): ApplyResult;                      // validates (C73), publishes profiles.*
  snapshot(roles: { trackId: number; slots: readonly SlotIdentity[] }, at: string): RunSnapshot;   // drift-widened, frozen
  onSaved(listener: (profile: ProfileId) => void): () => void;    // the pipeline commits snapshotChosen (Task 6)
  close(): void;
}
```
- Files: `PITWALL_DATA_DIR/profiles/<type>/<id>.json` (`Profile`); the cache `PITWALL_DATA_DIR/profile-stats.sqlite`, table `stats(estimator, version, session_key, profile, rules_version, stat_json)`, rebuilt freely (C32).
- Learning (`learn.ts`, run in `learn-worker.ts` off the frame thread, C51): estimators in `chainOrder`, AI-driven frames first, then human-driven with the AI values fixed; skipped with a reason: sessions of an open round (C62: a race and the sessions its basis names, until the race is stored complete), excluded sessions, sessions where the role had fewer than `minCleanLaps` (config of `pit-loss`, default 3) clean laps ("driven"), equal-car sessions for car and level entries. Multiple imputation (20 draws) gives `own`, `total` and `sensitivities` (math §8.1). A save writes the preview's values unchanged and marks values stale whose read fingerprints changed.
- AI-driven frames name `driver:ai:<driverId>` (the stored `driver_id`); human-driven frames name `null` (unassigned: the default human), until the association plan (contract change §5).

- [ ] **Step 1: Failing tests** with a temporary data dir and synthetic stored sessions (builders, no real storage): "preview lists per-session own values and skips an open round with 'openRound'"; "nothing to learn: preview with no change, save refused"; "save writes exactly the previewed values"; "a relearned stopMs flags laneMs stale"; "the cache is rebuilt after deletion with equal results"; "an override outside the range is rejected" (C73); "a snapshot widens total by drift² × sessions since learned and records it".
- [ ] **Step 2:** FAIL; commit. **Step 3:** implement. **Step 4:** PASS; commit.

### Task 6: the run snapshot in the pipeline

**Scope:** `apps/bridge/src/pipeline/`, `apps/bridge/test/pipeline/`, `apps/bridge/src/cli/serve.ts`

**Files:** Create `apps/bridge/src/pipeline/snapshot-sidecar.ts` (`snapshotSidecarPath(file)`, `recordingSnapshots(file, log): RunSnapshots | null`); Modify `pipeline/feed-pipeline.ts` (`#startSnapshot` beside `#startPriors`), `session-processor.ts` (`profiles` in the scheduler input; `decide` for `snapshotChosen`), `cli/serve.ts` (open `ProfileStore`; route `profiles.*` actions); Tests `apps/bridge/test/pipeline/{snapshot-sidecar,mid-session-edit}.test.ts`

- [ ] **Step 1: Failing tests:** "live: the start snapshot is written next to the recording at the first frame with slots known"; "old recording without a snapshot sidecar: declared defaults, no throw"; "a save while a race runs on two feeds: one snapshot, snapshotChosen on each feed at its own frame, both recordings replay the switch at the same record index" (Review focus 5); "a rewind voids the decision and the run falls back to the start snapshot" (C27a).
- [ ] **Step 2:** FAIL; commit. **Step 3:** implement. **Step 4:** PASS; commit.

### Task 7: pit loss leaves the calibration set

**Scope:** `apps/bridge/src/calibration/`, `apps/bridge/test/calibration/`, `apps/ui/src/widgets/calibration-panel/`

- [ ] **Step 1: Failing tests:** the calibration store and panel list no `pitLoss.ms.*` entry; a stored set file that still has a `pitLoss.ms.green` override loads, the override is ignored and reported once in the log (no crash, nothing silently applied).
- [ ] **Step 2:** FAIL; commit. **Step 3:** implement. **Step 4:** PASS; commit.

### Task 8: the profiles panel (display; after Task 0c's approval)

**Scope:** `apps/ui/src/widgets/profiles-panel/` (`PITWALL_WORKER_UNIT=profiles-panel`)

- Reads `profiles.list`, `profiles.values`, `profiles.preview`, `optional(profiles.active)`; sends only `profiles.*` actions (C74). Declared defaults amber through `emphasis.ts` (C68); numbers through `kit/values/format.ts`; a presentation table is not needed (no sub-machine read).
- [ ] **Step 1: Failing tests:** gallery cases from the approved mockups (no snapshot, learned, stale, preview with skipped sessions); `fit.spec` cases; the widget sends `profiles.learn.save` with the preview's fingerprint only when a preview is shown.
- [ ] **Step 2:** FAIL; commit. **Step 3:** implement; add the panel to the garage default workbook (supervisor: `apps/bridge/src/ui-state/default-workbooks/garage.json`, delegated by name). **Step 4:** PASS; commit.

---

## Wave 3 (after Wave 2)

### Task 9: end to end and the accuracy guard

- [ ] **Step 1:** An E2E test (own UDP/WS ports): a fixture race segment with stops replays; learning from two synthetic stored sessions through `profiles.learn.preview`/`save`; the next session's `pitLosses.track` shows the learned lane loss with `source.kind === 'learned'`.
- [ ] **Step 2:** Research check (supervisor, pitwall-research): leave one race out over the stored races, the pilot's refined green lane loss against research 26 §1's "today" numbers. The pilot ships if its mean absolute error is no worse at n = 0, 1, 2, 3, 5 stops on the stretch measure (design §16: "no worse on the other stored races"); else report.
- [ ] **Step 3:** `pnpm check`, `pnpm test:ui`, `pnpm test:acceptance` (end of the sub-project, C88).

### Task 10: docs (supervisor)

- [ ] Contract change §5: mark the pit-loss rows migrated. Research 26 §7b (Task 0a). The live checklist gains a pit-loss row (learned value shown, a mid-race edit switches both feeds). Memory: the pilot done, the next migration plan (the pace chain, rounds, ratings files).

## Order and parallelism

Wave 0 serial (0a decides go/no-go; 0b before any worker; 0c in parallel with Wave 1, approval before Task 8). Wave 1: Tasks 1, 2, 3 in parallel (3's implement after 1 and 2 are merged). Wave 2: Tasks 4, 5, 6, 7 in parallel after Wave 1; 8 after the mockup approval. Wave 3 after Wave 2.
