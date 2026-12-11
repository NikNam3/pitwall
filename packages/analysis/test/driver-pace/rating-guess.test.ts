// `driver-pace.rating-guess` (simulator switch Task R; R89; math §5.2; entry keys §1–§3; design §2, §8; R44, R58, R60,
// R70, R85; C62a, C86): β (`driver-pace.ratingGuess`), an AI driver's push pace per pace-rating point, learned on the AI
// driver population (kind 3, AI stage) from within-team differences: per round and team, the AI teammates' push-pace
// difference against their rating difference, so car pace never enters it; its parent the research β_guess (the
// declared default) ± its spread; in chain order before `car-pace` and `driver-pace.offset`, which read the learned β
// (`C_c` = the team's AI laps minus its drivers' rating terms; an AI driver's parent `β · (rating.pace − r_ref)`).
//
// The simulated world: ten teams whose car pace correlates with their drivers' ratings (r 0.8 between a team's car
// speed and its drivers' mean rating), teammates 6–14 rating points apart, laps by the one lap formula at a planted β.
// Planted numbers are this file's own; β_guess appears only as the declared default (an input), never as an output.
import { describe, expect, it } from 'vitest';
import type { EntryKey, ProfileId, ProfileValue } from '@pitwall/domain';
import { chainOrder, createRng, defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type Rng, type SessionSlice } from '@pitwall/engine/readers';
import { checkEstimator, closeTo, type Simulated } from '../../../engine/test/support/estimator-properties.ts';
import * as analysis from '../../src/index.ts';
import { ALL_ENTRIES, CAR_PACE_ESTIMATORS, DRIVER_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import { neutralOf } from '../../src/shared/entries/index.ts';
import { CAR_SPREAD } from '../car-pace/support.ts';
import { TRACKS } from '../tyre-pace/support.ts';
import {
  AI_DRIVERS,
  AI_POPULATION,
  aiDriverOf,
  BETA,
  CTX,
  docParents,
  driverSession,
  driverValues,
  merged,
  noDataSlice,
  normal,
  num,
  personOf,
  R_REF,
  RATING_GUESS,
  refOf,
  statistics,
  TAU_BETWEEN,
  TAU_S,
  TAU_W,
  TEAMS,
} from './support.ts';

const SLOW = 300_000;

const ID = 'driver-pace.rating-guess';
const KEY: EntryKey = RATING_GUESS;
const OFFSET_ID = 'driver-pace.offset';
const OFFSET_KEY = 'driver-pace.offset';
const CAR_ID = 'car-pace.offset';
const CAR_KEY = 'car-pace.offset';
/** β as a sensitivity names it. */
const BETA_REF = refOf(AI_POPULATION, KEY);

type AnyEstimator = Estimator<unknown>;

const byId = (es: readonly AnyEstimator[], id: string): AnyEstimator => {
  const e = es.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};
const E = (): AnyEstimator => byId(DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[], ID);

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** `e`'s estimate over `slices` (measured, combined in order), `prior` its prior, `read` (default `prior`) its read values. */
const estimateWith = (e: AnyEstimator, slices: readonly DeepReadonly<SessionSlice>[], prior: ProfileValues, read: ProfileValues = prior): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(prior), lookup(read), CTX);
};

/** β as `out` holds it on the AI driver population. */
const betaIn = (out: ProfileValues): ProfileValue => {
  const v = out[AI_POPULATION]?.[KEY];
  if (v === undefined) throw new Error('the estimate holds no β on the AI driver population');
  return v as ProfileValue;
};

/** `values` without β on the AI driver population (a population that never learned it: its prior is the declared default). */
const withoutBeta = (values: ProfileValues): ProfileValues => {
  const { [KEY]: _, ...rest } = values[AI_POPULATION] ?? {};
  return { ...values, [AI_POPULATION]: rest };
};

// ---------------------------------------------------------------------------------------------------------------------
// The simulated world

/** The planted spread of an AI driver's own push pace about its rating term (pctLap). */
const OWN_SD = 0.001;

/** `n` values `sd · z`, recentred to mean 0 exactly. */
const centred = (rng: Rng, n: number, sd: number): number[] => {
  const raw = Array.from({ length: n }, () => sd * normal(rng));
  const m = raw.reduce((a, b) => a + b, 0) / n;
  return raw.map((x) => x - m);
};

/** One planted world: β, the ten teams' car offsets, every AI driver's rating, each slot's own push-pace deviation. */
type World = { beta: number; offsets: Record<ProfileId, number>; rating: (driver: ProfileId) => number; own: readonly number[] };

/**
 * A world at `beta`: per team a speed z (its car offset `−CAR_SPREAD · z`, recentred) and its drivers' mean rating
 * `r_ref + 5 · (0.8 z + 0.6 w)` (so car speed and the drivers' ratings correlate at r 0.8), teammates 6–14 points
 * apart (whole points); every other AI driver rated `r_ref + 9`; each slot's own deviation (sd `ownSd`, recentred).
 */
const worldOf = (rng: Rng, beta: number, o: { ownSd?: number } = {}): World => {
  const z = TEAMS.map(() => normal(rng));
  const w = TEAMS.map(() => normal(rng));
  const zMean = z.reduce((a, b) => a + b, 0) / z.length;
  const offsets: Record<ProfileId, number> = Object.fromEntries(TEAMS.map((t, i) => [t, -CAR_SPREAD * ((z[i] as number) - zMean)]));
  const ratings = new Map<ProfileId, number>();
  TEAMS.forEach((_, t) => {
    const centre = R_REF + 5 * (0.8 * (z[t] as number) + 0.6 * (w[t] as number));
    const gap = (6 + 8 * rng.next()) * (rng.next() < 0.5 ? 1 : -1);
    ratings.set(aiDriverOf(2 * t), Math.round(centre + gap / 2));
    ratings.set(aiDriverOf(2 * t + 1), Math.round(centre - gap / 2));
  });
  const ownSd = o.ownSd ?? OWN_SD;
  return { beta, offsets, rating: (d) => ratings.get(d) ?? R_REF + 9, own: ownSd === 0 ? Array.from({ length: 20 }, () => 0) : centred(rng, 20, ownSd) };
};

/**
 * The world's push sessions: `rounds` rounds (default 2), each on its own track, a practice and a qualifying each; the
 * twenty AI slots (persons in `human`) at their pace `β · (rating − r_ref)` + own deviation, the cars at `offsets`
 * (default the world's); with `levels` each driver's round (sd `TAU_W`) and session (sd `TAU_S`) levels on top.
 */
const sessionsOf = (
  rng: Rng,
  wd: World,
  o: { rounds?: number; levels?: boolean; human?: readonly number[]; offsets?: Readonly<Record<ProfileId, number>>; extraMs?: (slot: number, lap: number) => number; tag?: string } = {},
): DeepReadonly<SessionSlice>[] => {
  const sessions: DeepReadonly<SessionSlice>[] = [];
  for (let r = 0; r < (o.rounds ?? 2); r++) {
    const { track, tMs } = TRACKS[rng.int(0, TRACKS.length - 1)]!;
    const uw = o.levels === true ? centred(rng, 20, TAU_W) : Array.from({ length: 20 }, () => 0);
    for (const kind of ['practice', 'qualifying'] as const) {
      const us = o.levels === true ? centred(rng, 20, TAU_S) : Array.from({ length: 20 }, () => 0);
      sessions.push(
        driverSession({
          ref: `${o.tag ?? 'rg'}-${r}-${kind}`,
          round: `round-${r}`,
          kind,
          track,
          tMs,
          index: sessions.length,
          rng,
          offsets: o.offsets ?? wd.offsets,
          rating: wd.rating,
          beta: wd.beta,
          human: o.human ?? [],
          dev: (s) => (wd.own[s] as number) + (uw[s] as number) + (us[s] as number),
          ...(o.extraMs !== undefined && { extraMs: o.extraMs }),
        }),
      );
    }
  }
  return sessions;
};

/** The run snapshot of a world: `driverValues` at its ratings and car offsets; β at the declared β_guess (its parent). */
const valuesOf = (wd: World, o: { persons?: readonly ProfileId[] } = {}): ProfileValues =>
  driverValues({ cars: wd.offsets, rating: wd.rating, ...(o.persons !== undefined && { persons: o.persons }) });

/** β's declared spread (the catalogue's): the parent's own spread about β_guess, an input. */
const BETA_SPREAD: number = (() => {
  const d = ALL_ENTRIES.find((x) => x.key === KEY)?.declared;
  if (d === undefined || !(d.spread > 0)) throw new Error(`${KEY} has no declared spread`);
  return d.spread;
})();

/**
 * A planted β drawn from its parent's own distribution, β_guess ± its declared spread (what the snapshot's prior
 * states): the recovery then checks the calibration of an honest posterior that shrinks toward that parent (C86).
 */
const plantedBeta = (rng: Rng): number => BETA + BETA_SPREAD * normal(rng);

/** A `checkEstimator` draw: a world at a planted β (`plantedBeta`), its sessions with every driver level; plants β on the AI driver population. */
const simulateBeta = (rng: Rng): Simulated => {
  const wd = worldOf(rng, plantedBeta(rng));
  return { truth: { [AI_POPULATION]: { [KEY]: wd.beta } }, sessions: sessionsOf(rng, wd, { levels: true }), values: valuesOf(wd) };
};

const genSession = (rng: Rng, i: number): DeepReadonly<SessionSlice> => simulateBeta(rng).sessions[i % 4]!;

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace.rating-guess: the declaration (R89; entry keys §1, §3; design §8)', () => {
  it('is one of DRIVER_PACE_ESTIMATORS, before the offset (chain order): unit driver-pace, isolatedBy stated, entries the catalogue’s, parents exactly entry-keys §3', () => {
    const ids = (DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id);
    expect(ids).toContain(ID);
    expect(ids.indexOf(ID)).toBeLessThan(ids.indexOf(OFFSET_ID));
    const e = E();
    expect(e.unit).toBe('driver-pace');
    expect(e.isolatedBy.trim()).not.toBe('');
    const catalogue = ALL_ENTRIES.filter((d) => d.estimator === ID && !d.key.includes('#')).map((d) => d.key);
    expect([...e.entries].sort()).toEqual([...catalogue].sort());
    expect(e.entries).toContain(KEY);
    const doc = docParents(ID);
    for (const k of e.entries) expect(e.parents[k], k).toEqual(doc[k]);
    expect(() => defineEstimator('driver-pace', e)).not.toThrow();
  });

  it('kind 3 (no level, R89): observe gives no session value and no block', () => {
    const e = E();
    const rng = createRng(3);
    const wd = worldOf(rng, -0.0005);
    for (const slice of sessionsOf(rng, wd)) {
      const out = e.observe(e.measure(slice, CTX), lookup(valuesOf(wd)), CTX);
      expect(out.values).toEqual({});
      expect(out.blocks).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace.rating-guess: checkEstimator (C86)', () => {
  it(
    'passes checkEstimator, recovering the planted β of each draw; with no AI data its estimate is its parent, the declared β_guess ± its spread',
    () => {
      const e = E();
      checkEstimator(e, {
        gen: statistics(e, genSession),
        simulate: simulateBeta,
        noData: (profile) => e.measure(noDataSlice(profile), CTX),
        values: driverValues(),
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        draws: 60,
        runs: 20,
      });
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace.rating-guess: within teams (R89)', () => {
  it('recovers a planted β from 10 simulated teams whose car pace correlates with their drivers’ ratings (r 0.8), within its spread, narrower than its parent’s', () => {
    const rng = createRng(8901);
    const wd = worldOf(rng, -0.0005);
    const out = estimateWith(E(), sessionsOf(rng, wd, { levels: true }), valuesOf(wd));
    const b = betaIn(out);
    expect(Math.abs(num(b) - wd.beta)).toBeLessThanOrEqual(2 * b.total);
    const declared = ALL_ENTRIES.find((d) => d.key === KEY)?.declared.spread ?? Number.NaN;
    expect(b.total).toBeLessThan(declared);
  });

  it('car pace never enters it: the same laps with the cars three times as far apart (and still correlated with the ratings) give the same β', () => {
    const wd = worldOf(createRng(8902), -0.0005);
    const wide: Record<ProfileId, number> = Object.fromEntries(Object.entries(wd.offsets).map(([car, c]) => [car, 3 * c]));
    const values = valuesOf(wd);
    const at = (offsets: Readonly<Record<ProfileId, number>>) => betaIn(estimateWith(E(), sessionsOf(createRng(8903), wd, { levels: true, offsets }), values));
    const usual = at(wd.offsets);
    const spread = at(wide);
    expect(Math.abs(num(spread) - num(usual))).toBeLessThanOrEqual(0.05 * usual.total);
  });

  it('races never teach it (push sessions, R44, R58): a race whose teammates are 3 % apart against their ratings leaves β as it was', () => {
    const rng = createRng(8904);
    const wd = worldOf(rng, -0.0005);
    const base = sessionsOf(rng, wd);
    const race = driverSession({
      ref: 'rg-race',
      round: 'round-0',
      kind: 'race',
      rng,
      offsets: wd.offsets,
      rating: wd.rating,
      beta: wd.beta,
      dev: (s) => (s % 2 === 0 ? 0.03 : -0.03),
    });
    const values = valuesOf(wd);
    expect(closeTo(estimateWith(E(), [...base, race], values)[AI_POPULATION]?.[KEY], estimateWith(E(), base, values)[AI_POPULATION]?.[KEY])).toBe(true);
  });

  it('a person’s laps never move it (the AI stage, R44): slot 6 a person 3 s slower beside its AI teammate leaves β as it was', () => {
    const rng = (): Rng => createRng(8905);
    const wd = worldOf(createRng(8906), -0.0005);
    const values = valuesOf(wd, { persons: [personOf(6)] });
    const at = (extra: number) => estimateWith(E(), sessionsOf(rng(), wd, { human: [6], extraMs: (slot) => (slot === 6 ? extra : 0) }), values)[AI_POPULATION]?.[KEY];
    expect(closeTo(at(3000), at(0))).toBe(true);
  });

  it('with no AI data its estimate is its parent: every slot a person, β is the declared β_guess ± its declared spread (C86)', () => {
    const rng = createRng(8907);
    const wd = worldOf(rng, -0.0005);
    const slots = Array.from({ length: 20 }, (_, s) => s);
    const values = withoutBeta(valuesOf(wd, { persons: slots.map(personOf) }));
    const b = betaIn(estimateWith(E(), sessionsOf(rng, wd, { human: slots }), values));
    const d = ALL_ENTRIES.find((x) => x.key === KEY)?.declared;
    expect(d !== undefined && 'value' in d && d.value.known).toBe(true);
    if (d === undefined || !('value' in d) || !d.value.known) return;
    expect(num(b)).toBeCloseTo(d.value.value, 12);
    expect(b.total).toBeCloseTo(d.spread, 12);
  });

  it('from neutral it recovers the planted β: the population’s β started at its neutral value ± its neutral spread', () => {
    const rng = createRng(8908);
    const wd = worldOf(rng, -0.0006);
    const n = neutralOf(KEY);
    expect(n !== undefined && 'value' in n).toBe(true);
    if (n === undefined || !('value' in n)) return;
    const values = valuesOf(wd);
    const neutral = merged(values, { [AI_POPULATION]: { [KEY]: { ...(values[AI_POPULATION]?.[KEY] as ProfileValue), value: { known: true, value: n.value, at: 0 }, total: n.spread, own: n.spread } } });
    const b = betaIn(estimateWith(E(), sessionsOf(rng, wd, { levels: true }), neutral, values));
    expect(Math.abs(num(b) - wd.beta)).toBeLessThanOrEqual(2 * b.total);
    expect(Math.abs(num(b) - n.value)).toBeGreaterThan(2 * b.total);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('car-pace and driver-pace.offset read the learned β (R89; math §5.2)', () => {
  /** Every estimator the analysis package exports (each unit's `*_ESTIMATORS`), each once. */
  const allEstimators = (): AnyEstimator[] => {
    const seen = new Map<string, AnyEstimator>();
    for (const [name, list] of Object.entries(analysis)) {
      if (!name.endsWith('_ESTIMATORS') || !Array.isArray(list)) continue;
      for (const e of list as unknown as AnyEstimator[]) if (!seen.has(e.id)) seen.set(e.id, e);
    }
    return [...seen.values()];
  };

  it('both read driver-pace.rating-guess (an ordering edge), so the chain learns β before either', () => {
    const car = byId(CAR_PACE_ESTIMATORS as readonly AnyEstimator[], CAR_ID);
    const offset = byId(DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[], OFFSET_ID);
    expect(car.reads).toContain(ID);
    expect(offset.reads).toContain(ID);
    const order = chainOrder(allEstimators()).map((e) => e.id);
    expect(order.indexOf(ID)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(ID)).toBeLessThan(order.indexOf(CAR_ID));
    expect(order.indexOf(ID)).toBeLessThan(order.indexOf(OFFSET_ID));
  });

  // a world without own deviations or levels: the drivers exactly at β · (rating − r_ref), β far from the declared β_guess
  const rng = createRng(8910);
  const wd = worldOf(rng, -0.0007, { ownSd: 0 });
  const sessions = sessionsOf(rng, wd);
  const declaredValues = valuesOf(wd);
  const learned = (): ProfileValue => betaIn(estimateWith(E(), sessions, declaredValues));
  const learnedValues = (): ProfileValues => merged(declaredValues, { [AI_POPULATION]: { [KEY]: learned() } });

  it('car-pace subtracts its drivers’ rating terms at the learned β: the planted car offsets come back (8 of 10 within 2 spreads), far closer than at the declared β_guess', () => {
    const car = byId(CAR_PACE_ESTIMATORS as readonly AnyEstimator[], CAR_ID);
    const atLearned = estimateWith(car, sessions, learnedValues());
    const atDeclared = estimateWith(car, sessions, declaredValues);
    let within = 0;
    let sseLearned = 0;
    let sseDeclared = 0;
    for (const t of TEAMS) {
      const truth = wd.offsets[t] as number;
      const v = atLearned[t]?.[CAR_KEY] as ProfileValue;
      expect(v, t).toBeDefined();
      if (Math.abs(num(v) - truth) <= 2 * v.total) within += 1;
      sseLearned += (num(v) - truth) ** 2;
      sseDeclared += (num(atDeclared[t]?.[CAR_KEY]) - truth) ** 2;
    }
    expect(within).toBeGreaterThanOrEqual(8);
    expect(4 * sseLearned).toBeLessThan(sseDeclared);
  });

  it('driver-pace.offset’s AI parent is β · (rating − r_ref) at the learned β: an AI driver without laps (its prior at the declared β_guess’s default) sits there, its sensitivity to β its rating gap', () => {
    const offset = byId(DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[], OFFSET_ID);
    const driver = AI_DRIVERS[21] as ProfileId; // in no session of the world; rated r_ref + 9
    const gap = wd.rating(driver) - R_REF;
    expect(gap).not.toBe(0);
    const values = learnedValues();
    const b = values[AI_POPULATION]?.[KEY] as ProfileValue;
    // its prior holds the declared default at β_guess (R70), not at the learned β
    expect(num(values[driver]?.[OFFSET_KEY])).toBeCloseTo(BETA * gap, 12);
    const out = estimateWith(offset, [...sessions, noDataSlice(driver)], values);
    const v = out[driver]?.[OFFSET_KEY] as ProfileValue;
    expect(v).toBeDefined();
    expect(num(v)).toBeCloseTo(num(b) * gap, 12);
    expect(v.sensitivities[BETA_REF]).toBeCloseTo(gap, 12);
    const tb = num(out[AI_POPULATION]?.[TAU_BETWEEN] ?? values[AI_POPULATION]?.[TAU_BETWEEN]);
    expect(v.total).toBeCloseTo(Math.hypot(tb, gap * b.total), 12);
  });
});
