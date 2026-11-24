// Race model Plan 2, task C5 (C39, C43, C62a, C62c; math §2.8): `passCurveFromProfiles(view, pair)`, the pass curve of
// one follower and the car directly ahead of it, on the refined values of `race-interaction`'s entries.
//
// The seam (the test agent's decisions; see the C5 test report's open questions):
// - The refined values come only from the unit aggregate `race-interaction-refined` (`view.outputs`, shaped as F8's
//   skeleton and M8's `LiveOutput.live`: per profile, per entry key a `ProfileValue`); never from `view.profiles.values`
//   (the run snapshot, unrefined). Fixture outputs here (C84): M8 is built in parallel.
// - The profile of each role only through `profileFor` (C39, C62c): the track's for `race-interaction.passDifficulty`;
//   each car's driver role now (its open car-driver span, C17, C26) for `race-interaction.racecraft`: its AI driver, or
//   its human role's person, an unassigned human role reading `driver:defaults`.
// - level = −passDifficulty + racecraft(follower) − racecraft(leader): pass difficulty is the base log-odds of a pass per
//   braking zone, negated (entries.ts); racecraft is a log-odds offset against the field (AI field = 0, ai-racecraft-0),
//   the follower's raising its chance, the leader's lowering it. Equal racecraft gives the field's curve.
// - "Slope as fitted": slope, cap, wet factor and DRS factor are the pooled fit's, the effective config's (`defaultCurve`);
//   no per-race refit and no `shrinkEpisodes` (Plan 3 deletes the 20 pseudo-episodes).
// - Every refined value already carries its levels: the curve adds no level term of its own; spreads change nothing.
// - Same type: today's `PassCurve`, which `passChance` reads.
import { carDriverSpans, carId, known, type Association, type CarId, type EntryKey, type FrameNumber, type PassCurve, type ProfileId, type ProfileValue, type ProfilesView } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { engineView, history, RACING } from '../../../../test-support/builders/index.ts';
import { passCurveFromProfiles } from '../../src/race-interaction/from-profiles.ts';
import { passChance, RACE_INTERACTION_CONFIG, RACE_INTERACTION_REFINED, type RaceInteractionRefined } from '../../src/race-interaction/index.ts';

const DIFFICULTY: EntryKey = 'race-interaction.passDifficulty';
const RACECRAFT: EntryKey = 'race-interaction.racecraft';
const CAR_DRIVER = carDriverSpans.machine;

/** A refined value `value ± total` (own spread `own`), no sensitivities. */
const pv = (value: number, total = 0.5, own = total): ProfileValue => ({
  value: known(value, 0),
  total,
  own,
  df: 4,
  spreadKind: 'predictive',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
});

/**
 * Track 3; cars 0, 1, 2 (teams 0, 1, 2); AI drivers 5, 6, 7; car 1's human frames driven by person `alex`, car 0's and
 * car 2's unassigned (they read `driver:defaults`).
 */
const ASSOCIATION: Association = {
  track: 'track:3',
  car: ['car:0', 'car:1', 'car:2'],
  tyre: {},
  aiDriver: ['driver:ai:5', 'driver:ai:6', 'driver:ai:7'],
  humanDriver: [null, 'driver:person:alex', null],
};

/** A car-driver span of `car` (`[start, end)`, open without `end`; C26). */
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

/** Who drives now: car 0 its AI, car 1 its human (alex), car 2 its human after a handover from its AI at frame 100. */
const SITUATION = {
  ...RACING,
  byMachine: { [CAR_DRIVER]: [driverSpan(0, 0, 'ai', 0), driverSpan(1, 0, 'human', 0), driverSpan(2, 1, 'human', 100)] },
} as unknown as EngineView['situation'];
const HISTORY = history({ spans: { [CAR_DRIVER]: [driverSpan(2, 0, 'ai', 0, 100)] } as unknown as EngineView['history']['spans'] });

type Refined = Record<ProfileId, Record<EntryKey, ProfileValue>>;

/** The refined values of the fixture: what each profile's role reads, and decoys no role names now. */
const REFINED: Refined = {
  'track:3': { [DIFFICULTY]: pv(3.1) },
  'track:population': { [DIFFICULTY]: pv(9) },
  'driver:ai:5': { [RACECRAFT]: pv(0.4) },
  // decoys: car 1's and car 2's AI drivers do not drive now
  'driver:ai:6': { [RACECRAFT]: pv(0.9) },
  'driver:ai:7': { [RACECRAFT]: pv(1.3) },
  'driver:person:alex': { [RACECRAFT]: pv(-0.3) },
  'driver:defaults': { [RACECRAFT]: pv(-0.2) },
  'driver:ai-population': { [RACECRAFT]: pv(2.5) },
};

/** The run snapshot's (unrefined) values: different from every refined one, so a read of them shows. */
const SNAPSHOT: Refined = Object.fromEntries(
  Object.entries(REFINED).map(([profile, values]) => [profile, Object.fromEntries(Object.entries(values).map(([key]) => [key, pv(-2.9, 1.5)]))]),
);

/** A race view whose `race-interaction-refined` output holds `refined`, its snapshot `snapshot`, its config `config`. */
const viewOf = ({ refined = REFINED, snapshot = SNAPSHOT, config = {} }: { refined?: Refined; snapshot?: Refined; config?: EngineView['config'] } = {}): EngineView => {
  const profiles: ProfilesView = { snapshot: 'A', association: ASSOCIATION, values: snapshot };
  const output: RaceInteractionRefined = { byProfile: refined };
  return engineView({
    history: HISTORY,
    situation: SITUATION,
    config,
    profiles: known(profiles, 0),
    outputs: new Map([[RACE_INTERACTION_REFINED, known(output, 0)]]),
  });
};

const pair = (follower: number, leader: number): { follower: CarId; leader: CarId } => ({ follower: carId(follower), leader: carId(leader) });

/** The pooled fit's curve in the default config: what the curve keeps besides its level. */
const D = RACE_INTERACTION_CONFIG.defaults;
const FITTED = { slopePerMs: D.passSlopePerMs, cap: D.passCap, wetFactor: D.wetFactor, drsFactor: D.drsPassFactor };

describe('race-interaction: passCurveFromProfiles (Plan 2 C5; C39, C43, math §2.8)', () => {
  it('same type: a PassCurve, the one passChance reads', () => {
    expectTypeOf(passCurveFromProfiles).returns.toEqualTypeOf<PassCurve>();
    const curve = passCurveFromProfiles(viewOf(), pair(0, 1));
    expect(Object.keys(curve).sort()).toEqual(['cap', 'drsFactor', 'level', 'slopePerMs', 'wetFactor']);
    const eta = curve.level + curve.slopePerMs * 400 + curve.drsFactor;
    expect(passChance(400, 600, { curve, wet: false, drs: true, drsRangeMs: 1_000 })).toBeCloseTo(curve.cap / (1 + Math.exp(-eta)), 12);
  });

  it('at the declared defaults (pass difficulty 2.629, racecraft 0 both) it is the pooled fit’s curve', () => {
    const refined: Refined = { ...REFINED, 'track:3': { [DIFFICULTY]: pv(2.629) }, 'driver:ai:5': { [RACECRAFT]: pv(0) }, 'driver:person:alex': { [RACECRAFT]: pv(0) } };
    const curve = passCurveFromProfiles(viewOf({ refined }), pair(0, 1));
    expect(curve.level).toBeCloseTo(D.passLevel, 12);
    expect(curve).toMatchObject(FITTED);
  });

  it.each([
    // follower AI 5 (0.4) behind alex (−0.3): −3.1 + 0.4 + 0.3
    [0, 1, -2.4],
    // alex (−0.3) behind AI 5 (0.4): −3.1 − 0.3 − 0.4
    [1, 0, -3.8],
    // car 2's unassigned human role reads driver:defaults (−0.2), never its AI driver 7: −3.1 − 0.2 − 0.4
    [2, 0, -3.7],
    // AI 5 behind car 2's human (driver:defaults −0.2): −3.1 + 0.4 + 0.2
    [0, 2, -2.5],
  ] as const)('level = −passDifficulty + racecraft(follower) − racecraft(leader), each role by profileFor: car %i behind car %i → %d', (follower, leader, level) => {
    const curve = passCurveFromProfiles(viewOf(), pair(follower, leader));
    expect(curve.level).toBeCloseTo(level, 12);
    expect(curve).toMatchObject(FITTED);
  });

  it('two drivers of equal racecraft get the track’s base level, −passDifficulty', () => {
    const refined: Refined = { ...REFINED, 'driver:person:alex': { [RACECRAFT]: pv(0.4) } };
    expect(passCurveFromProfiles(viewOf({ refined }), pair(0, 1)).level).toBeCloseTo(-3.1, 12);
    expect(passCurveFromProfiles(viewOf({ refined }), pair(1, 0)).level).toBeCloseTo(-3.1, 12);
  });

  it('a better follower passes more easily and a better leader defends better: the level moves one for one with each', () => {
    const at = (follower: number, leader: number): number =>
      passCurveFromProfiles(viewOf({ refined: { ...REFINED, 'driver:ai:5': { [RACECRAFT]: pv(follower) }, 'driver:person:alex': { [RACECRAFT]: pv(leader) } } }), pair(0, 1)).level;
    expect(at(1.4, -0.3) - at(0.4, -0.3)).toBeCloseTo(1, 12);
    expect(at(0.4, 0.7) - at(0.4, -0.3)).toBeCloseTo(-1, 12);
  });

  it('reads the refined values, never the run snapshot’s', () => {
    const other: Refined = Object.fromEntries(Object.entries(SNAPSHOT).map(([profile, values]) => [profile, Object.fromEntries(Object.keys(values).map((key) => [key, pv(1.7)]))]));
    expect(passCurveFromProfiles(viewOf({ snapshot: other }), pair(0, 1))).toEqual(passCurveFromProfiles(viewOf(), pair(0, 1)));
    expect(passCurveFromProfiles(viewOf({ snapshot: other }), pair(0, 1)).level).toBeCloseTo(-2.4, 12);
  });

  it('no level term of its own: the refined values carry their levels, so their spreads change nothing', () => {
    const wide: Refined = Object.fromEntries(
      Object.entries(REFINED).map(([profile, values]) => [profile, Object.fromEntries(Object.entries(values).map(([key, v]) => [key, { ...v, total: 4, own: 3, df: 1 }]))]),
    );
    expect(passCurveFromProfiles(viewOf({ refined: wide }), pair(0, 1))).toEqual(passCurveFromProfiles(viewOf(), pair(0, 1)));
  });

  it('slope, cap, wet and DRS factors are the fit’s, from the effective config (C47); the level never is the config’s', () => {
    const config = { [RACE_INTERACTION_CONFIG.key]: { passLevel: -9, passSlopePerMs: 0.002, passCap: 0.5, wetFactor: 0.3, drsPassFactor: 1.2 } };
    const curve = passCurveFromProfiles(viewOf({ config }), pair(0, 1));
    expect(curve).toMatchObject({ slopePerMs: 0.002, cap: 0.5, wetFactor: 0.3, drsFactor: 1.2 });
    expect(curve.level).toBeCloseTo(-2.4, 12);
  });
});
