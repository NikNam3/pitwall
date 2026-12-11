// `imperfection`'s refined values (race model Plan 2 E18 on M8; math §3, §3.2; R24a, R30, R35, R62; review K5; C31,
// C39, C41, C43): `imperfection.distribution` through M8's round and refined calculators with its spec
// (`IMPERFECTION_LIVE`: `miniSectors`, `liveFrom` `mistakes`), and the unit's `imperfection-refined` as the union of
// their live values. Both entries are kind 1 with their levels on the log (`levelUnit: 'dimensionless'`, review K5).
import { known, type Known, type ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { IMPERFECTION_ESTIMATORS, IMPERFECTION_LIVE } from '../../src/imperfection/estimators.ts';
import { imperfectionRefinedCalculator } from '../../src/imperfection/refined.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, sessionValue, type LiveOutput, type RoundOutput } from '../../src/shared/refine/index.ts';
import { chain, raceOf, runAt, viewAt, type Delay, type Race } from '../mistakes/race.ts';
import { association, fromScratch, learned, NU_NORMAL, num } from '../shared/refine/support.ts';
import { C3_CODE, DISTRIBUTION, dryView, estimatorOf, paceChainValues, SCALE_KEY, SHAPE_KEY, TYRE } from './support.ts';

const est = (): Estimator<unknown> => estimatorOf(IMPERFECTION_ESTIMATORS, DISTRIBUTION);
const specOf = (): Parameters<typeof refinedCalculator>[1] => {
  const spec = IMPERFECTION_LIVE?.[DISTRIBUTION];
  if (spec === undefined) throw new Error(`no refined spec for ${DISTRIBUTION}`);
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

/** The learned values of AI drivers 5 and 6 and the populations: each entry with its own τs on the log (R61), learned under ν `NU_NORMAL`. */
const LEARNED = {
  [SCALE_KEY]: { v: learned(250, 60), round: 0.2, session: 0.3 },
  [SHAPE_KEY]: { v: learned(1.2, 0.3), round: 0.15, session: 0.25 },
} as const;
const driverEntries = (): Record<string, ProfileValue> =>
  Object.fromEntries(
    Object.entries(LEARNED).flatMap(([key, l]) => [
      [key, l.v],
      [`${key}.tauRound`, learned(l.round, 0)],
      [`${key}.tauSession`, learned(l.session, 0)],
    ]),
  );
const DRIVERS = ['driver:ai:5', 'driver:ai:6', 'driver:ai-population', 'driver:defaults'];
/** The run snapshot's values: the imperfection entries, and the pace chain the estimator reads (review F8) at its declared defaults. */
const VALUES: ProfileValues = (() => {
  const pace = paceChainValues([...DRIVERS, 'car:0', 'car:1', 'car:population', TYRE, 'tyre:population', 'track:3', 'track:population']);
  const out: Record<string, Record<string, ProfileValue>> = Object.fromEntries(Object.entries(pace).map(([p, v]) => [p, { ...v }]));
  for (const d of DRIVERS) out[d] = { ...(out[d] ?? {}), ...driverEntries() };
  return out;
})();

/**
 * Small own losses (under F6's 5 s) of car 0 in every lap from 4, in different mini-sectors: 0.3–2.6 s, varied so a
 * gamma fit exists (equal losses have none; round-2 ruling Q2) and spread like a gamma of shape about 2, so the fit's
 * scale (about 560 ms) lies well above the learned 250 ms (0.6–1.4 s would fit a shape near 12 and a scale near 80 ms).
 */
const OWN_LOSSES: Delay[] = [300, 1_800, 700, 2_600, 1_100, 500].map((ms, i) => ({ lap: 4 + i, segment: ((4 + i) * 7) % 50, ms }));

/** A race of two AI cars (AI drivers 5 and 6, car-driver spans open), 45 s apart; car 0 loses `delays`. */
const raceWith = (o: { laps?: number; delays?: readonly Delay[] } = {}): Race =>
  raceOf({
    runs: [
      { car: 0, startAt: 1_000, laps: o.laps ?? 10, delays: o.delays ?? [] },
      { car: 1, startAt: 46_000, laps: o.laps ?? 10 },
    ],
    spans: [...chain('car-driver', { car: 0 }, [{ kind: 'ai', at: 0 }]), ...chain('car-driver', { car: 1 }, [{ kind: 'ai', at: 0 }])],
  });

/** The race's view at `t` as a refined calculator sees it: a dry weather list, the profiles (pooled setting), F6's output from scratch. */
const viewOf = (race: Race, t?: number, delta?: EngineView['delta']): EngineView => {
  const v = dryView(viewAt(race, t, delta));
  const session = { ...v.live.session, settings: { ...v.live.session.settings, raceLength: 'unknown' as const } };
  const base = { ...v, live: { ...v.live, session }, profiles: known({ snapshot: 'S', association: association({ tyre: { [C3_CODE]: TYRE } }), values: VALUES }, 0) } as EngineView;
  return { ...base, outputs: new Map([['mistakes', runAt(base)]]) };
};

/** Runs `round:<id>` then `refined:<id>` on `view`, as the scheduler hands them on. */
const runBoth = (e: Estimator<unknown>, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, specOf()), withRound);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs: new Map([...withRound.outputs, [refinedId(e.id), liveOut]]) };
};

describe('with no basis and no live data the refined value is the learned value widened by its levels (kind 1; R35, R62)', () => {
  const view = viewOf(raceWith({ laps: 0 }), 0);

  for (const key of [SCALE_KEY, SHAPE_KEY] as const) {
    it(`${key}: the learned value through sessionValue on the log scale (levelScale: dimensionless, review K5), no observation`, () => {
      const l = LEARNED[key];
      const expected = sessionValue(l.v, l.v.total ** 2, { tauRound: l.round, tauSession: l.session, nu: NU_NORMAL, scale: { unit: 'log' } }, [], 'new');
      const got = at(runBoth(est(), view).live.live, 'driver:ai:5', key);
      expect(num(got)).toBeCloseTo(num(expected), 9);
      expect(got.total).toBeCloseTo(expected.total, 9);
      expect(got.total).toBeGreaterThan(l.v.total);
    });
  }

  it('every population value passes through unchanged (R24a, R30)', () => {
    for (const key of [SCALE_KEY, SHAPE_KEY] as const) {
      expect(at(runBoth(est(), view).live.live, 'driver:ai-population', key)).toEqual(LEARNED[key].v);
    }
  });
});

describe('this session moves the driver levels (R35; C43: F6 through liveFrom)', () => {
  it("own losses of 0.3–2.6 s of AI driver 5 in every lap lift its scale above its learned 250 ms, and above AI driver 6's (no losses)", () => {
    const live = runBoth(est(), viewOf(raceWith({ delays: OWN_LOSSES }))).live.live;
    const five = num(at(live, 'driver:ai:5', SCALE_KEY));
    expect(five).toBeGreaterThan(num(LEARNED[SCALE_KEY].v));
    expect(five).toBeGreaterThan(num(at(live, 'driver:ai:6', SCALE_KEY)));
  });

  it('its refined calculator reads only what it declares (C41: the guarded view, with profiles, does not throw)', () => {
    const e = est();
    const view = viewOf(raceWith({ delays: OWN_LOSSES }));
    const roundOut = roundCalculator(e).compute(view);
    const calc = refinedCalculator(e, specOf());
    const guarded = guardedView({ ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) }, calc.reads, { unit: calc.id });
    expect(fromScratch(calc, guarded).known).toBe(true);
  });
});

describe('rewinds and the unit calculator (C31, C33)', () => {
  it(`${DISTRIBUTION}: refined = from scratch after a rewind`, () => {
    const race = raceWith({ delays: OWN_LOSSES });
    const t = race.laps.filter((l) => l.lapNumber === 6).at(-1)?.completedAt ?? 0;
    const fresh = viewOf(race, t);
    const rewound = viewOf(race, t, { ...fresh.delta, rewound: { frameId: t, at: t } });
    expect(runBoth(est(), rewound).live).toEqual(runBoth(est(), fresh).live);
  });

  it("imperfection-refined is M8's unit calculator over the estimator's refined output", () => {
    const reads = imperfectionRefinedCalculator.reads.flatMap((d) => (typeof d === 'object' ? [d.calculator] : []));
    expect(reads).toEqual([refinedId(DISTRIBUTION)]);
  });
});
