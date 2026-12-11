// Race model Plan 2, task C5 (C39, C43, C62a, C62c; math §2.8): `passCurveFromProfiles(view, pair)`, the pass curve of
// one follower and the car directly ahead of it, on the refined values of `race-interaction`'s entries.
//
// The seam (the test agent's decisions and the supervisor's rulings on round 1):
// - The refined values come only from the unit aggregate `race-interaction-refined` (`view.outputs`, shaped as F8's
//   skeleton and M8's `LiveOutput.live`: per profile, per entry key a `ProfileValue`); never from `view.profiles.values`
//   (the run snapshot, unrefined). Fixture outputs here (C84): M8 is built in parallel.
// - The profile of each role only through `profileFor` (C39, C62c): the track's for `race-interaction.passDifficulty`;
//   the follower's driver role now (its open car-driver span, C17, C26; ruling Q4) for `race-interaction.racecraft`: its
//   AI driver, or its human role's person, an unassigned human role reading `driver:defaults`.
// - level = −passDifficulty + racecraft(follower) (ruling Q1 (b): math §2 names one driver's racecraft, the driver
//   attempting the pass; E17 measures the driver against the field on its passes): pass difficulty is the base log-odds
//   of a pass per braking zone, negated (entries.ts); racecraft is a log-odds offset against the field (AI field = 0,
//   ai-racecraft-0). The leader's racecraft does not enter.
// - "Slope as fitted" (ruling Q2 (a)): slope, cap, wet factor and DRS factor are the pooled fit's, the effective config's
//   (`defaultCurve`), the config's level never used; no per-race refit and no `shrinkEpisodes` (Plan 3 deletes them).
// - Every refined value already carries its levels: the curve adds no level term of its own; spreads change nothing.
// - Same type: today's `PassCurve`, which `passChance` reads, as `Known<PassCurve>` (ruling Q3 (a), C3): unknown when
//   `race-interaction-refined` is unknown or missing, or a role it reads (the track, the follower's driver role) holds
//   no value.
import { carDriverSpans, carId, known, unknown, type Association, type CarId, type EntryKey, type FrameNumber, type Known, type PassCurve, type ProfileId, type ProfileValue, type ProfilesView } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { engineView, history, RACING } from '../../../../test-support/builders/index.ts';
import { passCurveFromProfiles } from '../../src/race-interaction/from-profiles.ts';
import { passChance, RACE_INTERACTION_CONFIG, RACE_INTERACTION_REFINED, type RaceInteractionRefined } from '../../src/race-interaction/index.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';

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

/**
 * A race view whose `race-interaction-refined` output is `output` (default: known, holding `refined`; `null`: missing
 * from the outputs), its snapshot `snapshot`, its config `config`.
 */
const viewOf = ({
  refined = REFINED,
  snapshot = SNAPSHOT,
  config = {},
  output = known({ byProfile: refined } satisfies RaceInteractionRefined, 0),
}: { refined?: Refined; snapshot?: Refined; config?: EngineView['config']; output?: Known<RaceInteractionRefined> | null } = {}): EngineView => {
  const profiles: ProfilesView = { snapshot: 'A', association: ASSOCIATION, values: snapshot };
  return engineView({
    history: HISTORY,
    situation: SITUATION,
    config,
    profiles: known(profiles, 0),
    // every model estimator's `refined:<id>` output beside the aggregate, as the scheduler holds both (simulator switch Task B)
    outputs: withEstimatorOutputs(new Map(output === null ? [] : [[RACE_INTERACTION_REFINED, output]])),
  });
};

const pair = (follower: number, leader: number): { follower: CarId; leader: CarId } => ({ follower: carId(follower), leader: carId(leader) });

/** The curve, which must be known. */
const curveOf = (view: EngineView, p: { follower: CarId; leader: CarId }): PassCurve => {
  const curve = passCurveFromProfiles(view, p);
  if (!curve.known) throw new Error(`pass curve unknown: ${curve.reason}`);
  return curve.value;
};

/** The fixture's refined values without `key` in `profile`. */
const without = (profile: ProfileId, key: EntryKey): Refined =>
  ({ ...REFINED, [profile]: Object.fromEntries(Object.entries(REFINED[profile] ?? {}).filter(([k]) => k !== key)) });

/** The pooled fit's curve in the default config: what the curve keeps besides its level. */
const D = RACE_INTERACTION_CONFIG.defaults;
const FITTED = { slopePerMs: D.passSlopePerMs, cap: D.passCap, wetFactor: D.wetFactor, drsFactor: D.drsPassFactor };

describe('race-interaction: passCurveFromProfiles (Plan 2 C5; C39, C43, math §2.8)', () => {
  it('same type: a Known<PassCurve>, the curve passChance reads', () => {
    expectTypeOf(passCurveFromProfiles).returns.toEqualTypeOf<Known<PassCurve>>();
    const curve = curveOf(viewOf(), pair(0, 1));
    expect(Object.keys(curve).sort()).toEqual(['cap', 'drsFactor', 'level', 'slopePerMs', 'wetFactor']);
    const eta = curve.level + curve.slopePerMs * 400 + curve.drsFactor;
    expect(passChance(400, 600, { curve, wet: false, drs: true, drsRangeMs: 1_000 })).toBeCloseTo(curve.cap / (1 + Math.exp(-eta)), 12);
  });

  it('at the declared defaults (pass difficulty 2.629, the follower’s racecraft 0) it is the pooled fit’s curve', () => {
    const refined: Refined = { ...REFINED, 'track:3': { [DIFFICULTY]: pv(2.629) }, 'driver:ai:5': { [RACECRAFT]: pv(0) } };
    const curve = curveOf(viewOf({ refined }), pair(0, 1));
    expect(curve.level).toBeCloseTo(D.passLevel, 12);
    expect(curve).toMatchObject(FITTED);
  });

  it.each([
    // follower AI 5 (0.4) behind alex: −3.1 + 0.4
    [0, 1, -2.7],
    // alex (−0.3) behind AI 5: −3.1 − 0.3
    [1, 0, -3.4],
    // car 2's unassigned human role reads driver:defaults (−0.2), never its AI driver 7: −3.1 − 0.2
    [2, 0, -3.3],
    // AI 5 behind car 2's human: −3.1 + 0.4, as behind alex
    [0, 2, -2.7],
  ] as const)('level = −passDifficulty + racecraft(follower), each role by profileFor: car %i behind car %i → %d', (follower, leader, level) => {
    const curve = curveOf(viewOf(), pair(follower, leader));
    expect(curve.level).toBeCloseTo(level, 12);
    expect(curve).toMatchObject(FITTED);
  });

  it('a better follower passes more easily: the level moves one for one with the follower’s racecraft', () => {
    const at = (racecraft: number): number => curveOf(viewOf({ refined: { ...REFINED, 'driver:ai:5': { [RACECRAFT]: pv(racecraft) } } }), pair(0, 1)).level;
    expect(at(1.4) - at(0.4)).toBeCloseTo(1, 12);
    expect(at(-0.6) - at(0.4)).toBeCloseTo(-1, 12);
  });

  it('the leader’s racecraft changes nothing (ruling Q1): any value, or none at all', () => {
    const base = curveOf(viewOf(), pair(0, 1));
    for (const racecraft of [-2, 0, 0.7, 3]) {
      expect(curveOf(viewOf({ refined: { ...REFINED, 'driver:person:alex': { [RACECRAFT]: pv(racecraft) } } }), pair(0, 1))).toEqual(base);
    }
    expect(curveOf(viewOf({ refined: without('driver:person:alex', RACECRAFT) }), pair(0, 1))).toEqual(base);
    // the same follower behind any leader: one curve
    expect(curveOf(viewOf(), pair(0, 2))).toEqual(base);
  });

  it('reads the refined values, never the run snapshot’s', () => {
    const other: Refined = Object.fromEntries(Object.entries(SNAPSHOT).map(([profile, values]) => [profile, Object.fromEntries(Object.keys(values).map((key) => [key, pv(1.7)]))]));
    expect(curveOf(viewOf({ snapshot: other }), pair(0, 1))).toEqual(curveOf(viewOf(), pair(0, 1)));
    expect(curveOf(viewOf({ snapshot: other }), pair(0, 1)).level).toBeCloseTo(-2.7, 12);
  });

  it('no level term of its own: the refined values carry their levels, so their spreads change nothing', () => {
    const wide: Refined = Object.fromEntries(
      Object.entries(REFINED).map(([profile, values]) => [profile, Object.fromEntries(Object.entries(values).map(([key, v]) => [key, { ...v, total: 4, own: 3, df: 1 }]))]),
    );
    expect(curveOf(viewOf({ refined: wide }), pair(0, 1))).toEqual(curveOf(viewOf(), pair(0, 1)));
  });

  it('slope, cap, wet and DRS factors are the fit’s, from the effective config (C47, ruling Q2); the level never is the config’s', () => {
    const config = { [RACE_INTERACTION_CONFIG.key]: { passLevel: -9, passSlopePerMs: 0.002, passCap: 0.5, wetFactor: 0.3, drsPassFactor: 1.2 } };
    const curve = curveOf(viewOf({ config }), pair(0, 1));
    expect(curve).toMatchObject({ slopePerMs: 0.002, cap: 0.5, wetFactor: 0.3, drsFactor: 1.2 });
    expect(curve.level).toBeCloseTo(-2.7, 12);
  });

  describe('unknown → unknown (ruling Q3, C3)', () => {
    it('race-interaction-refined unknown', () => {
      expect(passCurveFromProfiles(viewOf({ output: unknown('notApplicable') }), pair(0, 1)).known).toBe(false);
    });

    it('race-interaction-refined missing from the outputs', () => {
      expect(passCurveFromProfiles(viewOf({ output: null }), pair(0, 1)).known).toBe(false);
    });

    it('the track’s profile holds no pass difficulty (the population’s never stands in)', () => {
      expect(passCurveFromProfiles(viewOf({ refined: without('track:3', DIFFICULTY) }), pair(0, 1)).known).toBe(false);
      const noTrack: Refined = Object.fromEntries(Object.entries(REFINED).filter(([profile]) => profile !== 'track:3'));
      expect(passCurveFromProfiles(viewOf({ refined: noTrack }), pair(0, 1)).known).toBe(false);
    });

    it('the follower’s role holds no racecraft (no other profile stands in)', () => {
      expect(passCurveFromProfiles(viewOf({ refined: without('driver:ai:5', RACECRAFT) }), pair(0, 1)).known).toBe(false);
      expect(passCurveFromProfiles(viewOf({ refined: without('driver:person:alex', RACECRAFT) }), pair(1, 0)).known).toBe(false);
      expect(passCurveFromProfiles(viewOf({ refined: without('driver:defaults', RACECRAFT) }), pair(2, 0)).known).toBe(false);
    });

    it('a refined value that is itself unknown', () => {
      const follower: Refined = { ...REFINED, 'driver:ai:5': { [RACECRAFT]: { ...pv(0), value: unknown('insufficientData') } } };
      expect(passCurveFromProfiles(viewOf({ refined: follower }), pair(0, 1)).known).toBe(false);
      const track: Refined = { ...REFINED, 'track:3': { [DIFFICULTY]: { ...pv(0), value: unknown('insufficientData') } } };
      expect(passCurveFromProfiles(viewOf({ refined: track }), pair(0, 1)).known).toBe(false);
    });
  });
});
