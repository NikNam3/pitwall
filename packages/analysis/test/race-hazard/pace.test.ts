// R83 in `race-hazard` (race model run5 revision §2.2, R83, R88; math §2.1 "neutralised lap time", §2.6, §3.2; entry keys
// "Added by the run5 revision"; C31, C47, C62a, C86): the SC queue's lap (`race-hazard.scPaceFactor`), the lap a car
// runs while it closes up to the queue (`race-hazard.scDeltaFactor`), the gap each car keeps in the queue
// (`race-hazard.scQueueGapMs`) and a VSC lap (`race-hazard.vscPaceFactor`), each a factor of the race's base lap `T_s`
// (the gap in ms). Estimators `race-hazard.sc-pace`, `.sc-delta` (after `sc-pace`, reading it), `.sc-queue`,
// `.vsc-pace`: AI frames, after `session-levels` (they read `T_s` at the race's session value, `levelReads`). Fully
// neutralised laps teach (wet ones included), never an in- or out-lap. A queue lap (the knobs of `race-hazard/config.ts`,
// C47) teaches `scPaceFactor` and its gaps `scQueueGapMs`; the queue's leader's laps are queue laps, and a car's lap is
// one only when its car ahead's same lap is one too (queue laps chain from the leader; user 2026-12-08); every other
// fully SC lap teaches `scDeltaFactor`. Through `checkEstimator` (C86), then the rows' own tests. The planted numbers are the
// support's own; no research number is a correct output here.
import { describe, expect, it } from 'vitest';
import type { EntryKey, ProfileId, ProfileValue } from '@pitwall/domain';
import { createRng, defineEstimator, type DeepReadonly, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { checkEstimator } from '../../../engine/test/support/estimator-properties.ts';
import { ALL_ENTRIES, RACE_HAZARD_CONFIG, ZERO_POINTS } from '../../src/index.ts';
import { RACE_HAZARD_ESTIMATORS } from '../../src/race-hazard/estimators.ts';
import { pick } from './estimator-support.ts';
import {
  carAt,
  CTX,
  genPaceSession,
  GREEN_BEFORE,
  LEVELS_ID,
  N_CARS,
  NEUTRALISED_LAPS,
  noPaceData,
  PACE,
  PACE_IDS,
  PACE_KEYS,
  paceRace,
  paceStatistics,
  paceValues,
  PLANTED,
  ref,
  simulatePace,
  TRACK_POPULATION,
  type Pace,
  type PaceId,
  type PaceRaceOptions,
} from './pace-support.ts';

const SLOW = 300_000;
const T = 90_000;
const TRACK: ProfileId = 'track:3';

type AnyEstimator = Estimator<unknown>;
const E = (id: PaceId): AnyEstimator => pick(RACE_HAZARD_ESTIMATORS, PACE_IDS[id]);

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The values every test reads unless it says otherwise: the declared ones, T at the race's 90 s, `scPaceFactor` and the queue gap learned at the planted truth (what `sc-delta` reads). */
const VALUES = paceValues([{ track: TRACK, tMs: T, learned: { scPace: PLANTED.scPace, scQueue: PLANTED.scQueue } }]);

/** `id`'s observation of `slices` (measured, combined), reading `values` (in a run: the snapshot's and T's session value). */
const observeOf = (id: PaceId, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES, ctx: EstimatorCtx = CTX): Record<string, Observation> => {
  const e = E(id);
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, ctx)), e.empty);
  return e.observe(s, lookup(values), ctx).values;
};
const normalObs = (obs: Record<string, Observation>, r: string): { value: number; sd: number } | undefined => {
  const o = obs[r];
  if (o === undefined) return undefined;
  if (o.kind !== 'normal') throw new Error(`${r}: not a normal observation`);
  return { value: o.value, sd: Math.sqrt(o.variance) };
};
/** `id`'s observation of track 3's value in one race. */
const obsOf = (id: PaceId, slice: DeepReadonly<SessionSlice>, values: ProfileValues = VALUES, ctx: EstimatorCtx = CTX) => normalObs(observeOf(id, [slice], values, ctx), ref(TRACK, PACE_KEYS[id]));

/** The estimate of `id` over `slices`. */
const estimateOf = (id: PaceId, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues = VALUES): ProfileValues => {
  const e = E(id);
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

const core = (v: DeepReadonly<ProfileValue> | undefined) => (v === undefined ? undefined : { value: v.value.known ? v.value.value : null, total: v.total });
/** Every value of `a` equals `b`'s (numbers to `tol`, spreads to 1e-6 relative). */
const sameValues = (a: ProfileValues, b: ProfileValues, tol = 1e-9): void => {
  const profiles = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  expect(profiles.length).toBeGreaterThan(0);
  for (const p of profiles) {
    for (const k of new Set([...Object.keys(a[p] ?? {}), ...Object.keys(b[p] ?? {})])) {
      const x = core(a[p]?.[k]);
      const y = core(b[p]?.[k]);
      expect(x === undefined, `${p} ${k}: in one estimate only`).toBe(y === undefined);
      if (x === undefined || y === undefined) continue;
      if (x.value === null || y.value === null) expect(x.value, `${p} ${k}`).toBe(y.value);
      else expect(Math.abs(x.value - y.value), `${p} ${k}: ${x.value} vs ${y.value}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(x.value)));
      expect(Math.abs(x.total - y.total), `${p} ${k} total`).toBeLessThanOrEqual(1e-6 * Math.max(1, x.total));
    }
  }
};

/** Three SC races (or VSC for `vscPace`) of three rounds on track 3, seed `seed`, each with `o`. */
const races = (id: PaceId, seed: number, o: Partial<PaceRaceOptions> = {}): DeepReadonly<SessionSlice>[] => {
  const rng = createRng(seed);
  return [1, 2, 3].map((i) => paceRace({ ref: `r${i}-${seed}`, round: `round-${i}`, rng, ...(id === 'vscPace' && { neutralisation: 'VSC' as const }), ...o }).slice);
};
/** Each R83 estimator's estimate over `a` and over `b` are the same (the disturbance in one teaches nothing). */
const teachesNothing = (ids: readonly PaceId[], a: (id: PaceId) => DeepReadonly<SessionSlice>[], b: (id: PaceId) => DeepReadonly<SessionSlice>[]): void => {
  for (const id of ids) sameValues(estimateOf(id, a(id)), estimateOf(id, b(id)));
};

/** The car in the last position: no car behind it, so its laps move no other car's. */
const LAST = carAt(N_CARS);

// ---------------------------------------------------------------------------------------------------------------------

/**
 * Each car's fully SC laps with their gaps to the car ahead at both ends (line crossings) and the gap rule of the
 * knobs alone (`queue`: the leader's laps, or both gaps within `scQueueMaxGapMs` and their change within
 * `scQueueMaxGapChangeMs`); `chained`: the gap rule holds and the car ahead's same lap is `chained` too (the queue's
 * leader's laps are), the queue lap of run5 revision §2.2 "Queue laps chain from the leader".
 */
const fullLaps = (slice: DeepReadonly<SessionSlice>) => {
  const laps = slice.projection.laps;
  const at = new Map(laps.map((l) => [`${l.positionAtEnd}|${l.lapNumber}`, l.completedAt]));
  const { scQueueMaxGapMs, scQueueMaxGapChangeMs } = RACE_HAZARD_CONFIG.defaults;
  const rows = laps
    .filter((l) => l.scShare === 1)
    .map((l) => {
      if (l.positionAtEnd === 1) return { car: l.carId, position: 1, lap: l.lapNumber, queue: true, gap0: null, gap1: null };
      const gap0 = at.get(`${l.positionAtEnd}|${l.lapNumber - 1}`)! - at.get(`${l.positionAtEnd - 1}|${l.lapNumber - 1}`)!;
      const gap1 = l.completedAt - at.get(`${l.positionAtEnd - 1}|${l.lapNumber}`)!;
      return { car: l.carId, position: l.positionAtEnd, lap: l.lapNumber, queue: gap0 <= scQueueMaxGapMs && gap1 <= scQueueMaxGapMs && Math.abs(gap1 - gap0) <= scQueueMaxGapChangeMs, gap0, gap1 };
    });
  const byKey = new Map(rows.map((r) => [`${r.position}|${r.lap}`, r]));
  const chained = (position: number, lap: number): boolean => {
    const r = byKey.get(`${position}|${lap}`);
    return r !== undefined && r.queue && (position === 1 || chained(position - 1, lap));
  };
  return rows.map((r) => ({ ...r, chained: chained(r.position, r.lap) }));
};

describe('the world (premises of the tests below)', () => {
  it('an SC race: every car runs fully SC laps; every car behind the leader closes (non-queue laps) and then queues (queue laps at its slot)', () => {
    const { slice } = paceRace({ ref: 'world', rng: createRng(1) });
    const full = fullLaps(slice);
    for (let p = 1; p <= N_CARS; p++) {
      const mine = full.filter((x) => x.car === carAt(p));
      expect(mine.length, `position ${p}`).toBeGreaterThan(2);
      expect(mine.some((x) => x.queue), `position ${p} queues`).toBe(true);
      if (p > 1) expect(mine.some((x) => !x.queue), `position ${p} closes`).toBe(true);
    }
    for (const x of full.filter((y) => y.queue && y.gap1 !== null)) expect(Math.abs(x.gap1! - PLANTED.scQueue), `car ${x.car} lap ${x.lap}`).toBeLessThan(400);
    // a queue lap never comes before a closing lap of the same car: the classification is the world's queue state
    for (let p = 2; p <= N_CARS; p++) {
      const mine = full.filter((x) => x.car === carAt(p));
      const firstQueue = mine.findIndex((x) => x.queue);
      expect(mine.slice(firstQueue).every((x) => x.queue), `position ${p}`).toBe(true);
    }
  });

  it('the chain changes nothing in the default world (the tests above read the same laps as queue laps under it): a car’s lap passing the gap rule always has its car ahead’s same lap a queue lap', () => {
    for (const seed of [1, 3, 5, 7, 11]) {
      const full = fullLaps(paceRace({ ref: 'world-chain', rng: createRng(seed) }).slice);
      for (const x of full) expect(x.chained, `seed ${seed}: position ${x.position} lap ${x.lap}`).toBe(x.queue);
    }
  });

  it('a VSC race: every car runs fully VSC laps, none an SC share', () => {
    const { slice } = paceRace({ ref: 'world-vsc', rng: createRng(2), neutralisation: 'VSC' });
    for (let p = 1; p <= N_CARS; p++) expect(slice.projection.laps.filter((l) => l.carId === carAt(p) && l.vscShare === 1).length, `position ${p}`).toBeGreaterThan(5);
    expect(slice.projection.laps.every((l) => l.scShare === 0)).toBe(true);
  });
});

describe('R83 entries: the catalogue (run5 revision §2.2; entry keys "Added by the run5 revision")', () => {
  const entry = (key: EntryKey) => {
    const e = ALL_ENTRIES.find((x) => x.key === key);
    expect(e, key).toBeDefined();
    return e!;
  };
  const declared = (key: EntryKey) => {
    const d = entry(key).declared;
    if (!('value' in d) || !d.value.known) throw new Error(`${key}: no declared value`);
    return { value: d.value.value, spread: d.spread };
  };
  const ROWS = [
    { id: 'scPace', unit: 'factor', range: [1, 2], declared: { value: 1.27, spread: 0.15 } },
    // a neutral default: its spread the range / 4 (the catalogue's rule)
    { id: 'scDelta', unit: 'factor', range: [1, 2], declared: { value: 1.1, spread: 0.25 } },
    { id: 'scQueue', unit: 'ms', range: [0, 3000], declared: { value: 800, spread: 800 } },
    { id: 'vscPace', unit: 'factor', range: [1, 2], declared: { value: 1.19, spread: 0.15 } },
  ] as const;

  for (const row of ROWS) {
    it(`${PACE_KEYS[row.id]}: each track, ${row.unit}, [${row.range.join(', ')}], kind 1 with a between spread, teaches races, ${row.declared.value} ± ${row.declared.spread}, estimator ${PACE_IDS[row.id]}`, () => {
      const key = PACE_KEYS[row.id];
      const e = entry(key);
      expect([e.owner, e.type, e.scope, e.unit, e.range, e.kind, e.between, e.estimator]).toEqual(['race-hazard', 'track', 'each', row.unit, [...row.range], 1, true, PACE_IDS[row.id]]);
      expect(e.teaches).toEqual(['race']);
      expect(declared(key)).toEqual(row.declared);
      for (const g of [`${key}.tauRound`, `${key}.tauSession`, `${key}.tauBetween`]) expect(ALL_ENTRIES.some((x) => x.key === g), g).toBe(true);
    });
  }
});

describe('R83 estimators: the declaration (R83; R88)', () => {
  it('race-hazard holds sc-pace, sc-delta, sc-queue and vsc-pace beside its six, sc-pace before sc-delta', () => {
    const ids = RACE_HAZARD_ESTIMATORS.map((e) => e.id);
    for (const id of PACE) expect(ids, PACE_IDS[id]).toContain(PACE_IDS[id]);
    expect(ids.indexOf(PACE_IDS.scPace)).toBeLessThan(ids.indexOf(PACE_IDS.scDelta));
  });

  for (const id of PACE) {
    it(`${PACE_IDS[id]}: unit race-hazard, entries the catalogue’s, isolatedBy stated, reads T’s session value (levelReads session-levels.levels), parents toward the track population`, () => {
      const e = E(id);
      expect(e.unit).toBe('race-hazard');
      expect(e.version).toBeGreaterThanOrEqual(1);
      expect(e.isolatedBy.trim()).not.toBe('');
      const catalogue = ALL_ENTRIES.filter((d) => d.estimator === PACE_IDS[id] && !d.key.includes('#')).map((d) => d.key);
      expect([...e.entries].sort()).toEqual([...catalogue].sort());
      expect(e.entries).toContain(PACE_KEYS[id]);
      expect(e.reads).toContain(LEVELS_ID);
      expect(e.levelReads ?? []).toContain(LEVELS_ID);
      expect(e.levelsAt).toBeUndefined();
      expect(e.parents[PACE_KEYS[id]]).toEqual({ track: { profile: TRACK_POPULATION, key: PACE_KEYS[id] }, trackPopulation: null });
      expect(() => defineEstimator('race-hazard', e)).not.toThrow();
    });
  }

  it('sc-delta reads sc-pace (a closing lap’s queue share at the learned scPaceFactor)', () => {
    expect(E('scDelta').reads).toContain(PACE_IDS.scPace);
    expect(E('scPace').reads).not.toContain(PACE_IDS.scDelta);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('R83 estimators: checkEstimator (C86)', () => {
  for (const id of PACE) {
    it(
      `${PACE_IDS[id]} passes checkEstimator, recovering its planted values and each race's own value (θ_s)`,
      () => {
        const e = E(id);
        checkEstimator(e, {
          gen: paceStatistics(e, genPaceSession(id)),
          simulate: simulatePace(id),
          noData: (profile: ProfileId) => e.measure(noPaceData(profile), CTX),
          values: paceValues(),
          entries: ALL_ENTRIES,
          zeroPoints: ZERO_POINTS,
          ctx: CTX,
          draws: 40,
          runs: 30,
        });
      },
      SLOW,
    );
  }
});

// ---------------------------------------------------------------------------------------------------------------------

describe('R83 estimators: what a race shows', () => {
  it('one SC race: the queue’s pace, the delta pace and the queue gap come back near the planted values; one VSC race: the VSC pace', () => {
    const sc = paceRace({ ref: 'sc', rng: createRng(3) }).slice;
    const vsc = paceRace({ ref: 'vsc', rng: createRng(4), neutralisation: 'VSC' }).slice;
    for (const [id, slice] of [['scPace', sc], ['scDelta', sc], ['scQueue', sc], ['vscPace', vsc]] as const) {
      const o = obsOf(id, slice);
      expect(o, id).toBeDefined();
      expect(Math.abs(o!.value - PLANTED[id]), `${id}: ${o!.value} against ${PLANTED[id]} ± ${o!.sd}`).toBeLessThanOrEqual(3 * o!.sd + (id === 'scQueue' ? 30 : 0.002));
      expect(o!.sd, id).toBeLessThan(id === 'scQueue' ? 200 : 0.02);
    }
  });

  it('a larger queue gap planted comes back larger (1500 against 950 ms), the queue’s pace unchanged', () => {
    const wide = paceRace({ ref: 'wide', rng: createRng(5), pace: { ...PLANTED, scQueue: 1_500 } }).slice;
    const usual = paceRace({ ref: 'wide', rng: createRng(5) }).slice;
    expect(obsOf('scQueue', wide)!.value - obsOf('scQueue', usual)!.value).toBeGreaterThan(350);
    expect(Math.abs(obsOf('scPace', wide)!.value - obsOf('scPace', usual)!.value)).toBeLessThan(0.01);
  });

  it('the queue’s leader (no car ahead) laps queue laps: a race of the leader alone teaches scPaceFactor, nothing of the delta pace or the gap', () => {
    const alone = paceRace({ ref: 'alone', rng: createRng(6), cars: 1 }).slice;
    const o = obsOf('scPace', alone);
    expect(o).toBeDefined();
    expect(Math.abs(o!.value - PLANTED.scPace)).toBeLessThanOrEqual(3 * o!.sd + 0.002);
    expect(obsOf('scDelta', alone)).toBeUndefined();
    expect(obsOf('scQueue', alone)).toBeUndefined();
  });

  it('the delta pace never enters scPaceFactor, nor the queue’s pace scDeltaFactor: each comes back whatever the other was planted at', () => {
    const slow = paceRace({ ref: 'mix', rng: createRng(7), pace: { ...PLANTED, scDelta: 1.24 } }).slice;
    const pace = obsOf('scPace', slow)!;
    expect(Math.abs(pace.value - PLANTED.scPace), `scPace ${pace.value}`).toBeLessThanOrEqual(3 * pace.sd + 0.002);
    const fastQueue = { ...PLANTED, scPace: 1.36, scDelta: 1.24 };
    const q = paceRace({ ref: 'mix2', rng: createRng(8), pace: fastQueue }).slice;
    const learnedQ = paceValues([{ track: TRACK, tMs: T, learned: { scPace: fastQueue.scPace, scQueue: fastQueue.scQueue } }]);
    const delta = obsOf('scDelta', q, learnedQ)!;
    expect(Math.abs(delta.value - fastQueue.scDelta), `scDelta ${delta.value}`).toBeLessThanOrEqual(3 * delta.sd + 0.002);
  });

  it('an SC race teaches the VSC pace nothing; a VSC race teaches the SC entries nothing', () => {
    const sc = paceRace({ ref: 'only-sc', rng: createRng(9) }).slice;
    const vsc = paceRace({ ref: 'only-vsc', rng: createRng(10), neutralisation: 'VSC' }).slice;
    expect(obsOf('vscPace', sc)).toBeUndefined();
    for (const id of ['scPace', 'scDelta', 'scQueue'] as const) expect(obsOf(id, vsc), id).toBeUndefined();
  });

  it('the queue-lap knobs are read from config (C47): a gap knob under every slot (500 ms) leaves only the leader’s laps as queue laps, so the queue gap goes unobserved', () => {
    const slice = paceRace({ ref: 'knob', rng: createRng(11) }).slice;
    const tight: EstimatorCtx = { ...CTX, config: { 'race-hazard': { ...RACE_HAZARD_CONFIG.defaults, scQueueMaxGapMs: 500 } } as EstimatorCtx['config'] };
    expect(obsOf('scQueue', slice)).toBeDefined();
    expect(obsOf('scQueue', slice, VALUES, tight)).toBeUndefined();
    const leaderOnly = obsOf('scPace', slice, VALUES, tight)!;
    expect(Math.abs(leaderOnly.value - PLANTED.scPace)).toBeLessThanOrEqual(3 * leaderOnly.sd + 0.002);
  });
});

describe('R83 estimators: measured against the race’s T_s (R88)', () => {
  it('the field 0.5 % slow in the race (T’s session value 90.45 s) is no slower neutralised lap; read at T 90 s instead, every factor rises by about 0.5 %', () => {
    const tS = T * 1.005;
    const sc = paceRace({ ref: 'e-sc', rng: createRng(12), tMs: tS }).slice;
    const vsc = paceRace({ ref: 'e-vsc', rng: createRng(13), tMs: tS, neutralisation: 'VSC' }).slice;
    const right = paceValues([{ track: TRACK, tMs: tS, learned: { scPace: PLANTED.scPace, scQueue: PLANTED.scQueue } }]);
    for (const [id, slice] of [['scPace', sc], ['scDelta', sc], ['vscPace', vsc]] as const) {
      const r = obsOf(id, slice, right)!;
      const s = obsOf(id, slice, VALUES)!;
      expect(Math.abs(r.value - PLANTED[id]), `${id} at T's session value: ${r.value}`).toBeLessThanOrEqual(3 * r.sd + 0.002);
      expect(s.value / r.value - 1, `${id}: ${s.value} vs ${r.value}`).toBeGreaterThan(0.003);
    }
  });

  it('estimate reads each race’s own T: two races at T 90 s and 90.9 s, the learned T 90 s; scPaceFactor comes back with the races’ session values', () => {
    const rng = createRng(14);
    const a = paceRace({ ref: 'ta', round: 'ra', rng, tMs: 90_000 }).slice;
    const b = paceRace({ ref: 'tb', round: 'rb', rng, tMs: 90_900 }).slice;
    const bySession: Record<string, ProfileValues> = { tb: paceValues([{ track: TRACK, tMs: 90_900 }]) };
    const read: ReadValue = (profile, key, session) => (session !== undefined ? bySession[session.sessionUid]?.[profile]?.[key] : undefined) ?? VALUES[profile]?.[key];
    const e = E('scPace');
    const s = [a, b].reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const right = e.estimate(s, lookup(VALUES), read, CTX)[TRACK]?.[PACE_KEYS.scPace];
    const blind = e.estimate(s, lookup(VALUES), lookup(VALUES), CTX)[TRACK]?.[PACE_KEYS.scPace];
    if (!right?.value.known || !blind?.value.known) throw new Error('no estimate of scPaceFactor');
    expect(Math.abs(right.value.value - PLANTED.scPace), `${right.value.value}`).toBeLessThanOrEqual(2 * right.total + 0.002);
    expect(blind.value.value - right.value.value).toBeGreaterThan(0.002);
  });
});

describe('R83 estimators: which laps teach (fully neutralised, AI-driven, no in- or out-lap, wet included)', () => {
  it('a partly neutralised lap teaches nothing: 5 s more on every lap the SC’s (or VSC’s) end covers in part moves no value', () => {
    const end = GREEN_BEFORE + 1;
    teachesNothing(
      PACE,
      (id) => races(id, 20, { extraMs: (_c, l, run) => (run === 'partial' && l > end ? 5_000 : 0) }),
      (id) => races(id, 20),
    );
  });

  it('an in-lap and an out-lap teach nothing: the last car stops at the end of its last fully neutralised lap, 20 s more on both laps moves no value', () => {
    for (const id of PACE) {
      const kind = id === 'vscPace' ? 'VSC' : 'SC';
      const { runs } = paceRace({ ref: 'pit', rng: createRng(21), neutralisation: kind });
      const full = [...runs.entries()].filter(([k, r]) => r === 'full' && k.startsWith(`${LAST}|`)).map(([k]) => Number(k.split('|')[1]));
      const inLap = Math.max(...full);
      expect(inLap, id).toBeGreaterThan(GREEN_BEFORE);
      const pitAfter = (c: number) => (c === LAST ? inLap : undefined);
      const a = paceRace({ ref: 'pit', rng: createRng(21), neutralisation: kind, pitAfter, extraMs: (c, l) => (c === LAST && (l === inLap || l === inLap + 1) ? 20_000 : 0) }).slice;
      const b = paceRace({ ref: 'pit', rng: createRng(21), neutralisation: kind, pitAfter }).slice;
      sameValues(estimateOf(id, [a]), estimateOf(id, [b]));
    }
  });

  it('human-driven laps teach nothing (AI frames only): the last car driven by a person, 3 s more on each of its neutralised laps, moves no value', () => {
    const human = [N_CARS];
    teachesNothing(
      PACE,
      (id) => races(id, 22, { human, extraMs: (c, _l, run) => (c === LAST && run === 'full' ? 3_000 : 0) }),
      (id) => races(id, 22, { human }),
    );
  });

  it('a race whose only cars are persons teaches the four track entries nothing', () => {
    const human = Array.from({ length: N_CARS }, (_, p) => p + 1);
    for (const id of PACE) {
      const slice = paceRace({ ref: 'persons', rng: createRng(23), human, ...(id === 'vscPace' && { neutralisation: 'VSC' as const }) }).slice;
      expect(obsOf(id, slice), id).toBeUndefined();
    }
  });

  it('wet neutralised laps teach as dry ones (no wetness term acts on a neutralised lap): rain gives the same observation', () => {
    for (const id of PACE) {
      const kind = id === 'vscPace' ? 'VSC' : 'SC';
      const wet = obsOf(id, paceRace({ ref: 'wet', rng: createRng(24), neutralisation: kind, rain: true }).slice);
      const dry = obsOf(id, paceRace({ ref: 'wet', rng: createRng(24), neutralisation: kind }).slice);
      expect(wet, id).toBeDefined();
      expect(wet!.value, id).toBeCloseTo(dry!.value, 9);
      expect(wet!.sd, id).toBeCloseTo(dry!.sd, 9);
    }
  });

  it('green laps never enter: 4 s more on every green lap after the neutralisation moves no value', () => {
    teachesNothing(
      PACE,
      (id) => races(id, 25, { extraMs: (_c, l, run) => (run === 'green' && l > GREEN_BEFORE + NEUTRALISED_LAPS ? 4_000 : 0) }),
      (id) => races(id, 25),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Queue laps chain from the leader (run5 revision §2.2; user 2026-12-08, option b): a car's fully SC lap is a queue lap
// only when the gap rule holds and the car ahead's same lap is a queue lap too; the queue's leader (no car ahead) laps
// queue laps. Two cars still closing up together at the delta pace never read as queue laps.

/** The pair worlds' delta pace: 1.26 (closing 5.4 s a lap on the queue at T 90 s), so a car 60 s back never reaches its slot under the SC. */
const SLOW_CLOSE: Pace = { ...PLANTED, scDelta: 1.26 };
/** Lap-1 gaps by position (from 2): `gaps[p]`. */
const gapsOf =
  (gaps: readonly number[]) =>
  (p: number): number =>
    gaps[p]!;

/** The pair worlds' lap noise (ms sd): low, so a pair's gap drifts little over the race (it stays a pair, never reaching its slot). */
const PAIR_NOISE_MS = 60;

/**
 * A close pair closing together behind a gap to the queue: the leader, a car 5 s behind it (it reaches its slot on the
 * SC's first lap), then 60 s further back a pair 2 s apart, both closing at the delta pace throughout the SC.
 */
const pairRace = (seed: number, o: Partial<PaceRaceOptions> = {}) =>
  paceRace({ ref: `pair-${seed}`, rng: createRng(seed), cars: 4, pace: SLOW_CLOSE, noiseMs: PAIR_NOISE_MS, gapMs: gapsOf([0, 0, 5_000, 60_000, 2_000]), ...o });
/** The pair's back car (position 4, the last: no car behind it, so its laps move no other car's). */
const PAIR_BACK = carAt(4);

/** A chain of closing cars: the leader, 60 s back a car closing, then two cars each 2 s behind the car ahead. */
const chainRace = (seed: number, cars = 4) =>
  paceRace({ ref: `chain-${seed}`, rng: createRng(seed), cars, pace: SLOW_CLOSE, noiseMs: PAIR_NOISE_MS, gapMs: gapsOf([0, 0, 60_000, 2_000, 2_000]) });

/** A queue from the SC's first lap: every car behind the leader at its slot (the planted gap) from lap 1, low lap noise. */
const queueRace = (seed: number, cars: number) => paceRace({ ref: `queue-${seed}`, rng: createRng(seed), cars, noiseMs: 40, gapMs: () => PLANTED.scQueue });

describe('R83 estimators: queue laps chain from the leader (run5 revision §2.2; user 2026-12-08)', () => {
  const PAIR_SEED = 40;
  const CHAIN_SEED = 41;
  const QUEUE_SEED = 42;
  const at = (full: ReturnType<typeof fullLaps>, position: number) => full.filter((x) => x.position === position);

  it('premises: the pair’s back car passes the gap rule on most of its fully SC laps, its front car on none, neither reaches its slot, the car behind the leader queues; in the chain world the two back cars pass the gap rule, the car ahead of them never', () => {
    const pair = fullLaps(pairRace(PAIR_SEED).slice);
    expect(at(pair, 4).length).toBeGreaterThanOrEqual(7);
    expect(at(pair, 4).filter((x) => x.queue).length).toBeGreaterThanOrEqual(at(pair, 4).length - 1);
    expect(at(pair, 3).some((x) => x.queue)).toBe(false);
    for (const x of [...at(pair, 3), ...at(pair, 4)]) expect(x.gap1!, `position ${x.position} lap ${x.lap}`).toBeGreaterThan(SLOW_CLOSE.scQueue + 500);
    expect(at(pair, 2).filter((x) => x.chained).length).toBeGreaterThanOrEqual(5);
    for (const x of pair.filter((y) => y.position >= 3)) expect(x.chained, `position ${x.position} lap ${x.lap}`).toBe(false);

    const chain = fullLaps(chainRace(CHAIN_SEED).slice);
    for (const p of [3, 4]) expect(at(chain, p).filter((x) => x.queue).length, `position ${p}`).toBeGreaterThanOrEqual(5);
    expect(at(chain, 2).some((x) => x.queue)).toBe(false);
    expect(chain.filter((x) => x.chained).every((x) => x.position === 1)).toBe(true);
  });

  it('premise: in the queue world every fully SC lap of every car passes the gap rule, chained from the leader', () => {
    const full = fullLaps(queueRace(QUEUE_SEED, N_CARS).slice);
    for (let p = 1; p <= N_CARS; p++) expect(at(full, p).length, `position ${p}`).toBeGreaterThanOrEqual(7);
    for (const x of full) expect(x.chained, `position ${x.position} lap ${x.lap}`).toBe(true);
  });

  it('a close pair closing together teaches scPaceFactor and scQueueGapMs nothing: both come back unbiased with the pair present (the back car’s 2 s gap and its delta pace never enter)', () => {
    const slice = pairRace(PAIR_SEED).slice;
    const pace = obsOf('scPace', slice)!;
    expect(Math.abs(pace.value - SLOW_CLOSE.scPace), `scPace ${pace.value} ± ${pace.sd}`).toBeLessThanOrEqual(3 * pace.sd + 0.002);
    const gap = obsOf('scQueue', slice)!;
    expect(Math.abs(gap.value - SLOW_CLOSE.scQueue), `scQueue ${gap.value} ± ${gap.sd}`).toBeLessThanOrEqual(3 * gap.sd + 30);
  });

  it('the pair’s laps teach scDeltaFactor at the delta pace: it comes back unbiased; 300 ms more on each of the back car’s fully SC laps raises it and moves neither scPaceFactor nor scQueueGapMs', () => {
    const slice = pairRace(PAIR_SEED).slice;
    const delta = obsOf('scDelta', slice)!;
    expect(Math.abs(delta.value - SLOW_CLOSE.scDelta), `scDelta ${delta.value} ± ${delta.sd}`).toBeLessThanOrEqual(3 * delta.sd + 0.002);
    const slower = pairRace(PAIR_SEED, { extraMs: (c, _l, run) => (c === PAIR_BACK && run === 'full' ? 300 : 0) }).slice;
    // 300 ms on a 90 s T is 0.0033 of a factor on each of the back car's laps, about half the race's delta laps
    expect(obsOf('scDelta', slower)!.value - delta.value).toBeGreaterThan(0.0008);
    for (const id of ['scPace', 'scQueue'] as const) sameValues(estimateOf(id, [slower]), estimateOf(id, [slice]));
  });

  it('the chain: a car whose car ahead’s lap is no queue lap has none, even within the knobs; the leader’s laps are queue laps: scQueueGapMs goes unobserved, scPaceFactor is the leader’s alone, the closing cars teach scDeltaFactor', () => {
    const slice = chainRace(CHAIN_SEED).slice;
    expect(obsOf('scQueue', slice)).toBeUndefined();
    // the same seed's leader alone (its draws are the same, whatever the cars behind it)
    const alone = chainRace(CHAIN_SEED, 1).slice;
    sameValues(estimateOf('scPace', [slice]), estimateOf('scPace', [alone]));
    const delta = obsOf('scDelta', slice)!;
    expect(Math.abs(delta.value - SLOW_CLOSE.scDelta), `scDelta ${delta.value} ± ${delta.sd}`).toBeLessThanOrEqual(3 * delta.sd + 0.002);
  });

  it('a human car ahead is a link (supervisor ruling 2026-12-09): with position 2 driven by a person, the AI cars behind it still queue and teach scQueueGapMs', () => {
    const slice = paceRace({ ref: `queue-${QUEUE_SEED}`, rng: createRng(QUEUE_SEED), cars: N_CARS, noiseMs: 40, gapMs: () => PLANTED.scQueue, human: [2] }).slice;
    const gap = obsOf('scQueue', slice);
    expect(gap).toBeDefined();
    expect(Math.abs(gap!.value - PLANTED.scQueue), `scQueue ${gap!.value} ± ${gap!.sd}`).toBeLessThanOrEqual(3 * gap!.sd + 30);
    expect(obsOf('scDelta', slice)).toBeUndefined();
  });

  it('a queue of n cars behind the leader: every lap is a queue lap; scDeltaFactor goes unobserved, scQueueGapMs and scPaceFactor come back, the gap the narrower the more cars queue', () => {
    const six = queueRace(QUEUE_SEED, N_CARS).slice;
    expect(obsOf('scDelta', six)).toBeUndefined();
    const gap = obsOf('scQueue', six)!;
    expect(Math.abs(gap.value - PLANTED.scQueue), `scQueue ${gap.value} ± ${gap.sd}`).toBeLessThanOrEqual(3 * gap.sd + 30);
    const pace = obsOf('scPace', six)!;
    expect(Math.abs(pace.value - PLANTED.scPace), `scPace ${pace.value} ± ${pace.sd}`).toBeLessThanOrEqual(3 * pace.sd + 0.002);
    // the same seed with one car behind the leader: five times fewer queue gaps
    const two = obsOf('scQueue', queueRace(QUEUE_SEED, 2).slice)!;
    expect(gap.sd, `${gap.sd} against ${two.sd}`).toBeLessThan(0.8 * two.sd);
  });
});
