# The simulator switch (race model, run5 sequence step 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this project every task runs in two phases (C82) by hook-guarded `claude -p` workers; "How this plan runs" below replaces the generic sub-skill's dispatch.

Revision 2 (2026-12-11): applies plan review 1 (`.superpowers/sdd/2026-11-22-race-model/reviews/SW-plan-review-1.md`, A1–A24) and the user's answers to it; resolution table at the end.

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
7. **Stop for the user only at:** a contract gap (C0), a failed review not fixable within the contract, a test level that cannot pass, Task U's screenshots. Everything else is ruled by the supervisor and logged (`Ruling:` lines in `progress.md`).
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

**Readings the supervisor makes (R92 in P0; the C89 review checks them):**

- **Wet laps:** the lap formula's wet term is `offset_type + slope_type · w` on an inter or wet set and `1 · w` on a slick (zero point `slick-wet-1`), with the inter and wet offsets and slopes from one owner, `wetParamsOf(view)` (`shared/forecast-field/wet-params.ts`, today's config keys `interOffsetMs`, `wetOffsetMs`, `interMsPerWetnessMs`, `wetMsPerWetnessMs`); `wet-pace`'s and the inter/wet tyre profiles' values are not read until their estimators exist. `coldTyreWetFactor` goes (warm-up is `tyre-warmup`'s).
- **A big event's size** is drawn at `incident-rates.bigMistakeSize` with no spread: no entry declares its log spread (Plan 2 ruling Q1 a).
- **The double stack** costs `doubleStackWaitMs` (`pit-stop.releaseGapMs`), replacing `DOUBLE_STACK_MS`; `HUMAN_STOP_SAVING_MS` goes (R87's mixture by driver role holds it).
- **Planning** reads the next session's values everywhere (`target: 'next'`): the point values from the refined outputs' `next`, the draw's levels `'next'` (review A5).
- **A recording without a snapshot sidecar** (every recording before Plan 2's M5, every committed fixture segment) replays with an empty snapshot entered at the record where its slots become known: every key its declared default (C62a: "key declared by code, missing from snapshot → its declared default"); the start association from its slots (C62c). Deterministic (C38); Plan 3b decodes old sidecars where keys match (design §14).
- **The grid start** places every car at gap 0 in grid order; the slot acts only through lap 1's start term (review A9).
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

- [ ] `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md`: rows **R89** (`driver-pace.ratingGuess` learned: population value, kind 3, AI stage, from **within-team** differences, so car pace never enters it: per round and team, the teammates' push-pace difference against their rating difference; chain order before `car-pace`, so `car-pace` and `driver-pace.offset`'s parent read the same learned β; parent the research `β_guess`; supersedes R60's "never learned"; R85's file-layer pattern for the ratings file), **R90** (Q6 a, A19 b), **R91** (Q7 a), **R92** (the readings above), **R93** (A2 a: the draw's scale per entry unit: `factor`, `perLap` rates and every entry whose range lies in (0, ∞) on the log scale, the rest on the linear; the spread converted by the delta method at the learned value); a line that the switch's scope is Q1 b and the rest of Plan 3 is Plan 3b; the confirmations Q2 and Q3 (review A22).
- [ ] Entry keys: remove the "not yet confirmed" marks of Q2's spreads; `driver-pace.ratingGuess`'s estimator `driver-pace.rating-guess`; `tyre-pace.lossPerPct` under "Retired".
- [ ] Math: §2.1 (the wet term as R92; the scatter as R91), §2.2 (corner shares, R90), §2.7 (centred imperfection), §5.2 (β learned within teams, R89), §12 (R93's scales; the race model built from the draw by the same builders; one drawn model per scenario).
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
export type ModelContext = { usableLifeLaps: Record<NoiseCompound, number | null>; hazardFile: TrackHazard | null; lapsTotal: number; passCurve: Omit<PassCurve, 'level'>; cornerShare: Record<NoiseCompound, Corners<number>>[]; slots: (number | null)[]; difficulty: number | null; stretchEndFraction: number; wet: WetParams };
```

  `StartingPoint` gains `model: RaceModel`, `points: PointValues`, `roles: ModelRoles`, `context: ModelContext` (`profileDraws` as Plan 2 C7 declared it); `LapState` gains `wetnessMs?: number` and `tyreType?: TyreType`. `EstimateSource` gains `{ kind: 'profile'; value: ValueSource['kind']; sessionShare: number; parts: string }` (the stop cost's source: the lane value's resolution, and how much this race moved it; review A15). `ForecastResult` gains `drawn: boolean` (review A24).
- [ ] **Config declarations:** `forecast-score`'s `predictiveRaces` (measuring knob, C47; default 0).
- [ ] **Owners guard rows** (review A16): `usableLifeLaps` owner `tyre-model` (it exports `usableLifeOf(view, car, compound)`; `forecast-field` fills the context through it); `MIXTURE_MEAN` owner `stop-cost` (`meanStationaryMs`, `drawStationaryMs`); `TYPE_TERM` row removed (its owner's code goes in Task C); `wetParamsOf` owner `shared/forecast-field/wet-params.ts`; `cornerShareOf` owner `tyre-model`.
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
export function chainedInput(view: DeepReadonly<AsOfView>, estimators: readonly Estimator<unknown>[], target?: 'live' | 'next'): Known<ChainedInput>; // the setting from view.fixed
// ChainedValue and LevelDraw gain `scale: 'log' | 'linear'`; drawRace draws a log-scale value as exp(log v̂ + Σ s·δ + σ_own/v̂ · z)

// neutralised.ts: one owner of the grid slot (C43).
export function gridSlotsOf(view: DeepReadonly<AsOfView>): Map<CarId, number | null>; // grid facts after lights out (pit-lane starter null), before it gridOf(view)'s order
```

- [ ] **Test phase:** "wet term: an inter lap at w = 2000 with slope 0.5 and offset 3500 is 4500 ms over dry; a slick's 2000"; "absent wetnessMs: every existing lapFormulaMs case unchanged"; "pointValuesOf reads `<key>#<rl>` at the setting, else the pooled key; target 'next' reads next"; "a refined output unknown → its refs unknown (C3)"; "drawnModelValues: a drawn ref replaces the point, every other reads the point"; "rolesOf: an unassigned human names driver:defaults; a car without an open span is human or AI by isHumanDriver"; "a log-scale value's draws are never ≤ 0 and their log has the delta-method spread (5 %, 20 000 draws)"; "an additive value's draws unchanged (the existing draw tests)"; "chainedInput on an AsOfView equals the EngineView one at the same frame"; "gridSlotsOf before lights out = the grid order, after = the grid facts; the closure's start windows unchanged". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task R: `driver-pace.ratingGuess` learned (worker; any time after P1; `PITWALL_WORKER_UNIT=driver-pace`, plus `packages/analysis/src/car-pace/estimators.ts` for the chain-order read)

**Interfaces:** estimator `driver-pace.rating-guess` (population `driver:ai-population`, AI stage, kind 3), chain order before `car-pace`; `car-pace` (math §5.2: `C_c` = the team's AI laps minus its drivers' rating terms) and `driver-pace.offset`'s AI parent (`rating`) read the learned value through their estimators' reads; no bridge change (review A11: R85's fill gives every AI profile its value).

- [ ] **Test phase** (`packages/analysis/test/driver-pace/rating-guess.test.ts`, the generic estimator properties through `checkEstimator`): "recovers a planted β from 10 simulated teams whose car pace correlates with their drivers' ratings (r 0.8), within its spread"; "with no AI data its estimate = its parent ± spread (C86)"; "from neutral it recovers the planted β"; "car-pace and driver-pace.offset read the learned β". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. Report: `pnpm pitwall profiles check driver-pace.rating-guess` plain and `--from-neutral` on the check data (`.superpowers/sdd/2026-11-22-race-model/check-data`), learned vs research expected.

## Task B: the builders over a source, `raceModelOf`, one stop's laps (worker; after A; scope the `from-profiles.ts` files of `lap-model`, `tyre-model`, `driver-noise`, `race-interaction`, `race-hazard`; `packages/analysis/src/stop-cost/`; new `packages/analysis/src/fuel/from-profiles.ts`, `packages/analysis/src/race-start/from-profiles.ts`, `packages/analysis/src/race-hazard/neutralised.ts`, `packages/analysis/src/shared/race-model/`; `packages/analysis/src/shared/closure/index.ts` (the out-lap call); tests beside each)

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

// stop-cost: the one owner of a stop's laps (review A1): the in-lap and the out-lap with the stop's parts; the out-lap's
// formula without warm-up and fresh offset (they are in remainderMs), as the closure does today (closure/index.ts:384).
export function stopLapsMs(c: StopCost, lap: LapValues, inLap: LapState, outLap: LapState, newSet: SetValues, stationaryMs: Ms, waitMs: Ms, stretchEndFraction: number, start?: RaceStartValues, wet?: WetParams): { inLapMs: Ms; outLapMs: Ms };
export function meanStationaryMs(m: StopTimeMixture): Ms;
export function drawStationaryMs(m: StopTimeMixture, u: number, z: number): Ms;   // level by u, jitter z · jitterMs

// shared/race-model/index.ts: the one builder (C43), point and drawn alike; per car and compound availability (A8).
export function raceModelOf(m: ModelValues, roles: ModelRoles, ctx: ModelContext): Known<RaceModel>;
```

- [ ] **Test phase** (fixture refined outputs, hand-built `PointValues`, C84): "each view wrapper equals its xFrom on the view's point values" (one generic test over the pairs); "raceModelOf: a 20-car field; a compound without a tyre role → null for it, the rest built; a car without a running role → null"; Review focus 1 ("a person never associated reads driver defaults; a new AI driver its own never-learned profile; both simulated"); "a drawn T moves every car's baseMs and the neutralised baseMs alike"; "imperfection meanMs = the family's mean (numeric integral, 1e-6)"; "a human and an AI role get their own level probabilities"; "stopLapsMs: the out-lap holds warm-up and fresh offset once" (A1); "the closure's stop windows unchanged after it calls stopLapsMs"; budget `race-model.budget.test.ts`: `raceModelOf` on a snapshot-sized point set for 20 cars × 5 compounds ≤ 0.5 ms (`pnpm test:budget`). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task C: the race simulator on the race model (worker; after B; scope `packages/analysis/src/race-forecast/`, `packages/analysis/src/race-monte-carlo/`, `packages/analysis/src/lap-model/index.ts`; tests `packages/analysis/test/{race-forecast,race-monte-carlo}/`, and `packages/analysis/test/shared/chained-draw/field.test.ts` (deleted))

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
- Wear: `ratePct × (sc ? scFactor : vsc ? vscFactor : 1)` added to the mean; the set's limit when `max over corners (mean × cornerShare[compound])` reaches `limitPct` (R90).
- Burn: `kgPerLap × (sc ? scFactor : vsc ? vscFactor : 1)` (A12 a).
- Interaction: the hold (`index.ts:188`) and passes from lap 3 of a grid start (run5 §2.1); a pass's level `−passDifficulty + racecraft(follower)` with `context.passCurve`.
- Hazard: `drawNeutralisations` reads the scenario model's `hazard`.

- [ ] **Test phase:** `start-laps.test.ts` ("lap-1 end gaps = gridSlopeMs per slot from gap 0", "a pit-lane starter lap1Ms only", "no hold on laps 1–2, hold from lap 3"); `neutralised-field.test.ts` ("the leader at T·scPaceFactor", "a car a lap behind closes over several laps at the delta pace", "VSC: every car T·vscPaceFactor", "no imperfection on a neutralised lap"); `stops.test.ts` ("stationary times on the three levels ± jitter in the role's proportions, 10 000 stops, 2 %", "a double stack adds the release-gap wait", "an SC stop uses the SC lane loss", "the out-lap holds warm-up once"); `scatter.test.ts` ("mean green lap over 10 000 = the formula, 0.5 %", "no lap below formula − meanMs"); `wear-limit.test.ts` ("a set with fl share 1.2 ends when its mean reaches limit / 1.2; a future set of that compound the same"); `wet-laps.test.ts` (Review focus 5's lap side: "an inter lap at w carries offset + slope·w"); `drawn-race.test.ts` ("same seed and scenario: same model, for every candidate policy", "another scenario: another model", "the drawn baseMs and offsets average to the point values within 2 se (additive terms only, A23)", "unknown profileDraws: drawn false"); budget: the existing `race-forecast`, `race-monte-carlo` and `strategy` job budgets run with a snapshot-sized `StartingPoint` (A13) and hold their numbers (no raise; slowness is fixed). Delete Plan 2 C7's `field.test.ts` (it pins the deleted path's hash). FAIL; commit.
- [ ] **Implement phase:** PASS; delete `lapTimeMs`, `coldMs`, `typeTermMs`, `stopCostOfLoss`, `stopCostOf`, `stopCostMs`, `inLapCostMs`, `DOUBLE_STACK_MS`, `HUMAN_STOP_SAVING_MS`, `BIG_EVENT_MIN/MAX_MS` where no reader is left (readers in E and F move in their tasks; any still read go in Task Y); commit.

## Task D: the starting point, the strategy input, planning (worker; after B; scope `packages/analysis/src/shared/forecast-field/`, `packages/analysis/src/shared/strategy-input/` **except** `dp-input.ts`, `packages/analysis/src/weekend-pace/` and `apps/bridge/src/features/weekend-pace/` (deleted); tests `packages/analysis/test/shared/{forecast-field,strategy-input}/`)

**What changes:** `buildStartingPoint` and `buildGridStart` fill `points` (`pointValuesOf(view, roles, target)`), `model` (`raceModelOf(modelValuesOf(points), roles, context)`), `roles`, `context` (usable lives through `tyre-model`'s `usableLifeOf`, from any of the car's sets, used ones included; corner shares through `tyre-model`'s `cornerShareOf` per compound (A19 b); slots from `gridSlotsOf`; `wetParamsOf`) and `profileDraws` (`chainedInput(view, MODEL_ESTIMATORS, target)`); `target` `'live'` in a race, `'next'` in planning; the grid start places every car at gap 0 (R92). `FORECAST_UNITS` keeps the observation units (gaps, track-wetness, tyre-model's sets and fitted compound, tyre-life, rival-stops, race-interaction for DRS and `minGapMs`) plus `modelReads`; `startOf` (`strategy-input/input.ts:65-74`) copies only `modelReads`' outputs (C41). `planningInputFrom` uses `raceHazardFromProfiles` and `'next'`. `forecast-field/config.ts` loses `coldTyreLap1Ms`, `coldTyreLap2Ms`, `coldTyreWetFactor`, `scPaceFactor`, `scWearFactor`, `scFuelFactor`, `vscPaceFactor`, `vscWearFactor`, `vscFuelFactor`, `gridGapMsPerPlace`, the dry compound offsets used by the forecast (the calibration source path keeps its own until Plan 3b); it keeps the wet keys `wetParamsOf` reads. `lap-model-params.ts` is deleted once Task W has moved `track-wetness` off it. `weekend-pace` is deleted with its feature.

- [ ] **Test phase:** "the starting point's model equals raceModelOf on its points"; `grid-start.test.ts` ("every car at gap 0 in grid order; slots from the grid order before lights out, pit-lane starters null after"); "planning's point values are the refined next values; the race's live" (A5); "startOf copies only modelReads' outputs (guarded view)"; "rewind: same starting point" (Review focus 2); "a snapshot-sized starting point: prepare ≤ 20 ms, structured clone ≤ the size the test measures on main × 2" (A13); port every forecast-field test of a deleted config key to the model value it reads; delete `weekend-pace`'s and `lap-model-params`' tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task W: `track-wetness` off `lapModelParams` (worker; after A; `PITWALL_WORKER_UNIT=track-wetness`)

**What changes:** `slickScaleFrom` takes the wet values from `wetParamsOf` and the slick compounds' dry offsets against medium from the race model's point values (`baseMs · (freshOffset_k − freshOffset_medium)` through `lapValuesFrom`, C43: the simulator's offsets); `asof.ts:293` and `dry-reference.ts:133` (the live path) stop calling `lapModelParams`; `sourceReference` (calibration, Plan 3b) keeps its config offsets.

- [ ] **Test phase:** "an inter lap at a planted w reads w" (A4); "a soft lap's offset is the model's soft − medium"; port the existing slick-scale tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task E: the strategy DP on point values (worker; after C's test commit and D's merge; scope `packages/analysis/src/strategy-dp/`, `packages/analysis/src/shared/strategy-input/dp-input.ts`; tests `packages/analysis/test/strategy-dp/`)

**Interfaces:** `DpInput` carries the point `RaceModel` in place of `lap`, `paceMs`, `tyre.*`, `pitLossMs`, `fuelBurnKgPerLap` (A12 a); `lapTable` = `lapFormulaMs` (ε at 0; math §12: the DP uses point values) and `stopLapsMs` with `meanStationaryMs`; `stintLimit` on the worst corner of the compound's shares (R90).

- [ ] **Test phase:** "a DP lap = lapFormulaMs on the point model"; "a stop = stopLapsMs with the mean stationary for the car's role"; "the stint limit binds on the worst corner; a later set of the same compound the same"; "the DP's fuel follows the model's burn"; port the DP's plan tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task F: the stop-cost readers (worker; after B; scope `packages/analysis/src/{pit-loss,pit-losses,rejoin,crossover,strategy-overview}/`, their features, the topic file `packages/contracts/src/topics/pitLosses.track.ts`; tests beside)

**What changes:** every reader of `PitLosses.conditions[c].lossMs` reads `stop-cost` (C43). Rejoin (position at pit exit, review A15): `lossMs = inLapLaneMs + outLapLaneMs + meanStationaryMs` for the car's role and condition (no remainder; `stopCostOfLoss` and the human saving go); crossover's payback and strategy-overview's `lossMs`: the whole stop (`stopLapsMs` against the green laps). `lossSource` = the new `EstimateSource` `profile` variant (the lane value's resolution, the share this race's stops moved it). `rejoin-ghost`, `circle`, `sc-call` follow through rejoin's output. `pit-loss` keeps its observations (`stops[]`, `stationaryMedianMs`, `sessionStops`) and loses `conditions[c].lossMs`, the blends, `priorWeightStops` and its `definePriors` registration. `pitLosses.track` publishes per condition `{ laneMs, inLapShare, stationaryMeanMs }` and the observed stops.

- [ ] **Test phase:** "rejoin's loss for a human and an AI car differs by their stop mixtures' means"; "rejoin's loss holds no remainder; crossover's payback the whole stop"; "lossSource names the lane value's resolution"; "pitLosses.track per condition"; delete the blend's tests, port the observation tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task G: `tyre-model` on the profiles (worker; after B; `PITWALL_WORKER_UNIT=tyre-model`, plus `packages/analysis/src/tyre-pace/entries.ts`, `packages/analysis/src/shared/entries/neutral.ts`, `packages/analysis/src/degradation/calculator.ts` (line 62's read), `apps/bridge/src/profiles/migrate/`)

**What changes:** per corner `wearRateFrom(...).ratePct × cornerShareOf(...)[corner]` (R90: observed on the fitted set, a compound's later sets inherit, else 1); `usableLifeOf` and `cornerShareOf` exported (owners guard rows, P1); `lossMsPerPct` = the loss curve's slope at the wear now; `freshOffsetMs` = `baseMs · freshOffset`; `nuMsPerLap` = `lossMsPerPct × ratePct`; `lapsToLimit` and `fittedLapsToLimit` from these on the worst corner. Deleted: `profileK`, `humanWearFactor`, `aiWearFactor`, the 3-lap / 5 % switch; what the old drivers store reads (`TYRE_MODEL_PROFILES`) stays until Plan 3b. `tyre-pace.lossPerPct` retired: entries, its neutral row, a migration entry in `apps/bridge/src/profiles/migrate/` (dropped on load, dated `.bak`).

- [ ] **Test phase:** "a corner's rate = mean rate × its share; shares 1 before any wear"; "a later set of the fitted compound inherits its shares"; "laps to the limit on the worst corner"; "an AI and a human car on one compound get their roles' factors"; "lossMsPerPct = the curve's slope at the wear now"; "a profile file holding tyre-pace.lossPerPct loads without it, a .bak kept"; budget: `tyre-model` per frame on a snapshot-sized view within the feed pipeline's frame budget (A13). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task H: interaction, noise and hazard readers (worker; after B; scope `packages/analysis/src/{race-interaction,battle,driver-noise,race-hazard,sc-call}/`, their features; tests beside)

- `battle`'s pass chance from `passCurveFromProfiles` (the simulator's curve); `race-interaction` loses `shrinkEpisodes`, its prior path (`asof.ts:30-41, 68-71`, `priors.ts`, the `definePriors` registration) and `bands[].curve`'s prior source; its DRS and gap parameters stay (R92).
- `driver-noise`: `forecast-field` no longer reads `sigmaMs`, `rho`, the mistake and big-event fields or retirement; the fields stay in its output while `DRIVER_NOISE_PROFILES` (old drivers store) reads them, until Plan 3b (review A20); the 8-lap shrink stays with them.
- `race-hazard`'s calculator publishes `raceHazardFromProfiles`; `raceHazardAsOf` goes.

- [ ] **Test phase:** "battle's pass chance equals the simulator's curve for the pair"; "the hazard's rates are the refined rates over the file's shape" (port); the deleted paths' tests deleted, the rest ported. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task T: replays without a snapshot sidecar, and the bridge tests that assert forecasts (worker; after D; scope `apps/bridge/src/pipeline/`, `test-support/`, the bridge tests named below)

**What changes:** a recording without a snapshot sidecar enters an empty snapshot at the record where its slots become known (R92; C62a, C62c), so `view.profiles` holds declared defaults and the start association; the committed fixture segments therefore forecast. The tests of `apps/bridge/test/features/{strategy,sc-call}`, `apps/bridge/test/planning/*`, `apps/bridge/test/cli/{strategy*,score*}` that assert forecast numbers are ported to the declared-default model (review A14), in this task's test phase.

- [ ] **Test phase:** `no-snapshot.test.ts` ("a fixture segment without a snapshot sidecar: strategy, SC card and plan board publish forecasts"; "the empty snapshot enters at the slots' record, the same in two replays (C38)"); the ports. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task U: the stop-cost displays (display worker; after F's test commit; `PITWALL_WORKER_UNIT` in turn `pit-loss-table`, `gap-chart`, `crossover-chart`, `crossing-order`)

`pit-loss-table` renders `PitLossesTrack` (per condition lane, share, mean stationary; observed stops); `gap-chart`, `crossover-chart`, `crossing-order` word the new `profile` loss source in their `text.ts` (C65, C68).

- [ ] **Test phase:** each display's rows/text tests ("unknown as '—'"; "a learned and a declared lane loss worded apart"); the first gallery cases updated. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task S: `pitwall score` on the profiles (worker; after D; scope `packages/analysis/src/forecast-score/`, `apps/bridge/src/cli/commands/score.ts`, `apps/bridge/src/features/forecast-score/`; tests beside)

**What changes** (review A6): while the bridge or the CLI replays, the score feature captures at each case's predict frame the case's `PointValues`, `ModelRoles`, `ModelContext` and `profileDraws` (the same `pointValuesOf`, `rolesOf`, context and `chainedInput` the starting point uses, on the live view at that frame) and passes them plain in `ScoreInput`; the job builds each case's `StartingPoint` from them and the as-of observation units; `ScoreInput` drops `priors` and `drivers` from the forecast's path. `--profiles`, `--defaults`, `--leave-out-learn` then change the scores. With `predictiveRaces` > 0 each forecast case runs that many drawn scenarios (`scenarioModel`) and sets `ScoreCase.predictive`; a case whose draws are unknown is counted in a `drawnUnknown` row (A24).

- [ ] **Test phase:** "--defaults on driver-pace changes the lap-time scores, no flag does not" (fixture segment); "a case's model reads the values captured at its frame"; "predictiveRaces 20: coverage rows; 0: none"; "the report is the same twice"; budget: a case's capture ≤ 5 ms on a snapshot-sized view. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task Y: remove the old fields (supervisor; after C–H, S, T, W)

- [ ] Domain: `StartingPoint` loses `paceMs`, `paceSdMs`, `sigmaMs`, `rho`, `mistakeRate`, `mistakeMedianMs`, `mistakeSigmaLog`, `bigEventRate`, `retireRate`, `tyre.degMsPerLap`, `tyre.degSdMs`, `track.pitLossMs`, `fuelBurnKgPerLap`, `lapModel`; `LapModelParams`, `LapInput` go; `PitLosses.conditions[].lossMs` goes. `CarNoise`'s fields stay (Plan 3b, A20). Every requested change from the reports applied.
- [ ] Minor change (C82): typecheck, lint, depcruise, related tests; commit `refactor(domain): the old forecast fields gone (simulator switch)` (notes the rules-version rebuild if any).

## Task Z: gates, review, handoff (supervisor)

- [ ] `pnpm gen`; `pnpm check` (`--maxWorkers=3`) on `race-model/switch`; read `Errors` and `Tests`. Known load timeouts (planning tests) rerun alone; never raise a timeout.
- [ ] `pnpm test:budget`.
- [ ] Task U's screenshots (one per display, first gallery case) to the user.
- [ ] C89 review of `main...race-model/switch` by one read-only agent; findings fixed in one batch (two phases), re-review once.
- [ ] **No merge to main** (A21): push `race-model/switch`; progress page; memory; write `docs/superpowers/plans/<date>-race-model-euler-run-handoff.md` (on main, docs only): the branch head; what the one Euler run scores (`pitwall score --leave-out-learn`, `predictiveRaces` > 0, on every stored race; design §16's target and baseline); the rules-version rebuild; old recordings forecast on declared defaults (R92); the merge to main after the run confirms; Plan 3b's list. Tell the user.

---

## Order and parallelism (max 4 workers)

1. P0 (main), P1 (branch).
2. **Wave 1:** A, R in parallel.
3. **Wave 2** (after A merges): B, W.
4. **Wave 3** (after B merges): C, D, F, G; then E (after C's test commit and D's merge), H, U (after F's test commit), T and S (after D merges), keeping four at once.
5. Y after C–H, S, T, W merge; Z.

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
| A17 scopes and interfaces | D without `dp-input.ts`; W owns track-wetness; A owns `chainedInput`'s as-of form; `startOf` copies `modelReads` only; race-interaction kept in `FORECAST_UNITS` |
| A18 cars without a span | A `rolesOf` through `isHumanDriver` |
| A19 future sets' shares | user (b); P1 `cornerShare` per compound; C, E, G tests |
| A20 CarNoise and the rules version | H keeps the fields until 3b; constraint on rebuild notes |
| A21 merge before Euler | Z: branch stays off main |
| A22 Q2, Q3 unrecorded | P0 |
| A23 drawn mean test | C test restricted to additive terms |
| A24 silent fallback | P1 `ForecastResult.drawn`; C `scenarioModel`; S `drawnUnknown` row |
