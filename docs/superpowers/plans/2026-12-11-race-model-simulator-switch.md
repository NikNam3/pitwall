# The simulator switch (race model, run5 sequence step 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this project every task runs in two phases (C82) by hook-guarded `claude -p` workers; "How this plan runs" below replaces the generic sub-skill's dispatch.

Revision 4 (2026-12-11): applies plan reviews 1–3 (`.superpowers/sdd/2026-11-22-race-model/reviews/SW-plan-review-{1,2,3}.md`, A1–A24, B1–B19, N1–N12) and the user's answers to them; resolution tables at the end.

**Goal:** every dry lap, stop, wear step, burn, pass, mistake and hazard the race simulator draws comes from the learned profiles (point values for the DP, the chained two-layer draw per Monte Carlo race), and every reader of a judgement the simulator replaces reads the same new owner (C43); the old judgement paths and the world facts on spec §0.2's list leave config.

**Architecture:** one source abstraction, `ModelValues` (`(profile, key, setting) → value`), over plain data: the point values (the refined outputs' `live`, or `next` in planning) or one race's chained draw on top of them. Every Plan 2 consumer path is rewritten once over that source plus the session's roles, and one builder, `raceModelOf`, turns a source into the plain `RaceModel` the simulators read. `forecast-field` puts the point values, the point model, the roles, the build context and the draw's inputs into the `StartingPoint`; `race-monte-carlo` draws one model per scenario; `race-forecast` and `strategy-dp` read only the model. The display-side readers move to the same owners.

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, Svelte 5 (four displays' text and rows).

**Spec:** `docs/superpowers/specs/2026-12-07-race-model-run5-revision.md` §0.2 (this step), §2.1 (R82, interaction on laps 1–2), §2.2 (R83), §2.4 (R87 stop cost), §3 (R85, open item β); `docs/superpowers/specs/2026-11-22-race-model-math.md` §2.1–§2.8, §5.2, §12; `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` §11, §12, §14, §16; Plan 2's consumer table (`docs/superpowers/plans/2026-11-22-race-model-plan-2-estimators.md`, "Wave 1: the consumers", column "what Plan 3 deletes") and Task C7; research 26 §7c (in `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md`); this session's decisions below.

## How this plan runs (read first)

1. **Read:** `CLAUDE.md`, the contract, this plan, the specs above (sections named), the handoff `docs/superpowers/plans/2026-12-10-simulator-switch-handoff.md`, memory `sp4-sections.md`.
2. **Integration branch** `race-model/switch` from main. Worktrees `../pitwall-wt/rm-sw-<task>` on `race-model/sw-<task>` from it; `pnpm install && pnpm gen` in each (without `gen`: `ERR_MODULE_NOT_FOUND` on `index.generated.ts`).
3. **Ledger** `.superpowers/sdd/2026-11-22-race-model/` as FIXRUN5 ran it: `progress.md` (chronological, `RESUME STEPS` on every stop), `launch.sh <task> <phase> <scope> [unit]`, `briefs/SW-<TASK>-<phase>.md` (from `docs/tasks/_template.md`: lean tests, no fixed id lists, version pins, catalogue copies or committed premise tests), `reports/`. `sweep-tmp.sh` running the whole time.
4. **Limits:** at most 4 `claude -p` workers at once; `vitest --maxWorkers=3`; ≥ 6 GB free; one heavy run (reprocess, determinism replay) at a time; no `pitwall score` run on the laptop (user, Q5 c).
5. **Per task:** test worker commits failing tests → supervisor reads the report, rules open questions → implement worker (brief names the test commit and the rulings) → `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support '**/gallery.ts'` empty → related tests (`vitest related`) + typecheck, lint, depcruise on the task branch → merge into `race-model/switch` (C88).
6. **Progress page** https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt (`docs/superpowers/plans/race-model-progress/README.md`): a bar "Simulator switch" with this plan's task ids; republished at every state change and at least every 30 min.
7. **Stop for the user only at:** a contract gap (C0), a failed review not fixable within the contract, a test level that cannot pass, Task U's screenshots, and the forecast-score per-run budget (1.5 s at lap 70) missed after round outputs are computed once per input (review N4: raising it, or scoring only new cases in served sessions, is the user's call). Everything else is ruled by the supervisor and logged (`Ruling:` lines in `progress.md`).
8. **End:** Task Z: gates and the C89 review on `race-model/switch`, which **stays off main until the Euler run confirms it** (memory "Euler: branch first"; review A21); then the handoff for the Euler run (step 3). Then stop.

## Global constraints

- The contract binds every change (C0). Supervisor-owned files (C78): `packages/domain/**`, the contracts package except a unit's own topic files, the engine core, every `package.json`, the lockfile, root configs, generated indexes, `data/tracks/**`, `data/ratings/**`; workers list the changes they need under "Requested changes to supervisor-owned files". The owners guard (`packages/analysis/test/owners.guard.test.ts`) is the supervisor's in this plan (P1 sets its rows; review A16).
- Engine, analysis and simulators: no clock, no `Math.random`, no I/O (C2); randomness only from the injected generator, one seeded sub-stream per race index (`race-forecast/draws.ts`).
- Missing data is `unknown(reason)`, never 0 (C3). Availability is **per car and compound** (review A8): a compound whose values are unknown is `null` in `CarModel.lap` and never offered to a policy; a car slot without a model is `null` and simulated as absent only when no car runs in it; the whole `RaceModel` is unknown only when a running car's current compound or the race-level values are.
- One owner per judgement (C43): a value two units need comes from one function. Roles only through `profileFor` and `driverRoleNow`/`driverRoleAt`, a car without an open car-driver span through `isHumanDriver` (R55, `shared/human-driver.ts`); neutralisation only through `lap-classes`; span coverage only through the projection module; population profiles fill no role (C62c).
- Every refined value already carries its levels: no consumer adds a level term (Plan 2 consumer rule).
- Simulators and jobs take plain, structured-cloneable inputs (C50, C51): no view, no function, no `Known` inside `RaceModel` or the point values.
- One model for humans and AI (user, 2026-11-26); thin data only through parents and learned spreads, never a guard, cap or fixed rule (user, 2026-11-23).
- Tests plant values and check recovery or exact formula results, never research values (user, 2026-11-24). Tests of a deleted mechanism are deleted with it; tests of behaviour that stays are ported (C82). Every new budget test uses a snapshot-sized input (all role profiles of a 20-car race, every key, with their sensitivities), never a toy one (review A13).
- A change to a file in the rules-version walk (domain types the log or a recorder reads) changes the rules version and rebuilds every stored session (C61, C90): P1 and Task Y say so in their commits; the Euler handoff notes the rebuild (review A20).
- Commits: conventional, ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never force-push main.

## This session's decisions (user, 2026-12-11)

| # | Question | Answer |
|---|---|---|
| Q1 | how far the switch reaches | **(b)** the simulator and every reader of the judgements it replaces; the old paths each Plan 2 consumer row names are deleted. Calibration (store, sets, sidecar, topics, panel, decision), the old drivers store and sidecar, `view.priors`/`view.drivers`, decoding old priors and profiles sidecars, the seat-link migration on the user's data dir and the acceptance gate: **Plan 3b**, after the Euler run. |
| Q2 | the supervisor-widened neutral spreads (range / 4) | **(a)** confirmed. |
| Q3 | D6: a held window's levels as of the leader's latest crossing at or before the window start, every held session | **(a)** confirmed. |
| Q4 | AI pace's `β` (R60; run5 §3 open) | **(a)** learned now (R89). |
| Q5 | `pitwall score` guard before the merge | **(c)** none on the laptop; the Euler run judges accuracy. |
| Q6 | the tyre-life bar's per-corner numbers | **(a)** a corner's rate = the model's mean rate × the corner's observed share of the set's wear (1 before it has worn); the set's limit and the stint limit on the worst corner, in the simulator too (R90). |
| Q7 | a simulated lap's scatter | **(a)** formula + (ε − E[ε]) from the driver's imperfection + big events + retirement; replaces σ and ρ; R84's lap noise stays a fitting and checking value (R91). |
| A2 | drawn values outside an entry's range | **(a)** positive quantities and factors are drawn on their log scale (R93, math §12). |
| A3 | wet races until wet values are learned | **(a)** config's inter and wet offsets and the three wetness slopes stay until the wet estimators exist (E19, E20); the slick's slope is its zero point's 1; `track-wetness` reads the same values (R92). |
| A12 | the owner of burn per lap | **(a)** the DP and the Monte Carlo both read the model's burn; the fuel display stays a measurement of the burn now. |
| A19 | future sets' corner shares | **(b)** a future set inherits the car's observed shares on the same compound, else the fitted set's, else 1 (R90). |
| B1 | how `pitwall score` gets each case's model | **(a)** the refined and round calculators get an as-of form; the score job rebuilds every case's model in its worker (Task Q). |
| B5 | the tail of log-scale draws | **(a)** a normal `z` on the log layer: log-normal, moment-matched (R93). |
| B9 | an AI driver first seen after the last learning run | **(a)** accepted: it reads `β_guess` until the next learning run fills it (R85); noted in the Euler handoff. |

**Readings the supervisor makes (R92 in P0; the C89 review checks them):**

- **Wet laps:** an inter or wet lap is the **medium's** slick lap values (config's offsets are against medium) plus `offset_type + slope_type · w`; a slick lap adds `1 · w` (zero point `slick-wet-1`); the offsets and slopes from one owner, `wetParamsOf(view)` (`shared/forecast-field/wet-params.ts`, today's config keys `interOffsetMs`, `wetOffsetMs`, `interMsPerWetnessMs`, `wetMsPerWetnessMs`). `wet-pace.*` is never read (`wetParamsOf` holds its place); the inter and wet tyre profiles' other deferred values (wear factors, track corrections, warm-up) are read as **points at their declared defaults** and never drawn (`chainedInput` leaves deferred refs out), so a car on inters always has a model (review N6). `coldTyreWetFactor` goes (warm-up is `tyre-warmup`'s).
- **A big event's size** is drawn at `incident-rates.bigMistakeSize` with no spread: no entry declares its log spread (Plan 2 ruling Q1 a).
- **The double stack** costs `doubleStackWaitMs` (`pit-stop.releaseGapMs`), replacing `DOUBLE_STACK_MS`; `HUMAN_STOP_SAVING_MS` goes (R87's mixture by driver role holds it).
- **Planning** reads the next session's values everywhere (`target: 'next'`): the point values from the refined outputs' `next`, the draw's levels `'next'` (review A5).
- **A recording without a snapshot sidecar** (every recording before Plan 2's M5, every committed fixture segment) replays with an empty snapshot entered at the record where its slots become known: every key its declared default (C62a: "key declared by code, missing from snapshot → its declared default"); the start association from its slots (C62c). Deterministic (C38); Plan 3b decodes old sidecars where keys match (design §14).
- **The grid start** places every car at gap 0 in grid order; the slot acts only through lap 1's start term (review A9). Before lights out a car's slot is its place in the grid order the builder is given (`buildGridStart`'s `grid`: `gridOf` in planning, the race's order on the grid live); after lights out the `grid` facts (review B6).
- **Planning's tyre roles** cover the allocation's compounds (the qualifying's sets at its end), as the live start association does (`apps/bridge/src/pipeline/feed-pipeline.ts:57-59`), so a compound the qualifying never ran is still offered (review B19); the association the planning replay's final pass and the job read is extended the same way, so the added compounds are refined and drawn like the rest (review N8).
- **The branch runs only on copies** (Euler, the check data) until it merges: G's migration, a learned `ratingGuess` and the rules-version rebuild cannot be undone cleanly by main (review B18).
- **Not switched (no profile entry exists):** DRS parameters, the DRS pass factor and straight gain, `minGapMs`, the rival behaviour forecast (`rival-stops`), the grid start's compound odds, fresh race sets, start fuel, the wet values above, and the dry-reference calibration source's prior offsets (`track-wetness/dry-reference.ts` `sourceReference`, calibration: Plan 3b).

## Review focus

1. **A race where a role names a never-learned profile** (a person never associated reads driver defaults; a new AI driver its own new profile, valued through its parent, R85): the car is simulated with its own draws, nothing is `unknown` for the field. Pinned in Task B (`race-model.test.ts`).
2. **A flashback during a race:** the starting point and every switched topic equal those of a run without the undone frames (C33). Pinned in Task D (`strategy-input.test.ts`, "rewind: same starting point") and Task Z's gate.
3. **An SC that starts while the field is spread over a whole lap:** cars far behind close at the delta pace over several laps, the queue forms in order. Pinned in Task C (`neutralised-field.test.ts`).
4. **The race start from the grid:** gaps at the end of lap 1 are `gridSlopeMs` per slot (not twice), a pit-lane starter gets `lap1Ms` only, no interaction hold on laps 1–2; the pre-start forecast has slots from the grid order. Pinned in Task C (`start-laps.test.ts`) and Task D (`grid-start.test.ts`).
5. **An old recording replayed** (no snapshot sidecar): strategy, the SC card and the plan board still show forecasts, on declared defaults. Pinned in Task T (`no-snapshot.test.ts`).

---

## Supervisor pre-steps (before any test phase; C78, C81)

### P0: docs (main; docs-only: the docs test)

- [ ] `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md`: rows **R89** (`driver-pace.ratingGuess` learned: population value, kind 3, AI stage, from **within-team** differences, so car pace never enters it: per round and team, the teammates' push-pace difference against their rating difference; chain order before `car-pace`, so `car-pace` and `driver-pace.offset`'s parent read the same learned β; parent the research `β_guess`; supersedes R60's "never learned"; R85's file-layer pattern for the ratings file), **R90** (Q6 a, A19 b), **R91** (Q7 a), **R92** (the readings above), **R93** (A2 a, B5 a: every positive quantity whose range lies in [0, ∞) with learned value v̂ > 0 is drawn on the log scale, a `share` on the logit scale, the rest linear; a log-scale draw is `v̂ · exp(w − ½ σ_w²)` with `w = (σ_w / σ_lin) · (Σ s·δ + σ_own · z)`, `σ_lin` the value's linear total spread (the refined output's `total`), `σ_w² = log(1 + (σ_lin/v̂)²)` and `z` **normal**, so the draw's mean is v̂ (review N5); a log-scale value's round or session level combines as `v · exp(level / v̂)`, as count levels already do, so no level takes it to 0 or below; a share on the logit scale by the same rule; the deviation handed on to later values and level members is `draw − v̂`, in the entry's unit; additive values keep their Student-t); a line that the switch's scope is Q1 b and the rest of Plan 3 is Plan 3b; the confirmations Q2 and Q3 (review A22).
- [ ] Entry keys: remove the "not yet confirmed" marks of Q2's spreads; `driver-pace.ratingGuess`'s estimator `driver-pace.rating-guess`; `tyre-pace.lossPerPct` under "Retired".
- [ ] Math: §2.1 (the wet term as R92; the scatter as R91), §2.2 (corner shares, R90), §2.7 (centred imperfection), §5.2 (β learned within teams, R89), §12 (R93; the race model built from the draw by the same builders; one drawn model per scenario; deferred refs never drawn); §10 (the refined values' as-of form, Task Q).
- [ ] Commit `docs: the simulator switch: decisions R89–R93 and spec amendments`.

### P1: types, declarations, guard rows (on `race-model/switch`, one commit; additive: nothing old removed until Task Y)

- [ ] **Domain** (`packages/domain/src/forecast.ts`, new `packages/domain/src/race-model.ts`): move from analysis to domain (analysis re-exports them; no import elsewhere changes) `LapValues`, `LossCurveMs`, `RaceStartValues`, `RaceStartState`, `NeutralisedValues`, `QueueState`; add:

```ts
/** The wet term's values (R92): per tyre type the loss per ms of wetness, per wet type its dry offset (ms). */
export type WetParams = { slopePerMs: Record<TyreType, number>; offsetMs: Record<'inter' | 'wet', number> };
/** Per value ref the point value the builder reads, `#rl` resolved (plain: the worker rebuilds sources from it). */
export type PointValues = Record<ValueRef, number>;
/** One car's model (R89–R92; math §2.1–§2.7): plain numbers at the race's setting. */
export type CarModel = {
  role: 'ai' | 'human';
  /** Per compound its lap values; null: unknown, never offered (review A8). */
  lap: Record<NoiseCompound, LapValues | null>;
  start: RaceStartValues;
  slot: number | null;
  wear: Record<NoiseCompound, { ratePct: number; scFactor: number; vscFactor: number } | null>;
  /** Per compound the corner shares a set of it wears with (R90): observed on it, else the fitted set's, else 1. */
  cornerShare: Record<NoiseCompound, Corners<number>>;
  burn: { kgPerLap: number; scFactor: number; vscFactor: number };
  imperfection: { scale: number; shape: number; meanMs: number; bigRatePerLap: number; bigSizeMs: number; retireRatePerLap: number };
  racecraft: number;
  stop: Record<'green' | 'vsc' | 'sc', { laneMs: number; inLapShare: number; stationary: StopTimeMixture; releaseGapMs: number }>;
};
export type RaceHazardTable = { byLap: { lap: number; sc: number; vsc: number }[]; durationLaps: { sc: number[]; vsc: number[] }; lobbyFactor: number };
export type RaceModel = { cars: (CarModel | null)[]; neutralised: NeutralisedValues; passDifficulty: number; hazard: RaceHazardTable; difficulty: number | null; wet: WetParams };
/** The profile each role names (C62c) per car slot; an unassigned human names `driver:defaults`. */
export type ModelRoles = { track: ProfileId; cars: ({ car: ProfileId; ai: ProfileId | null; human: ProfileId; role: 'ai' | 'human' } | null)[]; tyres: Record<NoiseCompound, ProfileId | null>; raceLength: RaceLength | 'unknown' };
/** What the builder reads besides the values (plain, fixed for the race). */
export type ModelContext = { usableLifeLaps: Record<NoiseCompound, number | null>; hazardFile: TrackHazard | null; lapsTotal: number; passCurve: Omit<PassCurve, 'level'>; cornerShare: Record<NoiseCompound, Corners<number>>[]; slots: (number | null)[]; difficulty: number | null; stretchEndFraction: number; wet: WetParams; limitPct: number };
/** A stop's values as the simulators read them: plain (the closure unwraps `StopCost`'s `Known`s). */
export type StopValues = CarModel['stop']['green'];
```

  `StartingPoint` gains `model: RaceModel`, `points: PointValues`, `roles: ModelRoles`, `context: ModelContext` (`profileDraws` as Plan 2 C7 declared it); `LapState` gains `wetnessMs?: number` and `tyreType?: TyreType`. `EstimateSource` gains `{ kind: 'profile'; value: ValueSource['kind']; sessionShare: number; parts: string }` (the stop cost's source: the lane value's resolution, and how much this race moved it; review A15). `ForecastResult` gains `drawn: boolean` (review A24). `StartingPoint.tyre.lapsToLimit` and `fittedLapsToLimit` are filled by Task B's `lapsToLimitFrom` (one owner, review B8); `tyre.wearRatePct` by the model's wear.
- [ ] **Engine as-of** (review N3; `packages/engine/src/calc/as-of.ts`, a minor change with its test, C82): `AsOfFixed` gains `session: SessionRef` and `equalCars: Known<boolean>`, filled by `asOfNow`, `asOfEnded`, `asOfStored` (S1 fills them in `prepareScore`); `runAsOf` keeps every output the given view already holds and runs only the units it lacks (test: "a seeded output is not recomputed"; planning seeds only `round:` and `refined:` outputs, `planning/replay.ts:52`, so it is unaffected).
- [ ] **`PitLosses`** (review N9; `domain/src/analyses/pit-losses.ts`): per condition `laneMs`, `inLapShare`, `stationaryMeanMs` added beside `lossMs` (Y removes `lossMs`).
- [ ] **Config declarations:** `forecast-score`'s `predictiveRaces` (measuring knob, C47; default 0).
- [ ] **`test-support`** (review B2; supervisor, C81: shared before both workers): `withDeclaredProfiles(view)` in `test-support/builders/`: the empty snapshot (every key its declared default, the start association from the view's slots), as Task T's replays will enter it; nothing reads it until Task Q's as-of forms exist, so its own test is Task Q's.
- [ ] **Owners guard rows** (review A16): `usableLifeLaps` owner `tyre-model` (it exports `usableLifeOf(view, car, compound)`; `forecast-field` fills the context through it); `MIXTURE_MEAN` owner `stop-cost` (`meanStationaryMs`, `drawStationaryMs`); `TYPE_TERM` row removed (its owner's code goes in Task C); `wetParamsOf` owner `shared/forecast-field/wet-params.ts`; `cornerShareOf` owner `tyre-model`; `lapsToLimitFrom` owner `shared/race-model`; `rejoinLossMs` owner `stop-cost`.
- [ ] Typecheck clean; commit `feat(domain): the race model's plain types (simulator switch P1)` (notes the rules-version rebuild if the walk holds any edited file).

---

## Task A: the lap formula's wet term, `ModelValues`, grid slots (worker; scope `packages/analysis/src/shared/{lap-formula,model-values,closure}/`, `packages/analysis/src/shared/neutralised.ts`, `packages/analysis/src/shared/chained-draw/`, `packages/analysis/src/shared/forecast-field/wet-params.ts`; tests under `packages/analysis/test/shared/{lap-formula,model-values,closure,chained-draw,neutralised}/`)

**Interfaces (Produces):**

```ts
// lap-formula: the wet term (R92) on the lap's wetness; dry laps (wetnessMs absent or 0) unchanged.
export function lapFormulaMs(v: LapValues, s: LapState, start?: RaceStartValues, wet?: WetParams): number;
// adds (s.tyreType === 'slick' ? 1 : wet.slopePerMs[type]) · w + (inter|wet ? wet.offsetMs[type] : 0); type defaults to 'slick'

// wet-params: the one owner of the kept wet values (R92), read from forecast-field's config.
export function wetParamsOf(view: { config: EngineView['config'] }): WetParams;

// model-values
export type ModelValues = { read(profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): Known<number> };
export const MODEL_REFINED: readonly CalculatorId[];             // the `*-refined` aggregates the race model reads
export const MODEL_ESTIMATORS: readonly Estimator<unknown>[];    // the units' estimator lists, concatenated: chainedInput's argument
export function pointValuesOf(view: DeepReadonly<AsOfView>, roles: ModelRoles, target: 'live' | 'next'): Known<PointValues>; // every ref the builder reads, from the per-estimator `refined:<id>` outputs' live or next
export function modelValuesOf(points: PointValues): ModelValues;                    // valueAt over plain data
export function drawnModelValues(points: PointValues, refs: readonly ValueRef[], draw: Float64Array): ModelValues; // drawn ref wins
export function rolesOf(view: DeepReadonly<AsOfView>): Known<ModelRoles>;          // profileFor; no open span → isHumanDriver (R55)
export const modelReads: Dependency[];                                              // the refined outputs, 'decisions', 'session', 'spans:car-driver'

// chained-draw: an as-of form (review A17) and the log-scale draw (R93).
export function chainedInput(view: DeepReadonly<AsOfView>, estimators: readonly Estimator<unknown>[], target?: 'live' | 'next'): Known<ChainedInput>; // the setting from view.fixed; deferred refs left out (R92)
// ChainedValue and LevelDraw gain `scale: 'log' | 'logit' | 'linear'`; drawRace draws as R93 (P0)

// neutralised.ts: one owner of the grid slot (C43).
export function gridSlotsOf(view: DeepReadonly<AsOfView>, grid: readonly CarId[] | null): Map<CarId, number | null>; // grid facts after lights out (pit-lane starter null), before it the given grid order (review B6)
```

- [ ] **Test phase:** "wet term: an inter lap at w = 2000 with slope 0.5 and offset 3500 is 4500 ms over dry; a slick's 2000"; "absent wetnessMs: every existing lapFormulaMs case unchanged"; "pointValuesOf reads `<key>#<rl>` at the setting, else the pooled key; target 'next' reads next"; "a refined output unknown → its refs unknown (C3)"; "drawnModelValues: a drawn ref replaces the point, every other reads the point"; "rolesOf: an unassigned human names driver:defaults; a car without an open span is human or AI by isHumanDriver"; "a log-scale value's draws are never ≤ 0 and their mean is v̂ (within 4 standard errors, 20 000 draws), also for a never-learned person's `imperfection.scale` (250 ± 700)"; "a share's draws stay in (0, 1)"; "a deferred ref is not in the chained input"; "an additive value's draws unchanged (the existing draw tests)"; "chainedInput on an AsOfView equals the EngineView one at the same frame"; "gridSlotsOf(view, grid) before lights out = the given grid order (a race view on the grid: slots 1…n), after = the grid facts; the closure's start windows unchanged". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task Q: the refined and round calculators as of a frame (worker; after P1; scope `packages/analysis/src/shared/refine/`, the as-of forms of the three `liveFrom` units (`packages/analysis/src/mistakes/`, `packages/analysis/src/wear-factors/live.ts`, `packages/analysis/src/race-interaction/zones-calculator.ts`); tests `packages/analysis/test/shared/refine/`, `test/{mistakes,wear-factors,race-interaction}/`)

**What changes** (user B1 a): every refined and round calculator (the per-estimator `refined:<id>` and `round:<id>` outputs and the unit aggregates `<unit>-refined`) gets an as-of form over an `AsOfView` (the projection cut at the frame, the run snapshot in force there, the basis, `fixed` for the session's settings in place of `view.live`; its `view.live` reads: `liveSlice` (`shared/refine/index.ts:501-541`, `equalCarPerformance` at :532), `runOf` (:586-620: AI difficulty, total laps, session time), `countsForRole` (:951, car identity), the session's name (:1211: `fixed.session`, P1)), registered as as-of units of the shape `FORECAST_UNITS` uses (`{ id, reads, asOf }`). The three `liveFrom` units (`mistakes`, `wear-factors-live`, `race-interaction-zones`; `refine/index.ts:1165, 1213`) get as-of forms (`init` over the cut projection, then `output`) and belong to `REFINED_AS_OF` (review N3). Pure, so a rewind needs nothing (C31, C33). `runAsOf` reuses seeded outputs (P1).

**Interfaces (Produces):** `REFINED_AS_OF: readonly AsOfUnit[]` (every refined, round and aggregate calculator the race model reads and the three `liveFrom` units, in dependency order); `ROUND_AS_OF: readonly CalculatorId[]` (the frame-independent ones: the round outputs); `refinedAsOfReads: Dependency[]` (every list, span machine and output they read).

- [ ] **Test phase:** "as of the current frame, each as-of form equals its live calculator's output" (generic over `REFINED_AS_OF`); "as of an earlier frame, equals the live output a replay had at that frame" (fixture segment replayed to frame f with `withDeclaredProfiles`); "after a flashback, as of a frame before the target equals a run without the undone frames"; "`withDeclaredProfiles` gives every key its declared default and the slots' association"; budget `refined-as-of.budget.test.ts`: the whole set as of one frame on a snapshot-sized view of a 50-lap race, at most 2× the live calculators' pass on the same view, which the test phase measures (the as-of forms share their `compute`; review N4) (`pnpm test:budget`). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task R: `driver-pace.ratingGuess` learned (worker; any time after P1; `PITWALL_WORKER_UNIT=driver-pace`, plus `packages/analysis/src/car-pace/estimators.ts` for the chain-order read and, for the test phase, the tests that pin R60's "never learned": `packages/analysis/test/car-pace/estimators.test.ts`, `test/shared/entries.test.ts`, `test/shared/refine/term.test.ts`, `test/shared/rating-default.test.ts` (review B9))

**Interfaces:** estimator `driver-pace.rating-guess` (population `driver:ai-population`, AI stage, kind 3), chain order before `car-pace`; `car-pace` (math §5.2: `C_c` = the team's AI laps minus its drivers' rating terms) and `driver-pace.offset`'s AI parent (`rating`) read the learned value through their estimators' reads; no bridge change (review A11: R85's fill gives every AI profile its value).

- [ ] **Test phase** (`packages/analysis/test/driver-pace/rating-guess.test.ts`, the generic estimator properties through `checkEstimator`): "recovers a planted β from 10 simulated teams whose car pace correlates with their drivers' ratings (r 0.8), within its spread"; "with no AI data its estimate = its parent ± spread (C86)"; "from neutral it recovers the planted β"; "car-pace and driver-pace.offset read the learned β". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. Report: `pnpm pitwall profiles check driver-pace.rating-guess` plain and `--from-neutral` on the check data (`.superpowers/sdd/2026-11-22-race-model/check-data`), learned vs research expected.

## Task B: the builders over a source, `raceModelOf`, one stop's laps (worker; after A and Q; scope the `from-profiles.ts` files of `lap-model`, `tyre-model`, `driver-noise`, `race-interaction`, `race-hazard`; `packages/analysis/src/stop-cost/`; new `packages/analysis/src/fuel/from-profiles.ts`, `packages/analysis/src/race-start/from-profiles.ts`, `packages/analysis/src/race-hazard/neutralised.ts`, `packages/analysis/src/shared/race-model/`; `packages/analysis/src/shared/closure/index.ts` (the out-lap call); tests beside each)

One worker: each is a move from "read the view" to "read `ModelValues` + `ModelRoles`", and `raceModelOf` needs all of them. Each view-taking function stays as a one-line wrapper over `modelValuesOf(pointValuesOf(view, …))`.

**Interfaces (Produces):**

```ts
lapValuesFrom(m: ModelValues, roles: ModelRoles, car: CarId, role: DriverRole, compound: NoiseCompound): Known<LapValues>
wearRateFrom(m, roles, ctx: ModelContext, car, compound): Known<{ ratePct: number; scFactor: number; vscFactor: number }> // mean of four corners, math §2.2
imperfectionFrom(m, roles, car): Known<CarModel['imperfection']>   // meanMs = E[ε] of the family at scale, shape
passLevelFrom(m, roles, car): Known<{ passDifficulty: number; racecraft: number }>
hazardTableFrom(m, roles, ctx): Known<RaceHazardTable>             // today's tableOn over ctx.hazardFile
stopCostFrom(m, roles, car, condition: 'green' | 'vsc' | 'sc'): Known<StopCost>   // the calculator's body, moved
burnFrom(m, roles, car): Known<CarModel['burn']>                   // fuel.base × fuel.burnFactor; fuel.sc, fuel.vsc
raceStartFrom(m, roles, car): Known<RaceStartValues>
neutralisedFrom(m, roles): Known<NeutralisedValues>                // T at the race's session value + R83's four

// stop-cost: the one owner of a stop's laps (reviews A1, B4), over plain values. The caller gives each base lap: the
// green formula without warm-up and fresh offset (they are in the remainder), or the closure's/simulator's mixedLapMs or
// neutralisedLapMs under SC or VSC; the remainder acts on the out-lap's green share only (closure/index.ts:409-444).
export function stopLapsMs(stop: StopValues, baseInMs: Ms, baseOutMs: Ms, outGreenShare: number, lap: Pick<LapValues, 'baseMs'>, newSet: SetValues, stationaryMs: Ms, waitMs: Ms, stretchEndFraction: number): { inLapMs: Ms; outLapMs: Ms };
export function meanStationaryMs(m: StopTimeMixture): Ms;
export function drawStationaryMs(m: StopTimeMixture, u: number, z: number): Ms;   // level by u, jitter z · jitterMs
export function rejoinLossMs(stop: StopValues): Ms;                                 // lane + mean stationary: the loss to pit exit (A15; rejoin and the DP's traffic cost, B14)

// tyre-model (moved here from G, review B10): the owners the context reads.
export function usableLifeOf(view: DeepReadonly<AsOfView>, car: CarId, compound: NoiseCompound): Known<number>; // any of the car's sets, used ones included; fixed.setsNow on an as-of view
export function cornerShareOf(view: DeepReadonly<AsOfView>, car: CarId): Record<NoiseCompound, Corners<number>>; // R90: observed per compound, else the fitted set's, else 1

// shared/race-model: one owner of the stint limit (review B8): laps until max over corners (mean × share) reaches limitPct.
export function lapsToLimitFrom(model: RaceModel, ctx: ModelContext, car: number, compound: NoiseCompound, wearNowPct: number): number;

// shared/race-model/index.ts: the one builder (C43), point and drawn alike; per car and compound availability (A8).
export function raceModelOf(m: ModelValues, roles: ModelRoles, ctx: ModelContext): Known<RaceModel>;
```

- [ ] **Test phase** (fixture refined outputs, hand-built `PointValues`, C84): "each view wrapper equals its xFrom on the view's point values" (one generic test over the pairs); "raceModelOf: a 20-car field; a compound without a tyre role → null for it, the rest built; a car without a running role → null"; Review focus 1 ("a person never associated reads driver defaults; a new AI driver its own never-learned profile; both simulated"); "a drawn T moves every car's baseMs and the neutralised baseMs alike"; "imperfection meanMs = the family's mean (numeric integral, 1e-6)"; "a human and an AI role get their own level probabilities"; "stopLapsMs: the out-lap holds warm-up and fresh offset once" (A1); "an SC in-lap's base is the neutralised lap, the remainder on the green share only" (B4); "the closure's stop windows unchanged after it calls stopLapsMs"; "an inter lap = the medium's values + offset + slope·w, and varies only with the medium's values in a draw" (B7); "an inter's wear rate reads its declared-default factors; the model is known with a car on inters" (N6); "lapsToLimitFrom on the worst corner; a later set of the fitted compound the same"; "usableLifeOf from a used set when no fresh one is left"; budget `race-model.budget.test.ts`: `raceModelOf` on a snapshot-sized point set for 20 cars × 5 compounds ≤ 0.5 ms (`pnpm test:budget`). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task C: the race simulator on the race model (worker; after B; merge group {C, D, T} (review N1); scope `packages/analysis/src/race-forecast/`, `packages/analysis/src/race-monte-carlo/`, `packages/analysis/src/lap-model/index.ts`; tests `packages/analysis/test/{race-forecast,race-monte-carlo,strategy,undercut,pit-sweep,weather-paths}/`, and `packages/analysis/test/shared/chained-draw/field.test.ts` (deleted))

**Interfaces:**
- Consumes: A (`lapFormulaMs`, `drawnModelValues`, `modelValuesOf`), B (`raceModelOf`, `stopLapsMs`, `drawStationaryMs`, `doubleStackWaitMs`), `neutralisedLapMs`, `mixedLapMs` (`shared/neutralised-lap`), `drawRace`, `drawnRefs`.
- Produces:

```ts
export function raceForecast(start: StartingPoint, policies: readonly Policy[], scenario: Scenario, rng: Rng, opts?: { trace?: boolean; toLap?: number; draws?: ScenarioDraws; model?: RaceModel }): ForecastResult; // model absent → start.model; result.drawn
// race-monte-carlo/model.ts: one drawn model per scenario id (common to every candidate policy; review A13), from the
// PURPOSE.profiles sub-stream; start.model with drawn: false when profileDraws is absent or unknown (review A24).
export function scenarioModel(start: StartingPoint, base: number, scenario: number): { model: RaceModel; drawn: boolean };
```

**Per lap** (the decisions this task cannot make alone):
- Green lap: `lapFormulaMs(car.lap[compound], state, car.start, model.wet)`, `state = { progressLaps, fuelKg, setAgeLaps, wearPct (mean), difficulty: role === 'ai' ? model.difficulty : null, race: true, raceStart: lap ≤ 2 of a grid start ? { lap, slot } : undefined, wetnessMs, tyreType }`; plus `ε − meanMs` (R91); a big event at `bigRatePerLap` of size `bigSizeMs`; retirement at `retireRatePerLap`.
- In-lap and out-lap of a stop: `stopLapsMs` (B), `stationaryMs = drawStationaryMs`, `waitMs = doubleStackWaitMs` for a double stack else 0; the condition is the lap's (green, vsc, sc).
- SC/VSC lap: `neutralisedLapMs` / `mixedLapMs`; the queue state from the simulated gaps: `gapAheadMs` = the car's gap to the car one position ahead at the lap's start (the leader `null`), `inQueue` = it reached its slot on an earlier SC lap of this neutralisation. No imperfection, big event, interaction or start term on a neutralised lap (math §2.1).
- Wear: `ratePct × (sc ? scFactor : vsc ? vscFactor : 1)` added to the mean. Stint limits are the policies' (the simulator ends no set itself): the starting sets' and the rivals' limits come from `lapsToLimitFrom` (B8, `race-monte-carlo/start.ts:50` today reads `tyre.lapsToLimit`, which the builder now fills from it); in a drawn race the rivals' limits come from `lapsToLimitFrom(scenarioModel)`, our car's policies stay as given (review N10).
- Burn: `kgPerLap × (sc ? scFactor : vsc ? vscFactor : 1)` (A12 a).
- Interaction: the hold (`index.ts:188`) and passes from lap 3 of a grid start (run5 §2.1); a pass's level `−passDifficulty + racecraft(follower)` with `context.passCurve`. On a neutralised lap no pass, DRS or dirty air acts and the order is kept by the hold, as today (B16).
- A stop under SC or VSC: its base laps are the neutralised or mixed laps above, passed to `stopLapsMs` (B4).
- Hazard: `drawNeutralisations` reads the scenario model's `hazard`.

- [ ] **Test phase:** `start-laps.test.ts` ("lap-1 end gaps = gridSlopeMs per slot from gap 0", "a pit-lane starter lap1Ms only", "no hold on laps 1–2, hold from lap 3"); `neutralised-field.test.ts` ("the leader at T·scPaceFactor", "a car a lap behind closes over several laps at the delta pace", "VSC: every car T·vscPaceFactor", "no imperfection on a neutralised lap"); `stops.test.ts` ("stationary times on the three levels ± jitter in the role's proportions, 10 000 stops, 2 %", "a double stack adds the release-gap wait", "an SC stop uses the SC lane loss", "the out-lap holds warm-up once"); `scatter.test.ts` ("mean green lap over 10 000 = the formula, 0.5 %", "no lap below formula − meanMs"); `wear-limit.test.ts` ("a policy's stint limits = lapsToLimitFrom on the race's model"); `wet-laps.test.ts` (Review focus 5's lap side: "an inter lap at w carries offset + slope·w"); `drawn-race.test.ts` ("same seed and scenario: same model, for every candidate policy", "another scenario: another model", "the drawn baseMs and offsets average to the point values within 2 se (additive terms only, A23)", "unknown profileDraws: drawn false"); budget: the existing `race-forecast`, `race-monte-carlo`, `strategy` job and planning-part budgets (`packages/analysis/test/strategy/*.budget.test.ts`, in this task's test scope) run with a snapshot-sized `StartingPoint` (A13) and hold their numbers (no raise; slowness is fixed); the strategy tests that assert forecasts are ported to `withDeclaredProfiles` in this test phase (B2). Delete Plan 2 C7's `field.test.ts` (it pins the deleted path's hash). FAIL; commit.
- [ ] **Implement phase:** PASS; delete `lapTimeMs`, `coldMs`, `typeTermMs`, `stopCostOfLoss`, `stopCostOf`, `stopCostMs`, `inLapCostMs`, `DOUBLE_STACK_MS`, `HUMAN_STOP_SAVING_MS`, `BIG_EVENT_MIN/MAX_MS` where no reader is left (readers in E and F move in their tasks; any still read go in Task Y); commit.

## Task D: the starting point, the strategy input, planning (worker; after B; merge group {C, D, T} (review N1); scope `packages/analysis/src/shared/forecast-field/`, `packages/analysis/src/shared/strategy-input/` **except** `dp-input.ts`, `packages/analysis/src/sc-call/prepare.ts` and `SC_CALL_JOB.reads` (B13, moved here from H: the SC tests break at this merge otherwise), `apps/bridge/src/planning/` (the association extension, N8); tests `packages/analysis/test/shared/{forecast-field,strategy-input}/`, `test/sc-call/`, `test/forecast-score/own-predicted-stop.test.ts`, `test/tyre-model/limit.test.ts`, `apps/bridge/test/planning/` (the ports T's list names are T's))

**What changes:** `buildStartingPoint` and `buildGridStart` fill `points` (`pointValuesOf(view, roles, target)`), `model` (`raceModelOf(modelValuesOf(points), roles, context)`), `roles`, `context` (usable lives through `tyre-model`'s `usableLifeOf`, from any of the car's sets, used ones included; corner shares through `tyre-model`'s `cornerShareOf` per compound (A19 b); slots from `gridSlotsOf`; `wetParamsOf`) and `profileDraws` (`chainedInput(view, MODEL_ESTIMATORS, target)`); `target` `'live'` in a race, `'next'` in planning; the grid start places every car at gap 0, slots from `gridSlotsOf(view, grid)` (R92, B6); planning's tyre roles from the qualifying's sets at its end (B19). `FORECAST_UNITS` keeps the observation units (gaps, track-wetness, tyre-model's sets and fitted compound, tyre-life, rival-stops, race-interaction for DRS and `minGapMs`) plus Task Q's `REFINED_AS_OF`; `startOf` (`strategy-input/input.ts:65-74`) seeds the as-of view's `outputs` with the live outputs of `REFINED_AS_OF`'s ids only (C41; `runAsOf` then reuses them, Q), and every switched unit's `reads` declares them (B3). `planningInputFrom` uses `raceHazardFromProfiles` and `'next'`. D keeps filling every old `StartingPoint` field (`lapModel` included: C's `field.ts:333,365,384` and E's `dp-input.ts:124` read it until they switch); the config keys `coldTyreLap1Ms`, `coldTyreLap2Ms`, `coldTyreWetFactor`, `scPaceFactor`, `scWearFactor`, `scFuelFactor`, `vscPaceFactor`, `vscWearFactor`, `vscFuelFactor`, `gridGapMsPerPlace` and the forecast's dry compound offsets, `lap-model-params.ts` (its `priorOffsets` move to W) and `weekend-pace` with its feature are deleted in **Task Y** (review N1). `startOf` seeds every id of `REFINED_AS_OF`, rounds and `liveFrom` units included (N3).

- [ ] **Test phase:** "the starting point's model equals raceModelOf on its points"; `grid-start.test.ts` ("every car at gap 0 in grid order; slots from the grid order before lights out, pit-lane starters null after"); "planning's point values are the refined next values; the race's live" (A5); "startOf seeds exactly REFINED_AS_OF's outputs (guarded view)"; "rewind: same starting point" (Review focus 2); "a snapshot-sized starting point: prepare ≤ 20 ms; the strategy input's structured clone ≤ 5 ms and ≤ 4 MB" (A13, B11); "startOf: tyre-model's and track-wetness's as-of outputs known on a view with declared profiles" (B3); "planning offers a compound the qualifying never ran" (B19); port every forecast-field test of a deleted config key to the model value it reads; port `test/sc-call/` to `withDeclaredProfiles` (behaviour, not numbers). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task W: `track-wetness` off `lapModelParams` (worker; after B; `PITWALL_WORKER_UNIT=track-wetness`)

**What changes:** `slickScaleFrom` takes the wet values from `wetParamsOf` and the slick compounds' dry offsets against medium from the race model's point values (`baseMs · (freshOffset_k − freshOffset_medium)` through `lapValuesFrom`, C43: the simulator's offsets); `asof.ts:293` (the live path) stops calling `lapModelParams`, its offsets from the refined outputs in its as-of view (declared in its `reads`, B3); `sourceReference` (`dry-reference.ts:133`, calibration, Plan 3b) gets its own `SlickScale` from `wetParamsOf` and `priorOffsets` (moved here from `lap-model-params.ts`) (B12).

- [ ] **Test phase:** "an inter lap at a planted w reads w" (A4); "a soft lap's offset is the model's soft − medium"; port the existing slick-scale tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task E: the strategy DP on point values (worker; after C's test commit and D's merge; scope `packages/analysis/src/strategy-dp/`, `packages/analysis/src/shared/strategy-input/dp-input.ts`; tests `packages/analysis/test/strategy-dp/`)

**Interfaces:** `DpInput` carries the point `RaceModel` in place of `lap`, `paceMs`, `tyre.*`, `pitLossMs`, `fuelBurnKgPerLap` (A12 a); `lapTable` = `lapFormulaMs` (ε at 0; math §12: the DP uses point values) and `stopLapsMs` with `meanStationaryMs`; `stintLimit` from `lapsToLimitFrom` (R90, B8); the traffic rejoin cost (`dp-input.ts:87`) from `rejoinLossMs` (B14). Neutralised rows (`strategy-dp/state.ts:164-186`, review N7): the SC row `neutralisedLapMs` in the queue (`inQueue: true`), the VSC row `T · vscPaceFactor`; wear and burn on those laps × the model's `scFactor` / `vscFactor`; an SC or VSC stop's base laps are these rows, through `stopLapsMs`.

- [ ] **Test phase:** "a DP lap = lapFormulaMs on the point model"; "a stop = stopLapsMs with the mean stationary for the car's role"; "the stint limit binds on the worst corner; a later set of the same compound the same"; "the DP's fuel follows the model's burn"; "an SC row is the queued neutralised lap, its wear × scFactor"; port the DP's plan tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task F: the stop-cost readers (worker; after B; scope `packages/analysis/src/{pit-loss,pit-losses,rejoin,crossover,strategy-overview}/`, their features, the topic file `packages/contracts/src/topics/pitLosses.track.ts`; tests beside and, ported to `withDeclaredProfiles` (behaviour, not numbers), `packages/analysis/test/{rejoin-ghost,circle}/` and the forecast-score experiments' rejoin tests (review N2))

**What changes:** every reader of `PitLosses.conditions[c].lossMs` reads `stop-cost` (C43). Rejoin (position at pit exit, review A15): `lossMs = rejoinLossMs(stop)` (lane + mean stationary) for the car's role and condition (no remainder; `stopCostOfLoss` and the human saving go); crossover's payback and strategy-overview's `lossMs`: the whole stop (`stopLapsMs` against the green laps). `lossSource` = the new `EstimateSource` `profile` variant (the lane value's resolution, the share this race's stops moved it). `rejoin-ghost`, `circle`, `sc-call` follow through rejoin's output. `pit-loss` keeps its observations (`stops[]`, `stationaryMedianMs`, `sessionStops`) and loses `conditions[c].lossMs`, the blends, `priorWeightStops` and its `definePriors` registration. `pitLosses.track` publishes per condition `{ laneMs, inLapShare, stationaryMeanMs }` for the player car's driver role (B17) and the observed stops.

- [ ] **Test phase:** "rejoin's loss for a human and an AI car differs by their stop mixtures' means"; "rejoin's loss holds no remainder; crossover's payback the whole stop"; "lossSource names the lane value's resolution"; "pitLosses.track per condition"; delete the blend's tests, port the observation tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task G: `tyre-model` on the profiles (worker; after B; `PITWALL_WORKER_UNIT=tyre-model`, plus `packages/analysis/src/tyre-pace/entries.ts`, `packages/analysis/src/shared/entries/neutral.ts`, `packages/analysis/src/degradation/calculator.ts` (line 62's read), `apps/bridge/src/profiles/migrate/`; test phase also `packages/analysis/test/{tyre-life,pit-window,rival-stops,degradation,alarms,driver-noise,per-lap-rate}/`, ported to `withDeclaredProfiles` (behaviour, not numbers; review N2))

**What changes:** per corner `wearRateFrom(...).ratePct × cornerShareOf(...)[corner]` (R90: observed on the fitted set, a compound's later sets inherit, else 1); `usableLifeOf` and `cornerShareOf` from Task B (owners guard rows, P1); `lossMsPerPct` = the loss curve's slope at the wear now; `freshOffsetMs` = `baseMs · freshOffset`; `nuMsPerLap` = `lossMsPerPct × ratePct`; `lapsToLimit` and `fittedLapsToLimit` from `lapsToLimitFrom` (B8); `tyre-model`'s `reads` declare the refined outputs (B3). Deleted: `profileK`, `humanWearFactor`, `aiWearFactor`, the 3-lap / 5 % switch; what the old drivers store reads (`TYRE_MODEL_PROFILES`) stays until Plan 3b. `tyre-pace.lossPerPct` retired: entries, its neutral row, a migration entry in `apps/bridge/src/profiles/migrate/` (dropped on load, dated `.bak`).

- [ ] **Test phase:** "a corner's rate = mean rate × its share; shares 1 before any wear"; "a later set of the fitted compound inherits its shares"; "laps to the limit on the worst corner"; "an AI and a human car on one compound get their roles' factors"; "lossMsPerPct = the curve's slope at the wear now"; "a profile file holding tyre-pace.lossPerPct loads without it, a .bak kept"; budget: `tyre-model` per frame on a snapshot-sized view within the feed pipeline's frame budget (A13). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task H: interaction, noise and hazard readers (worker; after B; scope `packages/analysis/src/{race-interaction,battle,driver-noise,race-hazard}/`, their features; tests beside)

- `battle`'s pass chance from `passCurveFromProfiles` (the simulator's curve); `race-interaction` loses `shrinkEpisodes`, its prior path (`asof.ts:30-41, 68-71`, `priors.ts`, the `definePriors` registration) and `bands[].curve`'s prior source; its DRS and gap parameters stay (R92).
- `driver-noise`: `forecast-field` no longer reads `sigmaMs`, `rho`, the mistake and big-event fields or retirement; the fields stay in its output while `DRIVER_NOISE_PROFILES` (old drivers store) reads them, until Plan 3b (review A20); the 8-lap shrink stays with them.
- `race-hazard`'s calculator publishes `raceHazardFromProfiles`; `raceHazardAsOf` goes.

- [ ] **Test phase:** "battle's pass chance equals the simulator's curve for the pair"; "the hazard's rates are the refined rates over the file's shape" (port); the deleted paths' tests deleted, the rest ported. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task T: replays without a snapshot sidecar, and the bridge tests that assert forecasts (worker; merge group {C, D, T} (B2, N1); scope `apps/bridge/src/pipeline/`, `test-support/`, the bridge tests named below)

**What changes:** a recording without a snapshot sidecar enters an empty snapshot at the record where its slots become known (R92; C62a, C62c), so `view.profiles` holds declared defaults and the start association; the committed fixture segments therefore forecast. The tests of `apps/bridge/test/features/{strategy,sc-call}`, `apps/bridge/test/planning/*`, `apps/bridge/test/cli/{strategy*,score*}` that assert forecast numbers are ported to the declared-default model (review A14), in this task's test phase. The feed-pipeline budget (`apps/bridge/test/pipeline/feed-pipeline.budget.test.ts`) runs with a snapshot-sized run snapshot and the refined calculators bound, as C49 now keeps them running (B11). The replay on declared defaults already exists (`feed-pipeline.ts:219-222`, `process-recording.ts:62`, `serve.ts:579`): T's own test pins it and may pass in its test phase; T is mostly ports. A feed-pipeline budget miss whose cause lies in `shared/refine` becomes a supervisor-briefed fix task (review N12).

- [ ] **Test phase:** `no-snapshot.test.ts` ("a fixture segment without a snapshot sidecar: strategy, SC card and plan board publish forecasts"; "the empty snapshot enters at the slots' record, the same in two replays (C38)"); the ports. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task U: the stop-cost displays (display worker; after F's test commit; `PITWALL_WORKER_UNIT` in turn `pit-loss-table`, `gap-chart`, `crossover-chart`, `crossing-order`)

`pit-loss-table` renders `PitLossesTrack` (per condition lane, share, mean stationary; observed stops); `gap-chart`, `crossover-chart`, `crossing-order` word the new `profile` loss source in their `text.ts` (C65, C68).

- [ ] **Test phase:** each display's rows/text tests ("unknown as '—'"; "a learned and a declared lane loss worded apart"); the first gallery cases updated. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task S: `pitwall score` on the profiles, in two parts (worker; **S1** after Q, merges before or with the group {C, D, T}; **S2** after the group; scope `packages/analysis/src/forecast-score/`, `apps/bridge/src/cli/commands/score.ts`, `apps/bridge/src/features/forecast-score/`; tests beside)

**S1** (user B1 a; reviews N1, N3, N4): `ScoreInput` carries what an as-of view needs to rebuild the model: every list and span machine in `refinedAsOfReads` (today's `prepareScore` empties `weather`, `grid`, `penalties`, `clock` and keeps five machines, `job.ts:69, 93`), the run snapshots and basis with the decisions that name them, so each case frame reads the basis, association and snapshot named at it (C62, C62a, C62c, C76), and `fixed` (P1's `session`, `equalCars`; sets as of each frame from the projection's tyre records where the job has no `setsNow`); the job's `reads` declare them (C41). The job computes `ROUND_AS_OF`'s outputs once per input per snapshot-and-basis pair and seeds them; each case frame runs the rest of `REFINED_AS_OF` and `FORECAST_UNITS` through `runAsOf`, so nothing is captured across frames (C39, C51). `test/forecast-score/*` ported to `withDeclaredProfiles`.

**S2:** `ScoreInput` drops `priors` and `drivers` from the forecast's path; `predictiveRaces`; the CLI flags. `--profiles`, `--defaults`, `--leave-out-learn` then change the scores. With `predictiveRaces` > 0 each forecast case runs that many drawn scenarios (`scenarioModel`) and sets `ScoreCase.predictive`; a case whose draws are unknown is counted in a `drawnUnknown` row (A24).

- [ ] **Test phases** (S1: the as-of rebuild, the per-frame decisions, the budget, the ports; S2: the rest): "a case frame after a basis-chosen decision reads the new basis"; "--profiles with planted driver-pace values changes the lap-time scores; the same planted values twice give the same report" (B15); "a case's model = raceModelOf on the refined values as of its frame"; "predictiveRaces 20: coverage rows; 0: none"; "the report is the same twice"; budget (S1): the existing per-run target, 1.5 s at lap 70 (`forecast-score.budget.test.ts:15`), with a snapshot-sized input; its miss after rounds-once stops the run for the user ("How this plan runs" 7). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task Y: remove the old fields (supervisor; after C–H, S1, S2, T, W)

- [ ] Domain: `StartingPoint` loses `paceMs`, `paceSdMs`, `sigmaMs`, `rho`, `mistakeRate`, `mistakeMedianMs`, `mistakeSigmaLog`, `bigEventRate`, `retireRate`, `tyre.degMsPerLap`, `tyre.degSdMs`, `track.pitLossMs`, `fuelBurnKgPerLap`, `lapModel`; `LapModelParams`, `LapInput` go; `PitLosses.conditions[].lossMs` goes. `CarNoise`'s fields stay (Plan 3b, A20). From D (review N1): the forecast-field config keys D lists, `lap-model-params.ts`, `weekend-pace` with its feature and their tests. Every requested change from the reports applied.
- [ ] Minor change (C82): typecheck, lint, depcruise, related tests; commit `refactor(domain): the old forecast fields gone (simulator switch)` (notes the rules-version rebuild if any).

## Task Z: gates, review, handoff (supervisor)

- [ ] `pnpm gen`; `pnpm check` (`--maxWorkers=3`) on `race-model/switch`; read `Errors` and `Tests`. Known load timeouts (planning tests) rerun alone; never raise a timeout.
- [ ] `pnpm test:budget`.
- [ ] Task U's screenshots (one per display, first gallery case) to the user.
- [ ] C89 review of `main...race-model/switch` by one read-only agent; findings fixed in one batch (two phases), re-review once.
- [ ] **No merge to main** (A21): push `race-model/switch`; progress page; memory; write `docs/superpowers/plans/<date>-race-model-euler-run-handoff.md` (on main, docs only): the branch head; what the one Euler run scores (`pitwall score --leave-out-learn`, `predictiveRaces` > 0, on every stored race; design §16's target and baseline); the rules-version rebuild; old recordings forecast on declared defaults (R92); an AI driver first seen after the last learning run reads `β_guess` until the next run (B9); the branch runs only on copies until it merges (B18); the merge to main after the run confirms; Plan 3b's list. Tell the user.

---

## Deferred: incremental calculators (user, 2026-12-11)

Task I (added during the run) delivered `runAsOfSeries` and the `liveFrom` units' as-of folds; the refined calculators stay quick (I Q1 a): measured, their statistic costs ≤ 0.6 ms at lap 70, the cost is `refined:pit-stop.driver-stop-odds`' fit, which Task O speeds up. Some calculators may be converted to `IncrementalCalculator`s later, when a cost that grows with the race shows up; that needs per-seat statistics (C31.2) and a rule for the cross-car statistics' open pieces.

## Order and parallelism (max 4 workers)

1. P0 (main), P1 with `withDeclaredProfiles` and the guard rows (branch).
2. **Wave 1:** A, Q, R in parallel.
3. **Wave 2** (after A and Q merge): B.
4. **Wave 3** (after B merges): the merge group {C, D, T} (test phases side by side, implements merge together after one `vitest related` run; S1, after Q, merges before or with it), F, G, W; then E (after the group), H, U (after F's test commit), S2 (after the group); four workers at once at most.
5. Y after C–H, S1, S2, T, W merge; Z.

Merge conflicts in `packages/analysis/src/index.ts` (exports) and `apps/bridge/src/cli/serve.ts` are the supervisor's.

## Review 1 resolution

| Finding | Where it is resolved |
|---|---|
| A1 out-lap counted twice | B `stopLapsMs` (one owner; closure, simulator, DP call it); C, E tests |
| A2 draws out of range | user (a); P0 R93; A `scale` on draws |
| A3 wet values | user (a); R92 wet reading; A `wetParamsOf`, `lapFormulaMs` wet term |
| A4 track-wetness | Task W |
| A5 planning live vs next | A `pointValuesOf(…, target)`; D test |
| A6 score as of each case | S captures plain values per case |
| A7 worker cannot rebuild the source | P1 `PointValues`; A `modelValuesOf`, `drawnModelValues` over plain data |
| A8 one unknown blanks the model | global constraint; P1 `LapValues \| null`; B test |
| A9 grid gap twice, no slots pre-start | R92 grid start at gap 0; A `gridSlotsOf` with `gridOf`; C, D tests |
| A10 population fills a role | Review focus 1 and B test: a new AI driver's own profile |
| A11 β confounded with car pace | P0 R89 within teams, before car-pace; R's test; no bridge change |
| A12 two burns | user (a); E, Y |
| A13 performance unmeasured | one drawn model per scenario (C); snapshot-sized budgets in B, C, D, G, S |
| A14 bridge tests and old recordings | R92 empty snapshot; Task T |
| A15 rejoin's loss and source | F (no remainder; `profile` source); P1 `EstimateSource`; U |
| A16 owners guard | P1 rows; owner functions named |
| A17 scopes and interfaces | D without `dp-input.ts`; W owns track-wetness; A owns `chainedInput`'s as-of form; `startOf` seeds `REFINED_AS_OF`'s outputs only (N3); race-interaction kept in `FORECAST_UNITS` |
| A18 cars without a span | A `rolesOf` through `isHumanDriver` |
| A19 future sets' shares | user (b); P1 `cornerShare` per compound; C, E, G tests |
| A20 CarNoise and the rules version | H keeps the fields until 3b; constraint on rebuild notes |
| A21 merge before Euler | Z: branch stays off main |
| A22 Q2, Q3 unrecorded | P0 |
| A23 drawn mean test | C test restricted to additive terms |
| A24 silent fallback | P1 `ForecastResult.drawn`; C `scenarioModel`; S `drawnUnknown` row |

## Review 2 resolution

| Finding | Where it is resolved |
|---|---|
| B1 score cannot see per-case values | user (a); Task Q (as-of refined and round calculators); S rebuilds each case in its worker |
| B2 tests no task may port | P1 `withDeclaredProfiles`; C and D test scopes name the analysis tests; D and T merge together |
| B3 as-of units without refined outputs | Q's `REFINED_AS_OF` in `FORECAST_UNITS`; `startOf` seeds them; G, W, H declare the reads |
| B4 SC stops | B `stopLapsMs` over caller-given base laps; C "a stop under SC or VSC"; B test |
| B5 R93's formula and tail | user (a); P0 R93 (moment-matched log-normal, logit shares, ranges from 0); A tests |
| B6 no slots before lights out | R92; A `gridSlotsOf(view, grid)`; D |
| B7 inter/wet read deferred values | R92 (medium's values + wet params; deferred refs neither read nor drawn); A, B tests |
| B8 two owners of the stint limit | P1 `limitPct`; B `lapsToLimitFrom`; C, E, G read it |
| B9 R's test scope; never-learned AI drivers | R's scope names the R60 tests; user (a), Z handoff |
| B10 order | `usableLifeOf`, `cornerShareOf` in B; W after B; S after T |
| B11 always-on refined performance | T's feed-pipeline budget with a snapshot; D's absolute clone budget; Q's budget |
| B12 W's calibration path | W: `sourceReference`'s own scale, `priorOffsets` moved |
| B13 sc-call hides outputs | H |
| B14 DP traffic rejoin cost | B `rejoinLossMs`; E |
| B15 S's test | S plants values through `--profiles` |
| B16 order on neutralised laps | C |
| B17 pit-loss table's stationary role | F: the player car's role |
| B18 branch on the user's data dir | R92; Z handoff |
| B19 planning never offers hards | R92; D |
| A1, A2, A3, A4, A9, A11, A13, A14 (partly in review 2) | B4; B5; B7; B12 + W after B; B6; B9; B11 + C's scope; B2 |

## Review 3 resolution

| Finding | Where it is resolved |
|---|---|
| N1 C, D, S, sc-call cannot merge alone | merge group {C, D, T}; S split, S1 first; sc-call's prepare and tests in D; deletions moved to Y |
| N2 G's and F's downstream tests | G's and F's test scopes |
| N3 Q's rebuild incomplete | P1 `AsOfFixed.session`, `equalCars`, `runAsOf` reuse; Q's `liveFrom` units and live reads; S1's input and per-frame decisions |
| N4 score cost, unmeasurable budgets | S1 rounds once; Q's budget against the live pass; S1 keeps 1.5 s per run; a miss stops for the user |
| N5 R93 not moment-matched, levels | P0 R93 rewritten |
| N6 inter and wet wear | R92: deferred values as declared-default points, not drawn |
| N7 DP neutralised rows | E |
| N8 planning's added roles | R92; D's scope `apps/bridge/src/planning/` |
| N9 `PitLosses` type | P1; Y |
| N10 rivals' limits in drawn races | C |
| N11 mean-test tolerance | A: 4 standard errors |
| N12 T mostly ports; refine budget owner | T |
