// `pit-stop-refined` (race model Plan 2 E1 on M8; math §3, §3.2, §12; R24a, R30, R35, R62; C31, C39, C43, C62a): the
// one owner of `pit-stop`'s refined values, the union of its four estimators' `refined:<id>` outputs. Only the kind-1
// values (stop time, σ_stop, repair, release gap) of the driver roles the association names move; their τs and the
// populations pass through unchanged.
import { describe, expect, it } from 'vitest';
import { known, type Association, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { chainOrder, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import { PIT_STOP_ESTIMATORS, PIT_STOP_REFINED, pitStopRefinedCalculator, refinedCalculator, refinedId, roundCalculator, roundId, type PitStopRefined } from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { fromScratch, learned } from '../shared/refine/support.ts';
import { DRIVER_ODDS, JITTER_MS, LEVEL_MS, LEVEL_ODDS, merged, repairValues } from './mixture.ts';
import { AI, KEYS, LIVE, num, PERSON, populationValues, raceSlice, RELEASE_GAP_MS, REPAIR_MS, SEATS, type Stop } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = chainOrder(PIT_STOP_ESTIMATORS as readonly AnyEstimator[]);

/** The association of the live race: the simulation's seats (AI 1–5, the person in slot 4). */
const ASSOCIATION: Association = {
  track: 'track:3',
  car: SEATS.map((s) => s.car),
  tyre: {},
  aiDriver: SEATS.map((s) => s.ai ?? null),
  humanDriver: SEATS.map((s) => s.human ?? null),
};
const DRIVERS: readonly ProfileId[] = [...AI, PERSON];

/** Each driver role's kind-1 entry's learned value, total spread and τs (on logs: their levelUnit). */
const LEARNED: Readonly<Record<EntryKey, { value: (d: ProfileId) => number; total: number; tauRound: number; tauSession: number; log: boolean }>> = {
  [REPAIR_MS]: { value: () => 5200, total: 400, tauRound: 0.1, tauSession: 0.2, log: true },
  [RELEASE_GAP_MS]: { value: () => 1500, total: 200, tauRound: 0.1, tauSession: 0.2, log: true },
};

/**
 * The run snapshot's values: every driver the association names with its values, its stop odds (R87) and their τs, track
 * 3's stop mixture with its τs, the populations as declared.
 */
const VALUES: ProfileValues = (() => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = { ...(merged(populationValues(), repairValues()) as Record<ProfileId, Record<EntryKey, ProfileValue>>) };
  for (const d of DRIVERS) {
    const byKey: Record<EntryKey, ProfileValue> = { ...out[d] };
    for (const key of KEYS) {
      const l = LEARNED[key]!;
      byKey[key] = learned(l.value(d), l.total);
      byKey[`${key}.tauRound`] = learned(l.tauRound, 0);
      byKey[`${key}.tauSession`] = learned(l.tauSession, 0);
    }
    for (const key of DRIVER_ODDS) {
      byKey[`${key}.tauRound`] = learned(0.2, 0);
      byKey[`${key}.tauSession`] = learned(0.2, 0);
    }
    out[d] = byKey;
  }
  const track: Record<EntryKey, ProfileValue> = { ...out['track:3'] };
  for (const key of [...LEVEL_ODDS, ...LEVEL_MS, JITTER_MS]) {
    track[`${key}.tauRound`] = learned(0.2, 0);
    track[`${key}.tauSession`] = learned(0.3, 0);
  }
  out['track:3'] = track;
  return out;
})();

/** This race's view: its stops (a race slice's projection), the profiles, no basis (C39). */
const raceView = (stops: readonly Stop[], o: { delta?: EngineView['delta'] } = {}): EngineView => {
  const slice = raceSlice({ ref: 'live', seats: SEATS, stops, laps: 12 });
  const view = engineView({
    history: slice.projection as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: {} } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, basis: undefined };
};

/** Every round and refined calculator in chain order, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<PitStopRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: LIVE }), { ...view, outputs }));
  }
  const out = pitStopRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`pit-stop-refined unknown: ${out.reason}`);
  return out.value;
};

describe('pit-stop-refined (M8: unitRefinedCalculator over the four estimators)', () => {
  it("reads each estimator's refined output and the decisions", () => {
    expect(pitStopRefinedCalculator.id).toBe(PIT_STOP_REFINED);
    expect(pitStopRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS.map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1); its τs and the populations unchanged (kind 3)', () => {
    const out = runUnit(raceView([]));
    for (const d of DRIVERS) {
      for (const key of KEYS) {
        const l = LEARNED[key]!;
        const v = out.byProfile[d]?.[key];
        const x = l.value(d);
        expect(num(v), `${d} ${key}`).toBeCloseTo(x, 6);
        const k = l.log ? x : 1; // a log level's τs act on the value's log (levelScale)
        const widened = Math.sqrt(l.total ** 2 + (k * l.tauRound) ** 2 + (k * l.tauSession) ** 2);
        expect(Math.abs((v?.total ?? 0) / widened - 1), `${d} ${key}: total ${v?.total}, widened ${widened}`).toBeLessThan(0.02);
        for (const suffix of ['tauRound', 'tauSession']) expect(out.byProfile[d]?.[`${key}.${suffix}`], `${d} ${key}.${suffix}`).toEqual(VALUES[d]?.[`${key}.${suffix}`]);
      }
    }
    for (const p of ['driver:ai-population', 'driver:defaults']) {
      for (const [k, v] of Object.entries(VALUES[p] ?? {})) expect(out.byProfile[p]?.[k], `${p} ${k}`).toEqual(v);
    }
  });

  it("the person's own stops move no AI driver's value (the cut)", () => {
    const human: Stop[] = [2, 4, 6].map((lap) => ({ slot: 4, lap, stationaryMs: 2400 }));
    const none = runUnit(raceView([]));
    const humanOnly = runUnit(raceView(human));
    for (const d of AI) for (const key of [...KEYS, ...DRIVER_ODDS]) expect(humanOnly.byProfile[d]?.[key], `${d} ${key}`).toEqual(none.byProfile[d]?.[key]);
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    const all: Stop[] = [0, 1, 4].flatMap((slot) => [2, 4, 6, 8].map((lap) => ({ slot, lap, stationaryMs: (slot === 4 ? 2500 : 3320) + 60 * lap })));
    const kept = all.filter((s) => s.lap <= 4);
    const rewound = raceView(kept, { delta: { before: { pitStops: all.length }, after: { pitStops: kept.length }, rewound: { frameId: 5 * 300_000, at: 5 * 300_000 } } as unknown as EngineView['delta'] });
    expect(runUnit(rewound)).toEqual(runUnit(raceView(kept)));
  });

  it("track 3's stop levels unknown in the snapshot (a declared default no source holds): the race's stops observe nothing, every refined value is the one without them, no throw (task K; C3, C62a)", () => {
    const values = merged(VALUES, { 'track:3': Object.fromEntries(LEVEL_MS.map((k) => [k, pv(null, 0)])) });
    const at = (stops: readonly Stop[]): EngineView => {
      const view = raceView(stops);
      return { ...view, profiles: known({ snapshot: 'S', association: ASSOCIATION, values }, 0) };
    };
    const stops: Stop[] = [0, 1, 4].flatMap((slot) => [2, 4, 6].map((lap) => ({ slot, lap, stationaryMs: slot === 4 ? 2500 : 3320 })));
    const repair: Stop = { slot: 0, lap: 8, stationaryMs: 3320 + 7000, damage: 'repair' };
    expect(() => runUnit(at([...stops, repair]))).not.toThrow();
    expect(runUnit(at([...stops, repair]))).toEqual(runUnit(at([])));
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...raceView([]), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(pitStopRefinedCalculator.compute(view).known).toBe(false);
  });
});
