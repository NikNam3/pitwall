// The whole term's start spread (race model Plan 2 M8; math §3.2 "The term's spread"; R35, R45, R60, R68; review C8,
// F7, L7): `termMembers` lists the kind-1 value and every kind-2 value inside it for this car and session (the car driven
// now, race mode only in a race, the difficulty term on AI frames at this lobby, no rating term), coefficients from the
// lap formula linearised at the lap's state, and the whole read closure of their estimators (an AI driver's: the learned
// β, R89); `termVariance` sums them.
import { describe, expect, it } from 'vitest';
import type { Estimator, ReadValue } from '@pitwall/engine/readers';
import { ALL_ENTRIES } from '../../../src/shared/entries/index.ts';
import type { LapState } from '../../../src/shared/lap-formula/index.ts';
import { sessionValue, termMembers, termVariance } from '../../../src/shared/refine/index.ts';
import { learned, NU_NORMAL, num, toyLevel } from './support.ts';

/** Toy estimators with the catalogue's estimator ids and their reads (the read closure follows `reads`). */
const ESTIMATORS = [
  toyLevel({ id: 'fuel.base', key: 'fuel.base', type: 'track' }),
  toyLevel({ id: 'fuel.burn-factor', key: 'fuel.burnFactor', type: 'driver', reads: ['fuel.base'] }),
  toyLevel({ id: 'track-evolution.fuel-evolution', key: 'track-evolution.evolution', type: 'track', extra: ['track-evolution.fuelEffect'], reads: ['fuel.burn-factor'] }),
  // R89: β is learned before car-pace and the offset, both read it
  toyLevel({ id: 'driver-pace.rating-guess', key: 'driver-pace.ratingGuess', type: 'driver' }),
  toyLevel({ id: 'car-pace.offset', key: 'car-pace.offset', type: 'car', reads: ['driver-pace.rating-guess'] }),
  toyLevel({ id: 'driver-pace.offset', key: 'driver-pace.offset', type: 'driver', reads: ['driver-pace.rating-guess'] }),
  toyLevel({ id: 'driver-pace.difficulty-slope', key: 'driver-pace.difficultySlope', type: 'driver', reads: ['driver-pace.offset'] }),
  toyLevel({ id: 'driver-pace.race-mode', key: 'driver-pace.raceMode', type: 'driver', reads: ['driver-pace.offset'] }),
] as unknown as readonly Estimator<unknown>[];

const STATE: LapState = { progressLaps: 10, fuelKg: 50, setAgeLaps: 5, wearPct: 10, difficulty: null, race: true };
const SAM = { car: 'car:104', driver: 'driver:person:sam', role: 'human' as const };
const AI5 = { car: 'car:0', driver: 'driver:ai:5', role: 'ai' as const };
const RACE = { kind: 'race' as const, difficulty: null, raceLength: 'unknown' as const };
const QUALI = { kind: 'qualifying' as const, difficulty: null, raceLength: 'unknown' as const };

const coefOf = (members: readonly { ref: string; coef: number }[], key: string): number | undefined => members.find((m) => m.ref.endsWith(`|${key}`))?.coef;
const refsOf = (members: readonly { ref: string }[]): string[] => members.map((m) => m.ref);

/** Every value the members may name: a person learned in another car (small spread), My Team's car on its default (±1.5 %), race mode ±0.4 %. */
const VALUES: Record<string, ReturnType<typeof learned>> = {
  'driver:person:sam|driver-pace.offset': learned(0.002, 0.001),
  'driver:person:sam|driver-pace.raceMode': learned(0.003, 0.004),
  'driver:person:sam|driver-pace.raceMode#short': learned(0.004, 0.004),
  'car:104|car-pace.offset': learned(0, 0.015),
  'car:0|car-pace.offset': learned(0.001, 0.001),
  'driver:ai:5|driver-pace.offset': learned(-0.001, 0.0008),
  'driver:ai:5|driver-pace.raceMode': learned(0.002, 0.001),
  'driver:ai:5|driver-pace.difficultySlope': learned(-0.0008, 0.0002),
};
const read: ReadValue = (profile, key) => VALUES[`${profile}|${key}`];

describe('termMembers: the driver role\'s pace term (R45)', () => {
  it('holds the car driven now and race mode in a race, each with the offset\'s coefficient; no rating term (R60): a person\'s term names no β', () => {
    const m = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, RACE, STATE);
    expect(refsOf(m)).toEqual(expect.arrayContaining(['driver:person:sam|driver-pace.offset', 'car:104|car-pace.offset', 'driver:person:sam|driver-pace.raceMode']));
    const own = coefOf(m, 'driver-pace.offset');
    expect(own).toBeDefined();
    expect(own).not.toBe(0);
    expect(coefOf(m, 'car-pace.offset')).toBe(own);
    expect(coefOf(m, 'driver-pace.raceMode')).toBe(own);
    expect(refsOf(m).some((r) => r.endsWith('|driver-pace.ratingGuess'))).toBe(false);
    expect(refsOf(m).some((r) => r.startsWith('car:0|'))).toBe(false);
  });

  it('an AI driver\'s term holds the learned β only through its read closure (R89): coefficient 0, no rating term in the lap formula (R60)', () => {
    const m = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', AI5, RACE, { ...STATE, difficulty: 90 });
    expect(refsOf(m)).toContain('driver:ai-population|driver-pace.ratingGuess');
    expect(coefOf(m, 'driver-pace.ratingGuess')).toBe(0);
  });

  it("race mode's spread enters the start in a race only", () => {
    const race = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, RACE, STATE);
    const quali = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, QUALI, { ...STATE, race: false });
    expect(coefOf(quali, 'driver-pace.raceMode') ?? 0).toBe(0);
    expect(termVariance(quali, read)).toBeLessThan(termVariance(race, read));
  });

  it('the difficulty term on AI frames at this lobby: its coefficient is (D − 90) × the offset\'s; none on human frames', () => {
    const ai = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', AI5, { ...RACE, difficulty: 100 }, { ...STATE, difficulty: 100 });
    expect(coefOf(ai, 'driver-pace.difficultySlope')).toBeCloseTo(10 * (coefOf(ai, 'driver-pace.offset') ?? Number.NaN), 12);
    const human = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, RACE, STATE);
    expect(coefOf(human, 'driver-pace.difficultySlope') ?? 0).toBe(0);
  });

  it('termMembers reads the session\'s setting\'s values (review L7)', () => {
    const short = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, { ...RACE, raceLength: 'short' }, STATE);
    expect(refsOf(short)).toContain('driver:person:sam|driver-pace.raceMode#short');
    expect(refsOf(short)).not.toContain('driver:person:sam|driver-pace.raceMode');
    const pooled = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, RACE, STATE);
    expect(refsOf(pooled)).toContain('driver:person:sam|driver-pace.raceMode');
  });

  it("R45: a person learned in another car, now in My Team's car 41 on its default, starts with the car's spread in the term, and their first laps move it most of the way", () => {
    const m = termMembers(ALL_ENTRIES, ESTIMATORS, 'driver-pace.offset', SAM, RACE, STATE);
    const own = coefOf(m, 'driver-pace.offset') ?? Number.NaN;
    const termVar = termVariance(m, read) / own ** 2;   // the term's variance in the offset's own unit
    expect(termVar).toBeGreaterThan(0.015 ** 2);
    const sam = learned(0.002, 0.001);
    const levels = { tauRound: 0.002, tauSession: 0.003, nu: NU_NORMAL, scale: { unit: 'entry' } as const };
    const start = sessionValue(sam, termVar, levels, [], 'live');
    expect(start.total).toBeGreaterThan(0.015);
    const firstLaps = sessionValue(sam, termVar, levels, [{ session: 'live', obs: { kind: 'normal', value: 0.012, variance: 0.0005 ** 2, df: 5, sensitivities: {} } }], 'live');
    expect((num(firstLaps) - 0.002) / (0.012 - 0.002)).toBeGreaterThan(0.8);
  });
});

describe('termMembers: the evolution term (R36, review C8, F7)', () => {
  it("termMembers of track-evolution.evolution holds fuelEffect with the lap's fuel load as its coefficient and fuel.base, fuel.burnFactor through the read closure", () => {
    const m = termMembers(ALL_ENTRIES, ESTIMATORS, 'track-evolution.evolution', AI5, RACE, STATE);
    expect(coefOf(m, 'track-evolution.evolution')).toBeDefined();
    expect(coefOf(m, 'track-evolution.fuelEffect')).toBe(STATE.fuelKg);
    expect(refsOf(m).some((r) => r.endsWith('|fuel.burnFactor'))).toBe(true);   // read by the evolution estimator
    expect(refsOf(m).some((r) => r.endsWith('|fuel.base'))).toBe(true);        // read by fuel.burn-factor: transitively
  });
});
