// `pit-loss`'s refined values (race model Plan 2 Task E2 over M8; C31, C39, C43, C62a; R24a, R30, R35, R45, R61):
// per estimator `round:<id>` and `refined:<id>`, and the unit's `pit-loss-refined` (F8's skeleton becomes M8's
// `unitRefinedCalculator` over `PIT_LOSS_ESTIMATORS`). In a run only the kind-1 values of the profiles the roles name
// move, through their levels; τ entries (kind 3) and population values pass through from the snapshot unchanged.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { PIT_LOSS_REFINED, pitLossRefinedCalculator } from '../../src/pit-loss/refined.ts';
import { STRETCH_END } from './stretch-support.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../src/shared/refine/index.ts';
// learned values and τs carry ν 1000 (NU_NORMAL, R25a) unless given: the Student-t is the normal to 0.1 %
import { fromScratch, learned, num } from '../shared/refine/support.ts';
import {
  CONDITIONS,
  laneNoiseValues,
  estimatorOf,
  IN_LAP_SHARE,
  IN_LAP_SHARE_NOISE,
  LANE_LOSS,
  LANE_NOISE,
  LANE_NOISE_KEY,
  laneKey,
  merged,
  populationValues,
  raceView,
  routineStops,
  SHARE_KEY,
  SHARE_NOISE_KEY,
  type PlantedStop,
} from './support.ts';

/** E2's live tags (the estimator table): its statistics read the stops and the crossings. */
const LIVE = ['pitStops', 'miniSectors'] as const;
// the lane noise first (run5 revision §2.4: the lane losses read it; ported, FIXRUN5 CHAIN)
const IDS = [LANE_NOISE, ...CONDITIONS.map(LANE_LOSS), IN_LAP_SHARE_NOISE, IN_LAP_SHARE];

const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};

/** Runs `round:<id>` then `refined:<id>` on `view` (with `view`'s outputs before them), as the scheduler hands them on. */
const runBoth = (e: Estimator<unknown>, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, { live: [...LIVE] }), withRound);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs: new Map([...withRound.outputs, [refinedId(e.id), liveOut]]) };
};

const at = (values: DeepReadonly<ProfileValues>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = values[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in the output`);
  return v;
};

/** Track 3's learned values of every E2 key: lane losses 16.5 / 19 / 16.3 s ± 1 s, share 0.4 ± 0.05, share noise 0.03 ± 0.005; τs (R61) on track 3 and its population, ν 1000. */
const LEARNED = {
  lane: { green: 16_500, vsc: 19_000, sc: 16_300 },
  laneTotal: 1000,
  tauRound: 300,
  tauSession: 200,
  share: 0.4,
  shareTotal: 0.05,
  shareTauRound: 0.03,
  shareTauSession: 0.02,
  shareNoise: 0.03,
  shareNoiseTotal: 0.005,
  shareNoiseTauRound: 0.2,
  shareNoiseTauSession: 0.1,
};
const taus = (key: EntryKey, round: number, session: number): Record<EntryKey, ProfileValue> => ({
  [`${key}.tauRound`]: learned(round, 0),
  [`${key}.tauSession`]: learned(session, 0),
});
const trackValues = (lane: (c: (typeof CONDITIONS)[number]) => ProfileValue = (c) => learned(LEARNED.lane[c], LEARNED.laneTotal)): Record<EntryKey, ProfileValue> => ({
  ...Object.fromEntries(CONDITIONS.map((c) => [laneKey(c), lane(c)])),
  ...Object.assign({}, ...CONDITIONS.map((c) => taus(laneKey(c), LEARNED.tauRound, LEARNED.tauSession))),
  [SHARE_KEY]: learned(LEARNED.share, LEARNED.shareTotal),
  ...taus(SHARE_KEY, LEARNED.shareTauRound, LEARNED.shareTauSession),
  [SHARE_NOISE_KEY]: learned(LEARNED.shareNoise, LEARNED.shareNoiseTotal),
  ...taus(SHARE_NOISE_KEY, LEARNED.shareNoiseTauRound, LEARNED.shareNoiseTauSession),
});
const population = (): Record<EntryKey, ProfileValue> => ({
  ...Object.assign({}, ...CONDITIONS.map((c) => populationValues(LANE_LOSS(c), { value: 17_000, spread: 3000 }))),
  ...populationValues(IN_LAP_SHARE, { value: 0.4, spread: 0.2 }),
  ...populationValues(IN_LAP_SHARE_NOISE),
});
const VALUES: ProfileValues = merged({ 'track:3': trackValues(), 'track:population': population() }, laneNoiseValues());

describe("the refined values with no basis and no live data (R24a, R30, R35; design §10)", () => {
  const view = raceView({ values: VALUES });

  it.each(CONDITIONS)('lane-loss-%s: the learned value widened by its round and session level (kind 1)', (c) => {
    const { live } = runBoth(estimatorOf(LANE_LOSS(c)), view);
    const v = at(live.live, 'track:3', laneKey(c));
    expect(num(v)).toBe(LEARNED.lane[c]);
    expect(Math.abs(v.total / Math.hypot(LEARNED.laneTotal, LEARNED.tauRound, LEARNED.tauSession) - 1)).toBeLessThan(0.003);
  });

  it('in-lap-share-noise: the learned value widened by its round and session level, which act on its log (kind 1, R62; levelUnit dimensionless, levelScale)', () => {
    const { live } = runBoth(estimatorOf(IN_LAP_SHARE_NOISE), view);
    const v = at(live.live, 'track:3', SHARE_NOISE_KEY);
    expect(num(v)).toBeCloseTo(LEARNED.shareNoise, 9);
    const x = LEARNED.shareNoise;
    const widened = Math.hypot(LEARNED.shareNoiseTotal, x * LEARNED.shareNoiseTauRound, x * LEARNED.shareNoiseTauSession);
    expect(Math.abs(v.total / widened - 1)).toBeLessThan(0.02);
  });

  it('in-lap-share: the learned value widened by its round and session level (kind 1, R62)', () => {
    const { live } = runBoth(estimatorOf(IN_LAP_SHARE), view);
    const v = at(live.live, 'track:3', SHARE_KEY);
    expect(num(v)).toBe(LEARNED.share);
    expect(Math.abs(v.total / Math.hypot(LEARNED.shareTotal, LEARNED.shareTauRound, LEARNED.shareTauSession) - 1)).toBeLessThan(0.003);
  });

  it.each(IDS)('%s: its τ entries (kind 3) and the population\'s values pass through from the snapshot unchanged', (id) => {
    const { live } = runBoth(estimatorOf(id), view);
    for (const key of Object.keys(VALUES['track:3'] ?? {}).filter((k) => k.includes('.tau') && estimatorOf(id).entries.includes(k))) {
      expect(at(live.live, 'track:3', key), key).toEqual(VALUES['track:3']?.[key]);
    }
    for (const key of estimatorOf(id).entries.filter((k) => VALUES['track:population']?.[k] !== undefined)) {
      expect(at(live.live, 'track:population', key), key).toEqual(VALUES['track:population']?.[key]);
    }
  });
});

describe('this session (R35)', () => {
  it('the first stop moves a ±4 s default to within 10 % of what it shows', () => {
    // track 3's green lane loss on its track file's default, 16.5 s ± 4 s (R3-Q4: the file is real-F1's, off the game);
    // its τs as the snapshot holds them (ν 4)
    const values = merged(VALUES, {
      'track:3': { [laneKey('green')]: pv(16_500, 4000), [`${laneKey('green')}.tauRound`]: learned(300, 0, { nu: 4 }), [`${laneKey('green')}.tauSession`]: learned(300, 0, { nu: 4 }) },
    });
    const e = estimatorOf(LANE_LOSS('green'));
    const start = at(runBoth(e, raceView({ values })).live.live, 'track:3', laneKey('green'));
    expect(start.total).toBeGreaterThanOrEqual(4000);
    const shown = 20_500;
    const stop: PlantedStop = { car: 6, lap: 4, laneMs: shown };
    const moved = at(runBoth(e, raceView({ values, stops: [stop] })).live.live, 'track:3', laneKey('green'));
    expect(Math.abs(num(moved) - shown)).toBeLessThanOrEqual(0.1 * Math.abs(shown - 16_500));
  });

  it('a session\'s stops move only the lane loss of their condition', () => {
    const e = estimatorOf(LANE_LOSS('sc'));
    const { live } = runBoth(e, raceView({ values: VALUES, stops: routineStops(18_500) }));
    expect(num(at(live.live, 'track:3', laneKey('sc')))).toBe(LEARNED.lane.sc);
  });
});

describe("the unit's refined output and rewinds (C31, C41, C43)", () => {
  it("pit-loss-refined is the union of its estimators' live values and reads each refined:<id>", () => {
    expect(pitLossRefinedCalculator.id).toBe(PIT_LOSS_REFINED);
    expect(pitLossRefinedCalculator.reads).toEqual(expect.arrayContaining([...IDS.map((id) => ({ calculator: refinedId(id) })), 'decisions']));
    let view = raceView({ values: VALUES, stops: routineStops(17_800) });
    const lives: Record<string, DeepReadonly<LiveOutput>> = {};
    // the stretch end's estimator too (R94, simulator switch Task J): the union holds every pit-loss estimator's values
    for (const id of [...IDS, STRETCH_END]) {
      const r = runBoth(estimatorOf(id), view);
      lives[id] = r.live;
      view = { ...view, outputs: r.outputs };
    }
    const out = value<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>(
      pitLossRefinedCalculator.compute(view) as Known<DeepReadonly<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>>,
    );
    for (const c of CONDITIONS) expect(out.byProfile['track:3']?.[laneKey(c)]).toEqual(at(lives[LANE_LOSS(c)]!.live, 'track:3', laneKey(c)));
    expect(out.byProfile['track:3']?.[LANE_NOISE_KEY]).toEqual(at(lives[LANE_NOISE]!.live, 'track:3', LANE_NOISE_KEY));
    expect(out.byProfile['track:3']?.[SHARE_KEY]).toEqual(at(lives[IN_LAP_SHARE]!.live, 'track:3', SHARE_KEY));
    expect(out.byProfile['track:3']?.[SHARE_NOISE_KEY]).toEqual(at(lives[IN_LAP_SHARE_NOISE]!.live, 'track:3', SHARE_NOISE_KEY));
  });

  it.each(IDS)('%s: refined = from scratch after a rewind', (id) => {
    const e = estimatorOf(id);
    const kept = routineStops(17_800).filter((s) => s.lap <= 4);
    const delta = { before: { pitStops: 5 }, after: { pitStops: kept.length }, rewound: { frameId: 450, at: 450 * 900 } } as unknown as EngineView['delta'];
    const rewound = raceView({ values: VALUES, stops: kept, laps: 6, delta });
    const fresh = raceView({ values: VALUES, stops: kept, laps: 6 });
    expect(runBoth(e, rewound).live).toEqual(runBoth(e, fresh).live);
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...raceView({ values: VALUES }), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    for (const id of IDS) expect(fromScratch(refinedCalculator(estimatorOf(id), { live: [...LIVE] }), view).known).toBe(false);
    expect(pitLossRefinedCalculator.compute(view).known).toBe(false);
  });
});
