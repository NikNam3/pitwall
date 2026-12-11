// The round and refined calculators (race model Plan 2 M8; math §3, §3.2, §10, §12; design §8, §10; R24a, R30, R35,
// R40, R43, R44, R47, R49, R57, R68, R72, R78; C31, C39, C41, C43, C62, C62a, C62c; review B1, D5, O2, P3, P4):
// `round:<id>` (the round levels from the basis), `refined:<id>` (this session's values, the next session's, the level
// draws) and the unit's `<unit>-refined`, on toy estimators over real catalogue keys.
import { describe, expect, it } from 'vitest';
import { type ChainedValue, type Known, type LevelDraw, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { asOfNow, CalculatorRegistry, type CalculatorId, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { chainCovariance } from '../../../src/shared/estimation/index.ts';
import {
  asOfFormOf,
  rateSessionValue,
  refinedCalculator,
  refinedId,
  roundCalculator,
  roundId,
  unitRefinedCalculator,
  type LiveOutput,
  type RoundOutput,
} from '../../../src/shared/refine/index.ts';
import { guardedView } from '../../../../engine/test/support/scheduler.ts';
import {
  association,
  driverSpan,
  driverValues,
  fieldValues,
  fromScratch,
  laps,
  learned,
  merged,
  num,
  openDriverSpan,
  ref,
  refineView,
  seatOf,
  stored,
  toyDriverPace,
  toyField,
  toyLevel,
  type ToyRead,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;
const any = <S>(e: Estimator<S>): AnyEstimator => e as unknown as AnyEstimator;
const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};
const T_REF = ref('track:3', 'session-levels.base');

/** Runs `round:<id>` then `refined:<id>` on `view` (with `outputs` before them), as the scheduler hands them on. */
const runBoth = (e: AnyEstimator, view: EngineView, spec: Parameters<typeof refinedCalculator>[1] = { live: ['laps'] }) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, spec), withRound);
  const outputs = new Map([...withRound.outputs, [refinedId(e.id), liveOut]]);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs };
};
const at = (values: DeepReadonly<ProfileValues>, profile: string, key: string): DeepReadonly<ProfileValue> => {
  const v = values[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in the output`);
  return v;
};

/**
 * The track's wear correction of compound 16 (kind 1, a log level, per setting) with its τs, pooled 1, short 0.9, full
 * 1.1; the kind-2 values inside its term (R45): the track's overall correction (pooled 1, short 0.95, full 1.05) and the
 * tyre's wear factor (0.64).
 */
const TC16 = 'wear-factors.trackCorrection.16';
const taus = (k: string): Record<string, ProfileValue> => ({ [`${k}.tauRound`]: learned(0.05, 0), [`${k}.tauSession`]: learned(0.08, 0) });
const TC16_TRACK: Record<string, ProfileValue> = {
  [TC16]: learned(1, 0.05),
  [`${TC16}#short`]: learned(0.9, 0.05),
  [`${TC16}#full`]: learned(1.1, 0.05),
  ...taus(TC16),
  ...taus(`${TC16}#short`),
  ...taus(`${TC16}#full`),
  'wear-factors.trackCorrection': learned(1, 0.05),
  'wear-factors.trackCorrection#short': learned(0.95, 0.05),
  'wear-factors.trackCorrection#full': learned(1.05, 0.05),
};
const TC16_VALUES: ProfileValues = {
  ...fieldValues(),
  'track:3': { ...fieldValues()['track:3'], ...TC16_TRACK },
  'tyre:16': { 'wear-factors.tyre': learned(0.64, 0.03), 'wear-factors.tyre#short': learned(0.64, 0.03), 'wear-factors.tyre#full': learned(0.64, 0.03) },
};

/** A practice whose four laps of car 0 show T + 600 ms (σ 100, so m 50; math §3). */
const PRACTICE_600 = stored({ uid: 'fp1', laps: laps(0, 4, 100_600), spans: [driverSpan(0, 'ai', 0, 300)], association: association() });

describe('the ids, reads and cadences (C39, C41; review D5)', () => {
  const E = any(toyField());
  const W = any(toyLevel({ id: 'tyre-warmup.lap-1', key: 'tyre-warmup.lap1', type: 'tyre', levelReads: ['session-levels.levels'] }));

  it("round:<id> and refined:<id>", () => {
    expect(roundId('x.y')).toBe('round:x.y');
    expect(refinedId('x.y')).toBe('refined:x.y');
  });

  it('the round calculator reads its levelReads\' round outputs and the decisions, and runs only on the basis and profiles triggers', () => {
    const r = roundCalculator(W);
    expect(r.id).toBe('round:tyre-warmup.lap-1');
    expect(r.kind).toBe('quick');
    expect(r.reads).toEqual(expect.arrayContaining([{ calculator: 'round:session-levels.levels' }, 'decisions']));
    expect(r.cadence).toEqual({ onChange: ['basis', 'profiles'] });
  });

  it("the refined calculator reads its round output, its levelReads' refined outputs, the decisions; runs on its live triggers and profiles", () => {
    const r = refinedCalculator(W, { live: ['laps', 'stints'] });
    expect(r.id).toBe('refined:tyre-warmup.lap-1');
    expect(r.reads).toEqual(expect.arrayContaining([{ calculator: 'round:tyre-warmup.lap-1' }, { calculator: 'refined:session-levels.levels' }, 'decisions']));
    expect(r.cadence).toEqual({ onChange: ['laps', 'stints', 'profiles'] });
  });

  it('warm-up\'s observation reads E\'s session value, E reads no driver level: two units register without a calculator cycle', () => {
    const D = any(toyDriverPace());
    const calcs = [roundCalculator(E), refinedCalculator(E, { live: ['laps'] }), roundCalculator(W), refinedCalculator(W, { live: ['laps'] }), roundCalculator(D), refinedCalculator(D, { live: ['laps'] })];
    expect(() => CalculatorRegistry.build(calcs)).not.toThrow();
    const eReads = refinedCalculator(E, { live: ['laps'] }).reads.flatMap((d) => (typeof d === 'object' ? [d.calculator] : []));
    expect(eReads.filter((c) => c.startsWith('refined:'))).toEqual([]);
  });
});

describe('the round level from the basis (math §3; R25)', () => {
  it('one basis session at +600 ms with m 50, τ_W 210, τ_S 440 and ν 1000 shifts the round level by +110 ms, spread 190 ms (±1 ms)', () => {
    const { round } = runBoth(any(toyField()), refineView({ values: fieldValues(), basis: [PRACTICE_600] }));
    const r = at(round.round, 'track:3', 'session-levels.base');
    expect(Math.abs(num(r) - 100_110.2)).toBeLessThan(1);
    expect(Math.abs(r.total - 189.7)).toBeLessThan(1);
    expect(round.observations[T_REF]?.length).toBe(1);
  });

  it("the ν is the snapshot's (recorded with the values, R25a): with ν 4 a basis session 6 τ off moves the round level less than with ν 1000", () => {
    const far = stored({ uid: 'fp1', laps: laps(0, 4, 100_000 + 6 * 488), spans: [driverSpan(0, 'ai', 0, 300)], association: association() });
    const heavy = runBoth(any(toyField()), refineView({ values: fieldValues({ nu: 4 }), basis: [far] })).round;
    const light = runBoth(any(toyField()), refineView({ values: fieldValues(), basis: [far] })).round;
    expect(num(at(heavy.round, 'track:3', 'session-levels.base'))).toBeLessThan(num(at(light.round, 'track:3', 'session-levels.base')));
  });

  it('a basis session in the value\'s provenance enters only as history (design §8, Review focus 1)', () => {
    const values = fieldValues({ sessions: [{ sessionUid: 'fp1', weekendId: 'w1' }] });
    const { round } = runBoth(any(toyField()), refineView({ values, basis: [PRACTICE_600] }));
    expect(round.observations[T_REF] ?? []).toEqual([]);
    const r = at(round.round, 'track:3', 'session-levels.base');
    expect(num(r)).toBeCloseTo(100_000, 6);
    expect(r.total).toBeCloseTo(210, 6);
  });
});

describe('what moves (R24a, R30, R57, R68; design §10)', () => {
  it('a kind-2 value (car-pace.offset) and a population value pass through unchanged', () => {
    const values = merged(fieldValues(), driverValues(['driver:ai:5', 'driver:ai:6'], ['car:0', 'car:1']));
    const view = refineView({ laps: laps(0, 5, 0.01), open: [openDriverSpan(0, 'ai', 0)], values, basis: [stored({ uid: 'fp1', laps: laps(0, 4, 0.02), spans: [driverSpan(0, 'ai', 0, 300)], association: association() })] });
    const car = runBoth(any(toyLevel({ id: 'car-pace.offset', key: 'car-pace.offset', type: 'car', sigma: 0.001 })), view);
    expect(at(car.live.live, 'car:0', 'car-pace.offset')).toEqual(values['car:0']!['car-pace.offset']);
    const field = runBoth(any(toyField()), refineView({ laps: laps(0, 5, 100_400), values: fieldValues(), basis: [PRACTICE_600] }));
    expect(at(field.live.live, 'track:population', 'session-levels.base.tauRound')).toEqual(fieldValues()['track:population']!['session-levels.base.tauRound']);
    expect(at(field.live.live, 'track:population', 'session-levels.base')).toEqual(fieldValues()['track:population']!['session-levels.base']);
    expect(at(field.live.live, 'driver:ai-population', 'session-levels.difficultySlope')).toEqual(fieldValues()['driver:ai-population']!['session-levels.difficultySlope']);
    expect(num(at(field.live.live, 'track:3', 'session-levels.base'))).toBeGreaterThan(100_100);
  });

  it('a deferred value (every value of tyre:7, trackCorrection.8) never moves, whatever the basis and live data (R57)', () => {
    const warm = { 'tyre-warmup.lap1': learned(500, 200), 'tyre-warmup.lap1.tauRound': learned(100, 0), 'tyre-warmup.lap1.tauSession': learned(150, 0) };
    const values: ProfileValues = { ...fieldValues(), 'tyre:16': warm, 'tyre:7': warm, 'tyre:population': warm };
    const lapsOf = (ms16: number, ms7: number) => [...laps(0, 4, ms16, 10, 'C3'), ...laps(1, 4, ms7, 10, 'inter')];
    const view = refineView({ laps: lapsOf(900, 1500), values, basis: [stored({ uid: 'fp1', laps: lapsOf(950, 1600), association: association() })] });
    const w = runBoth(any(toyLevel({ id: 'tyre-warmup.lap-1', key: 'tyre-warmup.lap1', type: 'tyre' })), view);
    expect(at(w.live.live, 'tyre:7', 'tyre-warmup.lap1')).toEqual(warm['tyre-warmup.lap1']);
    expect(at(w.round.round, 'tyre:7', 'tyre-warmup.lap1')).toEqual(warm['tyre-warmup.lap1']);
    expect(num(at(w.live.live, 'tyre:16', 'tyre-warmup.lap1'))).toBeGreaterThan(600);

    const tc8 = { 'wear-factors.trackCorrection.8': learned(1, 0.2), 'wear-factors.trackCorrection.8.tauRound': learned(0.05, 0), 'wear-factors.trackCorrection.8.tauSession': learned(0.08, 0), 'wear-factors.trackCorrection': learned(1, 0.05) };
    const v8 = refineView({ laps: laps(0, 4, 1.5), values: { ...fieldValues(), 'track:3': { ...fieldValues()['track:3'], ...tc8 } }, basis: [stored({ uid: 'fp1', laps: laps(0, 4, 1.6), association: association() })] });
    const t8 = runBoth(any(toyLevel({ id: 'wear-factors.track-correction-8', key: 'wear-factors.trackCorrection.8', type: 'track', sigma: 0.01 })), v8);
    expect(at(t8.live.live, 'track:3', 'wear-factors.trackCorrection.8')).toEqual(tc8['wear-factors.trackCorrection.8']);
  });

  it('a short race refines its short-setting value, a full race its full-setting value; an unknown setting reads the pooled (R68)', () => {
    const K = TC16;
    const track = TC16_TRACK;
    const values = TC16_VALUES;
    const run = (raceLength: 'short' | 'full' | 'unknown') =>
      runBoth(any(toyLevel({ id: 'wear-factors.track-correction-16', key: K, type: 'track', sigma: 0.01 })), refineView({ laps: laps(0, 5, 1.3), raceLength, values })).live.live;
    const short = run('short');
    expect(num(at(short, 'track:3', `${K}#short`))).toBeGreaterThan(0.95);
    expect(at(short, 'track:3', `${K}#full`)).toEqual(track[`${K}#full`]);
    expect(at(short, 'track:3', K)).toEqual(track[K]);
    const full = run('full');
    expect(num(at(full, 'track:3', `${K}#full`))).toBeGreaterThan(1.15);
    expect(at(full, 'track:3', `${K}#short`)).toEqual(track[`${K}#short`]);
    const pooled = run('unknown');
    expect(num(at(pooled, 'track:3', K))).toBeGreaterThan(1.05);
    expect(at(pooled, 'track:3', `${K}#short`)).toEqual(track[`${K}#short`]);
    expect(at(pooled, 'track:3', `${K}#full`)).toEqual(track[`${K}#full`]);
  });

  it("every learned value a session reads is its setting's (R68): the observation's read gives `<key>#<rl>`", () => {
    const seen: ToyRead[] = [];
    // the track's overall wear correction (kind 2, inside trackCorrection.16's term): pooled 1, short 0.95
    const toy = toyLevel({ id: 'wear-factors.track-correction-16', key: TC16, type: 'track', sigma: 0.01, minus: [{ key: 'wear-factors.trackCorrection', of: (_p, s) => s.track }], seen });
    runBoth(any(toy), refineView({ laps: laps(0, 3, 1.3), raceLength: 'short', values: TC16_VALUES }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.value === 0.95)).toBe(true);
  });
});

describe('basis frames by seat and profile (R47; contract change 8)', () => {
  const D_VALUES = merged(fieldValues(), driverValues(['driver:ai:5', 'driver:ai:6', 'driver:person:sam'], ['car:0', 'car:1']));
  const NOW = association({ humanDriver: [null, 'driver:person:sam'] });
  /** Seat {1, 11} (slot 1): another AI driver (9) frames [0, 100), sam [100, 300); seat {0, 10}: AI 5. */
  const DAY = stored({
    uid: 'fp1',
    laps: [...laps(0, 4, 0.001, 10), ...laps(1, 4, 0.009, 20), ...laps(1, 4, 0.012, 150)],
    spans: [driverSpan(0, 'ai', 0, 300), driverSpan(1, 'ai', 0, 100, 1), driverSpan(1, 'human', 100, 300, 2)],
    association: association({ aiDriver: ['driver:ai:5', 'driver:ai:9'], humanDriver: [null, 'driver:person:sam'] }),
  });

  it("another driver's practice day on this seat never enters this role's round level; an AI-then-human seat splits", () => {
    const { round } = runBoth(any(toyDriverPace()), refineView({ kind: 'qualifying', assoc: NOW, values: D_VALUES, basis: [DAY] }));
    expect(round.observations[ref('driver:ai:6', 'driver-pace.offset')] ?? []).toEqual([]);
    expect(at(round.round, 'driver:ai:6', 'driver-pace.offset').value).toEqual(D_VALUES['driver:ai:6']!['driver-pace.offset']!.value);
    const sam = round.observations[ref('driver:person:sam', 'driver-pace.offset')] ?? [];
    expect(sam.map((o) => (o.obs.kind === 'normal' ? o.obs.value : Number.NaN))).toEqual([0.012]);
    const ai5 = round.observations[ref('driver:ai:5', 'driver-pace.offset')] ?? [];
    expect(ai5.map((o) => (o.obs.kind === 'normal' ? o.obs.value : Number.NaN))).toEqual([0.001]);
    expect(Object.keys(round.observations).some((k) => k.startsWith('driver:ai:9|'))).toBe(false);
  });

  it("a driver's day on another seat is not this seat's", () => {
    const elsewhere = stored({ uid: 'fp2', laps: laps(0, 4, 0.02, 10), spans: [driverSpan(0, 'ai', 0, 300)], association: association({ aiDriver: ['driver:ai:6'] }) });
    const { round } = runBoth(any(toyDriverPace()), refineView({ kind: 'qualifying', assoc: NOW, values: D_VALUES, basis: [elsewhere] }));
    expect(round.observations[ref('driver:ai:6', 'driver-pace.offset')] ?? []).toEqual([]);
  });

  it('a live car whose seat (team + race number) is in no basis session takes no basis frames, even when a slot of the same index exists (C62, R47)', () => {
    // slot 1 now carries seat {9, 99}: DAY's slot 1 is seat {1, 11}, where the association also names sam for the human frames
    const moved = refineView({ kind: 'qualifying', assoc: NOW, values: D_VALUES, basis: [DAY], seats: [seatOf(0), { teamId: 9, raceNumber: 99 }] });
    const { round } = runBoth(any(toyDriverPace()), moved);
    expect(round.observations[ref('driver:person:sam', 'driver-pace.offset')] ?? []).toEqual([]);
    expect(at(round.round, 'driver:person:sam', 'driver-pace.offset').value).toEqual(D_VALUES['driver:person:sam']!['driver-pace.offset']!.value);
    // the seat that still matches (slot 0, {0, 10}) keeps its frames
    expect((round.observations[ref('driver:ai:5', 'driver-pace.offset')] ?? []).length).toBe(1);
  });

  it('a slot Participants never named reads the same seat live and as of: none, so it takes no basis frames (C62; one seat source, fixed.carKeys)', () => {
    // slot 1's identity still matches DAY's seat {1, 11}, but no Participants packet named it
    const view = refineView({ kind: 'qualifying', assoc: NOW, values: D_VALUES, basis: [DAY], unnamed: [1] });
    const calc = roundCalculator(any(toyDriverPace()));
    const form = asOfFormOf(calc);
    if (form === undefined) throw new Error('the round calculator has no as-of form');
    const live = value<RoundOutput>(calc.compute(view));
    const asOf = value<RoundOutput>(form(asOfNow(view)) as Known<DeepReadonly<RoundOutput>>);
    expect(live.observations).toEqual(asOf.observations);
    expect(live.observations[ref('driver:person:sam', 'driver-pace.offset')] ?? []).toEqual([]);
    // the named slot keeps its frames
    expect((live.observations[ref('driver:ai:5', 'driver-pace.offset')] ?? []).length).toBe(1);
  });

  it("a basis session's car whose driver no role names leaves the reference (R49): its learned values are not in the view, never read around", () => {
    const seen: ToyRead[] = [];
    const toy = toyField({ seen, minus: [{ key: 'driver-pace.offset', of: () => 'driver:ai:9' }] });
    runBoth(any(toy), refineView({ kind: 'qualifying', assoc: NOW, values: D_VALUES, basis: [DAY] }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.value === undefined)).toBe(true);
  });
});

describe('this session (R35, R44, R45; Review focus 2)', () => {
  const D_VALUES = merged(fieldValues(), driverValues(['driver:ai:5', 'driver:ai:6', 'driver:person:sam'], ['car:0', 'car:1']));
  const NOW = association({ humanDriver: [null, 'driver:person:sam'] });

  it('a handover splits the live slice by role; the human laps move no AI value', () => {
    const aiLaps = laps(1, 3, 0.003, 10);
    const humanLaps = laps(1, 3, 0.01, 60).map((l, i) => ({ ...l, lapNumber: 4 + i }));
    const spans = [driverSpan(1, 'ai', 0, 50)];
    const open = [openDriverSpan(1, 'human', 50, 1)];
    const both = runBoth(any(toyDriverPace()), refineView({ kind: 'qualifying', laps: [...aiLaps, ...humanLaps], spans, open, assoc: NOW, values: D_VALUES })).live.live;
    const aiOnly = runBoth(any(toyDriverPace()), refineView({ kind: 'qualifying', laps: aiLaps, spans, open, assoc: NOW, values: D_VALUES })).live.live;
    expect(at(both, 'driver:ai:6', 'driver-pace.offset')).toEqual(at(aiOnly, 'driver:ai:6', 'driver-pace.offset'));
    expect(num(at(both, 'driver:person:sam', 'driver-pace.offset'))).toBeGreaterThan(0.005);
  });

  it("race mode's spread enters the start in a race only; next is always built as a race (R45; review P4)", () => {
    const view = (kind: 'qualifying' | 'race') => refineView({ kind, assoc: NOW, values: D_VALUES });
    const quali = runBoth(any(toyDriverPace()), view('qualifying')).live;
    const race = runBoth(any(toyDriverPace()), view('race')).live;
    expect(at(race.live, 'driver:ai:5', 'driver-pace.offset').total).toBeGreaterThan(at(quali.live, 'driver:ai:5', 'driver-pace.offset').total);
    expect(at(quali.next, 'driver:ai:5', 'driver-pace.offset').total).toBeGreaterThan(at(quali.live, 'driver:ai:5', 'driver-pace.offset').total);
    expect(at(quali.next, 'driver:ai:5', 'driver-pace.offset').total).toBeCloseTo(at(race.next, 'driver:ai:5', 'driver-pace.offset').total, 12);
  });

  it('planning: with T\'s spread 0 and ν 1000, a qualifying at +600 ± 50 moves next\'s field level by ≈ +110, spread ≈ 479 (math §3; review O2)', () => {
    const { live } = runBoth(any(toyField()), refineView({ kind: 'qualifying', laps: laps(0, 4, 100_600), values: fieldValues() }));
    const next = at(live.next, 'track:3', 'session-levels.base');
    expect(Math.abs(num(next) - 100_110.2)).toBeLessThan(1);
    expect(Math.abs(next.total - 479.2)).toBeLessThan(1);
    expect(live.nextLevels.find((l) => l.ref === T_REF)?.target).toBe('new');
  });

  it('a person on defaults 1 % off among 19 AI cars: every AI car\'s forecast (its learned value + E + its level) stays within 0.01 % of its truth, and the person\'s own error lands in their level', () => {
    const T = 100_000;
    const cars = Array.from({ length: 20 }, (_, c) => c);
    const person = 19;
    const truth = (c: number) => (c === person ? 0 : 0.0005 * (c - 9));
    const learnedOf = (c: number) => (c === person ? 0.01 : truth(c));
    const drivers = cars.map((c) => (c === person ? 'driver:person:new' : `driver:ai:${c}`));
    const assoc = { track: 'track:3', car: cars.map((c) => `car:${c}`), tyre: { 16: 'tyre:16' }, aiDriver: cars.map((c) => (c === person ? null : `driver:ai:${c}`)), humanDriver: cars.map((c) => (c === person ? 'driver:person:new' : null)) };
    const values = merged(fieldValues(), driverValues(drivers, assoc.car, (d) => ({ value: learnedOf(drivers.indexOf(d)), total: 0.0005 })));
    const lapsAll = cars.flatMap((c) => laps(c, 10, T * (1 + truth(c)), 10));
    const spans = cars.map((c) => openDriverSpan(c, c === person ? 'human' : 'ai', 0, c));
    const view = refineView({ kind: 'practice', laps: lapsAll, open: spans, assoc, values });
    const fieldOut = runBoth(any(fullResidualField(learnedOf, T)), view).live.live;
    const driverOut = runBoth(any(fieldRelativeDriver(learnedOf, T)), view).live.live;
    const e = num(at(fieldOut, 'track:3', 'session-levels.base'));
    for (const c of cars.filter((x) => x !== person)) {
      const forecast = e + T * num(at(driverOut, `driver:ai:${c}`, 'driver-pace.offset'));
      expect(Math.abs(forecast - T * (1 + truth(c)))).toBeLessThan(1e-4 * T);
    }
    const own = num(at(driverOut, 'driver:person:new', 'driver-pace.offset')) - learnedOf(person);
    expect(own).toBeLessThan(-0.008);
  });

  it('a count entry\'s session value follows rateSessionValue (R43)', () => {
    const rate = learned(0.01, 0.003);
    const taus = { 'race-hazard.sc.tauRound': learned(0.3, 0), 'race-hazard.sc.tauSession': learned(0.5, 0) };
    const values: ProfileValues = { ...fieldValues(), 'track:3': { ...fieldValues()['track:3'], 'race-hazard.sc': rate, ...taus } };
    const out = runBoth(any(countsToy()), refineView({ laps: [...laps(0, 1, 25, 10), ...laps(0, 1, 25, 11)], values })).live;
    const R = ref('track:3', 'race-hazard.sc');
    const draw = out.levels.find((l) => l.ref === R);
    expect(draw?.rate).toBe(true);
    const target = draw?.target ?? 'live';
    const expected = rateSessionValue(rate, rate.total ** 2, { tauRound: 0.3, tauSession: 0.5, nu: 1000 }, [{ session: target, obs: { kind: 'counts', events: 2, exposure: 50, sensitivities: {} } }], target);
    const got = at(out.live, 'track:3', 'race-hazard.sc');
    expect(num(got)).toBeCloseTo(num(expected), 9);
    expect(got.total).toBeCloseTo(expected.total, 9);
  });
});

describe('the chain: warm-up on E (R40, R44; math §8.1, §12)', () => {
  const W_VALUES: ProfileValues = {
    ...fieldValues({ tTotal: 100 }),
    'tyre:16': { 'tyre-warmup.lap1': learned(800, 300, { own: 250, sensitivities: { [T_REF]: 0.002 } }), 'tyre-warmup.lap1.tauRound': learned(100, 0), 'tyre-warmup.lap1.tauSession': learned(150, 0) },
    'tyre:population': { 'tyre-warmup.lap1': learned(800, 400) },
  };
  const VIEW = refineView({ laps: laps(0, 6, 100_900), values: W_VALUES, basis: [PRACTICE_600] });
  const warm = (seen?: ToyRead[]) => any(toyLevel({ id: 'tyre-warmup.lap-1', key: 'tyre-warmup.lap1', type: 'tyre', levelReads: ['session-levels.levels'], minus: [{ key: 'session-levels.base', of: (_p, s) => s.track }], ...(seen && { seen }) }));

  it("warm-up's observation reads E's session value (live: refined:E's, basis session b: round:E's θ_b)", () => {
    const e = runBoth(any(toyField()), VIEW);
    const seen: ToyRead[] = [];
    runBoth(warm(seen), { ...VIEW, outputs: e.outputs });
    const eLive = num(at(e.live.live, 'track:3', 'session-levels.base'));
    const eB = Object.values(e.round.bySession).map((b) => num(at(b, 'track:3', 'session-levels.base')));
    const read = seen.filter((s) => s.profile === 'track:3' && s.key === 'session-levels.base').map((s) => s.value);
    expect(read).toEqual(expect.arrayContaining([eLive, ...eB]));
    expect(read).not.toContain(100_000);
  });

  it("θ_live's total equals chainCovariance's diagonal; own is conditional on the reads", () => {
    const e = runBoth(any(toyField()), VIEW);
    const w = runBoth(warm(), { ...VIEW, outputs: e.outputs });
    const W_REF = ref('tyre:16', 'tyre-warmup.lap1');
    const chained: ChainedValue[] = [T_REF, W_REF].map((r) => {
      const [profile, key] = r.split('|') as [string, string];
      const v = W_VALUES[profile]![key]!;
      return { ref: r, value: num(v), own: v.own, df: v.df, sensitivities: v.sensitivities };
    });
    const levels = new Map<ValueRef, LevelDraw>();
    for (const l of [...e.live.levels, ...w.live.levels]) if (!levels.has(l.ref)) levels.set(l.ref, l as LevelDraw);
    const diag = chainCovariance(chained, [...levels.values()], [W_REF])[0]![0]!;
    const got = at(w.live.live, 'tyre:16', 'tyre-warmup.lap1');
    expect(Math.abs(got.total ** 2 / diag - 1)).toBeLessThan(1e-6);
    expect(got.own).toBeGreaterThan(0);
    expect(got.own).toBeLessThan(got.total);
  });
});

describe('liveFrom, the unit calculator, rewinds (C31, C41, C43)', () => {
  it("liveFrom's unit is a declared read: the guarded view does not throw, and the live statistic is the unit's", () => {
    const E = any(toyField());
    const spec = { live: ['laps'] as const, liveFrom: { unit: 'mistakes' as CalculatorId, statistic: (o: unknown) => o } };
    const calc = refinedCalculator(E, { live: [...spec.live], liveFrom: spec.liveFrom });
    expect(calc.reads).toEqual(expect.arrayContaining([{ calculator: 'mistakes' }]));
    const view = refineView({ laps: laps(0, 4, 100_000), values: fieldValues() });
    const roundOut = roundCalculator(E).compute(view);
    const planted = { 'track:3': { n: 4, sum: 4 * 100_600 } };
    const outputs = new Map<string, unknown>([[roundId(E.id), roundOut], ['mistakes', planted]]);
    const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
    const out = value<LiveOutput>(fromScratch(calc, guarded));
    expect(num(at(out.live, 'track:3', 'session-levels.base'))).toBeGreaterThan(100_300);
  });

  it('a refined calculator without liveFrom runs on a guarded view built from its own reads (C41)', () => {
    // a toy whose measure reads the slice's laps and pit stops: the spec declares both lists, the calculator the rest
    const base = toyField();
    let pitStopsSeen = -1;
    const E = any({
      ...base,
      measure: (slice: Parameters<typeof base.measure>[0], ctx: Parameters<typeof base.measure>[1]) => {
        pitStopsSeen = slice.projection.pitStops.length;
        return base.measure(slice, ctx);
      },
    });
    const calc = refinedCalculator(E, { live: ['laps', 'pitStops'] });
    const view = refineView({ laps: laps(0, 4, 100_600), open: [openDriverSpan(0, 'ai', 0)], values: fieldValues() });
    const roundOut = roundCalculator(E).compute(view);
    const guarded = guardedView({ ...view, outputs: new Map([[roundId(E.id), roundOut]]) }, calc.reads, { unit: calc.id });
    const out = value<LiveOutput>(fromScratch(calc, guarded));
    expect(pitStopsSeen).toBe(0);
    expect(num(at(out.live, 'track:3', 'session-levels.base'))).toBeGreaterThan(100_300);
  });

  it("the unit's <unit>-refined is the union of its estimators' live values", () => {
    const E = any(toyField());
    const D = any(toyDriverPace());
    const values = merged(fieldValues(), driverValues(['driver:ai:5', 'driver:ai:6'], ['car:0', 'car:1']));
    const view = refineView({ kind: 'qualifying', laps: laps(0, 4, 100_200), open: [openDriverSpan(0, 'ai', 0)], values });
    const e = runBoth(E, view);
    const d = runBoth(D, { ...view, outputs: e.outputs });
    const unit = unitRefinedCalculator('toy-refined', [E, D]);
    expect(unit.reads).toEqual(expect.arrayContaining([{ calculator: refinedId(E.id) }, { calculator: refinedId(D.id) }]));
    const out = value<{ byProfile: Record<string, Record<string, ProfileValue>> }>(unit.compute({ ...view, outputs: d.outputs }) as Known<DeepReadonly<{ byProfile: Record<string, Record<string, ProfileValue>> }>>);
    expect(out.byProfile['track:3']?.['session-levels.base']).toEqual(at(e.live.live, 'track:3', 'session-levels.base'));
    expect(out.byProfile['driver:ai:5']?.['driver-pace.offset']).toEqual(at(d.live.live, 'driver:ai:5', 'driver-pace.offset'));
  });

  it('refined = from scratch after a rewind', () => {
    const E = any(toyField());
    const all = [...laps(0, 6, 100_300), ...laps(1, 6, 100_500)];
    const kept = all.filter((l) => l.lapNumber <= 3);
    const rewound = refineView({ laps: kept, values: fieldValues(), basis: [PRACTICE_600], delta: { before: { laps: all.length }, after: { laps: kept.length }, rewound: { frameId: 12, at: 12_000 } } as EngineView['delta'] });
    const fresh = refineView({ laps: kept, values: fieldValues(), basis: [PRACTICE_600] });
    expect(runBoth(E, rewound).live).toEqual(runBoth(E, fresh).live);
  });

  it('no profiles: the calculators pass the unknown through (C3)', () => {
    const E = any(toyField());
    const view = { ...refineView({ values: fieldValues() }), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(roundCalculator(E).compute(view).known).toBe(false);
    expect(fromScratch(refinedCalculator(E, { live: ['laps'] }), view).known).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Toys of the full-residual field reference (R44, R46): E from every car's laps as their full residuals; each driver
// role against the other cars' full residuals (leave-one-out), in % of lap.

type Laps = Readonly<Record<string, { n: number; sum: number }>>;
const carLaps = (slice: Parameters<AnyEstimator['measure']>[0]): Record<string, { n: number; sum: number }> => {
  const out: Record<string, { n: number; sum: number }> = {};
  for (const l of slice.projection.laps) {
    const k = String(l.carId);
    out[k] = { n: (out[k]?.n ?? 0) + 1, sum: (out[k]?.sum ?? 0) + l.lapTimeMs };
  }
  return out;
};
const base = (id: string, key: string): Omit<Estimator<Laps>, 'measure' | 'observe'> => ({
  id,
  unit: 'toy',
  entries: [key],
  isolatedBy: 'the toy field',
  reads: [],
  kind: 'quick',
  version: 1,
  parents: {},
  empty: {},
  combine: (a, b) => ({ ...a, ...b }),
  subtract: (a) => a,
  discount: (s) => s,
  estimate: () => ({}),
  fromValue: () => ({}),
});
const residuals = (s: Laps, learnedOf: (c: number) => number, T: number) => Object.entries(s).map(([c, { n, sum }]) => ({ car: Number(c), n, r: sum / n - T * (1 + learnedOf(Number(c))) }));

/** E: T plus the mean of every car's full residual (σ 300 ms per lap). */
const fullResidualField = (learnedOf: (c: number) => number, T: number): Estimator<Laps> => ({
  ...base('session-levels.levels', 'session-levels.base'),
  measure: (slice) => carLaps(slice),
  observe: (s) => {
    const rs = residuals(s, learnedOf, T);
    const n = rs.reduce((a, x) => a + x.n, 0);
    const mean = rs.reduce((a, x) => a + x.n * x.r, 0) / n;
    return { values: { [T_REF]: { kind: 'normal', value: T + mean, variance: 300 ** 2 / n, df: n - 1, sensitivities: {} } }, blocks: [] };
  },
});

/** A driver role: its learned value plus its residual against the other cars' mean full residual, in % of lap. */
const fieldRelativeDriver = (learnedOf: (c: number) => number, T: number): Estimator<Laps> => ({
  ...base('driver-pace.offset', 'driver-pace.offset'),
  measure: (slice) => carLaps(slice),
  observe: (s) => {
    const rs = residuals(s, learnedOf, T);
    const values: Record<ValueRef, { kind: 'normal'; value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> }> = {};
    for (const x of rs) {
      const others = rs.filter((o) => o.car !== x.car);
      const ref_ = others.reduce((a, o) => a + o.n * o.r, 0) / others.reduce((a, o) => a + o.n, 0);
      const profile = x.car === 19 ? 'driver:person:new' : `driver:ai:${x.car}`;
      values[ref(profile, 'driver-pace.offset')] = { kind: 'normal', value: learnedOf(x.car) + (x.r - ref_) / T, variance: (300 / T) ** 2 / x.n, df: x.n - 1, sensitivities: {} };
    }
    return { values, blocks: [] };
  },
});

/** A count toy of `race-hazard.sc` on the track: events = the laps, exposure = their times (each lap carries its exposure). */
const countsToy = (): Estimator<Laps> => ({
  ...base('race-hazard.sc', 'race-hazard.sc'),
  measure: (slice) => ({ all: { n: slice.projection.laps.length, sum: slice.projection.laps.reduce((a, l) => a + l.lapTimeMs, 0) } }),
  observe: (s) => ({ values: { [ref('track:3', 'race-hazard.sc')]: { kind: 'counts', events: s.all?.n ?? 0, exposure: s.all?.sum ?? 0, sensitivities: {} } }, blocks: [] }),
});
