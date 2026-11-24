// `tyre-pace-refined` (race model Plan 2 E3 on M8; math §3, §3.2; R24a, R30, R80; C31, C33, C39, C43, C62a): the one
// owner of `tyre-pace`'s refined values, the union of its three estimators' `refined:<id>` outputs. Every value is kind
// 3 (a game statement or what one fixes: no level, never refined), so with or without this session's laps each refined
// value is the run snapshot's own.
import { describe, expect, it } from 'vitest';
import { known, type Association, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { chainOrder, createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId, TYRE_PACE_ESTIMATORS, TYRE_PACE_LIVE, TYRE_PACE_REFINED, tyrePaceRefinedCalculator, type TyrePaceRefined } from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { learned } from '../shared/refine/support.ts';
import { C3, CODE, CURVE_KEYS, curveOf, FRESH_OFFSET, fuelValues, LIVE, LOSS_SCALE, merged, num, OFFSET, scaleRace, SCALE_TRACK, SLICKS, tyreOf, tyreValues } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = (): AnyEstimator[] => chainOrder(TYRE_PACE_ESTIMATORS as readonly AnyEstimator[]);

/** The live race's association: ten AI cars, the soft allocation's compounds plus the inter and the wet. */
const ASSOCIATION: Association = {
  track: SCALE_TRACK,
  car: Array.from({ length: 10 }, (_, c) => `car:${Math.floor(c / 2)}`),
  tyre: { [CODE.C3]: tyreOf(CODE.C3), [CODE.C4]: tyreOf(CODE.C4), [CODE.C5]: tyreOf(CODE.C5), [CODE.inter]: tyreOf(CODE.inter), [CODE.wet]: tyreOf(CODE.wet) },
  aiDriver: Array.from({ length: 10 }, (_, c) => `driver:ai:${c + 1}`),
  humanDriver: Array.from({ length: 10 }, () => null),
};

/** Each slick's learned values: its offset, its curve, its scale (pooled and every setting's copy). */
const VALUES: ProfileValues = (() => {
  const own: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const code of SLICKS) {
    const byKey: Record<EntryKey, ProfileValue> = {};
    byKey[FRESH_OFFSET] = code === CODE.C3 ? learned(0, 0) : learned(OFFSET[code] as number, 0.001);
    CURVE_KEYS.forEach((k, i) => (byKey[k] = learned(curveOf(code)[i] as number, 20)));
    byKey[LOSS_SCALE] = learned(1.3, 0.08);
    for (const rl of ['veryShort', 'short', 'medium', 'mediumLong', 'long', 'full']) byKey[`${LOSS_SCALE}#${rl}`] = learned(rl === 'mediumLong' ? 0.8 : 1.3, 0.1);
    own[tyreOf(code)] = byKey;
  }
  return merged(tyreValues(), fuelValues(), own);
})();

/** This race's view: its laps (a simulated race's projection), the profiles, no basis (C39). */
const raceView = (o: { laps?: boolean; delta?: EngineView['delta']; upTo?: number } = {}): EngineView => {
  const slice = scaleRace({ ref: 'live', rng: createRng(7) });
  const laps = o.laps === false ? [] : slice.projection.laps.filter((l) => o.upTo === undefined || l.lapNumber <= o.upTo);
  const stints = o.laps === false ? [] : slice.projection.stints;
  const view = engineView({
    history: { ...slice.projection, laps, stints } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: {} } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, basis: undefined };
};

/** Every round and refined calculator in chain order, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<TyrePaceRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), refinedCalculator(e, { live: TYRE_PACE_LIVE }).compute({ ...view, outputs }));
  }
  const out = tyrePaceRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`tyre-pace-refined unknown: ${out.reason}`);
  return out.value;
};

/** Every tyre-pace value of the estimators' entries in `values`, by profile. */
const ownedBy = (values: ProfileValues): [ProfileId, EntryKey, ProfileValue][] => {
  const keys = new Set(ESTIMATORS().flatMap((e) => [...e.entries]));
  return Object.entries(values).flatMap(([p, byKey]) => Object.entries(byKey).filter(([k]) => keys.has(k.split('#')[0] as EntryKey) || keys.has(k)).map(([k, v]) => [p, k, v] as [ProfileId, EntryKey, ProfileValue]));
};

describe('tyre-pace-refined (M8: unitRefinedCalculator over the three estimators)', () => {
  it("live tags: the estimator table's row (laps)", () => {
    expect([...TYRE_PACE_LIVE]).toEqual([...LIVE]);
  });

  it("reads each estimator's refined output and the decisions", () => {
    expect(tyrePaceRefinedCalculator.id).toBe(TYRE_PACE_REFINED);
    expect(tyrePaceRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it('with no basis and no live data every refined value is the learned value, unchanged (kind 3: no level)', () => {
    const out = runUnit(raceView({ laps: false }));
    const owned = ownedBy(VALUES);
    expect(owned.length).toBeGreaterThan(30);
    for (const [p, k, v] of owned) expect(out.byProfile[p]?.[k], `${p} ${k}`).toEqual(v);
  });

  it("no level, never refined: this race's laps move no value (R24a, R30: in a run only kind-1 levels move)", () => {
    const out = runUnit(raceView());
    for (const [p, k, v] of ownedBy(VALUES)) expect(out.byProfile[p]?.[k], `${p} ${k}`).toEqual(v);
  });

  it('C3 stays 0 exactly in the run', () => {
    expect(num(runUnit(raceView()).byProfile[C3]?.[FRESH_OFFSET])).toBe(0);
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    const full = raceView();
    const kept = raceView({ upTo: 15 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 15_500, at: 15 * 90_000 } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...raceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(tyrePaceRefinedCalculator.compute(view).known).toBe(false);
  });
});
