// The race model's one source of values (simulator switch Task A; math §12; R92; C3, C39, C43, C50, C51, C62c):
// `pointValuesOf` takes every value the builder reads from the per-estimator refined outputs (`refined:<id>`, `live` in
// a race, `next` in planning), at the race's setting; `modelValuesOf` reads them back over plain data; `drawnModelValues`
// lays one race's draw over them; `rolesOf` names the profile of every role. Hand-built refined outputs (planted values).
import { known, unknown, type EntryKey, type Known, type ModelRoles, type PointValues, type ProfileId, type ProfileValue, type RaceLength, type ValueRef } from '@pitwall/domain';
import { asOfNow, type Dependency, type EngineView, type ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { UndeclaredReadError } from '../../../../engine/test/support/guarded-input.ts';
import { guardedView } from '../../../../engine/test/support/scheduler.ts';
import { DRIVER_PACE_ESTIMATORS } from '../../../src/driver-pace/estimators.ts';
import { drawnModelValues, MODEL_ESTIMATORS, modelReads, modelValuesOf, pointValuesOf, rolesOf, type ModelValues } from '../../../src/shared/model-values/index.ts';
import { refinedId, type LiveOutput } from '../../../src/shared/refine/index.ts';
import { TYRE_PACE_ESTIMATORS } from '../../../src/tyre-pace/estimators.ts';
import { association, learned, openDriverSpan, refineView } from '../refine/support.ts';

/** A planted value of `live` and its `next` (the next session's). */
type Planted = Record<ProfileId, Record<EntryKey, { live: number; next: number }>>;

const PERSON: ProfileId = 'driver:person:p';

const PLANTED: Planted = {
  'track:3': { 'session-levels.base': { live: 100_000, next: 100_500 } },
  'car:0': { 'car-pace.offset': { live: 0.003, next: 0.0031 } },
  'car:1': { 'car-pace.offset': { live: -0.002, next: -0.0021 } },
  'driver:ai:5': {
    'driver-pace.offset': { live: 0.002, next: 0.0025 },
    // a per-setting entry (R68): its pooled key and its copy per race-length setting
    'driver-pace.raceMode': { live: 0.001, next: 0.0011 },
    'driver-pace.raceMode#short': { live: 0.004, next: 0.0041 },
    'driver-pace.raceMode#full': { live: 0.003, next: 0.0031 },
  },
  [PERSON]: { 'driver-pace.offset': { live: 0.005, next: 0.0052 } },
  'tyre:16': { 'tyre-pace.freshOffset': { live: -0.01, next: -0.011 } },
};

const rootOf = (key: EntryKey): EntryKey => key.split('#')[0] as EntryKey;

/** Some of the model's estimators (two units'), whose refined outputs a caller of `pointValuesOf` may name alone (C41). */
const SOME = [...DRIVER_PACE_ESTIMATORS, ...TYRE_PACE_ESTIMATORS];

/** The planted values of `which` as profile values, keeping only the keys `keep` accepts. */
const valuesOf = (which: 'live' | 'next', keep: (key: EntryKey) => boolean): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const [profile, byKey] of Object.entries(PLANTED)) {
    const own = Object.entries(byKey).filter(([key]) => keep(key));
    if (own.length > 0) out[profile] = Object.fromEntries(own.map(([key, v]) => [key, learned(v[which], Math.abs(v[which]) / 10 + 1e-6)]));
  }
  return out;
};

/** Every model estimator's refined output over the planted values of its own entries (as `refined:<id>` holds them); `broken` unknown. */
const outputsOf = (broken: (entries: readonly EntryKey[]) => boolean = () => false): Map<string, unknown> =>
  new Map(
    MODEL_ESTIMATORS.map((e) => {
      const mine = (key: EntryKey): boolean => e.entries.includes(rootOf(key));
      if (broken(e.entries)) return [refinedId(e.id), unknown('notReceived')];
      const out: LiveOutput = { live: valuesOf('live', mine), next: valuesOf('next', mine), levels: [], nextLevels: [] };
      return [refinedId(e.id), known(out, 0)];
    }),
  );

const ROLES = (raceLength: RaceLength | 'unknown'): ModelRoles => ({
  track: 'track:3',
  cars: [
    { car: 'car:0', ai: 'driver:ai:5', human: 'driver:defaults', role: 'ai' },
    { car: 'car:1', ai: null, human: PERSON, role: 'human' },
  ],
  tyres: { soft: null, medium: 'tyre:16', hard: null, inter: null, wet: null },
  raceLength,
});

const viewOf = (raceLength: RaceLength | 'unknown', outputs: Map<string, unknown> = outputsOf()): EngineView =>
  refineView({
    raceLength,
    values: valuesOf('live', () => true),
    assoc: association({ car: ['car:0', 'car:1'], aiDriver: ['driver:ai:5', null], humanDriver: [null, PERSON], tyre: { 16: 'tyre:16' } }),
    outputs,
  });

const pointsOf = (raceLength: RaceLength | 'unknown', target: 'live' | 'next' = 'live', outputs?: Map<string, unknown>): PointValues => {
  const p = pointValuesOf(asOfNow(viewOf(raceLength, outputs)), ROLES(raceLength), target);
  if (!p.known) throw new Error(`pointValuesOf unknown: ${p.reason}`);
  return p.value;
};

const num = (k: Known<number>): number => {
  if (!k.known) throw new Error(`unknown: ${k.reason}`);
  return k.value;
};

const read = (m: ModelValues, profile: ProfileId, key: EntryKey, rl: RaceLength | 'unknown'): number => num(m.read(profile, key, rl));

describe('pointValuesOf: the refined values the builder reads (simulator switch Task A; R68, R92)', () => {
  it('reads <key>#<rl> at the setting, else the pooled key', () => {
    const m = modelValuesOf(pointsOf('short'));
    expect(read(m, 'driver:ai:5', 'driver-pace.raceMode', 'short')).toBe(0.004);
    // an entry without the race-length condition: its pooled key at every setting
    expect(read(m, 'driver:ai:5', 'driver-pace.offset', 'short')).toBe(0.002);
    expect(read(m, 'track:3', 'session-levels.base', 'short')).toBe(100_000);
    const full = modelValuesOf(pointsOf('full'));
    expect(read(full, 'driver:ai:5', 'driver-pace.raceMode', 'full')).toBe(0.003);
  });

  it('at an unknown setting: the pooled key', () => {
    const m = modelValuesOf(pointsOf('unknown'));
    expect(read(m, 'driver:ai:5', 'driver-pace.raceMode', 'unknown')).toBe(0.001);
  });

  it("target 'live' reads the refined outputs' live, target 'next' their next (planning, review A5)", () => {
    const live = modelValuesOf(pointsOf('short', 'live'));
    const next = modelValuesOf(pointsOf('short', 'next'));
    expect(read(live, 'track:3', 'session-levels.base', 'short')).toBe(100_000);
    expect(read(next, 'track:3', 'session-levels.base', 'short')).toBe(100_500);
    expect(read(next, 'driver:ai:5', 'driver-pace.raceMode', 'short')).toBe(0.0041);
    expect(read(next, 'car:1', 'car-pace.offset', 'short')).toBe(-0.0021);
  });

  it('every role the roles name is read: the track, each car, each AI driver, each human role, each tyre', () => {
    const m = modelValuesOf(pointsOf('short'));
    expect(read(m, 'car:1', 'car-pace.offset', 'short')).toBe(-0.002);
    expect(read(m, PERSON, 'driver-pace.offset', 'short')).toBe(0.005);
    expect(read(m, 'tyre:16', 'tyre-pace.freshOffset', 'short')).toBe(-0.01);
  });

  it("a refined output unknown: its refs unknown, every other ref read (C3; review A8)", () => {
    const outputs = outputsOf((entries) => entries.includes('driver-pace.offset'));
    const m = modelValuesOf(pointsOf('short', 'live', outputs));
    expect(m.read('driver:ai:5', 'driver-pace.offset', 'short').known).toBe(false);
    expect(m.read(PERSON, 'driver-pace.offset', 'short').known).toBe(false);
    expect(read(m, 'track:3', 'session-levels.base', 'short')).toBe(100_000);
    expect(read(m, 'car:0', 'car-pace.offset', 'short')).toBe(0.003);
  });

  it('a ref no output holds reads unknown, never 0 (C3)', () => {
    const m = modelValuesOf(pointsOf('short'));
    expect(m.read('tyre:16', 'tyre-warmup.lap1', 'short').known).toBe(false);
    expect(m.read('driver:ai:99', 'driver-pace.offset', 'short').known).toBe(false);
  });

  it('the point values are plain: a structured clone reads the same (C50, C51)', () => {
    const points = pointsOf('short');
    const copy = structuredClone(points);
    expect(copy).toEqual(points);
    expect(read(modelValuesOf(copy), 'driver:ai:5', 'driver-pace.raceMode', 'short')).toBe(0.004);
  });

  it("with estimators: only their refined outputs are read (C41), through a guarded view declaring them and the decisions", () => {
    const reads: Dependency[] = [...SOME.map((e) => ({ calculator: refinedId(e.id) })), 'decisions'];
    const guarded = asOfNow(guardedView(viewOf('short'), reads, { unit: 'model-values' }));
    for (const target of ['live', 'next'] as const) {
      const p = pointValuesOf(guarded, ROLES('short'), target, SOME);
      expect(p.known, target).toBe(true);
    }
    // without them every model estimator's refined output is read: the guard refuses the undeclared ones
    expect(() => pointValuesOf(guarded, ROLES('short'), 'live')).toThrow(UndeclaredReadError);
  });

  it('with estimators: their keys hold the values they hold without, and no other estimator\'s key is read', () => {
    const own = new Set(SOME.flatMap((e) => e.entries));
    for (const target of ['live', 'next'] as const) {
      const all = pointsOf('short', target);
      const theirs = Object.fromEntries(Object.entries(all).filter(([ref]) => own.has(rootOf(ref.slice(ref.indexOf('|') + 1)))));
      expect(Object.keys(theirs).length, target).toBeGreaterThan(0);
      const p = pointValuesOf(asOfNow(viewOf('short')), ROLES('short'), target, SOME);
      if (!p.known) throw new Error(`pointValuesOf unknown: ${p.reason}`);
      expect(p.value, target).toEqual(theirs);
    }
  });

  it('modelReads declares every model estimator\'s refined output, the decisions, the session and the car-driver spans (C41)', () => {
    const calculators = modelReads.flatMap((r) => (typeof r === 'object' ? [r.calculator] : []));
    for (const e of MODEL_ESTIMATORS) expect(calculators).toContain(refinedId(e.id));
    expect(modelReads).toEqual(expect.arrayContaining(['decisions', 'session', 'spans:car-driver']));
  });
});

describe('drawnModelValues: one race\'s draw over the points (math §12)', () => {
  const OFFSET: ValueRef = 'driver:ai:5|driver-pace.offset';
  const RACE_MODE_SHORT: ValueRef = 'driver:ai:5|driver-pace.raceMode#short';

  it('a drawn ref replaces its point, every other reads the point', () => {
    const points = pointsOf('short');
    const m = drawnModelValues(points, [OFFSET, RACE_MODE_SHORT], Float64Array.from([0.0123, 0.0456]));
    expect(read(m, 'driver:ai:5', 'driver-pace.offset', 'short')).toBe(0.0123);
    // a per-setting entry's draw is of its `#<rl>` copy (chainedInput's refs at the race's setting)
    expect(read(m, 'driver:ai:5', 'driver-pace.raceMode', 'short')).toBe(0.0456);
    expect(read(m, 'track:3', 'session-levels.base', 'short')).toBe(100_000);
    expect(read(m, 'car:0', 'car-pace.offset', 'short')).toBe(0.003);
    expect(read(m, PERSON, 'driver-pace.offset', 'short')).toBe(0.005);
  });

  it('no drawn refs: the point values', () => {
    const points = pointsOf('short');
    const m = drawnModelValues(points, [], new Float64Array(0));
    const p = modelValuesOf(points);
    for (const [profile, key] of [
      ['driver:ai:5', 'driver-pace.offset'],
      ['driver:ai:5', 'driver-pace.raceMode'],
      ['tyre:16', 'tyre-pace.freshOffset'],
    ] as const)
      expect(read(m, profile, key, 'short')).toBe(read(p, profile, key, 'short'));
  });
});

describe('rolesOf: the profile each role names (C62c; R55)', () => {
  const assoc = association({
    car: ['car:0', 'car:1', 'car:2', null],
    aiDriver: ['driver:ai:5', null, 'driver:ai:7', null],
    humanDriver: [null, PERSON, null, null],
    tyre: { 16: 'tyre:16', 7: 'tyre:7' },
  });
  const open = [openDriverSpan(0, 'ai', 0), openDriverSpan(1, 'human', 0, 1)];
  const rolesWith = (config: EngineView['config'] = {}, raceLength: RaceLength | 'unknown' = 'full'): ModelRoles => {
    const view = refineView({ values: {}, assoc, open, raceLength });
    const r = rolesOf(asOfNow({ ...view, config }));
    if (!r.known) throw new Error(`rolesOf unknown: ${r.reason}`);
    return r.value;
  };

  it('each car slot: its car, AI driver and human role; an unassigned human names driver:defaults', () => {
    const r = rolesWith();
    expect(r.track).toBe('track:3');
    expect(r.cars[0]).toEqual({ car: 'car:0', ai: 'driver:ai:5', human: 'driver:defaults', role: 'ai' });
    expect(r.cars[1]).toEqual({ car: 'car:1', ai: null, human: PERSON, role: 'human' });
    expect(r.cars[2]).toMatchObject({ car: 'car:2', ai: 'driver:ai:7', human: 'driver:defaults' });
  });

  it('a slot without a car role is null', () => {
    expect(rolesWith().cars[3] ?? null).toBeNull();
  });

  it("a car with an open car-driver span takes its span's role; a car without one is human or AI by isHumanDriver (R55)", () => {
    expect(rolesWith({ 'forecast-field': { unknownDriverIsHuman: false } }).cars[2]?.role).toBe('ai');
    expect(rolesWith({ 'forecast-field': { unknownDriverIsHuman: true } }).cars[2]?.role).toBe('human');
    // the span wins over the rule
    expect(rolesWith({ 'forecast-field': { unknownDriverIsHuman: true } }).cars[0]?.role).toBe('ai');
  });

  it("the inter's tyre role is the association's compound 7; a compound the association names none for is null", () => {
    const r = rolesWith();
    expect(r.tyres.inter).toBe('tyre:7');
    expect(r.tyres.wet).toBeNull();
  });

  it('the setting is the as-of view\'s', () => {
    expect(rolesWith({}, 'short').raceLength).toBe('short');
    expect(rolesWith({}, 'unknown').raceLength).toBe('unknown');
  });

  it('without profiles: unknown (C3)', () => {
    const view = { ...refineView({ values: {}, assoc, open }), profiles: unknown('notApplicable') } as EngineView;
    expect(rolesOf(asOfNow(view)).known).toBe(false);
  });

  it('roles are plain (C50, C51)', () => {
    const r = rolesWith();
    expect(structuredClone(r)).toEqual(r);
  });
});
