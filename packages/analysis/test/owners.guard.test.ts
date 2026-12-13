// The owners guard (SP4.3c spec §5.8, contract C43, C87): one row per owner of a judgement; only the owner (and the
// readers its row allows) reads the raw source of that judgement. A row fails when another unit declares the source in
// its `reads` or imports the owner's private module. The units are every feature of the generated catalogue
// (`catalogue.generated.json`, `pnpm gen`) with its calculators' and jobs' `reads`, every analysis unit folder and every
// entry of `shared/`, each with the modules its source files import. Every owner task adds its row (plan, "Guards").
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JOBS } from './units.ts';

/** The part of the catalogue (`Catalogue` of the contracts package, which analysis may not import, C1) the guard reads. */
type Catalogue = {
  features: Array<{ name: string; analysisFolder?: string; calculators: Array<{ id: string; reads: string[] }>; jobs: string[] }>;
};

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ANALYSIS_SRC = join(ROOT, 'packages', 'analysis', 'src');
const CATALOGUE_FILE = join(ROOT, 'catalogue.generated.json');

/**
 * A unit as the guard sees it: its name (a feature or analysis folder, or `shared/<entry>`), its analysis folder or
 * file (repo-relative) if any, what it declares in `reads` (a calculator dependency as `calculator:<id>`), and every
 * module its source files import (a relative import as the repo-relative path of the file, a package as its specifier).
 */
type UnitDecl = { unit: string; folder: string | undefined; reads: readonly string[]; imports: readonly string[] };

/** One owner of a judgement: `source` says whether a unit reads the judgement's raw source; only `owner` and `allowed` may. */
/** A rating difference multiplied in code: `β * (pace - paceRef)` or `(r - rRef)` against a reference rating (B11FIX). */
const RATING_DEFAULT_FORMULA = /\*\s*\(\s*[\w.]+\s*-\s*[\w.()]*[Rr]ef\b/;

type OwnerRow = { judgement: string; owner: string; source: (unit: UnitDecl) => boolean; allowed: readonly string[] };

/** `text` without its comments (line and block), so a doc comment that names a field is no read of it. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** Whether the code (comments left out) of a unit's source files names one of `names` as an identifier. */
function codeNames(unit: UnitDecl, names: readonly string[]): boolean {
  if (unit.folder === undefined) return false;
  const pattern = new RegExp(`\\b(?:${names.join('|')})\\b`);
  return sourceFiles(join(ROOT, unit.folder)).some((file) => pattern.test(codeOf(readFileSync(file, 'utf8'))));
}

/** Whether the code (comments left out) of a unit's source files matches `pattern`. */
function codeMatches(unit: UnitDecl, pattern: RegExp): boolean {
  if (unit.folder === undefined) return false;
  return sourceFiles(join(ROOT, unit.folder)).some((file) => pattern.test(codeOf(readFileSync(file, 'utf8'))));
}

/**
 * The leader taken from the raw order: a car state's `position === 1` (the live timing) or a lap record's
 * `positionAtEnd === 1`, compared either way.
 */
const LEADER_BY_POSITION = /\bposition(?:AtEnd)?\s*[!=]==?\s*1\b|\b1\s*[!=]==?\s*\w+\.position(?:AtEnd)?\b/;

/** A fresh-set predicate: a set's wear compared with 0 (new), either way round. */
const FRESH_SET = /\.wearPct\s*[!=]==?\s*0(?![\d.])|(?<![\d.])0\s*[!=]==?\s*[\w.]+\.wearPct\b/;

/** The laps-to-limit rule: the limit less the wear, or the limit over a rate (`limitPct - …`, `limitPct / …`). */
const LAPS_TO_LIMIT = /\blimitPct\s*[-/]/;

/** A numeric literal 70 (not part of another number: `0.70`, `170`, `70_000`, `7.0` stay out). */
const LITERAL_70 = /(?<![\w.])70(?![\w.])/;

/**
 * A car's pace from its laps: a lap time less a fuel term (degradation's `gammaMsPerKg`, the lap model's `fuelMsPerKg`)
 * or less a field median of the laps (`fieldMedian`), on one line of code.
 */
const PACE_FROM_LAPS = /\blapTimeMs\s*-[^;\n]*\b(?:gammaMsPerKg|fuelMsPerKg|fieldMedian)\b/;

/** A lap record of the leader taken by index: `<…>lap(s)[leader]` or `<…>lap(s)[order[0]]` (a stand-in lap of its own). */
const LAP_OF_LEADER = /\b\w*[Ll]aps?\s*\[\s*(?:leader|order\s*\[\s*0\s*\])\s*\]/;

/**
 * A dry pace from the slick medians: a field median of slick laps read (`medianMs.slick`, crossover's medians per type)
 * as a reference, or crossover's `dryRefOf` (SP4.3c Task 14, O3, B3).
 */
const DRY_PACE_FROM_MEDIANS = /\bmedianMs\.slick\b|\bdryRefOf\b/;

/**
 * Reading "rain coming" from the forecast samples: the samples ahead filtered by their offset (`offsetMs >= 0`) or a
 * rain chance held against a threshold (`rainPct >= …`) (SP4.3c Task 14, O3a).
 */
const RAIN_FROM_SAMPLES = /\boffsetMs\s*>=?\s*0(?![\d.])|\brainPct\s*>=/;

/** The weather path's dynamics: the wetness a rain lap adds, a dry lap takes and the ceiling (SP4.3c Task 14, O3b). */
const WETNESS_DYNAMICS = ['WETNESS_RISE_MS_PER_LAP', 'WETNESS_FALL_MS_PER_LAP', 'WETNESS_MAX_MS'];

/** The pass curve evaluated: its slope times an advantage (`slopePerMs * …`), as `race-forecast`'s copy did (SP4.3c Task 15, O13). */
const PASS_CURVE = /\bslopePerMs\s*\*/;

/**
 * A burn per lap computed from a fuel load: a `burn…` assigned a fuel divided by something (`burn = fuelKg / n`,
 * `burnKg[c] = … fuelKg[c] … / lapsLeft`), the three `fuel ÷ laps left` formulas (SP4.3c Task 15, O15).
 */
const BURN_FROM_FUEL = /\bburn\w*(?:\[[^\]\n]*\])?\s*=(?!=)[^;\n]*\bfuel\w*[^;\n]*\//;

/**
 * A stop's cost taken from the raw loss: a pit loss read by condition (`pitLossMs.green`, `pitLossMs[condition]`; the
 * track file's `defaults.pitLossMs` left out, it is `pit-loss`'s and `forecast-field`'s source), as the DP's
 * `stopCostMs`, its rain threshold and `trafficOf` did (SP4.3c Task 17, O8).
 */
const STOP_COST_FROM_LOSS = /(?<!defaults\.)\bpitLossMs\s*(?:\.\s*(?:green|vsc|sc|inLapShare)\b|\[)/;

/**
 * The stop model's terms: the double stack and `rejoin`'s private rule (SP4.3c Task 17, O8); the human saving is gone
 * (simulator switch Task F2: a human's stop is its own role's in `stop-cost`, R87).
 */
const STOP_MODEL_TERMS = ['DOUBLE_STACK_MS', 'passedBy'];

/**
 * A rival's plan read raw (SP4.3c Task 18, O9): the starting point's window and plan fields (`stopLow`, `stopMid`,
 * `stopHigh`, and the proposed `nextOdds`, `typeSwitch`), or rival-stops' window, odds and switch read from its output
 * (`midLap`, `nextCompound.value`, `switchLap`).
 */
const RIVAL_PLAN_NAMES = ['stopLow', 'stopMid', 'stopHigh', 'nextOdds', 'typeSwitch', 'midLap', 'switchLap'];
const RIVAL_ODDS_READ = /\bnextCompound\s*\.\s*value\b/;

/**
 * Decoding a neutralisation's kind itself (SP4.3c Task 4, O6): the detail of a `neutralised` span (`NeutralisedDetail`:
 * its car, SC or VSC, and its stages), a span's kind compared with `'neutralised'` or a kind with `'suspended'`, or an own
 * table of the neutralising kinds per session-phase sub-machine (`'session-phase-race': [ … ]`). An incident's or a
 * trigger's kind `'neutralised'` (`c.kind`, `t.kind`) is no span kind.
 */
const NEUTRALISATION_DECODE =
  /\bNeutralisedDetail\b|\bspans?\w*\s*\.\s*kind\s*[!=]==?\s*'(?:neutralised|suspended)'|\bkind\s*[!=]==?\s*'suspended'|'suspended'\s*[!=]==?\s*[\w.]*\bkind\b|'session-phase-(?:race|qualifying|practice)'\s*:\s*\[/;

/**
 * A time-loss exclusion built by a unit itself (SP4.3c Task 4, O6, B6): a function returning a `TimeLossExcluded`, a
 * lambda handed to `timeLossEvents` in place of `timeLossExcludedOf`, or the car-location kinds of no time loss
 * (`'pitLane'`, `'garage'`).
 */
const TIME_LOSS_EXCLUSION = /\)\s*:\s*TimeLossExcluded\b|\btimeLossEvents\s*\([^;]*=>|'(?:pitLane|garage)'/;

/**
 * "Owes a second dry compound" judged by a unit itself (SP4.3c Task 7, O11, B4): the count of distinct dry compounds
 * held against two (`.size < 2`), or the compound-rule span's `required` / `waived` held against a rule.
 */
const SECOND_DRY_COMPOUND = /\.size\s*(?:<=?|>=?)\s*2(?![\d.])|\brule\w*\s*[!=]==?\s*'(?:required|waived)'/;

/**
 * The reference pace before an event taken by a unit itself (SP4.3c Task 7, O12, B11): the last laps of a window before
 * a lap (`.filter((l) => l.lapNumber < lap).slice(-window)`), or `pit-loss`'s deleted `referenceLaps` window.
 */
const REFERENCE_PACE = /\blapNumber\s*<\s*[\w.]+\s*\)\s*\.slice\(\s*-|\breferenceLaps\b/;

/** Personal and session bests (SP4.3c Task 7, O14): a lap's class for a best read (`lap-classes`' `forBest`). */
const BEST_NAMES = ['forBest'];

/**
 * The wear at the game's life span computed (SP4.3c Task 8, O16, B1): a rate times the life span, either way round
 * (`rate * lifeSpan`, `gameLifeSpanLaps * …`).
 */
const WEAR_AT_LIFE_SPAN = /\b\w*[Ll]ifeSpan\w*(?:\s*\.\s*value)?\s*\*|\*\s*[\w.]*\b\w*[Ll]ifeSpan\w*\b/;

/**
 * The rejoin ghost's map point (SP4.3c O18): where a car was its stop cost ago (`now - lossMs`, `sessionTime - …lossMs`)
 * or a ghost's `mapPoint`.
 */
const GHOST_POINT = /\b(?:now|sessionTime)\s*-\s*[\w.]*\blossMs\b/;
const GHOST_NAMES = ['mapPoint'];

/**
 * The worst-corner pick of `tyre-model`'s wear rates (SP4.3c Task 25g, ruling R64): a compound term's corner rates
 * destructured (`{ fl, fr, rl, rr } = terms.wearRatePct`) or read by corner name (`wearRatePct.fl`) to pick from them.
 */
const WORST_CORNER_RATE = /\{\s*fl\s*,\s*fr\s*,\s*rl\s*,\s*rr\s*\}\s*=\s*[\w?.]*\bwearRatePct\b|\bwearRatePct\s*\.\s*(?:fl|fr|rl|rr)\b/;

/** `gaps`' leader lap re-exported by a unit other than its owner (SP4.3c Task 25g: `shared/neutralised.ts`' re-export is deleted). */
const LEADER_LAP_REEXPORT = /\bexport\s*\{[^}]*\bleaderLapAt\b[^}]*\}\s*from\b/;

/**
 * A crossing's share of its lap: a ratio over `(<lap>.completedAt - …)`, the lap's time from its line crossing
 * (`(ak - start) / (l.completedAt - start)`, or its complement `(l.completedAt - ak) / (l.completedAt - start)`).
 */
const CROSSING_LAP_SHARE = /\)\s*\/\s*\(\s*[\w.]+\.completedAt\s*-/;

/**
 * The pit-exit boundary search: the car's pit-lane or garage coverage (`pitAwayCoverage`) read to find the out-lap's
 * first crossing after pit exit.
 */
const PIT_EXIT_SEARCH = ['pitAwayCoverage'];

/**
 * R83's queue rule (FIXRUN5 review finding 2): the car ahead taken as the car one position ahead (`positionAtEnd - 1`),
 * or a gap to the car ahead taken from line crossings (`<lap>.completedAt - ahead…`).
 */
const QUEUE_RULE = /\bpositionAtEnd\s*-\s*1\b|\bcompletedAt\s*-\s*\w*[Aa]head\w*\b/;

/** A unit's own queue-state function (`function queueStates`, `const queueStates =`). */
const OWN_QUEUE_STATES = /\bfunction\s+queueStates\b|\b(?:const|let)\s+queueStates\s*=/;

/**
 * The stop mixture's mean (R87; FIXRUN5 review finding 1): a `StopTimeMixture`'s levels summed (`levelMs.reduce(`) or
 * its probabilities read by index (`probabilities[i]`).
 */
const MIXTURE_MEAN = /\blevelMs\s*\.\s*reduce\s*\(|\bprobabilities\s*\[\s*[A-Za-z_]\w*\s*\]/;

/** A stationary time drawn from the mixture (simulator switch P1, review A16): its jitter read (`<mixture>.jitterMs`). */
const STATIONARY_DRAW = /\.\s*jitterMs\b/;

/**
 * A set's usable life read as the set's field (`<set>.usableLifeLaps`, or destructured from a set), not the race model's
 * context field of that name (`ctx.usableLifeLaps`, `context.usableLifeLaps`; simulator switch P1, review A16).
 */
const SET_USABLE_LIFE = /(?<!\b(?:ctx|context)\s*)\.\s*usableLifeLaps\b|\{[^{}]*\busableLifeLaps\b[^{}]*\}\s*=(?![=>])/;

/** The wet term's config keys (`forecast-field`'s; R92): read only by `wetParamsOf`. */
const WET_PARAM_KEYS = ['interOffsetMs', 'wetOffsetMs', 'interMsPerWetnessMs', 'wetMsPerWetnessMs'];

/** A unit's own definition of one of `names` (`function name`, `const name =`): an owner function defined anywhere else is a copy. */
const definitionOf = (names: readonly string[]): RegExp => new RegExp(`\\bfunction\\s+(?:${names.join('|')})\\b|\\b(?:const|let|var)\\s+(?:${names.join('|')})\\s*=`);

/**
 * Units a row names that a task of the simulator switch creates (`shared/race-model`, Task B): unknown to the guard until
 * their folder exists. Emptied by Task Y.
 */
const PENDING_UNITS: ReadonlySet<string> = new Set(['shared/race-model']);

/** `code` without its string and template literals (a note that quotes "70" is no literal of the limit). */
const withoutStrings = (code: string): string => code.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");

/** Whether the code of a unit's source files, comments and strings left out, matches `pattern`. */
function literalMatches(unit: UnitDecl, pattern: RegExp): boolean {
  if (unit.folder === undefined) return false;
  return sourceFiles(join(ROOT, unit.folder)).some((file) => pattern.test(withoutStrings(codeOf(readFileSync(file, 'utf8')))));
}

/** The owners (spec §5.2–§5.3); each owner task adds its row. */
const OWNERS: OwnerRow[] = [
  // SP4.3c Task 5 (O7): which laps count is `lap-classes`' (`isNeutralisedLap`, `touchesNeutralisation`); no other unit
  // reads a lap record's SC or VSC share itself. Expressed by name: `lap-classes` has no private module to import.
  { judgement: 'lap counts', owner: 'lap-classes', source: (u) => codeNames(u, ['scShare', 'vscShare']), allowed: [] },
  // SP4.3c Task 6 (O10): gaps, the order and the leader's progress now are `gaps`' (`intervals`, `leaderProgress`); no
  // other unit finds the leader now in the raw order (the live timing's position, a lap record's position at its end).
  // `forecast-score` scores past races lap by lap from their stored laps (`forecasts.ts`), not the race now.
  { judgement: 'gaps and order now', owner: 'gaps', source: (u) => codeMatches(u, LEADER_BY_POSITION), allowed: ['forecast-score'] },
  // SP4.3c Task 12 (O1, spec §5.2): tyre rates, offsets and availability are `tyre-model`'s; no other unit reads the
  // game's tyre sets (the live state's `tyres.sets`, a lap record's `tyreSets`, or their fields). `track-wetness` may,
  // only for the slick delta as a wetness reading (O3, research 22 §1.9); `degradation` may, only for its filter prior
  // through `shared/tyre-prior.ts` (the plan's interface: the game's usable life and loss per %, no unit read).
  {
    judgement: 'tyre rates, offsets and availability',
    owner: 'tyre-model',
    source: (u) => codeNames(u, ['tyreSets', 'fittedIdx', 'lapDeltaMs', 'lifeSpanLaps', 'tyres\\.sets', 'setsNow']) || codeMatches(u, SET_USABLE_LIFE),
    // `forecast-score` only writes `setsNow: null` into the past views it builds (a past frame has no sets now).
    // `shared/tyre-prior.ts` holds the shared rules over the sets (fix round 2: the fresh-set pick, the game's loss).
    // Simulator switch P1 (review A16): a set's usable life is read as a set's field (`SET_USABLE_LIFE`), so the race
    // model's context field of that name (`ModelContext.usableLifeLaps`, filled through `tyre-model`'s `usableLifeOf`)
    // is no read of the sets.
    // race model E12 (math §2.2), E3 (math §3.2): `wear-factors` measures wear against the fitted set's 70 / usableLife,
    // `tyre-pace` the game's stated deltas of the sets (the race model's
    // replacement of tyre-model's rates; contract preface: the replaced code stays until the migration).
    // Simulator switch A (ruling Q2 a): `shared/model-values`' `rolesOf` reads each set's visual and actual compound only, to
    // name the tyre role behind soft, medium and hard (no rate, offset or availability).
    allowed: ['track-wetness', 'degradation', 'forecast-score', 'shared/tyre-prior.ts', 'wear-factors', 'tyre-pace', 'shared/model-values'],
  },
  // SP4.3c Task 12 fix round 2 (C43): `degradation` reads the game's sets only through `shared/tyre-prior.ts`: it hands
  // a lap record's `tyreSets` over and names no field of a set (its usable life, its delta, the fitted index).
  {
    judgement: "the game's set fields (degradation through shared/tyre-prior)",
    owner: 'tyre-model',
    source: (u) => codeNames(u, ['lapDeltaMs', 'fittedIdx', 'lifeSpanLaps']) || codeMatches(u, SET_USABLE_LIFE),
    // simulator switch S2: `setsAsOf` (shared/model-values) rebuilds `setsNow` (its fitted index) from the laps' recorded sets
    allowed: ['shared/tyre-prior.ts', 'shared/model-values', 'track-wetness', 'wear-factors', 'tyre-pace'],
  },
  // SP4.3c Task 12 fix round 2 (C43): which set is fresh (new, `wearPct === 0`) is decided by `tyre-model` and the shared
  // pick `bestFreshSet` of `shared/tyre-prior.ts` alone.
  { judgement: 'the fresh-set pick', owner: 'tyre-model', source: (u) => codeMatches(u, FRESH_SET), allowed: ['shared/tyre-prior.ts'] },
  // SP4.3c Task 12 fix round 2 (C43): laps to the wear limit ((limit − wear) / rate, 0 at or past it) are computed by
  // `lapsToLimitOf` of `shared/tyre-prior.ts` alone; tyre-model and tyre-life call it.
  // Simulator switch P1 (review B8): `shared/race-model`'s `lapsToLimitFrom` is the one owner of the stint limit on the
  // race model (the worst corner's mean × share against `limitPct`); it may take the rule itself.
  { judgement: 'laps to the limit', owner: 'shared/tyre-prior.ts', source: (u) => codeMatches(u, LAPS_TO_LIMIT), allowed: ['shared/race-model'] },
  // SP4.3c Task 12 fix round 2 (C47, C3): the wear limit 70 % is `tyre-model`'s config key `limitPct` alone; no other
  // unit has a literal 70 in its code (strings and comments left out).
  // race model E12: `shared/tyre-prior.ts` holds the game's usable-life wear % (`GAME_USABLE_LIFE_WEAR_PCT`), the one
  // literal beside tyre-model's config key; `wear-factors` imports it.
  { judgement: 'the wear limit literal', owner: 'tyre-model', source: (u) => literalMatches(u, LITERAL_70), allowed: ['shared/tyre-prior.ts'] },
  // SP4.3c Task 13 (O2, spec §5.3): a car's pace (the fuel-corrected base pace, its line, the residuals) is
  // `degradation`'s; no other unit takes a pace from lap times less fuel or less a field median of the laps
  // (`forecast-field`'s raw-lap fallback and `race-interaction`'s own residuals are deleted).
  { judgement: "a car's pace", owner: 'degradation', source: (u) => codeMatches(u, PACE_FROM_LAPS), allowed: [] },
  // SP4.3c Task 13 fix round 2 (R47, C43): which car's lap stands in for a car without a lap is `degradation`'s (its
  // field `standIn`, `fromCarId`); no other unit takes the leader's lap record (`newestLap[leader]`, `laps[order[0]]`).
  { judgement: "which car's lap stands in", owner: 'degradation', source: (u) => codeMatches(u, LAP_OF_LEADER), allowed: [] },
  // SP4.3c Task 14 (O3, B3): the dry pace (the dry reference) is `track-wetness`'s; no other unit takes one from the slick
  // medians (`crossover`'s `dryRefOf` is deleted: it reads `track-wetness`'s reference and 110 % line).
  { judgement: 'dry pace', owner: 'track-wetness', source: (u) => codeMatches(u, DRY_PACE_FROM_MEDIANS), allowed: [] },
  // SP4.3c Task 14 (O3a): "rain coming" (one threshold), the highest chance per lap and the samples ahead are
  // `rain-outlook`'s; no other unit filters the forecast samples or holds a rain chance against a threshold (`weather`'s
  // filter and `strategy`'s `rainCandidatePct` are deleted).
  { judgement: 'rain coming', owner: 'rain-outlook', source: (u) => codeMatches(u, RAIN_FROM_SAMPLES), allowed: [] },
  // SP4.3c Task 14 (O3b, spec §5.4a): the weather path (rain chance → wetness per lap) is `weather-paths`'; no other unit
  // holds the wetness dynamics (`race-monte-carlo`'s own timeline is moved, the MC calls `weatherPath`).
  { judgement: 'weather path', owner: 'weather-paths', source: (u) => codeNames(u, WETNESS_DYNAMICS), allowed: [] },
  // Simulator switch P1 (R92, review A16): the wet term's values (the wet types' dry offsets, the wetness slopes) are
  // `shared/forecast-field`'s one owner `wetParamsOf` (`wet-params.ts`); no other unit reads their config keys. The lap
  // formula adds the term (`lapFormulaMs`); SP4.3c Task 15's row on `lap-model`'s `typeTermMs` is gone with that code
  // (Task C). `tyre-model`'s inter and wet type modules read the offsets until they read `wetParamsOf`.
  { judgement: 'the wet values', owner: 'shared/forecast-field', source: (u) => codeNames(u, WET_PARAM_KEYS), allowed: ['tyre-model'] },
  // SP4.3c Task 15 (O13): "can a car pass" is `race-interaction`'s one pass curve (`passChance`, its fit); no other unit
  // evaluates the curve (`race-forecast`'s copy is deleted; `battle`'s fixed margin gives way to the chance).
  { judgement: 'the pass curve', owner: 'race-interaction', source: (u) => codeMatches(u, PASS_CURVE), allowed: [] },
  // SP4.3c Task 15 (O15): the burn the simulators use is `shared/fuel-burn.ts`' through the starting point; no other
  // unit computes a burn from a fuel load (`race-forecast/field.ts`, `strategy-dp/state.ts`).
  { judgement: 'the fuel burn', owner: 'shared/fuel-burn.ts', source: (u) => codeMatches(u, BURN_FROM_FUEL), allowed: [] },
  // SP4.3c Task 17 (O8, B8): the rejoin of a stopper (double stack, pit-exit yield) is `race-forecast`'s (`stopperRejoin`);
  // the stop's cost is `stop-cost`'s (`rejoinLossMs`, simulator switch Tasks F, F2); no other unit prices a stop from the raw loss
  // or holds the model's terms (`rejoin`'s private rule, the DP's inline costs and `trafficOf`'s rejoin are deleted).
  { judgement: 'rejoin of a stopper', owner: 'race-forecast', source: (u) => codeMatches(u, STOP_COST_FROM_LOSS) || codeNames(u, STOP_MODEL_TERMS), allowed: [] },
  // SP4.3c Task 18 (O9, O5): a rival's plain policy (next stop lap, compound, tyre-type switch) is
  // `race-monte-carlo/rivals`' (`rivalPlainPolicy`, from rival-stops through the starting point); no other unit builds
  // one from the window, the odds or the switch (`dp-input.ts`' `plainRoad` policies and forecast-score's
  // `forecastPolicies` call it). `rival-stops` writes them, `shared/forecast-field` maps them onto the starting point.
  // `strategy` reads only the window's mid lap for its mirror candidates (`candidates.ts`; an open question in the
  // Task 18 test report: the mirror is our plan, not a rival's).
  {
    judgement: 'rival policy',
    owner: 'race-monte-carlo',
    source: (u) => codeNames(u, RIVAL_PLAN_NAMES) || codeMatches(u, RIVAL_ODDS_READ),
    allowed: ['rival-stops', 'shared/forecast-field', 'strategy'],
  },
  // SP4.3c Task 18 (O5): a car's tyre-type switch is `rival-stops`' (`switchLap`, `switchTo`), read from `tyre-model`'s
  // per-type delta (`typeDeltaMs`, which `tyre-model` writes); no other unit reads the delta (`race-monte-carlo/rivals`'
  // first-faster rule is the lap model's fallback, not the delta). Expressed by name.
  { judgement: 'the tyre-type switch', owner: 'rival-stops', source: (u) => codeNames(u, ['typeDeltaMs']), allowed: ['tyre-model'] },
  // SP4.3c Task 4 (O6): decoding the neutralisation kinds from the session-phase spans is `shared/neutralised.ts`'
  // (`isNeutralisation`, `neutralisationKind`, `isEnding`, `openNeutralisation`, `lastNeutralisation`); no other unit
  // matches these span kinds or reads their detail itself. `incidents`' behaviour table maps the kinds (C44: a row per
  // kind, keyed, never compared) and is no match.
  { judgement: 'neutralisation kind', owner: 'shared/neutralised.ts', source: (u) => codeMatches(u, NEUTRALISATION_DECODE), allowed: [] },
  // SP4.3c Task 4 (O6, B6): the time-loss exclusion is `shared/neutralised.ts`' `timeLossExcludedOf` (membership through
  // the projection module, C26); every caller of `timeLossEvents` passes it, none builds its own.
  { judgement: 'the time-loss exclusion', owner: 'shared/neutralised.ts', source: (u) => codeMatches(u, TIME_LOSS_EXCLUSION), allowed: [] },
  // SP4.3c Task 7 (O11, B4): whether a car owes a second dry compound is `shared/compound-rule.ts`'
  // (`owesSecondDryCompound`); `pit-window` and `rival-stops` call it.
  // B11FIX (batch 11 review, C43/C62a): the AI drivers' rating default `driver-pace.ratingGuess · (ratings.pace −
  // ratings.paceRef)` (R60, R70) is `shared/rating-default.ts`' `aiRatingDefault`; car-pace, driver-pace and the bridge's
  // declared default call it, none multiplies a rating difference itself.
  { judgement: "the AI drivers' rating default", owner: 'shared/rating-default.ts', source: (u) => codeMatches(u, RATING_DEFAULT_FORMULA), allowed: [] },
  { judgement: 'owes a second dry compound', owner: 'shared/compound-rule.ts', source: (u) => codeMatches(u, SECOND_DRY_COMPOUND), allowed: [] },
  // SP4.3c Task 7 (O12, B11): the reference pace before an event (its window of pace laps) is `pace-delta`'s
  // (`referencePaceMs`, `paceDeltaAround`); `pit-loss/loss.ts`' own median reference is deleted, it calls `referencePaceMs`.
  // Race model F6: `mistakes`' per-mini-sector reference (the 20th percentile of a car's own segment times over its last
  // clean green laps) is its own judgement, not a lap pace around an event; its output names it `referenceLaps`.
  { judgement: 'the reference pace before an event', owner: 'pace-delta', source: (u) => codeMatches(u, REFERENCE_PACE), allowed: ['mistakes'] },
  // SP4.3c Task 7 (O14): personal and session bests are `lap-times`' (`bestsOf`, `sessionBestsOf`); `lap-overview` calls
  // them. `lap-classes` writes `forBest` (which laps count, O7).
  { judgement: 'personal and session bests', owner: 'lap-times', source: (u) => codeNames(u, BEST_NAMES), allowed: ['lap-classes'] },
  // SP4.3c Task 8 (O16, B1): the wear a corner reaches at the game's life span is `tyre-wear`'s (`wearAtLifeSpanPct`); no
  // other analysis unit multiplies a rate by the life span (the display's multiplication is deleted, C65; the UI is
  // outside this guard).
  { judgement: 'wear at the life span', owner: 'tyre-wear', source: (u) => codeMatches(u, WEAR_AT_LIFE_SPAN), allowed: [] },
  // SP4.3c O18 (spec §5.7): the rejoin ghost's map point ("now − loss" every frame, the loss `rejoin`'s stop cost) is
  // `rejoin-ghost`'s; `rejoin` keeps its order on crossings and has no map point.
  { judgement: "the rejoin ghost's map point", owner: 'rejoin-ghost', source: (u) => codeMatches(u, GHOST_POINT) || codeNames(u, GHOST_NAMES), allowed: [] },
  // SP4.3c Task 25g (ruling R64, C43): the wear rate at a compound's worst corner is `tyre-model`'s pick (`worstWearRate`
  // from its index); `forecast-field` calls it, its own `worstRateOf` is deleted. `tyre-life` reads each corner's rate
  // by a corner variable (its corners), which is no pick.
  { judgement: 'the worst-corner wear rate', owner: 'tyre-model', source: (u) => codeMatches(u, WORST_CORNER_RATE), allowed: [] },
  // SP4.3c Task 25g: the leader's lap at a frame is `gaps`' (`leaderLapAt`, O10); no other unit re-exports it
  // (`shared/neutralised.ts`' re-export "only for the tests" is deleted; the tests import it from `gaps`).
  { judgement: "the leader's lap at a frame (re-export)", owner: 'gaps', source: (u) => codeMatches(u, LEADER_LAP_REEXPORT), allowed: [] },
  // Race model B15FIX (C43; X1 round 2 ruling Q1 b; design §8): the out-lap's pit-exit boundary and its lap share are
  // `shared/pit-stretch`'s (`pitExitSegmentOf`, `lapSharesBefore`); no unit searches crossings for the first boundary
  // after pit exit itself (the lane coverage read for it) or takes a crossing's share of its lap itself. tyre-warmup
  // calls the helper (taking `1 − share`); its `exitBoundaries` and `sharesOf` are deleted. `shared/neutralised.ts`
  // defines `pitAwayCoverage`.
  {
    judgement: "the out-lap's pit-exit boundary and its lap share",
    owner: 'shared/pit-stretch',
    source: (u) => codeNames(u, PIT_EXIT_SEARCH) || codeMatches(u, CROSSING_LAP_SHARE),
    allowed: ['shared/neutralised.ts'],
  },
  // FIXRUN5 review finding 2 (R83, run5 revision §2.2; C43, C45): a lap's queue state (its gaps to the car one position
  // ahead, whether it is in the queue, chained from the leader) is `shared/neutralised-lap`'s `queueStates`; race-hazard's
  // measure and the closure call it, neither takes the car ahead or a gap to it itself.
  { judgement: "a lap's queue state", owner: 'shared/neutralised-lap', source: (u) => codeMatches(u, QUEUE_RULE) || codeMatches(u, OWN_QUEUE_STATES), allowed: [] },
  // FIXRUN5 review finding 1 (R87; C43): a stop's parts (its lane parts, the stationary part: the mixture's mean plus
  // the wait, the out-lap's remainder) are `stop-cost`'s (`stopCostOverLaps`); no reader takes the mixture's mean itself.
  // `pit-stop` owns the mixture (`probabilities`, `routineReference` on the learning side). Simulator switch P1 (review
  // A16): `stop-cost`'s `meanStationaryMs` and `drawStationaryMs` are the mean and the one level draw (with its jitter);
  // the simulator and `pit-losses` call them.
  { judgement: "the stop mixture's mean and draw", owner: 'stop-cost', source: (u) => codeMatches(u, MIXTURE_MEAN) || codeMatches(u, STATIONARY_DRAW), allowed: ['pit-stop'] },
  // Simulator switch P1 (review A16, B8, B14): the race model's owner functions are defined by their owners only (no copy):
  // `tyre-model`'s usable life and corner shares, `stop-cost`'s stationary mean, draw and loss to pit exit,
  // `shared/forecast-field`'s wet values, `shared/race-model`'s stint limit. Their raw-source rows join as the code lands.
  // `wear-factors` has a `usableLifeOf(lap)` of its own (a lap's fitted set's life, E13 Q1 a): another function of the name.
  { judgement: "tyre-model's race-model functions", owner: 'tyre-model', source: (u) => codeMatches(u, definitionOf(['usableLifeOf', 'cornerShareOf'])), allowed: ['wear-factors'] },
  { judgement: "stop-cost's race-model functions", owner: 'stop-cost', source: (u) => codeMatches(u, definitionOf(['meanStationaryMs', 'drawStationaryMs', 'rejoinLossMs'])), allowed: [] },
  { judgement: 'the wet values function', owner: 'shared/forecast-field', source: (u) => codeMatches(u, definitionOf(['wetParamsOf'])), allowed: [] },
  { judgement: 'the stint limit on the race model', owner: 'shared/race-model', source: (u) => codeMatches(u, definitionOf(['lapsToLimitFrom'])), allowed: [] },
  // Out of this guard's scope (it sees the analysis units only): O1a, the lap record's tyre fields, is the engine
  // recorder's (`engine/src/recorders`, step 3, its own tests); O17's bridge side (the bridge's `humanLapCount` deleted,
  // the bridge shows `driver-noise`'s `samples`) is `apps/bridge`'s (`bridge/test/drivers`).
];

/** A path as the guard shows it: repo-relative with forward slashes. */
const shown = (path: string): string => relative(ROOT, path).split('\\').join('/');

/** Every `.ts` file under `path` (a file or a folder), sorted. */
function sourceFiles(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return path.endsWith('.ts') ? [path] : [];
  return readdirSync(path)
    .sort()
    .flatMap((name) => sourceFiles(join(path, name)));
}

/** Matches the specifier of a static `import … from`, an `export … from`, a side-effect `import '…'` and a dynamic `import('…')`. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;

/** The modules `file` imports: relative ones resolved to repo-relative paths, packages as written. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(IMPORT)].map((m) => {
    const spec = m[1] as string;
    return spec.startsWith('.') ? shown(resolve(dirname(file), spec)) : spec;
  });
}

/** Every module the source files under `path` import, sorted, each once. */
const importsUnder = (path: string): string[] => [...new Set(sourceFiles(path).flatMap(importsOf))].sort();

/** An engine `Dependency` as text: `{ calculator: id }` becomes `calculator:<id>`. */
const readText = (read: string | { calculator: string }): string => (typeof read === 'string' ? read : `calculator:${read.calculator}`);

function loadCatalogue(): Catalogue {
  if (!existsSync(CATALOGUE_FILE)) throw new Error(`${shown(CATALOGUE_FILE)} is missing: run pnpm gen`);
  return JSON.parse(readFileSync(CATALOGUE_FILE, 'utf8')) as Catalogue;
}

/** Every unit: the catalogue's features, the analysis folders without one, and each entry of `shared/`. */
function loadUnits(catalogue: Catalogue): UnitDecl[] {
  const units = new Map<string, UnitDecl>();
  for (const feature of catalogue.features) {
    const jobReads = JOBS.filter((job) => feature.jobs.includes(job.id)).flatMap((job) => job.reads.map(readText));
    const reads = [...new Set([...feature.calculators.flatMap((c) => c.reads), ...jobReads])];
    const folder = feature.analysisFolder;
    units.set(feature.name, { unit: feature.name, folder, reads, imports: folder === undefined ? [] : importsUnder(join(ROOT, folder)) });
  }
  for (const name of readdirSync(ANALYSIS_SRC).sort()) {
    const path = join(ANALYSIS_SRC, name);
    if (!statSync(path).isDirectory()) continue;
    if (name === 'shared') {
      for (const entry of readdirSync(path).sort()) {
        const unit = `shared/${entry}`;
        units.set(unit, { unit, folder: shown(join(path, entry)), reads: [], imports: importsUnder(join(path, entry)) });
      }
      continue;
    }
    if (!units.has(name)) units.set(name, { unit: name, folder: shown(path), reads: [], imports: importsUnder(path) });
  }
  return [...units.values()];
}

/** The units other than `row`'s owner and its allowed readers that read its source, each named with what it reads. */
function violations(row: OwnerRow, units: readonly UnitDecl[]): string[] {
  return units
    .filter((u) => u.unit !== row.owner && !row.allowed.includes(u.unit) && row.source(u))
    .map((u) => `${row.judgement}: ${u.unit} reads the raw source; only ${[row.owner, ...row.allowed].join(', ')} may`);
}

const UNITS = loadUnits(loadCatalogue());

describe('owners guard (spec §5.8)', () => {
  for (const row of OWNERS) {
    it(`${row.judgement}: only ${row.owner}${row.allowed.length > 0 ? ` and ${row.allowed.join(', ')}` : ''} read its raw source`, () => {
      expect(violations(row, UNITS)).toEqual([]);
    });
  }

  it('every row names a known owner and known allowed readers', () => {
    const names = new Set(UNITS.map((u) => u.unit));
    const unknownNames = OWNERS.flatMap((row) => [row.owner, ...row.allowed].filter((n) => !names.has(n) && !PENDING_UNITS.has(n)).map((n) => `${row.judgement}: ${n}`));
    expect(unknownNames).toEqual([]);
  });

  describe('the harness', () => {
    const unit = (name: string): UnitDecl | undefined => UNITS.find((u) => u.unit === name);

    it('finds every analysis unit folder and every entry of shared/', () => {
      const folders = readdirSync(ANALYSIS_SRC).filter((n) => n !== 'shared' && statSync(join(ANALYSIS_SRC, n)).isDirectory());
      for (const name of folders) expect(unit(name), name).toBeDefined();
      expect(unit('shared/neutralised.ts')?.folder).toBe('packages/analysis/src/shared/neutralised.ts');
      expect(unit('shared/forecast-field')?.folder).toBe('packages/analysis/src/shared/forecast-field');
    });

    it("takes a feature's calculators' reads from the catalogue", () => {
      expect(unit('talk-window')?.reads).toContain('spans:car-location');
    });

    it("takes a job's reads from the job: the strategy job reads the race's session phase", () => {
      expect(unit('strategy')?.reads).toEqual(expect.arrayContaining(['spans:session-phase-race', 'spans:car-activity-race']));
    });

    it('resolves relative imports to repo-relative files and keeps packages as written', () => {
      const imports = unit('driver-noise')?.imports ?? [];
      expect(imports).toContain('packages/analysis/src/shared/stint-laps.ts');
      expect(imports).toContain('@pitwall/domain');
      expect(imports.some((i) => i.startsWith('./') || i.startsWith('../'))).toBe(false);
    });

    it('codeNames finds a name in code, never in a comment', () => {
      expect(codeOf('/** `scShare` */\nconst a = 1; // vscShare\n')).not.toMatch(/scShare/);
      expect(codeOf("const s = lap.scShare; // a note\nconst u = 'http://x';")).toMatch(/lap\.scShare/);
      expect(codeOf("const u = 'http://x';")).toBe("const u = 'http://x';");
      const lapClasses = unit('lap-classes');
      const gaps = unit('gaps');
      expect(lapClasses !== undefined && codeNames(lapClasses, ['scShare'])).toBe(true);
      expect(gaps !== undefined && codeNames(gaps, ['scShare', 'vscShare'])).toBe(false);
    });

    it('the leader-by-position pattern finds a leader read from the order, in code only', () => {
      expect(LEADER_BY_POSITION.test(codeOf('const leader = cars.find((c) => c.timing.position === 1);'))).toBe(true);
      expect(LEADER_BY_POSITION.test(codeOf('if (lap.positionAtEnd !== 1) continue;'))).toBe(true);
      expect(LEADER_BY_POSITION.test(codeOf('if (1 === car.position) x();'))).toBe(true);
      expect(LEADER_BY_POSITION.test(codeOf('// the car with position === 1\nconst p = position === 10;'))).toBe(false);
      expect(LEADER_BY_POSITION.test(codeOf('const g = timing.gridPosition - timing.position;'))).toBe(false);
    });

    it('fix round 2 patterns: a fresh-set predicate, the laps-to-limit rule, a literal 70 (in code only, not in strings)', () => {
      expect(FRESH_SET.test(codeOf('const f = s.available && s.wearPct === 0;'))).toBe(true);
      expect(FRESH_SET.test(codeOf('if (0 == set.wearPct) x();'))).toBe(true);
      expect(FRESH_SET.test(codeOf('const w = s.wearPct === 0.5; // s.wearPct === 0'))).toBe(false);
      expect(LAPS_TO_LIMIT.test(codeOf('known((limitPct - wear.value) / rate.value, 0)'))).toBe(true);
      expect(LAPS_TO_LIMIT.test(codeOf('known(v.c.limitPct / worst.value.value, 0)'))).toBe(true);
      expect(LAPS_TO_LIMIT.test(codeOf('return (k * limitPct) / usableLife;'))).toBe(false);
      expect(LITERAL_70.test(withoutStrings(codeOf('const limitPct = car?.limitPct ?? 70;')))).toBe(true);
      expect(LITERAL_70.test(withoutStrings(codeOf("const note = 'k · 70 / usableLife'; // 70 %")))).toBe(false);
      expect(LITERAL_70.test(withoutStrings(codeOf('const a = 0.70 + 170 + 70_000 + 7.0;')))).toBe(false);
    });

    it("Task 13 pattern: a pace from lap times less fuel or a field median, in code only; degradation's fuel correction matches", () => {
      expect(PACE_FROM_LAPS.test(codeOf('sp.paceMs[k] = lap.lapTimeMs - (fuel.known ? lapModel.fuelMsPerKg * fuel.value : 0);'))).toBe(true);
      expect(PACE_FROM_LAPS.test(codeOf('const residual = record.lapTimeMs - nth(fieldMedian, lap);'))).toBe(true);
      expect(PACE_FROM_LAPS.test(codeOf('known(Math.round(lap.lapTimeMs - config.gammaMsPerKg * fuel.value), at)'))).toBe(true);
      expect(PACE_FROM_LAPS.test(codeOf('// lap.lapTimeMs - fieldMedian\nconst d = lap.lapTimeMs - fastest;'))).toBe(false);
      expect(PACE_FROM_LAPS.test(codeOf('const g = p.fuelMsPerKg * car.fuelKg;'))).toBe(false);
      const degradation = unit('degradation');
      expect(degradation !== undefined && codeMatches(degradation, PACE_FROM_LAPS)).toBe(true);
    });

    it("Task 13 fix round 2 pattern: the leader's lap record by index, in code only; a lap time array is no lap record", () => {
      expect(LAP_OF_LEADER.test(codeOf('const standIn = newestLap[leader];'))).toBe(true);
      expect(LAP_OF_LEADER.test(codeOf('const lap = laps[order[0]];'))).toBe(true);
      expect(LAP_OF_LEADER.test(codeOf('const ms = lapMs[leader] ?? 0;'))).toBe(false);
      expect(LAP_OF_LEADER.test(codeOf('// newestLap[leader]\nconst own = newestLap[k];'))).toBe(false);
    });

    it('Task 14 patterns: a dry pace from slick medians, rain read from the samples, the wetness dynamics (in code only)', () => {
      expect(DRY_PACE_FROM_MEDIANS.test(codeOf('const m = row.medianMs.slick;'))).toBe(true);
      expect(DRY_PACE_FROM_MEDIANS.test(codeOf('const dryRefMs = dryRefOf(byLap);'))).toBe(true);
      expect(DRY_PACE_FROM_MEDIANS.test(codeOf('// row.medianMs.slick\nconst m = row.medianMs[type];'))).toBe(false);
      expect(RAIN_FROM_SAMPLES.test(codeOf('const ahead = forecast.filter((s) => s.offsetMs >= 0);'))).toBe(true);
      expect(RAIN_FROM_SAMPLES.test(codeOf('return byLap.some((l) => l.rainPct >= config.rainCandidatePct);'))).toBe(true);
      expect(RAIN_FROM_SAMPLES.test(codeOf('const rain = u < rainPctAt(byLap, lap + shift);'))).toBe(false);
      expect(RAIN_FROM_SAMPLES.test(codeOf('// s.offsetMs >= 0\nconst d = Math.abs(s.offsetMs);'))).toBe(false);
      expect(RAIN_FROM_SAMPLES.test(codeOf('const later = s.offsetMs >= 0.5;'))).toBe(false);
      const mc = unit('race-monte-carlo');
      const wp = unit('weather-paths');
      expect(wp?.folder).toBe('packages/analysis/src/weather-paths');
      expect(wp !== undefined && codeNames(wp, WETNESS_DYNAMICS), 'weather-paths holds the dynamics').toBe(true);
      expect(mc !== undefined && codeNames(mc, ['weatherPath']), 'race-monte-carlo calls weatherPath').toBe(true);
      expect(mc?.imports).toContain('packages/analysis/src/weather-paths/index.ts');
    });

    it('Task 15 patterns: the pass curve evaluated, a burn from a fuel load (in code only)', () => {
      expect(PASS_CURVE.test(codeOf('const eta = curve.level + curve.slopePerMs * advantageMs;'))).toBe(true);
      expect(PASS_CURVE.test(codeOf('slopePerMs: config.passSlopePerMs,'))).toBe(false);
      expect(PASS_CURVE.test(codeOf('// cap · σ(level + slopePerMs * u)\nconst p = passChance(u, gap, ctx);'))).toBe(false);
      expect(BURN_FROM_FUEL.test(codeOf('const burn = input.carParams.fuelKg / n;'))).toBe(true);
      expect(BURN_FROM_FUEL.test(codeOf('f.burnKg[c] = lapsLeft > 0 ? (f.fuelKg[c] ?? 0) / lapsLeft : 0;'))).toBe(true);
      expect(BURN_FROM_FUEL.test(codeOf('const burn = burnPerLapKg(laps, options);'))).toBe(false);
      expect(BURN_FROM_FUEL.test(codeOf('const lapsOfFuel = fuelKg / burn;'))).toBe(false);
      expect(BURN_FROM_FUEL.test(codeOf('const burn = start.fuelBurnKgPerLap[c] ?? 0;'))).toBe(false);
      // the readers call the owners: race-forecast and battle the one pass chance
      for (const name of ['race-forecast', 'battle']) {
        const u = unit(name);
        expect(u !== undefined && codeNames(u, ['passChance']), `${name} calls passChance`).toBe(true);
        expect(u?.imports.some((i) => i.startsWith('packages/analysis/src/race-interaction/')), `${name} imports race-interaction`).toBe(true);
      }
      const forecastField = unit('shared/forecast-field');
      expect(forecastField !== undefined && codeNames(forecastField, ['planBurnKgPerLap']), 'forecast-field calls planBurnKgPerLap').toBe(true);
    });

    it('fix round 2: degradation and tyre-model both call the shared fresh-set pick; tyre-model and tyre-life the shared laps-to-limit rule', () => {
      const PRIOR = 'packages/analysis/src/shared/tyre-prior.ts';
      for (const name of ['degradation', 'tyre-model']) {
        const u = unit(name);
        expect(u?.imports, name).toContain(PRIOR);
        expect(u !== undefined && codeNames(u, ['bestFreshSet']), `${name} calls bestFreshSet`).toBe(true);
      }
      for (const name of ['tyre-model', 'tyre-life']) {
        const u = unit(name);
        expect(u?.imports, name).toContain(PRIOR);
        expect(u !== undefined && codeNames(u, ['lapsToLimitOf']), `${name} calls lapsToLimitOf`).toBe(true);
      }
    });

    it('Task 25g patterns: each finds its copy in code only and leaves the readers that call the owner', () => {
      expect(NEUTRALISATION_DECODE.test(codeOf("const k = span.kind === 'neutralised' ? (span.detail as NeutralisedDetail).car : 'red';"))).toBe(true);
      expect(NEUTRALISATION_DECODE.test(codeOf("if (s.kind === 'suspended') x();"))).toBe(true);
      expect(NEUTRALISATION_DECODE.test(codeOf("const K = { 'session-phase-race': ['neutralised', 'suspended'] };"))).toBe(true);
      expect(NEUTRALISATION_DECODE.test(codeOf("if (t.kind !== 'neutralised') return; // span.kind === 'suspended'"))).toBe(false);
      expect(NEUTRALISATION_DECODE.test(codeOf("const rows = { 'session-phase-race': { neutralised: 'neutralised', suspended: 'neutralised' } };"))).toBe(false);
      expect(TIME_LOSS_EXCLUSION.test(codeOf('function own(view: V): TimeLossExcluded { return () => false; }'))).toBe(true);
      expect(TIME_LOSS_EXCLUSION.test(codeOf('timeLossEvents(view.history, config.timeLoss, (c, f, t) => false)'))).toBe(true);
      expect(TIME_LOSS_EXCLUSION.test(codeOf("const away = ['pitLane', 'garage'];"))).toBe(true);
      expect(TIME_LOSS_EXCLUSION.test(codeOf('timeLossEvents(view.history, config.timeLoss, timeLossExcludedOf(view))'))).toBe(false);
      expect(TIME_LOSS_EXCLUSION.test(codeOf('type Acc = { excluded: TimeLossExcluded };'))).toBe(false);
      expect(SECOND_DRY_COMPOUND.test(codeOf("return rule === 'required' && used.size < 2;"))).toBe(true);
      expect(SECOND_DRY_COMPOUND.test(codeOf('const met = dry.size >= 2;'))).toBe(true);
      expect(SECOND_DRY_COMPOUND.test(codeOf("owesSecondDryCompound(effect.ruleRequired === true ? 'required' : 'waived', h, car)"))).toBe(false);
      expect(SECOND_DRY_COMPOUND.test(codeOf('const big = s.size < 20;'))).toBe(false);
      expect(REFERENCE_PACE.test(codeOf('const before = pace.filter((l) => l.lapNumber < lap).slice(-opts.window);'))).toBe(true);
      expect(REFERENCE_PACE.test(codeOf('for (let n = stop.lap - opts.referenceLaps; n < stop.lap; n++) x();'))).toBe(true);
      expect(REFERENCE_PACE.test(codeOf('const used = samples.length > opts.window ? samples.slice(-opts.window) : samples;'))).toBe(false);
      expect(WEAR_AT_LIFE_SPAN.test(codeOf('known(rate.value * lifeSpan.value, rate.at)'))).toBe(true);
      expect(WEAR_AT_LIFE_SPAN.test(codeOf('const m = car.gameLifeSpanLaps.value * r;'))).toBe(true);
      expect(WEAR_AT_LIFE_SPAN.test(codeOf('const span = life.gameLifeSpanLaps; // rate * lifeSpan'))).toBe(false);
      expect(GHOST_POINT.test(codeOf('mapPointAt(ours, now - lossMs.value, outline, now)'))).toBe(true);
      expect(GHOST_POINT.test(codeOf('const t = view.live.sessionTime - r.lossMs;'))).toBe(true);
      expect(GHOST_POINT.test(codeOf('const d = now - lastAt;'))).toBe(false);
      expect(WORST_CORNER_RATE.test(codeOf('const { fl, fr, rl, rr } = terms.wearRatePct;'))).toBe(true);
      expect(WORST_CORNER_RATE.test(codeOf('const m = Math.max(t.wearRatePct.fl.value.value, 0);'))).toBe(true);
      expect(WORST_CORNER_RATE.test(codeOf('const rate = terms?.wearRatePct[c].value;'))).toBe(false);
      expect(WORST_CORNER_RATE.test(codeOf('const r = need.of(worstWearRate(terms));'))).toBe(false);
      expect(LEADER_LAP_REEXPORT.test(codeOf("export { leaderLapAt } from '../gaps/leader.ts';"))).toBe(true);
      expect(LEADER_LAP_REEXPORT.test(codeOf("import { leaderLapAt } from '../gaps/index.ts';"))).toBe(false);
      // the readers call the owners
      const forecastField = unit('shared/forecast-field');
      expect(forecastField !== undefined && codeNames(forecastField, ['worstWearRate']), 'forecast-field calls worstWearRate').toBe(true);
      expect(forecastField?.imports).toContain('packages/analysis/src/tyre-model/index.ts');
      const pitLoss = unit('pit-loss');
      expect(pitLoss !== undefined && codeNames(pitLoss, ['referencePaceMs']), 'pit-loss calls referencePaceMs').toBe(true);
      const lapOverview = unit('lap-overview');
      expect(lapOverview !== undefined && codeNames(lapOverview, ['bestsOf', 'sessionBestsOf']), 'lap-overview calls the bests').toBe(true);
      for (const name of ['pit-window', 'rival-stops']) {
        const u = unit(name);
        expect(u !== undefined && codeNames(u, ['owesSecondDryCompound']), `${name} calls owesSecondDryCompound`).toBe(true);
      }
      for (const name of ['driver-noise', 'incidents', 'damage']) {
        const u = unit(name);
        expect(u !== undefined && codeNames(u, ['timeLossExcludedOf']), `${name} calls timeLossExcludedOf`).toBe(true);
      }
    });

    it('B15FIX patterns: a crossing’s lap share either way round, in code only; the pit-exit search by its lane coverage; tyre-warmup calls the owner', () => {
      expect(CROSSING_LAP_SHARE.test(codeOf('ratios.push((ak - start) / (l.completedAt - start));'))).toBe(true);
      expect(CROSSING_LAP_SHARE.test(codeOf('ratios.push((l.completedAt - ak) / (l.completedAt - start));'))).toBe(true);
      expect(CROSSING_LAP_SHARE.test(codeOf('// (completion − crossing k) / (l.completedAt - start)'))).toBe(false);
      expect(CROSSING_LAP_SHARE.test(codeOf('const ms = r.lap.completedAt - exitAt;'))).toBe(false);
      const owner = unit('shared/pit-stretch');
      expect(owner !== undefined && codeNames(owner, PIT_EXIT_SEARCH) && codeMatches(owner, CROSSING_LAP_SHARE), 'shared/pit-stretch holds the search and the share').toBe(true);
      const warmup = unit('tyre-warmup');
      for (const name of ['pitExitSegmentOf', 'lapSharesBefore']) expect(warmup !== undefined && codeNames(warmup, [name]), `tyre-warmup calls ${name}`).toBe(true);
      expect(warmup !== undefined && codeNames(warmup, ['exitBoundaries', 'sharesOf']), 'tyre-warmup keeps no copy').toBe(false);
    });

    it('FIXRUN5 review patterns: the queue rule and the mixture mean, in code only; the owners hold them, the readers call them', () => {
      expect(QUEUE_RULE.test(codeOf('const aheadEnd = at(l.positionAtEnd - 1, l.lapNumber);'))).toBe(true);
      expect(QUEUE_RULE.test(codeOf('const gap = l.completedAt - ahead.completedAt;'))).toBe(true);
      expect(QUEUE_RULE.test(codeOf('const gap1 = l.completedAt - aheadEnd;'))).toBe(true);
      expect(QUEUE_RULE.test(codeOf('// the car at positionAtEnd - 1\nconst ms = l.completedAt - start;'))).toBe(false);
      expect(OWN_QUEUE_STATES.test(codeOf('function queueStates(current: readonly L[]): Map<string, Q> {'))).toBe(true);
      expect(OWN_QUEUE_STATES.test(codeOf('const queues = queueStates(current, knobs);'))).toBe(false);
      expect(MIXTURE_MEAN.test(codeOf('m.levelMs.reduce((sum, level, i) => sum + (m.probabilities[i] ?? 0) * level, 0)'))).toBe(true);
      expect(MIXTURE_MEAN.test(codeOf('const p = probabilities(trackOdds.map((t, j) => t + roleOdds[j]));'))).toBe(false);
      expect(MIXTURE_MEAN.test(codeOf('const stationaryMs = over.value.stationaryMs; // Σ m.probabilities[i] · m.levelMs[i]'))).toBe(false);
      // the owners hold the rules
      const neutralisedLap = unit('shared/neutralised-lap');
      expect(neutralisedLap !== undefined && codeMatches(neutralisedLap, QUEUE_RULE), 'shared/neutralised-lap holds the queue rule').toBe(true);
      const stopCost = unit('stop-cost');
      expect(stopCost !== undefined && codeMatches(stopCost, MIXTURE_MEAN), 'stop-cost holds the mixture mean').toBe(true);
      // the readers call queueStates and keep no copy
      for (const name of ['race-hazard', 'shared/closure']) {
        const u = unit(name);
        expect(u !== undefined && codeNames(u, ['queueStates']), `${name} calls queueStates`).toBe(true);
        expect(u?.imports, name).toContain('packages/analysis/src/shared/neutralised-lap/index.ts');
        expect(u !== undefined && codeMatches(u, OWN_QUEUE_STATES), `${name} keeps no queueStates of its own`).toBe(false);
      }
      const closureUnit = unit('shared/closure');
      expect(closureUnit !== undefined && codeNames(closureUnit, ['meanLevelMs']), 'shared/closure keeps no mixture mean').toBe(false);
    });

    it('simulator switch P1 patterns: a set\'s usable life, the stationary draw, an owner function\'s definition (in code only)', () => {
      expect(SET_USABLE_LIFE.test(codeOf('if (!(set.usableLifeLaps > 0)) return undefined;'))).toBe(true);
      expect(SET_USABLE_LIFE.test(codeOf('const { usableLifeLaps, fitted } = set;'))).toBe(true);
      expect(SET_USABLE_LIFE.test(codeOf('const life = ctx.usableLifeLaps[compound];'))).toBe(false);
      expect(SET_USABLE_LIFE.test(codeOf('const life = start.context.usableLifeLaps.soft;'))).toBe(false);
      expect(SET_USABLE_LIFE.test(codeOf('const context = { usableLifeLaps: lives, lapsTotal };'))).toBe(false);
      expect(SET_USABLE_LIFE.test(codeOf('// set.usableLifeLaps\nconst x = 1;'))).toBe(false);
      expect(STATIONARY_DRAW.test(codeOf('return level + z * m.jitterMs;'))).toBe(true);
      expect(STATIONARY_DRAW.test(codeOf('return known({ levelMs, probabilities, jitterMs }, at);'))).toBe(false);
      const defined = definitionOf(['rejoinLossMs']);
      expect(defined.test(codeOf('export function rejoinLossMs(stop: StopValues): Ms {'))).toBe(true);
      expect(defined.test(codeOf('const rejoinLossMs = (stop: StopValues): Ms => stop.laneMs;'))).toBe(true);
      expect(defined.test(codeOf('const lossMs = rejoinLossMs(stop);'))).toBe(false);
      expect(defined.test(codeOf("export { rejoinLossMs } from '../stop-cost/index.ts';"))).toBe(false);
      // the owners hold their sources today: stop-cost the mixture, forecast-field the wet keys
      const forecastField = unit('shared/forecast-field');
      expect(forecastField !== undefined && codeNames(forecastField, WET_PARAM_KEYS), 'shared/forecast-field reads the wet keys').toBe(true);
    });

    it("no file of the analysis package (sources and tests) imports gaps' leaderLapAt from shared/neutralised.ts", () => {
      const pkg = join(ROOT, 'packages', 'analysis');
      const NEUTRALISED = 'packages/analysis/src/shared/neutralised.ts';
      const importsFromNeutralised = /import\s*\{[^}]*\bleaderLapAt\b[^}]*\}\s*from\s*['"]([^'"]*shared\/neutralised\.ts)['"]/g;
      const offenders = [...sourceFiles(join(pkg, 'src')), ...sourceFiles(join(pkg, 'test'))].filter((file) =>
        [...codeOf(readFileSync(file, 'utf8')).matchAll(importsFromNeutralised)].some((m) => shown(resolve(dirname(file), m[1] as string)) === NEUTRALISED),
      );
      expect(offenders.map(shown)).toEqual([]);
    });

    it('a row names every unit but the owner and the allowed ones that reads its source, by reads or by import', () => {
      const probe: UnitDecl[] = [
        { unit: 'owner', folder: undefined, reads: ['tyres'], imports: [] },
        { unit: 'friend', folder: undefined, reads: ['tyres'], imports: [] },
        { unit: 'reader', folder: undefined, reads: ['tyres'], imports: [] },
        { unit: 'importer', folder: undefined, reads: [], imports: ['packages/analysis/src/owner/private.ts'] },
        { unit: 'clean', folder: undefined, reads: ['timing'], imports: ['@pitwall/domain'] },
      ];
      const row: OwnerRow = {
        judgement: 'tyre rates',
        owner: 'owner',
        allowed: ['friend'],
        source: (u) => u.reads.includes('tyres') || u.imports.includes('packages/analysis/src/owner/private.ts'),
      };
      expect(violations(row, probe)).toEqual([
        'tyre rates: reader reads the raw source; only owner, friend may',
        'tyre rates: importer reads the raw source; only owner, friend may',
      ]);
    });
  });
});
