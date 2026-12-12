// The rivals of one scenario (SP4.3b spec §7.2, O8; ruling R23): each rival's stop drawn from its window
// (`rival-stops` through the starting point, F3), and its reaction to an SC: a rival with a stop still ahead and tyres
// at least `aMin` laps old boxes with chance `q` (one draw per SC, at its first lap it qualifies), never under a VSC.
// The one source of a rival's next compound and of whether a stop lies ahead (4.3b2 preconditions).
import { NOISE_COMPOUNDS, tyreTypeOf, type NoiseCompound, type Policy, type Scenario, type StartingPoint, type TyreType } from '@pitwall/domain';
import { typeTermMs } from '../lap-model/index.ts';
import { streamKey, uniform, type Draws } from '../race-forecast/draws.ts';
import { holdsCompound } from '../race-forecast/field.ts';
import { MC_PURPOSE } from './constants.ts';
import type { RivalRules } from './types.ts';
import type { WeatherLap } from './weather.ts';

/** Whether car slot `k` has a stop ahead before the flag: running and its window opening before the last lap (R23). */
export function hasStopAhead(start: StartingPoint, k: number): boolean {
  return start.retired[k] !== 1 && (start.stopLow[k] ?? start.lapsTotal) < start.lapsTotal;
}

const OTHER_DRY: Record<NoiseCompound, NoiseCompound> = { soft: 'medium', medium: 'hard', hard: 'medium', inter: 'medium', wet: 'medium' };
const DRY: readonly NoiseCompound[] = ['soft', 'medium', 'hard'];

/**
 * Whether car slot `k`'s race model holds `compound` (`holdsCompound`, review A8): a compound it holds no values of is
 * never offered (C3). A starting point without a model, or a slot without one, holds every compound (nothing to read).
 */
function holds(start: StartingPoint, k: number, compound: NoiseCompound): boolean {
  return start.model?.cars[k] == null || holdsCompound(start.model, k, compound);
}

/**
 * The likeliest compound of `odds` car slot `k` holds values of (the first in `NOISE_COMPOUNDS` order on a tie); none
 * without a positive one: a compound without values is passed over as one without a chance.
 */
function likeliest(start: StartingPoint, k: number, odds: Partial<Record<NoiseCompound, number>>): NoiseCompound | null {
  let best: NoiseCompound | null = null;
  for (const c of NOISE_COMPOUNDS) {
    const p = odds[c];
    if (p !== undefined && p > 0 && holds(start, k, c) && (best === null || p > (odds[best] as number))) best = c;
  }
  return best;
}

/**
 * The compound car slot `k` fits at its next stop; `null` without a stop ahead. Its likeliest compound by
 * `rival-stops`' odds (`nextOdds`, SP4.3c O9); without odds the compound rule's: a car owing the second dry compound
 * (`owesStop`, C43) fits a dry compound other than its own (`OTHER_DRY`'s first, else the others in order), else it keeps
 * its own type. Only compounds its race model holds values of (review A8); `null` where the rule leaves none.
 */
export function rivalNextCompound(start: StartingPoint, k: number): NoiseCompound | null {
  if (!hasStopAhead(start, k)) return null;
  const odds = start.nextOdds[k];
  const byOdds = odds === null || odds === undefined ? null : likeliest(start, k, odds);
  if (byOdds !== null) return byOdds;
  const own = NOISE_COMPOUNDS[start.compound[k] ?? 1] ?? 'medium';
  const candidates = start.owesStop[k] === 1 ? [OTHER_DRY[own], ...DRY.filter((c) => c !== own && c !== OTHER_DRY[own])] : [own];
  return candidates.find((c) => holds(start, k, c)) ?? null;
}

/** The domain's `tyreTypeOf`, bound once: the per-lap loops read it without a module lookup per call. */
const typeOf = tyreTypeOf;
/** The compound a rival fits for each type when it switches (a switch back to slicks: the medium, the field's usual one). */
const SWITCH_COMPOUND: Record<TyreType, NoiseCompound> = { slick: 'medium', inter: 'inter', wet: 'wet' };
const SWITCH_TYPES: readonly TyreType[] = ['slick', 'inter', 'wet'];

/**
 * The compound car slot `k` fits when it switches to `type`: `SWITCH_COMPOUND`'s, else the first compound of that type
 * (`NOISE_COMPOUNDS` order) its race model holds values of; `null` where it holds none (review A8: no switch onto it).
 */
function switchCompound(start: StartingPoint, k: number, type: TyreType): NoiseCompound | null {
  const preferred = SWITCH_COMPOUND[type];
  if (holds(start, k, preferred)) return preferred;
  return NOISE_COMPOUNDS.find((c) => typeOf(c) === type && holds(start, k, c)) ?? null;
}

/** A compound's lap time at wetness `w` against the others: the lap model's compound and wetness term (O4). */
const typeMs = typeTermMs;

/**
 * Car slot `k`'s stops in one scenario (spec §7.2, O8): its dry stop at the end of lap `dryLap` (-1: none), and its
 * switch of tyre type. A switch `rival-stops` read from the game's delta (`typeSwitch`, SP4.3c O5) is made at the end of
 * its lap onto its type, whatever the weather. Without one, the lap model decides under the scenario's `weather`: at the
 * first lap L whose wetness makes its type slower than another type (offset and wetness term), it boxes at the end of
 * lap L + `reactionLaps` for the fastest type at L, or at the end of the first lap of L … L + `reactionLaps` an SC is out
 * on; boxing for its dry stop meanwhile, it switches there. A dry stop after a switch is not made (the switch fitted
 * fresh tyres). Only onto compounds its race model holds values of (review A8, `switchCompound`): the game's switch onto
 * a type it holds none of is passed over, and the lap model then decides among the types it holds.
 */
export function rivalPlan(start: StartingPoint, k: number, dryLap: number, weather: readonly WeatherLap[] | null, neutralisations: Scenario['neutralisations'], reactionLaps: number): Policy {
  const dryCompound = rivalNextCompound(start, k);
  const dry = dryLap === -1 || dryCompound === null ? null : { lap: dryLap, compound: dryCompound };
  const delta = start.retired[k] === 1 ? null : (start.typeSwitch[k] ?? null);
  const deltaTo = delta === null ? null : switchCompound(start, k, delta.to);
  if (delta !== null && deltaTo !== null && delta.lap < start.lapsTotal) {
    const to = { lap: delta.lap, compound: deltaTo };
    return { stops: dry !== null && dry.lap < delta.lap ? [dry, to] : [to] };
  }
  if (weather === null || start.retired[k] === 1) return { stops: dry === null ? [] : [dry] };
  const model = start.lapModel;
  const scOut = (lap: number): boolean => neutralisations.some((n) => n.kind === 'sc' && n.fromLap <= lap && lap <= n.toLap);
  const switchTo = SWITCH_TYPES.flatMap((t) => switchCompound(start, k, t) ?? []);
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
        if (best === null || typeMs(model, c, w.wetnessMs) < typeMs(model, best, w.wetnessMs)) best = c;
      }
      if (best !== null && typeMs(model, best, w.wetnessMs) < typeMs(model, current, w.wetnessMs)) {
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
