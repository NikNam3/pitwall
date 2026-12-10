# The simulator switch (race model, run5 sequence step 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this project every task runs in two phases (C82) by hook-guarded `claude -p` workers; "How this plan runs" below replaces the generic sub-skill's dispatch.

**Goal:** every lap, stop, wear step, burn, pass, mistake and hazard the race simulator draws comes from the learned profiles (point values for the DP, the chained two-layer draw per Monte Carlo race), and every reader of a judgement the simulator replaces reads the same new owner (C43); the old judgement paths and the world facts in config go.

**Architecture:** one source abstraction, `ModelValues` (`(profile, key, setting) → value`), with two sources: the refined outputs (point) and one race's chained draw. Every Plan 2 consumer path (`*/from-profiles.ts`, `stop-cost`) is rewritten once over that source plus the session's roles, and one builder, `raceModelOf`, turns a source into the plain `RaceModel` the simulators read. `forecast-field` puts the point model, the roles, the build context and the draw's inputs into the `StartingPoint`; `race-monte-carlo` draws each race's model; `race-forecast` and `strategy-dp` read only the model. Display-side readers (rejoin, crossover, strategy-overview, the pit-loss table, the tyre-life bar, battle cards, the SC card) move to the same owners.

**Tech stack:** TypeScript with Node type stripping (no `enum`, namespaces or parameter properties; relative imports end in `.ts`), pnpm monorepo, vitest + fast-check, Svelte 5 (one display).

**Spec:** `docs/superpowers/specs/2026-12-07-race-model-run5-revision.md` §0.2 (this step), §2.1 (R82 interaction on laps 1–2), §2.2 (R83), §2.4 (R87 stop cost), §3 (R85, open item β); `docs/superpowers/specs/2026-11-22-race-model-math.md` §2.1–§2.8, §12; `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md` §11, §12, §16; Plan 2's consumer table (`docs/superpowers/plans/2026-11-22-race-model-plan-2-estimators.md`, "Wave 1: the consumers", column "what Plan 3 deletes") and Task C7; research 26 §7c (in `docs/superpowers/plans/2026-11-22-race-model-handoff-plan-2.md`); this session's decisions below.

## How this plan runs (read first)

1. **Read:** `CLAUDE.md`, the contract, this plan, the specs above (sections named), the handoff `docs/superpowers/plans/2026-12-10-simulator-switch-handoff.md`, memory `sp4-sections.md`.
2. **Integration branch** `race-model/switch` from main. Worktrees `../pitwall-wt/rm-sw-<task>` on `race-model/sw-<task>` from it; `pnpm install && pnpm gen` in each (without `gen`: `ERR_MODULE_NOT_FOUND` on `index.generated.ts`).
3. **Ledger** `.superpowers/sdd/2026-11-22-race-model/` as FIXRUN5 ran it: `progress.md` (chronological, `RESUME STEPS` on every stop), `launch.sh <task> <phase> <scope> [unit]`, `briefs/SW-<TASK>-<phase>.md` (from `docs/tasks/_template.md`: lean tests, no fixed id lists, version pins, catalogue copies or committed premise tests), `reports/`. `sweep-tmp.sh` running the whole time.
4. **Limits:** at most 4 `claude -p` workers at once; `vitest --maxWorkers=3`; ≥ 6 GB free; one heavy run (reprocess, score, determinism replay) at a time; no `pitwall score` run on the laptop (user, 2026-12-11, Q5 c).
5. **Per task:** test worker commits failing tests → supervisor reads the report, rules open questions → implement worker (brief names the test commit and the rulings) → `git diff --stat <test-commit>..HEAD -- '*.test.ts' '**/test/**' test-support '**/gallery.ts'` empty → related tests (`vitest related`) + typecheck, lint, depcruise on the task branch → merge into `race-model/switch` (C88: related tests there too).
6. **Progress page** https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt (`docs/superpowers/plans/race-model-progress/README.md`): a bar "Simulator switch" with this plan's task ids; republished at every state change and at least every 30 min.
7. **Stop for the user only at:** a contract gap (C0), a failed review not fixable within the contract, a test level that cannot pass, the U-task screenshot. Everything else is ruled by the supervisor and logged (`Ruling:` lines in `progress.md`).
8. **End:** Task Z (gates, C89 review, merge to main), then the handoff for the Euler run (step 3). Then stop.

## Global constraints

- The contract binds every change (C0). Supervisor-owned files (C78): `packages/domain/**`, the contracts package except a unit's own topic files, the engine core, every `package.json`, the lockfile, root configs, generated indexes, `data/tracks/**`, `data/ratings/**`; workers list changes they need under "Requested changes to supervisor-owned files".
- Engine, analysis and simulators: no clock, no `Math.random`, no I/O (C2); randomness only from the injected generator, one seeded sub-stream per race index (`race-forecast/draws.ts`).
- Missing data is `unknown(reason)`, never 0 (C3). A `RaceModel` value is a number: the builder returns `unknown` for the whole model when a value it needs is unknown.
- One owner per judgement (C43): a value two units need comes from one function; the owners guard (`packages/analysis/test/owners.guard.test.ts`) and the neutralisation guard (`test/shared/neutralised.test.ts`) bind every task. Roles only through `profileFor`/`driverRoleNow`/`driverRoleAt`; neutralisation only through `lap-classes`; span coverage only through the projection module.
- Every refined value already carries its levels: no consumer adds a level term (Plan 2 consumer rule).
- Simulators take plain, structured-cloneable inputs (C50, C51): no view, no `Known` inside `RaceModel`.
- One model for humans and AI: no AI-only or human-only term (user, 2026-11-26); thin data only through parents and learned spreads, never a guard, cap or fixed rule (user, 2026-11-23).
- Tests never pin research values; they plant values and check recovery or exact formula results (user, 2026-11-24). Tests of a deleted mechanism are deleted with it; tests of behaviour that stays are ported (C82).
- Commits: conventional, ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never force-push main.

## This session's decisions (user, 2026-12-11)

| # | Question | Answer |
|---|---|---|
| Q1 | how far the switch reaches | **(b)** the simulator and every reader of the judgements it replaces; the old paths each Plan 2 consumer row names are deleted. Calibration (store, sets, sidecar, topics, panel, decision), the old drivers store and sidecar, `view.priors`/`view.drivers`, the seat-link migration on the user's data dir and the acceptance gate: **Plan 3b**, after the Euler run (the contract's status line keeps replaced code until the migration). |
| Q2 | the supervisor-widened neutral spreads (range / 4) | **(a)** confirmed. |
| Q3 | D6: a held window's levels as of the leader's latest crossing at or before the window start, every held session | **(a)** confirmed. |
| Q4 | AI pace's `β` (R60; run5 §3 open) | **(a)** learned now: `driver-pace.ratingGuess` becomes a learned population value (R89). |
| Q5 | `pitwall score` guard before the merge | **(c)** none on the laptop; the Euler run (step 3) judges accuracy. |
| Q6 | the tyre-life bar's per-corner numbers | **(a)** a corner's rate = the model's mean rate × the corner's observed share of the set's wear (1 before the set has worn); the set's limit and the stint limit on the worst corner, the same in the simulator (R90). |
| Q7 | a simulated lap's scatter | **(a)** formula + (ε − E[ε]) from the driver's imperfection + big events + retirement; replaces σ and ρ; R84's lap noise stays a fitting and checking value (R91). |

**Readings the supervisor makes (recorded as R92 in P0; the C89 review checks them):**

- **Wet laps** take the wet term from `wet-pace` (`wet-pace.slope` per compound, `wet-pace.kappa` per driver; deferred entries: declared defaults, never learned, R31): `(slope_k + κ_d) · w` (math §2.1), added by `lapFormulaMs` through `LapState.wetnessMs` (absent = 0: no estimator's dry laps change). Inter and wet compounds use their tyre profiles' values (declared defaults, R31). Config's `wetnessMsPerMs`, inter/wet offsets and `coldTyreWetFactor` go. `track-wetness`'s slick scale is 1 (zero point `slick-wet-1`).
- **A big event's size** draws at `incident-rates.bigMistakeSize` with no spread: no entry declares its log spread (Plan 2 ruling Q1 a).
- **The double stack** costs `doubleStackWaitMs` (`pit-stop.releaseGapMs`), replacing `DOUBLE_STACK_MS`; `HUMAN_STOP_SAVING_MS` goes (the stop mixture by driver role holds it, R87).
- **Planning** (C62d) draws levels for the next session (`chainedInput(view, estimators, 'next')`, Plan 2 review P3); the live race `'live'`.
- **Not switched (no profile entry exists):** DRS parameters, the DRS pass factor and straight gain, `minGapMs`, the rival behaviour forecast (`rival-stops`), the grid start's compound odds, fresh race sets, start fuel. They stay as they are; none is in spec §0.2's list.

## Review focus

1. **A race where one car's role names no profile** (a person never associated, a new AI driver): driver defaults or the AI population's values are read (C62c, R85), the car is simulated, nothing is `unknown` for the whole field. Pinned in Task B (`race-model.test.ts`, "an unassigned human reads driver defaults; an unknown AI driver its population").
2. **A flashback during a race:** the starting point, the drawn races and every switched topic equal those of a run without the undone frames (C33). Pinned in Task Z's gate (the existing rewind-exactness properties over the switched units) and Task D (`strategy-input.test.ts`, "rewind: same starting point").
3. **An SC that starts while the field is spread over a whole lap:** cars far behind close at the delta pace, none teleports to the queue, the queue forms in order. Pinned in Task C (`neutralised-field.test.ts`, "a car a lap of gap behind needs several laps to close").
4. **Race laps 1–2 in a forecast from the grid:** each car's lap 1 grows with its grid slot, a pit-lane starter gets `lap1Ms` only, no interaction hold acts on laps 1–2. Pinned in Task C (`start-laps.test.ts`).
5. **A wet race:** a forecast with wetness and an inter strategy still runs, its wet laps slower by `(slope + κ) · w`. Pinned in Task A (`lap-formula.test.ts`, "wet term") and Task C (`wet-laps.test.ts`).

---

## Supervisor pre-steps (before any test phase; C78, C81)

### P0: docs (main, docs-only merge: docs test only)

- [ ] `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md`: rows **R89** (`driver-pace.ratingGuess` learned: a population value, kind 3, AI stage, before `driver-pace.offset`, parent the research `β_guess` as its declared default, learned from every AI driver's push pace against `ratings.pace − ratings.paceRef`; supersedes R60's "never learned"; R85's file-layer pattern for the ratings file), **R90** (Q6 a), **R91** (Q7 a), **R92** (the readings above); a line that the simulator switch's scope is Q1 b and the rest of Plan 3 is Plan 3b.
- [ ] Math: §2.1 (wet term through `LapState.wetnessMs`; the scatter as R91), §2.2 (corner share, R90), §2.7 (centred imperfection), §5.2 (β learned), §12 (the race model built from the draw by the same builders).
- [ ] Entry keys: `driver-pace.ratingGuess`'s estimator `driver-pace.rating-guess`; `tyre-pace.lossPerPct` under "Retired".
- [ ] Commit `docs: the simulator switch: decisions R89–R92 and spec amendments`.

### P1: types and declarations (on `race-model/switch`, one commit; additive: nothing old removed until Task Y)

- [ ] **Domain** (`packages/domain/src/forecast.ts`, new `packages/domain/src/race-model.ts`): move the lap model's value types from `packages/analysis/src/shared/lap-formula/index.ts` and `shared/neutralised-lap/index.ts` to domain (`LapValues`, `LossCurveMs`, `RaceStartValues`, `RaceStartState`, `NeutralisedValues`, `QueueState`; analysis re-exports them so no import changes elsewhere), and add:

```ts
/** One car's model for the race (R89–R91; math §2.1–§2.7): plain numbers, every value already at the race's setting. */
export type CarModel = {
  role: 'ai' | 'human';
  lap: Record<NoiseCompound, LapValues>;
  start: RaceStartValues;
  /** Grid slot from 1; null for a pit-lane starter or a start inside the race. */
  slot: number | null;
  wear: Record<NoiseCompound, { ratePct: number; scFactor: number; vscFactor: number }>;
  /** The fitted set's observed share of its mean wear per corner (R90); 1 each before it has worn. */
  cornerShare: Corners<number>;
  burn: { kgPerLap: number; scFactor: number; vscFactor: number };
  /** ε ≥ 0 (math §2.7) and its mean, which the simulator subtracts (R91); big events and retirement per lap. */
  imperfection: { scale: number; shape: number; meanMs: number; bigRatePerLap: number; bigSizeMs: number; retireRatePerLap: number };
  wet: { kappa: number; slope: Record<NoiseCompound, number> };
  racecraft: number;
  stop: Record<'green' | 'vsc' | 'sc', { laneMs: number; inLapShare: number; stationary: StopTimeMixture; releaseGapMs: number }>;
};
/** The race's model: per car slot (null: no car), the race-level values and the hazard table. */
export type RaceModel = { cars: (CarModel | null)[]; neutralised: NeutralisedValues; passDifficulty: number; hazard: RaceHazardTable; difficulty: number | null };
/** `RaceHazard`'s known value. */
export type RaceHazardTable = { byLap: { lap: number; sc: number; vsc: number }[]; durationLaps: { sc: number[]; vsc: number[] }; lobbyFactor: number };
/** Which profile each of the race's roles names (C62c), per car slot; an unassigned human names `driver:defaults`. */
export type ModelRoles = { track: ProfileId; cars: ({ car: ProfileId; ai: ProfileId | null; human: ProfileId; role: 'ai' | 'human' } | null)[]; tyres: Record<NoiseCompound, ProfileId | null>; raceLength: RaceLength | 'unknown' };
/** What the builder reads besides the values (plain, fixed for the race): usable lives, the track file's hazard shape, the pass curve's fitted slope, cap and factors, the fitted sets' corner shares, the grid slots. */
export type ModelContext = { usableLifeLaps: Record<NoiseCompound, number | null>; hazardFile: TrackHazard | null; lapsTotal: number; passCurve: Omit<PassCurve, 'level'>; cornerShare: Corners<number>[]; slots: (number | null)[]; difficulty: number | null; stretchEndFraction: number };
```

  `StartingPoint` gains `model: RaceModel`, `roles: ModelRoles`, `context: ModelContext` (with `profileDraws` as Plan 2 C7 declared it). `LapState` (domain now) gains `wetnessMs?: number`.
- [ ] **Config declarations:** `forecast-score`'s `predictiveRaces` (measuring knob, C47: drawn races per scored case for `ScoreCase.predictive`; default 0 = plain only). Nothing removed yet.
- [ ] Typecheck clean; commit `feat(domain): the race model's plain types (simulator switch P1)`.

---

## Task A: the lap formula's wet term and `ModelValues` (worker; scope `packages/analysis/src/shared/lap-formula/`, `packages/analysis/src/shared/model-values/`, `packages/analysis/src/shared/neutralised.ts`, `packages/analysis/src/shared/closure/`, tests under `packages/analysis/test/shared/{lap-formula,model-values,closure}/`)

**Files:**
- Modify: `packages/analysis/src/shared/lap-formula/index.ts` (`statePartMs`, `lapFormulaMs`, `fullResidualMs`).
- Create: `packages/analysis/src/shared/model-values/index.ts`.
- Modify: `packages/analysis/src/shared/neutralised.ts` (new `gridSlotsOf`), `packages/analysis/src/shared/closure/index.ts:223-227` (calls it).
- Test: `packages/analysis/test/shared/lap-formula/lap-formula.test.ts`, `packages/analysis/test/shared/model-values/model-values.test.ts`, `packages/analysis/test/shared/neutralised/grid-slots.test.ts`.

**Interfaces (Produces):**

```ts
// lap-formula: the wet term (R92) on the lap's wetness; dry laps (wetnessMs absent or 0) unchanged.
type WetValues = { slope: number; kappa: number };
export function lapFormulaMs(v: LapValues, s: LapState, start?: RaceStartValues, wet?: WetValues): number; // + (slope + kappa) · (s.wetnessMs ?? 0)

// model-values: one lookup over either source.
export type ModelValues = { read(profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): Known<number> };
export const MODEL_REFINED: readonly CalculatorId[]; // every `*-refined` aggregate the race model reads
export const MODEL_ESTIMATORS: readonly Estimator<unknown>[]; // the units' estimator lists (`FUEL_ESTIMATORS`, `PIT_LOSS_ESTIMATORS`, …) the race model reads, concatenated: `chainedInput`'s and `chainedReads`' argument
export function refinedModelValues(view: DeepReadonly<AsOfView>): ModelValues;   // valueAt over the refined outputs
export function drawnModelValues(point: ModelValues, refs: readonly ValueRef[], draw: Float64Array): ModelValues; // a drawn ref wins; `<key>#<rl>` resolved as valueAt does
export function rolesOf(view: DeepReadonly<AsOfView>): Known<ModelRoles>;       // profileFor + driverRoleNow; unassigned human → driver:defaults
export const modelReads: Dependency[];                                          // MODEL_REFINED + 'decisions' + 'session' + 'spans:car-driver'

// neutralised.ts: one owner of the grid slot (C43), lifted from the closure.
export function gridSlotsOf(history: ExclusionSource['history']): Map<CarId, number | null>;
```

- [ ] **Test phase:** "wet term: a lap at w = 2000 on a compound with slope 1.3 and κ 0.1 is 2800 ms slower than at w = 0"; "absent wetnessMs: every existing lapFormulaMs case unchanged"; "refinedModelValues reads `<key>#<rl>` at the session's setting, else the pooled key"; "a refined output unknown → read unknown with its reason (C3)"; "drawnModelValues: a drawn ref replaces the point value, every other ref reads the point"; "rolesOf: an unassigned human names driver:defaults; a car without an open car-driver span → its slot null"; "gridSlotsOf: a pit-lane starter null, every other car its slot; the closure's start windows unchanged (its existing tests)". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task B: the builders over a source, and `raceModelOf` (worker; after A; scope the `from-profiles.ts` files and their tests of `lap-model`, `tyre-model`, `driver-noise`, `race-interaction`, `race-hazard`; `packages/analysis/src/stop-cost/`; new `packages/analysis/src/fuel/from-profiles.ts`; `packages/analysis/src/race-start/from-profiles.ts`; `packages/analysis/src/race-hazard/neutralised.ts`; new `packages/analysis/src/shared/race-model/`; tests beside each)

One worker for all of them: each is a mechanical move from "read the view" to "read a `ModelValues` + `ModelRoles`", and `raceModelOf` needs all of them at once. Each view-taking function stays as a one-line wrapper (`x(view, …) = xFrom(refinedModelValues(view), rolesOf(view), …)`), so the closure and `stop-cost`'s calculator are unchanged.

**Interfaces (Produces), each in its unit's file:**

```ts
lapValuesFrom(m: ModelValues, roles: ModelRoles, car: CarId, role: DriverRole, compound: NoiseCompound): Known<LapValues>
wearRateFrom(m, roles, ctx: ModelContext, car, compound: NoiseCompound): Known<{ ratePct: number; scFactor: number; vscFactor: number }>   // mean of four corners, math §2.2
imperfectionFrom(m, roles, car): Known<CarModel['imperfection']>            // meanMs = E[ε] of the fitted family at scale, shape
passLevelFrom(m, roles): Known<{ passDifficulty: number; racecraft: (CarId) => Known<number> }>
hazardTableFrom(m, roles, ctx): Known<RaceHazardTable>                      // the existing tableOn over ctx.hazardFile
stopCostFrom(m, roles, car, condition: 'green' | 'vsc' | 'sc'): Known<StopCost>   // the calculator's body, moved
burnFrom(m, roles, car): Known<CarModel['burn']>                            // fuel.base × fuel.burnFactor; fuel.sc, fuel.vsc
raceStartFrom(m, roles, car): Known<RaceStartValues>
neutralisedFrom(m, roles): Known<NeutralisedValues>                         // T at the race's session value + R83's four
wetFrom(m, roles, car): Known<CarModel['wet']>

// shared/race-model/index.ts: the one builder (C43), point and drawn alike.
export function raceModelOf(m: ModelValues, roles: ModelRoles, ctx: ModelContext): Known<RaceModel>;
```

- [ ] **Test phase** (fixture refined outputs and hand-built `ModelValues`, C84): per builder "the view wrapper and xFrom on refinedModelValues give identical results" (one generic test over the list of pairs); "raceModelOf: every car slot of a 20-car field built, null slots stay null"; "an unassigned human reads driver defaults; an unknown AI driver its population" (Review focus 1); "a drawn T moves every car's baseMs and the neutralised baseMs by the same amount"; "imperfection meanMs equals the family's mean at scale and shape (numeric integral, 1e-6)"; "stopCostFrom for a human and an AI role gives their own level probabilities"; "raceModelOf for 20 cars × 5 compounds ≤ 0.5 ms per race" (`race-model.budget.test.ts`, `pnpm test:budget`). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task R: `driver-pace.ratingGuess` learned (worker; any time after P1; `PITWALL_WORKER_UNIT=driver-pace`, plus `apps/bridge/src/profiles/learn/` for the chain order line if it is listed there)

**Interfaces:** Produces estimator `driver-pace.rating-guess` (population `driver:ai-population`, AI stage, kind 3, before `driver-pace.offset` in chain order); entries `driver-pace.ratingGuess` (existing key, unit `perPoint`, declared default its research value) gains its estimator; `driver-pace.offset`'s AI parent `rating` reads the learned value (R70's `declaredValue` uses it in place of the declared one).

- [ ] **Test phase** (`packages/analysis/test/driver-pace/rating-guess.test.ts`, the generic estimator properties included through `checkEstimator`): "recovers a planted β from 20 simulated AI drivers' push paces against their ratings, within its spread"; "with no AI data its estimate = its declared parent ± its spread (C86)"; "from neutral (0 ± 0.000625) it recovers the planted β"; "an AI driver with no laps reads β_learned · (rating − r_ref) as its offset's parent"; "the estimator runs before driver-pace.offset in the chain". FAIL; commit.
- [ ] **Implement phase:** PASS; commit. Report: `pnpm pitwall profiles check driver-pace.rating-guess` plain and `--from-neutral` on the check data (`.superpowers/sdd/2026-11-22-race-model/check-data`), learned vs research expected.

## Task C: the race simulator on the race model (worker; after B; scope `packages/analysis/src/race-forecast/`, `packages/analysis/src/race-monte-carlo/`, `packages/analysis/src/lap-model/index.ts`, `packages/analysis/src/shared/chained-draw/`, tests `packages/analysis/test/{race-forecast,race-monte-carlo,shared/chained-draw}/`)

**What changes:** `raceForecast` and `race-monte-carlo` read `RaceModel` only; `LapModelParams`, `lapTimeMs`, `coldMs`, `typeTermMs` and the `StartingPoint` judgement fields go out of their reads.

**Interfaces:**
- Consumes: A's `lapFormulaMs`, `drawnModelValues`; B's `raceModelOf`; `neutralisedLapMs`, `mixedLapMs`, `closingShare` (`shared/neutralised-lap`); `stopCostOverLaps`, `doubleStackWaitMs` (`stop-cost`); `drawRace`, `drawnRefs` (`shared/chained-draw`).
- Produces:

```ts
// race-forecast/index.ts: the race's model is an option; absent → start.model (the point model; the DP and plain scenarios).
export function raceForecast(start: StartingPoint, policies: readonly Policy[], scenario: Scenario, rng: Rng, opts?: { trace?: boolean; toLap?: number; draws?: ScenarioDraws; model?: RaceModel }): ForecastResult;
// race-monte-carlo/model.ts: one race's model from its index (PURPOSE.profiles sub-stream); the point model without profileDraws.
export function raceModelForRace(start: StartingPoint, base: number, race: number): RaceModel;
```

**Per lap, as the simulator computes it** (the decisions this task cannot make alone):
- Green lap: `lapFormulaMs(car.lap[compound], state, car.start, car.wet)` with `state = { progressLaps: lap − 1 (race), fuelKg, setAgeLaps, wearPct (mean), difficulty: role === 'ai' ? model.difficulty : null, race: true, raceStart: lap ≤ 2 && start from grid ? { lap, slot } : undefined, wetnessMs }`, plus `(ε − meanMs)` with ε drawn from the imperfection family (R91), plus a big event (`bigRatePerLap`, size `bigSizeMs`), retirement at `retireRatePerLap`.
- SC/VSC lap: `neutralisedLapMs` / `mixedLapMs`; the queue state from the simulated gaps: `gapAheadMs` = the car's simulated gap to the car one position ahead at the lap's start, `inQueue` = it reached its slot on an earlier SC lap of this neutralisation (closed share < 1 last lap); the leader `gapAheadMs: null`. No imperfection, big event, interaction or start term on a neutralised lap (math §2.1).
- Wear per lap: `ratePct × (sc ? scFactor : vsc ? vscFactor : 1)` added to the mean; the set's limit when `max over corners (mean × cornerShare) ≥ limitPct` (R90; a fresh set's share 1).
- Burn: `kgPerLap × (sc ? scFactor : vsc ? vscFactor : 1)`.
- Stop: in-lap `+ inLapLaneMs`; out-lap `+ outLapLaneMs + stationary + remainderMs` (`stopCostOverLaps` parts); `stationary` = one level drawn by `probabilities` plus `N(0, jitterMs)`; a double stack adds `doubleStackWaitMs`. The condition is the lap's (green, vsc, sc).
- Interaction: the hold (`index.ts:188`) and passes act from lap 3 of a standing start (run5 §2.1: the start term holds laps 1–2); a pass's curve level = `−passDifficulty + racecraft(follower)` with `context.passCurve`'s slope, cap and factors.
- Hazard: `drawNeutralisations` reads `model.hazard` of the race's model.

- [ ] **Test phase:** files `start-laps.test.ts` ("lap 1 grows by gridSlopeMs per slot", "a pit-lane starter gets lap1Ms only", "no hold on laps 1–2, hold from lap 3": Review focus 4), `neutralised-field.test.ts` ("the leader laps at T·scPaceFactor", "a car a lap of gap behind needs several laps to close at the delta pace": Review focus 3, "VSC: every car T·vscPaceFactor", "no imperfection on a neutralised lap"), `stops.test.ts` ("stationary times fall on the three levels ± jitter in the role's proportions over 10 000 stops (2 %)", "a double stack adds the release-gap wait, a lone stop none", "an SC stop uses the SC lane loss"), `scatter.test.ts` ("mean lap over 10 000 laps = the formula (0.5 %)", "no lap below formula − meanMs"), `wear-limit.test.ts` ("a set with cornerShare 1.2 on fl reaches the limit when its mean reaches limit/1.2"), `wet-laps.test.ts` ("a wet lap is (slope + κ)·w slower"; Review focus 5), `drawn-race.test.ts` ("same seed and race index: same model; another index: another", "with profileDraws the model's mean over 2 000 races = the point model within 2 se", "without profileDraws every race reads start.model"). Delete Plan 2 C7's `test/shared/chained-draw/field.test.ts` (it pins the deleted path's hash). Budget: the existing `race-forecast` and `race-monte-carlo` budget tests hold (no raise; fix slowness). FAIL; commit.
- [ ] **Implement phase:** PASS; delete `lapTimeMs`, `coldMs`, `typeTermMs` (`lap-model/index.ts`), `stopCostOfLoss`, `stopCostOf`, `stopCostMs`, `inLapCostMs` (`race-forecast/stop.ts`), `DOUBLE_STACK_MS`, `HUMAN_STOP_SAVING_MS`, `BIG_EVENT_MIN/MAX_MS` once nothing reads them (readers in D and E move in their tasks; a constant still read stays until Task Y); commit.

## Task D: the starting point, the strategy input and planning (worker; after B; scope `packages/analysis/src/shared/forecast-field/`, `packages/analysis/src/shared/strategy-input/`, `packages/analysis/src/weekend-pace/` (deleted), `apps/bridge/src/features/weekend-pace/` (deleted), tests `packages/analysis/test/shared/{forecast-field,strategy-input}/`)

**What changes:** `buildStartingPoint` and `buildGridStart` fill `model` (`raceModelOf(refinedModelValues(view), roles, ctx)`), `roles`, `context` and `profileDraws` (`chainedInput(view, MODEL_ESTIMATORS, target)`, `target` `'live'` in a race, `'next'` in planning); `FORECAST_UNITS` keeps only the observation units (gaps, track-wetness, tyre-model's sets and fitted compound, tyre-life, rival-stops) plus the refined aggregates (`modelReads`); `startOf` (`strategy-input/input.ts:65-74`) keeps the refined outputs (no longer clears them: C41, they are declared reads); `planningInputFrom` uses `raceHazardFromProfiles` and the `'next'` target; `forecast-field/config.ts` loses `coldTyreLap1Ms`, `coldTyreLap2Ms`, `coldTyreWetFactor`, `scPaceFactor`, `scWearFactor`, `scFuelFactor`, `vscPaceFactor`, `vscWearFactor`, `vscFuelFactor`, `gridGapMsPerPlace`, the compound and wetness offsets; `lap-model-params.ts` is deleted (its last readers, `track-wetness/asof.ts:293` and `dry-reference.ts:133`, read the slick scale 1, R92); `weekend-pace` is deleted with its feature.

**Interfaces:**
- Consumes: A, B.
- Produces: `buildStartingPoint(view, outputs): Known<StartingPoint>` and `buildGridStart(view, outputs, opts): Known<StartingPoint>` with `model`, `roles`, `context`, `profileDraws` set; `STRATEGY_INPUT_READS` including `modelReads` and `chainedReads(MODEL_ESTIMATORS)`; the grid start's spacing from the race model's lap-1 slope (`race-start.gridSlopeMs`), not `gridGapMsPerPlace`.

- [ ] **Test phase:** "the starting point's model equals raceModelOf on the view's refined outputs"; "the grid start: slots from the qualifying order, pit-lane starters null"; "planning draws the next session's levels, the race its own"; "startOf keeps the refined outputs it reads (guarded view: no undeclared read, C41)"; "rewind: same starting point" (Review focus 2: the starting point at a frame after a flashback equals the one of a run without the undone frames); port every forecast-field test that pinned a deleted config key to the model value it now reads, delete those of `weekend-pace` and `lap-model-params`. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task E: the strategy DP on point values (worker; after C's test commit and B; scope `packages/analysis/src/strategy-dp/`, `packages/analysis/src/shared/strategy-input/dp-input.ts`, tests `packages/analysis/test/strategy-dp/`)

**Interfaces:** `DpInput` carries the point `RaceModel` (`dpInputOn` from `start.model`) in place of `lap`, `paceMs`, `tyre.*`, `pitLossMs`; `lapTable` computes `lapFormulaMs` with ε at 0 (point values, math §12: "the strategy DP uses point values"); `stopCostMs(input, cond, i)` = `stopCostOverLaps(...).totalMs` with the stationary mixture's mean; `stintLimit` on the worst corner (R90, fresh sets share 1).

- [ ] **Test phase:** "a DP lap equals lapFormulaMs on the point model at that state"; "a stop's cost equals stopCostOverLaps' total (mean stationary) for the car's role"; "the stint limit binds on the worst corner"; port the DP's existing plan tests to the model (same plans where the inputs are equivalent). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task F: the stop-cost readers (worker; after B; scope `packages/analysis/src/{pit-loss,pit-losses,rejoin,crossover,strategy-overview}/`, their features `apps/bridge/src/features/{pit-loss,pit-losses,rejoin,crossover,strategy-overview}/`, the unit's own topic file `packages/contracts/src/topics/pitLosses.track.ts`, tests beside each)

**What changes:** every reader of `PitLosses.conditions[c].lossMs` reads `stop-cost` (C43): rejoin's `lossMs` = the car's `stopCostOverLaps` total for its condition (mean stationary for its role; `stopCostOfLoss` and the human saving go), crossover's payback from the green total, strategy-overview's `lossMs` the same; `rejoin-ghost`, `circle`, `sc-call` follow through rejoin's output unchanged. `pit-loss` keeps its observations (`stops[]`, `stationaryMedianMs`, `sessionStops`) and loses `conditions[c].lossMs`, `inLapShare`'s blend, `priorWeightStops` and its `definePriors` declaration (`pit-loss/priors.ts`, `register.ts:23`). `pitLosses.track` publishes per condition `{ laneMs, inLapShare, stationaryMeanMs }` from `stop-cost` for the player car, plus the observed stops.

**Interfaces:** Produces the topic type `PitLossesTrack = { conditions: Record<'green' | 'vsc' | 'sc', { laneMs: Known<Ms>; inLapShare: Known<number>; stationaryMeanMs: Known<Ms> }>; stops: PitStopObservation[] }` (unit-owned topic file); `PitLosses` without `conditions[].lossMs` is Task Y's domain edit (requested in the report).

- [ ] **Test phase:** "rejoin's loss for a human and an AI car differs by their stop mixtures' means"; "crossover's payback = green total ÷ Δlap"; "strategy-overview's loss = the green total"; "pitLosses.track carries stop-cost's lane loss, share and mean stationary per condition"; delete the blend's tests (`(n·median + k·prior)/(n + k)`), port the observation tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task G: the tyre-model on the profiles (worker; after B; `PITWALL_WORKER_UNIT=tyre-model`, plus `packages/analysis/src/tyre-pace/entries.ts` and `apps/bridge/src/profiles/migrate/` for the retirement; tests beside)

**What changes:** `tyre-model`'s rates per corner = `wearRateFrom(...).ratePct × cornerShare` (R90; `cornerShare` from the fitted set's observed corner wear ÷ its mean, 1 before it has worn; one helper `cornerShareOf(wearPct: Corners<Known<number>>): Corners<number>` in `tyre-model`, the only owner, which `forecast-field`'s context reads); `lossMsPerPct` = the loss curve's slope at the current wear (`lossScale · d lossCurve / d wear`); `freshOffsetMs` = `baseMs · freshOffset`; `nuMsPerLap` = `lossMsPerPct × ratePct`; `lapsToLimit`, `fittedLapsToLimit` from these. Deleted: `profileK`, `humanWearFactor`, `aiWearFactor` (and `degradation/calculator.ts:62`'s read of it, delegated), the 3-lap / 5 % switch. What the old drivers store reads (`TYRE_MODEL_PROFILES`) stays until Plan 3b; the report names it. `tyre-pace.lossPerPct` retired: entries, its `neutral.ts` row, and a migration entry in `apps/bridge/src/profiles/migrate/` (FIXRUN5's mechanism: dropped from every profile file on load, dated `.bak`).

`tyre-life`, `tyre-wear` and the tyre-life bar read `tyre-model` as today (no change there).

- [ ] **Test phase:** "a corner's rate = the mean rate × its share; shares 1 before wear"; "the set's laps to the limit count the worst corner"; "an AI and a human car on one compound get their roles' wear factors"; "lossMsPerPct is the curve's slope at the wear now"; "a profile file holding tyre-pace.lossPerPct loads without it, a .bak kept"; delete `profileK`'s and the switch's tests. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task H: interaction, noise and hazard readers (worker; after B; scope `packages/analysis/src/{race-interaction,battle,driver-noise,race-hazard,sc-call}/`, their features, tests beside)

**What changes:**
- `battle`'s pass chance reads `passCurveFromProfiles` (C43, the simulator's curve); `race-interaction` loses `shrinkEpisodes`, its prior path (`asof.ts:30-41, 68-71`, `priors.ts`, `definePriors` registration) and `bands[].curve`'s priors source; its DRS and gap parameters stay (R92).
- `driver-noise` loses `CarNoise.sigmaMs`, `rho`, the small-mistake fields, big events, retirement, the 8-lap shrink and the `aiField` rates (forecast-field no longer reads them); what stays is what the old drivers store needs until Plan 3b (`DRIVER_NOISE_PROFILES`; the worker reports what that is).
- `race-hazard`'s calculator publishes `raceHazardFromProfiles`; `raceHazardAsOf` (file-absolute rates) goes; `sc-call/prepare.ts:52` reads the calculator's output as today.

- [ ] **Test phase:** "battle's pass chance equals the simulator's curve for the same pair"; "the hazard's rates are the refined rates over the file's shape" (port of `raceHazardAsOf`'s shape tests); the deleted fields' tests deleted (the types remove the fields), the rest ported. FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task U: the pit-loss table (display worker; after F's test commit; `PITWALL_WORKER_UNIT=pit-loss-table`)

**What changes:** `pit-loss-table` renders F's `PitLossesTrack`: per condition lane loss, in-lap share, mean stationary; the observed stops as today. Formats through `kit/values/format.ts`, wording in its `text.ts` (C65, C68).

- [ ] **Test phase:** rows test "per condition lane, share, stationary; unknown as '—'"; the gallery's first case updated (supervisor screenshot baseline at Task Z). FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task S: `pitwall score` on the profiles (worker; after D; scope `packages/analysis/src/forecast-score/`, `apps/bridge/src/cli/commands/score.ts`, `apps/bridge/src/features/forecast-score/`, tests beside)

**What changes:** `ScoreInput` gains `profiles` (the run snapshots and the decisions that choose them; at each case's frame the snapshot in force there, C62a) and drops `priors`, `drivers` from what the as-of units read; each case's build runs `FORECAST_UNITS` with the refined aggregates as of its frame, so `--profiles`, `--defaults` and `--leave-out-learn` change the scored numbers; with `predictiveRaces` > 0 each forecast case runs that many drawn races (`raceModelForRace`) and sets `ScoreCase.predictive`, so `coverage` and `pit` fill (design §13, §16).

- [ ] **Test phase:** "--defaults on driver-pace changes the lap-time scores, no flag does not" (two runs on a fixture segment); "a case's build reads the snapshot in force at its frame"; "predictiveRaces 20: coverage rows present; 0: absent"; "determinism: the report's hash is the same twice (job topics excepted from the stream hash, C51)". FAIL; commit.
- [ ] **Implement phase:** PASS; commit.

## Task Y: remove the old fields (supervisor; after C–H, S)

- [ ] Domain: `StartingPoint` loses `paceMs`, `paceSdMs`, `sigmaMs`, `rho`, `mistakeRate`, `mistakeMedianMs`, `mistakeSigmaLog`, `bigEventRate`, `retireRate`, `tyre.degMsPerLap`, `tyre.degSdMs`, `track.pitLossMs`, `lapModel`; `LapModelParams`, `LapInput` go; `PitLosses.conditions[].lossMs` and `CarNoise`'s removed fields go. Every requested change from C–H's reports applied.
- [ ] Constants still left in `race-forecast/constants.ts` that a deleted path read go.
- [ ] Minor change (C82): typecheck, lint, depcruise, related tests; commit `refactor(domain): the old forecast fields gone (simulator switch)`.

## Task Z: gates, review, merge, handoff (supervisor)

- [ ] `pnpm gen`; `pnpm check` (`--maxWorkers=3`) on `race-model/switch`; read `Errors` and `Tests`. Known load timeouts (planning tests) rerun alone; never raise a timeout.
- [ ] `pnpm test:budget` (the switched simulators' budgets and Task B's).
- [ ] Task U's screenshot baseline (one, the display's first gallery case) shown to the user.
- [ ] C89 review of `main...race-model/switch` by one read-only agent: did this change violate the contract? Findings fixed in two phases (one batch), re-review once.
- [ ] Merge to main, push; progress page; memory `sp4-sections.md`; write `docs/superpowers/plans/<date>-race-model-euler-run-handoff.md` (step 3: what the one Euler run scores: `pitwall score --leave-out-learn` with `predictiveRaces` on every stored race, design §16's target and baseline; Plan 3b's list); tell the user.

---

## Order and parallelism (max 4 workers)

1. P0, P1 (supervisor) → branch `race-model/switch`.
2. **Wave 1:** A (test → implement); R (test → implement) in parallel.
3. **Wave 2** (after A merges): B.
4. **Wave 3** (after B merges): C, D, F, G in parallel; then E (after C's test commit), H, U (after F's test commit), S (after D merges), keeping four at once.
5. Y after C–H and S merge; Z.

Merge conflicts in `packages/analysis/src/index.ts` (exports) and `apps/bridge/src/cli/serve.ts` are the supervisor's.
