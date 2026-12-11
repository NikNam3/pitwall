// `imperfectionFromProfiles` (race model Plan 2 C6; math §2.7; R60, R68; C3, C39, C43): a car's imperfection from the
// refined values of `imperfection` (scale, shape) and `incident-rates` (big-mistake rate and size, retirement rate),
// read through their unit aggregates `imperfection-refined` and `incident-rates-refined` for the car's driver role now
// (its open car-driver span; `profileFor`; an unassigned human reads `driver:defaults`, C62c). The rates are read at the
// live state's race-length setting (`valueAt`; 'unknown' reads the pooled key, R68).
//
// The refined outputs are fixtures (C84): M8 builds the real ones in parallel; their shape is F8's `<unit>-refined`
// skeleton (`byProfile`: per profile, per key, a `ProfileValue`). The run snapshot (`view.profiles.values`) holds other
// numbers for the same keys, so a path that reads the snapshot instead of the refined output fails (C43).
//
// Not pinned (see the report): `bigSize.sigmaLog`, which no entry declares; only that it is never negative where known.
import {
  carId,
  known,
  RACE_LENGTHS,
  unknown,
  type Association,
  type CarId,
  type CarImperfection,
  type EntryKey,
  type FrameNumber,
  type Known,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type Span,
} from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { engineView, history, lap } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { imperfectionFromProfiles } from '../../src/driver-noise/from-profiles.ts';
import { IMPERFECTION_REFINED } from '../../src/imperfection/index.ts';
import { INCIDENT_RATES_REFINED } from '../../src/incident-rates/index.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';

const CAR_DRIVER = 'car-driver';

/** One driver's refined imperfection (the model's quantities, before any setting is chosen). */
type Driver = { scale: number; shape: number; big: number; size: number; retire: number };

const AI_5: Driver = { scale: 180, shape: 1.4, big: 0.002, size: 9000, retire: 0.0015 };
const AI_6: Driver = { scale: 220, shape: 0.9, big: 0.004, size: 13000, retire: 0.003 };
const ALEX: Driver = { scale: 640, shape: 2.2, big: 0.011, size: 15500, retire: 0.006 };
const DEFAULTS: Driver = { scale: 800, shape: 1.1, big: 0.02, size: 21000, retire: 0.009 };

/** A value no correct path reads: every key a test does not mean to be read holds one of these. */
const WRONG: Driver = { scale: 2900, shape: 9.5, big: 0.049, size: 59000, retire: 0.048 };

/** Settings other than the one read hold the rates times this (R68: each setting its own value). */
const OFF_SETTING = 7;

/**
 * One profile's refined values of both units' entries: scale, shape and size are pooled only; the two rates hold their
 * pooled value and one per setting (`<key>#<rl>`); the setting `rl` (or the pooled key for 'unknown') holds `d`'s rate,
 * every other one `OFF_SETTING` × it.
 */
function valuesOf(d: Driver, rl: RaceLength | 'unknown'): { imperfection: Record<EntryKey, ProfileValue>; incidents: Record<EntryKey, ProfileValue> } {
  const incidents: Record<EntryKey, ProfileValue> = { 'incident-rates.bigMistakeSize': pv(d.size, 3000) };
  for (const [key, rate] of [['incident-rates.bigMistake', d.big], ['incident-rates.retirement', d.retire]] as const) {
    incidents[key] = pv(rl === 'unknown' ? rate : rate * OFF_SETTING, rate / 2);
    for (const s of RACE_LENGTHS) incidents[`${key}#${s}`] = pv(s === rl ? rate : rate * OFF_SETTING, rate / 2);
  }
  return {
    imperfection: { 'imperfection.scale': pv(d.scale, 60), 'imperfection.shape': pv(d.shape, 0.4) },
    incidents,
  };
}

/** The drivers the refined outputs hold: those the roles name, and AI driver 7, whom no role names now. */
const DRIVERS: Record<ProfileId, Driver> = {
  'driver:ai:5': AI_5,
  'driver:ai:6': AI_6,
  'driver:person:alex': ALEX,
  'driver:defaults': DEFAULTS,
  'driver:ai:7': WRONG,
};

type ByProfile = Record<ProfileId, Record<EntryKey, ProfileValue>>;

/** Both aggregates' `byProfile` at setting `rl`, with `over` replacing whole profiles' drivers. */
function refined(rl: RaceLength | 'unknown', over: Partial<Record<ProfileId, Driver>> = {}): { imperfection: ByProfile; incidents: ByProfile } {
  const imperfection: ByProfile = {};
  const incidents: ByProfile = {};
  for (const [id, d] of Object.entries({ ...DRIVERS, ...over })) {
    const v = valuesOf(d as Driver, rl);
    imperfection[id] = v.imperfection;
    incidents[id] = v.incidents;
  }
  return { imperfection, incidents };
}

/** The run snapshot's values: the same keys, every one `WRONG` (refined values moved by their levels; a snapshot reader fails, C43). */
function snapshotValues(): ByProfile {
  const out: ByProfile = {};
  for (const id of Object.keys(DRIVERS)) {
    const v = valuesOf(WRONG, 'unknown');
    out[id] = { ...v.imperfection, ...v.incidents };
  }
  return out;
}

/**
 * Car 0 driven by AI driver 5; car 1 by AI driver 6 until a handover at frame 500, by person `alex` since; car 2 by its
 * human, unassigned (it reads `driver:defaults`, C62c); car 3 by AI driver 7 in the association but with no car-driver
 * span open (no role now).
 */
const ASSOCIATION: Association = {
  track: 'track:3',
  car: ['car:0', 'car:1', 'car:2', 'car:3'],
  tyre: {},
  aiDriver: ['driver:ai:5', 'driver:ai:6', 'driver:ai:7', 'driver:ai:7'],
  humanDriver: [null, 'driver:person:alex', null, null],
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

const OPEN_SPANS = [driverSpan(0, 0, 'ai', 0), driverSpan(1, 1, 'human', 500), driverSpan(2, 0, 'human', 0)];

type Over = {
  raceLength?: RaceLength | 'unknown';
  /** `null`: the aggregate is not in the view. */
  imperfection?: Known<{ byProfile: ByProfile }> | null;
  incidents?: Known<{ byProfile: ByProfile }> | null;
  drivers?: Partial<Record<ProfileId, Driver>>;
  profiles?: EngineView['profiles'];
  association?: Association;
  open?: unknown[];
  laps?: LapRecord[];
};

/** A race on track 3 at the live state's `raceLength` (default 'full'). */
function viewOf(o: Over = {}): EngineView {
  const rl = o.raceLength ?? 'full';
  const r = refined(rl, o.drivers);
  const imp = o.imperfection === undefined ? known({ byProfile: r.imperfection }, 0) : o.imperfection;
  const inc = o.incidents === undefined ? known({ byProfile: r.incidents }, 0) : o.incidents;
  const outputs = new Map<string, unknown>();
  if (imp !== null) outputs.set(IMPERFECTION_REFINED, imp);
  if (inc !== null) outputs.set(INCIDENT_RATES_REFINED, inc);
  return engineView({
    session: { trackId: 3, settings: { raceLength: rl } },
    history: history({ laps: o.laps ?? [], spans: { [CAR_DRIVER]: [driverSpan(1, 0, 'ai', 0, 500) as Span] } }),
    situation: {
      weekendPhase: { kind: 'race', format: 'grandPrix' },
      byMachine: { [CAR_DRIVER]: o.open ?? OPEN_SPANS },
    } as unknown as EngineView['situation'],
    // every model estimator's `refined:<id>` output beside the aggregates, as the scheduler holds both (simulator switch Task B)
    outputs: withEstimatorOutputs(outputs),
    profiles: o.profiles ?? known({ snapshot: 'A', association: o.association ?? ASSOCIATION, values: snapshotValues() }, 0),
  });
}

const of = (v: EngineView, car: number): Known<CarImperfection> => imperfectionFromProfiles(v, carId(car) as CarId);

/** The imperfection's known value, failing the test with the reason otherwise. */
function valueOf(r: Known<CarImperfection>): CarImperfection {
  expect(r, JSON.stringify(r)).toMatchObject({ known: true });
  return (r as { value: CarImperfection }).value;
}

/** A field's known number, failing the test otherwise. */
function num(k: Known<number>, what: string): number {
  expect(k, `${what}: ${JSON.stringify(k)}`).toMatchObject({ known: true });
  return (k as { value: number }).value;
}

/** The model's quantities of an imperfection, every one of them known (`sigmaLog` is not pinned). */
function quantities(r: Known<CarImperfection>): Driver {
  const c = valueOf(r);
  return {
    scale: num(c.scale, 'scale'),
    shape: num(c.shape, 'shape'),
    big: num(c.bigRatePerLap, 'bigRatePerLap'),
    size: num(c.bigSize.medianMs, 'bigSize.medianMs'),
    retire: num(c.retireRatePerLap, 'retireRatePerLap'),
  };
}

/** Every known number of an imperfection (sigmaLog included). */
function knownNumbers(r: Known<CarImperfection>): [string, number][] {
  if (!r.known) return [];
  const c = r.value;
  const fields: [string, Known<number>][] = [
    ['scale', c.scale],
    ['shape', c.shape],
    ['bigRatePerLap', c.bigRatePerLap],
    ['bigSize.medianMs', c.bigSize.medianMs],
    ['bigSize.sigmaLog', c.bigSize.sigmaLog],
    ['retireRatePerLap', c.retireRatePerLap],
  ];
  return fields.flatMap(([name, k]) => (k.known ? [[name, k.value] as [string, number]] : []));
}

/** Whether a field is unknown: the whole imperfection, or that field alone (C3; either way nothing is made up). */
const isUnknown = (r: Known<CarImperfection>, pick: (c: CarImperfection) => Known<number>): boolean => !r.known || !pick(r.value).known;

describe('imperfectionFromProfiles: big events and retirements per driver (math §2.7; R60)', () => {
  it('an AI driver reads its own refined values: scale, shape, big-mistake rate and size, retirement rate', () => {
    expect(quantities(of(viewOf(), 0))).toEqual(AI_5);
  });

  it('two AI drivers in one session get their own rates (never one field rate)', () => {
    const v = viewOf({ open: [driverSpan(0, 0, 'ai', 0), driverSpan(1, 1, 'ai', 500), driverSpan(2, 0, 'human', 0)] });
    expect(quantities(of(v, 0))).toEqual(AI_5);
    expect(quantities(of(v, 1))).toEqual(AI_6);
  });

  it('a person reads their own profile after a handover from the AI (the role now: the open span, through profileFor, C39)', () => {
    expect(quantities(of(viewOf(), 1))).toEqual(ALEX);
  });

  it('an unassigned human reads driver defaults (C62c)', () => {
    expect(quantities(of(viewOf(), 2))).toEqual(DEFAULTS);
  });

  it('an association decision naming another AI driver moves the car to that driver’s values', () => {
    const association: Association = { ...ASSOCIATION, aiDriver: ['driver:ai:6', 'driver:ai:6', 'driver:ai:7', 'driver:ai:7'] };
    expect(quantities(of(viewOf({ association }), 0))).toEqual(AI_6);
  });
});

describe('imperfectionFromProfiles: the refined values, nothing of its own (C43)', () => {
  it('reads the refined outputs, not the run snapshot (which holds other numbers for every key)', () => {
    const q = quantities(of(viewOf(), 0));
    expect(q.scale).not.toBe(WRONG.scale);
    expect(q.retire).not.toBe(WRONG.retire);
  });

  it('adds no level of its own: the output is the refined values exactly, whatever they are', () => {
    const odd: Driver = { scale: 333, shape: 3.3, big: 0.0333, size: 33300, retire: 0.00333 };
    expect(quantities(of(viewOf({ drivers: { 'driver:ai:5': odd } }), 0))).toEqual(odd);
  });

  it('no shrink of its own (today’s 8 laps): the car’s own laps, mistakes included, leave it as it is', () => {
    const laps = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => lap({ carId: carId(0), lapNumber: n, lapTimeMs: n === 4 ? 104_000 : 90_000 + 300 * (n % 3) }));
    expect(quantities(of(viewOf({ laps }), 0))).toEqual(AI_5);
  });
});

describe('imperfectionFromProfiles: the race-length setting (R68, R72)', () => {
  it('a race at the short setting reads the rates’ `#short` values; scale, shape and size have no setting', () => {
    expect(quantities(of(viewOf({ raceLength: 'short' }), 1))).toEqual(ALEX);
  });

  it('every setting reads its own value', () => {
    for (const rl of RACE_LENGTHS) expect(quantities(of(viewOf({ raceLength: rl }), 0)), rl).toEqual(AI_5);
  });

  it('an unknown setting (a live practice or qualifying) reads the pooled rates', () => {
    expect(quantities(of(viewOf({ raceLength: 'unknown' }), 0))).toEqual(AI_5);
  });
});

describe('imperfectionFromProfiles: never negative', () => {
  it('at the entries’ lower bounds every known number is 0 or more', () => {
    const zero: Driver = { scale: 0, shape: 0.2, big: 0, size: 5000, retire: 0 };
    const r = of(viewOf({ drivers: { 'driver:ai:5': zero } }), 0);
    expect(quantities(r)).toEqual(zero);
    for (const [name, x] of knownNumbers(r)) expect(x, name).toBeGreaterThanOrEqual(0);
  });

  it('over values across the entries’ ranges, for every role, no known number is negative', () => {
    // a fixed sequence (C2: no Math.random): each driver's values spread over the declared ranges
    for (let i = 0; i < 25; i++) {
      const f = (i * 7919) % 101 / 100;
      const d: Driver = { scale: 3000 * f, shape: 0.2 + 9.8 * f, big: 0.05 * (1 - f), size: 5000 + 55000 * f, retire: 0.05 * f * f };
      const v = viewOf({ drivers: { 'driver:ai:5': d, 'driver:person:alex': d, 'driver:defaults': d } });
      for (const car of [0, 1, 2]) for (const [name, x] of knownNumbers(of(v, car))) expect(x, `${i} car ${car} ${name}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('a negative refined value (no valid output holds one) never comes out negative: unknown or 0 or more', () => {
    const bad: Driver = { scale: -120, shape: -0.5, big: -0.001, size: -4000, retire: -0.002 };
    const r = of(viewOf({ drivers: { 'driver:ai:5': bad } }), 0);
    for (const [name, x] of knownNumbers(r)) expect(x, name).toBeGreaterThanOrEqual(0);
  });
});

describe('imperfectionFromProfiles: unknown → unknown (C3)', () => {
  it('without profiles: their reason', () => {
    expect(of(viewOf({ profiles: unknown('notApplicable') }), 0)).toEqual(unknown('notApplicable'));
  });

  it('without imperfection-refined, or with it unknown: scale and shape are unknown', () => {
    for (const imperfection of [null, unknown('notApplicable')] as const) {
      const r = of(viewOf({ imperfection }), 0);
      expect(isUnknown(r, (c) => c.scale), JSON.stringify(r)).toBe(true);
      expect(isUnknown(r, (c) => c.shape), JSON.stringify(r)).toBe(true);
    }
  });

  it('without incident-rates-refined, or with it unknown: the rates and the size are unknown', () => {
    for (const incidents of [null, unknown('notApplicable')] as const) {
      const r = of(viewOf({ incidents }), 0);
      expect(isUnknown(r, (c) => c.bigRatePerLap), JSON.stringify(r)).toBe(true);
      expect(isUnknown(r, (c) => c.retireRatePerLap), JSON.stringify(r)).toBe(true);
      expect(isUnknown(r, (c) => c.bigSize.medianMs), JSON.stringify(r)).toBe(true);
    }
  });

  it('a refined value that is unknown makes its field unknown, never 0', () => {
    const r0 = refined('full');
    (r0.imperfection['driver:ai:5'] as Record<EntryKey, ProfileValue>)['imperfection.scale'] = pv(null, 0);
    (r0.incidents['driver:ai:5'] as Record<EntryKey, ProfileValue>)['incident-rates.retirement#full'] = pv(null, 0);
    const r = of(viewOf({ imperfection: known({ byProfile: r0.imperfection }, 0), incidents: known({ byProfile: r0.incidents }, 0) }), 0);
    expect(isUnknown(r, (c) => c.scale), JSON.stringify(r)).toBe(true);
    expect(isUnknown(r, (c) => c.retireRatePerLap), JSON.stringify(r)).toBe(true);
  });

  it('a driver profile the refined outputs do not hold', () => {
    const association: Association = { ...ASSOCIATION, aiDriver: ['driver:ai:99', 'driver:ai:6', 'driver:ai:7', 'driver:ai:7'] };
    const r = of(viewOf({ association }), 0);
    expect(isUnknown(r, (c) => c.scale), JSON.stringify(r)).toBe(true);
    expect(isUnknown(r, (c) => c.retireRatePerLap), JSON.stringify(r)).toBe(true);
  });

  it('a car with no open car-driver span reads the role rolesOf gives (isHumanDriver: AI by default, R55): its AI driver’s values', () => {
    expect(quantities(of(viewOf(), 3))).toEqual(WRONG);
  });

  it('an AI role the association names no profile for is unknown', () => {
    const association: Association = { ...ASSOCIATION, aiDriver: [null, 'driver:ai:6', 'driver:ai:7', 'driver:ai:7'] };
    expect(of(viewOf({ association }), 0).known).toBe(false);
  });
});
