// E15 (race model Plan 2; M8's refinement; math §3, §3.2; R24a, R30, R35, R43, R62, R68; C31, C39, C43): the refined
// values of `race-hazard`'s entries. `race-hazard-refined` is M8's `unitRefinedCalculator` over the four estimators;
// each estimator runs through M8's round and refined calculators. Only the kind-1 values of the track the role names
// move (the hazards on the log-rate, the durations in logs); kind-3 and population values pass through.
import type { EntryKey, Known, ProfileId, ProfileValue, Span } from '@pitwall/domain';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import type { DeepReadonly, EngineView, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { RACE_HAZARD_ESTIMATORS } from '../../src/race-hazard/estimators.ts';
import {
  RACE_HAZARD_REFINED,
  raceHazardRefinedCalculator,
  raceHazardScDurationNoiseRefined,
  raceHazardScDurationRefined,
  raceHazardScRefined,
  raceHazardVscDurationNoiseRefined,
  raceHazardVscDurationRefined,
  raceHazardVscRefined,
  type RaceHazardRefined,
} from '../../src/race-hazard/refined.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';

/** The unit's exported refined calculators, by export name. */
const REFINED_CALCULATORS = {
  raceHazardScRefined,
  raceHazardVscRefined,
  raceHazardScDurationRefined,
  raceHazardVscDurationRefined,
  raceHazardScDurationNoiseRefined,
  raceHazardVscDurationNoiseRefined,
};
import { fromScratch, learned, merged, refineView } from '../shared/refine/support.ts';
import { IDS, SC, SC_LAPS, SC_NOISE, VSC, VSC_LAPS, VSC_NOISE, declaredValues, framesOf, lapsWith, periodSpan } from './estimator-support.ts';
import { levelsOutputs } from './pace-support.ts';

const NU = 1000;
const tFactor = NU / (NU - 2);

/** track:3's learned values: each moving value and its τs, learned under ν 1000 (R25a); the rest declared. */
const LEARNED = {
  [`${SC}#full`]: { value: 0.012, total: 0.004, tauRound: 0.3, tauSession: 0.4 },
  [`${VSC}#full`]: { value: 0.01, total: 0.005, tauRound: 0.2, tauSession: 0.35 },
  [SC_LAPS]: { value: 3.2, total: 0.6, tauRound: 0.15, tauSession: 0.2 },
  [VSC_LAPS]: { value: 1.8, total: 0.4, tauRound: 0.1, tauSession: 0.25 },
  // Q4 A: the scatters, kind 1 in logs
  [SC_NOISE]: { value: 0.8, total: 0.2, tauRound: 0.1, tauSession: 0.2 },
  [VSC_NOISE]: { value: 0.6, total: 0.15, tauRound: 0.12, tauSession: 0.18 },
} as const;

const VALUES: ProfileValues = merged(declaredValues(['track:3']), {
  'track:3': Object.fromEntries(
    Object.entries(LEARNED).flatMap(([key, l]) => [
      [key, learned(l.value, l.total, { nu: NU })],
      [`${key}.tauRound`, learned(l.tauRound, 0, { nu: NU })],
      [`${key}.tauSession`, learned(l.tauSession, 0, { nu: NU })],
    ]),
  ),
});

/**
 * A live full-length race on track 3: the leader's `laps` laps and these session-phase spans (closed, in the
 * projection); the upstream `session-levels.levels` outputs R83's estimators read (T_s, R88; run5 revision §2.2) at 90 s.
 */
const raceView = (o: { laps: number; spans?: Span[]; delta?: EngineView['delta'] }): EngineView => {
  const spans = o.spans ?? [];
  const view = refineView({ kind: 'race', raceLength: 'full', laps: lapsWith(o.laps, spans), values: VALUES, outputs: levelsOutputs('track:3', 90_000), ...(o.delta !== undefined && { delta: o.delta }) });
  return { ...view, history: { ...view.history, spans: { ...view.history.spans, 'session-phase-race': spans } } };
};

/** Every estimator's round and refined calculators, then `race-hazard-refined`, as the scheduler hands them on. */
const refined = (view: EngineView): DeepReadonly<RaceHazardRefined> => {
  let outputs = new Map(view.outputs);
  for (const e of RACE_HAZARD_ESTIMATORS ?? []) {
    const round = roundCalculator(e).compute({ ...view, outputs });
    outputs = new Map([...outputs, [roundId(e.id), round]]);
    const live = fromScratch(refinedCalculator(e, { live: ['laps'] }), { ...view, outputs });
    outputs = new Map([...outputs, [refinedId(e.id), live]]);
  }
  const out = raceHazardRefinedCalculator.compute({ ...view, outputs }) as Known<DeepReadonly<RaceHazardRefined>>;
  if (!out.known) throw new Error(`race-hazard-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<RaceHazardRefined>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in race-hazard-refined`);
  return v;
};
const num = (v: DeepReadonly<ProfileValue>): number => (v.value.known ? v.value.value : Number.NaN);

describe('race-hazard-refined (M8 unitRefinedCalculator over the four estimators)', () => {
  it("reads each estimator's refined calculator", () => {
    expect(raceHazardRefinedCalculator.id).toBe(RACE_HAZARD_REFINED);
    for (const id of Object.values(IDS)) expect(raceHazardRefinedCalculator.reads).toContainEqual({ calculator: refinedId(id) });
  });

  it('with no basis and no live data the refined value is the learned value widened by its levels (kind 1)', () => {
    const out = refined(raceView({ laps: 0 }));
    for (const [key, l] of Object.entries(LEARNED)) {
      const v = at(out, 'track:3', key);
      // on the level's scale (log-rate, logs): x · √((t / x)² + τ_W² + τ_S² · ν / (ν − 2)) back in the entry's unit
      const expected = l.value * Math.sqrt((l.total / l.value) ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);
      expect(num(v)).toBeCloseTo(l.value, 9);
      expect(v.total / expected).toBeCloseTo(1, 6);
    }
  });

  it('with no basis and no live data the kind-3 values and the population pass through unchanged', () => {
    const out = refined(raceView({ laps: 0 }));
    for (const key of [`${SC}#full.tauRound`, `${SC}#full.tauSession`, `${SC_LAPS}.tauRound`, `${VSC_LAPS}.tauSession`]) {
      expect(at(out, 'track:3', key)).toEqual(VALUES['track:3']?.[key]);
    }
    for (const key of [SC, VSC, SC_LAPS, `${SC}.tauBetween`, `${SC_LAPS}.tauBetween`]) {
      const v = out.byProfile['track:population']?.[key];
      if (v !== undefined) expect(v).toEqual(VALUES['track:population']?.[key]);
    }
  });

  it("a live full race's SCs move this session's full-setting SC rate up and its SC duration toward theirs (R68)", () => {
    // 20 laps, three 5-lap SCs: 0.15 SCs per lap against the learned 0.012, 5 laps against the learned 3.2
    const spans = [1, 7, 13].map((fromLap, id) => {
      const f = framesOf({ fromLap, laps: 5 });
      return periodSpan('SC', f.startFrame, f.endFrame, id);
    });
    const out = refined(raceView({ laps: 20, spans }));
    expect(num(at(out, 'track:3', `${SC}#full`))).toBeGreaterThan(LEARNED[`${SC}#full`].value);
    expect(num(at(out, 'track:3', SC_LAPS))).toBeGreaterThan(LEARNED[SC_LAPS].value);
    // no VSC in 20 laps: the VSC rate moves down, never up
    expect(num(at(out, 'track:3', `${VSC}#full`))).toBeLessThanOrEqual(LEARNED[`${VSC}#full`].value);
  });

  it('refined = from scratch after a rewind', () => {
    const all = [1, 12].map((fromLap, id) => {
      const f = framesOf({ fromLap, laps: 3 });
      return periodSpan('SC', f.startFrame, f.endFrame, id);
    });
    const kept = all.slice(0, 1);
    const rewound = raceView({
      laps: 8,
      spans: kept,
      delta: { before: { laps: 20 }, after: { laps: 8 }, rewound: { frameId: 800, at: 800 * 900 } } as unknown as EngineView['delta'],
    });
    const fresh = raceView({ laps: 8, spans: kept });
    expect(refined(rewound)).toEqual(refined(fresh));
  });

  // B5FIX (C89 review of batch 5, finding 1; C41): with profiles and session-phase spans in the projection, each of the
  // unit's exported refined calculators reads only what it declares (its measure reads `spans:session-phase-race`)
  for (const [name, calc] of Object.entries(REFINED_CALCULATORS)) {
    it(`${name}: reads only what it declares, with profiles (C41: the guarded view does not throw)`, () => {
      const f = framesOf({ fromLap: 3, laps: 2 });
      const view = raceView({ laps: 10, spans: [periodSpan('SC', f.startFrame, f.endFrame, 0)] });
      const e = RACE_HAZARD_ESTIMATORS.find((x) => refinedId(x.id) === calc.id);
      if (e === undefined) throw new Error(`no estimator of ${calc.id}`);
      const roundOut = roundCalculator(e).compute(view);
      const guarded = guardedView({ ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) }, calc.reads, { unit: calc.id });
      expect(fromScratch(calc, guarded).known).toBe(true);
    });
  }

  it('no profiles: race-hazard-refined is unknown (C3)', () => {
    const view = { ...raceView({ laps: 0 }), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(raceHazardRefinedCalculator.compute(view).known).toBe(false);
  });
});
