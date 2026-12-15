// `imperfection`'s estimator (race model Plan 2 E18; math §2.7, §3.2, §8.1; design §8, §11; R44, R60, R61, R62, R65;
// C31, C43, C62a, C86; supervisor rulings Q1–Q6 of round 2): `imperfection.distribution`, the block of a driver role's
// small-mistake scale θ and shape k (kind 1 both, levels on the log). A lap = the best lap possible in its state + ε ≥ 0
// (design §11), ε gamma-distributed (Q1). Per lap ε = the signed sum of its own mini-sector losses against F6's
// reference (Q2, Q4; `epsilon.ts`), less the lap formula's change in state between the mean state of the reference
// laps and the lap (`statePartMs`, Q5; `state.ts`; secant sensitivities to the values read); a lap whose ε ≤ 0 then
// gives none (dropped, never clamped, Q3). Per session the maximum-likelihood gamma fit (`gamma.ts`), scale and shape
// with their Fisher covariance, observed as one block (Q6); `estimate` pools each on the log through `perSessionPooled`
// (`pooling.ts`). `measure` keeps the raw losses and the states (quick, C31.1: no read value); F6 is the one detector
// (C43): `measure` folds it over the slice, a run's refined calculator takes `mistakes`' output (`liveFrom`).
import type { EntryKey, MistakesOutput, ParentRef, ProfileId, ProfileKind, ValueRef } from '@pitwall/domain';
import type { BlockObservation, CalculatorId, ChangeTrigger, DeepReadonly, Estimator, EstimatorId, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { mistakesOf } from '../incident-rates/counts.ts';
import { AI_POPULATION, combineSessions, discountSessions, DRIVER_DEFAULTS, dropSessions, groupsOf, keysOf, refOf, writeGroup } from '../incident-rates/pooling.ts';
import { MISTAKES } from '../mistakes/index.ts';
import { IMPERFECTION_BLOCKS } from './entries.ts';
import { epsilonsOf, type SessionEpsilons } from './epsilon.ts';
import { biasCorrected, gammaFit, type GammaFit } from './gamma.ts';
import { declarationOf, scaleOf, secantOf } from '../shared/refine/secant.ts';
import { fitGroup, type PooledMember } from './pooling.ts';
import { epsilonsAt, fitsOf, prepare, STATE_SUBTRACTS, type Prepared, type ReadCache } from './state.ts';

/** How an estimator's refined calculator reads this session (M8's `refinedCalculator` spec): its live triggers and `liveFrom` `mistakes`. */
export type ImperfectionLive = {
  live: readonly ChangeTrigger[];
  liveFrom?: { unit: CalculatorId; statistic: (output: unknown, slice: DeepReadonly<SessionSlice>) => unknown };
};

export const DISTRIBUTION = 'imperfection.distribution';
const SCALE = 'imperfection.scale';
const SHAPE = 'imperfection.shape';

/** The statistic: one entry per session, in the order combined. */
export type DistributionStat = readonly SessionEpsilons[];

/**
 * The pace chain it reads (plan row E18, design §8 "pace", review F8): `driver-pace.offset` and its reads (E11's row:
 * `car-pace.offset`, every tyre-pace estimator: E3's two and R80's loss curve and loss scale, which the state part
 * reads; `track-evolution.fuel-evolution`). The car, driver and race-mode terms are one session's constants and cancel
 * between a lap and its reference laps; the state part does not.
 */
const PACE_CHAIN: readonly EstimatorId[] = [
  'driver-pace.offset',
  'car-pace.offset',
  'tyre-pace.fresh-offset',
  'tyre-pace.loss-curve',
  'tyre-pace.loss-scale',
  'track-evolution.fuel-evolution',
];

/**
 * Entry-keys §3: the value and each profile's τs pull toward the same key of their population (an AI driver's the AI
 * driver population, a person's driver defaults); the populations' own keys and every between spread are roots.
 */
const parentsOf = (key: EntryKey): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(key);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ aiDriver: { profile: AI_POPULATION, key: x }, person: { profile: DRIVER_DEFAULTS, key: x }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [key]: shrinking(key),
    [k.tauRound]: shrinking(k.tauRound),
    [k.tauSession]: shrinking(k.tauSession),
    [k.tauRoundBetween]: root,
    [k.tauSessionBetween]: root,
    [k.tauBetween]: root,
  };
};

const entriesOf = (key: EntryKey): EntryKey[] => {
  const k = keysOf(key);
  return [key, k.tauRound, k.tauRoundBetween, k.tauSession, k.tauSessionBetween, k.tauBetween];
};

const namedOf = (s: DistributionStat): Set<ProfileId> => {
  const named = new Set<ProfileId>();
  for (const e of s) for (const p of Object.keys(e.byProfile)) named.add(p);
  return named;
};

/** The fit of a profile's laps at the table's values. */
const fitAt = (p: Prepared): GammaFit | undefined => gammaFit(epsilonsAt(p));

// ---------------------------------------------------------------------------------------------------------------------
// The observation: one block per driver role (Q6)

/**
 * The block of `profile`'s scale and shape, their covariance, and their sensitivities to each value read: the fit's
 * §8.1 secant in the value over its own spread (`fitsOf`; ruling Q5, R18), so the fit's curvature and a lap crossing
 * ε = 0 within the step are in it as in the fit; a value at which one point has no fit, or which moves no lap, gives none.
 */
function blockOf(sessions: readonly SessionEpsilons[], profile: ProfileId, read: ReadValue, cache: ReadCache): BlockObservation | undefined {
  const p = prepare(sessions, profile, read, cache);
  const { fit, moved } = fitsOf(p);
  if (fit === undefined) return undefined;
  const scaleRef = refOf(profile, SCALE);
  const shapeRef = refOf(profile, SHAPE);
  const dScale: Record<ValueRef, number> = {};
  const dShape: Record<ValueRef, number> = {};
  const scaleScale = scaleOf(declarationOf(SCALE), fit.scale);
  const shapeScale = scaleOf(declarationOf(SHAPE), fit.shape);
  for (const m of moved) {
    const { atFrom, atTo } = m;
    if (atFrom === undefined || atTo === undefined) continue;
    const ref = p.refs[m.index] as ValueRef;
    // the one helper's secant over the moved fits (its points are `fitsOf`'s), on each value's scale (R96)
    const of = (pick: (g: GammaFit) => number) => (by: number): number => pick(by === m.from ? atFrom : by === m.to ? atTo : fit);
    const x = p.values[m.index] as number;
    const own = p.owns[m.index] as number;
    const key = p.keys[m.index] as EntryKey;
    const scale = secantOf(of((g) => g.scale), x, own, key, fit.scale, scaleScale);
    const shape = secantOf(of((g) => g.shape), x, own, key, fit.shape, shapeScale);
    if (scale !== 0) dScale[ref] = scale;
    if (shape !== 0) dShape[ref] = shape;
  }
  return {
    kind: 'normalBlock',
    refs: [scaleRef, shapeRef],
    values: [fit.scale, fit.shape],
    covariance: [
      [fit.cov.scale, fit.cov.cross],
      [fit.cov.cross, fit.cov.shape],
    ],
    df: Math.max(0, fit.n - 2),
    sensitivities: { [scaleRef]: dScale, [shapeRef]: dShape },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The estimator

const distribution: Estimator<DistributionStat> = {
  id: DISTRIBUTION,
  unit: 'imperfection',
  entries: [...entriesOf(SCALE), ...entriesOf(SHAPE)],
  blockBecause: IMPERFECTION_BLOCKS[DISTRIBUTION] as string,
  isolatedBy:
    "the driver role's laps whose every mini-sector F6 measured as an own loss under 5 s against the driver's own reference: per lap the signed sum of those losses less the lap formula's change in state since the reference laps, a gamma's draw (ε > 0); per session the maximum-likelihood gamma fit",
  reads: PACE_CHAIN,
  subtracts: STATE_SUBTRACTS,
  kind: 'quick',
  version: 1,
  parents: { ...parentsOf(SCALE), ...parentsOf(SHAPE) },
  measure: (slice, ctx) => [epsilonsOf(mistakesOf(slice, ctx), slice)],
  empty: [],
  combine: combineSessions,
  subtract: dropSessions,
  discount: discountSessions,
  estimate: (s, prior, read, ctx) => {
    const out: ProfileValues = {};
    const cache: ReadCache = new Map();
    for (const [population, named] of groupsOf(namedOf(s))) {
      const members: Record<typeof SCALE | typeof SHAPE, PooledMember[]> = { [SCALE]: [], [SHAPE]: [] };
      for (const id of named) {
        const scale: PooledMember = { id, sessions: [] };
        const shape: PooledMember = { id, sessions: [] };
        for (const e of s) {
          if (!Object.hasOwn(e.byProfile, id)) continue;
          const fit = fitAt(prepare([e], id, read, cache));
          if (fit === undefined) continue;
          const session = { weight: e.weight, round: e.round, ref: e.ref };
          // the bias-corrected shape and scale (round-2 ruling Q1 (c)) on the log (the entries' levelUnit), each se by
          // the delta method from the fit's Fisher information
          const c = biasCorrected(fit);
          scale.sessions.push({ ...session, centre: { value: Math.log(c.scale), se: Math.sqrt(fit.cov.scale) / fit.scale } });
          shape.sessions.push({ ...session, centre: { value: Math.log(c.shape), se: Math.sqrt(fit.cov.shape) / fit.shape } });
        }
        if (scale.sessions.length > 0) {
          members[SCALE].push(scale);
          members[SHAPE].push(shape);
        }
      }
      for (const key of [SCALE, SHAPE] as const) writeGroup(out, key, population, named, fitGroup(key, population, members[key], prior, ctx.hyper.nu), prior, ctx.hyper, false);
    }
    return out;
  },
  fromValue: () => [],
  observe: (s, read) => {
    const blocks: BlockObservation[] = [];
    const cache: ReadCache = new Map();
    for (const p of namedOf(s)) {
      const b = blockOf(s, p, read, cache);
      if (b !== undefined) blocks.push(b);
    }
    return { values: {}, blocks };
  },
};

/** The unit's estimators (C62a). */
export const IMPERFECTION_ESTIMATORS: readonly Estimator<unknown>[] = [distribution] as readonly Estimator<unknown>[];

/** Per estimator, its refined calculator's spec: it reruns on the mini-sectors and reads this session from `mistakes`' output (C43). */
export const IMPERFECTION_LIVE: Readonly<Record<EstimatorId, ImperfectionLive>> = {
  // the weather list: `dryLap` reads it (round-2 ruling Q4; C41)
  [DISTRIBUTION]: { live: ['miniSectors', 'weather'], liveFrom: { unit: MISTAKES, statistic: (output, slice) => [epsilonsOf(output as DeepReadonly<MistakesOutput>, slice)] } },
};
