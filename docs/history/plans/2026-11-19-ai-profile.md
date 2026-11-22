# Driver association and the AI profile: implementation plan

> **Shelved 2026-11-20 (user):** superseded by the race-model end-state design in progress (profiles for tyres, tracks and drivers; profile roles and associations). Kept for reference only.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repo every task runs as two separate `claude` processes (C82): a test worker, then an implement worker, each started in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE` (CLAUDE.md "Workflow"; memory: worker launch command). Briefs follow `docs/tasks/_template.md`.

**Goal:** a person drives a car per session (a driver association, defaulted from the previous session), the AI is one driver of every AI-driven frame, and persons and the AI share one profile system whose samples are computed once per stored session, off the frame thread.

**Architecture:**
- **One profile mechanism.** A unit declares a `sample` per stored session (every car, split into a `human` and an `ai` part) and entries that aggregate the parts of one driver. Samples are cached per session row in `profiles.sqlite` and computed in the rebuild worker; aggregates run on the main thread.
- **Associations.** A stored session's association is its start association (the profiles sidecar's `bySlot`), then its `associationChosen` decisions (the decisions sidecar), then the user's corrections (`drivers/associations/`). A new session's start association comes from the previous stored session. In a running session a change is an `associationChosen` decision committed on every feed of that session.
- **`view.drivers`** = `{ slots, ai }`. A slot's person is the newest `associationChosen` decision for the car, else the snapshot's `bySlot`. The snapshot holds every person's profile and the AI profile.

**Tech stack:** TypeScript (Node type stripping: no enums, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, worker_threads, Svelte 5, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-19-ai-profile-design.md` (approved by the user 2026-11-20). Contract: C62c, C1a, C39, C62d, C75, C76 as committed in `312fe823`. Also read C3, C24, C26, C27a, C31, C38, C41, C43, C47, C48, C61, C73, C78, C80, C84, C90.

## Global constraints

- The contract binds every change (C0). A need it blocks is a contract gap: reported, never worked around.
- Two phases per task (C82). After each implement phase the supervisor checks that `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support` is empty. A test of a deleted mechanism (seat links, `unlinkedSeats`) is deleted with it; a test of behaviour that stays is ported.
- Supervisor-owned (C78): `packages/domain/**`, the contracts package except a unit's own topic files, the engine core (`state/`, the runner, the projection), the UI kit, shell, connection, theme and emphasis, `package.json`s, the lockfile, root configs and generated indexes.
- Workers run `pnpm vitest related <files>`, `pnpm typecheck`, `pnpm lint` and `pnpm depcruise` (C88); the supervisor runs `pnpm check` before every merge. Compute: `vitest --maxWorkers=3`, one reprocess or replay at a time, keep ≥ 6 GB free.
- No test reads storage, the profile store or `PITWALL_DATA_DIR` other than a fresh temporary one it made (C84). Real data only as segments. In worktrees: `PITWALL_FIXTURES_DIR=/home/nklx/dev/personal/pitwall/recordings`.
- The AI's person id is exactly `ai` and its display name exactly `AI`.
- **Rules:**
  - A stored session's association per car slot = its correction, else its newest `associationChosen` decision for the car in its decisions sidecar, else its profiles sidecar's `bySlot`, else none. It applies to all of the slot's human frames in that session. The sidecars are read, never the stored log, so a stale session needs no rebuild.
  - The previous stored session = the stored session with the newest `startedAt` before the new session's, excluding the new session's own uid, whatever its track, phase or feed.
  - A start association names a person for a human-driven slot only if the previous session's association names one for the same team and race number; otherwise `null`.
  - The row a driver's sample comes from: for a person, the row whose `playerCar` is their car, else the session's lowest `playerCar`; for the AI, the lowest `playerCar`. A session counts once.
  - Exclusions match by `sessionUid` and `weekendId` only.
- An old recording replays unchanged: its sidecar has no `ai` (decodes to `null`) and no `associationChosen` decisions (C38).
- Samples are never computed on the thread that applies frames (C61, C62c).
- No split by AI difficulty; no cold-lap or race-vs-practice entries; no in-race pace correction (spec non-goals).
- No explaining sentences in displays: labels and numbers only (memory).
- The live bridge may run from main: stop it by PID only, never `pkill -f`.
- Conventional commits ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never `git commit -a` on main.
- Every stored session rebuilds after the merge (C90: engine and domain sources change). The AI samples then recompute in the background.

## Review focus

1. **A seat whose person differs from last session** (Asymetrisch in the Ferrari tonight, DR's seat last time): the default is DR. Changing it in-session commits `associationChosen` on both feeds, and the profile store then counts those laps for Asymetrisch only. Pinned in Task 3a ("in-session decision wins over the start") and Task 3b ("both feeds get the decision").
2. **A session stored by two feeds**: each driver's laps count once, from their own feed's row where one exists. Excluding it through either feed's ref drops it. Pinned in Task 3a ("two feeds, one session", "exclude by either feed").
3. **A human seat driven by the AI after a disconnect**: those frames use the AI profile and count toward it, and the person's own laps are unchanged. Pinned in Task 1 ("an AI span reads `ai`"), Task 5 ("a human seat's AI span") and Task 6 ("a human car in an AI span uses the AI k").
4. **The previous session is stale** (an engine change between qualifying and race): the default still comes from its sidecars and corrections, and nothing waits for a rebuild. Pinned in Task 3a ("a stale previous session still gives the default").
5. **A decision voided by a flashback** still counts for the stored association, since sidecars are read, not the log. It stays a valid choice: a flashback does not change who drives. The run's `view.drivers` drops it (C27a). Pinned in Task 1 ("a voided decision is not in the view") and Task 3a ("the sidecar's decision counts").

---

## Wave 0 (supervisor)

### Task 0a: the contract change — done (`312fe823`)

### Task 0b: domain and contracts types, additive (C78, C81)

**Files:** `packages/domain/src/drivers.ts`, `packages/domain/src/records.ts`, `packages/contracts/src/ui/types.ts`, `packages/contracts/src/ui/decode.ts`, create `packages/contracts/src/topics/drivers.associations.ts`, `pnpm gen:topics`; tests `packages/domain/test/drivers.test.ts`, `packages/contracts/test/ui-decode.test.ts` (extend).

**Produces:**

```ts
// packages/domain/src/drivers.ts
export const AI_PERSON: PersonId = 'ai';
export const AI_DISPLAY_NAME = 'AI';
export type DriverKind = 'human' | 'ai';
// ProfileSnapshot gains `ai: DriverProfile | null` (the AI profile with its overrides). `profiles` now holds every person.
// DriversProfilesValue.persons[i] gains `kind: DriverKind`; the AI is listed last.
/** A car slot of a session with its seat and whether a human drives it now, and the person its association names. */
export type AssociatedSlot = { carId: CarId; team: TeamId; raceNumber: number; name: string | null; human: boolean; person: PersonId | null };
/** A running session's association, as its feeds report it (C62c). */
export type SessionAssociation = { session: SessionRef; trackId: number; slots: AssociatedSlot[] };
/** A stored session's human-driven slot that no association names, as the panel offers it for a correction. */
export type UnassignedSlot = { session: SessionRef; date: string; trackId: number; carId: CarId; team: TeamId; raceNumber: number; name: string | null };
/** `drivers.associations`: the running sessions' associations and the stored unassigned human slots, newest first. */
export type DriversAssociationsValue = { running: SessionAssociation[]; unassigned: UnassignedSlot[] };

// packages/domain/src/records.ts, DecisionRecord gains:
| { kind: 'associationChosen'; carId: CarId; person: PersonId | null; frame: FrameNumber }

// packages/contracts/src/ui/types.ts, UiAction gains:
| { kind: 'drivers.associate'; session: SessionRef; carId: CarId; person: PersonId | null }
// drivers.add gains `associate?: { session: SessionRef; carId: CarId }` beside `seat?` (seat is removed in Task 8).
```

- `drivers.associations` topic: `owner: 'core'`, `scope: 'global'`, `mode: 'state'`, `maxHz: Infinity`, value `DriversAssociationsValue`.
- Seat-link types (`DriverLink`, `DriverPerson.links`, `drivers.link`, `drivers.links`, `UnlinkedSlot`, `LiveSeat`, `DriversLinksValue`, `seat?`) stay until Task 8.

- [ ] **Step 1:** Add the types. `pnpm typecheck` lists every construction to port: `ProfileSnapshot` (`ai: null`), `persons` (`kind: 'human'`), exhaustive switches over `DecisionRecord` (`planDecisionOf`: `associationChosen` → `undefined`) and over driver actions (`checkAction`: `drivers.associate` → `invalid('not supported yet')`). Port each; this is a port to a changed type, a minor change (C82).
- [ ] **Step 2:** Decode tests: `drivers.associate` with person `null` and with a person id round-trips; a non-integer `carId` is rejected.
- [ ] **Step 3: Run** `pnpm typecheck && pnpm lint && pnpm depcruise`, then `pnpm vitest related` on the changed files: PASS.
- [ ] **Step 4: Commit** `feat(domain): driver association and AI profile types (C62c, C76)`.

---

## Wave 1 (serial)

### Task 1: `view.drivers` carries the AI profile and follows association decisions (engine)

Scope: `packages/engine/src/calc/`, `apps/bridge/src/pipeline/session-processor.ts` (one call site), the two readers' one-line ports, the `reads` of `driver-noise` and `tyre-model`, and the 8 files with `drivers: []`.

**Files:**
- Modify: `packages/engine/src/calc/types.ts:79-84`, `packages/engine/src/calc/profiles.ts` (`driversOf`), `packages/engine/src/calc/as-of.ts:192`, `packages/engine/src/calc/scheduler.ts:333`, `apps/bridge/src/pipeline/session-processor.ts:263`
- Port: `driver-noise/asof.ts:234` and `tyre-model/model.ts:207` to `view.drivers.slots[car]`; add `'decisions'` to the `reads` of `driver-noise/calculator.ts` and `tyre-model/calculator.ts` (C62c); `rg -l "drivers: \[\]" packages apps` → `NO_DRIVERS`
- Test: `packages/engine/test/calc/profiles.test.ts` (extend)

**Produces:**

```ts
// packages/engine/src/calc/types.ts
export type DriversView = { slots: readonly Known<DeepReadonly<DriverProfile>>[]; ai: Known<DeepReadonly<DriverProfile>> };
// EngineView.drivers: DriversView
export const NO_DRIVERS: DriversView; // { slots: [], ai: unknown('notApplicable') }
// packages/engine/src/calc/profiles.ts
export function driversOf(snapshot: DeepReadonly<ProfileSnapshot> | null, cars: number, decisions: readonly DeepReadonly<DecisionRecord>[]): DriversView;
```

- [ ] **Step 1: Write the failing tests** in `profiles.test.ts`:
  - "an AI span reads `ai`": a snapshot with `ai: P` gives `ai` `known(P, 0)`; `ai: null` and a `null` snapshot give `unknown('notApplicable')`.
  - "start association": with no decisions, `slots[3]` is `profiles[bySlot[3]]`.
  - "a decision wins": `associationChosen { carId: 3, person: 'asy' }` gives `slots[3]` Asymetrisch's profile although `bySlot[3]` is `'dr'`. The newest of two decisions for car 3 wins, and car 4 is untouched.
  - "a decision for none": `person: null` gives `slots[3]` `unknown('notApplicable')`.
  - "a person not in the snapshot" gives `unknown('notApplicable')`.
  - "a voided decision is not in the view": `driversOf` reads only the projection's decisions. A run with a flashback that voids the decision shows the start association again (engine runner test over the builders).
- [ ] **Step 2: Run** `pnpm vitest related packages/engine/test/calc/profiles.test.ts`: FAIL.
- [ ] **Step 3: Implement.** Pass `history.decisions` from both call sites. A slot's `Known.at` is 0 (fixed for the run, as today).
- [ ] **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(engine): view.drivers carries the AI profile and follows association decisions (C39, C62c)`.

### Task 2: one profile mechanism, samples per session (engine, both units' human entries, bridge runner)

Behaviour-preserving for humans: every human entry's value equals today's. The double count of a two-feed session stays until Task 3a.

Scope: `packages/engine/src/calc/profiles.ts`, `packages/analysis/src/driver-noise/profiles.ts` and `asof.ts` (a sample builder only), `packages/analysis/src/tyre-model/profiles.ts`, `apps/bridge/src/drivers/compute.ts`, `apps/bridge/src/drivers/store.ts` (only to call the new runner), their tests.

**Produces:**

```ts
// packages/engine/src/calc/profiles.ts
/** A stored session as a sample reads it: StoredDriverSession without carId and humanSpans. */
export type StoredSession = { session: StoredSessionRef; startedAt: string; phase: WeekendPhase; aiDifficulty: Known<number>; totalLaps: Known<number>; projection: Projection; cars: ReadonlyArray<{ carId: CarId; carKey: CarKey }>; track: Known<DeepReadonly<TrackData>> };
/** What a sample reads besides its session: the effective config (C47). No overrides: a sample is cached without them. */
export type SampleCtx = { config: EngineView['config'] };
/** One session's sample: per car its human-span part and its AI-span part (C17, C26), JSON-safe. */
export type Sample<P> = { cars: { carId: CarId; human?: P; ai?: P }[] };
export type ProfileEntryDecl<P> = { version: number; range: readonly [number, number]; drivers: readonly DriverKind[]; aggregate(parts: readonly P[], ctx: SampleCtx): { value: Known<number>; laps: number } };
export type ProfilesDecl<P = unknown> = { unit: string; version: number; sample(session: StoredSession, ctx: SampleCtx): Sample<P>; laps(part: P): number; entries: Record<string, ProfileEntryDecl<P>> };
export function defineProfiles<P>(unit: string, decl: Omit<ProfilesDecl<P>, 'unit'>): ProfilesDecl;
export function asOfStored(session: StoredSession, ctx: SampleCtx): AsOfView; // as-of.ts: replaces the StoredDriverSession form
// StoredDriverSession and the old ProfilesDecl.samples are deleted.

// apps/bridge/src/drivers/compute.ts
export type SampleKey = { sessionUid: string; weekendId: string; playerCar: CarId };
/** One driver's parts of one session, per unit (a person: their car's human part; the AI: every car's ai part). */
export type DriverSessionParts = { session: StoredSessionRef; startedAt: string; parts: Record<string, readonly unknown[]> };
// ProfilesCache gains `samples (unit, session_uid, weekend_id, player_car, version, fingerprint, value_json, PRIMARY KEY (unit, session_uid, weekend_id, player_car))`;
// a sample's fingerprint = sha256(canonicalJson({ rulesVersion, track: sha256(canonicalJson(track)), config })).
ProfileRunner.samplesOf(key: SampleKey, stored: StoredSession, rulesVersion: string): Record<string, Sample<unknown>> | undefined; // cache, else computed (this task: in-process)
ProfileRunner.entries(driver: { id: PersonId; kind: DriverKind }, sessions: readonly DriverSessionParts[]): Record<string, ProfileEntry>; // entries whose `drivers` include `kind`
ProfileRunner.sessionValues(kind: DriverKind, session: DriverSessionParts): Record<string, Known<number>>;
ProfileRunner.lapsOf(session: DriverSessionParts): number; // the first declaring unit's `laps` summed over its parts
```

- `driver-noise`'s sample: one `runAsOf(UPSTREAM, asOfStored(session, ctx))`, then each car's `human` part from a new `noiseSampleAsOf(view): Sample<NoisePart>` in `asof.ts`. It computes `carModelsOf` and the field once and `entryOf(..., 'human')` per car with a human span. `NoisePart = { laps: number; at: number; sigmaMs?: number; rho?: number; mistakeRate?: number; mistakeMedianMs?: number; mistakeSigmaLog?: number }`. Its five human entries are the laps-weighted means they are today.
- `tyre-model`'s sample: per car its stints cut from its human-span laps, as today's `humanStints`, `human: { stints: { compound: NoiseCompound; k: number; laps: number; at: number }[] }`. The entries are today's `factorEntry` over the parts.
- Every entry `version` bumps by 1 so the entry cache recomputes; `ProfilesDecl.version` starts at 1.

- [ ] **Step 1: Write the failing tests.**
  - `packages/analysis/test/driver-noise/profiles.sample.test.ts`: on a builder race with two human cars, the sample has a `human` part for both cars and none for AI cars. Each part equals today's `humanNoiseAsOf` values for that car (computed in the test from `asof.ts`).
  - `packages/analysis/test/tyre-model/profiles.sample.test.ts`: the same for stints; a stint outside a human span is not in `human`.
  - Port `profiles.test.ts` of both units to the new shape. The values stay as asserted today.
  - `apps/bridge/test/drivers/compute.test.ts`: a second `samplesOf` for the same key and fingerprint computes nothing (a counting stub unit); a changed `rulesVersion` recomputes; `entries` for `kind: 'human'` skips an entry with `drivers: ['ai']`; a throwing `sample` or `aggregate` gives `unknown('notApplicable')`, logged (C48).
  - `apps/bridge/test/drivers/store.test.ts`: the existing assertions hold unchanged (DR's and Asymetrisch's entries are as before).
- [ ] **Step 2: Run** them: FAIL.
- [ ] **Step 3: Implement** the interfaces. `store.ts` builds each linked slot's `DriverSessionParts` from `samplesOf` (the car's `human` part) and calls `entries`.
- [ ] **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `refactor(analysis): one profile mechanism, a sample per stored session (C62c)`.

---

## Wave 2 (parallel: 3a, 5, 6; each consumes Tasks 1 and 2)

### Task 3a: associations and the AI person in the profile store (bridge)

Scope: `apps/bridge/src/drivers/`, `apps/bridge/src/pipeline/profile-sidecar.ts`, their tests.

**Files:**
- Create: `apps/bridge/src/drivers/associations.ts`
- Modify: `store.ts`, `persons.ts` (the AI person; `sameSession` by uid and weekend id; migration), `validate.ts`, `links.ts` (reduced to `storedSlots` with `humanSpans` and `aiSpans`; seat matching deleted after the migration), `compute.ts` (nothing new beyond Task 2), `apps/bridge/src/pipeline/profile-sidecar.ts`
- Test: create `apps/bridge/test/drivers/associations.test.ts`, `apps/bridge/test/drivers/ai-person.test.ts`, `apps/bridge/test/drivers/migration.test.ts`; port `store.test.ts`; extend `apps/bridge/test/pipeline/profiles-sidecar.test.ts`

**Produces:**

```ts
// apps/bridge/src/drivers/associations.ts
/** Per car slot (index = car id) the person, or null. */
export type Association = (PersonId | null)[];
/** `drivers/associations/<sessionUid>-<weekendId>.json`: the user's corrections of one stored session. */
export type AssociationFile = { session: SessionRef; corrections: Record<string, PersonId | null> };
/** A stored session's association (Global constraints, "Rules"): its lowest-feed row's sidecars, then the corrections. */
export function associationOf(rows: readonly Pick<DriverSessionRow, 'playerCar' | 'pwrecPath'>[], file: AssociationFile | undefined, log: Logger): Association;
/** A new session's start association: per human slot the previous session's person on the same team and race number. */
export function defaultAssociation(slots: readonly SlotIdentity[], previous: { cars: readonly { carId: CarId; carKey: CarKey }[]; association: Association } | undefined): Association;
export function readAssociationFile(root: string, session: SessionRef, log: Logger): AssociationFile | undefined;
export function writeAssociationFile(root: string, file: AssociationFile): void;

// apps/bridge/src/drivers/store.ts
// SlotIdentity gains `human: boolean` (its car-driver span is `human` at that frame).
ProfileStore.startSnapshot(slots: readonly SlotIdentity[], session: StoredSessionRef, startedAt: string): ProfileSnapshot; // bySlot = defaultAssociation; replaces snapshotFor
ProfileStore.storedSnapshot(session: SessionRef): ProfileSnapshot | null; // bySlot = associationOf; for the planning round (C62d)
ProfileStore.checkAssociate(action: Extract<DriverAction, { kind: 'drivers.associate' }>): ApplyResult; // person exists or null, not 'ai', car slot exists
ProfileStore.runningAssociation(feedId: FeedId, value: SessionAssociation | null): void; // a feed's report, merged per session uid into `drivers.associations.running`
// `apply({ kind: 'drivers.associate' })` writes a correction (the routing in Task 3b sends it here only when no feed runs the session).
// `feedSeats` and `linkSeat` are deleted.
```

- [ ] **Step 1: Write the failing tests.** Builder sessions and a fresh temporary data dir (C84); sidecars written by the test.
  - `associations.test.ts`
    - "start, decisions, corrections": `bySlot[3]='dr'`, a decisions sidecar with `associationChosen {3, 'asy'}` and a correction `{3: null}` give `null`. Without the correction `'asy'`; without the decision `'dr'`.
    - "the sidecar's decision counts": a decision followed by a flashback in the same sidecar still names the person.
    - "default from the previous session": previous slot 7 is Mercedes #12 associated `'asy'`; a new session's human slot 2 on Mercedes #12 gets `'asy'`. Slot 2 driven by the AI now gives `null`. Mercedes #12 unassociated last time gives `null`.
    - "strictly the previous session": `'asy'` two sessions back, AI-driven last session → `null`.
    - "previous session = newest started before, own uid excluded": a second row of the new session's uid is not the previous one.
    - "a stale previous session still gives the default": a stale row with sidecars gives the same default as a current one.
  - `store.test.ts` (ported)
    - "in-session decision wins over the start": Asymetrisch's profile counts slot 3's human laps of that session; DR's does not.
    - "two feeds, one session": two rows of one uid give one session per driver; DR's part comes from the row whose `playerCar` is DR's car, the AI's from the lowest `playerCar`.
    - "exclude by either feed": `drivers.exclude` naming feed 1's ref drops the session for that driver, whichever row the part came from.
    - "a correction after the session": `drivers.associate` on a stored session writes `drivers/associations/<uid>-<wid>.json` and moves the laps to the named person at once.
    - "the snapshot holds every person": `startSnapshot` lists every person's profile with overrides, and `ai`.
    - "a link edit is gone": `drivers.link` is rejected `invalid`.
  - `ai-person.test.ts`
    - "the AI exists without a file": `drivers.profiles` lists `{ person: 'ai', displayName: 'AI', kind: 'ai' }` last.
    - "AI entries pool every session's AI cars": a stub unit's AI entry summing its parts equals the sum over sessions.
    - "a human seat's AI span is an AI part": a slot with a `human` and an `ai` span gives its AI frames to the AI and its human frames to the person.
    - `drivers.add` with person `ai` or display name `AI` → `invalid`, "the AI is a reserved driver". `drivers.associate` with person `'ai'` → `invalid`, "the AI needs no association". `exclude`, `include` and `override` on `ai` → ok, writing `drivers/ai.json`.
  - `migration.test.ts`: persons with seat links and three stored sessions give association files whose corrections name the linked person on every matching slot. The person files are rewritten without `links`. A second open changes nothing. An existing correction is kept.
  - `profiles-sidecar.test.ts`: a sidecar without `ai` decodes with `ai: null`; one with `ai` round-trips; an `ai` whose `person` is not `ai` decodes to `null` with a warning.
- [ ] **Step 2: Run** them: FAIL.
- [ ] **Step 3: Implement** the interfaces and the rules in "Global constraints".
  - `drivers.profiles` sessions per driver: the rows chosen by the rule, with `laps` from `lapsOf`.
  - `drivers.associations.unassigned`: stored human-span slots whose association is `null`, newest first.
- [ ] **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(bridge): driver associations and the AI person in the profile store (C62c)`.

### Task 5: `driver-noise`'s AI part (analysis)

Scope (`PITWALL_WORKER_UNIT=driver-noise`): `packages/analysis/src/driver-noise/`, its tests, `apps/bridge/src/features/driver-noise/`.

**Produces:**
- `PROFILE_KEYS` gains `bigEventRate: 'driverNoise.bigEventRate'` and `retireRate: 'driverNoise.retireRate'`, with `drivers: ['ai']`.
- The five existing entries get `drivers: ['human', 'ai']`.
- `NoisePart` gains `counts?: { paceLaps; allLaps; mistakes; mistakeBase; bigEvents; retirements }`.
- The sample fills each car's `ai` part from its AI-model `ModelEstimates` (raw σ, ρ, mistake size and the counts) over the car's `ai`-span laps.

- [ ] **Step 1: Write the failing tests:**
  - `profiles.ai.test.ts`
    - "rates pool counts": parts with retirements 1 and 0 over 100 and 300 `allLaps` give `retireRate` `1/400`. The same holds for mistakes (mistakes / mistakeBase) and big events (bigEvents / paceLaps).
    - "σ is laps-weighted": σ 400 over 30 laps and 200 over 10 give 350.
    - "no AI laps": `insufficientData`, laps 0.
    - "a practice session gives no AI part".
  - `asof.ai-profile.test.ts`
    - "the AI profile is the AI prior": with `view.drivers.ai` holding a retire rate of 0.003 and no session retirements, an AI car's `retireRatePerLap` and `aiField.retireRatePerLap` are 0.003. The same holds for mistake and big-event rates.
    - "σ prior order": this session's AI field median when measured, else the AI profile's σ, else `aiSigmaMs`.
    - "planning uses the profile": on the planning view an AI car's values are the AI profile's.
    - "without an AI profile": outputs equal today's.
    - "a human seat's AI span": a car with a human profile in `slots` and an `ai` span open gets AI priors.
  - `residuals.retirement.test.ts`: a `retired` span that opens at or after the session phase `finished`, or after the car's race car-activity `finished`, counts no retirement. One that opens mid-race counts one, for the model driving then.
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.** `aiPriors` reads each prior from `view.drivers.ai`, falling back to config. Fix `residuals.ts:244-256`. Bump `version` of every entry and of the declaration.
- [ ] **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(analysis): driver-noise's AI profile entries; no retirement after the flag (C62c)`.

### Task 6: `tyre-model`'s AI part (analysis)

Scope (`PITWALL_WORKER_UNIT=tyre-model`): `packages/analysis/src/tyre-model/`, its tests, `apps/bridge/src/features/tyre-model/`.

**Produces:**
- Each car's `ai` part: stints cut from its `ai`-span laps. A stint's usable life comes from the car's own sets, else the session's player-car sets for the compound (as `lifeSetOf` does for rivals). A stint whose wear is unknown (realism) gives none.
- `wearFactorKey(compound)` entries get `drivers: ['human', 'ai']`.
- `profileK(view, car, compound, human)` reads `slots[car]` for a human and `drivers.ai` for the AI: `k = profile?.k ?? (human ? humanWearFactor : aiWearFactor)`.

- [ ] **Step 1: Write the failing tests:**
  - `profiles.ai.test.ts`: "laps-weighted k per compound" (k 0.8 over 10 laps and 1.0 over 30 give 0.95); "a stint outside the AI spans is not counted"; "no usable life, no stint"; "hidden wear, no stint".
  - `model.ai-profile.test.ts`:
    - "AI k from the profile": an AI car's prior rate is `gamePriorRatePct(usableLife, k, limitPct)` with `view.drivers.ai`'s k.
    - "without it, `aiWearFactor`".
    - "a human car in an AI span uses the AI k".
- [ ] **Step 2: Run:** FAIL. **Step 3: Implement.** **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(analysis): tyre-model's AI wear factor from the AI profile (C62c)`.

---

## Wave 3 (parallel: 3b, 4, 7a)

### Task 3b: association decisions across a session's feeds (bridge pipeline, planning)

Scope: `apps/bridge/src/pipeline/`, `apps/bridge/src/planning/`, `apps/bridge/src/cli/serve.ts` (wiring), their tests.

**Files:**
- Create: `apps/bridge/src/pipeline/association-routing.ts`
- Modify: `feed-pipeline.ts` (start snapshot with human slots; `commitAssociation`; report `runningAssociation`; delete `#reportHumanSeats` and `onSeats`), `team-feeds.ts` (`sessionFeeds`), `decision-sidecars.ts` (decode `associationChosen`), `session-processor.ts` (`SlotIdentity.human`), `planning/runner.ts:402` (`storedSnapshot`), `planning/replay.ts` (drop `associationChosen` from the replayed decisions), `cli/serve.ts` (route `drivers.associate`)
- Test: create `apps/bridge/test/pipeline/association-routing.test.ts`, `association-replay.test.ts`; delete `unlinked-seats.test.ts` (its mechanism is deleted, C82); extend `apps/bridge/test/planning/*` with "the round uses the corrected association"

**Produces:**

```ts
// team-feeds.ts
TeamFeeds.sessionFeeds(sessionUid: string): FeedId[]; // every feed whose running session has this uid (C1a)
// feed-pipeline.ts
FeedPipeline.commitAssociation(carId: CarId, person: PersonId | null): DecisionResult; // as commitBasis: the next frame, the decisions sidecar
FeedPipeline.runningSessionUid(): string | undefined; // the running session's uid; undefined without one
// association-routing.ts
export class AssociationRouting {
  constructor(o: { teams: TeamFeeds; pipelines: ReadonlyMap<FeedId, Pick<FeedPipeline, 'commitAssociation' | 'runningSessionUid'>>; profiles: Pick<ProfileStore, 'checkAssociate' | 'apply'> });
  /** A running session: committed on every feed of it, kept per (uid, car) for a feed that joins later; else a correction. */
  associate(action: Extract<UiAction, { kind: 'drivers.associate' }>): Promise<ActionOutcome>;
  /** A feed's first frame with its slots known: it is handed the kept decisions of its session, newest per car (C76). */
  joined(feedId: FeedId, sessionUid: string): void;
}
```

- [ ] **Step 1: Write the failing tests:**
  - "both feeds get the decision": two feeds of one session; `drivers.associate` on the session commits `associationChosen` on both decisions sidecars, and each `view.drivers.slots[car]` changes from that frame.
  - "a feed that joins later" is handed the newest decision per car at its first frame with slots known.
  - "no running session": the action is a correction (store `apply`), and no feed gets a decision.
  - "invalid": person `'ai'` or an unknown person is rejected before any commit (C73).
  - "start snapshot": the first frame with Participants asks `startSnapshot` with `human` per slot from the car-driver spans; the snapshot is written to the profiles sidecar.
  - `association-replay.test.ts`: a replay of a recording with an `associationChosen` in its sidecar gives the same `view.drivers` per frame as the live run (C38); an old recording without one equals its run with `drivers` from `bySlot` only.
  - "the round uses the corrected association": the planning round's snapshot is `storedSnapshot(qualifying)`, and a correction made after the qualifying changes the round's AI and human priors.
- [ ] **Step 2: Run:** FAIL. **Step 3: Implement.** **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(bridge): association decisions on every feed of a session (C1a, C62c, C76)`.

### Task 4: profile samples off the frame thread (bridge)

Scope: `apps/bridge/src/cli/rebuild-worker.ts`, `apps/bridge/src/storage/rebuild-messages.ts`, `rebuild-service.ts`, `rebuild-service-types.ts`, `apps/bridge/src/drivers/compute.ts`, `store.ts`, their tests.

**Produces:**
- `WorkerJob` gains `{ id; kind: 'profileSamples'; dbPath: string; key: SessionKey; rulesVersion: string; fallback: FallbackConfig }`. The reply is `{ type: 'samples'; samples: Record<string, { version: number; value: Sample<unknown> }> }`.
- The worker opens the database read-only, reads the row's projection, and runs every `FEATURES` profile declaration's `sample`.
- `RebuildService.profileSamples(key: SessionKey): Promise<Record<string, { version: number; value: Sample<unknown> }>>`, in the same queue, after every `firstRead`, `runningBasis` and `planning` job.
- `ProfileStoreDeps.samples(key)`. `ProfileRunner.samplesOf` never computes in-process: a miss returns `undefined` and the store asks `deps.samples` once per key. On the answer it caches, recomputes and publishes.

- [ ] **Step 1: Write the failing tests:**
  - "a miss asks the worker once": two recomputes before the answer ask once; after it, `drivers.profiles` includes the session.
  - "the main thread computes no sample": a stub declaration whose `sample` throws when called on the main thread is never called by the store.
  - "a snapshot while samples are missing" holds the profiles without the missing sessions, and a later session start holds them.
  - `ai-profile.budget.test.ts`: one long-race builder session (70 laps, 20 cars), the real `driver-noise` and `tyre-model` samples: ≤ 1.5 s. Aggregates of every driver over 252 cached synthetic sessions: ≤ 200 ms.
- [ ] **Step 2: Run:** FAIL. **Step 3: Implement.** **Step 4: Run** the related tests, `pnpm test:budget -- ai-profile`, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(bridge): profile samples in the rebuild worker (C61, C62c)`.

### Task 7a: mockup (supervisor, user approval)

- [ ] Add to the drivers-panel mockup in `docs/design/2026-11-20-driver-association/` (`gen.mjs`, `README.md`, a full HTML document):
  - **Session:** per running session its human slots (team, number, game name where shown) with a person selector, `unknown` included.
  - **Persons, then AI:** entries with override fields (seven driver-noise keys and three wear factors for the AI); sessions with laps and exclude toggles.
  - **Unassigned:** stored human slots without a person, each with a person selector.
  - **Top bar:** `unassigned n` for the running sessions' human slots without a person.
- [ ] Screenshot it with the cached headless Chromium (memory) and show the user; wait for approval.

---

## Wave 4

### Task 7b: the drivers panel and the CLI (ui widget, bridge CLI)

Scope: `PITWALL_WORKER_UNIT=drivers-panel` plus `apps/bridge/src/cli/commands/drivers.ts`.

**Files:** `apps/ui/src/widgets/drivers-panel/{widget.ts,rows.ts,text.ts,DriversPanel.svelte,fixtures.ts}`, `apps/bridge/src/cli/commands/drivers.ts`; tests `DriversPanel.test.ts` (port), `apps/bridge/test/cli/drivers.test.ts` (port).

- Widget data: `profiles` and `associations: topic('drivers.associations')` (`links` removed).
- Actions: `drivers.add`, `drivers.associate`, `drivers.exclude`, `drivers.include`, `drivers.override`, `drivers.override.clear`.
- `rows.ts` `SPECS` gains `driverNoise.bigEventRate` and `driverNoise.retireRate`, both `{ seconds: false, decimals: 4 }`.
- CLI: `pitwall drivers` lists persons, then `ai`; `pitwall drivers show <id>` lists its sessions; `pitwall drivers associate <sessionUid> <weekendId> <car> <person|none>`; `link` and `unlink` are removed (usage error).

- [ ] **Step 1: Write the failing tests:**
  - Picking a person on a running slot sends `drivers.associate { session, carId, person }`; `unknown` sends `person: null`.
  - The AI is listed after the persons and is not offered in any selector.
  - The AI's two new entries show with 4 decimals.
  - An unassigned stored slot's selector sends `drivers.associate`.
  - CLI: `pitwall drivers` prints an `ai` line last; `associate … ai` prints the bridge's rejection and exits 1; `link` is a usage error.
- [ ] **Step 2: Run:** FAIL. **Step 3: Implement** as the approved mockup. **Step 4: Run** related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement) `feat(ui): drivers panel associates cars per session and shows the AI (C62c)`.

### Task 8: top bar and the removal of seat links (supervisor, C78)

- [ ] `apps/ui/src/shell/topbar/`: `Unlinked.svelte` becomes `Unassigned.svelte`. It counts `drivers.associations.running[].slots` with `human && person === null` and invokes `drivers.open`; nothing at 0. Port `apps/ui/test/shell/garage-setup.test.ts`.
- [ ] Delete `DriverLink`, `DriverPerson.links`, `UnlinkedSlot`, `LiveSeat`, `DriversLinksValue`, `drivers.link`, `drivers.add`'s `seat`, `packages/contracts/src/topics/drivers.links.ts`, and their decode cases; `pnpm gen`. `rg -n "DriverLink|drivers\.links|unlinkedSeats|LiveSeat" packages apps` is empty.
- [ ] Run related tests, typecheck, lint, depcruise: PASS. Commit `refactor: remove seat links (C62c)`.

---

## Wave 5 (supervisor)

### Task 9: gates, live data, notes

- [ ] Run `pnpm check`, `pnpm test:ui` and `pnpm test:acceptance` (with `PITWALL_DATA_DIR` set to a temp dir), one at a time.
- [ ] `pnpm gen:strategy-reference`: the retirement fix changes `driver-noise`'s output, so expect a new hash. Regenerate and commit it.
- [ ] Merge to main and push.
- [ ] Restart nothing live. On the real data dir, through the bridge:
  - `pitwall drivers` shows the migrated associations: DR and Asymetrisch with their old laps, minus the double count.
  - `pitwall drivers show ai` once the background samples finish: compare with `pitwall-research/ai-profile-2026-11-19/notes.md` (a retire rate of about 1.5–2.7 per 1000 laps, wear k 0.73–0.88).
  - Note the values in the run log.
- [ ] Update memory: `sp4-3b-deferred-items.md` (the AI profile is built; items 26 and 30 can declare AI entries next) and `league-drivers.md` (seat attribution is per session now).
