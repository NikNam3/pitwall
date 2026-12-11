// `withDeclaredProfiles` (simulator switch P1, its own test is Task Q's; review B2; R92; C62a, C62c): the empty run
// snapshot a replay of a recording without a snapshot sidecar enters, on a builder view. Every value is its entry's
// declared default; the start association is the view's slots (team, AI driver, the compounds run), every human role
// unassigned (driver defaults read in its place). Builder data, no profile file, no data dir (C84).
import { carId, type CarState, type EntryKey, type ProfileId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { carState, engineView } from '../../../../../test-support/builders/index.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { ALL_ENTRIES } from '../../../src/shared/entries/index.ts';
import { associationIn } from './as-of-support.ts';

/** The game's driver id of a human driver's slot (Participants). */
const HUMAN = 255;

/** A car of team `teamId` named by Participants, driven by `driverId`, on `compound`. */
const car = (slot: number, teamId: number, driverId: number, compound: CarState['tyres']['actualCompound']): CarState =>
  carState({ id: carId(slot), identity: { teamId, driverId, raceNumber: 10 + slot }, tyres: { actualCompound: compound }, updatedAt: { participants: 0 } });

const CARS = [car(0, 3, 21, 'C3'), car(1, 3, HUMAN, 'C3'), car(2, 7, 40, 'C2'), car(3, 1, 9, 'C3')];

const view = withDeclaredProfiles(engineView({ cars: CARS, session: { trackId: 26 } }));

const POPULATIONS: readonly ProfileId[] = ['track:population', 'car:population', 'tyre:population', 'driver:ai-population', 'driver:defaults'];

/** The generated spreads' suffixes (a τ, a between spread, a race-length spread) and a per-setting copy. */
const isGenerated = (key: EntryKey): boolean => /\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/.test(key) || key.includes('#');

describe('withDeclaredProfiles (P1, R92)', () => {
  it("names the slots' association: the track, each slot's team, each AI driver, the compounds run; every human role unassigned", () => {
    expect(view.profiles.known).toBe(true);
    const a = associationIn(view);
    expect(a.track).toBe('track:26');
    expect(a.car.slice(0, CARS.length)).toEqual(['car:3', 'car:3', 'car:7', 'car:1']);
    expect(a.aiDriver.slice(0, CARS.length)).toEqual(['driver:ai:21', null, 'driver:ai:40', 'driver:ai:9']);
    expect(a.humanDriver.every((h) => h === null)).toBe(true);
    // one tyre role per actual compound run (C3, C2), each its own profile
    const tyres = Object.entries(a.tyre);
    expect(tyres).toHaveLength(2);
    for (const [code, profile] of tyres) expect(profile).toBe(`tyre:${code}`);
  });

  it('holds every profile the association names and every population profile', () => {
    if (!view.profiles.known) throw new Error('no profiles');
    const a = associationIn(view);
    const named = [a.track, ...a.car, ...Object.values(a.tyre), ...a.aiDriver, ...a.humanDriver].filter((p): p is ProfileId => p !== null);
    const held = Object.keys(view.profiles.value.values);
    for (const p of [...named, ...POPULATIONS]) expect(held, p).toContain(p);
  });

  it('gives every declared key of a named profile its declared default, nothing learned', () => {
    if (!view.profiles.known) throw new Error('no profiles');
    const values = view.profiles.value.values;
    // every value a declared default
    for (const [profile, byKey] of Object.entries(values)) for (const [key, v] of Object.entries(byKey)) expect(v.source.kind, `${profile}|${key}`).toBe('declared');
    // every each-entry in every named profile of its type (an AI driver's: the entries of AI frames); every population entry in its holder
    const a = associationIn(view);
    const ofType = { track: [a.track], car: ['car:3', 'car:7', 'car:1'], tyre: Object.values(a.tyre), driver: ['driver:ai:21', 'driver:ai:40', 'driver:ai:9'] } as const;
    for (const e of ALL_ENTRIES) {
      if (isGenerated(e.key)) continue;
      const holders: readonly ProfileId[] =
        e.scope === 'population' ? (e.holders ?? (e.holder === undefined ? [] : [e.holder])) : e.type === 'driver' && e.frames === 'human' ? [] : ofType[e.type];
      for (const p of holders) expect(Object.keys(values[p] ?? {}).some((k) => k === e.key || k.startsWith(`${e.key}#`)), `${p}|${e.key}`).toBe(true);
    }
  });
});
