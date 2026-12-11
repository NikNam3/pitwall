// `pit-loss`'s observations with a read value unknown (simulator switch, task K; C3, C62a, C62b): a run snapshot of
// declared defaults holds `unknown('notApplicable')` for an entry its track file does not hold (three committed files
// hold no `pitLaneLossMs`), and a key missing from a snapshot reads its declared default. In a run's refinement such a
// read gives no observation of the entries that need it (the refined value stays what the snapshot gives without one;
// unknown stays unknown), never a throw and never a stand-in; the unit's other estimators still observe.
import type { EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { refinedCalculator, roundCalculator, roundId, type LiveOutput } from '../../src/shared/refine/index.ts';
import { fromScratch, learned } from '../shared/refine/support.ts';
import {
  CONDITIONS,
  estimatorOf,
  IN_LAP_SHARE,
  IN_LAP_SHARE_NOISE,
  LANE_LOSS,
  LANE_NOISE_KEY,
  laneKey,
  laneNoiseValues,
  merged,
  populationValues,
  raceSlice,
  raceView,
  routineStops,
  SHARE_KEY,
  SHARE_NOISE_KEY,
  type PlantedStop,
} from './support.ts';

const CTX = { config: {}, hyper: { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 } };
const TRACK = 'track:3';
const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** A declared default no source holds (C62b): `unknown('notApplicable')`, spreads 0. */
const UNKNOWN: ProfileValue = pv(null, 0);

const taus = (key: EntryKey, round: number, session: number): Record<EntryKey, ProfileValue> => ({ [`${key}.tauRound`]: learned(round, 0), [`${key}.tauSession`]: learned(session, 0) });

/** Track 3's values of every pit-loss key, the lane losses `lane` (unknown: a declared-default snapshot of a track whose file holds none). */
const valuesWith = (lane: (c: (typeof CONDITIONS)[number]) => ProfileValue, over: Record<EntryKey, ProfileValue> = {}): ProfileValues =>
  merged(
    laneNoiseValues(),
    {
      [TRACK]: {
        ...Object.fromEntries(CONDITIONS.map((c) => [laneKey(c), lane(c)])),
        ...Object.assign({}, ...CONDITIONS.map((c) => taus(laneKey(c), 300, 200))),
        [SHARE_KEY]: learned(0.4, 0.05),
        ...taus(SHARE_KEY, 0.03, 0.02),
        [SHARE_NOISE_KEY]: learned(0.03, 0.005),
        ...taus(SHARE_NOISE_KEY, 0.2, 0.1),
      },
      'track:population': {
        ...Object.assign({}, ...CONDITIONS.map((c) => populationValues(LANE_LOSS(c), { value: 17_000, spread: 3000 }))),
        ...populationValues(IN_LAP_SHARE, { value: 0.4, spread: 0.2 }),
        ...populationValues(IN_LAP_SHARE_NOISE),
      },
    },
    { [TRACK]: over },
  );

const KNOWN_LANES = valuesWith(() => learned(17_000, 1000));
const UNKNOWN_LANES = valuesWith(() => UNKNOWN);

const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** `values` with track 3's `key` missing altogether (a snapshot without the key). */
const without = (values: Readonly<ProfileValues>, key: EntryKey): ReadValue => (profile, k) => (profile === TRACK && k === key ? undefined : values[profile]?.[k]);

/** Five green routine stops on track 3, their lane losses and shares scattered (so the share noise has a spread to observe). */
const STOPS: PlantedStop[] = routineStops(17_000, { jitter: (i) => [0, 200, -200, 100, -100][i] ?? 0 }).map((s, i) => ({ ...s, share: [0.3, 0.32, 0.28, 0.31, 0.29][i] ?? 0.3 }));
const STAT = (e: Estimator<unknown>) => e.measure(raceSlice({ uid: 'k1', track: TRACK, stops: STOPS }), CTX);

const observe = (id: string, read: ReadValue) => {
  const e = estimatorOf(id);
  return e.observe(STAT(e), read, CTX).values;
};

describe('observe with a read value unknown or missing gives no observation of the entries that need it, never a throw (C3, C62a)', () => {
  const missingLanes: ReadValue = (profile, key) => (profile === TRACK && CONDITIONS.some((c) => laneKey(c) === key) ? undefined : KNOWN_LANES[profile]?.[key]);
  const reads: readonly [string, ReadValue][] = [
    ['unknown (a declared-default snapshot of a track whose file holds none)', lookup(UNKNOWN_LANES)],
    ['missing from the snapshot', missingLanes],
  ];

  it.each(reads)('in-lap-share-noise and in-lap-share read the lane losses, %s: no observation of track 3', (_, read) => {
    expect(observe(IN_LAP_SHARE_NOISE, lookup(KNOWN_LANES))[ref(TRACK, SHARE_NOISE_KEY)]).toBeDefined();
    expect(observe(IN_LAP_SHARE, lookup(KNOWN_LANES))[ref(TRACK, SHARE_KEY)]).toBeDefined();
    expect(() => observe(IN_LAP_SHARE_NOISE, read)).not.toThrow();
    expect(() => observe(IN_LAP_SHARE, read)).not.toThrow();
    expect(observe(IN_LAP_SHARE_NOISE, read)[ref(TRACK, SHARE_NOISE_KEY)]).toBeUndefined();
    expect(observe(IN_LAP_SHARE, read)[ref(TRACK, SHARE_KEY)]).toBeUndefined();
  });

  it.each(reads)("the lane losses read only the lane noise: with the lane losses %s they still observe the session's green stops", (_, read) => {
    expect(observe(LANE_LOSS('green'), read)[ref(TRACK, laneKey('green'))]).toEqual(observe(LANE_LOSS('green'), lookup(KNOWN_LANES))[ref(TRACK, laneKey('green'))]);
  });

  it.each([
    ['unknown', lookup(merged(KNOWN_LANES, { [TRACK]: { [LANE_NOISE_KEY]: UNKNOWN } }))],
    ['missing', without(KNOWN_LANES, LANE_NOISE_KEY)],
  ] as const)('a lane loss with the lane noise it reads %s: no observation, no throw', (_, read) => {
    expect(() => observe(LANE_LOSS('green'), read)).not.toThrow();
    expect(observe(LANE_LOSS('green'), read)[ref(TRACK, laneKey('green'))]).toBeUndefined();
  });

  it.each([
    ['unknown', lookup(merged(KNOWN_LANES, { [TRACK]: { [SHARE_NOISE_KEY]: UNKNOWN } }))],
    ['missing', without(KNOWN_LANES, SHARE_NOISE_KEY)],
  ] as const)('the in-lap share with the share noise it reads %s: no observation, no throw; the share noise (which reads only the lane losses) still observes', (_, read) => {
    expect(() => observe(IN_LAP_SHARE, read)).not.toThrow();
    expect(observe(IN_LAP_SHARE, read)[ref(TRACK, SHARE_KEY)]).toBeUndefined();
    expect(observe(IN_LAP_SHARE_NOISE, read)[ref(TRACK, SHARE_NOISE_KEY)]).toBeDefined();
  });
});

describe("a run on a track whose file holds no lane loss: the refined values are the snapshot's without an observation (C3, C62a)", () => {
  const LIVE = ['pitStops', 'miniSectors'] as const;
  const live = (id: string, view: EngineView): DeepReadonly<LiveOutput> => {
    const e = estimatorOf(id);
    const round = roundCalculator(e).compute(view);
    const out = fromScratch(refinedCalculator(e, { live: [...LIVE] }), { ...view, outputs: new Map([...view.outputs, [roundId(e.id), round]]) });
    if (!out.known) throw new Error(`unknown output: ${out.reason}`);
    return out.value;
  };
  const withStops = raceView({ values: UNKNOWN_LANES, stops: STOPS });
  const noStops = raceView({ values: UNKNOWN_LANES });

  it.each([
    [IN_LAP_SHARE, SHARE_KEY],
    [IN_LAP_SHARE_NOISE, SHARE_NOISE_KEY],
  ] as const)('%s: the session\'s stops observe nothing, its refined value is the one without them', (id, key) => {
    expect(live(id, withStops).live[TRACK]?.[key]).toEqual(live(id, noStops).live[TRACK]?.[key]);
  });

  it('the green lane loss: unknown in the snapshot stays unknown with stops observed (C3)', () => {
    expect(live(LANE_LOSS('green'), withStops).live[TRACK]?.[laneKey('green')]?.value.known).toBe(false);
  });
});
