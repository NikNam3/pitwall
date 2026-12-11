// `incident-rates`' refined values (race model Plan 2 E16 on M8; math §3, §3.2; R24a, R30, R35, R43; C31, C39, C41, C43):
// each estimator through M8's round and refined calculators with its spec (`INCIDENT_RATES_LIVE`), and the unit's
// `incident-rates-refined` as the union of their live values.
import { known, type Known, type ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { INCIDENT_RATES_ESTIMATORS, INCIDENT_RATES_LIVE } from '../../src/incident-rates/estimators.ts';
import { incidentRatesRefinedCalculator } from '../../src/incident-rates/refined.ts';
import { rateSessionValue, refinedCalculator, sessionValue, refinedId, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../src/shared/refine/index.ts';
import { chain, raceOf, runAt, viewAt, type Race } from '../mistakes/race.ts';
import { association, fromScratch, learned, NU_NORMAL, num } from '../shared/refine/support.ts';
import { BIG_MISTAKE, BIG_MISTAKE_KEY, BIG_MISTAKE_SIZE, estimatorOf, RETIREMENT, RETIREMENT_KEY, SIGMA_KEY, SIZE_KEY, SIZE_SPREAD } from './support.ts';

const ALL = [RETIREMENT, BIG_MISTAKE, BIG_MISTAKE_SIZE, SIZE_SPREAD] as const;

const est = (id: string): Estimator<unknown> => estimatorOf(INCIDENT_RATES_ESTIMATORS, id);
const specOf = (id: string): Parameters<typeof refinedCalculator>[1] => {
  const spec = INCIDENT_RATES_LIVE[id];
  if (spec === undefined) throw new Error(`no refined spec for ${id}`);
  // the requested M8 change: liveFrom's statistic also takes the live slice (see the E16 report)
  return spec as Parameters<typeof refinedCalculator>[1];
};
const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};
const at = (values: DeepReadonly<ProfileValues>, profile: string, key: string): DeepReadonly<ProfileValue> => {
  const v = values[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in the output`);
  return v;
};

/** The learned values of AI drivers 5 and 6 and the populations: each entry with its own τs (R61), learned under ν `NU_NORMAL`. */
const LEARNED = {
  [RETIREMENT_KEY]: { v: learned(0.003, 0.001), round: 0.3, session: 0.4 },
  [BIG_MISTAKE_KEY]: { v: learned(0.004, 0.0015), round: 0.3, session: 0.4 },
  [SIZE_KEY]: { v: learned(12_000, 2_000), round: 1_500, session: 2_500 },
  [SIGMA_KEY]: { v: learned(0.3, 0.05), round: 0.15, session: 0.2 },
} as const;
const driverEntries = (): Record<string, ProfileValue> =>
  Object.fromEntries(
    Object.entries(LEARNED).flatMap(([key, l]) => [
      [key, l.v],
      [`${key}.tauRound`, learned(l.round, 0)],
      [`${key}.tauSession`, learned(l.session, 0)],
    ]),
  );
const VALUES: ProfileValues = {
  'driver:ai:5': driverEntries(),
  'driver:ai:6': driverEntries(),
  'driver:ai-population': driverEntries(),
  'driver:defaults': driverEntries(),
};

/** A race of two AI cars (AI drivers 5 and 6, car-driver spans open); car 0 loses `lossMs` in lap 5 (none: no loss). */
const raceWith = (o: { laps?: number; lossMs?: number } = {}): Race =>
  raceOf({
    runs: [
      { car: 0, startAt: 1_000, laps: o.laps ?? 10, delays: o.lossMs === undefined ? [] : [{ lap: 5, segment: 20, ms: o.lossMs }] },
      { car: 1, startAt: 46_000, laps: o.laps ?? 10 },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }])],
  });

/** The race's view at `t` as a refined calculator sees it: the profiles (pooled setting), F6's output from scratch. */
const viewOf = (race: Race, t?: number, delta?: EngineView['delta']): EngineView => {
  const v = viewAt(race, t, delta);
  const session = { ...v.live.session, settings: { ...v.live.session.settings, raceLength: 'unknown' as const } };
  const base = { ...v, live: { ...v.live, session }, profiles: known({ snapshot: 'S', association: association(), values: VALUES }, 0) } as EngineView;
  return { ...base, outputs: new Map([['mistakes', runAt(base)]]) };
};

/** Runs `round:<id>` then `refined:<id>` on `view`, as the scheduler hands them on. */
const runBoth = (e: Estimator<unknown>, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, specOf(e.id)), withRound);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs: new Map([...withRound.outputs, [refinedId(e.id), liveOut]]) };
};

describe('with no basis and no live data the refined value is the learned value widened by its levels (kind 1; R35, R43)', () => {
  const view = viewOf(raceWith({ laps: 0 }), 0);

  for (const [id, key] of [
    [RETIREMENT, RETIREMENT_KEY],
    [BIG_MISTAKE, BIG_MISTAKE_KEY],
  ] as const) {
    it(`${id}: the count level's rateSessionValue of the learned rate with no observation`, () => {
      const l = LEARNED[key];
      const expected = rateSessionValue(l.v, l.v.total ** 2, { tauRound: l.round, tauSession: l.session, nu: NU_NORMAL }, [], 'new');
      const got = at(runBoth(est(id), view).live.live, 'driver:ai:5', key);
      expect(num(got)).toBeCloseTo(num(expected), 12);
      expect(got.total).toBeCloseTo(expected.total, 12);
      expect(got.total).toBeGreaterThan(l.v.total);
    });
  }

  it(`${BIG_MISTAKE_SIZE}: the learned size, its spread widened by its round and session τ (t predictive)`, () => {
    const l = LEARNED[SIZE_KEY];
    const got = at(runBoth(est(BIG_MISTAKE_SIZE), view).live.live, 'driver:ai:5', SIZE_KEY);
    expect(num(got)).toBeCloseTo(num(l.v), 6);
    expect(got.total / Math.sqrt(l.v.total ** 2 + l.round ** 2 + l.session ** 2)).toBeCloseTo(1, 2);
  });

  it(`${SIZE_SPREAD}: the learned log spread through sessionValue on the log scale (levelScale: dimensionless), no observation (Q2 A)`, () => {
    const l = LEARNED[SIGMA_KEY];
    const expected = sessionValue(l.v, l.v.total ** 2, { tauRound: l.round, tauSession: l.session, nu: NU_NORMAL, scale: { unit: 'log' } }, [], 'new');
    const got = at(runBoth(est(SIZE_SPREAD), view).live.live, 'driver:ai:5', SIGMA_KEY);
    expect(num(got)).toBeCloseTo(num(expected), 9);
    expect(got.total).toBeCloseTo(expected.total, 9);
    expect(got.total).toBeGreaterThan(l.v.total);
  });

  it('every population value passes through unchanged (R24a, R30)', () => {
    for (const [id, key] of [
      [RETIREMENT, RETIREMENT_KEY],
      [BIG_MISTAKE, BIG_MISTAKE_KEY],
      [BIG_MISTAKE_SIZE, SIZE_KEY],
      [SIZE_SPREAD, SIGMA_KEY],
    ] as const) {
      expect(at(runBoth(est(id), view).live.live, 'driver:ai-population', key)).toEqual(LEARNED[key].v);
    }
  });
});

describe('this session moves the driver levels (R35; C43: F6 through liveFrom)', () => {
  it("a big own loss of AI driver 5 lifts its big-mistake chance above its learned value and pulls its size toward the loss; AI driver 6's chance does not rise", () => {
    const view = viewOf(raceWith({ lossMs: 15_000 }));
    const rate = runBoth(est(BIG_MISTAKE), view).live.live;
    expect(num(at(rate, 'driver:ai:5', BIG_MISTAKE_KEY))).toBeGreaterThan(num(LEARNED[BIG_MISTAKE_KEY].v));
    expect(num(at(rate, 'driver:ai:6', BIG_MISTAKE_KEY))).toBeLessThanOrEqual(num(LEARNED[BIG_MISTAKE_KEY].v));
    const size = num(at(runBoth(est(BIG_MISTAKE_SIZE), view).live.live, 'driver:ai:5', SIZE_KEY));
    expect(size).toBeGreaterThan(12_000);
    expect(size).toBeLessThan(15_000);
  });

  for (const id of ALL) {
    it(`${id}: its refined calculator reads only what it declares (C41: the guarded view does not throw)`, () => {
      const e = est(id);
      const view = viewOf(raceWith({ lossMs: 9_000 }));
      const roundOut = roundCalculator(e).compute(view);
      const calc = refinedCalculator(e, specOf(id));
      const guarded = guardedView({ ...view, outputs: new Map([...view.outputs, [roundId(id), roundOut]]) }, calc.reads, { unit: calc.id });
      expect(fromScratch(calc, guarded).known).toBe(true);
    });
  }
});

describe('a log spread unknown in the run snapshot (simulator switch, task K; C3, C62a)', () => {
  /** `view` with AI driver 5's log spread `sigma` in the snapshot (unknown: a declared default no source holds). */
  const withSigma = (view: EngineView, sigma: ProfileValue): EngineView => ({
    ...view,
    profiles: known({ snapshot: 'S', association: association(), values: { ...VALUES, 'driver:ai:5': { ...driverEntries(), [SIGMA_KEY]: sigma } } }, 0),
  });
  const sizeOf = (view: EngineView, driver: string) => at(runBoth(est(BIG_MISTAKE_SIZE), view).live.live, driver, SIZE_KEY);

  it(`${BIG_MISTAKE_SIZE}: AI driver 5's big loss observes nothing, its refined size the one without the loss; no throw`, () => {
    const loss = viewOf(raceWith({ lossMs: 15_000 }));
    const none = viewOf(raceWith());
    // with its log spread known the loss moves its size
    expect(sizeOf(withSigma(loss, LEARNED[SIGMA_KEY].v), 'driver:ai:5')).not.toEqual(sizeOf(withSigma(none, LEARNED[SIGMA_KEY].v), 'driver:ai:5'));
    expect(() => sizeOf(withSigma(loss, pv(null, 0)), 'driver:ai:5')).not.toThrow();
    expect(sizeOf(withSigma(loss, pv(null, 0)), 'driver:ai:5')).toEqual(sizeOf(withSigma(none, pv(null, 0)), 'driver:ai:5'));
  });
});

describe('rewinds and the unit calculator (C31, C33)', () => {
  for (const id of ALL) {
    it(`${id}: refined = from scratch after a rewind`, () => {
      const race = raceWith({ lossMs: 9_000 });
      const t = race.laps.filter((l) => l.lapNumber === 6).at(-1)?.completedAt ?? 0;
      const fresh = viewOf(race, t);
      const rewound = viewOf(race, t, { ...fresh.delta, rewound: { frameId: t, at: t } });
      expect(runBoth(est(id), rewound).live).toEqual(runBoth(est(id), fresh).live);
    });
  }

  it("incident-rates-refined is M8's unit calculator over the four estimators' refined outputs", () => {
    const reads = incidentRatesRefinedCalculator.reads.flatMap((d) => (typeof d === 'object' ? [d.calculator] : []));
    expect(reads.sort()).toEqual(ALL.map(refinedId).sort());
  });
});
