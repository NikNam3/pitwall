// `tyre-model`'s path on the race model's profiles (race model Plan 2 C3; math §2.2; R31, R90): a car's wear rate on a
// compound over a source of values and the session's roles (`wearRateFrom`, simulator switch Task B), the refined values
// of `wear-factors` and `wear-terms` (C43); the view reader `wearRateFromProfiles` is its wrapper on the view's point
// values (its spread from the chain over the unit aggregates, Task B ruling Q2 a). The owners of what the race model's
// build context reads of a car's tyres (review B10): `usableLifeOf` and `cornerShareOf`.
import {
  ActualCompound,
  actualCompoundFromCode,
  known,
  NOISE_COMPOUNDS,
  unknown,
  valueAt,
  type CarId,
  type ChainedValue,
  type Corners,
  type EntryKey,
  type Known,
  type ModelContext,
  type ModelRoles,
  type NoiseCompound,
  type ProfileId,
  type ProfileValue,
  type TyreSet,
  type ValueRef,
} from '@pitwall/domain';
import { asOfNow, profileFor, type AsOfView, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { chainCovariance } from '../shared/estimation/index.ts';
import { modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../shared/model-values/index.ts';
import { driverProfileOf, withTyreRole } from '../shared/race-model/roles.ts';
import { WEAR_FACTORS_REFINED, type WearFactorsRefined } from '../wear-factors/index.ts';
import { WEAR_TERMS_REFINED, type WearTermsRefined } from '../wear-terms/index.ts';

/** The game's wear limit the usable life counts to (math §2.2: 70 / usableLife is the game's own rate). */
const WEAR_LIMIT_PCT = 70;

/** The neutralisation a lap runs under: green carries no neutralised factor. */
export type WearCondition = 'green' | 'vsc' | 'sc';

type ByProfile = DeepReadonly<Record<ProfileId, Record<EntryKey, ProfileValue>>>;

const NONE = unknown('notApplicable');

// ---------------------------------------------------------------------------------------------------------------------
// The builder over a source of values

/** The track's correction key of a tyre role's profile (`tyre:<code>` → `wear-factors.trackCorrection.<code>`), built once per profile. */
const CORRECTION_KEY = new Map<ProfileId, EntryKey>();
const correctionKeyOf = (tyre: ProfileId): EntryKey => {
  let key = CORRECTION_KEY.get(tyre);
  if (key === undefined) CORRECTION_KEY.set(tyre, (key = `wear-factors.trackCorrection.${tyre.slice(tyre.indexOf(':') + 1)}`));
  return key;
};

/** A factor the rate multiplies: known and > 0 (a log is taken), else unknown (C3). */
const factor = (v: Known<number>): Known<number> => (!v.known || v.value > 0 ? v : NONE);

/**
 * Car `car`'s mean wear rate on `compound` in green (% per lap, mean of the four corners; math §2.2): 70 / the game's
 * usable life × the tyre's factor × the track's correction of the compound × the driver role's factor; unknown when a
 * role, the usable life or a factor is (C3). An inter's or wet's deferred factors read as points (R92, review N6).
 */
function meanRateFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, lifeLaps: number | null | undefined, car: CarId, compound: NoiseCompound): Known<number> {
  const base = tyreBaseRateFrom(m, roles, lifeLaps, compound);
  if (!base.known) return base;
  const d = driverWearFactorFrom(m, roles, car);
  if (!d.known) return d;
  return known(base.value * d.value, 0);
}

/** The rate's compound part (% per lap): 70 / the game's usable life × the tyre's factor × the track's correction of the compound. */
function tyreBaseRateFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, lifeLaps: number | null | undefined, compound: NoiseCompound): Known<number> {
  const tyre = roles.tyres[compound];
  if (tyre === null || lifeLaps === null || lifeLaps === undefined || !(lifeLaps > 0)) return NONE;
  const rl = roles.raceLength;
  const t = factor(m.read(tyre, 'wear-factors.tyre', rl));
  if (!t.known) return t;
  const c = factor(m.read(roles.track, correctionKeyOf(tyre), rl));
  if (!c.known) return c;
  return known((WEAR_LIMIT_PCT / lifeLaps) * t.value * c.value, 0);
}

/** The rate's car part: car `car`'s driver role's factor (`wear-factors.driver`; the role `roles` names now). */
export function driverWearFactorFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, car: CarId): Known<number> {
  const driver = driverProfileOf(roles, car);
  return driver === null ? NONE : factor(m.read(driver, 'wear-factors.driver', roles.raceLength));
}

/** A compound's wear (`wearRateFrom`'s compound part, built once per compound): the rate before the driver's factor, the neutralised factors. */
export type TyreWear = { basePct: number; scFactor: number; vscFactor: number };

/** `wearRateFrom`'s compound part: 70 / `ctx.usableLifeLaps[compound]` × the tyre's factor × the track's correction; the tyre's neutralised factors. */
export function tyreWearFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, ctx: DeepReadonly<Pick<ModelContext, 'usableLifeLaps'>>, compound: NoiseCompound): Known<TyreWear> {
  const base = tyreBaseRateFrom(m, roles, ctx.usableLifeLaps[compound], compound);
  if (!base.known) return base;
  const sc = neutralisedFactorFrom(m, roles, compound, 'sc');
  if (!sc.known) return sc;
  const vsc = neutralisedFactorFrom(m, roles, compound, 'vsc');
  if (!vsc.known) return vsc;
  return known({ basePct: base.value, scFactor: sc.value, vscFactor: vsc.value }, 0);
}

/** A car's wear on a compound from the compound part and the driver's factor (`wearRateFrom`'s product). */
export const wearOfParts = (t: DeepReadonly<TyreWear>, driverFactor: number): { ratePct: number; scFactor: number; vscFactor: number } => ({
  ratePct: t.basePct * driverFactor,
  scFactor: t.scFactor,
  vscFactor: t.vscFactor,
});

/** The tyre's neutralised wear factor under `condition` (`wear-terms.neutralised.<sc|vsc>`). */
function neutralisedFactorFrom(m: ModelValues, roles: DeepReadonly<ModelRoles>, compound: NoiseCompound, condition: 'sc' | 'vsc'): Known<number> {
  const tyre = roles.tyres[compound];
  return tyre === null ? NONE : factor(m.read(tyre, `wear-terms.neutralised.${condition}`, roles.raceLength));
}

/**
 * Car `car`'s wear rate on `compound` from a source of values and the session's roles (simulator switch Task B; math
 * §2.2, the mean of the four corners): `70 / ctx.usableLifeLaps[compound]` × the tyre's factor × the track's correction
 * of the compound × the driver role's factor; the tyre's `wear-terms.neutralised.sc` and `.vsc` as the neutralised
 * factors. Every value already carries its levels: nothing is added.
 */
export function wearRateFrom(
  m: ModelValues,
  roles: DeepReadonly<ModelRoles>,
  ctx: DeepReadonly<Pick<ModelContext, 'usableLifeLaps'>>,
  car: CarId,
  compound: NoiseCompound,
): Known<{ ratePct: number; scFactor: number; vscFactor: number }> {
  const t = tyreWearFrom(m, roles, ctx, compound);
  if (!t.known) return t;
  const d = driverWearFactorFrom(m, roles, car);
  if (!d.known) return d;
  return known(wearOfParts(t.value, d.value), 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// What the build context reads of a car's tyres

/** A set's noise compound: its visual compound (soft, medium, hard, inter, wet); `undefined` for none of them. */
const noiseOf = (s: DeepReadonly<TyreSet>): NoiseCompound | undefined => (NOISE_COMPOUNDS as readonly string[]).includes(s.visualCompound) ? (s.visualCompound as NoiseCompound) : undefined;

/**
 * The game's usable life of the sets `matches` picks for car `car` (review B10; supervisor ruling Q4): the fitted set if
 * it matches, else the first available one, else any (a used one included); `fixed.setsNow` on an as-of view. A rival
 * whose sets realism hides reads our car's (ruling Q3: the game's figure per compound, track and race length is the same
 * for every car). Unknown without a matching set with a usable life (C3).
 */
function lifeOfSets(view: DeepReadonly<AsOfView>, car: CarId, matches: (s: DeepReadonly<TyreSet>) => boolean): Known<number> {
  const all = view.fixed.setsNow;
  if (all === null) return unknown('notReceived');
  let sets = all[car];
  if (sets === undefined) return unknown('notReceived');
  const player = view.fixed.playerCar;
  if (!sets.known && sets.reason === 'realism' && player.known && player.value !== car) sets = all[player.value] ?? sets;
  if (!sets.known) return unknown(sets.reason);
  const { sets: list, fittedIdx } = sets.value;
  const fitted = list[fittedIdx];
  const set = fitted !== undefined && matches(fitted) ? fitted : (list.find((s) => matches(s) && s.available) ?? list.find(matches));
  if (set === undefined || !(set.usableLifeLaps > 0)) return unknown('noSet');
  return known(set.usableLifeLaps, sets.at);
}

/**
 * The game's usable life of `compound` for car `car` (review B10): from any of the car's sets of it, used ones included
 * (`fixed.setsNow` on an as-of view); the fitted set first, then an available one.
 */
export function usableLifeOf(view: DeepReadonly<AsOfView>, car: CarId, compound: NoiseCompound): Known<number> {
  return lifeOfSets(view, car, (s) => noiseOf(s) === compound);
}

/**
 * The game's usable life of `compound` for the race, as the race model's build context reads it (simulator switch GX3;
 * C43): the first of the `slots` car slots with a set of it (`usableLifeOf`, used sets included); else as the
 * projection's newest lap with a set of it recorded it (a compound no set in view shows, ruling B a); else
 * `unknown('notReceived')`, never 0 (C3).
 */
export function raceUsableLifeOf(view: DeepReadonly<AsOfView>, compound: NoiseCompound, slots: number): Known<number> {
  for (let k = 0; k < slots; k++) {
    const life = usableLifeOf(view, k as CarId, compound);
    if (life.known) return life;
  }
  const laps = view.history.laps;
  for (let i = laps.length - 1; i >= 0; i--) {
    const sets = laps[i]?.tyreSets;
    if (sets?.known !== true) continue;
    const set = sets.value.find((s) => noiseOf(s) === compound && s.usableLifeLaps > 0);
    if (set !== undefined) return known(set.usableLifeLaps, sets.at);
  }
  return unknown('notReceived');
}

const CORNERS = ['fl', 'fr', 'rl', 'rr'] as const;
const EVEN: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };

/**
 * Car `car`'s corner shares per compound (R90; user A19 b): a corner's observed share of a set's wear (corner wear /
 * mean wear of the four, at the car's latest lap on the compound whose four corners are known and have worn), else the
 * fitted set's compound's, else 1 (a set before it has worn; a car whose wear realism hides, C8).
 */
export function cornerShareOf(view: DeepReadonly<AsOfView>, car: CarId): Record<NoiseCompound, Corners<number>> {
  const observed = new Map<NoiseCompound, Corners<number>>();
  const laps = view.history.laps;
  for (let i = laps.length - 1; i >= 0 && observed.size < NOISE_COMPOUNDS.length; i--) {
    const lap = laps[i];
    if (lap === undefined || lap.carId !== car) continue;
    const compound = (NOISE_COMPOUNDS as readonly string[]).includes(lap.visualCompound) ? (lap.visualCompound as NoiseCompound) : undefined;
    if (compound === undefined || observed.has(compound)) continue;
    const wear = CORNERS.map((c) => lap.wearAtEndPct[c]);
    if (!wear.every((w) => w.known)) continue;
    const values = wear.map((w) => (w as { value: number }).value);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    if (!(mean > 0)) continue;
    observed.set(compound, { fl: (values[0] as number) / mean, fr: (values[1] as number) / mean, rl: (values[2] as number) / mean, rr: (values[3] as number) / mean });
  }
  const sets = view.fixed.setsNow?.[car];
  const fittedSet = sets?.known === true ? sets.value.sets[sets.value.fittedIdx] : undefined;
  const fitted = fittedSet === undefined ? undefined : noiseOf(fittedSet);
  const fallback = (fitted === undefined ? undefined : observed.get(fitted)) ?? EVEN;
  return Object.fromEntries(NOISE_COMPOUNDS.map((c) => [c, { ...(observed.get(c) ?? fallback) }])) as Record<NoiseCompound, Corners<number>>;
}

// ---------------------------------------------------------------------------------------------------------------------
// The view reader

/** A refined aggregate's `byProfile`, or why there is none (C3). */
const byProfileOf = (view: EngineView, id: string): Known<ByProfile> => {
  const out = view.outputs.get(id) as Known<DeepReadonly<WearFactorsRefined | WearTermsRefined>> | undefined;
  if (out === undefined) return unknown('notReceived');
  if (!out.known) return unknown(out.reason);
  return known(out.value.byProfile, out.at);
};

/**
 * The wear rate of `car` on actual compound `compound` (game id: 16–22, 7, 8) in % per lap, in the mean of the four
 * corners: `wearRateFrom`'s product on the view's point values (the roles `rolesOf` names now, R55; C43) × the
 * neutralised term (`condition`, default green: none); `sd` its spread in % per lap from the chain covariance of those
 * values over the unit aggregates (M2b; Task B ruling Q2 a), on the log scale. No wetness terms (R31).
 */
export function wearRateFromProfiles(view: EngineView, car: CarId, compound: number, condition: WearCondition = 'green'): Known<{ ratePct: number; sd: number }> {
  const profiles = view.profiles;
  if (!profiles.known) return unknown(profiles.reason);
  const factors = byProfileOf(view, WEAR_FACTORS_REFINED);
  if (!factors.known) return unknown(factors.reason);
  const terms = byProfileOf(view, WEAR_TERMS_REFINED);
  if (condition !== 'green' && !terms.known) return unknown(terms.reason);

  const asOf = asOfNow(view);
  const roles = rolesOf(asOf);
  if (!roles.known) return roles;
  const tyre = profileFor(profiles.value, { kind: 'tyre', compound });
  const driver = driverProfileOf(roles.value, car);
  if (tyre === null || driver === null) return NONE;
  const actual = actualCompoundFromCode(compound);
  if (actual === ActualCompound.unknown) return NONE;
  const life = lifeOfSets(asOf, car, (s) => s.actualCompound === actual);
  if (!life.known) return unknown(life.reason);

  // the value: the builder on the point values
  const at = withTyreRole(roles.value, compound, tyre);
  const points = pointValuesOf(asOf, at.roles, 'live');
  if (!points.known) return points;
  const m = modelValuesOf(points.value);
  const mean = meanRateFrom(m, at.roles, life.value, car, at.compound);
  if (!mean.known) return mean;
  const neutralised = condition === 'green' ? known(1, 0) : neutralisedFactorFrom(m, at.roles, at.compound, condition);
  if (!neutralised.known) return neutralised;
  const ratePct = mean.value * neutralised.value;

  // the spread: the chain over the same refs in the aggregates (each factor at the live setting, R68)
  const rl = view.live.session.settings.raceLength;
  const reads: { source: ByProfile; profile: ProfileId; key: EntryKey }[] = [
    { source: factors.value, profile: tyre, key: 'wear-factors.tyre' },
    { source: factors.value, profile: at.roles.track, key: `wear-factors.trackCorrection.${compound}` },
    { source: factors.value, profile: driver, key: 'wear-factors.driver' },
  ];
  if (condition !== 'green' && terms.known) reads.push({ source: terms.value, profile: tyre, key: `wear-terms.neutralised.${condition}` });
  const read: { ref: ValueRef; v: DeepReadonly<ProfileValue> }[] = [];
  for (const r of reads) {
    const own = Object.hasOwn(r.source, r.profile) ? r.source[r.profile] : undefined;
    if (own === undefined) return NONE;
    const v = valueAt(own as Record<EntryKey, ProfileValue>, r.key, rl);
    if (!v.value.known || !(v.value.value > 0)) return unknown(v.value.known ? 'notApplicable' : v.value.reason);
    read.push({ ref: `${r.profile}|${rl === 'unknown' ? r.key : `${r.key}#${rl}`}`, v });
  }
  const chained = chainOf(read.map((r) => r.ref), [factors.value, ...(terms.known ? [terms.value] : [])]);
  const refs = read.map((r) => r.ref);
  const cov = chainCovariance(chained, [], refs);
  const values = read.map((r) => (r.v.value as { value: number }).value);
  let varLog = 0;
  for (let i = 0; i < refs.length; i++) {
    for (let j = 0; j < refs.length; j++) varLog += ((cov[i] as number[])[j] as number) / ((values[i] as number) * (values[j] as number));
  }
  return known({ ratePct, sd: ratePct * Math.sqrt(Math.max(0, varLog)) }, Math.max(life.at, factors.at, terms.known ? terms.at : 0));
}

/** The chained values of `refs` and of every known value they read through their sensitivities, found in `sources`. */
const chainOf = (refs: readonly ValueRef[], sources: readonly ByProfile[]): ChainedValue[] => {
  const find = (ref: ValueRef): DeepReadonly<ProfileValue> | undefined => {
    const bar = ref.indexOf('|');
    const profile = ref.slice(0, bar);
    const key = ref.slice(bar + 1);
    for (const s of sources) {
      const own = Object.hasOwn(s, profile) ? s[profile] : undefined;
      const v = own !== undefined && Object.hasOwn(own, key) ? own[key] : undefined;
      if (v !== undefined) return v;
    }
    return undefined;
  };
  const out: ChainedValue[] = [];
  const seen = new Set<ValueRef>();
  const queue = [...refs];
  while (queue.length > 0) {
    const ref = queue.shift() as ValueRef;
    if (seen.has(ref)) continue;
    seen.add(ref);
    const v = find(ref);
    if (v === undefined || !v.value.known) continue;
    const sensitivities = { ...v.sensitivities } as Record<ValueRef, number>;
    const block = v.block === undefined ? undefined : { id: v.block.id, covariance: { ...v.block.covariance } as Record<ValueRef, number> };
    out.push({ ref, value: v.value.value, own: v.own, df: v.df, sensitivities, ...(block !== undefined && { block }) });
    queue.push(...(Object.keys(sensitivities) as ValueRef[]));
  }
  return out;
};
