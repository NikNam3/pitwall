// `imperfection`'s estimator (race model Plan 2 E18; math §2.7, §3.2, §8.1; design §8, §11; R60, R61, R62; C31, C43,
// C62a, C86): `imperfection.distribution`, the block of a driver role's small-mistake scale and shape (kind 1 both,
// levels on the log), robust over the raw per-mini-sector losses of F6's one detector against the driver's own
// reference (C43), per session, pooled through `perSessionPooled`; it reads the pace chain (review F8). Held to the
// declarations of P0's catalogue and entry-keys §3, and to the row's own rules: live through `liveFrom` `mistakes`,
// "no negative losses", "neutralised and traffic losses never enter", AI drivers and persons alike by their role frames
// (R60). `checkEstimator` waits for the supervisor's ruling on the distribution's family and statistic (E18 report,
// open questions): its `simulate` would decide them.
import { known, type EntryKey, type ParentRef, type ProfileKind } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { IMPERFECTION_BLOCKS } from '../../src/imperfection/entries.ts';
import { IMPERFECTION_ESTIMATORS, IMPERFECTION_LIVE } from '../../src/imperfection/estimators.ts';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import { liveSlice } from '../../src/shared/refine/index.ts';
import { chain, endOf, PACE_MS, raceOf, runAt, viewAt, type Delay } from '../mistakes/race.ts';
import {
  AI5,
  AI6,
  associationOf,
  CTX,
  declaredRead,
  DISTRIBUTION,
  estimatorOf,
  observedOf,
  observedRefs,
  PACE_CHAIN,
  PERSON,
  raceSlice,
  ref,
  SCALE_KEY,
  SHAPE_KEY,
  type SimCar,
} from './support.ts';

const est = (): Estimator<unknown> => estimatorOf(IMPERFECTION_ESTIMATORS, DISTRIBUTION);

const measured = (slice: DeepReadonly<SessionSlice>): unknown => est().measure(slice, CTX);
const observe = (slice: DeepReadonly<SessionSlice>): ReturnType<Estimator<unknown>['observe']> => est().observe(est().measure(slice, CTX), declaredRead, CTX);

// ---------------------------------------------------------------------------------------------------------------------
// The declarations (P0's catalogue; entry-keys §3)

/** The keys of the catalogue that name `id` as their estimator, without per-setting copies. */
const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((d) => d.estimator === id && !d.key.includes('#')).map((d) => d.key);

/** Entry-keys §3: a kind-1 driver value and its τs shrink toward the same key of their population; the populations' own keys and every between spread are roots. */
const parentsOf = (key: EntryKey): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const shrinking = (k: EntryKey) => ({ aiDriver: { profile: 'driver:ai-population', key: k }, person: { profile: 'driver:defaults', key: k }, aiPopulation: null, driverDefaults: null });
  const root = { aiPopulation: null, driverDefaults: null };
  return {
    [key]: shrinking(key),
    [`${key}.tauRound`]: shrinking(`${key}.tauRound`),
    [`${key}.tauSession`]: shrinking(`${key}.tauSession`),
    [`${key}.tauRound.tauBetween`]: root,
    [`${key}.tauSession.tauBetween`]: root,
    [`${key}.tauBetween`]: root,
  };
};

describe('the declarations (P0 catalogue; entry-keys §3; design §8)', () => {
  it('the unit holds exactly one estimator, the block imperfection.distribution', () => {
    expect((IMPERFECTION_ESTIMATORS ?? []).map((e) => e.id)).toEqual([DISTRIBUTION]);
  });

  it("its entries are the catalogue's (scale, shape and their τs), its parents entry-keys §3's, version 1, unit imperfection", () => {
    const e = est();
    expect(e.unit).toBe('imperfection');
    expect([...e.entries].sort()).toEqual(catalogueKeys(DISTRIBUTION).sort());
    expect(e.entries).toEqual(expect.arrayContaining([SCALE_KEY, SHAPE_KEY]));
    expect(e.parents).toEqual({ ...parentsOf(SCALE_KEY), ...parentsOf(SHAPE_KEY) });
    expect(e.version).toBe(1);
    expect(e.isolatedBy.trim().length).toBeGreaterThan(0);
  });

  it("it is a block: scale and shape solved together, with the catalogue's reason (C62a)", () => {
    expect(est().blockBecause).toBe(IMPERFECTION_BLOCKS[DISTRIBUTION]);
  });

  it('it keeps the raw losses per session: a quick estimator (design §8, C31.1)', () => {
    expect(est().kind).toBe('quick');
  });

  it("it reads the pace chain: driver-pace.offset and its reads (review F8); no level read", () => {
    expect(est().reads).toEqual(expect.arrayContaining([...PACE_CHAIN]));
    expect(est().levelReads ?? []).toEqual([]);
  });

  it("its refined calculator runs on miniSectors and reads this session through liveFrom mistakes (C43: one detector)", () => {
    const spec = IMPERFECTION_LIVE?.[DISTRIBUTION];
    expect(spec?.live).toEqual(expect.arrayContaining(['miniSectors']));
    expect(spec?.liveFrom?.unit).toBe('mistakes');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The row's own rules: which of F6's losses enter (math §2.7; design §11)

/** Car 0 (AI driver 5) and car 1 (AI driver 6), 10 laps each, 45 s apart; `over` changes car 0, `uid` names the session. */
const twoCars = (over: Partial<SimCar> = {}, o: { sc?: { from: number; to: number }; finishAt?: number; uid?: string } = {}): DeepReadonly<SessionSlice> =>
  raceSlice({
    cars: [{ car: 0, startAt: 1_000, laps: 10, ...over }, { car: 1, startAt: 46_000, laps: 10 }],
    association: associationOf([AI5, AI6]),
    uid: o.uid ?? 'same',
    ...(o.sc !== undefined && { sc: o.sc }),
    ...(o.finishAt !== undefined && { finishAt: o.finishAt }),
  });

/** Small own losses (under F6's 5 s) of car 0 in laps 7–9. */
const LATE_LOSSES = [
  { lap: 7, segment: 12, ms: 600 },
  { lap: 8, segment: 30, ms: 1_200 },
  { lap: 9, segment: 4, ms: 900 },
];

describe('neutralised and traffic losses never enter (F6 classes only; C43)', () => {
  // an SC from the start of lap 7 to the flag: every later mini-sector of both cars is neutralised (F6)
  const scFrom = 1_000 + 6 * PACE_MS;
  const finishAt = 1_000 + 12 * PACE_MS;
  const sc = { from: scFrom, to: finishAt + 1 };

  it('losses under an SC change nothing of the statistic', () => {
    expect(closeTo(measured(twoCars({ delays: LATE_LOSSES }, { sc, finishAt })), measured(twoCars({}, { sc, finishAt })))).toBe(true);
  });

  it('control: the same losses on a green track do change it', () => {
    expect(closeTo(measured(twoCars({ delays: LATE_LOSSES }, { finishAt })), measured(twoCars({}, { finishAt })))).toBe(false);
  });

  /** Car 1 (AI driver 6) 400 ms behind car 0 (AI driver 5) at every line, or 45 s apart; car 1 loses `delays`. */
  const follower = (gapMs: number, delays: readonly Delay[] = []): DeepReadonly<SessionSlice> =>
    raceSlice({
      cars: [
        { car: 0, startAt: 1_000, laps: 10 },
        { car: 1, startAt: 1_000 + gapMs, laps: 10, delays },
      ],
      association: associationOf([AI5, AI6]),
      uid: 'same',
    });
  // 300 ms in lap 6: the follower is still within F6's 1 s traffic gap afterwards (700 ms)
  const TRAFFIC_LOSS = [{ lap: 6, segment: 20, ms: 300 }];

  it('a loss F6 classifies traffic (within 1 s behind another car) changes nothing of the statistic', () => {
    expect(closeTo(measured(follower(400, TRAFFIC_LOSS)), measured(follower(400)))).toBe(true);
  });

  it('control: the same loss with the cars apart does change it', () => {
    expect(closeTo(measured(follower(45_000, TRAFFIC_LOSS)), measured(follower(45_000)))).toBe(false);
  });
});

describe('no negative losses (ε ≥ 0, math §2.7)', () => {
  // in the last lap, so no later reference rests on the segment (F6's reference: the last clean laps before it)
  const faster = (ms: number): DeepReadonly<SessionSlice> => twoCars({ delays: [{ lap: 10, segment: 20, ms: -ms }] });

  it('a mini-sector faster than the reference enters as no negative loss: how much faster changes nothing', () => {
    expect(closeTo(measured(faster(300)), measured(faster(900)))).toBe(true);
  });

  it('control: how much slower does change it', () => {
    expect(closeTo(measured(faster(-300)), measured(faster(-900)))).toBe(false);
  });
});

describe('AI drivers and persons alike by their role frames (R60; C39)', () => {
  /** Car 0: AI driver 5 to lap 4, then the person; `delays` its losses. */
  const handover = (delays: readonly Delay[]): DeepReadonly<SessionSlice> =>
    raceSlice({
      cars: [
        { car: 0, startAt: 1_000, laps: 10, delays, roles: [{ role: 'ai', fromLap: 1 }, { role: 'human', fromLap: 5 }] },
        { car: 1, startAt: 46_000, laps: 10 },
      ],
      association: associationOf([AI5, AI6], [PERSON, null]),
      uid: 'same',
    });

  it("losses while the person drives are the person's: the AI driver's observation is as without them", () => {
    const withLosses = observe(handover(LATE_LOSSES));
    const without = observe(handover([]));
    expect(observedRefs(withLosses)).toEqual(expect.arrayContaining([ref(PERSON, SCALE_KEY)]));
    expect(closeTo(observedOf(withLosses, AI5), observedOf(without, AI5))).toBe(true);
    expect(closeTo(observedOf(withLosses, PERSON), observedOf(without, PERSON))).toBe(false);
  });

  it("another car's losses never move a driver's observation", () => {
    const base = observe(twoCars());
    const otherLoses = observe(
      raceSlice({
        cars: [{ car: 0, startAt: 1_000, laps: 10 }, { car: 1, startAt: 46_000, laps: 10, delays: LATE_LOSSES }],
        association: associationOf([AI5, AI6]),
        uid: 'same',
      }),
    );
    expect(closeTo(observedOf(otherLoses, AI5), observedOf(base, AI5))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// One detector (C43; M8 `liveFrom`): the live statistic from F6's output = measure of the live slice

describe("measure = F6's losses over the slice; live through liveFrom mistakes (C43; M8)", () => {
  const race = raceOf({
    runs: [
      { car: 0, startAt: 1_000, laps: 8, delays: [{ lap: 4, segment: 10, ms: 700 }, { lap: 5, segment: 22, ms: 9_000 }, { lap: 6, segment: 33, ms: 1_500 }] },
      { car: 1, startAt: 46_000, laps: 8, delays: [{ lap: 6, segment: 5, ms: 400 }, { lap: 7, segment: 40, ms: -300 }] },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }, { kind: 'human', at: 46_000 + 4 * PACE_MS }])],
  });
  const association = associationOf([AI5, AI6], [null, PERSON]);
  const liveView = (t: number): EngineView => ({ ...viewAt(race, t), profiles: known({ snapshot: 'S', association, values: {} }, 0) });
  const times = [...new Set(race.crossings.map((c) => c.at))].filter((_, i) => i % 3 === 0).concat(endOf(race));

  it('statistic(mistakes\' output, the live slice) equals measure(the live slice) at every third crossing of a race', () => {
    const e = est();
    const statistic = IMPERFECTION_LIVE?.[DISTRIBUTION]?.liveFrom?.statistic;
    expect(statistic).toBeTypeOf('function');
    for (const t of times) {
      const view = liveView(t);
      const slice = liveSlice(view);
      const live = statistic?.(runAt(view), slice);
      const m = e.measure(slice, { ...CTX, config: view.config });
      if (!closeTo(live, m)) throw new Error(`at ${t}: the live statistic ${JSON.stringify(live)} differs from measure ${JSON.stringify(m)}`);
    }
  }, 120_000);

  it("the race's observation names AI driver 5 and the person who drove car 1 then, by role frames", () => {
    const refs = observedRefs(est().observe(est().measure(liveSlice(liveView(endOf(race))), CTX), declaredRead, CTX));
    expect(refs).toEqual(expect.arrayContaining([ref(AI5, SCALE_KEY), ref(PERSON, SCALE_KEY)]));
  });
});
