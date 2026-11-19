# The AI profile: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repo every task runs as two separate `claude` processes (C82): a test worker, then an implement worker, each started in its own worktree with `PITWALL_PHASE` and `PITWALL_WORKER_SCOPE` (CLAUDE.md "Workflow"; memory: worker launch command). Briefs follow `docs/tasks/_template.md`.

**Goal:** one driver profile for every AI-driven car, learned from the AI-driven laps of every stored session, used as the AI's prior in `driver-noise` and `tyre-model` in races and in the planning round.

**Architecture:**
- The AI is a reserved person `ai` with no links. Its sessions are every stored session with an `ai` car-driver span, one feed per session uid.
- A unit declares an AI part next to its human entries: a per-session sample (cached per session in `profiles.sqlite`, so a new session computes only itself) and entries aggregated over the samples.
- The profile snapshot and `view.drivers` carry the AI profile beside the per-slot profiles. Units read it wherever they use an AI config default today.

**Tech stack:** TypeScript (Node type stripping: no enums, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, better-sqlite3, Svelte 5, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-19-ai-profile-design.md` (approved by the user 2026-11-19). Task 0a commits the contract change; read the glossary terms "driver profile", "profile snapshot", and C39, C62c, C62d, C3, C26, C31, C43, C47, C48, C73, C84.

## Global constraints

- The contract binds every change (C0); a need it blocks is a contract gap, reported, never worked around. No code before Task 0a is on main.
- Two phases per task (C82): the test worker writes the failing tests and commits; the implement worker makes them pass without touching tests or `gallery.ts`; the supervisor checks `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support` is empty.
- Supervisor-owned (C78): `packages/domain/**`, the contracts package except a unit's own topic files, the UI kit, shell, connection, theme, emphasis, `package.json`s, the lockfile, root configs, generated indexes.
- A worker runs `pnpm vitest related <files>`, `pnpm typecheck`, `pnpm lint`, `pnpm depcruise` (C88); the supervisor runs `pnpm check` before every merge.
- Compute (memory): `vitest --maxWorkers=3`; one reprocess, score or replay at a time; keep ≥ 6 GB free.
- No test reads storage, the profile store or `PITWALL_DATA_DIR` other than a fresh temporary one it made (C84). Real data only as segments.
- `recordings/` is missing in worktrees: `PITWALL_FIXTURES_DIR=/home/nklx/dev/personal/pitwall/recordings`.
- The AI person id is exactly `ai`, its display name exactly `AI`.
- No split by AI difficulty; no cold-lap or race-vs-practice entries; no in-race pace correction (spec non-goals).
- An old recording's profiles sidecar has no AI profile: its replay uses the config defaults, unchanged (C38).
- No explaining sentences in displays: labels and numbers only (memory).
- The live bridge may run from main: stop it by PID only, never `pkill -f`.
- Conventional commits ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never `git commit -a` on main.

## Review focus

1. **A session stored by two feeds** (DR's and Asymetrisch's feeds of one race): its AI laps count once. The AI profile reads one feed per session uid (the lowest `feedCar` among the uid's current rows), and an exclusion names the session by uid and weekend id, whichever feed it names. Pinned in Task 2 (`ai-profile-store.test.ts`, "two feeds, one session" and "exclude by either feed").
2. **A retired span that opens after the race is over** (a car marked retired at the session's end, seen in stored races): no retirement. Otherwise the AI retire rate roughly doubles (research `ai-profile-2026-11-19/notes.md`). Pinned in Task 3 (`residuals.retirement.test.ts`).
3. **A human car the AI drives after a disconnect**: those laps use the AI profile and count toward the AI profile, never the person's; the person's own laps are unchanged. Pinned in Task 3 (`asof.ai-profile.test.ts`, "a human seat's AI span") and Task 2 (`ai-profile-store.test.ts`, "a human seat's AI span is an AI sample").
4. **A crafted uiAction on the AI**: `drivers.add` with person `ai`, `drivers.link` to `ai`. Both are rejected `invalid` and nothing is written; exclude, include and override on `ai` work. Pinned in Task 2 (`validate.ai.test.ts`).
5. **A sidecar written before this change** (no `ai` field) decodes with `ai: null`, and its replay's `driver-noise` and `tyre-model` outputs equal those of the same run with `drivers` `null`. Pinned in Task 2 (`profile-sidecar.test.ts`) and Task 3/4 (unit tests with `ai` unknown give today's defaults).

---

## Wave 0 (supervisor, serial, before any worker)

### Task 0a: the contract change (C0)

**Files:** Modify `docs/architecture.md` (glossary "driver profile", "profile snapshot"; C39; C62c; C62d) and `docs/decisions/0015-the-pitwall-contract.md` (one line under C62c), with the exact wording of the spec's "The contract change" section.

- [ ] **Step 1:** Apply the spec's wording verbatim. In C62c the new sentence goes directly after "…for the frames a human drives it (car driver, C17)."
- [ ] **Step 2:** `rg -n "AI profile" docs/architecture.md` shows the glossary, C39, C62c (3 places) and C62d.
- [ ] **Step 3: Commit** `docs(contract): the AI profile, one driver profile for every AI-driven car (C62c, C39, C62d; approved by the user, 2026-11-19)`.

### Task 0b: domain and contracts types (C78, C81)

**Files:**
- Modify: `packages/domain/src/drivers.ts`
- Test: `packages/domain/test/drivers.test.ts` (create if missing)

**Interfaces (Produces):**

```ts
// packages/domain/src/drivers.ts
/** The AI's person id (C62c): reserved, never linked; its file is `drivers/ai.json`. */
export const AI_PERSON: PersonId = 'ai';
export const AI_DISPLAY_NAME = 'AI';
// ProfileSnapshot gains `ai`: the AI profile with its overrides applied, null without one.
export type ProfileSnapshot = { fingerprint: string; bySlot: (PersonId | null)[]; profiles: Record<PersonId, DriverProfile>; ai: DriverProfile | null };
// DriversProfilesValue.persons[i] gains `kind: 'human' | 'ai'` (the panel offers no link for the AI).
```

- [ ] **Step 1:** Add the types; `pnpm typecheck` lists every construction of `ProfileSnapshot` and `persons`. Port each with `ai: null` / `kind: 'human'`. This is a port to a changed type, a minor change (C82).
- [ ] **Step 2: Run** `pnpm typecheck && pnpm lint && pnpm depcruise`, then `pnpm vitest related` on the changed files: PASS.
- [ ] **Step 3: Commit** `feat(domain): the AI profile's types (C62c)`.

---

## Wave 1

### Task 1: `view.drivers` carries the AI profile; AI profile declarations (engine)

Scope: `packages/engine`, the two readers in `packages/analysis/src/driver-noise/asof.ts` and `packages/analysis/src/tyre-model/model.ts`, the test helpers that build `drivers: []`.

**Files:**
- Modify: `packages/engine/src/calc/types.ts:79-84` (`drivers`)
- Modify: `packages/engine/src/calc/profiles.ts` (types, `defineProfiles`, `driversOf`)
- Modify: `packages/engine/src/calc/as-of.ts:84,184-198` (`asOfStored` takes the base type; `drivers: NO_DRIVERS`)
- Modify (port the reads, no behaviour change): `driver-noise/asof.ts:234` and `tyre-model/model.ts:207` read `view.drivers.slots[car]`
- Port: the 12 files with `drivers: []` (`rg -l "drivers: \[\]" packages apps`) to `drivers: NO_DRIVERS`
- Test: `packages/engine/test/calc/profiles.test.ts` (extend)

**Interfaces (Produces):**

```ts
// packages/engine/src/calc/types.ts
/** `view.drivers` (C39, C62c): per car slot its linked person's profile, and the AI profile; fixed for the run. */
export type DriversView = { slots: readonly Known<DeepReadonly<DriverProfile>>[]; ai: Known<DeepReadonly<DriverProfile>> };
// EngineView.drivers: DriversView
export const NO_DRIVERS: DriversView; // { slots: [], ai: unknown('notApplicable') }

// packages/engine/src/calc/profiles.ts
/** A stored session as every profile aggregate reads it (what StoredDriverSession had besides its car and spans). */
export type StoredSessionBase = Omit<StoredDriverSession, 'carId' | 'humanSpans'>;
// StoredDriverSession = StoredSessionBase & { carId: CarId; humanSpans: … } (unchanged fields)
/** One stored session as the AI profile reads it: the frames each car slot's `ai` car-driver spans cover. */
export type StoredAiSession = StoredSessionBase & { aiSpans: { carId: CarId; startFrame: FrameNumber; endFrame?: FrameNumber }[] };
/** One AI entry: as ProfileEntryDecl, its aggregate over the sessions' samples. */
export type AiProfileEntryDecl<S> = { version: number; range: readonly [number, number]; aggregate(samples: readonly S[], ctx: ProfileCtx): { value: Known<number>; laps: number } };
/** A unit's AI part (C62c): one JSON-safe sample per stored session, cached per session; the AI laps it counts; its entries. */
export type AiProfilesDecl<S> = { version: number; session(session: StoredAiSession, ctx: ProfileCtx): S; samples(sample: S): number; entries: Record<string, AiProfileEntryDecl<S>> };
// ProfilesDecl gains `ai?: AiProfilesDecl<unknown>`.
export function defineProfiles<S = never>(unit: string, decl: Omit<ProfilesDecl, 'unit' | 'ai'> & { ai?: AiProfilesDecl<S> }): ProfilesDecl;
export function driversOf(snapshot: DeepReadonly<ProfileSnapshot> | null, cars: number): DriversView;
export function asOfStored(session: StoredSessionBase, ctx: ProfileCtx): AsOfView; // as-of.ts
```

- [ ] **Step 1: Write the failing tests** in `profiles.test.ts`:
  - `driversOf gives the snapshot's AI profile`: a snapshot with `ai: P` gives `ai` `known(P, 0)`, and `slots` exactly as before.
  - `driversOf without an AI profile`: `ai: null` and a `null` snapshot both give `ai` `unknown('notApplicable')`.
  - `defineProfiles keeps the AI part`: `defineProfiles('u', { entries: {}, ai })` returns `ai` unchanged.

  Also port the 12 `drivers: []` sites.
- [ ] **Step 2: Run** `pnpm vitest related packages/engine/test/calc/profiles.test.ts`: FAIL (`ai` missing).
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** the related tests, `pnpm typecheck`, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement), `test(engine): …` / `feat(engine): view.drivers carries the AI profile (C39, C62c)`.

---

## Wave 2 (parallel: Tasks 2, 3, 4; each consumes Task 1)

### Task 2: the profile store's AI person (bridge)

Scope: `apps/bridge/src/drivers/`, `apps/bridge/src/pipeline/profile-sidecar.ts`, their tests.

**Files:**
- Modify: `apps/bridge/src/drivers/compute.ts` (AI sample cache, `aiEntries`, `aiSamples`)
- Modify: `apps/bridge/src/drivers/store.ts` (the AI person, its sessions, snapshot, `drivers.profiles`)
- Modify: `apps/bridge/src/drivers/persons.ts` (load `ai.json` if present, else the AI person in memory; ignore any links it holds)
- Modify: `apps/bridge/src/drivers/validate.ts`
- Modify: `apps/bridge/src/drivers/links.ts` (`StoredSlot.aiSpans` beside `humanSpans`)
- Modify: `apps/bridge/src/pipeline/profile-sidecar.ts` (`ai` decodes; missing → `null`)
- Test: `apps/bridge/test/drivers/ai-profile-store.test.ts`, `apps/bridge/test/drivers/validate.ai.test.ts`, `apps/bridge/test/pipeline/profile-sidecar.test.ts` (extend), `apps/bridge/test/drivers/ai-profile.budget.test.ts`

**Interfaces:**
- Consumes: Task 1's `StoredAiSession`, `AiProfilesDecl`, `ProfilesDecl.ai`; Task 0b's `AI_PERSON`, `AI_DISPLAY_NAME`, `ProfileSnapshot.ai`, `kind`.
- Produces:
  - `ProfilesCache` gets a second table `ai_samples (unit TEXT, session_uid TEXT, weekend_id TEXT, version INTEGER, fingerprint TEXT, value_json TEXT, PRIMARY KEY (unit, session_uid, weekend_id))`. The fingerprint is `sha256(canonicalJson({ feedCar, rulesVersion, track: sha256(canonicalJson(track)), config }))`.
  - `ProfileRunner.aiEntries(ai: DriverPerson, sessions: readonly AiSession[]): Record<string, ProfileEntry>` with `AiSession = { stored: StoredAiSession; rulesVersion: string }`. Each unit's sample comes from the cache or `decl.ai.session`, then each entry's `aggregate` runs over the samples. `sessions` is the count of sessions, `newestSession` the newest `startedAt`. A throwing `session` or `aggregate` is logged and gives `unknown('notApplicable')` (C48).
  - `ProfileRunner.aiSamples(session: AiSession): number`: the first declaring unit's `samples`.

- [ ] **Step 1: Write the failing tests.** They use fixture stored sessions from `test-support` builders and a fresh temporary data dir (C84). Each states its assertion:
  - `ai-profile-store.test.ts`
    - "the AI person exists without a file": `drivers.profiles` lists `{ person: 'ai', displayName: 'AI', kind: 'ai', links: [] }` and the snapshot's `ai` is that profile.
    - "AI entries pool every session's AI cars": with a stub unit whose `ai.session` returns the count of AI-span cars, an entry summing them equals the sum over the sessions.
    - "two feeds, one session": two rows of one session uid give one sample, from the lower `feedCar`.
    - "exclude by either feed": `drivers.exclude { person: 'ai', session: <feed 1's ref> }` drops the session, although its sample came from feed 0.
    - "a new session computes only itself": a stub counting `ai.session` calls; after a recompute with one more session the count rose by exactly 1.
    - "a human seat's AI span is an AI sample": a slot with a `human` and an `ai` span gives its `ai` frames in `aiSpans`, its human frames stay the person's.
    - "a stale session is skipped and its rebuild requested once", as for persons.
    - "overrides apply in the snapshot": `drivers.override { person: 'ai', key, value }` gives the snapshot entry `known(value, 0)` and `drivers.profiles` the computed value beside the override.
  - `validate.ai.test.ts`: `drivers.add` with `person: 'ai'` and `drivers.add` with display name `AI` (id `ai`) → `invalid`, "the AI is a reserved driver". `drivers.link … person: 'ai'` → `invalid`, "the AI is not linked to a seat". `drivers.exclude`, `drivers.include`, `drivers.override` on `ai` → ok, writing `drivers/ai.json`.
  - `profile-sidecar.test.ts`: a sidecar without `ai` decodes with `ai: null`; one with an `ai` profile round-trips; an `ai` with `person` other than `ai` is rejected (decodes to `null`, warning).
  - `ai-profile.budget.test.ts`, speed target:
    - a cold cache over 10 long-race builder sessions (`test-support/builders`, 70 laps, 20 cars) with the real `DRIVER_NOISE_PROFILES` and `TYRE_MODEL_PROFILES` computes the AI entries in ≤ 10 s;
    - a warm recompute with all samples cached takes ≤ 200 ms;
    - one new session takes ≤ 1.5 s.
- [ ] **Step 2: Run** the new tests: FAIL.
- [ ] **Step 3: Implement.**
  - `#aiSessions()`: rows not stale with at least one `ai` car-driver span, grouped by `(sessionUid, weekendId)`, taking the lowest `playerCar`, minus the AI person's exclusions matched by `sessionUid` and `weekendId` only.
  - `snapshotFor` adds `ai: { person: 'ai', displayName: 'AI', entries: withOverrides(aiEntries, ai.overrides) }`, and the fingerprint covers it.
  - `#publishAll` appends the AI person with `kind: 'ai'`, its sessions (`laps` from `aiSamples`), and `kept`.
  - The AI person's file is written only on an edit (`writePerson`).
- [ ] **Step 4: Run** the related tests, `pnpm test:budget -- ai-profile`, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement), `feat(bridge): the AI profile in the profile store (C62c)`.

### Task 3: `driver-noise`'s AI part (analysis)

Scope (`PITWALL_WORKER_UNIT=driver-noise`): `packages/analysis/src/driver-noise/`, its tests, `apps/bridge/src/features/driver-noise/`.

**Files:**
- Modify: `packages/analysis/src/driver-noise/profiles.ts` (the `ai` part)
- Modify: `packages/analysis/src/driver-noise/asof.ts` (`PROFILE_KEYS`, `aiPriors`)
- Modify: `packages/analysis/src/driver-noise/residuals.ts:244-256` (retirements after the race is over)
- Test: `packages/analysis/test/driver-noise/profiles.ai.test.ts`, `asof.ai-profile.test.ts`, `residuals.retirement.test.ts`

**Interfaces:**
- Consumes: Task 1's `StoredAiSession`, `AiProfilesDecl`, `asOfStored(StoredSessionBase)`, `view.drivers.ai`.
- Produces:
  - `PROFILE_KEYS` gains `bigEventRate: 'driverNoise.bigEventRate'` and `retireRate: 'driverNoise.retireRate'`; both are AI entries only.
  - The sample is one per session: `AiNoiseSample = { cars: { laps; paceLaps; allLaps; sigmaMs?: number; rho?: number; mistakes; mistakeBase; mistakeMedianMs?: number; mistakeSigmaLog?: number; bigEvents; retirements }[] }`, the race session's AI-model `ModelEstimates` (`carModelsOf`) per car with AI laps. It is `{ cars: [] }` outside the race phase.

- [ ] **Step 1: Write the failing tests:**
  - `profiles.ai.test.ts`
    - "rates pool counts": two samples with retirements 1 and 0 over 100 and 300 `allLaps` give `driverNoise.retireRate` `1/400`; the same holds for `mistakeRate` (mistakes / mistakeBase) and `bigEventRate` (bigEvents / paceLaps).
    - "σ is laps-weighted": cars with σ 400 over 30 laps and 200 over 10 give 350.
    - "no AI laps": `insufficientData` and laps 0.
    - "a practice session gives no sample cars".
  - `asof.ai-profile.test.ts`
    - "the AI profile is the AI prior": with `view.drivers.ai` holding a retire rate of 0.003 and no session retirements, an AI car's `retireRatePerLap` and `aiField.retireRatePerLap` equal the shrink of no estimate towards 0.003 (= 0.003). The same holds for the mistake and big-event rates.
    - "σ prior order": this session's AI field median when measured, else the AI profile's σ, else `aiSigmaMs`.
    - "planning uses the profile": on the planning view an AI car's values are the AI profile's.
    - "without an AI profile": outputs equal today's (config defaults).
    - "a human seat's AI span": a car with a human profile in `slots` and an `ai` span open gets AI-profile priors.
  - `residuals.retirement.test.ts`: a `retired` span that opens at or after the race's session phase `finished`, or after the car's race car-activity `finished`, counts no retirement. One that opens mid-race counts one, for the model driving then.
- [ ] **Step 2: Run** them: FAIL.
- [ ] **Step 3: Implement.**
  - The AI part: `session` runs `runAsOf(UPSTREAM, asOfStored(session, ctx))`, then `carModelsOf` on that view, and takes `models.ai` of every car whose `ai` frames lie in `session.aiSpans`.
  - Bump `version` of every entry (1 → 2) so the cache recomputes after the retirement fix.
  - `aiPriors(profile, fieldSigmaMs, c)` reads each prior from `view.drivers.ai` (`profilePrior`), falling back to the config.
- [ ] **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement), `feat(analysis): driver-noise's AI profile entries; no retirement after the flag (C62c)`.

### Task 4: `tyre-model`'s AI part (analysis)

Scope (`PITWALL_WORKER_UNIT=tyre-model`): `packages/analysis/src/tyre-model/`, its tests, `apps/bridge/src/features/tyre-model/`.

**Files:**
- Modify: `packages/analysis/src/tyre-model/profiles.ts` (the `ai` part)
- Modify: `packages/analysis/src/tyre-model/model.ts:206-249` (`profileK` and the AI k)
- Test: `packages/analysis/test/tyre-model/profiles.ai.test.ts`, `model.ai-profile.test.ts`

**Interfaces:**
- Consumes: Task 1's `StoredAiSession`, `AiProfilesDecl`, `view.drivers.ai`.
- Produces: the AI entries use the same keys `wearFactorKey(compound)`. The sample is `AiWearSample = { stints: { compound: NoiseCompound; k: number; laps: number; at: number }[] }`: per AI-span stint of every car, `stintFactor` with the usable life of the session's player-car tyre sets for that compound. An AI car's own sets are hidden; use the player's sets, as `lifeSetOf` does for rivals.

- [ ] **Step 1: Write the failing tests:**
  - `profiles.ai.test.ts`: "laps-weighted k per compound" (stints k 0.8 over 10 laps and 1.0 over 30 give 0.95); "a stint outside the AI spans is not counted"; "no usable life, no stint".
  - `model.ai-profile.test.ts`:
    - "AI k from the profile": an AI car's prior rate is `profileK × 70 / usableLife` with `view.drivers.ai`'s k on the compound.
    - "without it, `aiWearFactor`".
    - "a human car in an AI span uses the AI k".
- [ ] **Step 2: Run:** FAIL.
- [ ] **Step 3: Implement.** `profileK(view, car, compound, human)` reads `slots[car]` for a human and `drivers.ai` for the AI. `k = profile?.k ?? (human ? humanWearFactor : aiWearFactor)`.
- [ ] **Step 4: Run** the related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement), `feat(analysis): tyre-model's AI wear factor from the AI profile (C62c)`.

---

## Wave 3

### Task 5a: mockup (supervisor, user approval)

- [ ] Add the AI row to the drivers-panel mockup in `docs/design/2026-11-19-ai-profile/` (`gen.mjs`, `README.md`, a full HTML document).
  - The AI is listed last, under the persons.
  - It has no seat or link control.
  - Its entries show seven driver-noise keys plus three wear factors, with override fields.
  - Its sessions list shows sessions with their AI laps and exclude toggles.
- [ ] Screenshot it with the cached headless Chromium (memory) and show the user; wait for approval.

### Task 5b: the drivers panel and the CLI show the AI (ui, bridge CLI)

Scope (`PITWALL_WORKER_UNIT=drivers-panel` plus `apps/bridge/src/cli/commands/drivers.ts`).

**Files:**
- Modify: `apps/ui/src/widgets/drivers-panel/rows.ts` (`SPECS` gains `driverNoise.bigEventRate` and `driverNoise.retireRate`, both `{ seconds: false, decimals: 4 }`), `text.ts` (labels as the approved mockup), `DriversPanel.svelte`, `fixtures.ts`
- Modify: `apps/bridge/src/cli/commands/drivers.ts` (lists the AI, last; `pitwall drivers show ai` lists its sessions)
- Test: `apps/ui/src/widgets/drivers-panel/DriversPanel.test.ts` (extend), `apps/bridge/test/cli/drivers.ai.test.ts`

- [ ] **Step 1: Write the failing tests:**
  - The AI row renders after the persons, with no link control.
  - The AI is not among the persons a seat's link selector offers.
  - Its new entries show with 4 decimals.
  - Exclude on its session sends `drivers.exclude { person: 'ai', … }`.
  - CLI: `pitwall drivers` prints an `ai` line; `pitwall drivers link <team> <n> ai` prints the bridge's rejection and exits 1.
- [ ] **Step 2: Run:** FAIL. **Step 3: Implement.** **Step 4: Run** related tests, typecheck, lint, depcruise: PASS.
- [ ] **Step 5: Commit** (test, then implement), `feat(ui): the drivers panel shows the AI profile (C62c)`.

---

## Wave 4 (supervisor)

### Task 6: gates, live data, notes

- [ ] Run `pnpm check`, `pnpm test:ui` and `pnpm test:acceptance` (with `PITWALL_DATA_DIR` set to a temp dir; the C84 test fix is still open), one at a time.
- [ ] `pnpm gen:strategy-reference`: the retirement fix changes `driver-noise` output, so expect a new hash. Regenerate and commit it.
- [ ] Merge to main, push.
- [ ] Restart nothing live. Run `pitwall drivers show ai` on the real data dir (read through the bridge) and compare it with `pitwall-research/ai-profile-2026-11-19/notes.md`: a retire rate of about 1.5–2.7 per 1000 laps and wear k of 0.73–0.88. Note the values in the run log.
- [ ] Update memory `sp4-3b-deferred-items.md`: the AI profile is built; items 26 and 30 can declare AI entries next.
