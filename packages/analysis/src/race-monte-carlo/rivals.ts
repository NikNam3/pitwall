// The rivals of one scenario (SP4.3b spec §7.2, O8; ruling R23): each rival's stop drawn from its window
// (`rival-stops` through the starting point, F3), and its reaction to an SC: a rival with a stop still ahead and tyres
// at least `aMin` laps old boxes with chance `q` (one draw per SC, at its first lap it qualifies), never under a VSC.
// The one source of a rival's next compound and of whether a stop lies ahead (4.3b2 preconditions), and of every
// compound a rival may fit (`rivalCompounds`).
import { NOISE_COMPOUNDS, tyreTypeOf, type NoiseCompound, type Policy, type Scenario, type StartingPoint, type TyreType, type WetParams } from '@pitwall/domain';
import { streamKey, uniform, type Draws } from '../race-forecast/draws.ts';
import { reachableWetness } from '../weather-paths/index.ts';
import { MC_PURPOSE } from './constants.ts';
import type { RivalRules } from './types.ts';
import type { WeatherLap } from './weather.ts';

/** Whether car slot `k` has a stop ahead before the flag: running and its window opening before the last lap (R23). */
export function hasStopAhead(start: StartingPoint, k: number): boolean {
  return start.retired[k] !== 1 && (start.stopLow[k] ?? start.lapsTotal) < start.lapsTotal;
}

const OTHER_DRY: Record<NoiseCompound, NoiseCompound> = { soft: 'medium', medium: 'hard', hard: 'medium', inter: 'medium', wet: 'medium' };

/** The likeliest compound of `odds` (the first in `NOISE_COMPOUNDS` order on a tie); none without a positive one. */
function likeliest(odds: Partial<Record<NoiseCompound, number>>): NoiseCompound | null {
  let best: NoiseCompound | null = null;
  for (const c of NOISE_COMPOUNDS) {
    const p = odds[c];
    if (p !== undefined && p > 0 && (best === null || p > (odds[best] as number))) best = c;
  }
  return best;
}

/**
 * The compound car slot `k` fits at its next stop; `null` without a stop ahead. Its likeliest compound by
 * `rival-stops`' odds (`nextOdds`, SP4.3c O9); without odds the compound rule's: a car owing the second dry compound
 * (`owesStop`, C43) fits `OTHER_DRY`'s, else it keeps its own type. Decided without the race model's values (the user's
 * ruling 2026-12-12; C3): a compound without values is missing data, never "no chance" (`rivalCompounds`).
 */
export function rivalNextCompound(start: StartingPoint, k: number): NoiseCompound | null {
  if (!hasStopAhead(start, k)) return null;
  const odds = start.nextOdds[k];
  const byOdds = odds === null || odds === undefined ? null : likeliest(odds);
  if (byOdds !== null) return byOdds;
  const own = NOISE_COMPOUNDS[start.compound[k] ?? 1] ?? 'medium';
  return start.owesStop[k] === 1 ? OTHER_DRY[own] : own;
}

/** The domain's `tyreTypeOf`, bound once: the per-lap loops read it without a module lookup per call. */
const typeOf = tyreTypeOf;
/** The compound a rival fits for each type when it switches (a switch back to slicks: the medium, the field's usual one). */
const SWITCH_COMPOUND: Record<TyreType, NoiseCompound> = { slick: 'medium', inter: 'inter', wet: 'wet' };
const SWITCH_TYPES: readonly TyreType[] = ['slick', 'inter', 'wet'];

/** The race model's wet values (R92, `wetParamsOf`); a starting point without its model is a bug (C3). */
function wetOf(start: StartingPoint): WetParams {
  const wet = start.model?.wet;
  if (wet === undefined) throw new Error('rivals: the starting point holds no race model');
  return wet;
}

/**
 * Car slot `k`'s dry offset of `compound` against the medium (the race model's fresh offsets: `baseMs · freshOffset`
 * of each, R92); 0 for the medium, an inter or a wet (their offset is the wet term's). A slick the model holds no lap
 * values of (or no medium) is a bug: `rivalCompounds` names both, and a run lacking them is unknown before (Y Q1 c; C3).
 */
function dryOffsetMs(start: StartingPoint, k: number, compound: NoiseCompound): number {
  if (compound !== 'soft' && compound !== 'hard') return 0;
  const lap = start.model.cars[k]?.lap;
  const own = lap?.[compound];
  const medium = lap?.medium;
  if (own === null || own === undefined || medium === null || medium === undefined) {
    throw new Error(`rivalPlan: car ${k} has no race-model lap values of ${own === null || own === undefined ? compound : 'medium'} (rivalCompounds names it)`);
  }
  return own.baseMs * own.freshOffset - medium.baseMs * medium.freshOffset;
}

/**
 * A compound's lap time at wetness `w` against the medium's dry lap (O4): its dry offset (`dryOffsetMs`) plus the lap
 * formula's wet term (`wetTermMs`, R92: a slick `1 · w`, an inter or wet its offset plus its slope · w).
 */
function typeMs(wet: WetParams, offsetMs: number, compound: NoiseCompound, w: number): number {
  const type = typeOf(compound);
  return type === 'slick' ? offsetMs + w : wet.offsetMs[type] + wet.slopePerMs[type] * w;
}

/**
 * Whether the weather can make type `type`'s switch compound the faster one (`rivalPlan`'s weather switch): at some
 * wetness in `range` its lap time (`typeMs`, linear in the wetness) is below every other type's switch compound's.
 */
function canBeFastest(start: StartingPoint, type: TyreType, range: { lo: number; hi: number }): boolean {
  const wet = wetOf(start);
  const p = (c: NoiseCompound, w: number): number => typeMs(wet, 0, c, w);
  const c = SWITCH_COMPOUND[type];
  let lo = range.lo;
  let hi = range.hi;
  let open = false;
  for (const other of SWITCH_TYPES) {
    if (other === type) continue;
    const o = SWITCH_COMPOUND[other];
    // typeMs(c, w) − typeMs(o, w) = slope · w + offset < 0
    const slope = p(c, 1) - p(c, 0) - (p(o, 1) - p(o, 0));
    const offset = p(c, 0) - p(o, 0);
    if (slope === 0) {
      if (offset >= 0) return false;
      continue;
    }
    const at = -offset / slope;
    if (slope > 0 && at <= hi) {
      hi = at;
      open = true;
    } else if (slope < 0 && at >= lo) {
      lo = at;
      open = true;
    }
  }
  return open ? lo < hi : lo <= hi;
}

/**
 * Every compound car slot `k` may fit as a rival in any scenario of a run (the Monte Carlo's or a plain road's), its
 * race model's values or not (the user's ruling 2026-12-12; supervisor rulings Q1 a, Q2 a; C3): with a stop ahead, every
 * compound its next-compound odds give a chance above 0, else the compound rule's (`rivalNextCompound`); the game's
 * switch (`typeSwitch`); each type the weather can make the faster one (`rivalPlan`'s lap-model switch); on a grid
 * start, every start option with a chance above 0. A retired car fits none. Whatever needs values of one the race model
 * lacks is `unknown('notReceived')`, its caller's check.
 */
export function rivalCompounds(start: StartingPoint, k: number): NoiseCompound[] {
  if (start.retired[k] === 1) return [];
  const out = new Set<NoiseCompound>();
  // a grid start's drawn option sets the rival's window: a stop ahead on any option counts
  const options = start.start?.odds[k] ?? null;
  const drawn = start.start?.freeCompound[k] === 1 ? null : options;
  for (const o of drawn ?? []) if (o.p > 0) out.add(o.compound);
  const stopAhead = hasStopAhead(start, k) || (drawn ?? []).some((o) => o.p > 0 && o.stopLow < start.lapsTotal);
  if (stopAhead) {
    const odds = start.nextOdds[k];
    const byOdds = odds === null || odds === undefined ? [] : NOISE_COMPOUNDS.filter((c) => (odds[c] ?? 0) > 0);
    if (byOdds.length > 0) for (const c of byOdds) out.add(c);
    else {
      const owns = drawn === null ? [NOISE_COMPOUNDS[start.compound[k] ?? 1] ?? 'medium'] : drawn.filter((o) => o.p > 0).map((o) => o.compound);
      for (const own of owns) out.add(start.owesStop[k] === 1 ? OTHER_DRY[own] : own);
    }
  }
  const delta = start.typeSwitch[k] ?? null;
  if (delta !== null && delta.lap < start.lapsTotal) out.add(SWITCH_COMPOUND[delta.to]);
  const range = reachableWetness(start);
  if (range !== null) {
    for (const t of SWITCH_TYPES) if (canBeFastest(start, t, range)) out.add(SWITCH_COMPOUND[t]);
    // the weather switch compares the slick the car runs on against the medium's dry lap (`dryOffsetMs`): it needs both
    // compounds' values (simulator switch Y, Q1 c; C3: a missing offset is never 0)
    const own = NOISE_COMPOUNDS[start.compound[k] ?? 1] ?? 'medium';
    if (typeOf(own) === 'slick') out.add(own);
    if (out.has('soft') || out.has('hard')) out.add('medium');
  }
  return [...out];
}

/**
 * Car slot `k`'s stops in one scenario (spec §7.2, O8): its dry stop at the end of lap `dryLap` (-1: none), and its
 * switch of tyre type. A switch `rival-stops` read from the game's delta (`typeSwitch`, SP4.3c O5) is made at the end of
 * its lap onto its type, whatever the weather. Without one, the lap model decides under the scenario's `weather`: at the
 * first lap L whose wetness makes its type slower than another type (offset and wetness term), it boxes at the end of
 * lap L + `reactionLaps` for the fastest type at L, or at the end of the first lap of L … L + `reactionLaps` an SC is out
 * on; boxing for its dry stop meanwhile, it switches there. A dry stop after a switch is not made (the switch fitted
 * fresh tyres). Each type's compound is `SWITCH_COMPOUND`'s, whatever the race model holds values of (the user's ruling
 * 2026-12-12; Q1 a): `rivalCompounds` names it, so a run needing one the model lacks is `unknown('notReceived')`.
 */
export function rivalPlan(start: StartingPoint, k: number, dryLap: number, weather: readonly WeatherLap[] | null, neutralisations: Scenario['neutralisations'], reactionLaps: number): Policy {
  const dryCompound = rivalNextCompound(start, k);
  const dry = dryLap === -1 || dryCompound === null ? null : { lap: dryLap, compound: dryCompound };
  const delta = start.retired[k] === 1 ? null : (start.typeSwitch[k] ?? null);
  if (delta !== null && delta.lap < start.lapsTotal) {
    const to = { lap: delta.lap, compound: SWITCH_COMPOUND[delta.to] };
    return { stops: dry !== null && dry.lap < delta.lap ? [dry, to] : [to] };
  }
  if (weather === null || start.retired[k] === 1) return { stops: dry === null ? [] : [dry] };
  const wet = wetOf(start);
  const ms = (c: NoiseCompound, w: number): number => typeMs(wet, dryOffsetMs(start, k, c), c, w);
  const scOut = (lap: number): boolean => neutralisations.some((n) => n.kind === 'sc' && n.fromLap <= lap && lap <= n.toLap);
  const switchTo = SWITCH_TYPES.map((t) => SWITCH_COMPOUND[t]);
  const stops: Policy['stops'] = [];
  let current: NoiseCompound = NOISE_COMPOUNDS[start.compound[k] ?? 1] ?? 'medium';
  let switched = false;
  let pending: { lap: number; compound: NoiseCompound } | null = null;
  for (const w of weather) {
    const lap = w.lap;
    if (lap >= start.lapsTotal) break;
    if (pending === null) {
      let best: NoiseCompound | null = null;
      for (const c of switchTo) {
        if (typeOf(c) === typeOf(current)) continue;
        if (best === null || ms(c, w.wetnessMs) < ms(best, w.wetnessMs)) best = c;
      }
      if (best !== null && ms(best, w.wetnessMs) < ms(current, w.wetnessMs)) {
        let at = lap + reactionLaps;
        for (let l = lap; l <= lap + reactionLaps; l++) {
          if (scOut(l)) {
            at = l;
            break;
          }
        }
        pending = { lap: at, compound: best };
      }
    }
    const boxesDry = !switched && dry !== null && dry.lap === lap;
    if (pending !== null && (pending.lap === lap || boxesDry)) {
      stops.push({ lap, compound: pending.compound });
      current = pending.compound;
      pending = null;
      switched = true;
    } else if (boxesDry) {
      stops.push(dry);
      current = dry.compound;
    }
  }
  return { stops };
}

/**
 * Car slot `k`'s plain policy under one world (SP4.3c O9, O5): its next stop at the end of `rival-stops`' likeliest lap
 * (the window's mid, `stopMid`; none before the leader's lap or without a stop ahead; one on the last lap the forecast
 * does not make) onto
 * `rivalNextCompound`, and its tyre-type switch (`rivalPlan`: the game's delta, else the lap model's first-faster type
 * at `weather`'s wetness, no reaction laps). `weather` `null`: no world, so only the game's switch. The one rival policy
 * the plain road, the Monte Carlo (on its drawn stop lap) and forecast-score read.
 */
export function rivalPlainPolicy(start: StartingPoint, k: number, weather: readonly WeatherLap[] | null): Policy {
  const mid = start.stopMid[k] ?? start.lapsTotal;
  const dryLap = hasStopAhead(start, k) && mid >= start.lap ? mid : -1;
  return rivalPlan(start, k, dryLap, weather, [], 0);
}

/** The lap of a triangular draw over [low, high] with mode `mid`, from the uniform `u`. */
function triangular(low: number, mid: number, high: number, u: number): number {
  if (high <= low) return low;
  const c = Math.min(Math.max(mid, low), high);
  const span = high - low;
  const x = u < (c - low) / span ? low + Math.sqrt(u * span * (c - low)) : high - Math.sqrt((1 - u) * span * (high - c));
  return Math.round(x);
}

/**
 * Every rival's stop lap in this scenario (-1: none before the flag) into `laps`; our cars (`ours`) are left at -1.
 * `draws`: the scenario's streams (`MC_PURPOSE`).
 */
export function rivalStops(start: StartingPoint, ours: ReadonlySet<number>, scenario: Scenario, rules: RivalRules, draws: Draws, laps: Int16Array): void {
  for (let k = 0; k < start.cars; k++) {
    laps[k] = -1;
    if (ours.has(k) || !hasStopAhead(start, k)) continue;
    const key = streamKey(draws, k, 0);
    const low = Math.max(start.stopLow[k] ?? start.lapsTotal, start.lap);
    const lap = triangular(low, start.stopMid[k] ?? low, Math.max(start.stopHigh[k] ?? low, low), uniform(key, MC_PURPOSE.rivalLap, 0));
    let stop = lap < start.lapsTotal ? lap : -1;
    // under an SC: a stop still ahead and tyres at least aMin laps old, then one draw against q (never under a VSC)
    for (const n of scenario.neutralisations) {
      if (n.kind !== 'sc') continue;
      for (let l = Math.max(n.fromLap, start.lap); l <= n.toLap && l < start.lapsTotal; l++) {
        if (stop !== -1 && stop < l) break;
        if ((start.tyreAge[k] ?? 0) + (l - start.lap) < rules.aMin) continue;
        if (uniform(key, MC_PURPOSE.rivalSc, n.fromLap) < rules.q) stop = l;
        break;
      }
    }
    laps[k] = stop;
  }
}
