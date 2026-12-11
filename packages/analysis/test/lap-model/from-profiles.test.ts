// `lap-model` on the profiles (race model Plan 2 Task C1; design §1, §8; math §2.1 stored form; review B2): a car's lap
// values from the refined outputs (`<unit>-refined`, C43), per role through `profileFor` (C39), and a lap through L1's
// one formula. Fixture refined outputs (C84), shaped as F8's skeletons (`{ byProfile }`); no profile file is read.
//
// What each LapValues field reads (entry keys; math §2.1):
// - baseMs       `session-levels.base` of the track (kind 1: refined T = this session's T + W + E, so fieldLevel = 0);
// - evolution    `track-evolution.evolution` of the track, at the session's setting (R68);
// - fuelEffect   `track-evolution.fuelEffect` of the track, at the session's setting;
// - car          `car-pace.offset` of the car role's profile;
// - driver       `driver-pace.offset` of the driver role's profile (an unassigned human: `driver:defaults`, C62c);
// - difficulty   the AI driver's own full difficulty slope, `driver-pace.difficultySlope` alone; its parent and
//                declared default is δ_diff (`session-levels.difficultySlope`, entry keys §2, §3; math §5.4), which is
//                never added to it (the sum would count δ_diff twice; supervisor ruling Q3);
// - raceMode     `driver-pace.raceMode` of the driver role's profile, at the session's setting;
// - freshOffset  `tyre-pace.freshOffset` of the fitted compound's tyre profile;
// - lossCurveMs  `tyre-pace.lossCurve.<knot>` (3, 6, 9, 12, 15, 20, 30) of that profile, the pooled keys (no
//                condition: entry keys §2 holds no per-setting copy; R80);
// - lossScale    `tyre-pace.lossScale` of that profile, at the session's setting (R68, R80);
// - warmupMs     `tyre-warmup.lap1`, `.lap2` of that profile.
// `tyre-pace.lossPerPct` stays declared until Plan 3 but is never read (R80).
// A race reads `<key>#<rl>` at its own setting; a live practice or qualifying ('unknown') reads the pooled key (R68,
// supervisor ruling).
import { ActualCompound, carId, known, unknown, type Association, type EntryKey, type ProfileId, type ProfileValue, type ProfilesView, type RaceLength } from '@pitwall/domain';
import type { Dependency, EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { carState, engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { CAR_PACE_REFINED } from '../../src/car-pace/refined.ts';
import { DRIVER_PACE_REFINED } from '../../src/driver-pace/refined.ts';
import { lapTimeOnProfiles, lapValuesOf, outLapRemainderMs } from '../../src/lap-model/from-profiles.ts';
import { SESSION_LEVELS_REFINED } from '../../src/session-levels/refined.ts';
import { lapFormulaMs, lossCurveAtMs, type LapState, type LapValues, type LossCurveMs } from '../../src/shared/lap-formula/index.ts';
import type { RefinedValues } from '../../src/shared/entries/refined.ts';
import { TRACK_EVOLUTION_REFINED } from '../../src/track-evolution/refined.ts';
import { TYRE_PACE_REFINED } from '../../src/tyre-pace/refined.ts';
import { TYRE_WARMUP_REFINED } from '../../src/tyre-warmup/refined.ts';
import { modelReads } from '../../src/shared/model-values/index.ts';
import { tyreSet, withEstimatorOutputs } from '../shared/race-model/support.ts';

/** A profile value (a learned value's shape; the spreads are not read here). */
const pv = (value: number): ProfileValue => ({
  value: known(value, 0),
  total: 0,
  own: 0,
  df: 10,
  spreadKind: 'parameter',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
});

/** The car of the tests: slot 3, on a C3 (game id 18). Slot 4: a second car, on a C4 (17), its human role unassigned. */
const CAR = carId(3);
const OTHER = carId(4);
const TRACK = 'track:15';
const ASSOCIATION: Association = {
  track: TRACK,
  car: [null, null, null, 'car:5', 'car:5'],
  tyre: { 17: 'tyre:17', 18: 'tyre:18' },
  aiDriver: [null, null, null, 'driver:ai:9', 'driver:ai:12'],
  humanDriver: [null, null, null, 'driver:person:asym', null],
};

type Values = Record<ProfileId, Record<EntryKey, ProfileValue>>;
const values = (o: Record<ProfileId, Record<EntryKey, number>>): Values =>
  Object.fromEntries(Object.entries(o).map(([p, kv]) => [p, Object.fromEntries(Object.entries(kv).map(([k, v]) => [k, pv(v)]))]));

/** The loss curve's knots (wear %), in `LossCurveMs` order. */
const KNOTS = [3, 6, 9, 12, 15, 20, 30] as const;
/** Each compound's planted curve (ms at the knots): C3 S-shaped, C4 another; the values are this test's inputs. */
const C3_CURVE: LossCurveMs = [90, 180, 480, 810, 1005, 1330, 1990];
const C4_CURVE: LossCurveMs = [60, 150, 390, 690, 900, 1200, 1800];
/** A curve as its entries `tyre-pace.lossCurve.<knot>`. */
const curveKeys = (curve: LossCurveMs): Record<EntryKey, number> => Object.fromEntries(KNOTS.map((k, i) => [`tyre-pace.lossCurve.${k}`, curve[i]!]));

/**
 * The refined outputs by unit (each one's own entries, F8's `{ byProfile }`). Pooled and `#full` values differ, so a
 * test tells which one was read. T = 96 600 refined (the snapshot's learned T is 96 000: the levels are inside).
 */
const REFINED: Record<string, Values> = {
  [SESSION_LEVELS_REFINED]: values({
    [TRACK]: { 'session-levels.base': 96_600 },
    'driver:ai-population': { 'session-levels.difficultySlope': -0.0008 },
  }),
  [CAR_PACE_REFINED]: values({ 'car:5': { 'car-pace.offset': 0.005 } }),
  [DRIVER_PACE_REFINED]: values({
    'driver:ai:9': { 'driver-pace.offset': 0.0037, 'driver-pace.difficultySlope': -0.0009, 'driver-pace.raceMode': 0.03, 'driver-pace.raceMode#full': 0.036 },
    'driver:ai:12': { 'driver-pace.offset': -0.002, 'driver-pace.difficultySlope': -0.0007, 'driver-pace.raceMode': 0.028, 'driver-pace.raceMode#full': 0.031 },
    'driver:person:asym': { 'driver-pace.offset': 0.012, 'driver-pace.difficultySlope': 0, 'driver-pace.raceMode': 0.02, 'driver-pace.raceMode#full': 0.025 },
    'driver:defaults': { 'driver-pace.offset': 0.02, 'driver-pace.difficultySlope': 0, 'driver-pace.raceMode': 0.01, 'driver-pace.raceMode#full': 0.015 },
  }),
  [TYRE_PACE_REFINED]: values({
    'tyre:18': { 'tyre-pace.freshOffset': 0.001, ...curveKeys(C3_CURVE), 'tyre-pace.lossScale': 1.2, 'tyre-pace.lossScale#full': 1.3, 'tyre-pace.lossPerPct': 50, 'tyre-pace.lossPerPct#full': 45 },
    'tyre:17': { 'tyre-pace.freshOffset': -0.006, ...curveKeys(C4_CURVE), 'tyre-pace.lossScale': 1.1, 'tyre-pace.lossScale#full': 1.25, 'tyre-pace.lossPerPct': 75, 'tyre-pace.lossPerPct#full': 70 },
  }),
  [TYRE_WARMUP_REFINED]: values({
    'tyre:18': { 'tyre-warmup.lap1': -1200, 'tyre-warmup.lap2': -51 },
    'tyre:17': { 'tyre-warmup.lap1': 900, 'tyre-warmup.lap2': 300 },
  }),
  [TRACK_EVOLUTION_REFINED]: values({
    [TRACK]: { 'track-evolution.evolution': -0.00004, 'track-evolution.evolution#full': -0.00005, 'track-evolution.fuelEffect': 25, 'track-evolution.fuelEffect#full': 20 },
  }),
};

/** The run snapshot's values: the learned values without the levels (T 96 000, car 0.004, driver 0.003, …). */
const SNAPSHOT: Values = (() => {
  const merged: Values = {};
  for (const out of Object.values(REFINED)) for (const [p, kv] of Object.entries(out)) merged[p] = { ...merged[p], ...kv };
  return {
    ...merged,
    [TRACK]: { ...merged[TRACK], 'session-levels.base': pv(96_000) },
    'car:5': { 'car-pace.offset': pv(0.004) },
    'driver:ai:9': { ...merged['driver:ai:9'], 'driver-pace.offset': pv(0.003) },
  };
})();

const PROFILES: ProfilesView = { snapshot: 'snap', association: ASSOCIATION, values: SNAPSHOT };

/** The unit aggregates (`<unit>-refined`), `over` replacing a unit's. */
const aggregates = (over: Record<string, unknown> = {}): Map<string, unknown> =>
  new Map<string, unknown>([...Object.entries(REFINED).map(([id, byProfile]): [string, unknown] => [id, known<RefinedValues>({ byProfile }, 0)]), ...Object.entries(over)]);

/**
 * The refined outputs as the scheduler hands them over (`view.outputs`): the unit aggregates and every model
 * estimator's `refined:<id>` output beside them (simulator switch Task B: the wrapper reads the point values, Task A's
 * `pointValuesOf`), `over` replacing a unit's.
 */
const outputs = (over: Record<string, unknown> = {}): Map<string, unknown> => withEstimatorOutputs(aggregates(over));

/** The session's sets: soft is the C4 (17), medium the C3 (18), so the tyre roles name both (Task A's `rolesOf`). */
const SETS = known({ sets: [tyreSet('soft'), tyreSet('medium')], fittedIdx: 0 }, 0);

/** The view: a session at race-length setting `raceLength` ('unknown' = a live practice or qualifying). */
function view({
  raceLength = 'full',
  out = outputs(),
  profiles = known(PROFILES, 0),
  compound = ActualCompound.C3,
}: { raceLength?: RaceLength | 'unknown'; out?: Map<string, unknown>; profiles?: EngineView['profiles']; compound?: ActualCompound } = {}): EngineView {
  return engineView({
    cars: [carState({ id: CAR, tyres: { actualCompound: compound, sets: SETS } }), carState({ id: OTHER, tyres: { actualCompound: ActualCompound.C4, sets: SETS } })],
    session: { settings: { raceLength } },
    outputs: out,
    profiles,
  });
}

/**
 * What a unit calling these declares (C41): the session (its setting), the tyres (the fitted compound, the session's
 * sets), the profiles, the six unit aggregates, and what the point values read (`modelReads`, simulator switch Task B).
 */
const READS: readonly Dependency[] = [
  'session',
  'tyres',
  'decisions',
  ...[SESSION_LEVELS_REFINED, CAR_PACE_REFINED, DRIVER_PACE_REFINED, TYRE_PACE_REFINED, TYRE_WARMUP_REFINED, TRACK_EVOLUTION_REFINED].map((calculator) => ({ calculator })),
  ...modelReads,
];

/** The AI role of car 3 in a full-length race, by hand from `REFINED` (the `#full` keys). */
const AI_FULL: LapValues = {
  baseMs: 96_600,
  fieldLevel: 0,
  evolution: -0.00005,
  car: 0.005,
  driver: 0.0037,
  difficulty: -0.0009, // the driver's own full slope; δ_diff (-0.0008) is not added
  raceMode: 0.036,
  freshOffset: 0.001,
  lossCurveMs: C3_CURVE,
  lossScale: 1.3,
  warmupMs: [-1200, -51],
  fuelEffectMsPerKg: 20,
};

const known$ = <T>(k: { known: boolean; value?: T }): T => {
  expect(k.known, 'known').toBe(true);
  return k.value as T;
};

/** Every field within floating error. */
function expectValues(actual: LapValues, expected: LapValues): void {
  expect(Object.keys(actual).sort(), 'fields').toEqual(Object.keys(expected).sort());
  for (const key of Object.keys(expected) as (keyof LapValues)[]) {
    if (key === 'warmupMs') {
      expect(actual.warmupMs[0], 'warmupMs[0]').toBeCloseTo(expected.warmupMs[0], 9);
      expect(actual.warmupMs[1], 'warmupMs[1]').toBeCloseTo(expected.warmupMs[1], 9);
    } else if (key === 'lossCurveMs') {
      expect(actual.lossCurveMs.length, 'lossCurveMs knots').toBe(KNOTS.length);
      expected.lossCurveMs.forEach((ms, i) => expect(actual.lossCurveMs[i], `lossCurveMs at ${KNOTS[i]} %`).toBeCloseTo(ms, 9));
    } else expect(actual[key], key).toBeCloseTo(expected[key], 12);
  }
}

const RACE_LAP: LapState = { progressLaps: 12, fuelKg: 60, setAgeLaps: 7, wearPct: 18, difficulty: 85, race: true };

describe('lapValuesOf: the refined values per role', () => {
  it('reads every term from the refined outputs at the race’s own setting (the AI role)', () => {
    expectValues(known$(lapValuesOf(view(), CAR, 'ai')), AI_FULL);
  });

  it('a live practice or qualifying (setting unknown) reads the pooled keys (R68)', () => {
    const v = known$<LapValues>(lapValuesOf(view({ raceLength: 'unknown' }), CAR, 'ai'));
    expect(v.evolution).toBeCloseTo(-0.00004, 12);
    expect(v.fuelEffectMsPerKg).toBeCloseTo(25, 9);
    expect(v.raceMode).toBeCloseTo(0.03, 12);
    expect(v.lossScale).toBeCloseTo(1.2, 12);
    // the settings-free entries are the same (the curve's knots included)
    v.lossCurveMs.forEach((ms, i) => expect(ms, `${KNOTS[i]} %`).toBeCloseTo(C3_CURVE[i]!, 9));
    expect(v.baseMs).toBe(96_600);
    expect(v.car).toBeCloseTo(0.005, 12);
  });

  it('the human role reads its person’s profile; an unassigned human reads driver:defaults (C62c)', () => {
    const person = known$<LapValues>(lapValuesOf(view(), CAR, 'human'));
    expect(person.driver).toBeCloseTo(0.012, 12);
    expect(person.raceMode).toBeCloseTo(0.025, 12);
    const unassigned = known$<LapValues>(lapValuesOf(view(), OTHER, 'human'));
    expect(unassigned.driver).toBeCloseTo(0.02, 12);
    expect(unassigned.raceMode).toBeCloseTo(0.015, 12);
  });

  it('the tyre values are the fitted compound’s profile', () => {
    const other = known$<LapValues>(lapValuesOf(view(), OTHER, 'ai'));
    expect(other.freshOffset).toBeCloseTo(-0.006, 12);
    other.lossCurveMs.forEach((ms, i) => expect(ms, `${KNOTS[i]} %`).toBeCloseTo(C4_CURVE[i]!, 9));
    expect(other.lossScale).toBeCloseTo(1.25, 12);
    expect(other.warmupMs[0]).toBeCloseTo(900, 9);
    expect(other.warmupMs[1]).toBeCloseTo(300, 9);
    expect(other.driver).toBeCloseTo(-0.002, 12);
    expect(other.difficulty).toBeCloseTo(-0.0007, 12);
  });

  it('the AI difficulty coefficient is the driver’s own full slope alone, never δ_diff + it (ruling Q3)', () => {
    const own = known$<LapValues>(lapValuesOf(view(), CAR, 'ai'));
    expect(own.difficulty).toBeCloseTo(-0.0009, 12);
    expect(own.difficulty).not.toBeCloseTo(-0.0008 + -0.0009, 12);
    // δ_diff is not read for a driver that has its own: moving it leaves the coefficient as it was
    const levels = REFINED[SESSION_LEVELS_REFINED]!;
    const moved = { ...levels, 'driver:ai-population': { 'session-levels.difficultySlope': pv(-0.003) } };
    const v = known$<LapValues>(lapValuesOf(view({ out: outputs({ [SESSION_LEVELS_REFINED]: known({ byProfile: moved }, 0) }) }), CAR, 'ai'));
    expect(v.difficulty).toBeCloseTo(-0.0009, 12);
  });

  it('reads only what a caller declares (C41): the session, the tyres, the profiles, the refined outputs', () => {
    const v = view();
    expectValues(known$(lapValuesOf(guardedView(v, READS, { unit: 'lap-model' }), CAR, 'ai')), AI_FULL);
  });
});

describe('the wear values: the curve and the race-length setting’s scale (R80)', () => {
  const tyres = REFINED[TYRE_PACE_REFINED]!;
  /** The view with tyre:18's refined tyre-pace values changed by `edit`. */
  const withC3 = (edit: (values: Record<EntryKey, ProfileValue>) => Record<EntryKey, ProfileValue>, raceLength: RaceLength | 'unknown' = 'full'): EngineView =>
    view({ raceLength, out: outputs({ [TYRE_PACE_REFINED]: known({ byProfile: { ...tyres, 'tyre:18': edit({ ...tyres['tyre:18']! }) } }, 0) }) });
  const unknownValue = { ...pv(0), value: unknown('insufficientData') };

  it('reads each knot’s value of the fitted compound’s profile and the setting’s scale', () => {
    const v = known$<LapValues>(lapValuesOf(view(), CAR, 'ai'));
    expect(v.lossCurveMs.length).toBe(7);
    v.lossCurveMs.forEach((ms, i) => expect(ms, `${KNOTS[i]} %`).toBeCloseTo(C3_CURVE[i]!, 9));
    expect(v.lossScale).toBeCloseTo(1.3, 12); // #full, the pooled is 1.2
  });

  it('each knot is its own entry: moving one knot moves only that knot', () => {
    KNOTS.forEach((k, i) => {
      const v = known$<LapValues>(lapValuesOf(withC3((x) => ({ ...x, [`tyre-pace.lossCurve.${k}`]: pv(5000 + i) })), CAR, 'ai'));
      v.lossCurveMs.forEach((ms, j) => expect(ms, `moved ${k} %, at ${KNOTS[j]} %`).toBeCloseTo(j === i ? 5000 + i : C3_CURVE[j]!, 9));
    });
  });

  it('an unknown knot → unknown (C3)', () => {
    for (const k of KNOTS) {
      const v = withC3((x) => ({ ...x, [`tyre-pace.lossCurve.${k}`]: unknownValue }));
      expect(lapValuesOf(v, CAR, 'ai').known, `${k} %`).toBe(false);
      expect(lapTimeOnProfiles(v, CAR, 'ai', RACE_LAP).known, `${k} %`).toBe(false);
      // the other compound's values are its own: still known
      expect(lapValuesOf(v, OTHER, 'ai').known, `${k} % on C4`).toBe(true);
    }
  });

  it('an unknown scale at the session’s setting → unknown; the other setting’s scale unknown does not matter', () => {
    const fullUnknown = (rl: RaceLength | 'unknown'): EngineView => withC3((x) => ({ ...x, 'tyre-pace.lossScale#full': unknownValue }), rl);
    expect(lapValuesOf(fullUnknown('full'), CAR, 'ai').known).toBe(false);
    expect(lapTimeOnProfiles(fullUnknown('full'), CAR, 'ai', RACE_LAP).known).toBe(false);
    expect(known$<LapValues>(lapValuesOf(fullUnknown('unknown'), CAR, 'ai')).lossScale).toBeCloseTo(1.2, 12);
    const pooledUnknown = (rl: RaceLength | 'unknown'): EngineView => withC3((x) => ({ ...x, 'tyre-pace.lossScale': unknownValue }), rl);
    expect(lapValuesOf(pooledUnknown('unknown'), CAR, 'ai').known).toBe(false);
    expect(known$<LapValues>(lapValuesOf(pooledUnknown('full'), CAR, 'ai')).lossScale).toBeCloseTo(1.3, 12);
  });

  it('never reads tyre-pace.lossPerPct (R80: declared until Plan 3, the formula reads the curve)', () => {
    const lap = known$<number>(lapTimeOnProfiles(view(), CAR, 'ai', RACE_LAP));
    // the key removed (and its #full copy): the values and the lap as before
    const without = withC3((x) => {
      const { 'tyre-pace.lossPerPct': _pooled, 'tyre-pace.lossPerPct#full': _full, ...rest } = x;
      return rest;
    });
    expectValues(known$(lapValuesOf(without, CAR, 'ai')), AI_FULL);
    expect(known$<number>(lapTimeOnProfiles(without, CAR, 'ai', RACE_LAP))).toBeCloseTo(lap, 6);
    // the key unknown, or another value: the same
    const unknownLoss = withC3((x) => ({ ...x, 'tyre-pace.lossPerPct': unknownValue, 'tyre-pace.lossPerPct#full': unknownValue }));
    expectValues(known$(lapValuesOf(unknownLoss, CAR, 'ai')), AI_FULL);
    const moved = withC3((x) => ({ ...x, 'tyre-pace.lossPerPct': pv(190), 'tyre-pace.lossPerPct#full': pv(190) }));
    expect(known$<number>(lapTimeOnProfiles(moved, CAR, 'ai', RACE_LAP))).toBeCloseTo(lap, 6);
    // and LapValues has no loss-per-% field
    expect(Object.hasOwn(known$<LapValues>(lapValuesOf(view(), CAR, 'ai')), 'lossPerPctMs')).toBe(false);
  });
});

describe('no level term of its own (review B2)', () => {
  it('fieldLevel is 0: refined T already carries W + E', () => {
    expect(known$<LapValues>(lapValuesOf(view(), CAR, 'ai')).fieldLevel).toBe(0);
    expect(known$<LapValues>(lapValuesOf(view(), CAR, 'human')).fieldLevel).toBe(0);
  });

  it('T, the car offset and the driver offset are the refined values, never the snapshot’s learned values plus a level', () => {
    const v = known$<LapValues>(lapValuesOf(view(), CAR, 'ai'));
    expect(v.baseMs).toBe(96_600); // the snapshot holds 96 000
    expect(v.car).toBeCloseTo(0.005, 12); // the snapshot holds 0.004
    expect(v.driver).toBeCloseTo(0.0037, 12); // the snapshot holds 0.003
  });

  it('a lap on the base state is refined T · (1 + car + driver + freshOffset), nothing more', () => {
    const base: LapState = { progressLaps: 0, fuelKg: 0, setAgeLaps: 5, wearPct: 0, difficulty: null, race: false };
    const t = known$<number>(lapTimeOnProfiles(view(), CAR, 'ai', base));
    expect(t).toBeCloseTo(96_600 * (1 + 0.005 + 0.0037 + 0.001), 6);
  });
});

describe('lapTimeOnProfiles', () => {
  it('equals lapFormulaMs on the refined values', () => {
    for (const [car, role] of [[CAR, 'ai'], [CAR, 'human'], [OTHER, 'ai'], [OTHER, 'human']] as const) {
      const v = known$<LapValues>(lapValuesOf(view(), car, role));
      const s: LapState = { ...RACE_LAP, difficulty: role === 'ai' ? 85 : null };
      expect(known$<number>(lapTimeOnProfiles(view(), car, role, s)), `${car} ${role}`).toBeCloseTo(lapFormulaMs(v, s), 6);
    }
  });

  it('a hand-computed race lap of the AI role (to 1e-6 ms)', () => {
    const T = 96_600;
    const expected =
      // wear 18 %: the C3 curve between 15 % (1005) and 20 % (1330), 1005 + 3 × 65 = 1200; × the #full scale 1.3 = 1560
      T * (1 + -0.00005 * 12 + 0.005 + 0.0037 + -0.0009 * (85 - 90) + 0.036 + 0.001) + 1.3 * 1200 + 0 /* set age 7: no warm-up */ + 20 * 60;
    expect(known$<number>(lapTimeOnProfiles(view(), CAR, 'ai', RACE_LAP))).toBeCloseTo(expected, 6);
  });

  it('the wear part is the race-length setting’s scale × the fitted compound’s curve (R80)', () => {
    const atWear = (v: EngineView, car: typeof CAR, wearPct: number): number => known$<number>(lapTimeOnProfiles(v, car, 'ai', { ...RACE_LAP, wearPct }));
    for (const w of [3, 7.5, 12, 18, 30, 35]) {
      expect(atWear(view(), CAR, w) - atWear(view(), CAR, 0), `C3 full ${w} %`).toBeCloseTo(1.3 * lossCurveAtMs(C3_CURVE, w), 6);
      expect(atWear(view({ raceLength: 'unknown' }), CAR, w) - atWear(view({ raceLength: 'unknown' }), CAR, 0), `C3 pooled ${w} %`).toBeCloseTo(1.2 * lossCurveAtMs(C3_CURVE, w), 6);
      expect(atWear(view(), OTHER, w) - atWear(view(), OTHER, 0), `C4 full ${w} %`).toBeCloseTo(1.25 * lossCurveAtMs(C4_CURVE, w), 6);
    }
  });

  it('warm-up on laps 1 and 2 of a set, none after', () => {
    const at = (setAgeLaps: number): number => known$<number>(lapTimeOnProfiles(view(), CAR, 'ai', { ...RACE_LAP, setAgeLaps }));
    expect(at(0) - at(5)).toBeCloseTo(-1200, 6);
    expect(at(1) - at(5)).toBeCloseTo(-51, 6);
    expect(at(2) - at(5)).toBeCloseTo(0, 6);
  });
});

describe('outLapRemainderMs: after a stop only outside the stretch (design §8; review decisions 42)', () => {
  const NEW_SET = { freshOffset: -0.006, warmupMs: [900, 300] as const };

  it('a stretch ending on the timing line (fraction 0): the new set’s whole warm-up lap 1 and fresh offset', () => {
    expect(outLapRemainderMs({ baseMs: 96_600 }, NEW_SET, 0)).toBeCloseTo(900 + 96_600 * -0.006, 6);
  });

  it('a stretch covering the whole lap (fraction 1): no fresh offset; the lap-1 warm-up still whole (ruling Q2)', () => {
    expect(outLapRemainderMs({ baseMs: 96_600 }, NEW_SET, 1)).toBeCloseTo(900, 6);
  });

  it('the ruled split (Q2): fresh offset × (1 − f) · T, the lap-1 warm-up whole (E10 measures it after the stretch)', () => {
    for (const f of [0, 0.15, 0.3, 0.62, 1]) {
      expect(outLapRemainderMs({ baseMs: 96_600 }, NEW_SET, f), `f ${f}`).toBeCloseTo(900 + (1 - f) * 96_600 * -0.006, 6);
    }
  });

  it('reads the set’s lap-1 warm-up, never its lap-2 one', () => {
    const lap2Only = { freshOffset: 0, warmupMs: [0, 300] as const };
    expect(outLapRemainderMs({ baseMs: 96_600 }, lap2Only, 0)).toBeCloseTo(0, 6);
    expect(outLapRemainderMs({ baseMs: 96_600 }, lap2Only, 0.3)).toBeCloseTo(0, 6);
  });

  it('a stretch inside the lap leaves less than the whole out-lap part, and more than none', () => {
    const cold = { freshOffset: 0.004, warmupMs: [1500, 300] as const };
    const part = outLapRemainderMs({ baseMs: 96_600 }, cold, 0.3);
    expect(part).toBeGreaterThan(0);
    expect(part).toBeLessThan(outLapRemainderMs({ baseMs: 96_600 }, cold, 0));
  });
});

describe('unknown → unknown (C3)', () => {
  const unknownOf = (v: EngineView, car = CAR, role: 'ai' | 'human' = 'ai'): void => {
    expect(lapValuesOf(v, car, role).known).toBe(false);
    expect(lapTimeOnProfiles(v, car, role, RACE_LAP).known).toBe(false);
  };

  it('no run snapshot', () => {
    unknownOf(view({ profiles: unknown('notApplicable') }));
  });

  it('a refined output unknown', () => {
    unknownOf(view({ out: outputs({ [DRIVER_PACE_REFINED]: unknown('notApplicable') }) }));
  });

  it('a refined output missing from the view', () => {
    const agg = aggregates();
    agg.delete(TYRE_WARMUP_REFINED);
    unknownOf(view({ out: withEstimatorOutputs(agg) }));
  });

  it('a value it reads unknown', () => {
    const drivers = REFINED[DRIVER_PACE_REFINED]!;
    const byProfile = { ...drivers, 'driver:ai:9': { ...drivers['driver:ai:9'], 'driver-pace.offset': { ...pv(0), value: unknown('insufficientData') } } };
    unknownOf(view({ out: outputs({ [DRIVER_PACE_REFINED]: known({ byProfile }, 0) }) }));
  });

  it('no car profile for the slot', () => {
    unknownOf(view({ profiles: known({ ...PROFILES, association: { ...ASSOCIATION, car: [null, null, null, null, 'car:5'] } }, 0) }));
  });

  it('the fitted compound unknown', () => {
    unknownOf(view({ compound: ActualCompound.unknown }));
  });
});
