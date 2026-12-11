// `tyre-model`'s path on the race model's profiles (race model Plan 2 C3; math §2.2; R31): a car's wear rate on an actual
// compound from the refined values of `wear-factors` and `wear-terms` (their unit aggregates, C43), per role through
// `profileFor` (C39). The unit does not call it yet; Plan 3 switches it.
import {
  actualCompoundFromCode,
  known,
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
import { driverRoleNow, profileFor, type AsOfView, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import type { ModelValues } from '../shared/model-values/index.ts';
import { chainCovariance } from '../shared/estimation/index.ts';
import { WEAR_FACTORS_REFINED, type WearFactorsRefined } from '../wear-factors/index.ts';
import { WEAR_TERMS_REFINED, type WearTermsRefined } from '../wear-terms/index.ts';

/** The game's wear limit the usable life counts to (math §2.2: 70 / usableLife is the game's own rate). */
const WEAR_LIMIT_PCT = 70;

/** The root of the driver profiles: what an unassigned human role reads (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

/** The neutralisation a lap runs under: green carries no neutralised factor. */
export type WearCondition = 'green' | 'vsc' | 'sc';

type ByProfile = DeepReadonly<Record<ProfileId, Record<EntryKey, ProfileValue>>>;

/** A refined aggregate's `byProfile`, or why there is none (C3). */
const byProfileOf = (view: EngineView, id: string): Known<ByProfile> => {
  const out = view.outputs.get(id) as Known<DeepReadonly<WearFactorsRefined | WearTermsRefined>> | undefined;
  if (out === undefined) return unknown('notReceived');
  if (!out.known) return unknown(out.reason);
  return known(out.value.byProfile, out.at);
};

/** The car's driver role now: the engine's one reader of its open car-driver span (`driverRoleNow`, C17, C39). */
const roleNow = (view: EngineView, car: CarId): 'ai' | 'human' | undefined => driverRoleNow(view, car) ?? undefined;

/**
 * The set whose usable life stands for `compound` (supervisor ruling Q4): the fitted set if it is that compound, else
 * the first available set of it. A rival whose sets realism hides reads our car's (ruling Q3: the game's figure per
 * compound, track and race length is the same for every car).
 */
const lifeSetOf = (view: EngineView, car: CarId, compound: string): Known<DeepReadonly<TyreSet>> => {
  const setsOf = (id: CarId) => view.live.cars.find((c) => c.id === id)?.tyres.sets;
  let sets = setsOf(car);
  if (sets === undefined) return unknown('notReceived');
  if (!sets.known && sets.reason === 'realism' && car !== view.live.playerCar) sets = setsOf(view.live.playerCar) ?? sets;
  if (!sets.known) return unknown(sets.reason);
  const { sets: list, fittedIdx } = sets.value;
  const fitted = list[fittedIdx];
  const set = fitted !== undefined && fitted.actualCompound === compound ? fitted : list.find((s) => s.actualCompound === compound && s.available);
  if (set === undefined || !(set.usableLifeLaps > 0)) return unknown('noSet');
  return known(set, sets.at);
};

/**
 * The wear rate of `car` on actual compound `compound` (game id: 16–22, 7, 8) in % per lap, in the mean of the four
 * corners: 70 / usableLife × tyre factor × the track's correction of the compound × the driver role's factor ×
 * neutralised term (`condition`, default green: none), formed in logs; `sd` its spread in % per lap from the chain
 * covariance of those values (M2b), on the log scale. Every refined value already carries its levels: nothing is added.
 * No wetness terms (R31).
 */
export function wearRateFromProfiles(view: EngineView, car: CarId, compound: number, condition: WearCondition = 'green'): Known<{ ratePct: number; sd: number }> {
  const profiles = view.profiles;
  if (!profiles.known) return unknown(profiles.reason);
  const factors = byProfileOf(view, WEAR_FACTORS_REFINED);
  if (!factors.known) return unknown(factors.reason);
  const terms = byProfileOf(view, WEAR_TERMS_REFINED);
  if (condition !== 'green' && !terms.known) return unknown(terms.reason);

  const p = profiles.value;
  const track = profileFor(p, { kind: 'track' });
  const tyre = profileFor(p, { kind: 'tyre', compound });
  const role = roleNow(view, car);
  if (track === null || tyre === null || role === undefined) return unknown('notApplicable');
  const driver = role === 'ai' ? profileFor(p, { kind: 'aiDriver', car }) : (profileFor(p, { kind: 'humanDriver', car }) ?? DRIVER_DEFAULTS);
  if (driver === null) return unknown('notApplicable');

  const life = lifeSetOf(view, car, actualCompoundFromCode(compound));
  if (!life.known) return unknown(life.reason);

  const rl = view.live.session.settings.raceLength;
  const reads: { source: ByProfile; profile: ProfileId; key: EntryKey }[] = [
    { source: factors.value, profile: tyre, key: 'wear-factors.tyre' },
    { source: factors.value, profile: track, key: `wear-factors.trackCorrection.${compound}` },
    { source: factors.value, profile: driver, key: 'wear-factors.driver' },
  ];
  if (condition !== 'green' && terms.known) reads.push({ source: terms.value, profile: tyre, key: `wear-terms.neutralised.${condition}` });

  // each factor at the live setting (R68), with its ref as the chain names it (`<profile>|<key>[#<rl>]`)
  const read: { ref: ValueRef; v: DeepReadonly<ProfileValue> }[] = [];
  for (const r of reads) {
    const own = Object.hasOwn(r.source, r.profile) ? r.source[r.profile] : undefined;
    if (own === undefined) return unknown('notApplicable');
    const v = valueAt(own as Record<EntryKey, ProfileValue>, r.key, rl);
    if (!v.value.known || !(v.value.value > 0)) return unknown(v.value.known ? 'notApplicable' : v.value.reason);
    read.push({ ref: `${r.profile}|${rl === 'unknown' ? r.key : `${r.key}#${rl}`}`, v });
  }

  const logRate = Math.log(WEAR_LIMIT_PCT / life.value.usableLifeLaps) + read.reduce((s, r) => s + Math.log((r.v.value as { value: number }).value), 0);
  const ratePct = Math.exp(logRate);

  // the chain over the read values and every refined value they read, transitively (M2b; a ref outside the
  // aggregates is a fixed input to the chain)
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

/**
 * Car `car`'s wear rate on `compound` from a source of values and the session's roles (simulator switch Task B; math
 * §2.2, the mean of the four corners): `70 / ctx.usableLifeLaps[compound]` × the tyre's factor × the track's correction
 * of the compound × the driver role's factor; the tyre's `wear-terms.neutralised.sc` and `.vsc` as the neutralised
 * factors. Type-only stub of the test phase.
 */
export declare function wearRateFrom(
  m: ModelValues,
  roles: DeepReadonly<ModelRoles>,
  ctx: DeepReadonly<ModelContext>,
  car: CarId,
  compound: NoiseCompound,
): Known<{ ratePct: number; scFactor: number; vscFactor: number }>;

/**
 * The game's usable life of `compound` for car `car` (review B10): from any of the car's sets of it, used ones included
 * (`fixed.setsNow` on an as-of view). Type-only stub of the test phase.
 */
export declare function usableLifeOf(view: DeepReadonly<AsOfView>, car: CarId, compound: NoiseCompound): Known<number>;

/**
 * Car `car`'s corner shares per compound (R90; user A19 b): a corner's observed share of a set's wear (corner wear /
 * mean wear) on that compound, else the fitted set's, else 1. Type-only stub of the test phase.
 */
export declare function cornerShareOf(view: DeepReadonly<AsOfView>, car: CarId): Record<NoiseCompound, Corners<number>>;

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
