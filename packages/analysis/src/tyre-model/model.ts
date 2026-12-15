// `tyre-model`'s judgement (SP4.3c spec §5.2, O1; simulator switch Task G; math §2.1, §2.2, §3.2; R80, R90, R92), one
// pure form over an `AsOfView` and each car's tyres now: per car and compound the race model's values (C43): a corner's
// wear rate = the model's mean rate (`wearRateFrom`, the car's usable lives through `usableLifeOf`) × the corner's share
// of the set's wear (`cornerShareOf`: observed, a later set inherits, else 1); the loss per % = the tyre's loss curve's
// slope at the wear now (`lossScale` · the curve's segment; the fitted compound at the mean of its four corners, every
// other compound at 0 %); ν = that loss × the mean rate; a fresh set's offset = `baseMs · freshOffset` (an inter's or a
// wet's plus its dry offset, the wet term at no wetness, R92); a fresh set's and the fitted set's laps to the limit
// (`lapsToLimitFrom`, the one owner of the stint limit); per car the fresh sets, the type deltas, the fitted set's life
// span, our cars' used and race sets from the game's sets. The scheduled run gives the live state's tyres
// (`calculator.ts`), the as-of form the projection's. One computation, two calculators (ruling R53): `tyreModelFitOf`
// gives per car every term with the inputs of what the wear now moves (`tyre-model-fit`); `tyreModelOf` builds each car's
// output on it, sharing its objects (`tyre-model`), or on a fit of its own where none holds for the car.
import {
  known,
  NOISE_COMPOUNDS,
  ourCars,
  tyreTypeOf,
  unknown,
  type ActualCompound,
  type CarId,
  type CarModel,
  type Corners,
  type Known,
  type LapRecord,
  type ModelContext,
  type ModelRoles,
  type Ms,
  type NoiseCompound,
  type OpenSpan,
  type RaceModel,
  type TyreModelCar,
  type TyreModelCompound,
  type TyreModelOutput,
  type TyreSet,
  type TyreTerm,
  type TyreType,
  type VisualCompound,
  type WetParams,
} from '@pitwall/domain';
import type { AsOfView, DeepReadonly } from '@pitwall/engine/readers';
import { carLapValuesFrom, tyreLapValuesFrom, type TyreLapValues } from '../lap-model/from-profiles.ts';
import { wetParamsOf } from '../shared/forecast-field/wet-params.ts';
import { LOSS_CURVE_KNOTS_PCT, lossCurveAtMs, wetTermMs, type LossCurveMs } from '../shared/lap-formula/index.ts';
import { modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { lapsToLimitFrom } from '../shared/race-model/index.ts';
import { configOf } from '../shared/config-of.ts';
import { lapsByCar } from '../shared/stint-laps.ts';
import { isFreshSet, lapsToLimitOf } from '../shared/tyre-prior.ts';
import { TYRE_MODEL_BEHAVIOUR, type TyreModelEffect } from './behaviour.ts';
import { TYRE_MODEL_CONFIG } from './config.ts';
import { cornerSharesOf, usableLifeOf, wearRateFrom } from './from-profiles.ts';

const CORNERS = ['fl', 'fr', 'rl', 'rr'] as const;

/** A car's sets as the game gives them: the list and which one is fitted. */
export type CarSets = DeepReadonly<Known<{ sets: TyreSet[]; fittedIdx: number }>>;

/** A set as a lap record or the live state shows it: its compound and its age in laps. */
export type FittedSet = { actualCompound: ActualCompound; visualCompound: VisualCompound; age: number };

/**
 * A car's tyres now: the fitted set (`undefined`: a set no recorded lap ran on, whose age the projection does not hold),
 * its wear and carcass per corner, and the car's sets.
 */
export type TyresNow = {
  set: FittedSet | undefined;
  wearPct: Corners<DeepReadonly<Known<number>>>;
  carcassC: Corners<DeepReadonly<Known<number>>>;
  sets: CarSets;
};

/** The key of a human's wear factor k on `compound` in a driver profile (C62c; the old drivers store's, until Plan 3b). */
export const wearFactorKey = (compound: NoiseCompound): string => `tyreModel.wearFactor.${compound}`;

const isNoise = (c: string): c is NoiseCompound => (NOISE_COMPOUNDS as readonly string[]).includes(c);

type GameSet = DeepReadonly<TyreSet>;

/** A car's sets that count, read once per run: the list, the game's fitted index, when; the fitted set (the one at `fittedIdx`, else the first with `fitted`). */
type Usable = { sets: readonly GameSet[]; fittedIdx: number; at: Ms; fitted: GameSet | undefined };

/** A car's sets when they count: known and not empty (the game sends every set of a car it shows: an empty list is none received). */
function usable(sets: CarSets): Usable | undefined {
  if (!sets.known || sets.value.sets.length === 0) return undefined;
  const { sets: list, fittedIdx } = sets.value;
  return { sets: list, fittedIdx, at: sets.at, fitted: list[fittedIdx] ?? list.find((x) => x.fitted) };
}

/** Why a car's sets do not count: their reason, an empty list `notReceived`. */
const noSets = (sets: CarSets): Known<never> => (sets.known ? unknown('notReceived') : unknown(sets.reason));

/** Each car's rows (`TYRE_MODEL_BEHAVIOUR`) of the spans open for it, merged, by car id. */
function effectsByCar(view: AsOfView): Map<CarId, TyreModelEffect> {
  const effects = new Map<CarId, TyreModelEffect>();
  for (const [machine, byKind] of Object.entries(TYRE_MODEL_BEHAVIOUR)) {
    for (const span of (view.situation.byMachine[machine] ?? []) as readonly DeepReadonly<OpenSpan>[]) {
      if (span.carId === undefined) continue;
      if (!Object.hasOwn(byKind, span.kind)) throw new Error(`behaviour table: no row for ${machine} ${span.kind}`);
      effects.set(span.carId, { ...effects.get(span.carId), ...byKind[span.kind] });
    }
  }
  return effects;
}

/** The cars with a car-status span open at the view's frame (C17): the cars of the session. */
export const carsOf = (view: AsOfView): CarId[] => [...new Set((view.situation.byMachine['car-status'] ?? []).flatMap((s) => (s.carId === undefined ? [] : [s.carId])))];

// ---------------------------------------------------------------------------------------------------------------------
// The race model's terms

/** The mean of the four corners' wear now (Q3 a), at the newest of their times; the first unknown corner's reason (C3). */
function meanWear(wear: Corners<DeepReadonly<Known<number>>>): Known<number> {
  let sum = 0;
  let at = 0;
  for (const corner of CORNERS) {
    const w = wear[corner];
    if (!w.known) return w as Known<number>;
    sum += w.value;
    at = Math.max(at, w.at);
  }
  return known(sum / CORNERS.length, at);
}

/**
 * The loss curve's slope at `wearPct` in ms per % (R80, math §3.2): over the segment `lossCurveAtMs` interpolates
 * `wearPct` on (from the knot before it, 0 at 0 %, to the first knot at or above it; past the last knot the last segment).
 */
function lossSlopeAt(curve: DeepReadonly<LossCurveMs>, wearPct: number): number {
  const last = LOSS_CURVE_KNOTS_PCT.length - 1;
  let i = 0;
  while (i < last && !(wearPct <= (LOSS_CURVE_KNOTS_PCT[i] as number))) i++;
  const x0 = i === 0 ? 0 : (LOSS_CURVE_KNOTS_PCT[i - 1] as number);
  const x1 = LOSS_CURVE_KNOTS_PCT[i] as number;
  const c = curve as LossCurveMs;
  return (lossCurveAtMs(c, x1) - lossCurveAtMs(c, x0)) / (x1 - x0);
}

/**
 * The laps until the worst corner of a set reaches `limitPct` from `wearNowPct` (the set's mean wear), at the car's mean
 * rate `ratePct` and corner shares: `lapsToLimitFrom` (review B8), which reads of the model only the car's wear and corner
 * shares of the compound, of the context only the limit. `NaN` or `Infinity` read as no laps (C3).
 */
function limitLaps(ratePct: number, shares: DeepReadonly<Corners<number>>, compound: NoiseCompound, limitPct: number, wearNowPct: number): Known<number> {
  const car = { wear: { [compound]: { ratePct, scFactor: 1, vscFactor: 1 } }, cornerShare: { [compound]: shares } } as unknown as CarModel;
  const laps = lapsToLimitFrom({ cars: [car] } as unknown as RaceModel, { limitPct } as unknown as ModelContext, 0, compound, wearNowPct);
  return Number.isFinite(laps) ? known(laps, 0) : unknown('insufficientData');
}

const term = <T>(value: Known<T>): TyreTerm<T> => ({ value, source: 'profile' });

/** `v` at the later of its own time and `at`. */
const atLeast = <T>(v: Known<T>, at: Ms): Known<T> => (v.known ? known(v.value, Math.max(v.at, at)) : v);

/** One compound's inputs, the same whatever the wear now: the mean rate, the corner shares, the tyre's lap values. */
type CompoundInputs = { rate: Known<number>; shares: Corners<number>; tyreLap: Known<TyreLapValues> };

/** The loss per % at `wearNow` and ν = that loss × the mean rate (R80; math §3.2). */
function lossAndNu(i: DeepReadonly<CompoundInputs>, wearNow: Known<number>): Pick<TyreModelCompound, 'lossMsPerPct' | 'nuMsPerLap'> {
  const loss: Known<number> = !i.tyreLap.known ? (i.tyreLap as Known<never>) : !wearNow.known ? wearNow : known(i.tyreLap.value.lossScale * lossSlopeAt(i.tyreLap.value.lossCurveMs, wearNow.value), wearNow.at);
  const nu: Known<number> = !loss.known ? loss : !i.rate.known ? (i.rate as Known<number>) : known(loss.value * i.rate.value, Math.max(loss.at, i.rate.at));
  return { lossMsPerPct: term(loss), nuMsPerLap: term(nu) };
}

/** A compound's terms from its inputs, the car's base lap, the wet values and the wear now (0 % for a compound the car is not on). */
function compoundFrom(compound: NoiseCompound, i: CompoundInputs, baseMs: Known<number>, wet: WetParams, wearNow: Known<number>, limitPct: number): TyreModelCompound {
  const share = (corner: (typeof CORNERS)[number]): TyreTerm<number> => term(i.rate.known ? known(i.rate.value * i.shares[corner], i.rate.at) : i.rate);
  const type = tyreTypeOf(compound) as TyreType;
  const fresh: Known<Ms> =
    !baseMs.known ? baseMs
    : !i.tyreLap.known ? (i.tyreLap as Known<never>)
    : known(baseMs.value * i.tyreLap.value.freshOffset + (type === 'slick' ? 0 : wetTermMs({ progressLaps: 0, fuelKg: 0, setAgeLaps: 0, wearPct: 0, difficulty: null, race: true, tyreType: type, wetnessMs: 0 }, wet)), 0);
  return {
    wearRatePct: { fl: share('fl'), fr: share('fr'), rl: share('rl'), rr: share('rr') },
    ...lossAndNu(i, wearNow),
    freshOffsetMs: term(fresh),
    // a fresh set's laps: from 0 %
    lapsToLimit: i.rate.known ? atLeast(limitLaps(i.rate.value, i.shares, compound, limitPct, 0), i.rate.at) : i.rate,
  };
}

/**
 * The fitted set's laps to the limit: the fewest of its corners' from each corner's wear now at its rate (mean × share;
 * `lapsToLimitOf`, the rule `tyre-life` shows per corner, C43); 0 at or past the limit; C3: unknown with its reason.
 */
function fittedLapsToLimit(wear: Corners<DeepReadonly<Known<number>>>, rates: DeepReadonly<Corners<TyreTerm<number>>> | undefined, limitPct: number): Known<number> {
  let fewest: Known<number> | undefined;
  for (const corner of CORNERS) {
    const laps = lapsToLimitOf(wear[corner] as Known<number>, (rates?.[corner].value ?? unknown('insufficientData')) as Known<number>, limitPct);
    if (!laps.known) return laps;
    if (fewest === undefined || (fewest.known && laps.value < fewest.value)) fewest = laps;
  }
  return fewest ?? unknown('insufficientData');
}

// ---------------------------------------------------------------------------------------------------------------------
// The game's sets

/** The available fresh sets per compound (C3: the sets' reason while they do not count). */
function freshSetsOf(s: Usable | undefined, sets: CarSets): Record<NoiseCompound, Known<number>> {
  if (s === undefined) {
    const why = noSets(sets);
    return { soft: why, medium: why, hard: why, inter: why, wet: why };
  }
  const counts: Record<NoiseCompound, number> = { soft: 0, medium: 0, hard: 0, inter: 0, wet: 0 };
  s.sets.forEach((x, i) => {
    if (isNoise(x.visualCompound) && isFreshSet(x, i, s.fittedIdx)) counts[x.visualCompound] += 1;
  });
  const n = (c: NoiseCompound): Known<number> => known(counts[c], s.at);
  return { soft: n('soft'), medium: n('medium'), hard: n('hard'), inter: n('inter'), wet: n('wet') };
}

/** Per tyre type the best fresh set's delta against the fitted set, as the game gives it. */
function typeDeltasOf(s: Usable | undefined, sets: CarSets): Record<TyreType, Known<Ms>> {
  if (s === undefined) {
    const why = noSets(sets);
    return { slick: why, inter: why, wet: why };
  }
  const best: Partial<Record<TyreType, number>> = {};
  s.sets.forEach((x, i) => {
    const type = tyreTypeOf(x.visualCompound);
    if (type === undefined || !isFreshSet(x, i, s.fittedIdx)) return;
    const held = best[type];
    if (held === undefined || x.lapDeltaMs < held) best[type] = x.lapDeltaMs;
  });
  const delta = (type: TyreType): Known<Ms> => {
    const ms = best[type];
    return ms === undefined ? unknown('notReceived') : known(ms, s.at);
  };
  return { slick: delta('slick'), inter: delta('inter'), wet: delta('wet') };
}

/** The fitted set's life span as the game states it. */
function lifeSpanOf(s: Usable | undefined, sets: CarSets): Known<number> {
  if (s === undefined) return noSets(sets);
  return s.fitted === undefined ? unknown('notReceived') : known(s.fitted.lifeSpanLaps, s.at);
}

/**
 * The fitted set's compound (its visual compound, SP4.3d2 Task 7, ruling R22): the set at the game's fitted index, else
 * the first marked fitted; C3: the sets' reason while they do not count (a rival hidden by realism `realism`), a list
 * without a fitted set of a compound the model tells apart `notReceived`.
 */
function fittedCompoundOf(sets: CarSets): Known<NoiseCompound> {
  if (!sets.known || sets.value.sets.length === 0) return noSets(sets);
  const list = sets.value.sets;
  const fitted = list[sets.value.fittedIdx] ?? list.find((x) => x.fitted);
  return fitted !== undefined && isNoise(fitted.visualCompound) ? known(fitted.visualCompound, sets.at) : unknown('notReceived');
}

/** Our car's available sets but the fitted one, of a compound the model tells apart, each with its wear. */
function usedSetsOf(s: Usable | undefined, sets: CarSets): TyreModelCar['usedSets'] {
  if (s === undefined) return noSets(sets);
  const out: { compound: NoiseCompound; wearPct: number }[] = [];
  s.sets.forEach((x, i) => {
    if (x.available && !x.fitted && i !== s.fittedIdx && isNoise(x.visualCompound)) out.push({ compound: x.visualCompound, wearPct: x.wearPct });
  });
  return known(out, s.at);
}

/**
 * Our car's sets for the next race (SP4.3e Task 3b): every set available now (the fitted one included) plus those
 * reserved for it (`forNextRace`, step 1), of a compound the model tells apart, each with its wear.
 */
function raceSetsOf(s: Usable | undefined, sets: CarSets): Known<{ compound: NoiseCompound; wearPct: number }[]> {
  if (s === undefined) return noSets(sets);
  const out: { compound: NoiseCompound; wearPct: number }[] = [];
  for (const x of s.sets) {
    if ((x.available || x.forNextRace === true) && isNoise(x.visualCompound)) out.push({ compound: x.visualCompound, wearPct: x.wearPct });
  }
  return known(out, s.at);
}

// ---------------------------------------------------------------------------------------------------------------------
// The fit and the output

/** What a car's fit was computed for: its fitted set and its driver; a fit of another set or driver is not this car's now. */
type FitBasis = { set: FittedSet | undefined; human: boolean };

/** The fitted compound's inputs the fit holds, so `tyre-model` builds what the wear now moves: its loss per %, ν, the fitted set's laps. */
type FittedInputs = CompoundInputs & { compound: NoiseCompound };

/**
 * One car's fit (ruling R53): its `tyre-model` terms as of the fit's run, of which `tyre-model` takes as they are those
 * that do not depend on the wear now (every compound's terms but the fitted one's loss per % and ν, the fresh sets, the
 * type deltas, the fitted set's life span, the used sets); the fitted compound's inputs it builds them from now; what
 * they were computed for.
 */
export type TyreModelFitCar = TyreModelCar & { basis: FitBasis; fitted: FittedInputs | undefined };

/** `tyre-model-fit`'s output: per car in the session its fit. */
export type TyreModelFitOutput = Record<CarId, TyreModelFitCar>;

/** A car's tyres now from `tyresOf`, given its laps (read only where needed). */
type TyresOf = (car: CarId, laps: () => readonly LapRecord[]) => TyresNow;

/** The race model's source of one run: its values and the session's roles (C39, C62c), or why there are none (C3). */
type Source = Known<{ m: ModelValues; roles: DeepReadonly<ModelRoles> }>;

/**
 * `view` with each car's sets the run's (`setsOf`, slot by slot): what the owners `usableLifeOf`, `cornerShareOf` and
 * `rolesOf` read as the sets now, so the as-of form reads the projection's sets as the scheduled run reads the live ones.
 */
function withSetsNow(view: AsOfView, setsNow: AsOfView['fixed']['setsNow']): AsOfView {
  const fixed = Object.create(view.fixed, { setsNow: { value: setsNow, enumerable: true } }) as AsOfView['fixed'];
  return Object.create(view, { fixed: { value: fixed, enumerable: true } }) as AsOfView;
}

/** One run's shared inputs, each read once and only where needed: the config, the laps by car, our cars, the cars' tyres and the race model's source. */
function runOf(view: AsOfView, tyresOf: TyresOf) {
  const c = configOf(TYRE_MODEL_CONFIG, view);
  let lapsBy: ReadonlyMap<CarId, readonly LapRecord[]> | undefined;
  const lapsOf = (id: CarId): readonly LapRecord[] => (lapsBy ??= lapsByCar(view.history)).get(id) ?? [];
  const player = view.fixed.playerCar;
  const teammate = view.fixed.teammateCar;
  const ours = player.known ? ourCars({ playerCar: player.value, teammateCar: teammate.known ? teammate.value : undefined }) : [];
  const tyresBy = new Map<CarId, TyresNow>();
  const tyresOfCar = (id: CarId): TyresNow => {
    let t = tyresBy.get(id);
    if (t === undefined) {
      t = tyresOf(id, () => lapsOf(id));
      tyresBy.set(id, t);
    }
    return t;
  };
  // the player's sets are read once, for its own terms
  let ourSets: { s: Usable | undefined } | undefined;
  const ourSetsOf = (): Usable | undefined => (ourSets ??= { s: player.known ? usable(tyresOfCar(player.value).sets) : undefined }).s;

  // the view the race model's owners read, with every car's sets this run's (built once, on the first fit)
  let modelView: AsOfView | undefined;
  const modelViewOf = (): AsOfView => {
    if (modelView === undefined) {
      const slots = Math.max(view.fixed.setsNow?.length ?? 0, ...carsOf(view).map((id) => id + 1));
      const setsNow = Array.from({ length: slots }, (_, slot) => tyresOfCar(slot as CarId).sets) as AsOfView['fixed']['setsNow'];
      modelView = withSetsNow(view, setsNow);
    }
    return modelView;
  };
  let source: Source | undefined;
  const sourceOf = (): Source => {
    if (source !== undefined) return source;
    const at = modelViewOf();
    const roles = rolesOf(at);
    if (!roles.known) return (source = roles);
    const points = pointValuesOf(at, roles.value, 'live');
    return (source = points.known ? known({ m: modelValuesOf(points.value), roles: roles.value }, 0) : points);
  };
  let wet: WetParams | undefined;
  const wetOf = (): WetParams => (wet ??= wetParamsOf(view));
  // every car's corner shares, from one pass back over the laps (built once, on the first car's inputs)
  let shares: readonly Record<NoiseCompound, Corners<number>>[] | undefined;
  const sharesOf = (id: CarId): Record<NoiseCompound, Corners<number>> => {
    const at = modelViewOf();
    shares ??= cornerSharesOf(at, Math.max(at.fixed.setsNow?.length ?? 0, id + 1));
    return (shares[id] ?? cornerSharesOf(at, id + 1)[id]) as Record<NoiseCompound, Corners<number>>;
  };

  /** A car's inputs of every compound and its base lap: the race model's values on the car's usable lives and corner shares. */
  const inputsOf = (id: CarId): { inputs: Record<NoiseCompound, CompoundInputs>; baseMs: Known<number> } => {
    const src = sourceOf();
    const shares = sharesOf(id);
    const inputs = {} as Record<NoiseCompound, CompoundInputs>;
    if (!src.known) {
      for (const compound of NOISE_COMPOUNDS) inputs[compound] = { rate: src as Known<never>, shares: shares[compound], tyreLap: src as Known<never> };
      return { inputs, baseMs: src as Known<never> };
    }
    const { m, roles } = src.value;
    const lives = {} as Record<NoiseCompound, Known<number>>;
    for (const compound of NOISE_COMPOUNDS) lives[compound] = usableLifeOf(modelViewOf(), id, compound);
    const usableLifeLaps = Object.fromEntries(NOISE_COMPOUNDS.map((x) => [x, lives[x].known ? lives[x].value : null])) as ModelContext['usableLifeLaps'];
    for (const compound of NOISE_COMPOUNDS) {
      const life = lives[compound];
      const w = life.known ? wearRateFrom(m, roles, { usableLifeLaps }, id, compound) : life;
      inputs[compound] = { rate: w.known && life.known ? known(w.value.ratePct, life.at) : (w as Known<never>), shares: shares[compound], tyreLap: tyreLapValuesFrom(m, roles, compound) };
    }
    const carLap = carLapValuesFrom(m, roles, id, roles.cars[id]?.role ?? 'ai');
    return { inputs, baseMs: carLap.known ? known(carLap.value.baseMs, 0) : carLap };
  };

  /** A car's fit (`effect`: its rows), from the race model's values, its tyres and sets now. */
  const fitOf = (id: CarId, effect: TyreModelEffect): TyreModelFitCar => {
    const tyres = tyresOfCar(id);
    const sets = player.known && id === player.value ? ourSetsOf() : usable(tyres.sets);
    const on = tyres.set !== undefined && isNoise(tyres.set.visualCompound) ? tyres.set.visualCompound : undefined;
    const { inputs, baseMs } = inputsOf(id);
    const wear = meanWear(tyres.wearPct);
    const atZero = known(0, 0);
    const compounds = Object.fromEntries(NOISE_COMPOUNDS.map((x) => [x, compoundFrom(x, inputs[x], baseMs, wetOf(), x === on ? wear : atZero, c.limitPct)])) as Record<NoiseCompound, TyreModelCompound>;
    const fitted: FittedInputs | undefined = on === undefined ? undefined : { ...inputs[on], compound: on };
    return {
      compounds,
      typeDeltaMs: typeDeltasOf(sets, tyres.sets),
      freshSets: freshSetsOf(sets, tyres.sets),
      limitPct: c.limitPct,
      fittedLapsToLimit: fittedLapsToLimit(tyres.wearPct, on === undefined ? undefined : compounds[on].wearRatePct, c.limitPct),
      fittedCompound: fittedCompoundOf(tyres.sets),
      fittedLifeSpanLaps: lifeSpanOf(sets, tyres.sets),
      usedSets: ours.includes(id) ? usedSetsOf(sets, tyres.sets) : unknown('notApplicable'),
      raceSets: ours.includes(id) ? raceSetsOf(sets, tyres.sets) : unknown('notApplicable'),
      basis: { set: tyres.set, human: effect.human === true },
      fitted,
    };
  };

  /**
   * A car's output from its fit and its tyres now: the fit's objects as they are; new ones only for what the wear now
   * moves: the fitted compound's loss per % and ν (its rates, fresh offset and fresh-set laps the fit's), and the fitted
   * set's laps to the limit.
   */
  const carOf = (id: CarId, fit: DeepReadonly<TyreModelFitCar>): TyreModelCar => {
    const tyres = tyresOfCar(id);
    const f = fit.fitted;
    let compounds = fit.compounds as Record<NoiseCompound, TyreModelCompound>;
    if (f !== undefined) {
      const held = compounds[f.compound];
      compounds = { ...compounds, [f.compound]: { ...held, ...lossAndNu(f, meanWear(tyres.wearPct)) } };
    }
    return {
      compounds,
      typeDeltaMs: fit.typeDeltaMs as TyreModelCar['typeDeltaMs'],
      freshSets: fit.freshSets as TyreModelCar['freshSets'],
      limitPct: c.limitPct,
      fittedLapsToLimit: fittedLapsToLimit(tyres.wearPct, f === undefined ? undefined : compounds[f.compound].wearRatePct, c.limitPct),
      // the set fitted now (a new set reaches it at once, not with the fit's next run)
      fittedCompound: fittedCompoundOf(tyres.sets),
      fittedLifeSpanLaps: fit.fittedLifeSpanLaps as Known<number>,
      usedSets: fit.usedSets as TyreModelCar['usedSets'],
      raceSets: (fit.raceSets ?? unknown('notReceived')) as NonNullable<TyreModelCar['raceSets']>,
    };
  };

  /** Whether `fit` was computed for the car as it is now: the same fitted set (compound and age) and the same driver. */
  const holds = (id: CarId, effect: TyreModelEffect, fit: DeepReadonly<TyreModelFitCar>): boolean => {
    const a = fit.basis.set;
    const b = tyresOfCar(id).set;
    const sameSet = a === undefined || b === undefined ? a === b : a.actualCompound === b.actualCompound && a.visualCompound === b.visualCompound && a.age === b.age;
    return sameSet && fit.basis.human === (effect.human === true);
  };

  return { effects: effectsByCar(view), fitOf, carOf, holds };
}

/** `tyre-model-fit`'s output on `view` for `cars` (each with its rows, `TYRE_MODEL_BEHAVIOUR`: a car not in the session has none). */
export function tyreModelFitOf(view: AsOfView, cars: readonly CarId[], tyresOf: TyresOf): TyreModelFitOutput {
  const run = runOf(view, tyresOf);
  const out: TyreModelFitOutput = {};
  for (const id of cars) {
    const effect = run.effects.get(id);
    if (effect?.inSession === true) out[id] = run.fitOf(id, effect);
  }
  return out;
}

/**
 * `tyre-model`'s output on `view` for `cars` (each with its rows, `TYRE_MODEL_BEHAVIOUR`: a car not in the session has
 * none), each car's tyres now from `tyresOf`: built on `fit`, the fit's output, where it holds for the car (`holds`),
 * else on the car's fit computed here (`tyreModelFitOf`'s per-car function; without `fit`, every car's).
 */
export function tyreModelOf(view: AsOfView, cars: readonly CarId[], tyresOf: TyresOf, fit?: DeepReadonly<TyreModelFitOutput>): TyreModelOutput {
  const run = runOf(view, tyresOf);
  const out: TyreModelOutput = {};
  for (const id of cars) {
    const effect = run.effects.get(id);
    if (effect?.inSession !== true) continue;
    const held = fit?.[id];
    out[id] = run.carOf(id, held !== undefined && run.holds(id, effect, held) ? held : run.fitOf(id, effect));
  }
  return out;
}
