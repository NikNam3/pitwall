// `driver-pace`'s estimators `driver-pace.difficulty-slope` and `driver-pace.race-mode` (race model Plan 2 E9; math
// §2.1, §3.2, §5.2–§5.4; design §2, §8; entry keys §1, §3; R44, R55, R60, R68; review C9, F1, I5; C62a, C86): two kind-2
// driver values inside the driver role's pace term, every driver alike (R60).
// - The difficulty slope: the trend of a driver's round levels (`driver-pace.offset`'s session values, its `levelReads`)
//   against lobby difficulty across rounds; with one difficulty no trend exists, so it sits at its parent, the global
//   slope δ_diff (`session-levels.difficultySlope`), ± its between spread (math §5.4, R8).
// - Race mode: a round's race laps outside warm-up windows against the round's absolute push prediction (every learned
//   value plus the round levels given the round's push sessions: in learning `read(…, raceRef)` of its `levelReads`,
//   review I5), never against the field reference (which would learn only m_d − mean m, review F1); only rounds with
//   both a push session and a race teach it.
// Through `checkEstimator` (C86), then the row's own tests. The tests plant values in simulated laps and recover them.
import { describe, expect, it } from 'vitest';
import type { ProfileId, ProfileValue, SessionRef } from '@pitwall/domain';
import { createRng, defineEstimator, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { ALL_ENTRIES, DRIVER_PACE_ESTIMATORS, ZERO_POINTS } from '../../src/index.ts';
import {
  AI_DRIVERS,
  AI_POPULATION,
  aiDriverOf,
  BASE,
  CTX,
  DIFFICULTIES,
  docParents,
  DRIVER_DEFAULTS,
  FIELD_MODE,
  G,
  GLOBAL_SLOPE,
  KEY,
  LEVELS_ID,
  merged,
  MODE,
  MODE_ID,
  modeValues,
  noDataSlice,
  num,
  OFFSET_ID,
  paceSession,
  personOf,
  raceFuel,
  refOf,
  SLOPE,
  SLOPE_ID,
  SLOPE_SPREAD,
  SLOPE_TAU_BETWEEN,
  simulateRaceMode,
  simulateSlope,
  statistics,
  TAU_SESSION,
  tauSessionOf,
} from './support.ts';

const SLOW = 300_000;

type AnyEstimator = Estimator<unknown>;

const byId = (id: string): AnyEstimator => {
  const e = (DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in DRIVER_PACE_ESTIMATORS`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** `id`'s estimate over `slices` (measured, combined in order), `prior` the values it starts from, `read` the values it fixes (default the same). */
const estimateOf = (id: string, slices: readonly DeepReadonly<SessionSlice>[], prior: ProfileValues, read: ReadValue = lookup(prior)): ProfileValues => {
  const e = byId(id);
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(prior), read, CTX);
};

const valueOf = (out: ProfileValues, profile: ProfileId, key: string): ProfileValue => {
  const v = out[profile]?.[key];
  if (v === undefined) throw new Error(`no ${key} of ${profile}`);
  return v;
};

/** The twenty AI drivers the draws seat. */
const FIELD: readonly ProfileId[] = AI_DRIVERS.slice(0, 20);

/**
 * Learning's read for an estimator with `levelReads` (R38, R40; E10 Q2 c): naming a session it gives that session's
 * value of a `levelReads` entry where `bySession` holds one, else the learned value.
 */
const sessionRead =
  (values: ProfileValues, bySession: Readonly<Record<string, ProfileValues>>): ReadValue =>
  (profile, key, session?: DeepReadonly<SessionRef>) =>
    (session === undefined ? undefined : bySession[session.sessionUid]?.[profile]?.[key]) ?? values[profile]?.[key];

/**
 * The chain's session values of `driver-pace.offset` (its `levelReads` for the slope): each slice's own value of each
 * driver role as the offset estimator observes it at `values` (the field reference, every learned value subtracted).
 */
const offsetSessionValues = (slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): Record<string, ProfileValues> => {
  const e = byId(OFFSET_ID);
  const out: Record<string, ProfileValues> = {};
  for (const slice of slices) {
    const obs = e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
    const byProfile: ProfileValues = {};
    for (const [ref, o] of Object.entries(obs)) {
      if (o.kind !== 'normal') continue;
      const profile = ref.slice(0, ref.indexOf('|'));
      byProfile[profile] = { [KEY]: pv(o.value, Math.sqrt(o.variance)) };
    }
    out[slice.ref.sessionUid] = byProfile;
  }
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace E9: the declarations (P0 catalogue; entry keys §1, §3; design §8)', () => {
  it('DRIVER_PACE_ESTIMATORS holds offset, difficulty-slope and race-mode, in chain order (each after its reads)', () => {
    const ids = (DRIVER_PACE_ESTIMATORS as readonly AnyEstimator[]).map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining([OFFSET_ID, SLOPE_ID, MODE_ID]));
    expect(ids.indexOf(OFFSET_ID)).toBeLessThan(ids.indexOf(SLOPE_ID));
    expect(ids.indexOf(SLOPE_ID)).toBeLessThan(ids.indexOf(MODE_ID));
  });

  for (const id of [SLOPE_ID, MODE_ID]) {
    it(`${id}: unit driver-pace, version bumped (D16), quick (a raw-value statistic), isolatedBy stated, entries the catalogue's, parents exactly entry-keys §3`, () => {
      const e = byId(id);
      expect(e.unit).toBe('driver-pace');
      // ported (FIXRUN5 CHAIN): D16, the statistic's input changed (D3, R88)
      expect(e.version).toBeGreaterThan(1);
      expect(e.kind).toBe('quick');
      expect(e.isolatedBy.trim()).not.toBe('');
      const catalogue = ALL_ENTRIES.filter((d) => d.estimator === id && !d.key.includes('#')).map((d) => d.key);
      expect([...e.entries].sort()).toEqual([...catalogue].sort());
      const doc = docParents(id);
      expect(Object.keys(e.parents).sort()).toEqual(Object.keys(doc).sort());
      for (const k of e.entries) expect(e.parents[k], k).toEqual(doc[k]);
      expect(() => defineEstimator('driver-pace', e)).not.toThrow();
    });
  }

  it('difficulty-slope reads session-levels.levels and driver-pace.offset; levelReads driver-pace.offset, whose round levels it trends (review C9)', () => {
    const e = byId(SLOPE_ID);
    expect(e.reads).toEqual(expect.arrayContaining([LEVELS_ID, OFFSET_ID]));
    expect(e.levelReads ?? []).toEqual([OFFSET_ID]);
    expect(e.entries).toEqual(expect.arrayContaining([SLOPE, SLOPE_TAU_BETWEEN]));
  });

  it('race-mode reads session-levels.levels, driver-pace.offset and driver-pace.difficulty-slope; levelReads driver-pace.offset and session-levels.levels, the round levels its push prediction holds (review F1, I5); estimateGroup (raceMode is per race-length setting, R68)', () => {
    const e = byId(MODE_ID);
    expect(e.reads).toEqual(expect.arrayContaining([LEVELS_ID, OFFSET_ID, SLOPE_ID]));
    expect([...(e.levelReads ?? [])].sort()).toEqual([LEVELS_ID, OFFSET_ID].sort());
    expect(e.entries).toEqual(expect.arrayContaining([MODE, 'driver-pace.raceMode.tauBetween', 'driver-pace.raceMode.raceLengthBetween']));
    expect(typeof e.estimateGroup).toBe('function');
  });

  it('neither learns a level τ (both kind 2; math §3.2): no tauRound or tauSession among their entries', () => {
    for (const id of [SLOPE_ID, MODE_ID]) for (const k of byId(id).entries) expect(k, id).not.toMatch(/\.(tauRound|tauSession)$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace E9: checkEstimator (C86)', () => {
  it(
    'difficulty-slope passes checkEstimator, recovering every AI driver’s planted slope; a new AI driver at the global slope ± its between spread',
    () => {
      const e = byId(SLOPE_ID);
      const values = simulateSlope(createRng(1)).values as ProfileValues;
      checkEstimator(e, {
        gen: statistics(e, (rng, i) => simulateSlope(rng).sessions[i % 8]!),
        simulate: simulateSlope,
        noData: (profile) => e.measure(noDataSlice(profile), CTX),
        values,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        // a person's and driver defaults' slope is never learned (no difficulty input; E9 Q1 c1): no value held for them
        notLearned: { person: true, driverDefaults: true },
        draws: 60,
        runs: 30,
      });
    },
    SLOW,
  );

  it(
    'race-mode passes checkEstimator, recovering every driver’s planted race mode and the AI population’s; a new AI driver at the AI population’s, a new person at driver defaults’',
    () => {
      const e = byId(MODE_ID);
      checkEstimator(e, {
        gen: statistics(e, (rng, i) => simulateRaceMode(rng).sessions[i % 6]!),
        simulate: simulateRaceMode,
        noData: (profile) => e.measure(noDataSlice(profile), CTX),
        values: simulateRaceMode(createRng(1)).values as ProfileValues,
        entries: ALL_ENTRIES,
        zeroPoints: ZERO_POINTS,
        draws: 60,
        runs: 30,
      });
    },
    SLOW,
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace E9: the difficulty slope, the trend of a driver’s round levels against difficulty (math §5.4, R8; review C9)', () => {
  /** Two push sessions per round at each difficulty of `difficulties`, the AI slots' slopes `slope(slot)`, slot paces `dev`. */
  const lobbies = (seed: number, difficulties: readonly number[], o: { slope?: (s: number) => number; dev?: (s: number) => number } = {}): DeepReadonly<SessionSlice>[] => {
    const rng = createRng(seed);
    return difficulties.flatMap((difficulty, r) =>
      (['practice', 'qualifying'] as const).map((kind, k) =>
        paceSession({ ref: `d${seed}-${r}-${kind}`, round: `r${r}`, kind, index: 2 * r + k, rng, offsets: {}, difficulty, ...(o.slope !== undefined && { slope: o.slope }), ...(o.dev !== undefined && { dev: o.dev }) }),
      ),
    );
  };

  it('one difficulty: the global slope ± τ. Four rounds all at difficulty 80, slot 0 0.5 % slow throughout: every AI driver’s slope is its parent δ_diff, its spread the between spread around it', () => {
    const values = modeValues();
    const slices = lobbies(11, [80, 80, 80, 80], { dev: (s) => (s === 0 ? 0.005 : 0) });
    const out = estimateOf(SLOPE_ID, slices, values, sessionRead(values, offsetSessionValues(slices, values)));
    const parent = valueOf(values, AI_POPULATION, GLOBAL_SLOPE);
    const tb = num(out[AI_POPULATION]?.[SLOPE_TAU_BETWEEN] ?? values[AI_POPULATION]?.[SLOPE_TAU_BETWEEN]);
    for (const d of FIELD) {
      const v = valueOf(out, d, SLOPE);
      expect(Math.abs(num(v) - num(parent)), `${d}: ${num(v)}`).toBeLessThanOrEqual(1e-6 * Math.abs(num(parent)));
      expect(Math.abs(v.total / Math.hypot(tb, parent.total) - 1), `${d}: total ${v.total}`).toBeLessThanOrEqual(1e-6);
    }
  });

  it('recover each AI driver’s planted slope from rounds at difficulties 70, 80, 90 and 100: its round levels’ trend (the offset’s session values) moves it from the global slope to its own', () => {
    const devs = Array.from({ length: 20 }, (_, s) => SLOPE_SPREAD * (s % 2 === 0 ? 1 : -1) * (1 + (s % 5) / 4));
    const mean = devs.reduce((a, b) => a + b, 0) / devs.length;
    const truth = (s: number): number => G + (devs[s] as number) - mean;
    const values = modeValues();
    const slices = lobbies(13, DIFFICULTIES, { slope: truth });
    const out = estimateOf(SLOPE_ID, slices, values, sessionRead(values, offsetSessionValues(slices, values)));
    let within = 0;
    let errEstimate = 0;
    let errParent = 0;
    FIELD.forEach((d, s) => {
      const v = valueOf(out, d, SLOPE);
      if (Math.abs(num(v) - truth(s)) <= 2 * v.total) within += 1;
      errEstimate += Math.abs(num(v) - truth(s));
      errParent += Math.abs(G - truth(s));
    });
    expect(within, 'AI drivers within 2 spreads of their planted slope').toBeGreaterThanOrEqual(18);
    // the trend teaches: the estimates lie far nearer the planted slopes than the global slope does
    expect(errEstimate).toBeLessThan(0.3 * errParent);
  });

  it('read against the round levels, not the learned push pace alone: with a session-blind read (no trend in the session values) every slope stays where the snapshot holds it', () => {
    const values = modeValues();
    const slices = lobbies(14, DIFFICULTIES, { slope: (s) => G + (s % 2 === 0 ? 3 : -3) * SLOPE_SPREAD });
    const blind = estimateOf(SLOPE_ID, slices, values);
    const chained = estimateOf(SLOPE_ID, slices, values, sessionRead(values, offsetSessionValues(slices, values)));
    for (const d of FIELD) expect(Math.abs(num(valueOf(blind, d, SLOPE)) - G), `${d} blind`).toBeLessThanOrEqual(2 * valueOf(blind, d, SLOPE).total);
    // the chained read sees the planted ±3 sd slopes
    const even = FIELD.filter((_, s) => s % 2 === 0).map((d) => num(valueOf(chained, d, SLOPE)) - G);
    const odd = FIELD.filter((_, s) => s % 2 === 1).map((d) => num(valueOf(chained, d, SLOPE)) - G);
    expect(even.reduce((a, b) => a + b, 0) / even.length).toBeGreaterThan(1.5 * SLOPE_SPREAD);
    expect(odd.reduce((a, b) => a + b, 0) / odd.length).toBeLessThan(-1.5 * SLOPE_SPREAD);
  });

  it('only AI frames carry the difficulty term (math §2.1): a person’s laps 3 s slower at difficulty 70 move no AI driver’s slope', () => {
    const human = [6];
    const persons = [personOf(6)];
    const values = modeValues({ persons });
    const at = (extra: number): DeepReadonly<SessionSlice>[] => {
      const rng = createRng(15);
      return DIFFICULTIES.flatMap((difficulty, r) =>
        (['practice', 'qualifying'] as const).map((kind, k) =>
          paceSession({ ref: `h-${r}-${kind}`, round: `r${r}`, kind, index: 2 * r + k, rng, offsets: {}, difficulty, human, extraMs: (s) => (s === 6 && difficulty === 70 ? extra : 0) }),
        ),
      );
    };
    const usual = at(0);
    const slow = at(3000);
    const a = estimateOf(SLOPE_ID, usual, values, sessionRead(values, offsetSessionValues(usual, values)));
    const b = estimateOf(SLOPE_ID, slow, values, sessionRead(values, offsetSessionValues(slow, values)));
    for (const d of FIELD.filter((_, s) => !human.includes(s))) {
      expect(Math.abs(num(valueOf(a, d, SLOPE)) - num(valueOf(b, d, SLOPE))), d).toBeLessThanOrEqual(1e-9 + 1e-6 * Math.abs(G));
      expect(Math.abs(valueOf(a, d, SLOPE).total - valueOf(b, d, SLOPE).total), `${d} total`).toBeLessThanOrEqual(1e-9);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace E9C1: a person’s difficulty slope stays at its declared default (ruling E9 Q1 c1; design §1 goal 2; entry keys §3)', () => {
  // A person has no difficulty input: its slope is never learned and never read. The estimator returns no value for a
  // person or for driver defaults, which keep the run snapshot's (declared) value; only AI drivers and the AI population learn.
  const human = [6, 13];
  const persons = human.map(personOf);
  /** Two push sessions per round at each difficulty of `DIFFICULTIES`, slots 6 and 13 persons whose laps carry `trend(D)` (ms). */
  const withPersons = (seed: number, trend: (difficulty: number) => number): DeepReadonly<SessionSlice>[] => {
    const rng = createRng(seed);
    return DIFFICULTIES.flatMap((difficulty, r) =>
      (['practice', 'qualifying'] as const).map((kind, k) =>
        paceSession({ ref: `p${seed}-${r}-${kind}`, round: `r${r}`, kind, index: 2 * r + k, rng, offsets: {}, difficulty, human, extraMs: (s) => (human.includes(s) ? trend(difficulty) : 0) }),
      ),
    );
  };

  it('a person’s difficulty slope is its declared default: no person’s laps at any difficulty move it (the estimate holds none, so the snapshot’s declared value stands)', () => {
    const values = modeValues({ persons });
    // none, a trend as steep as 1 % per 10 points, and the opposite one
    for (const perPoint of [0, 0.001, -0.001]) {
      const slices = withPersons(21, (difficulty) => 90_000 * perPoint * (difficulty - 90));
      const out = estimateOf(SLOPE_ID, slices, values, sessionRead(values, offsetSessionValues(slices, values)));
      for (const p of persons) expect(out[p]?.[SLOPE], `${p} at ${perPoint} per point`).toBeUndefined();
      // nor a session's own value of it (observe)
      const e = byId(SLOPE_ID);
      for (const slice of slices) {
        const obs = e.observe(e.measure(slice, CTX), lookup(values), CTX).values;
        for (const ref of Object.keys(obs)) expect(persons.some((p) => ref.startsWith(`${p}|`)), ref).toBe(false);
      }
    }
  });

  it('difficulty-slope’s estimate holds no person or driver-defaults value: without any data, with a named person without data, and with persons driving at every difficulty', () => {
    const e = byId(SLOPE_ID);
    const values = modeValues({ persons });
    const driven = withPersons(22, () => 0);
    const cases: [string, ProfileValues][] = [
      ['no data', e.estimate(e.empty, lookup(values), lookup(values), CTX)],
      ['a new person without data', estimateOf(SLOPE_ID, [noDataSlice('driver:person:check-new')], values)],
      ['driver defaults without data', estimateOf(SLOPE_ID, [noDataSlice(DRIVER_DEFAULTS)], values)],
      ['persons at every difficulty', estimateOf(SLOPE_ID, driven, values, sessionRead(values, offsetSessionValues(driven, values)))],
    ];
    for (const [what, out] of cases) {
      expect(out[DRIVER_DEFAULTS]?.[SLOPE], `${what}: driver defaults`).toBeUndefined();
      for (const [profile, byKey] of Object.entries(out)) if (profile.startsWith('driver:person:')) expect(byKey[SLOPE], `${what}: ${profile}`).toBeUndefined();
    }
    // the AI side still learns: every AI driver the sessions name, and the AI population
    const out = cases[3]![1];
    for (const d of FIELD.filter((_, s) => !human.includes(s))) expect(out[d]?.[SLOPE], d).toBeDefined();
    expect(out[AI_POPULATION]?.[SLOPE]).toBeDefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('driver-pace E9: race mode, a round’s race against its absolute push prediction (review F1, I5; R55, R60)', () => {
  /** Round `round`'s practice and qualifying (seed `seed`), every driver at its parent plus `dev`. */
  const pushes = (seed: number, round: string, dev?: (s: number) => number): DeepReadonly<SessionSlice>[] => {
    const rng = createRng(seed);
    return (['practice', 'qualifying'] as const).map((kind, k) => paceSession({ ref: `${round}-${kind}-${seed}`, round, kind, index: k, rng, offsets: {}, ...(dev !== undefined && { dev }) }));
  };
  /** Round `round`'s race (seed `seed`): each slot at its parent plus `dev`, its race mode `mode`. */
  const race = (seed: number, round: string, mode: (s: number) => number, o: { dev?: (s: number) => number; human?: readonly number[]; extraMs?: (s: number, l: number) => number } = {}): DeepReadonly<SessionSlice> =>
    paceSession({ ref: `${round}-race-${seed}`, round, kind: 'race', index: 2, rng: createRng(seed), offsets: {}, mode, ...o });

  /** Every slot's race mode: the field's +2 % and a small own part. */
  const planted = (s: number): number => FIELD_MODE + 0.001 * ((s % 5) - 2);

  it('recover a planted population race mode of +2 % (review F1): three rounds, every driver 2 % slower in the races than its push pace, the AI population’s race mode comes back, not 0', () => {
    const values = modeValues();
    const slices = ['r1', 'r2', 'r3'].flatMap((r, i) => [...pushes(20 + i, r), race(30 + i, r, planted)]);
    const out = estimateOf(MODE_ID, slices, values);
    const pop = valueOf(out, AI_POPULATION, MODE);
    expect(Math.abs(num(pop) - FIELD_MODE), `AI population ${num(pop)} ± ${pop.total}`).toBeLessThanOrEqual(2 * pop.total);
    expect(num(pop)).toBeGreaterThan(FIELD_MODE / 2);
    let within = 0;
    FIELD.forEach((d, s) => {
      const v = valueOf(out, d, MODE);
      if (Math.abs(num(v) - planted(s)) <= 2 * v.total) within += 1;
    });
    expect(within, 'AI drivers within 2 spreads of their planted race mode').toBeGreaterThanOrEqual(18);
  });

  it('race mode only from rounds with both: a race whose round has no push session, and push sessions without a race, teach nothing', () => {
    const values = modeValues();
    const both = [...pushes(40, 'r1'), race(41, 'r1', planted)];
    const lone = race(42, 'r2', () => 0.05);
    const withLone = estimateOf(MODE_ID, [...both, lone], values);
    const without = estimateOf(MODE_ID, both, values);
    for (const d of FIELD) {
      expect(Math.abs(num(valueOf(withLone, d, MODE)) - num(valueOf(without, d, MODE))), `${d}: a lone race moved it`).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(valueOf(withLone, d, MODE).total - valueOf(without, d, MODE).total), `${d} total`).toBeLessThanOrEqual(1e-9);
    }
    // the round with both teaches: slot 0's race mode moves from its parent 0 toward +2 %
    expect(num(valueOf(without, aiDriverOf(0), MODE))).toBeGreaterThan(FIELD_MODE / 2);
    // a lone race alone, or push sessions alone: every driver at its parent, the AI population at its declared 0
    for (const slices of [[lone], [...pushes(43, 'r3'), ...pushes(44, 'r4')]]) {
      const out = estimateOf(MODE_ID, slices, values);
      for (const d of FIELD) {
        const v = out[d]?.[MODE];
        if (v !== undefined) expect(Math.abs(num(v)), `${d} without a round with both`).toBeLessThanOrEqual(1e-9);
      }
      const pop = out[AI_POPULATION]?.[MODE];
      if (pop !== undefined) expect(Math.abs(num(pop))).toBeLessThanOrEqual(1e-9);
    }
  });

  it('push laps never teach it: every driver 3 % off in the round’s push sessions leaves every race mode as it was (they reach race mode only through the round level read)', () => {
    const values = modeValues();
    const r = race(46, 'r1', planted);
    const usual = estimateOf(MODE_ID, [...pushes(45, 'r1'), r], values);
    const wild = estimateOf(MODE_ID, [...pushes(45, 'r1', (s) => (s % 2 === 0 ? 0.03 : -0.03)), r], values);
    for (const d of FIELD) {
      expect(Math.abs(num(valueOf(wild, d, MODE)) - num(valueOf(usual, d, MODE))), d).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(valueOf(wild, d, MODE).total - valueOf(usual, d, MODE).total), `${d} total`).toBeLessThanOrEqual(1e-9);
    }
  });

  it('race mode reads the round level, not a push session’s own value (review I5): round levels ±0.6 % and session levels ±0.8 % planted, the race read at the round level gives back each planted race mode', () => {
    const uw = (s: number): number => (s % 2 === 0 ? 0.006 : -0.006);
    const us = (kind: 'practice' | 'qualifying', s: number): number => (kind === 'practice' ? 1 : -1) * (s % 4 < 2 ? 0.008 : -0.008);
    const values = modeValues();
    const rng = createRng(50);
    const push = (['practice', 'qualifying'] as const).map((kind, k) => paceSession({ ref: `i5-${kind}`, round: 'r1', kind, index: k, rng, offsets: {}, dev: (s) => uw(s) + us(kind, s) }));
    const r = race(51, 'r1', planted, { dev: uw });
    const paceOf = (d: ProfileId): number => num(valueOf(values, d, KEY));
    const sessionValues = (level: (s: number) => number): ProfileValues => Object.fromEntries(FIELD.map((d, s) => [d, { [KEY]: pv(paceOf(d) + level(s), 0.0003) }]));
    const bySession: Record<string, ProfileValues> = {
      // a push session's own value θ_s = p_d + u_d,w + u_d,s
      'i5-practice': sessionValues((s) => uw(s) + us('practice', s)),
      'i5-qualifying': sessionValues((s) => uw(s) + us('qualifying', s)),
      // in the race: the round level given the round's push sessions, p_d + u_d,w (review I5)
      [r.ref.sessionUid]: sessionValues(uw),
    };
    const out = estimateOf(MODE_ID, [...push, r], values, sessionRead(values, bySession));
    // the same race read at a push session's own value (what I5 rules out): its error carries that session's level
    const wrong = estimateOf(MODE_ID, [...push, r], values, sessionRead(values, { ...bySession, [r.ref.sessionUid]: bySession['i5-practice'] as ProfileValues }));
    let right = 0;
    let off = 0;
    FIELD.forEach((d, s) => {
      const v = valueOf(out, d, MODE);
      expect(v.total, `${d}: total ${v.total}`).toBeLessThan(0.003);
      right += Math.abs(num(v) - planted(s));
      off += Math.abs(num(valueOf(wrong, d, MODE)) - planted(s));
    });
    // one race with ν/(ν−2)·τ_d,S² per race (E9 round 2) cannot pin each driver to 2 spreads; the round level must beat the
    // push session's own value (review I5): the mean error at least halves
    expect(right / FIELD.length, 'mean error reading the round level').toBeLessThan((0.5 * off) / FIELD.length);
  });

  it('a person’s race moves no AI value (the cut, R60): slot 6 a person 3 s slower in the race leaves every AI driver’s and the AI population’s race mode as it was; the person’s rises', () => {
    const human = [6];
    const persons = [personOf(6)];
    const values = modeValues({ persons });
    const push = (['practice', 'qualifying'] as const).map((kind, k) => paceSession({ ref: `cut-${kind}`, round: 'r1', kind, index: k, rng: createRng(60 + k), offsets: {}, human }));
    const at = (extra: number) => estimateOf(MODE_ID, [...push, race(62, 'r1', planted, { human, extraMs: (s) => (s === 6 ? extra : 0) })], values);
    const usual = at(0);
    const slow = at(3000);
    for (const d of [...FIELD.filter((_, s) => !human.includes(s)), AI_POPULATION]) {
      expect(Math.abs(num(valueOf(slow, d, MODE)) - num(valueOf(usual, d, MODE))), d).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(valueOf(slow, d, MODE).total - valueOf(usual, d, MODE).total), `${d} total`).toBeLessThanOrEqual(1e-9);
    }
    expect(num(valueOf(slow, personOf(6), MODE)) - num(valueOf(usual, personOf(6), MODE))).toBeGreaterThan(0.01);
    expect(valueOf(slow, DRIVER_DEFAULTS, MODE)).toBeDefined();
  });

  it('estimateGroup is the data alone (flat prior, R68): the population’s race mode far away does not move a driver’s group value, which lies near its planted one', () => {
    const e = byId(MODE_ID);
    const values = modeValues();
    const s = [...pushes(70, 'r1'), race(71, 'r1', planted)].reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const far = merged(values, { [AI_POPULATION]: { [MODE]: pv(-0.03, 0.001) } });
    const r = refOf(aiDriverOf(0), MODE);
    const a = e.estimateGroup!(s, lookup(values), {}, CTX).values[r];
    const b = e.estimateGroup!(s, lookup(far), {}, CTX).values[r];
    expect(a).toBeDefined();
    expect(a!.se).toBeGreaterThan(0);
    expect(Math.abs(a!.value - (b?.value ?? Number.NaN))).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(a!.value - planted(0))).toBeLessThanOrEqual(3 * a!.se + 1e-4);
  });

  it(
    'race mode’s reported spread covers the planted value with a race-session level of τ_d,S (E9 round 2 Q2 b; R55): over 30 draws ≥ 90 % within 2 spreads, median z² in [0.25, 0.8]',
    () => {
      // each race adds each driver's race-session level, Student-t at the run's ν, scale the role's τ_d,S (simulateRaceMode);
      // a spread of lap noise alone would hold z² far above 1. The median, not the mean: at ν = 4 a few tail draws carry
      // the mean z²; a calibrated normal spread gives a median z² of about 0.45.
      const e = byId(MODE_ID);
      const z2: number[] = [];
      let within = 0;
      for (let d = 0; d < 30; d++) {
        const sim = simulateRaceMode(createRng(100 + d));
        const values = sim.values as ProfileValues;
        const s = sim.sessions.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
        const out = e.estimate(s, lookup(values), lookup(values), CTX);
        for (const [profile, byKey] of Object.entries(sim.truth)) {
          if (profile === AI_POPULATION) continue;
          const v = valueOf(out, profile, MODE);
          const z = (num(v) - (byKey[MODE] as number)) / v.total;
          z2.push(z * z);
          if (Math.abs(z) <= 2) within += 1;
        }
      }
      const sorted = [...z2].sort((a, b) => a - b);
      const median = sorted[sorted.length >> 1] as number;
      expect(within / z2.length, 'drivers within 2 spreads of their planted race mode').toBeGreaterThanOrEqual(0.9);
      expect(median, 'median z²').toBeGreaterThanOrEqual(0.25);
      expect(median, 'median z²').toBeLessThanOrEqual(0.8);
    },
    SLOW,
  );

  it('the spread counts races, not laps (R55; E9 round 2 Q2 b): the data alone (estimateGroup) of one round whose race runs 60 laps holds each driver’s race mode to no better than 0.9 × τ_d,S, and a four times wider τ_d,S in the snapshot widens it at least twofold', () => {
    const e = byId(MODE_ID);
    const values = modeValues();
    const long = paceSession({ ref: 'long-race', round: 'r1', kind: 'race', index: 2, rng: createRng(90), offsets: {}, mode: planted, laps: 60, fuel: (s) => raceFuel(s) + 1.5 * 45 });
    const s = [...pushes(91, 'r1'), long].reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const wide = merged(values, {
      [AI_POPULATION]: { [TAU_SESSION]: { ...valueOf(values, AI_POPULATION, TAU_SESSION), value: { known: true as const, value: 4 * tauSessionOf(values, aiDriverOf(0)), at: 0 } } },
    });
    const usual = e.estimateGroup!(s, lookup(values), {}, CTX).values;
    const wider = e.estimateGroup!(s, lookup(wide), {}, CTX).values;
    for (const d of FIELD) {
      const a = usual[refOf(d, MODE)];
      const b = wider[refOf(d, MODE)];
      expect(a, d).toBeDefined();
      expect(a!.se, `${d}: one race of 60 laps`).toBeGreaterThanOrEqual(0.9 * tauSessionOf(values, d));
      expect(b!.se / a!.se, `${d}: τ_d,S × 4`).toBeGreaterThanOrEqual(2);
    }
  });

  it('every learned value of the race’s lap formula is subtracted (R44): T read at the round level, the cars’ offsets and the drivers’ push paces as held, the same race modes as a field at 0', () => {
    const offsets = { 'car:2': -0.006, 'car:5': 0.004 } as Record<ProfileId, number>;
    const pace = (s: number): number => 0.0015 * ((s % 4) - 1.5);
    const plain = modeValues();
    const values = modeValues({ cars: offsets, pace: (d) => num(valueOf(plain, d, KEY)) + (FIELD.includes(d) ? pace(FIELD.indexOf(d)) : 0) });
    const rng = createRng(80);
    const push = (['practice', 'qualifying'] as const).map((kind, k) => paceSession({ ref: `net-${kind}`, round: 'r1', kind, index: k, rng, offsets, dev: pace }));
    const r = paceSession({ ref: 'net-race', round: 'r1', kind: 'race', index: 2, rng: createRng(81), offsets, dev: pace, mode: planted, tMs: 90_900 });
    // T's round level: the round's field 1 % slow (90.9 s), read at the race (in learning the race's session value of T holds the round level, review I5)
    const t = valueOf(values, 'track:3', BASE);
    const bySession = { [r.ref.sessionUid]: { 'track:3': { [BASE]: { ...t, value: { known: true as const, value: 90_900, at: 0 } } } } };
    const out = estimateOf(MODE_ID, [...push, r], values, sessionRead(values, bySession));
    let within = 0;
    FIELD.forEach((d, s) => {
      const v = valueOf(out, d, MODE);
      if (Math.abs(num(v) - planted(s)) <= 2 * v.total) within += 1;
    });
    expect(within).toBeGreaterThanOrEqual(18);
  });
});
