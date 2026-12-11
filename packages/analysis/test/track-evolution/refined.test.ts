// `track-evolution-refined` (race model Plan 2 E4 on M8; math §3, §3.2; R24a, R30, R35, R36, R45, R68; C31, C33, C39,
// C41, C43, C62a): the one owner of `track-evolution`'s refined values, the union of `refined:track-evolution.fuel-evolution`.
// Kind 1: `track-evolution.evolution` of the track the association names (in a full race its `#full` copy, R68); it
// starts from its learned value widened by its round and session levels (level unit: the entry's) and this race's laps
// move it, the one level of the evolution term (R36). Kind 2 (γ, every setting's copy), every τ and the population pass
// through unchanged.
import { describe, expect, it } from 'vitest';
import { known, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues } from '@pitwall/engine/readers';
import {
  refinedCalculator,
  refinedId,
  roundCalculator,
  roundId,
  TRACK_EVOLUTION_ESTIMATORS,
  TRACK_EVOLUTION_LEVEL_CALCULATORS,
  TRACK_EVOLUTION_LIVE,
  TRACK_EVOLUTION_REFINED,
  trackEvolutionRefinedCalculator,
  type TrackEvolutionRefined,
} from '../../src/index.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, NU_NORMAL } from '../shared/refine/support.ts';
import { evoSession, EVOLUTION, FUEL_EFFECT, LIVE, LIVE_T_MS, LIVE_TRACK, merged, num, perSetting, RACE_LENGTHS, valuesFor } from './support.ts';

type AnyEstimator = Estimator<unknown>;

const ESTIMATORS = (): AnyEstimator[] => [...((TRACK_EVOLUTION_ESTIMATORS as readonly AnyEstimator[] | undefined) ?? [])];

/** The kind-1 value's learned value, total and τs (entry unit: % of lap per lap). */
type Level = { value: number; total: number; tauRound: number; tauSession: number };
const EVO: Level = { value: -0.0001, total: 0.00003, tauRound: 0.0001, tauSession: 0.00015 };
const GAMMA = { value: 28, total: 3 } as const;
const tFactor = NU_NORMAL / (NU_NORMAL - 2);
/** A level's widening on the entry's scale: √(total² + τ_W² + τ_S² · ν / (ν − 2)). */
const widened = (l: Level): number => Math.sqrt(l.total ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);

/** Track 3's learned γ and evolution (pooled and every setting's copy; evolution's with its τs) over everything `valuesFor` holds. */
const valuesWith = (evo: Level = EVO): ProfileValues =>
  merged(
    valuesFor(),
    perSetting(LIVE_TRACK, FUEL_EFFECT, () => learned(GAMMA.value, GAMMA.total)),
    perSetting(LIVE_TRACK, EVOLUTION, () => learned(evo.value, evo.total)),
    ...[EVOLUTION, ...RACE_LENGTHS.map((rl) => `${EVOLUTION}#${rl}`)].map((key) => ({ [LIVE_TRACK]: { [`${key}.tauRound`]: learned(evo.tauRound, 0), [`${key}.tauSession`]: learned(evo.tauSession, 0) } })),
  );
const VALUES = valuesWith();

/** This race's view on track 3: its laps (a simulated race at evolution `evolution`), the profiles, no basis (C39). */
const raceView = (o: { laps?: boolean; delta?: EngineView['delta']; upTo?: number; values?: ProfileValues; evolution?: number } = {}): EngineView => {
  const slice = evoSession({ ref: 'live', kind: 'race', track: LIVE_TRACK, tMs: LIVE_T_MS, rng: createRng(7), evolution: o.evolution ?? EVO.value, gamma: GAMMA.value, noiseMs: 80 });
  const laps = o.laps === false ? [] : slice.projection.laps.filter((l) => o.upTo === undefined || l.lapNumber <= o.upTo);
  const stints = o.laps === false ? [] : slice.projection.stints.filter((s) => o.upTo === undefined || s.firstLap <= o.upTo);
  const view = engineView({
    history: { ...slice.projection, laps, stints } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: {} } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: slice.association, values: o.values ?? VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, basis: undefined };
};

/** The round and refined calculators, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<TrackEvolutionRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: TRACK_EVOLUTION_LIVE }), { ...view, outputs }));
  }
  const out = trackEvolutionRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`track-evolution-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<TrackEvolutionRefined>, p: ProfileId, k: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[p]?.[k];
  if (v === undefined) throw new Error(`no ${p}|${k} in track-evolution-refined`);
  return v;
};

/** The values that never move in a run: γ (every setting's copy), every τ and between spread of the unit, on track 3 and the population. */
const fixedOf = (values: ProfileValues): [ProfileId, EntryKey, ProfileValue][] =>
  [LIVE_TRACK, 'track:population'].flatMap((p) =>
    Object.entries(values[p] ?? {})
      .filter(([k]) => k.startsWith(FUEL_EFFECT) || (k.startsWith(EVOLUTION) && k.includes('.tau')) || (p === 'track:population' && k.startsWith('track-evolution.')))
      .map(([k, v]) => [p, k, v] as [ProfileId, EntryKey, ProfileValue]),
  );

describe('track-evolution-refined (M8: unitRefinedCalculator over fuel-evolution)', () => {
  it("live tags: the estimator table's row (laps)", () => {
    expect([...(TRACK_EVOLUTION_LIVE ?? [])]).toEqual([...LIVE]);
  });

  it("reads the estimator's refined output and the decisions", () => {
    expect(trackEvolutionRefinedCalculator.id).toBe(TRACK_EVOLUTION_REFINED);
    expect(ESTIMATORS().length).toBe(1);
    expect(trackEvolutionRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it("registers the estimator's round and refined calculator (TRACK_EVOLUTION_LEVEL_CALCULATORS)", () => {
    const ids = (TRACK_EVOLUTION_LEVEL_CALCULATORS ?? []).map((c) => c.id);
    expect(ESTIMATORS().length).toBe(1);
    for (const e of ESTIMATORS()) {
      expect(ids).toContain(roundId(e.id));
      expect(ids).toContain(refinedId(e.id));
    }
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1: the full-setting evolution)', () => {
    const v = at(runUnit(raceView({ laps: false })), LIVE_TRACK, `${EVOLUTION}#full`);
    expect(num(v)).toBeCloseTo(EVO.value, 12);
    expect(v.total / widened(EVO), `total ${v.total}`).toBeCloseTo(1, 4);
  });

  it('with no basis and no live data γ (kind 2, every setting’s copy), every τ and the population pass through unchanged', () => {
    const out = runUnit(raceView({ laps: false }));
    const fixed = fixedOf(VALUES);
    expect(fixed.filter(([p, k]) => p === LIVE_TRACK && k.startsWith(FUEL_EFFECT)).length).toBe(1 + RACE_LENGTHS.length);
    for (const [p, k, v] of fixed) {
      const got = out.byProfile[p]?.[k];
      if (p === LIVE_TRACK) expect(got, `${p} ${k}`).toEqual(v);
      else if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
    }
  });

  it("this race's laps move the evolution term's one level (R36): learned −0.01 %, the race at +0.03 % of lap per lap, the full-setting evolution rises", () => {
    const none = runUnit(raceView({ laps: false }));
    const moved = runUnit(raceView({ evolution: 0.0003 }));
    expect(num(at(moved, LIVE_TRACK, `${EVOLUTION}#full`))).toBeGreaterThan(num(at(none, LIVE_TRACK, `${EVOLUTION}#full`)) + 0.0001);
  });

  it("this race's laps move no γ (kind 2, inside the evolution term: R45), no τ and no population value (R24a, R30)", () => {
    const out = runUnit(raceView({ evolution: 0.0003 }));
    for (const [p, k, v] of fixedOf(VALUES)) {
      const got = out.byProfile[p]?.[k];
      if (got !== undefined) expect(got, `${p} ${k}`).toEqual(v);
    }
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    const full = raceView();
    const kept = raceView({ upTo: 12 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: (12 * LIVE_T_MS) / 10, at: 12 * LIVE_T_MS } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  // batch 5's lesson 2 (C41): with profiles, each registered refined calculator reads only what it declares (every
  // projection list and machine its measure reads through liveSlice)
  it('each refined calculator reads only what it declares, with profiles (C41: the guarded view does not throw)', () => {
    const view = raceView();
    let outputs = new Map(view.outputs);
    const calcs = TRACK_EVOLUTION_LEVEL_CALCULATORS ?? [];
    expect(calcs.filter((c) => c.id.startsWith('refined:')).length).toBe(1);
    for (const calc of calcs) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = fromScratch(calc, guarded) as { known: boolean };
      if (calc.id.startsWith('refined:')) expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...raceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(trackEvolutionRefinedCalculator.compute(view).known).toBe(false);
  });
});
