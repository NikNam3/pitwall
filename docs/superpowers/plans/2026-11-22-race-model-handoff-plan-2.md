# Race model on profiles: handoff for Plan 2's writer

Written 2026-11-22 at Plan 1's ready marker (Task H1). Sources: run log `docs/superpowers/plans/2026-11-22-race-model-run-log.md`, ledger `.superpowers/sdd/2026-11-22-race-model/` (`progress.md`, `status.tsv`, `reports/`, `reviews/`; gitignored), the code on `race-model/integ` (worktree `../pitwall-wt/rm-integ`) and `race-model/m11` (worktree `../pitwall-wt/rm-m11`).

## 0. What Plan 2 is for

Plan 2 ("Estimators, consumers, checks", progress page bar 2) builds on Plan 1's foundation: the run snapshot in the run (M5), roles and the association (M6), learning (M7), the garage panel (M9), scoring with given profiles (M10), the closure check (X1), the chained Monte Carlo draw (C7), the twenty estimators E1–E20 against F8's fixed keys, and the consumers C1–C6, C8 that read their refined values. Its ready marker (Plan 3 can be written) is M5, M6, M7, M10, X1, C7 merged. Nothing in Plan 2 switches today's model off; Plan 3 integrates, migrates and accepts. **The user approves Plan 2 before it runs. "Good, let's do X" is not approval: wait for an explicit approval of the written plan, then for an explicit go.**

## 1. Integration branch and what is merged

`race-model/integ` head: **`9c555773`** (`feat(bridge): the profile store opens with the entry catalogue and the zero points (M4 + F8, supervisor minor change)`). Branched from main `16c684d7`; main has 12 later commits, all under `docs/` (run log, progress), not merged into integ. F3, F4, F6 and F7, which the plan expected to still be running at the ready marker, are already merged.

| Task | What | Merge (or commit) on integ | Review (C89) |
|---|---|---|---|
| F1 | types and contracts | `084f28f6` (direct, delegated agent), review fix `7e15c655` | 3 findings, fixed (C39, C41, C1a/C76) |
| F2 | storage schema 8 | `7669e70d` | clean (note: §8 M7) |
| F3 | garage panel mockups | `69c75dd2` | docs only; approved by the user as drawn |
| F4 | forecast-score breakdown | `c1a0db15` | clean |
| F5 | ratings file + loader | `dc2ad3d3` | clean |
| F6 | mistake detector `mistakes` | `a01d3f1f` | clean (C26 fix `2e6488fd` before merge) |
| F7 | stretch helper | `877157a8` | clean (owners-guard fix `d4fc7b02` before merge) |
| F8 | entry catalogue + skeletons | `13cc6da2` | clean (notes: §4, §8) |
| M1 | `view.profiles`, roles, estimator registry, `checkEstimator` | `15d1e6d2`, readers exports `062e9765`, review fix `4978d703` | 1 finding fixed (C26) |
| M2 | statistic families | `d34fd2c9` | clean |
| M3 | slices, rounds, conditions | `09590aa9` (`stopCondition` by supervisor `e2badb8b`) | clean |
| M4 | profile store | `3f06f931`, wiring `9c555773` | clean (notes: §8 M5) |
| M11 | held-out check harness, `pitwall profiles check` | test `3e933c5a`, supervisor registration `8889a492`, `8164d634`, merge `71541713`; `pnpm check` 869/869 | 2 findings, fixable; fix round running on `race-model/m11-fix` (see §6) |

## 2. Every interface as built

Paths from the repo root. "differs:" = differs from Plan 1's text, with reason and ruling.

### F1: types and contracts

`packages/domain/src/profiles.ts`: as planned (`PROFILE_TYPES`, `ProfileType`, `ProfileId`, `EntryKey`, `SESSION_KINDS`, `SessionKind`, `CONDITIONS`, `ProfileKind`, `ParentRef`, `ZeroPoint`, `ReferenceSet`, `EntryDeclaration`, `ValueSource`, `ProfileValue`, `Profile`, `ProfileRole`, `Association`, `RunSnapshot`, `RunSnapshots`), plus:

```ts
export type ProfilesView = { snapshot: string; association: Association; values: Record<ProfileId, Record<EntryKey, ProfileValue>> };
export function profileAbove(id: ProfileId): ProfileId | null;   // throws Error('not a profile id: …') on a malformed id
export function profileKindOf(id: ProfileId): ProfileKind;       // tyre 7 inter, 8 wet, other compounds slick; throws as above
```

- differs: **`EngineView.profiles: Known<DeepReadonly<ProfilesView>>`** (`packages/engine/src/calc/types.ts:91`), not `Known<DeepReadonly<RunSnapshot>>`. Reason: C39 ("per profile role, value of profile that association names at frame, + every population profile's values … Nothing else reaches a unit"); F1 review finding 1. Ruling: `ProfilesView` = fingerprint in force, association at the pass, values of named + population profiles only.
- Id rules: numeric parts canonical decimal (`0` or no leading zero); a person slug any non-empty string without `:`.
- differs: `SessionKind` kept the plan's name; the SP4.3c guard `packages/domain/test/one-vocabulary.test.ts` now pins `type SessionKind =` to `packages/domain/src/profiles.ts` only (ruling, run log).
- `packages/domain/src/ratings-file.ts` (`DriverRatings`, `RatingsFile`), `packages/domain/src/mistakes.ts` (`LOSS_KINDS`, `MiniSectorLoss`, `MistakesOutput`): as planned.
- `packages/domain/src/records.ts` `DecisionRecord` gains `{ kind: 'snapshotChosen'; snapshot: string; frame }`, `{ kind: 'association'; role: ProfileRole; profile: ProfileId | null; frame }`.
- `packages/engine/src/calc/estimator-types.ts`: `EstimatorId`, `SessionSlice`, `FrameRange`, `ReadValue`, `ProfileValues`, `Estimator<S>`, `EstimatorCtx` exactly as the plan's text; exported (types) from `@pitwall/engine/readers`.
- `packages/engine/src/calc/scheduler.ts`: `SchedulerInput.profiles: DeepReadonly<RunSnapshots> | null`. `apps/bridge/src/pipeline/session-processor.ts` passes `null` (M5 replaces it); its `view` getter gives `unknown('notApplicable')`. `calc/as-of.ts`: `asOfStored(session: StoredDriverSession, ctx: ProfileCtx, profiles: AsOfView['profiles'] = unknown('notApplicable')): AsOfView`; `asOfNow` copies `profiles`. `test-support/builders`: `NO_PROFILES = null`, `engineView({ profiles? })`. `packages/analysis/src/forecast-score/job.ts` as-of base: `profiles: unknown('notApplicable')`.
- Topics (`packages/contracts/src/topics/`): `profiles.list` `ProfilesList`, `profiles.values` `ProfilesValues`, `profiles.preview` `ProfilesPreview` (global, core, state, ∞ Hz); `profiles.active` `ProfilesActive`, `profiles.association` `ProfilesAssociation` (feed, core, state, ∞ Hz); shapes as planned. `profiles.active` and `profiles.association` are in `apps/bridge/test/helpers/not-yet-bound.ts` (`NOT_YET_BOUND`): the task that publishes them removes them there.
- uiActions (`packages/contracts/src/ui/types.ts:95–114`), `ProfileAction = Extract<UiAction, { kind: \`profiles.${string}\` }>`:
  - `profiles.person.create { name }`, `profiles.override.set { profile; key; value?; total?; note }`, `profiles.override.clear { profile; key }`, `{ kind: 'profiles.exclude' | 'profiles.include'; profile; session: SessionRef }` (one union member), `profiles.learn.preview { profiles: ProfileId[] | 'all'; sessions: SessionRef[] }`, `profiles.learn.save { preview: string }`, `profiles.association.correct { session: SessionRef; role; profile: ProfileId | null }`.
  - differs: **`{ kind: 'profiles.association.set'; feedId: FeedId; role: ProfileRole; profile: ProfileId | null }`**: gains `feedId`. Reason: C1a, C76 (session-scoped decision; with feeds of different sessions the bridge must know which session); F1 review finding 3. Ruling: the session = that feed's session; the bridge commits to every feed of it.
  - decoders in `packages/contracts/src/ui/decode.ts`, plus `decodeProfileRole` (car slot 0…21; tyre whole number ≥ 0).
- differs: `ActionOutcome` (`packages/contracts/src/messages.ts:33`) reason union gains `'notYet'`; `CONTRACT_VERSION` 15 → 16 (`packages/contracts/src/version.ts`). Ruling (run log).
- Not built (open for Plan 2): `apps/bridge/src/pipeline/decision-sidecars.ts` `decodeGivenDecision` has no case for `snapshotChosen` or `association`; its `default` fails the whole sidecar (§8 M5, M6).

### F2: storage schema 8 (`apps/bridge/src/storage/`)

```ts
// db.ts
export const SCHEMA_VERSION = 8;
export type StoredCar = { carId: CarId; carKey: CarKey; driver: Known<string>; driverId: number | null };
export type StoredSessionRow = SessionRow & { rulesVersion: string; complete: boolean; startBasis: SessionBasis | null };
// weekend-repository.ts
finalBasisInputs(key: SessionKey): { startBasis: SessionBasis | null; decisions: DecisionRecord[] };   // SessionKey = { sessionUid; weekendId; playerCar }
```

- Columns: `cars.driver_id INTEGER`, `sessions.start_basis TEXT` (JSON `SessionBasis`), each last in its table.
- differs: `startBasis` is on storage's `StoredSessionRow` (and `finalBasisInputs`' result), **not** on the engine's `StoredSession`. Ruling F2 Q1 (a): the view has no use for it.
- Driver id: the game's 255 → NULL (writer, `NO_DRIVER_ID`); a slot without a participant (empty name) → NULL (`apps/bridge/src/pipeline/session-storage.ts` `carsOf`; the game's zero-filled 0 is Sainz). Ruling F2 implement Q1 (b).
- Start basis: every row write (`upsertSession`, `startSession`, `replaceLog`, `swapStaged`) reads the basis sidecar beside `pwrecPath` and stores its `start` only; no recording, no sidecar or an undecodable one → NULL, no error.
- Migration: schema 7 → 8 in place (6 → 7 → 8); both columns NULL; every session's `rules_version` = sentinel `'schema-7: rebuild'` (`MIGRATED_FROM_7`), so stale; `complete` unchanged; nothing rebuilt at open; first `projectionOf` rebuilds through the one rebuild service (C61). A migrated session without a recording stays stale forever and is not served (ruling F2 Q2 (a)).
- `finalBasisInputs`: the row's start basis + the projection's `basisChosen` decisions in order (voided ones absent, C27a); unknown key → `{ startBasis: null, decisions: [] }`; **on a stale session it logs a warning and reads the session as stored** (ruling F2 Q3 (a)): the caller makes the session current first (§8 M7).

### F3: garage panel mockups (`docs/design/race-model/`)

`profile-browser.html`, `learning-preview.html`, `association.html`, `association-correction.html`, `png/*.png`, `README.md`, `gen.mjs` (generator; imports the real theme). Approved by the user as drawn, with answers Q1–Q5 = A: stale mark = the word `stale` in red; ratings rows plain, source `ratings file`; learning preview: one selected entry drives the SESSIONS columns; top bar segment `profiles L12` while a non-start snapshot is in force; the running session's association = a `session` tab of the one `Garage` panel. Page https://claude.ai/artifact/ANG5Y9Yjpgz7F3m7TWjU7H.

### F4: forecast-score breakdown

- `packages/domain/src/analyses/forecast-score.ts`: `SliceKey = 'lapOfRace' | 'lapsSinceStop' | 'compound' | 'driver' | 'neutralised'`; `CaseSlices = Record<SliceKey, string>`; `Predictive = { pit: number; interval50: readonly [number, number]; interval90: readonly [number, number] }`; `BreakdownRow`, `CoverageRow`, `PitRow`; `ScoreCase` gains `slices: CaseSlices` (required) and `predictive?: …`; `ForecastScoreReport` gains `breakdown`, `coverage`, `pit`.
- `packages/analysis/src/forecast-score/tables.ts`: `SLICE_KEYS`, `lapOfRaceBucket(lap)`, `lapsSinceStopBucket(laps)`, `type SliceSource = { history: Pick<EngineView['history'], 'laps' | 'pitStops' | 'spans'>; situation?: Pick<EngineView['situation'], 'byMachine'> }`, `slicer(source, names): (car, frame) => CaseSlices`, `slicesAt(source, car, frame, names)`, `breakdownRows(row, horizon, cases, at)`, `coverageRows(row, horizon, cases)`, `pitRow(row, cases): PitRow | undefined`.
- `job.ts`: `ScoreInput.names: string[]` (from `view.live.cars[i].identity.name`). `apps/bridge/src/cli/commands/score.ts`: `--json` writes the three fields; text prints them under each sliced row.
- Rulings: a case is sliced by the car's newest current lap record at its predict frame (Q1 a); an empty name → `car <id>` (Q2 a); on an out-lap record the compound is the old set (follow-up); `coverage` and `pit` stay empty until a forecast sets `predictive` (C7, Plan 3's pre-race Monte Carlo).

### F5: ratings file (`data/ratings/f1-25-2025.json`, `apps/bridge/src/ratings-files/load.ts`)

```ts
export const RATINGS_DIR: string;                                   // <repo>/data/ratings
export function readRatingsFiles(dir: string = RATINGS_DIR): RatingsFile[];
export function ratingsFor(gameVersion: string | null, dir: string = RATINGS_DIR): { file: RatingsFile; newest: boolean };   // throws when dir holds no file
```

- 20 drivers, every field from EA's table (2026-05-20), ids from Participants (`idFrom: 'participants'`), `gameVersions: []` (game versions seen: 25.1.26, 25.1.27). Id 10 = `HULKENBERG` (majority spelling). Id 255 "Player One" excluded.
- depcruise rule `ratings-files-not-in-the-log-path` (protocol and engine may not import it). Test `apps/bridge/test/ratings-files/ratings-files.test.ts` (structural validation in the test; domain has no ratings validator).

### F6: mistake detector (`packages/analysis/src/mistakes/`)

- `MISTAKES = 'mistakes'`; `mistakesCalculator: IncrementalCalculator<MistakesAcc, MistakesOutput>`; reads `miniSectors`, `laps`, `events`, `spans:session-phase-race`, `spans:car-location`, `spans:car-status`, `spans:zone-flags` (`SPAN_MACHINES` in `fold.ts`); cadence `{ hz: 4 }`; `MISTAKES_CONFIG` (`trafficGapMs` 1000, `bigLossMs` 5000); `MISTAKES_BEHAVIOUR`. Feature `apps/bridge/src/features/mistakes/register.ts` (no topic). Exported from `@pitwall/analysis` (supervisor) and in `packages/analysis/test/incremental-rewind.property.test.ts`.
- differs: reads `spans:zone-flags` too (yellow in the segment's zone); pit-lane segments get no entry; does not reuse `shared/time-loss/` (own P20 reference over the last 5 clean laps).
- Rulings: a loss's `at`/`frame` = the segment's closing crossing (C26); the owners guard's `REFERENCE_PACE` row allows `mistakes` (name `referenceLaps`); the `finished` phase gives no entry (follow-up §8 E16/E18).

### F7: stretch helper (`packages/analysis/src/shared/pit-stretch/index.ts`)

```ts
export type StretchLoss = { laneMs: Ms; inLapMs: Ms | undefined };
export type StretchOptions = { windowMs: number; minField: number; paceLaps: number; maxNeutralisedMs: number };
export const STRETCH_DEFAULTS: StretchOptions = { windowMs: 200_000, minField: 3, paceLaps: 3, maxNeutralisedMs: 2000 };
export function stretchLosses(pitStops: readonly DeepReadonly<PitStopRecord>[], crossings: readonly DeepReadonly<MiniSectorCrossing>[], laps: readonly Lap[], opts: StretchOptions = STRETCH_DEFAULTS): Map<string /* carId/lap */, StretchLoss>;
```

- Ruling Q1 (a): the helper applies `currentCrossings` itself; callers pass `view.history.crossings` as is. Neutralised laps via `lap-classes`' `isNeutralisedLap` (owners guard, C43). Constants `FIELD_SLACK_MS = 60_000`, `PACE_FIELD = 5`. Not exported from `@pitwall/analysis`'s index (analysis units import it relatively).

### F8: entry catalogue (`packages/analysis/src/shared/entries/`, `packages/analysis/src/<unit>/{entries,refined,index}.ts`)

```ts
// shared/entries/index.ts (exported from @pitwall/analysis: ALL_ENTRIES, entryOf, neutralOf, F1_25_TEAMS, ZERO_POINTS, types Neutral, NeutralValues, RefinedValues)
export const ALL_ENTRIES: readonly EntryDeclaration[];               // 157: 64 base + 93 τ
export const entryOf: (key: EntryKey) => EntryDeclaration | undefined;
export const neutralOf: (key: EntryKey) => Neutral | undefined;
export { UNIT_ENTRIES } from './index.generated.ts';                 // gitignored, written by pnpm gen:entries
export { TAU_SUFFIXES, tauEntriesOf, withTau, neutralWithTau } from './tau.ts';
export { refinedSkeleton, type RefinedValues } from './refined.ts';
export { F1_25_TEAMS, ZERO_POINTS } from './zero-points.ts';
// neutral.ts
export type Neutral = { value: number; spread: number; note: string } | { gameStated: true; note: string };
// refined.ts
export type RefinedValues = { byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> };
export function refinedSkeleton<Out extends RefinedValues>(id: CalculatorId, entries: readonly EntryDeclaration[]): QuickCalculator<Known<DeepReadonly<Out>>>;
```

- Per unit: `<UNIT>_ENTRIES`, `<UNIT>_NEUTRAL` (in `entries.ts`, collected by `scripts/gen-entries.ts`), `<UNIT>_REFINED = '<unit>-refined'`, `<camelUnit>RefinedCalculator`, type `<Unit>Refined = { byProfile: … }`. Skeleton: quick, `reads: ['decisions']`, `cadence: { onChange: ['decisions'] }`; returns the profiles view's values of its own keys (τ included) unrefined; passes `view.profiles`' `unknown` through (C3).
- `apps/bridge/src/features/feature.ts`: `Feature.entries?: readonly EntryDeclaration[]` (and M1's `estimators?`). Every owner unit's `register.ts` declares `entries` and its skeleton calculator, no topic.
- differs: **`EntryUnit` gains** `pctLapPerLap`, `msPerKg`, `msPerLap`, `perS`, `pctPerLapPerC`, `logOdds`, `laps`, `points`, `dimensionless` (doc comment per unit in `profiles.ts:20–28`). Reason: units the entries need that the plan's list lacked (F3 notes). Ruling: delegated supervisor change in F8.
- differs: keys `wear-factors.trackCorrection.<compound>` use the game's actual compound ids (16–22, 7, 8); AI-only driver entries (`frames: 'ai'`) get one unsuffixed τ held by `driver:ai-population`, not `.ai`/`.human` (ruling F8 Q1 (a)); slopes negative as lap-time offsets; `race-interaction.passDifficulty` = base log-odds of a pass per braking zone, negated (higher = harder), default 2.629.
- Zero points (`ZERO_POINTS`): `car-sum-0` (`car-pace.offset` = 0, mean over `F1_25_TEAMS` = `car:0`…`car:9`, version `f1-25-teams`), `tyre-c3-0` (`tyre-pace.freshOffset` = 0 on `tyre:18`), `slick-wet-1` (`wet-pace.slope` = 1 on kind `slick`), `ai-wear-1` (`wear-factors.driver` = 1, asParentOf `aiDriver`), `ai-racecraft-0` (`race-interaction.racecraft` = 0, asParentOf `aiDriver`), `track-wear-1` (`wear-factors.trackCorrection` = 1, asParentOf `track`).
- File-based fields: track `defaults.pitLossMs.green|vsc|sc`, `defaults.pitLossInLapShare`; ratings bare `DriverRatings` names.
- `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` (576 lines): Rules, Zero points, Renames, Known limits, §1 Keys, §2 Defaults and expected values, §3 Parents each estimator must declare, §4 Research defaults' spreads. Binding; kept in step with the catalogue by `packages/analysis/test/shared/entries.test.ts`.
- `CLAUDE.md` names `gen:entries` under `pnpm gen` (on integ).

### M1: `view.profiles`, roles, estimator registry (`packages/engine/src/calc/`, exported from `@pitwall/engine/readers`)

```ts
// estimators.ts
export function defineEstimator<S>(unit: string, e: Omit<Estimator<S>, 'unit'>): Estimator<S>;   // throws: entries.length > 1 without a non-blank blockBecause
export function chainOrder(es: readonly Estimator<unknown>[]): Estimator<unknown>[];               // by reads, stable; throws on a cycle (every id in it), a duplicate id, a read not among es
// run-snapshot.ts
export function profilesOf(decisions: readonly DeepReadonly<DecisionRecord>[], run: DeepReadonly<RunSnapshots>): Known<DeepReadonly<ProfilesView>>;
export function valueOf(view: DeepReadonly<ProfilesView>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> | undefined;
// roles.ts
export function roleFramesOf(source: MembershipSource, car: CarId): { ai: FrameRange[]; human: FrameRange[] };
export function driverRoleAt(source: MembershipSource, car: CarId, frame: FrameNumber): 'ai' | 'human' | undefined;
export function profileFor(view: DeepReadonly<ProfilesView>, role: ProfileRole): ProfileId | null;
// MembershipSource (packages/engine/src/log/projection.ts:240) = { history: DeepReadonly<Projection>; situation?: Situation }
```

- differs: `profilesOf` returns `ProfilesView` (newest `snapshotChosen` else `run.start`; unknown fingerprint → `unknown('notApplicable')`; start association + projection's `association` decisions in order, newest per role wins; values of named profiles + every population profile by `profileKindOf`; `at` 0), not `RunSnapshot`; no frame argument (ruling M1 Q3 (a): the projection at a pass holds only decisions up to it). Reason: F1 review (C39).
- differs: `valueOf(view, …)` and `profileFor(view, role)` take the `ProfilesView`, not `(snapshot, association, …)`. Reason: C39 after F1's review.
- differs: **the role helpers take a `MembershipSource`** (`{ history, situation? }`), not `history`. Reason: open car-driver spans live only in `view.situation` (C20). Ruling M1 Q1 (a). `driverRoleAt` takes membership from `situationAt` (C26; M1 review fix `4978d703`); AI wins when both cover. `roleFramesOf` drops zero-length spans; an open span's range has no `to`.
- Engine ignores an `association` decision for the track role with `profile: null` (`Association.track` cannot hold none); the bridge rejects it (M4 `validate.ts`). Ruling M1 implement Q1 (a). A `null` tyre role removes the compound from the association.
- `scheduler.ts`: `profilesOf(input.history.decisions, input.profiles)` once per pass, `notApplicable` when `input.profiles` is `null`. The engine never builds a snapshot.
- `packages/engine/test/support/scheduler.ts`: `guardedView` throws `UndeclaredReadError(unit, 'profiles')` without `decisions` in `reads` (C41); `inputOf` takes a `profiles` option.
- differs: **`checkEstimator(e, opts)`** (`packages/engine/test/support/estimator-properties.ts:383`), one options object, not `checkEstimator(e, gen, simulate)`; **zero points and entries are passed in** (C1: engine cannot import analysis's `ZERO_POINTS`/`ALL_ENTRIES`). Ruling (run log).

```ts
export type EstimatorCheck<S> = {
  gen: fc.Arbitrary<S>; simulate: (rng: Rng) => Simulated; noData: (profile: ProfileId) => S; values: ProfileValues;
  entries: readonly EntryDeclaration[]; zeroPoints: readonly ZeroPoint[]; rating?: RatingParent;
  newProfiles?: Partial<Record<ProfileKind, readonly ProfileId[]>>; equal?: (a: S, b: S) => boolean; ctx?: EstimatorCtx;
  draws?: number /* 200 */; runs?: number /* 100 */; seed?: number /* 1 */;
};
export type Simulated = { truth: Record<ProfileId, Record<EntryKey, number>>; sessions: readonly DeepReadonly<SessionSlice>[]; values?: ProfileValues };
export type RatingParent = { ref: number; sd: number; slope: EntryKey };
export function checkEstimator<S>(e: Estimator<S>, opts: EstimatorCheck<S>): void;   // throws EstimatorCheckError { property: CheckProperty }
// CheckProperty order: 'parents' | 'fairness' | 'associative' | 'empty' | 'subtract' | 'fold' | 'zeroPoint' | 'noDataParent' | 'othersUnchanged' | 'recovery'
// also exported: parentExpectation, tauBetweenOf, NEW_PROFILES, closeTo, brokenProperty, type Expected, type ParentContext
```

- Analysis tests import it by relative path into `packages/engine/test/support/` (ruling M1 Q2 (a); as they already import `engine/test/support/scheduler.ts`). Toys in `packages/engine/test/support/toy-estimators.ts` (`toyDriver`, `toyDriverCheck`, `toyCarBlock`, `toyCarCheck`, `toyBlock`, `toyBlockCheck`, `toySlice`, `decl`, `normalStats`, `TOY_RATING`, `TOY_CAR_SUM`, `MY_TEAM`, …); fixtures in `profile-values.ts` (`pv`, `runSnapshot`, `runSnapshots`, `chooseSnapshot`, `associate`, `START`, `POPULATIONS`, …).
- `apps/bridge/src/features/feature.ts`: `Feature.estimators?: readonly Estimator<unknown>[]`. No feature declares one yet.

### M2: statistic families (`packages/analysis/src/shared/estimation/`, re-exported by its `index.ts`; not exported from `@pitwall/analysis`'s index)

```ts
export type Prior = { mean: number; sd: number };
export type TauPrior = { logMean: number; logSd: number };
export type Mergeable<S> = { readonly empty: S; combine(a: S, b: S): S; subtract(a: S, b: S): S; discount(s: S, factor: number): S };
normal: Mergeable<NormalStat> & { of(xs): NormalStat; sigma(s): Known<Sigma>; estimate(s, prior: Prior, sigma: Sigma): NormalEstimate }   // NormalStat { n; mean; m2 }, Sigma { value; df }
rate:   Mergeable<RateStat> & { of(events, exposure); estimate(s, prior: Prior): RateEstimate; predictive(e, exposure): { mean; sd } }
linear: Mergeable<LinearStat> & { of(rows: readonly LinearRow[], round: string): LinearStat; estimate(s, priors: readonly Prior[], options: LinearOptions): LinearEstimate }   // LinearOptions { sigma; tauS; tauW }; LinearEstimate { beta; cov; spread }
pooled: Mergeable<PooledStat> & { of(y, v): PooledStat; estimate(s, prior: Prior, tauPrior: TauPrior): PooledEstimate }   // { value; spread; tau: TauPosterior; predictive; df }
robust: Mergeable<RobustStat> & { of(xs): RobustStat; estimate(s, prior: Prior, scale: number, k?: number): RobustEstimate }   // { value; spread; centre; nEff }, k 1.345
export const tauPosterior: (groups: readonly TauGroup[], prior: TauPrior, gridN = 1201) => TauPosterior;   // { median; lo; hi }
export const shrink: (y, se, mu, tau) => Shrunk;                       // { value; spread }
export const levelsShift: (x, m, tauW, tauS) => { shift; spread };
export const driftWeight: (se, tauS, drift, age) => number;
export const sumToZero: (values: readonly number[], weights?: readonly number[]) => number[];
export const rubin: (refits: readonly Refit[], draws: readonly (readonly number[])[]) => Imputed;   // Imputed { value; own; total; sensitivities }
```

- differs: `linear.estimate` takes τ_S and τ_W as **inputs**; no τ grid yet (math §8.2 says "τ by grid"). Ruling M2 Q1 (a): the grid is Plan 2's (the blocks). Each session group carries its `round` key (Q2 a).
- differs: `robust` cutoff c = k · `scale` (σ_stop), no hard range around the prior (Q3 a). `tauPosterior` grid = prior's log-mean ± 8 log-sd (implement Q1 a). `impute.ts`'s type is `Imputed` (not `Pooled`). Internal helper `matrix.ts`.

### M3: slices, rounds, conditions (`packages/analysis/src/shared/slices/`; exported from `@pitwall/analysis` by M11's supervisor commit `8889a492`)

```ts
export type SliceInput = Omit<SessionSlice, 'roleFrames'>;
export function sliceOf(input: SliceInput): SessionSlice;                                         // roleFrames per slot of input.association.car via roleFramesOf({ history: projection }, car)
export function feedOf(rows: readonly { playerCar: CarId; laps: number }[]): CarId;              // most laps, tie → lower player car; throws on []
export type StopCondition = 'green' | 'vsc' | 'sc';
export function stopCondition(stop: DeepReadonly<PitStopRecord>, laps: readonly DeepReadonly<LapRecord>[]): StopCondition;
export function cleanLap(lap: DeepReadonly<LapRecord>, maxNeutralisedMs = 2000): boolean;
export type DriverRole = 'ai' | 'human';
export function isDriven(slice: DeepReadonly<SessionSlice>, car: CarId, role: DriverRole, minCleanLaps: number): boolean;
export type EarlierSession = { ref: SessionRef; kind: SessionKind | 'none' };
export function finalBasis(startBasis: SessionBasis | null, decisions: readonly DeepReadonly<DecisionRecord>[], ownWeekendEarlier: readonly EarlierSession[], kind: SessionKind | 'none'): SessionBasis;
export type RoundSession = { ref: SessionRef; kind: SessionKind | 'none'; complete: boolean; basis: SessionBasis };
export type Round = { members: SessionRef[]; races: SessionRef[]; open: boolean };
export function rounds(sessions: readonly RoundSession[]): Round[];
```

- differs: **`finalBasis(startBasis, decisions, ownWeekendEarlier: { ref, kind }[], kind)`**, not `ownWeekendEarlier: SessionRef[]`. Reason: a bare `SessionRef` cannot tell practice from qualifying. Ruling M3 Q1 (a). Rule: newest `basisChosen`, else start basis, else every earlier practice and, for a race only, the newest earlier qualifying (oldest first; as `apps/bridge/src/pipeline/session-basis.ts`).
- `stopCondition`: laps `stop.lap` and `stop.lap + 1` of the stop's car; if either `isNeutralisedLap(l, { maxNeutralisedMs: 2000 })`, sums `lap-classes`' `neutralisedMsByKind` (new, `packages/analysis/src/lap-classes/index.ts:40`) over both and the larger wins (`sc` on a tie); else `green`. `cleanLap`: valid, not in/out, not neutralised by `isNeutralisedLap`, known compound. Never reads `scShare`/`vscShare` (owners guard, C43).
- `rounds`: one entry per session uid + weekend id (two feeds count once; complete if any feed's row is); a race joins its basis and its qualifying's basis practice (R12); rounds sharing a session merge; open while any race is incomplete; a session no race names = closed round of one. Members are stored sessions only (a named but unstored session still links rounds).

### M4: profile store (`apps/bridge/src/profiles/`)

```ts
// store.ts
export type ProfileStoreDeps = {
  entries: readonly EntryDeclaration[]; tracks: TrackFiles; ratings: RatingsFile;
  stored: () => { trackIds: number[]; teamIds: number[]; aiDriverIds: number[] };
  zeroPoints?: readonly ZeroPoint[];   // differs: added (stale against another zero point / reference-set version)
  log?: Logger;                        // differs: added (a broken file reported once)
};
export type SessionProfiles = { trackId: number; teamIds: readonly number[]; aiDriverIds: readonly number[]; compounds: readonly number[] };
export class ProfileStore {
  static open(dataDir: string, deps: ProfileStoreDeps): ProfileStore;
  readonly stats: StatsCache;
  list(): Profile[];
  entries(): readonly EntryDeclaration[];                                  // differs: added (publish.ts)
  resolved(id: ProfileId): Record<EntryKey, ResolvedValue>;               // ResolvedValue = ProfileValue & { resolvedFrom: 'override' | 'learned' | 'declared' }
  resolvedAll(): Record<ProfileId, Record<EntryKey, ProfileValue>>;
  staleCount(id: ProfileId): number;                                       // differs: added (publish.ts)
  apply(action: ProfileAction): { ok: true } | { ok: false; reason: string };
  saveLearned(id: ProfileId, values: Record<EntryKey, ProfileValue>): void;   // throws, saves nothing, on a key not held or a malformed value
  markStale(changedFingerprints: ReadonlySet<string>): number;
  ensureFor(session: SessionProfiles): ProfileId[];
  onChange(listener: (ids: ProfileId[]) => void): () => void;
  close(): void;
}
// stats-cache.ts
export type StatsCache = { get(estimator: EstimatorId, version: number, session: SessionRef, feedCar: CarId, rulesVersion: string): unknown; put(…same…, stat: unknown): void; clear(): void };
export class SqliteStatsCache implements StatsCache { constructor(dataDir: string); …; close(): void }   // <data dir>/profile-stats.sqlite
// defaults.ts
export type TrackFiles = { ids(): readonly number[]; get(trackId: number): Known<TrackFile> };
export function committedTrackFiles(dir: string, load: (trackId: number, dir: string) => Known<TrackFile>): TrackFiles;
export type DefaultSources = { tracks: TrackFiles; ratings: RatingsFile };
export const POPULATION_IDS, F1_TEAM_IDS /* 0–9 */, ACTUAL_COMPOUNDS /* 7, 8, 16–22 */;
export function gameIdOf(id): number | undefined; export function defaultName(id, sources): string;
export function holds(entry: EntryDeclaration, id: ProfileId): boolean;                      // where a value resolves and is saved
export function declaredValue(entry: EntryDeclaration, id: ProfileId, sources: DefaultSources): ProfileValue;
// resolve.ts
export function resolveValue(entry, profile: Profile, declared: ProfileValue, zeroPoints?): ResolvedValue;
export function againstDiffers(against: string, zeroPoints?): boolean; export function isStaleValue(value, zeroPoints?): boolean;
// validate.ts
export function validateProfileFile(json: unknown, id: ProfileId, entries): { ok: true; profile: Profile } | { ok: false; errors: string[] };
export type ActionContext = { entries; exists: (id) => boolean; broken: (id) => boolean };
export function actionProblem(action: ProfileAction, ctx: ActionContext): string | undefined;
export const isSessionRef, slugOf;
// files.ts: profilesDir, typeOfId, profilePath (<data dir>/profiles/<type>/<id with ':' → '_'>.json), findProfileFiles, writeProfileFile (temp + rename)
// publish.ts: profilesList(store), profilesValues(store), publishProfiles(store, hub: { publishGlobal(topic, valueFor) }): () => void
// stored-ids.ts (differs: added): export type StoredIds = { trackIds; teamIds; aiDriverIds }; export function storedIds(db: Db): StoredIds
```

- Wiring: `apps/bridge/src/cli/serve.ts` imports the new class as `ProfilesStore` (the old `ProfileStore` of `apps/bridge/src/drivers/store.ts` stays) and opens it with `entries: ALL_ENTRIES`, `zeroPoints: ZERO_POINTS`, committed track files, `ratings: ratingsFor(null).file`, `stored: () => storedIds(storage.db)` (supervisor `9c555773`); data dir = `dirname(opts.uiDir)` = `PITWALL_DATA_DIR`. Publishes `profiles.list` and `profiles.values` on open and every change. `apps/bridge/src/ws/server.ts`: options `profiles?: Pick<ProfilesStore, 'apply'>`; a store's text reason goes out as `{ ok: false, reason: 'invalid', message }`; without a store every `profiles.*` action → `notYet`.
- `apply` validates first, then: `person.create`, `override.set|clear`, `exclude|include` act; `learn.preview`, `learn.save`, `association.set`, `association.correct` answer `notYet` (the `PLAN_2` set in `store.ts`).
- Rulings M4: `resolvedFrom: 'override'` when any part is overridden (Q1 a); a broken file is reported once, never written, resolves to declared defaults, rejects every change (Q2 a); file `field` = dot path / `DriverRatings` name (Q3 a); `against` = comma-separated `id[@version]` tokens, checked against `deps.zeroPoints` at resolution (stale computed, never written) (Q4 a); session refs checked by shape only until Plan 2 (Q5 a); a declared default has `df: 0`, `spreadKind: 'parameter'`, `sensitivities: {}`: estimators take it as a normal prior, never draw a Student-t from it (implement Q1 a); every non-null stored `driver_id` counts as an AI driver (implement Q2 a). Smoke at wiring: 68 profiles, 1293 known values, 14 unknown as intended.

### M11: held-out check harness (`apps/bridge/src/profiles/check/`, `apps/bridge/src/cli/commands/profiles.ts`; merge `71541713`)

```ts
// held-out.ts
export const Z80 = 1.2815515655446004;
export type HeldOutSession = { ref: SessionRef; slice: DeepReadonly<SessionSlice>; round: string; open: boolean };        // differs: + open
export type HeldOutRow = { held: string; profile: ProfileId; key: EntryKey; predicted: ProfileValue; measured: Known<number>; z: Known<number> };
export type HeldOutResult = { perHeldOut: HeldOutRow[]; meanAbs: number; coverage80: number; n: number; fitted: ProfileValues; skipped: number };   // differs: + fitted, skipped
export const heldName: (ref: SessionRef) => string;   // `<sessionUid>/<weekendId>`; a round's held = its round id
export function heldOut(estimator: Estimator<unknown>, sessions: readonly HeldOutSession[], leave: 'session' | 'round', read: ReadValue, ctx: EstimatorCtx): HeldOutResult;
export function startValues(resolved: Readonly<Record<ProfileId, Readonly<Record<EntryKey, ResolvedValue>>>>, o: { fromNeutral: boolean; neutralOf: (key: EntryKey) => Neutral | undefined }): ReadValue;
// report.ts
export type Expected = NonNullable<EntryDeclaration['expected']>;
export type CheckReportValue = { profile; key; learned: Known<number>; total: number; expected: Expected | null; diff: Known<number> };
export type TodaysNumbers = { meanAbs?: number; coverage80?: number };
export type CheckReport = { estimator; leave; fromNeutral; n; meanAbs; coverage80; skipped; values: CheckReportValue[]; against: { meanAbs?: Against; coverage80?: Against } | null; perHeldOut: HeldOutRow[] };   // Against = { today; now }
export function checkReport(result: HeldOutResult, o: ReportOptions): CheckReport;   // ReportOptions = { estimator; leave; fromNeutral; expectedOf: (key) => Expected | undefined; against?: TodaysNumbers }
export function reportText(report: CheckReport): string;
// stored-slices.ts
export type StoredCheckRow = { ref; playerCar; laps; kind; trackId; complete; basis: SessionBasis };
export type CheckSessionPlan = { ref; feedCar; trackId; round: string; open: boolean };
export function checkSessions(rows: readonly StoredCheckRow[], o: { track?: number } = {}): CheckSessionPlan[];
export type StoredSlots = { trackId; cars: readonly ({ teamId: number; driverId: number | null } | null)[]; compounds: readonly number[] };
export function associationOf(slots: StoredSlots): Association;   // until M6: track:<id>, car:<team>, tyre:<code>, AI frames → driver:ai:<driverId>, human frames unassigned
export type CheckRepository = Pick<WeekendRepository, 'sessionsOf' | 'sessionOf' | 'projectionOf' | 'finalBasisInputs' | 'seatSessionsBefore'>;
export type ReadCheckOptions = { repo: CheckRepository; weekendIds: readonly string[]; track: (row: StoredSessionRow) => Known<DeepReadonly<TrackData>>; trackId?: number; warn?: (text: string) => void };
export async function readCheckSessions(o: ReadCheckOptions): Promise<HeldOutSession[]>;
// resolved.ts (differs: added; read-only resolver, the store's open would write files, C47)
export type ResolveDeps = DefaultSources & { entries: readonly EntryDeclaration[]; zeroPoints?: readonly ZeroPoint[] };
export function readProfiles(dataDirRoot: string, entries: readonly EntryDeclaration[], warn?: (text: string) => void): Map<ProfileId, Profile>;
export function resolvedOf(ids: Iterable<ProfileId>, profiles: ReadonlyMap<ProfileId, Profile>, deps: ResolveDeps): Record<ProfileId, Record<EntryKey, ResolvedValue>>;
// cli/commands/profiles.ts
export type CheckOptions = { estimator: string; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string };
export function parseCheckArgs(positionals: readonly string[], values: ProfilesValues): CheckOptions;   // throws UsageError
export function findEstimator(id: string, estimators: readonly Estimator<unknown>[]): Estimator<unknown>;   // over FEATURES' estimators; UsageError lists the registered ids
export async function run(positionals: string[], values: ProfilesValues, io: CliIo): Promise<number>;
```

- CLI: `pitwall profiles check <estimatorId> [--leave session|round] [--track id] [--from-neutral] [--json <out.json>] [--against <today.json>]` (`apps/bridge/src/cli/usage.ts:55`, `pitwall.ts` `COMMANDS.profiles`). Reads `<data dir>/pitwall.db` (`dataRoot`: `PITWALL_DATA_DIR` or `~/.local/share/pitwall`); makes every complete stale row current through `StaleSessions` (rebuild); lists weekends by `SELECT DISTINCT weekend_id FROM sessions`; reads profile values read-only (`readProfiles` + `resolvedOf`); `ratingsFor(null)`; stores and publishes nothing else. Smoke on an empty data dir only: `no estimator …; registered: none`, exit 1 (no estimator exists yet).
- Semantics: `heldOut` combines every closed-round session's statistic, `subtract`s the held-out unit, `estimate`s the rest, compares per profile and entry with the held-out session's own `estimate(measure(session))`; `z` = (measured − predicted) / √(predicted.total² + measured.total²); `meanAbs` in the entry's unit (Q1 a); `coverage80` = share |z| ≤ `Z80`; no row with a known z → NaN (`--json` writes `null`); a profile whose only data is the held-out unit → no row, counted in `skipped` (Q3 a); open-round sessions never learned from, still predicted; one session per uid + weekend id.
- differs: `--from-neutral` replaces **every** value of the checked estimator's own entries (its τ entries included; learned and overridden too) by its neutral start; game-stated values keep theirs; upstream values stay as resolved. Ruling M11 Q2 (b). `--against` reads `{ meanAbs?, coverage80? }` (Q4 a).
- As built there is **no AI/human split** in `HeldOutRow` or `CheckReport` (needed by §7a).
- Rulings M11 implement Q1–Q4 (a): read-only resolver `check/resolved.ts`; incomplete rows count for rounds only, never rebuilt, their basis from the row alone (a `basisChosen` in their log is not seen); weekends by `SELECT DISTINCT` (follow-up `WeekendRepository.weekendIds()`); every slice held in memory at once (follow-up: per-session statistics; §5 Q3).

## 3. Rulings of the run

The user's decisions and the plan-review rulings made before the run are in the run log ("Rulings and user decisions") and bind Plan 2 as well (the amended default rule; one declared default per entry; never hardcode what we learned; contract changes 2–4; R14 stop time). Supervisor rulings during the run, by task:

- **M3 (sprint rounds, the plan's open item):** rounds sharing a session merge (a sprint and its grand prix sharing a qualifying, or only a practice, = one round), open until every race in it is complete.
- **F1:** kept the name `SessionKind`, guard narrowed to "declared only in `domain/profiles.ts`". Added `notYet` + `CONTRACT_VERSION` 16. After review: `view.profiles` = `ProfilesView`; `profiles.association.set` gains `feedId`; the C41 guard lands with M1's test.
- **F2:** schema 7 migrates in place, every session stale (sentinel rules version), rebuilt on first use, nothing at start. `startBasis` on storage rows only (Q1 a). Every migrated session stale, also one without a recording (Q2 a). `finalBasisInputs` callers make the session current; a stale read warns (Q3 a). An empty slot stores driver id NULL (implement Q1 b).
- **F4:** slice by the newest lap record at the predict frame (Q1 a); empty name → `car <id>` (Q2 a); out-lap compound = the old set, what was known (follow-up); coverage and PIT empty until a sampled forecast.
- **F5:** id 10 HULKENBERG/HÜLKENBERG = one driver; names compared normalized (NFD, marks stripped, uppercase); the file keeps the game's majority spelling.
- **F6:** `at`/`frame` = the segment's closing crossing (Q2 a); the owners guard allows `mistakes`' own per-segment reference (`referenceLaps`); the `finished` phase gives no entries (per-car finished/cool-down spans when a reader needs them); supervisor added `mistakes` to the analysis index and the incremental rewind property; fix round: span coverage from `spansOverlapping` (C26).
- **F7:** the helper applies `currentCrossings` itself (Q1 a); neutralised laps from `lap-classes`' `isNeutralisedLap` (supervisor fix, C43).
- **F8:** Q1 (a) AI-only driver entries one unsuffixed τ in `driver:ai-population` (one family τ for the rating slopes left to E6's brief, §5 Q2); Q2 (a) track-file `pitLossMs` are real-F1 totals → wide lane-loss spreads (±4 s green, ±9 s SC/VSC) (§5 Q1); Q3 (a) `race-hazard.sc|vsc` research defaults, the shape for E15; Q4 (a) wear in factor units; Q5 (a) neutral without a natural nothing = mid-range ± range/4; Q6 every τ default neutral, research τ only as expected values. `CLAUDE.md` names `gen:entries`.
- **M1:** test phase wrote `checkEstimator` whole; zero points (and entries) passed as arguments (C1); role helpers take a `MembershipSource` (Q1 a); relative import of `checkEstimator` (Q2 a); `profilesOf` without a frame (Q3 a); a track-null association decision is ignored by the engine and rejected by the bridge (C73); `chainOrder` throws on an unregistered read; review fix: `driverRoleAt` via `situationAt` (C26).
- **M2:** `linear` takes τ_S, τ_W as inputs, grid in Plan 2 (Q1 a); sessions carry their round (Q2 a); Huber cutoff k·σ, no hard range (Q3 a); τ grid = prior ± 8 log-sd (implement Q1 a).
- **M3:** `finalBasis(startBasis, decisions, ownWeekendEarlier: { ref, kind }[], kind)` (Q1 a); `roleFramesOf`'s shape assumed, no port needed (Q2 a); conditions use `lap-classes`' helpers, never `scShare`/`vscShare` (C43); `stopCondition` finished by the supervisor with `neutralisedMsByKind`.
- **M4:** Q1–Q5 (a) (§2 M4); `apply` validates before `notYet`; track-null association rejected (C73); declared default df 0 = normal prior; every non-null stored driver id counts as AI; `serve.ts` wired with `ALL_ENTRIES` + `ZERO_POINTS` by the supervisor; `ws/server.ts` delegated.
- **M11:** test Q1 (a) `meanAbs` in the entry's unit; Q2 (b) from-neutral replaces every value of the estimator's own entries (not ratings; upstream as resolved); Q3 (a) + `skipped` count; Q4 (a) `--against` small shape. Implement Q1–Q4 (a) (§2 M11).

## 4. F8's owner-unit table as committed

Feature folder = `apps/bridge/src/features/<unit>/register.ts` for every unit (existing before F8: `pit-loss`, `fuel`, `race-hazard`, `race-interaction`, `track-wetness`). Skeleton calculator id = `<unit>-refined`. τ = number of generated τ entries. Keys as in the catalogue; per-unit types in brackets (`[driver, frames]`, `@holder` for population entries).

| Unit | Estimator id → entries | τ | Plan 2 task |
|---|---|---|---|
| `pit-stop` | `pit-stop.stop-time` → `pit-stop.stopMs` [driver, both]; `pit-stop.stop-noise` → `pit-stop.noiseMs` [track] | 6 | E1 |
| `pit-loss` | **`pit-loss.lane-loss` → `pit-loss.laneMs.green`, `.vsc`, `.sc`** [track]; `pit-loss.in-lap-share` → `pit-loss.inLapShare` [track] | 7 | E2 |
| `tyre-pace` | `tyre-pace.fresh-offset` → `tyre-pace.freshOffset`; `tyre-pace.loss-per-pct` → `tyre-pace.lossPerPct` [tyre] | 4 | E3 |
| `track-evolution` | `track-evolution.fuel-evolution` → `track-evolution.fuelEffect`, `track-evolution.evolution` [track] (block by design §8) | 3 | E4 |
| `session-levels` | `session-levels.tau-session` → `session-levels.tauS` @track:population; `session-levels.levels` → `session-levels.tauW` @track:population, `session-levels.difficultySlope` @driver:ai-population [ai], `session-levels.base` [track] (block by design §8) | 1 | E5, E8 |
| `rating-slope` | `rating-slope.slope-practice` → `rating-slope.practice`; `.slope-qualifying` → `.qualifying`; `.slope-race` → `.race`; `rating-slope.family` → `rating-slope.family` (all @driver:ai-population [ai]) | 3 | E6 |
| `car-pace` | `car-pace.offset` → `car-pace.offset` [car] (block over every car profile, `car-sum-0`) | 3 | E7 |
| `driver-pace` | `driver-pace.offset` → `driver-pace.offset` [both]; `driver-pace.difficulty-slope` → `driver-pace.difficultySlope` [ai]; `driver-pace.race-mode` → `driver-pace.raceMode` [both] | 11 | E9, E11 |
| `tyre-warmup` | `tyre-warmup.lap-1` → `tyre-warmup.lap1`; `tyre-warmup.lap-2` → `tyre-warmup.lap2` [tyre] | 4 | E10 |
| `wear-factors` | `wear-factors.tyre` → `wear-factors.tyre` [tyre]; `wear-factors.track-correction` → `wear-factors.trackCorrection` [track]; `wear-factors.track-correction-compound` → `wear-factors.trackCorrection.16`…`.22`, `.7`, `.8` (9) [track]; `wear-factors.driver` → `wear-factors.driver` [both] | 16 | E12 |
| `wear-terms` | `wear-terms.drying` → `wear-terms.dryingPerS`; `wear-terms.heat` → `wear-terms.heatPerC`; **`wear-terms.neutralised` → `wear-terms.neutralised.sc`, `.vsc`** [tyre] | 4 | E13 |
| `fuel` | `fuel.base` → `fuel.base` [track]; **`fuel.neutralised` → `fuel.sc`, `fuel.vsc`** [track]; `fuel.burn-factor` → `fuel.burnFactor` [both] | 6 | E14 |
| `race-hazard` | `race-hazard.sc` → `race-hazard.sc`; `race-hazard.vsc` → `race-hazard.vsc`; `race-hazard.sc-duration` → `race-hazard.scLaps`; `race-hazard.vsc-duration` → `race-hazard.vscLaps` [track] | 4 | E15 |
| `incident-rates` | `incident-rates.retirement` → `.retirement`; `incident-rates.big-mistake` → `.bigMistake`; `incident-rates.big-mistake-size` → `.bigMistakeSize` [both] | 6 | E16 |
| `race-interaction` | `race-interaction.pass-difficulty` → `race-interaction.passDifficulty` [track]; `race-interaction.racecraft` → `race-interaction.racecraft` [both] | 3 | E17 |
| `imperfection` | `imperfection.distribution` → `imperfection.scale`, `imperfection.shape` [both] | 6 | E18 |
| `wet-pace` | `wet-pace.slope` → `wet-pace.slope` [tyre]; `wet-pace.kappa` → `wet-pace.kappa` [both] | 2 | E19 |
| `track-wetness` | `track-wetness.wetting` → `.wetting`; `track-wetness.drying` → `.drying` [track] | 4 | E20 |
| `ratings` | `ratings.game-stated` → `ratings.overall`, `.pace`, `.awareness`, `.experience`, `.racecraft` [ai] (declared from the ratings file, never learned) | 0 | – |

- τ entries carry their entry's estimator id.
- **Estimator ids that group several entries without a block reason (F8 review note 3): `pit-loss.lane-loss` (green, VSC, SC), `fuel.neutralised` (SC, VSC), `wear-terms.neutralised` (SC, VSC).** C62a lets only entries no measurement can isolate share an estimator; E2, E14, E13 either state `blockBecause` or split the ids (ids are not keys; no profile file records them).
- `defineEstimator` throws for any estimator with more than one entry and no `blockBecause`. Besides the three above, these ids also have several entries: `track-evolution.fuel-evolution`, `session-levels.levels` (blocks named by design §8), `imperfection.distribution`, `wear-factors.track-correction-compound`, `ratings.game-stated`; each needs a `blockBecause` or a split when its estimator is defined (the F8 review flagged only the three).

## 5. Open questions for the user

**Q1. The lane-loss field in the track files.** The track files' `defaults.pitLossMs.*` are real-F1 total losses (real stationary time included); `pit-loss.laneMs.*` default from them with wide spreads (±4000 ms green, ±9000 ms SC/VSC).
- A: add a lane-loss field to the track files (`data/tracks/**`, made outside pitwall) before E2, and default `pit-loss.laneMs.*` from it with a tight spread.
- B: keep the total-loss fields with wide spreads; learning carries it.
- C: add a transform to file-based declared defaults (a domain type change).
- Recommendation: **B** for Plan 2 (the from-neutral rule means E2 must not need a good default), A later. Answer: ___

**Q2. One family τ for the rating slopes, or three.** Built: three per-kind τs (`rating-slope.practice|qualifying|race.tauBetween`) beside `rating-slope.family`. The design speaks of "one family value, a learned spread between kinds".
- A: keep three per-kind τs.
- B: one family τ, `rating-slope.family.tauBetween`, replacing the three (a key change, made in E6 before any profile file holds the keys).
- Recommendation: **B** (three kinds cannot pin three spreads; one spread between kinds is what the design states). Answer: ___

**Q3. M11's memory before Plan 2's checks run over the real database.** `pitwall profiles check` holds every slice (each complete session's whole projection) in memory at once; ~289 recordings exist (F5's count); the memory rule asks ≥ 6 GB free.
- A: handle it first: a short task makes `heldOut` take per-session statistics computed one session at a time.
- B: run Plan 2's first checks with `--track`, record peak memory, and do A only if a run comes near the limit.
- C: leave it.
- Recommendation: **B**. Answer: ___

**Q4. One feed per session in learning (`feedOf`).** Reading only the feed with most laps loses what only the other feed sees unhidden under realism (its own player car's values, C8).
- A: keep one feed per session.
- B: per car, the feed whose player car it is (no saved reference changes; profile data uses `SessionRef`).
- Recommendation: **A** for Plan 2's checks, decide with M7 (B changes what learning reads). Answer: ___

**Q5. F4's slicer and confirmed lap records.** The slicer may use a confirmed lap record appended after the predict frame (it describes the crossing, C25/C26). Design §13 says "only what was known then".
- A: keep (the fields agree in practice).
- B: use the provisional record known at the frame.
- Recommendation: **A**. Answer: ___

**Q6. A second rebuild service beside a running bridge (C61).** `pitwall profiles check` (like `pitwall reprocess`) makes stale sessions current through its own rebuild service on the same database while a live bridge may run its own. C61 says "one rebuild service, one session at a time".
- (a) Keep: a diagnostic CLI is run with the bridge stopped (state it in the usage line).
- (b) The CLI refuses to rebuild while a bridge holds the database, and checks only current sessions.
- (c) Contract change: name the CLI's rebuild as allowed.
Recommendation: (b), within the contract, no change needed.

## 6. What is still running

Every Plan 1 task is merged (§1). One fix round is running: **M11's review findings** on `race-model/m11-fix` (worktree `../pitwall-wt/rm-m11fix`; review `.superpowers/sdd/2026-11-22-race-model/reviews/M11-review.md`): (1) C62a: `rounds` gets every stored row (also complete unserved ones), and an incomplete row's basis also takes the sessions its basis sidecar's `start` and its decisions sidecar's `basisChosen` entries name, so a session an open race names is never learned from; (2) C3: `meanAbs` and `coverage80` (report, `CheckReport`, `Against.now`) become `Known<number>`, `unknown('insufficientData')` with n = 0. The interface change for Plan 2: those two fields are `Known<number>`. Apart from it, no worker, test phase or score run is running. F3, F4, F6 and F7, which the plan expected here, are merged; their interfaces are in §2.

## 7. Expected values

- Every entry's expected value (what our research found, with its source, or "none known yet") is in `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` §2 (column "Expected") and in the catalogue's `EntryDeclaration.expected` (`packages/analysis/src/<unit>/entries.ts`). Never used by the model.
- Plan 2's held-out reports compare each learned value with its expected value: `checkReport` puts `learned` (from `HeldOutResult.fitted`) beside `expected` with `diff` = learned − expected; every estimator task's report includes `pitwall profiles check <id>` and `--from-neutral` (the rediscovery check: learning from neutral starts must rediscover the expected values), against today's number where one exists (`--against`).
- **(7a)** For Plan 2's E2 (lane loss) and E10 (warm-up): their held-out checks report AI and human stops and laps separately; a difference that shows is a candidate for a per-driver entry, added only by a deliberate design change (design §13). M11 as built has no such split (§2 M11).

## 8. What Plan 2's writer must read, and the known traps

**Read:** `CLAUDE.md`; `docs/architecture.md`; this file; Plan 1's "How this plan runs" and "Global constraints" (`docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md` lines 1–45: same workflow, ledger, progress page, launch command, stop rules) and its Task H1; the run log; the dependency graph page https://claude.ai/artifact/9YB2aeARC9AJL9LpPHWQMT (generator `~/dev/personal/pitwall-research/race-model-plan-2026-11-22/graph.py`); the progress page https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt (`docs/superpowers/plans/race-model-progress/README.md`, `progress.json`: Plan 2's task ids M5, M6, M7, M10, X1, C7, M9, E1–E20, C1–C6, C8); the design `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` (§8 the estimator table in chain order; §9 learning; §13 checking); the math `docs/superpowers/specs/2026-11-22-race-model-math.md` (§3 levels, §4 parents and pooling, §5 drivers and ratings, §6 zero points, §7 tyres, §8 estimator interface and families, §9 learning, §10–§13); the entry-keys document; `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` (R1–R14); `docs/specs/2026-11-22-basis-profiles-planning.md` §2, §3; contract changes 2–4 and `docs/superpowers/specs/2026-11-22-race-model-contract-change.md` §5; `docs/research/26-race-model-spike.md` §7b, §7c; `docs/design/race-model/` (M9); memory `sp4-sections.md`, `race-model-review-decisions.md`.

**Known traps:**
- **Old-mechanism names, never reused:** `DriverProfile`, `ProfileEntry`, `ProfileSnapshot`, `view.drivers`, `drivers.*` topics, `packages/engine/src/calc/profiles.ts`, `apps/bridge/src/drivers/` (its `ProfileStore` still exists; `serve.ts` and `ws/server.ts` import the new one as `ProfilesStore`), `StoredSessionRef` (old; profile data uses `SessionRef`), `view.priors`, calibration sets. Names in superseded run-log rulings that do not exist in code: `parentProfileOf`, `parentOf`, `holdersOf`, `parentFor`, `homeOf`, `storedAiDrivers`, the `definition` default kind.
- **`pnpm gen` in every fresh worktree** after `pnpm install` (`gen:entries` included; without it `ERR_MODULE_NOT_FOUND` on `index.generated.ts`, e.g. `packages/analysis/src/shared/entries/index.generated.ts`); also before `pitwall score`.
- **One score run at a time** (memory: limit parallel compute; `vitest --maxWorkers=3`; `free -g` ≥ 6 GB); scoring three races takes ~65 min serially (research 26 §7c.6).
- **Research 26 §7c: E2 and E10 switch on together in Plan 3.** The stretch lane loss must not reach the simulator before the tyre entries take over the stop's tyre part (warm-up on the out-lap outside the stretch, fresh offset, loss per % wear); alone it made rejoin worse. Every switch is guarded by `pitwall score` through the simulator, not only the estimator's own check.
- **The real data dir:** opening it with this branch's code (bridge, `pitwall profiles check`, any CLI that opens storage) migrates `pitwall.db` from schema 7 to 8 and marks every session stale (rebuilt on first use); main's code (schema 7) then refuses that database (`openDatabase`: "a database of any other schema version is refused"). Never point a check or a worker at the user's `PITWALL_DATA_DIR` (default `~/.local/share/pitwall`) without saying so to the user; use a copy in a temporary data dir.
- **Load timeouts under a parallel `pnpm check`** (e.g. `apps/bridge/test/pipeline/integration.test.ts` "topic stream hash is deterministic", `incidents`/`damage` work tests, `sc-call`, `race-hazard`): rerun the failing files alone; never raise a timeout. Read vitest's `Errors` line as well as `Tests`.
- **`packages/analysis/test/mistakes/mistakes.work.test.ts`'s C31.1 from-scratch test** takes ~5 s and times out under load: a follow-up speed task (profile the from-scratch path to a target), never a raised timeout.
- **Guards that caught tasks:** the owners guard `packages/analysis/test/owners.guard.test.ts` (C43; caught F7 reading `scShare`/`vscShare`, and F6's `referenceLaps` name) and the C26 guard in `packages/analysis/test/shared/neutralised.test.ts` (caught F6's own span-bound comparison). Briefs name them: neutralisation through `lap-classes` (`isNeutralisedLap`, `lapNeutralisationKind`, `neutralisedMsByKind`, `touchesNeutralisation`) and `shared/neutralised.ts`; span coverage only through the projection module (`situationAt`, `spansOverlapping`, `membershipOf`); roles only through `roleFramesOf`/`driverRoleAt`.
- **In-process agents bypass the hooks** (`guard-scope.sh`, `guard-tests.sh` see only Edit/Write tools of a separate `claude` process with `PITWALL_*` set); F1 and F8 ran as in-process delegated agents. Workers run as separate `claude -p` processes in their worktrees.

**H1 notes and review notes for Plan 2, by task:**

- **M5 (run snapshot):**
  - Build the snapshot in the bridge from `ProfileStore.resolvedAll()` (the engine never builds one, C1) and pass it as `SchedulerInput.profiles` (today `null` in `session-processor.ts`); write the snapshot sidecar `<recording>.snapshot.json` (`RunSnapshots`).
  - Use the ratings file of the session's game version (`ratingsFor(gameVersion)`); unknown version → newest, shown as such. The store as written was opened with `ratingsFor(null).file` and has no version parameter (M4 review note 1).
  - Call `ProfileStore.ensureFor` at session start with AI slots only (M4 review note 2; every stored non-null driver id counts as AI today).
  - A declared default has `df: 0`: estimators and draws treat it as a normal prior (M4 Q1).
  - `decodeGivenDecision` (`apps/bridge/src/pipeline/decision-sidecars.ts`) must decode `snapshotChosen` in the same change that commits one, or the recording no longer replays alone (C59, C76, C38; F1 review).
  - Publishing `profiles.active` removes it from `NOT_YET_BOUND`.
- **M6 (roles and association):**
  - Add the `association` case to `decodeGivenDecision` (as M5).
  - `profiles.association.set` carries `feedId` (commit to every feed of that feed's session, C76); a track role with `profile: null` is rejected by `validate.ts` and ignored by the engine.
  - Replaces M11's `associationOf` (`check/stored-slices.ts`) with the real start/final association (C62c).
  - Storage has no AI flag per slot (`storedIds` takes every non-null `driver_id` as AI); storing one is a Plan 2 option (M4 Q2). An empty slot's driver id is NULL (no driver).
  - Publishing `profiles.association` removes it from `NOT_YET_BOUND`.
- **M7 (learning):**
  - Callers of `finalBasisInputs` (M7, M11) make the session current first (C61); a freshly migrated stale session has NULL `start_basis`, which a caller would wrongly read as "no sidecar" and fall back to the own weekend's earlier sessions (F2 review).
  - Session refs in `profiles.exclude|include|learn.preview` are checked by shape only; add the stored-session lookup (M4 Q5).
  - `TopicValue<'profiles.preview'>` strips the type's `| null` (`TopicValue` is `NonNullable`); the preview publisher and the panel need `{ preview: … | null }` or a `TopicValue` change (F1 Q2).
  - Decide one feed vs per-car feed (§5 Q4). Incomplete rows: M11 counts them for rounds only, never rebuilt (M11 implement Q2).
- **M9 (garage panel):** build from `docs/design/race-model/` (approved, Q1–Q5 = A, §2 F3). F3's notes: a person's `driver-pace.difficultySlope` (frames `ai`) is drawn as its declared default; a human slot's AI driver role is `–` until AI frames occur.
- **M10 (score with given profiles) and C7 (Monte Carlo):** F4's `coverage` and `pit` stay empty until a forecast sets `ScoreCase.predictive`; the compound slice on an out-lap record is the old set; §5 Q5. One score run at a time.
- **M11 follow-ups (supervisor, minor):** `WeekendRepository.weekendIds()` in place of the `SELECT DISTINCT` query; per-session statistics in `heldOut` (§5 Q3).
- **Every E task:** `defineEstimator` + `checkEstimator(e, { gen, simulate, noData, values, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, rating? })`; parents exactly as entry-keys §3; the task is done only with its `pitwall profiles check` report (plain and `--from-neutral`, learned vs expected) in its report.
- **E2 (lane loss + in-lap share):** `pit-loss.lane-loss` groups three entries without a block reason: state `blockBecause` or split (F8 review note 3). Use F7's `stretchLosses(view.history.pitStops, view.history.crossings, laps)` as is (it filters current crossings), stop condition via M3's `stopCondition`, σ_stop read from E1. §5 Q1 for the default. §7a: AI and human stops apart. Switches on with E10 in Plan 3.
- **E4, E7, E8 (blocks):** `linear` has no τ grid yet; τ_S, τ_W are inputs (M2 Q1); the grid over τ is built here (math §8.2). Each block states `blockBecause`.
- **E6 (rating slopes):** §5 Q2 (one family τ or three) before any profile file holds the keys.
- **E10 (warm-up):** §7a: AI and human laps apart; only the out-lap outside the pit-exit stretch after a stop (design §8); switches on with E2 in Plan 3.
- **E12 (wear factors):** `wear-factors.track-correction-compound` groups nine entries: `blockBecause` or split.
- **E13 (drying, heat, neutralised wear):** `wear-terms.dryingPerS` is per *second* of wetness lost while `track-wetness.*` uses wetness in ms; a switch to per-ms (a new key, e.g. `wear-terms.dryingPerMs`) is possible while no profile file holds the key (F8 review note 1). `wear-terms.neutralised` groups SC and VSC: `blockBecause` or split.
- **E14 (fuel burn):** `fuel.neutralised` groups `fuel.sc`, `fuel.vsc`: `blockBecause` or split.
- **E15 (SC/VSC hazard):** the track file's `defaults.hazard` is shaped (lap-1 chance, lap-fraction bins, duration pmf); if E15 makes the shape into entries, those new keys take their defaults from the file's fields (F8 review note 2, Q3).
- **E16, E18 (retirements, big mistakes; imperfection):** read `mistakes` (`MistakesOutput`); it gives no entries during the race's `finished` phase, so the rest of the field's last lap is missing: when a reader needs it, read `spans:car-activity-race` and leave out only each car's own finished/cool-down spans (F6 Q2 (b)). If a display ever shows both `incidents`' time loss and `mistakes`' loss for one mini-sector, C43 needs a ruling (F6 review note 2). `mistakes`' candidate narrowing duplicates the projection's half-open rule (F6 review note 3). `imperfection.distribution` groups two entries: `blockBecause` or split. Speed follow-up of `mistakes.work.test.ts` (above).
- **Fractional τ:** the AI τ priors of `pit-stop.stopMs` are 812.5 ms (range / 4); a spread, not a time, so C4's integer ms does not apply (F8 review note 4).
