# Live Calculations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The live panel keeps up with the game through a whole race, with the same numbers as today.

**Architecture:** Incremental units store one row or sum per new lap, stop, exit or fight. The refined values read those rows through the existing `liveFrom` of `refinedCalculator`, which keeps its last result and computes again only when its input changed (C31a). Outputs hand on stored lists instead of rebuilding them.

**Tech Stack:** TypeScript (Node type stripping), Vitest, fast-check, pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-12-16-live-calculations-linear.md` (approved 2026-12-16). Algorithms and sizes: `docs/superpowers/plans/2026-12-16-algorithm-runtimes.md`.

## Global Constraints

- Branch `race-model/switch`, worktree `../pitwall-wt/rm-switch`; one worktree per task. No merge to main, no Euler run.
- **Same numbers:** identical, or within 1e-9 relative where sums are added in another order. No formula changes.
- Limits: at most 30 s of main-thread time per 60 s of racing; minute 50 at most 1.5 × minute 5; no single stall above 250 ms, stalls after a flashback measured separately.
- An accumulator holds projection entries, config and track file only (C31.2): rows per car slot, compound, AI or human; never a profile id.
- A list handed out in an output is never changed afterwards. A changed car gets a new list; the others stay the same object.
- Kept solves compare content or object identity, never an id, a count, a frame number or a time (C31a).
- Two phases per task (C82). Workers run only the test files named in the task, then `pnpm typecheck`, `pnpm lint`, `pnpm depcruise` (C88). No fixed id lists, no pinned research values, no committed premise tests.
- Supervisor-owned files (C78): `packages/domain/**`, engine core, indexes, root configs, `package.json`. Marked **S** below: the supervisor changes them before the test phase.
- One heavy process at a time on the laptop.

## Review Focus

1. **A lap confirmed after the line** replaces its provisional record: the row is replaced, not added. Test in Task 4, and per unit by the property test.
2. **Two flashbacks in a row, with a different stop driven afterwards:** the stop with the same id gives its own loss. Test in Task 6.
3. **A driver assigned or a profile saved in the race:** values change at once although no lap was added. Test in Task 5.
4. **Two feeds in one bridge:** neither gets the other's kept result. Test in Task 1.
5. **Rain in mid-race:** a lap judged dry turns wet later and leaves the dry fits. Test in Task 9.

## Files

| File | Responsibility |
|---|---|
| `packages/analysis/src/shared/kept/index.ts` | `kept`: last results of a pure function with their inputs |
| `packages/analysis/src/lap-index/` | incremental unit: current laps per car, newest lap, laps per lap number, stints |
| `packages/analysis/src/<unit>/live.ts` | a unit's incremental rows (model: `wear-factors/live.ts`) |
| `packages/analysis/src/shared/refine/index.ts` | `refinedCalculator` keeps its result |
| `packages/analysis/test/work.ts`, `growth.test.ts` | the read count of C31.1 over every unit |
| `packages/analysis/src/shared/lap-rows/index.ts` | one fold for every unit that stores a row per current lap |
| `packages/analysis/src/shared/slices/roles.ts` | one `covers`, `roleAt`, `meanCorner`, `namedDrivers` |
| `scripts/live-cost/outputs.ts`, `compare.ts`, `measure.ts` | dump outputs of a race, compare two dumps, time per race minute |
| `apps/bridge/test/live-cost.budget.test.ts` | the limits on a whole race |

---

### Task 1: Kept solves

**Files:** Create `packages/analysis/src/shared/kept/index.ts`; Test `packages/analysis/test/shared/kept/kept.test.ts`

**Interfaces, produces:**
- The comparison is the existing `sameValue` (`shared/estimation/matrix.ts`), moved to `shared/kept/same-value.ts` with its readers and extended by typed arrays, `Map`, `Set` and NaN; no second one is written. The engine's `samePlain` stays: the engine cannot import from analysis.
- `kept<I extends readonly unknown[], O>(solve: (...input: I) => O, size = 8): (...input: I) => O`: newest `size` results; a hit returns the same output object.
- `withoutKept<T>(run: () => T): T`: every `kept` function solves while `run` runs (for the C31a test).

- [ ] **Step 1: Failing tests**

```ts
it('solves once for equal content and returns the same object', () => {
  const solve = vi.fn((xs: readonly number[]) => ({ sum: xs.reduce((a, b) => a + b, 0) }));
  const f = kept(solve);
  expect(f([1, 2])).toBe(f([1, 2]));
  expect(solve).toHaveBeenCalledTimes(1);
});
it('solves again when one value differs at the same length', () => {
  const f = kept((xs: readonly number[]) => xs[0]);
  expect([f([1]), f([2])]).toEqual([1, 2]);
});
it('keeps the results of two alternating feeds', () => {
  const solve = vi.fn((feed: string, n: number) => `${feed}${n}`);
  const f = kept(solve);
  expect(['a', 'b', 'a', 'b'].map((x) => f(x, 1))).toEqual(['a1', 'b1', 'a1', 'b1']);
  expect(solve).toHaveBeenCalledTimes(2);
});
it('keeps nothing when the solve throws, and solves every time inside withoutKept', () => {
  let fail = true;
  const solve = vi.fn((n: number) => { if (fail) throw new Error('x'); return n; });
  const f = kept(solve);
  expect(() => f(1)).toThrow('x');
  fail = false;
  expect(f(1)).toBe(1);
  expect(withoutKept(() => f(1))).toBe(1);
  expect(solve).toHaveBeenCalledTimes(3);
});
```
Plus a property: for random JSON values `sameValue(a, structuredClone(a))` is true, and false after one leaf changed.

- [ ] **Step 2:** `pnpm vitest run packages/analysis/test/shared/kept/kept.test.ts`, expected FAIL: module not found.
- [ ] **Step 3:** Implement; comparison stops at the first identical object, so unchanged lists cost nothing.
- [ ] **Step 4:** Same command, expected PASS. **Step 5:** Commit `feat(analysis): kept solves (C31a)`.

### Task 2: Measuring and comparing

**Files:** Create `scripts/live-cost/{outputs,compare,measure}.ts`, `apps/bridge/test/live-cost.budget.test.ts`, `test-support/live-cost.ts`; Test `scripts/live-cost/compare.test.ts`

**Interfaces, produces:**
- `outputs.ts <recording> <out> [--profiles <file>] [--every <leader laps, default 5>]`: a probe calculator (cadence `leaderLap`) runs every registered calculator from scratch on its view (`compute`, or `output(init(view), view)`), in registry order, and writes `{ lap, outputs: [id, value][] }` with `node:v8`.
- `compare.ts <old> <new> [--tolerance 1e-9]`: exit 0 when every calculator in the old dump has equal outputs in the new one; else the first 20 differences as `lap id path old new`. A calculator only in the new dump is no difference; one only in the old dump is. The same holds for a field of an output.
- `measureWindows(path, { minutes, profiles? }): Promise<{ minute: number; mainMs: number; longestMs: number; byUnit: [string, number][] }[]>` in `test-support/live-cost.ts`: replays as fast as possible, quick units held between windows, every unit running in each 60 s window. `measure.ts` prints it. The times come from the existing `createCalcStats` (`apps/bridge/src/dev/calc-stats.ts`), which gets `totals(): { id, totalMs, longestMs, runs }[]` and `reset()`; the published `dev.calcStats` value does not change.

- [ ] **Step 1: Failing test of `compare`:** equal dumps → no difference; a leaf off by 1e-12 relative → none; off by 1e-6 → one line with lap, id and path; an id missing from the new dump → one line.
- [ ] **Step 2:** `pnpm vitest run scripts/live-cost/compare.test.ts`, expected FAIL. **Step 3:** Implement the three scripts. **Step 4:** expected PASS.
- [ ] **Step 5: Baseline.** Worktree `../pitwall-wt/rm-base` at 59867242, with `scripts/live-cost/` copied in. Dump both comparison races there into `recordings/live-cost/base/` (gitignored):
  - `2026-11-16_23-49-46_5929b668ce223b5d_car19` (Singapore: 43 stops, 6 flashbacks, a neutralisation)
  - `2026-11-18_21-33-32_2ce09143a8c9fd8a_car00` (Texas: longest, 94 stops)

  Each with default profiles; Singapore also with the learned ones.
- [ ] **Step 6: Learned profiles as a fixture:** `fixtures/live-cost/learned-profiles.json` from the learning run of 2026-12-16, in the form `readRunSnapshotsFile` reads; ids of persons replaced by `driver:person-<n>`.
- [ ] **Step 7: Speed test** on Singapore, minutes 5, 15, 30, 50 and one minute after a flashback, once per profile set:

```ts
expect(w.mainMs).toBeLessThanOrEqual(30_000);
expect(minute50.mainMs).toBeLessThanOrEqual(1.5 * minute5.mainMs);
expect(w.longestMs).toBeLessThanOrEqual(250); // not for the flashback window: printed
```
  Committed as `it.fails` until Task 14. It is a whole-pipeline property (C84) and runs with `test:budget`, which closes `test:acceptance`.
- [ ] **Step 8:** Commit `test(bridge): live cost per race minute, and output dumps to compare`.

**The comparison step used below** (supervisor, once per task): dump the races with the new code, then `node scripts/live-cost/compare.ts <base> <new>`, expected exit 0; then `measure.ts` for minutes 5, 15, 50, noted in the ledger.

### Task 3: The growth count over every unit (C31.1)

**Files:** Create `packages/analysis/test/growth.test.ts`; Modify `packages/engine/test/support/scheduler.ts` (**S**), `packages/analysis/test/work.ts`; Delete the eight `*.work.test.ts`, replaced by one test over every unit: the old "at least five times" case goes with its rule, the C31.2 cases move into `growth.test.ts` for every incremental unit, a unit's own extra cases move to its folder's test

**Interfaces, produces:**
- `countWork(calc: Calculator, lap: number): number` in `work.ts`, replacing `fromScratchReads` and `incrementalReads`: entries read per frame, averaged over the lap's frames on the long race: projection entries, entries of its accumulator, entries of lists in outputs it reads. Proxies are made once per list, so identity still compares.
- `SOLVES: Readonly<Record<CalculatorId, string>>` in `packages/analysis/src/shared/kept/solves.ts`: units whose solve needs all rows, with the reason. Their rows count only on frames where the input changed.
- `NOT_YET: ReadonlySet<CalculatorId>` in `growth.test.ts`: today's failures. Each later task removes its units; Task 14 removes the set.

- [ ] **Step 1: Failing tests** of `countWork` on three test units: one reading the newest lap (ratio 1), one summing all laps each frame (ratio above 5), one incremental unit whose `output` copies its whole list (ratio above 5: today's blind spot).
- [ ] **Step 2:** expected FAIL. **Step 3:** Implement, then:

```ts
for (const calc of CALCULATORS) {
  it(`${calc.id}: lap 70 reads at most twice lap 7 (C31.1)`, () => {
    const within = countWork(calc, 70) <= 2 * countWork(calc, 7);
    expect(within).toBe(!NOT_YET.has(calc.id));
  });
}
```
- [ ] **Step 4:** Fill `NOT_YET` from the run; compare it with the inventory's list and note every difference in the report. **Step 5:** PASS, commit `test(analysis): the growth count covers every unit and its stored state (C31.1)`.

### Task 3a: One matrix inversion per set of linked values

The largest cost with learned profiles (profiled 2026-12-16, start to race minute 12): `chainSpreads` took 216 of the refined values' 229 s, `invert` alone 186 s. `(I − S)⁻¹` depends only on the loaded profiles, but the per-value path builds it up to twice for each value on every pass. `refined:imperfection.distribution` takes about 1 s per pass that way.

**Files:** Modify `packages/analysis/src/shared/estimation/chain.ts`; Test `packages/analysis/test/shared/estimation/chain-kept.test.ts`

**Interfaces:** `ChainIndex`, which the refine `Memo` already keeps per run snapshot with its `joints`, gets `inverses: Map<string, number[][]>` for the per-value path, keyed by the closure's refs **in the order that path reads them**, so every number stays exactly the same. `chainCovariance` takes the inverse as an optional last argument and never changes it. `perValueSpread` uses one inverse for both variances: they differ in noise and levels, not in `S`.

- [ ] **Step 1: Failing tests:** `chainSpreads` twice over one `chainIndex` inverts once per closure, the first call included (spy on `invert`); two values with different closures invert twice; another index (another snapshot) inverts again; with linked values and upstream levels, each `total` and `own` is `toBe`-equal to the path without a kept inverse.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with `packages/analysis/test/shared/estimation/` and `test/shared/refine/`.
- [ ] **Step 5:** Comparison step with learned profiles, for this task with `--tolerance 0`, expected exit 0. Measure minutes 5 and 15 with learned profiles and the memory the kept inverses take (one per value with its own closure). A refined value still above 100 ms per pass: profile it and report before Task 4. Commit `perf(analysis): the linked values' matrix is inverted once per snapshot`.

### Task 4: The shared lap index

**Files:** Create `packages/analysis/src/lap-index/{index,calculator}.ts`, `apps/bridge/src/features/lap-index/register.ts`; Test `packages/analysis/test/lap-index/lap-index.test.ts`

**Interfaces, produces:** calculator `lap-index`, incremental, reads `laps` and `stints`, with `lapIndexAsOf(view: AsOfView): LapIndex` and

```ts
export type LapIndex = {
  cars: readonly CarLaps[];                       // by car id; a car without laps is absent
  byNumber: readonly (readonly LapRecord[])[];    // the current records of one lap number, by car id
  completed: number;                              // current laps in total
  progressLaps: number;                           // = progressLapsAt(laps, now)
};
export type CarLaps = { carId: CarId; laps: readonly LapRecord[]; newest: LapRecord; stints: readonly StintLaps[] };
export type StintLaps = { record: StintRecord | null; laps: readonly LapRecord[] };
```

- [ ] **Step 1: Failing tests:** (a) `cars[i].laps` equals `lapsByCar(history)` at every lap of the long race; (b) stints equal today's `stintsOf`; (c) a confirmed record replaces the provisional one: same length, new record; (d) after another car's lap, `cars[i].laps` is the same object (`toBe`); (e) `progressLaps` equals `progressLapsAt`. The C31.3 property test covers it by registration.
  From scratch it is built on `lapsByCar` (`shared/stint-laps.ts`), so there is one rule for a car's laps. `damage`, `incidents`, `lap-times`, `mistakes` and the held zones keep their own laps: an accumulator may not read another unit's output (C31.2).
- [ ] **Step 2:** expected FAIL. **Step 3:** Implement. **Step 4:** PASS, also `growth.test.ts` for `lap-index`.
- [ ] **Step 5:** Read it instead of `currentLaps`/`lapsByCar` in: `alarms`, `car-bands`, `ers`, `fuel`, `tyre-life`, `tyre-model`, `raising-average`, `rival-stops`, `pit-loss/as-of.ts`. Their own tests stay unchanged except for the added upstream output. Remove them from `NOT_YET`.
- [ ] **Step 6:** Comparison step. Commit `feat(analysis): one shared index of the current laps`.

### Task 5: Refined values keep their result

**Files:** Create `packages/analysis/src/shared/lap-rows/index.ts`, `shared/slices/roles.ts`; Modify `packages/analysis/src/shared/refine/index.ts`, `as-of.ts`, `wear-factors/live.ts`; Test `packages/analysis/test/shared/refine/kept-refined.test.ts`, `test/shared/lap-rows/lap-rows.test.ts`

**Interfaces, produces:**
- `lapRowsCalculator<Row>(o: { id: CalculatorId; reads?: ChangeTag[]; rowOf: (lap: LapRecord, history: Projection) => Row | undefined }): IncrementalCalculator<unknown, { rows: readonly Row[] }>`: the fold of `wear-factors/live.ts` made general (one row per current lap, replaced by its confirmed record, in `currentLaps` order). `wear-factors/live.ts` becomes its first user; Tasks 7, 10 and 13 use it instead of their own folds.
- `shared/slices/roles.ts`: one `covers`, `roleAt`, `meanCorner`, `namedDrivers`. Today there are 11 copies of `covers` and 7 of `meanCorner`; each task removes the copies in the units it changes.
- `LiveSlice = Omit<DeepReadonly<SessionSlice>, 'projection'>`.
- `liveFrom: { unit: CalculatorId; asOf: (view: AsOfView) => unknown; statistic: (rows: unknown, slice: LiveSlice) => unknown }`. `statistic` no longer sees the projection: what it needs (weather, spans) is in the rows.
- `as-of.ts` collects the live units from the refined calculators' `liveFrom` instead of the fixed list `LIVE_FROM`, and adds `lap-index`.
- `refinedCalculator.compute` = two kept solves: the statistic, over `[rows, slice]`; the result, over `[statistic, round output, upstream outputs, upstream round outputs, snapshot values, association, race-length setting, kind, difficulty, total laps, progress laps, session name]`. Progress laps come from `lap-index`.
- An estimator that moves no value in a session (`isRefined` false for every entry) measures nothing live (spec group J).

- [ ] **Step 1: Failing tests** of `lapRowsCalculator` (a confirmed record replaces its row; the same rows as from scratch; an unchanged frame gives the same list object), and with a small estimator whose `observe` is a spy:

```ts
expect(compute(view1)).toBe(compute(view1Again)); // same rows object, nothing else changed
expect(observe).toHaveBeenCalledTimes(1);
```
  and one case each where `observe` runs again and the value changes: a row added; an association naming another driver, with the same rows; another snapshot value; another upstream value. One case: an estimator of kind 2 calls neither `measure` nor `observe`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; adapt `wear-factors`, `imperfection`, `incident-rates` and `race-interaction` to the new `statistic` type. **Step 4:** PASS, with `packages/analysis/test/shared/refine/`.
- [ ] **Step 5: C31a test** in `packages/analysis/test/kept.property.test.ts`: over the random races with flashbacks of `incremental-rewind.property.test.ts`, with an association change and a profile change at random steps, every registered calculator's outputs equal those inside `withoutKept`.
- [ ] **Step 6:** Comparison step. Commit `feat(analysis): refined values are computed again only when their input changed`.

### Task 6: Pit loss and pit exit

**Files:** Create `packages/analysis/src/pit-loss/live.ts`; Modify `pit-loss/{estimators,refined}.ts`, `shared/pit-stretch/{index,exit-boundary}.ts`, the feature's `register.ts`; Test `packages/analysis/test/pit-loss/live.test.ts`

**Interfaces, produces:** calculator `pit-loss-live` with
```ts
export type PitRows = { stops: readonly PitStopRow[]; exits: readonly PitExitRow[]; cleanLaps: readonly CleanLapRow[] };
export type PitStopRow = { carId: CarId; frame: number; condition: StopCondition; laneMs: number; inLapMs: number | null; final: boolean };
export type PitExitRow = { carId: CarId; lap: number; segment: number };
export type CleanLapRow = { carId: CarId; lapNumber: number; shareBefore: Float64Array }; // per segment, NaN where not crossed
```
`pitRowsOf(source)` is the same fold over a whole session, and `measureStops`/`measureExits` use it, so there is one way to measure (C43). `boundaryShareOf(cleanLaps, segment): { share: number; variance: number; df: number } | null` is kept per segment.

- [ ] **Step 1: Failing tests:** rows after folding frame by frame equal `pitRowsOf` of the whole session; a stop's row is final once the field's laps it compares with are in, and does not change afterwards; after two flashbacks with another stop driven the second time, `laneMs` is the second stop's; a double stack, a served penalty and a stop across the line give today's `measureStops` rows; `boundaryShareOf` solves once per segment when a crossing that completes no lap arrives.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; a row not final is computed again only when one of the laps it compares with is added. **Step 4:** PASS, with `packages/analysis/test/pit-loss/` and `test/shared/pit-stretch/`.
- [ ] **Step 5:** Units out of `NOT_YET`; comparison step (today 20.5 s at minute 50 for these). Commit `perf(analysis): pit loss and pit exit from stored rows`.

### Task 7: Tyre warm-up

**Files:** Create `packages/analysis/src/tyre-warmup/live.ts`; Modify `tyre-warmup/{estimators,refined}.ts`, `register.ts`; Test `packages/analysis/test/tyre-warmup/live.test.ts`

**Interfaces:** Consumes `boundaryShareOf` and `PitRows.cleanLaps` (Task 6), `LapIndex`. Produces calculator `tyre-warmup-live`, output `{ laps: readonly WarmRow[] }`; built with `lapRowsCalculator`; a row stores raw times and its exit segment, never the share; lap 1 and lap 2 rows are separate lists, so lap 2 reads no crossings.

- [ ] **Step 1: Failing tests:** the statistic from the rows equals `measureWarm(slice)` on the long race and on the existing warm-up fixtures; a new clean lap that moves the share moves an old out-lap's value without a new row; a lap that turns wet later leaves the rows.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with `packages/analysis/test/tyre-warmup/`. **Step 5:** `NOT_YET`, comparison step (10.7 s). Commit `perf(analysis): tyre warm-up from stored rows`.

### Task 8: Passing difficulty and racecraft

**Files:** Modify `packages/analysis/src/race-interaction/{held-zones,zones-calculator,zones,estimators}.ts`; Test `packages/analysis/test/race-interaction/zones-kept.test.ts`

**Interfaces:** `heldZonesWithOpen` returns the same array object while no fight was added or judged again. `SessionZones.rows` gains `count: number`: equal rows (profile, role, advantage, DRS, passed) are counted together, and the fit weights by it.

- [ ] **Step 1: Failing tests:** a crossing that ends no fight gives the same array (`toBe`); a pace change recounts only the fights of that pair; the fit of counted rows equals the fit of the single rows within 1e-9; the fit runs once for ten crossings without a new fight.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with `packages/analysis/test/race-interaction/`. **Step 5:** `NOT_YET`, `SOLVES` (reason: the fit is curved, every fight has its own known part), comparison step (11.5 s). Commit `perf(analysis): the passing fit runs when a fight was added`.

### Task 9: Degradation, crossover, track wetness

**Files:** Modify `packages/analysis/src/degradation/calculator.ts`, `crossover/calculator.ts`, `track-wetness/{calculator,asof}.ts`; Test `packages/analysis/test/{degradation,crossover,track-wetness}/kept.test.ts`

**Interfaces:** Degradation: `stintFit = kept((laps, fuelKgPerLap, prior, config, classes, rate) => …, 64)`, with `laps` from `LapIndex` stints and `fuelKgPerLap` the resolved fuel of those laps, so a rival's hidden fuel is part of the input. The time stamp `now` is added after the kept result.

- [ ] **Step 1: Failing tests:** a frame without a new lap fits no stint; a new lap fits that car's current stint only; a changed wear rate fits the stints whose start value moved; with realism on, a new lap of ours fits the rivals' stints whose fuel moved; crossover reads only the laps of one lap number; a lap dry until now turns wet with a later lap, its wetness changes, and laps the new lap cannot change are not computed again.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with the three units' folders. **Step 5:** `NOT_YET`, comparison step (9.5 s). Commit `perf(analysis): only the stint that got a lap is fitted again`.

### Task 10: Tyre pace

**Files:** Create `packages/analysis/src/tyre-pace/live.ts`; Modify `tyre-pace/{estimators,race-fit,noise-fit,refined}.ts`, `register.ts`; Test `packages/analysis/test/tyre-pace/{live,shared-noise}.test.ts`

**Interfaces:** calculator `tyre-pace-live` (`lapRowsCalculator`), output `{ laps: readonly PaceRow[] }` (a clean lap's car, number, time, fuel, compound, mid-lap wear, AI or human). `aiNoiseFit = kept((laps: readonly FitLap[], curves: readonly [ProfileId, LossCurveMs][]) => …)` in `noise-fit.ts`: the AI part both lap-noise values use; the persons' part stays per value.

- [ ] **Step 1: Failing tests:** rows equal `measureRace(slice)`'s laps on the long race; the confirmed record of a lap with the same values gives the same row objects and no fit; field and driver lap noise together run `aiNoiseFit` once; both values equal today's `noiseFit` exactly.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with `packages/analysis/test/tyre-pace/`. **Step 5:** `NOT_YET`, `SOLVES` (one unknown per lap; outliers depend on the answer), comparison step (9.8 s at minute 50, most at minute 15). Commit `perf(analysis): one lap-noise fit per new clean lap`.

### Task 11: The lap-noise restarts (spec §6)

**Files:** Modify `packages/analysis/src/tyre-pace/noise-fit.ts`; Test `packages/analysis/test/tyre-pace/restarts.test.ts`; Create `scripts/live-cost/restarts.ts`

- [ ] **Step 1: Find out.** `restarts.ts` runs every lap-noise solve of both comparison races and counts, per solve: shifted versions, versions that leave out other drivers than the unshifted fit, and the largest difference in the result when the replay is skipped. Report the numbers.
- [ ] **Step 2: Decide by them.**
  - **No version in either race leaves out other drivers, and a check cheaper than a full fit detects when one would:** replace the replay by that check, with a test that a constructed case with another driver left out still gives today's value. Comparison step, exit 0. Commit `perf(analysis): shifted lap-noise fits no longer repeat the restarts`.
  - **Otherwise:** change nothing and stop this task. The supervisor asks the user about the two options of spec §6.

### Task 12: Mistakes, noise, and the outputs that rebuild

**Files:** Modify `packages/analysis/src/{imperfection/{estimators,epsilon},mistakes/{calculator,fold},incidents/calculator,lap-times/calculator,lap-overview/calculator}.ts`, `driver-noise/*`, `race-interaction/{calculator,asof}.ts`; Test `packages/analysis/test/{mistakes,incidents,lap-times,lap-overview,imperfection,driver-noise}/output-kept.test.ts`

**Interfaces:** `MistakesOutput` gains `byLap: readonly { carId: CarId; lapNumber: number; lossMs: number; measured: boolean }[]`, which `imperfection` reads instead of every crossing. Best laps per car live in the `lap-times` accumulator. `lap-overview` becomes incremental and stores one status per lap.

- [ ] **Step 1: Failing tests:** per unit, a frame that adds nothing returns the stored lists as the same objects; another car's new lap leaves a car's list the same object; `imperfection`'s statistic from `byLap` equals today's `epsilonsOf`; an incident once settled is not looked up again; lap colours change only in the current stint; a new best lap moves the mark from the old one.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with the six units' folders. **Step 5:** `NOT_YET`, comparison step (7.5 s). Commit `perf(analysis): outputs hand on what is stored`.

### Task 13: The small refined values

**Files:** Create `live.ts` in `packages/analysis/src/{fuel,session-levels,track-evolution,race-hazard,race-start,pit-stop,driver-pace,car-pace}/`; extend `wear-factors/live.ts` and `incident-rates`; Test `packages/analysis/test/<unit>/live.test.ts` each

**Interfaces:** each `live.ts` exports `<unit>LiveCalculator`, `<unit>LiveAsOf(view)` and its `statistic`, as `wear-factors/live.ts` does, built with `lapRowsCalculator` wherever it stores a row per lap. Rows or sums per car slot, compound and role; `race-start` closes its rows after lap 2; the track base lap and the fuel and evolution fits keep sums.

- [ ] **Step 1: Failing test per unit:** the statistic from the fold equals `measure(slice)` on the long race, within 1e-9 for sums; a confirmed record replaces its provisional one in the sums.
- [ ] **Step 2:** FAIL. **Step 3:** Implement one unit per commit (`perf(analysis): <unit> from stored sums`). **Step 4:** PASS, with the unit's folder. **Step 5:** `NOT_YET`; comparison step once, after the last unit.

### Task 14: Strategy starting point, scoring, and the limits

**Files:** Modify `packages/analysis/src/shared/strategy-input/input.ts`, `packages/analysis/src/forecast-score/job.ts`, `apps/bridge/src/features/feature.ts`, `features/forecast-score/register.ts`, `cli/serve.ts`, `cli/commands/score.ts`, `packages/analysis/test/growth.test.ts`, `apps/bridge/test/live-cost.budget.test.ts`; Test `packages/analysis/test/shared/strategy-input/live-start.test.ts`, `apps/bridge/test/features/served-features.test.ts`, `apps/bridge/test/cli/score-once.test.ts`

**Interfaces, produces:**
- `STRATEGY_INPUT_READS` names every unit of `FORECAST_UNITS` as a calculator it reads; `startOf(view)` takes their live outputs and no longer calls `runAsOf`. The built starting point is kept, so the four jobs of one frame share it.
- `Feature.offlineOnly?: true`, set by `forecast-score`. `servedFeatures(features)` drops such a feature's jobs and topics and keeps its config, which strategy needs. `serve.ts` uses it.
- `pitwall score`: a first replay without features counts the leader laps; the second subscribes `forecastScore.report` at the last one, so nothing is computed before and the job runs once.
- `forecast-score/job.ts` builds its past moments with `runAsOfSeries` (one pass over the race) instead of `runAsOf` per moment.

- [ ] **Step 1: Failing tests:** the starting point from live outputs equals today's `runAsOf` one at every leader lap of the long race; where a unit's live output is older than the frame, its trigger is corrected (spec §5), not the expectation; four prepares on one view build the start once; `servedFeatures` has no `forecast-score` job but its config entries; the report of `score` on a race segment equals today's, with one job run; the job's moments from `runAsOfSeries` equal those from `runAsOf`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, with `packages/analysis/test/{strategy,pit-sweep,undercut,sc-call}/` (the supervisor runs these). **Step 5:** Comparison step; commit `perf: one strategy starting point, scoring once and only offline`.
- [ ] **Step 6: The limits.** `NOT_YET` is empty and removed; `it.fails` goes from the speed test. `pnpm vitest run -c vitest.budget.config.ts apps/bridge/test/live-cost.budget.test.ts`, expected PASS with default and with learned profiles.
- [ ] **Step 7: Only if learned profiles miss a limit:** stop and report to the user with the per-unit table of `measure.ts`. Task 3a has already taken out the repeated inversions.
- [ ] **Step 8:** Supervisor: `pnpm check`, then `pnpm test:acceptance`. Update the inventory with the new times. Delete `scripts/live-cost/{outputs,compare,restarts}.ts` with their test: they serve this comparison only; `measure.ts` stays.

## Order

1, 2, 3, 3a in turn. Then 4, 5. Then 6 → 7; 8, 9 and 10 → 11 do not depend on each other. Then 12, 13, 14.
Two parts come later than in the spec's §8: the strategy starting point (14), because it reads the live outputs of units that Tasks 9 and 12 change, and the outputs (12), because they cost only 3 s and `imperfection` needs the new `mistakes` output in the same task.

## Existing systems this builds on

| Existing | In this plan |
|---|---|
| `liveFrom` and the live units `wear-factors-live`, `mistakes`, `race-interaction-zones` | the pattern for every unit, not a new one |
| `ChainIndex.joints` (inverses kept per snapshot for values that share a closure) | Task 3a extends the same index to the single values |
| `Memo` in `shared/refine` (results per run snapshot) | stays: it holds what depends on the snapshot alone; `kept` holds what also depends on the race |
| `runAsOf`, `runAsOfSeries` | stay for scoring and past frames; the live strategy start no longer uses them |
| The determinism hash | stays: it says only whether two runs are identical, not where they differ or by how much |
| `feed-pipeline.budget.test.ts` (5 s of a race) and the budgets per unit | stay: they find a slow frame; the new test finds growth over a whole race |
| Two hand-made caches in `race-forecast` (`lapPointsOf`, `curvesOf`) | stay: they hang on the track or the model, not on the race so far |
