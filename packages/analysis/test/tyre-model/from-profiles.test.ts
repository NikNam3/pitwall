// `tyre-model` on the race model's profiles (race model Plan 2 C3; math §2.2, §3.2, §8.1; R31, R60, R68; C3, C39, C43):
// `wearRateFromProfiles(view, car, compound)` = 70 / usableLife × tyre factor × the track's correction of the compound ×
// the driver role's factor × the neutralised term, in logs, in the one wear measure (the mean of the four corners). It
// reads refined values only through the unit aggregates `wear-factors-refined` and `wear-terms-refined` (fixture outputs
// shaped as their `byProfile`, C84), each role's profile only through `profileFor` and the car-driver spans; a
// per-setting value at the live state's race-length setting (`valueAt`; 'unknown' reads the pooled key, R68); every
// refined value already carries its levels, so the rate adds none. Its spread is the chain covariance's (M2b) over those
// values, on the log scale. No wetness terms (R31); nothing of today's model (`profileK`, the AI's and the human's k, the
// measured-rate switch) enters.
import { carId, known, unknown, type Association, type CarState, type EntryKey, type FrameNumber, type Known, type LapRecord, type ProfileId, type ProfileValue, type RaceLength, type Span, type TyreSet } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { wearRateFromProfiles } from '../../src/tyre-model/from-profiles.ts';
import { WEAR_FACTORS_REFINED } from '../../src/wear-factors/index.ts';
import { WEAR_TERMS_REFINED } from '../../src/wear-terms/index.ts';
import { carState, engineView, history, lap } from '../../../../test-support/builders/index.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';

const CAR_DRIVER = 'car-driver';
const C3 = 18;
const C4 = 17;
/** The game's limit the rate is the share of (math §2.2: 70 / usableLife is the game's own rate). */
const LIMIT = 70;
const LIFE_C3 = 25;
const LIFE_C4 = 20;

/** A refined value `value ± total` (own spread `own`, default `total`), with `sensitivities` to the values it read. */
const pv = (value: number | null, total: number, extra: Partial<ProfileValue> = {}): ProfileValue => ({
  value: value === null ? unknown('notApplicable') : known(value, 0),
  total,
  own: total,
  df: 4,
  spreadKind: 'parameter',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
  ...extra,
});

/** An entry's pooled value and its `#short` value (R68: every `wear-factors.*` and `wear-terms.neutralised.*` holds both). */
const withShort = (key: EntryKey, pooled: ProfileValue, short: ProfileValue): Record<EntryKey, ProfileValue> => ({ [key]: pooled, [`${key}#short`]: short });

/** 2 % spreads: small enough that the delta method and the log-normal's spread agree within 0.1 %. */
const TYRE_C3 = 0.64;
const TYRE_C4 = 0.6;
const TRACK_C3 = 1.1;
const TRACK_C4 = 0.95;
const AI_5 = 1;
const AI_6 = 1.05;
const ALEX = 1.19;
const DEFAULTS = 1.3;
const SD = 0.02;

/** The refined values of `wear-factors` (its aggregate's `byProfile`): track 3, compounds C3 and C4, the drivers. */
const wearFactorsByProfile = (over: Partial<Record<ProfileId, Record<EntryKey, ProfileValue>>> = {}): Record<ProfileId, Record<EntryKey, ProfileValue>> => ({
  'track:3': {
    ...withShort('wear-factors.trackCorrection', pv(1, 0.05), pv(1, 0.05)),
    ...withShort('wear-factors.trackCorrection.18', pv(TRACK_C3, SD * TRACK_C3), pv(1.2, SD * 1.2)),
    ...withShort('wear-factors.trackCorrection.17', pv(TRACK_C4, SD * TRACK_C4), pv(0.9, SD * 0.9)),
  },
  'tyre:18': withShort('wear-factors.tyre', pv(TYRE_C3, SD * TYRE_C3), pv(0.7, SD * 0.7)),
  'tyre:17': withShort('wear-factors.tyre', pv(TYRE_C4, SD * TYRE_C4), pv(0.66, SD * 0.66)),
  // AI driver 5 has no data of its own: its parent, the zero point ai-wear-1 (1 ± its between spread, R63)
  'driver:ai:5': withShort('wear-factors.driver', pv(AI_5, SD, { source: { kind: 'declared', from: 'zero point ai-wear-1' } }), pv(1, SD)),
  'driver:ai:6': withShort('wear-factors.driver', pv(AI_6, SD * AI_6), pv(1.08, SD * 1.08)),
  'driver:person:alex': withShort('wear-factors.driver', pv(ALEX, SD * ALEX), pv(1.25, SD * 1.25)),
  'driver:defaults': withShort('wear-factors.driver', pv(DEFAULTS, SD * DEFAULTS), pv(1.35, SD * 1.35)),
  ...over,
});

/** The refined values of `wear-terms`: the neutralised factors, and drying and heat (deferred, R31) set far from 0. */
const wearTermsByProfile = (): Record<ProfileId, Record<EntryKey, ProfileValue>> => {
  const terms = (): Record<EntryKey, ProfileValue> => ({
    ...withShort('wear-terms.neutralised.sc', pv(0.36, 0.05), pv(0.36, 0.05)),
    ...withShort('wear-terms.neutralised.vsc', pv(0.24, 0.05), pv(0.24, 0.05)),
    'wear-terms.dryingPerS': pv(0.2, 0.01),
    'wear-terms.heatPerC': pv(0.3, 0.01),
  });
  return { 'tyre:18': terms(), 'tyre:17': terms() };
};

/** The run snapshot's values, as `view.profiles` shows them: the refined kind-1 values differ from them (their levels moved), the rest pass through. */
const snapshotValues = (): Record<ProfileId, Record<EntryKey, ProfileValue>> => {
  const values = wearFactorsByProfile();
  const unmoved = (id: ProfileId, key: EntryKey) => {
    const own = values[id] as Record<EntryKey, ProfileValue>;
    own[key] = pv(1, 0.05);
    own[`${key}#short`] = pv(1, 0.05);
  };
  unmoved('track:3', 'wear-factors.trackCorrection.18');
  unmoved('track:3', 'wear-factors.trackCorrection.17');
  unmoved('driver:ai:6', 'wear-factors.driver');
  unmoved('driver:person:alex', 'wear-factors.driver');
  unmoved('driver:defaults', 'wear-factors.driver');
  for (const [id, own] of Object.entries(wearTermsByProfile())) values[id] = { ...values[id], ...own };
  return values;
};

/**
 * Car 0 driven by AI driver 5; car 1 by AI driver 6 until a handover, by person `alex` since; car 2 by its human,
 * unassigned (it reads `driver:defaults`, C62c).
 */
const ASSOCIATION: Association = {
  track: 'track:3',
  car: ['car:0', 'car:1', 'car:2'],
  tyre: { [C3]: 'tyre:18', [C4]: 'tyre:17' },
  aiDriver: ['driver:ai:5', 'driver:ai:6', 'driver:ai:7'],
  humanDriver: [null, 'driver:person:alex', null],
};

/** A car-driver span of `car`: `[start, end)`, open without `end` (C26). */
const driverSpan = (car: number, id: number, kind: 'ai' | 'human', start: number, end?: number) => ({
  machine: CAR_DRIVER,
  id,
  carId: carId(car),
  kind,
  start: start * 10,
  confirmed: true,
  detail: null,
  startFrame: start as FrameNumber,
  ...(end !== undefined && { end: end * 10, endFrame: end as FrameNumber }),
});

const set = (over: Partial<TyreSet>): TyreSet => ({
  actualCompound: 'C3',
  visualCompound: 'hard',
  wearPct: 0,
  available: true,
  fitted: false,
  recommendedSession: 0,
  lifeSpanLaps: 30,
  usableLifeLaps: LIFE_C3,
  lapDeltaMs: 0,
  ...over,
});

/** Every car's sets: the fitted C3 (worn), a fresh C3 and a fresh C4; one usable life per compound. */
const SETS = known(
  {
    sets: [
      set({ fitted: true, wearPct: 12 }),
      set({}),
      set({ actualCompound: 'C4', visualCompound: 'medium', usableLifeLaps: LIFE_C4 }),
    ],
    fittedIdx: 0,
  },
  0,
);

/** A car on its fitted C3 with uneven corners (the rate is one number per compound, never per corner). */
const car = (id: number, over: Partial<CarState> = {}): CarState => {
  const c = carState({ id: carId(id) });
  c.tyres = { ...c.tyres, actualCompound: 'C3', visualCompound: 'hard', age: 6, sets: SETS };
  c.tyres.corners.fl.wearPct = known(8, 0);
  c.tyres.corners.fr.wearPct = known(10, 0);
  c.tyres.corners.rl.wearPct = known(14, 0);
  c.tyres.corners.rr.wearPct = known(16, 0);
  return { ...c, ...over };
};

type Over = {
  raceLength?: RaceLength | 'unknown';
  cars?: CarState[];
  wearFactors?: Known<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }> | null;
  wearTerms?: Known<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }> | null;
  profiles?: EngineView['profiles'];
  laps?: LapRecord[];
};

/** The view of a race on track 3 at the live state's `raceLength` (default: 'unknown', the pooled values). */
const viewOf = (o: Over = {}): EngineView => {
  const outputs = new Map<string, unknown>();
  const wf = o.wearFactors === undefined ? known({ byProfile: wearFactorsByProfile() }, 0) : o.wearFactors;
  const wt = o.wearTerms === undefined ? known({ byProfile: wearTermsByProfile() }, 0) : o.wearTerms;
  if (wf !== null) outputs.set(WEAR_FACTORS_REFINED, wf);
  if (wt !== null) outputs.set(WEAR_TERMS_REFINED, wt);
  // every model estimator's `refined:<id>` output beside the aggregates, as the scheduler holds both (simulator switch Task B)
  return engineView({
    cars: o.cars ?? [car(0), car(1), car(2)],
    session: { trackId: 3, settings: { raceLength: o.raceLength ?? 'unknown' } },
    history: history({ laps: o.laps ?? [], spans: { [CAR_DRIVER]: [driverSpan(1, 0, 'ai', 0, 500) as Span] } }),
    situation: {
      weekendPhase: { kind: 'race', format: 'grandPrix' },
      byMachine: { [CAR_DRIVER]: [driverSpan(0, 0, 'ai', 0), driverSpan(1, 1, 'human', 500), driverSpan(2, 0, 'human', 0)] },
    } as unknown as EngineView['situation'],
    outputs: withEstimatorOutputs(outputs),
    profiles: o.profiles ?? known({ snapshot: 'A', association: ASSOCIATION, values: snapshotValues() }, 0),
  });
};

/** The rate's known value, failing the test with the reason otherwise. */
const rateOf = (r: Known<{ ratePct: number; sd: number }>): { ratePct: number; sd: number } => {
  expect(r, JSON.stringify(r)).toMatchObject({ known: true });
  return (r as { value: { ratePct: number; sd: number } }).value;
};

/** `actual` within `rel` (relative) of `expected`. */
const expectRel = (actual: number, expected: number, rel = 1e-3): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(Math.abs(expected) * rel);
};

/** The spread of a product of factors each known to `SD` relative (independent): rate × √(n · SD²) on the log scale. */
const independentSd = (rate: number, n: number): number => rate * Math.sqrt(n * SD * SD);

describe('wearRateFromProfiles: the product of the refined factors (math §2.2)', () => {
  it('an AI driver without data wears at the field rate × corrections: 70 / usableLife × tyre factor × track correction × 1', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(0), C3));
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * TYRE_C3 * TRACK_C3 * AI_5);
  });

  it('mean of four corners: one rate per car and compound, the field factor 0.64 of the game rate (never the worst corner, never today\'s k 0.86)', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(0), C3));
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * 0.64 * TRACK_C3);
    expect(r.ratePct).not.toBeCloseTo((LIMIT / LIFE_C3) * 0.86, 2);
    expect(Object.keys(r).sort()).toEqual(['ratePct', 'sd']);
  });

  it('per compound: the compound\'s own usable life, tyre factor and the track\'s correction of that compound', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(0), C4));
    expectRel(r.ratePct, (LIMIT / LIFE_C4) * TYRE_C4 * TRACK_C4 * AI_5);
  });

  it('the driver factor is the role\'s: a person after a handover, an unassigned human on driver defaults, an AI driver its own (profileFor, C39)', () => {
    const v = viewOf();
    const base = (LIMIT / LIFE_C3) * TYRE_C3 * TRACK_C3;
    expectRel(rateOf(wearRateFromProfiles(v, carId(1), C3)).ratePct, base * ALEX);
    expectRel(rateOf(wearRateFromProfiles(v, carId(2), C3)).ratePct, base * DEFAULTS);
    // the same car before the handover would read AI driver 6: the role now is the open span's
    const aiAgain = viewOf();
    (aiAgain.situation.byMachine as Record<string, unknown[]>)[CAR_DRIVER] = [driverSpan(0, 0, 'ai', 0), driverSpan(1, 1, 'ai', 500), driverSpan(2, 0, 'human', 0)];
    expectRel(rateOf(wearRateFromProfiles(aiAgain, carId(1), C3)).ratePct, base * AI_6);
  });

  it('reads the refined values (their levels in them), not the run snapshot\'s, and adds no level of its own', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(1), C3));
    // the snapshot holds 1 for the track correction and the person's factor; the refined values 1.1 and 1.19
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * TYRE_C3 * TRACK_C3 * ALEX);
    // with the refined values set to the snapshot's, the rate is the snapshot's product exactly: nothing else moves it
    const flat = wearFactorsByProfile({
      'track:3': { ...withShort('wear-factors.trackCorrection.18', pv(1, SD), pv(1, SD)) },
      'driver:person:alex': withShort('wear-factors.driver', pv(1, SD), pv(1, SD)),
    });
    const r2 = rateOf(wearRateFromProfiles(viewOf({ wearFactors: known({ byProfile: flat }, 0) }), carId(1), C3));
    expectRel(r2.ratePct, (LIMIT / LIFE_C3) * TYRE_C3, 1e-9);
  });
});

describe('wearRateFromProfiles: the race-length setting (R68, R72)', () => {
  it('a race at the short setting reads every factor\'s `#short` value', () => {
    const r = rateOf(wearRateFromProfiles(viewOf({ raceLength: 'short' }), carId(1), C3));
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * 0.7 * 1.2 * 1.25);
  });

  it('an unknown setting (a live practice or qualifying) reads the pooled values', () => {
    const r = rateOf(wearRateFromProfiles(viewOf({ raceLength: 'unknown' }), carId(1), C3));
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * TYRE_C3 * TRACK_C3 * ALEX);
  });
});

describe('wearRateFromProfiles: what never enters', () => {
  it('no wetness terms (R31): drying and heat values never move the rate', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(0), C3));
    const terms = wearTermsByProfile();
    for (const own of Object.values(terms)) {
      own['wear-terms.dryingPerS'] = pv(0, 0.01);
      own['wear-terms.heatPerC'] = pv(0, 0.01);
    }
    const r0 = rateOf(wearRateFromProfiles(viewOf({ wearTerms: known({ byProfile: terms }, 0) }), carId(0), C3));
    expectRel(r.ratePct, r0.ratePct, 1e-12);
    expectRel(r.sd, r0.sd, 1e-12);
  });

  it('a green lap (no neutralisation open) carries no neutralised factor', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(0), C3));
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * TYRE_C3 * TRACK_C3 * AI_5);
  });

  it('no switch to a measured rate (today\'s 3 laps / 5 %): the car\'s own worn laps on the set leave the rate as it is', () => {
    const worn = [1, 2, 3, 4, 5, 6].map((n) =>
      lap({
        carId: carId(0),
        lapNumber: n,
        actualCompound: 'C3',
        visualCompound: 'hard',
        tyreAgeAtStart: n - 1,
        wearAtStartPct: { fl: known(2 * (n - 1), 0), fr: known(2 * (n - 1), 0), rl: known(2 * (n - 1), 0), rr: known(2 * (n - 1), 0) },
        wearAtEndPct: { fl: known(2 * n, 0), fr: known(2 * n, 0), rl: known(2 * n, 0), rr: known(2 * n, 0) },
      }),
    );
    const r = rateOf(wearRateFromProfiles(viewOf({ laps: worn }), carId(0), C3));
    expectRel(r.ratePct, (LIMIT / LIFE_C3) * TYRE_C3 * TRACK_C3 * AI_5);
  });
});

describe('wearRateFromProfiles: the spread on the log scale, through the chain covariance (M2b)', () => {
  it('independent factors: rate × √(Σ (spread / value)²)', () => {
    const r = rateOf(wearRateFromProfiles(viewOf(), carId(0), C3));
    expectRel(r.sd, independentSd(r.ratePct, 3), 5e-3);
  });

  it('a factor read by another enters through its sensitivity: the driver factor\'s −1/0.64 to the tyre factor cancels the tyre factor\'s spread', () => {
    // δ log d = s · δt + ε_d and δ log t = δt / 0.64: with s = −1 / 0.64 the log rate's tyre part cancels; only the
    // track's and the driver's own spreads remain (an independent sum over the totals would keep the tyre's)
    const s = -1 / TYRE_C3;
    const own = SD;
    const total = Math.sqrt(own * own + (s * SD * TYRE_C3) ** 2);
    const byProfile = wearFactorsByProfile({
      'driver:ai:5': withShort('wear-factors.driver', pv(1, total, { own, sensitivities: { 'tyre:18|wear-factors.tyre': s } }), pv(1, total, { own, sensitivities: { 'tyre:18|wear-factors.tyre#short': s } })),
    });
    const r = rateOf(wearRateFromProfiles(viewOf({ wearFactors: known({ byProfile }, 0) }), carId(0), C3));
    expectRel(r.sd, independentSd(r.ratePct, 2), 5e-3);
  });
});

describe('wearRateFromProfiles: unknown → unknown (C3)', () => {
  it('without profiles: their reason', () => {
    expect(wearRateFromProfiles(viewOf({ profiles: unknown('notApplicable') }), carId(0), C3)).toEqual(unknown('notApplicable'));
  });

  it('without the refined outputs, or with them unknown', () => {
    expect(wearRateFromProfiles(viewOf({ wearFactors: null }), carId(0), C3).known).toBe(false);
    expect(wearRateFromProfiles(viewOf({ wearFactors: unknown('notApplicable') }), carId(0), C3).known).toBe(false);
  });

  it('a factor whose value is unknown', () => {
    const byProfile = wearFactorsByProfile({ 'track:3': withShort('wear-factors.trackCorrection.18', pv(null, 0), pv(null, 0)) });
    expect(wearRateFromProfiles(viewOf({ wearFactors: known({ byProfile }, 0) }), carId(0), C3).known).toBe(false);
  });

  it('a compound the association names no profile for', () => {
    expect(wearRateFromProfiles(viewOf(), carId(0), 16).known).toBe(false);
  });

  it('the car\'s sets unknown, or none of the compound (no usable life)', () => {
    const noSets = car(0);
    noSets.tyres = { ...noSets.tyres, sets: unknown('notReceived') };
    expect(wearRateFromProfiles(viewOf({ cars: [noSets, car(1), car(2)] }), carId(0), C3).known).toBe(false);
    const onlyC4 = car(0);
    onlyC4.tyres = { ...onlyC4.tyres, sets: known({ sets: [set({ actualCompound: 'C4', visualCompound: 'medium', usableLifeLaps: LIFE_C4, fitted: true })], fittedIdx: 0 }, 0) };
    expect(wearRateFromProfiles(viewOf({ cars: [onlyC4, car(1), car(2)] }), carId(0), C3).known).toBe(false);
  });
});
