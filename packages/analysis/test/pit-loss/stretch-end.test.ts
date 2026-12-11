// `pit-loss.stretchEnd` and its estimator `pit-loss.stretch-end` (simulator switch Task J; R94; C47, C62a, C62b, C86):
// where the pit-exit stretch ends, as the share of the out-lap's time before it (math §2.4, `outLapRemainderMs`), a
// track's entry with its own level (kind 1), declared from the track file's `defaults.pitStretchEndFraction` ± 0.03
// where it holds one (R85's file layer), else the research seed 0.10 ± 0.08; learned from every pit exit a session shows
// (`shared/pit-stretch`: a race stop's out-lap and a practice or qualifying garage out-lap alike), reading nothing
// earlier in the chain. Planted sessions only (`stretch-support.ts`); the planted shares are this file's own, never a
// research value as the model's output.
import fc from 'fast-check';
import { LEARN_HYPER_DEFAULTS, MINI_SECTORS, type EntryKey, type ParentRef, type ProfileId, type ProfileKind, type ValueRef } from '@pitwall/domain';
import { chainOrder, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { checkEstimator, type EstimatorCheck, type Simulated } from '../../../engine/test/support/estimator-properties.ts';
import type { Rng } from '../../../engine/src/util/rng.ts';
import { PIT_LOSS_ENTRIES } from '../../src/pit-loss/entries.ts';
import { PIT_LOSS_ESTIMATORS } from '../../src/pit-loss/estimators.ts';
import { PIT_STOP_ESTIMATORS } from '../../src/pit-stop/estimators.ts';
import { ALL_ENTRIES, entryOf, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import { lapScatter, STRETCH_END, STRETCH_END_KEY, stretchPopulation, stretchSlice, type PlantedExit } from './stretch-support.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { estimatorOf, gauss, keysOf } from './support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const POP: ProfileId = 'track:population';
const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];
const KINDS = ['race', 'practice', 'qualifying'] as const;

/**
 * The simulated world: the stretch's end per track `share` ± `between` (a track's own pit exit), its round level
 * `round`, its session level `session`; each clean lap's share before the boundary scatters by `lap` around its session's.
 */
const WORLD = { share: 0.1, between: 0.03, round: 0.008, session: 0.005, lap: 0.002 };

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];
const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const normalObs = (out: ReturnType<Estimator<unknown>['observe']>, r: ValueRef): Extract<Observation, { kind: 'normal' }> => {
  const o = out.values[r];
  if (o === undefined || o.kind !== 'normal') throw new Error(`no normal observation of ${r}`);
  return o;
};

/** The boundary segment a planted share lies at: the mini-sector boundary nearest it (at least the second). */
const segmentOf = (share: number): number => Math.max(2, Math.round(share * MINI_SECTORS));

/** The exits of a session of `kind`: a race's two stops and a garage out-lap (after a red flag), practice's and qualifying's garage out-laps. */
const exitsOf = (kind: (typeof KINDS)[number]): PlantedExit[] =>
  kind === 'race'
    ? [
        { car: 5, lap: 3, from: 'stop' },
        { car: 6, lap: 4, from: 'stop' },
        { car: 7, lap: 5, from: 'garage' },
      ]
    : [
        { car: 5, lap: 2, from: 'garage' },
        { car: 6, lap: 3, from: 'garage' },
        { car: 7, lap: 4, from: 'garage' },
      ];

/**
 * A track whose file lacks the stretch end holds its entry's `otherwise` (0.10 ± 0.08, R94) as its declared default, its
 * source naming no file (ruling Q4 a): a known value, yet no filed track (R85).
 */
const OTHERWISE = pv(0.1, 0.08, 0.08, { source: { kind: 'declared', from: 'research: the research seed' } });

/**
 * The track population's values the estimate reads as its parents (the catalogue's; the entry's own population value the
 * world's seed); the unfiled tracks' declared `otherwise` (tracks 5, 6 and the no-data check's new track 9998).
 */
const VALUES: ProfileValues = {
  [POP]: stretchPopulation({ value: WORLD.share, spread: 0.08 }),
  ...Object.fromEntries(['track:5', 'track:6', 'track:9998'].map((t) => [t, { [STRETCH_END_KEY]: OTHERWISE }])),
};

/** Arbitrary statistics as `measure` makes them: a session of any kind on one of the tracks with up to three exits at one planted share, its laps scattered around it. */
const statsOf = (e: Estimator<unknown>): fc.Arbitrary<unknown> =>
  fc
    .record({
      track: fc.constantFrom(...TRACKS),
      uid: fc.integer({ min: 0, max: 1_000_000 }),
      kind: fc.constantFrom(...KINDS),
      share: fc.double({ min: 0.04, max: 0.3, noNaN: true }),
      exits: fc.integer({ min: 0, max: 3 }),
    })
    .map((o) =>
      e.measure(
        stretchSlice({ uid: `g${o.uid}`, weekend: `gw${o.uid % 7}`, track: o.track, kind: o.kind, segment: segmentOf(o.share), share: o.share, lapShare: lapScatter(o.share), exits: exitsOf(o.kind).slice(0, o.exits) }),
        CTX,
      ),
    );

/** The no-data statistic of `profile`: a session on its track with no exit; the population's the empty statistic (it learns only from the tracks below it). */
const noDataOf =
  (e: Estimator<unknown>) =>
  (profile: ProfileId): unknown =>
    profile === POP ? e.empty : e.measure(stretchSlice({ uid: `nodata-${profile}`, track: profile, segment: 5, share: 0.1, exits: [] }), CTX);

/**
 * One draw of the world: four tracks with their own stretch end v_t; three sessions each (a race, a practice, a
 * qualifying, each its own round), each with its session value θ_s = v_t + u_W + u_S, its clean laps' shares θ_s ±
 * `WORLD.lap` per lap, and three exits (`exitsOf`) whose first crossing after the pit lane lies at the planted boundary.
 */
const world = (rng: Rng): Simulated => {
  const truth: Record<ProfileId, Record<EntryKey, number>> = {};
  const sessions: ReturnType<typeof stretchSlice>[] = [];
  for (const track of TRACKS) {
    const v = Math.min(0.25, Math.max(0.04, WORLD.share + WORLD.between * gauss(rng)));
    truth[track] = { [STRETCH_END_KEY]: v };
    KINDS.forEach((kind, k) => {
      const theta = v + WORLD.round * gauss(rng) + WORLD.session * gauss(rng);
      const lapShares = new Map<string, number>();
      for (let car = 0; car < 4; car++) for (let n = 1; n <= 5; n++) lapShares.set(`${car}/${n}`, theta + WORLD.lap * gauss(rng));
      sessions.push(
        stretchSlice({
          uid: `${track}-${kind}`,
          weekend: `${track}-w${k}`,
          round: `${track}-r${k}`,
          track,
          kind,
          segment: segmentOf(v),
          share: theta,
          lapShare: (car, n) => lapShares.get(`${car}/${n}`) ?? theta,
          exits: exitsOf(kind),
        }),
      );
    });
  }
  return { truth, sessions, values: VALUES };
};

/**
 * The parents entry-keys gives the estimator's keys: a track's own value its file value where its file holds one, else
 * the track population's (R85's file parent, `{ file: true }`, R94), its τs the population's same keys; the population's
 * a root.
 */
const expectedParents = (): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> =>
  Object.fromEntries(
    keysOf(STRETCH_END).map((key) => {
      const d = entryOf(key);
      if (d?.scope === 'population') return [key, { trackPopulation: null }];
      if (key === STRETCH_END_KEY) return [key, { track: { file: true }, trackPopulation: null }];
      return [key, { track: { profile: POP, key }, trackPopulation: null }];
    }),
  );

describe('the entry pit-loss.stretchEnd (R94; entry-keys "Added by the simulator switch")', () => {
  const entry = () => {
    const e = PIT_LOSS_ENTRIES.find((x) => x.key === STRETCH_END_KEY);
    if (e === undefined) throw new Error(`pit-loss declares no ${STRETCH_END_KEY}`);
    return e;
  };

  it('a track entry of every track profile: kind 1, a share in [0, 1], its estimator pit-loss.stretch-end, taught by every session kind', () => {
    const e = entry();
    expect(e).toMatchObject({ type: 'track', owner: 'pit-loss', estimator: STRETCH_END, unit: 'share', range: [0, 1], scope: 'each', kind: 1, between: true, conditions: [] });
    expect(e.holder).toBeUndefined();
    expect([...e.teaches].sort()).toEqual(['practice', 'qualifying', 'race']);
    expect(entryOf(STRETCH_END_KEY)).toBe(e);
  });

  it("its declared default: the track file's defaults.pitStretchEndFraction ± 0.03 where it holds one, else the research seed 0.10 ± 0.08", () => {
    const declared = entry().declared as { file?: string; field?: string; spread: number; from: { kind: string; note: string }; otherwise?: { value: { known: boolean; value?: number }; spread: number; from: { kind: string; note: string } } };
    expect(declared).toMatchObject({ file: 'track', field: 'defaults.pitStretchEndFraction', spread: 0.03, from: { kind: 'file' } });
    expect(declared.otherwise).toMatchObject({ value: { known: true, value: 0.1 }, spread: 0.08, from: { kind: 'research' } });
    expect(declared.otherwise?.from.note.length ?? 0).toBeGreaterThan(0);
  });

  it("its generated keys: its round and session τ on every track profile, the between spreads and R85's file layer on the track population", () => {
    const keys = keysOf(STRETCH_END);
    const own = [STRETCH_END_KEY, `${STRETCH_END_KEY}.tauRound`, `${STRETCH_END_KEY}.tauSession`];
    const population = [
      `${STRETCH_END_KEY}.tauBetween`,
      `${STRETCH_END_KEY}.tauRound.tauBetween`,
      `${STRETCH_END_KEY}.tauSession.tauBetween`,
      `${STRETCH_END_KEY}.fileCorrection`,
      `${STRETCH_END_KEY}.fileTauBetween`,
    ];
    expect([...keys].sort()).toEqual([...own, ...population].sort());
    for (const k of own) expect(entryOf(k)?.scope, k).toBe('each');
    for (const k of population) expect(entryOf(k), k).toMatchObject({ scope: 'population', holder: POP, estimator: STRETCH_END });
    // a share's file correction is an added log-odds (R85), neutral 0
    const correction = entryOf(`${STRETCH_END_KEY}.fileCorrection`);
    expect(correction).toMatchObject({ unit: 'logOdds', range: [-3, 3] });
    expect(correction !== undefined && 'value' in correction.declared ? correction.declared.value : undefined).toMatchObject({ known: true, value: 0 });
    for (const k of keys) expect(ALL_ENTRIES.filter((x) => x.key === k), k).toHaveLength(1);
  });
});

describe('the estimator pit-loss.stretch-end (R94; C62a, C86)', () => {
  it('declares its entries, its measurement, no reads and its parents', () => {
    const e = estimatorOf(STRETCH_END);
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(STRETCH_END).sort());
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    // it reads nothing earlier in the chain
    expect(e.reads).toEqual([]);
    expect(e.levelReads ?? []).toEqual([]);
    expect(e.kind).toBe('quick');
    expect(e.parents).toEqual(expectedParents());
  });

  it("chain order: it reads nothing, so it follows no other estimator's output", () => {
    const own = new Set(PIT_LOSS_ESTIMATORS.map((x) => x.id));
    const order = chainOrder([...PIT_STOP_ESTIMATORS, ...PIT_LOSS_ESTIMATORS]).map((x) => x.id);
    expect(order.filter((id) => own.has(id))).toContain(STRETCH_END);
    expect(PIT_LOSS_ESTIMATORS.filter((x) => x.reads.includes(STRETCH_END)).map((x) => x.id)).toEqual([]);
  });

  it("checkEstimator: algebra, fold, no data → its parent ± spread and the population's τs, recovery of the planted stretch ends, observe sensitivities (C86; R61, R85)", () => {
    const e = estimatorOf(STRETCH_END);
    const check: EstimatorCheck<unknown> = {
      gen: statsOf(e),
      simulate: world,
      noData: noDataOf(e),
      values: VALUES,
      // R85: tracks 3 and 4 filed at the world's centre, the no-data check's new track 9999 at 0.14 (the log-odds file
      // path); tracks 5, 6 and the new track 9998 unfiled, holding the entry's otherwise (the population path, Q4 a)
      fileValues: { 'track:3': { [STRETCH_END_KEY]: WORLD.share }, 'track:4': { [STRETCH_END_KEY]: WORLD.share }, 'track:9999': { [STRETCH_END_KEY]: 0.14 } },
      newProfiles: { track: ['track:9999', 'track:9998'] },
      entries: ALL_ENTRIES,
      zeroPoints: ZERO_POINTS,
      draws: 100,
      runs: 50,
    };
    checkEstimator(e, check);
  }, 600_000);
});

describe("a session's observation: its pit exits' share before the stretch's end (R94)", () => {
  const e = () => estimatorOf(STRETCH_END);
  const read = lookup(VALUES);
  const r = ref('track:3', STRETCH_END_KEY);
  const observe = (o: Parameters<typeof stretchSlice>[0]) => e().observe(e().measure(stretchSlice(o), CTX), read, CTX);

  it('three race stops leaving the pit lane before a boundary at 0.137 of the lap: the observation is 0.137', () => {
    const o = normalObs(observe({ uid: 's1', track: 'track:3', segment: 7, share: 0.137, lapShare: lapScatter(0.137), exits: exitsOf('race').slice(0, 2) }), r);
    expect(o.value).toBeCloseTo(0.137, 4);
    expect(o.variance).toBeGreaterThan(0);
    expect(Number.isFinite(o.variance)).toBe(true);
  });

  it("practice's and qualifying's garage out-laps are measured as a race's stops are: the same observation", () => {
    const plan = { segment: 6, share: 0.118, lapShare: lapScatter(0.118) } as const;
    const race = normalObs(observe({ uid: 's2', track: 'track:3', kind: 'race', ...plan, exits: [{ car: 5, lap: 3, from: 'stop' }, { car: 6, lap: 4, from: 'stop' }] }), r);
    for (const kind of ['practice', 'qualifying'] as const) {
      const garage = normalObs(observe({ uid: 's2', track: 'track:3', kind, ...plan, exits: [{ car: 5, lap: 3, from: 'garage' }, { car: 6, lap: 4, from: 'garage' }] }), r);
      expect(garage.value, kind).toBeCloseTo(race.value, 9);
    }
  });

  it('a session with no pit exit gives no observation', () => {
    expect(observe({ uid: 's3', track: 'track:3', segment: 5, share: 0.1, exits: [] }).values[r]).toBeUndefined();
  });

  it("exits at different boundaries (Q5 a): the session's value the median of their shares, its variance the mean of their variances", () => {
    // boundaries at 0.10 (segment 5), 0.16 (segment 8) and 0.25 (segment 12): their median 0.16, their mean 0.17
    const plan = {
      track: 'track:3' as ProfileId,
      kind: 'practice' as const,
      segment: 5,
      share: 0.1,
      lapShare: lapScatter(0.1),
      more: [
        { segment: 8, share: 0.16, lapShare: lapScatter(0.16, 0.004) },
        { segment: 12, share: 0.25, lapShare: lapScatter(0.25, 0.006) },
      ],
    };
    const exits = [
      { car: 5, lap: 2, from: 'garage', segment: 5 },
      { car: 6, lap: 3, from: 'garage', segment: 8 },
      { car: 7, lap: 4, from: 'garage', segment: 12 },
    ] as const;
    const all = normalObs(observe({ uid: 's5', ...plan, exits }), r);
    const one = exits.map((x) => normalObs(observe({ uid: 's5', ...plan, exits: [x] }), r));
    expect(one.map((o) => o.value)).toEqual([expect.closeTo(0.1, 4), expect.closeTo(0.16, 4), expect.closeTo(0.25, 4)]);
    expect(all.value).toBeCloseTo(0.16, 4);
    expect(all.variance / (one.reduce((s, o) => s + o.variance, 0) / one.length)).toBeCloseTo(1, 9);
  });

  it('another planted boundary moves the observation with it', () => {
    const a = normalObs(observe({ uid: 's4', track: 'track:3', segment: 5, share: 0.1, lapShare: lapScatter(0.1), exits: exitsOf('practice') }), r);
    const b = normalObs(observe({ uid: 's4', track: 'track:3', segment: 9, share: 0.18, lapShare: lapScatter(0.18), exits: exitsOf('practice') }), r);
    expect(a.value).toBeCloseTo(0.1, 4);
    expect(b.value).toBeCloseTo(0.18, 4);
  });
});
