// `session-levels-refined` (race model Plan 2 E5, E8 on M8; math §3, §3.2; R24a, R30, R35, R45; C31, C33, C39, C41,
// C43, C62a): the one owner of `session-levels`' refined values, the union of its estimators' `refined:<id>` outputs
// (M8's `unitRefinedCalculator`). E5's τ_S (`session-levels.base.tauSession`) is kind 3, each track's own and the
// global one on the track population, with the spread of log τ_S between tracks (R61): a run never moves any of them,
// with or without basis or live laps. E8's T (`session-levels.base`) is kind 1, the field's term: with no basis and no
// live laps its refined value is the learned value widened by its levels (its track's τ_W and τ_S on the `pctLap`
// scale, `levelScale`); this session's laps move its session level, the basis its round level. τ_W, δ_diff (kind 2)
// and the population's values never move (R24a, R30).
import { describe, expect, it } from 'vitest';
import { carDriverSpans, carId, known, weekendPhaseSpans, type EntryKey, type ProfileId, type ProfileValue, type Span } from '@pitwall/domain';
import { type DeepReadonly, type EngineView, type Estimator, type ProfileValues, type StoredSession } from '@pitwall/engine/readers';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { SESSION_LEVELS_ESTIMATORS } from '../../src/session-levels/estimators.ts';
import { SESSION_LEVELS_LEVEL_CALCULATORS, SESSION_LEVELS_LIVE, SESSION_LEVELS_REFINED, sessionLevelsRefinedCalculator, type SessionLevelsRefined } from '../../src/session-levels/refined.ts';
import { basisOf, fromScratch, seatOf } from '../shared/refine/support.ts';
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import { levelScale, sessionValue } from '../../src/shared/refine/index.ts';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import {
  AI_POPULATION,
  associationOf,
  BASE,
  BASE_BETWEEN,
  DELTA,
  declaredPv,
  fieldValues,
  learnedPv,
  LEVELS_ID,
  mergeValues,
  num,
  pushRound,
  pushSlice,
  TAU_S,
  TAU_S_BETWEEN,
  TAU_SESSION_ID,
  TAU_W,
  TAU_W_BETWEEN,
  TRACK_POPULATION,
  type PushSession,
} from './support.ts';

type AnyEstimator = Estimator<unknown>;

/** The unit's own list, in its own order (supervisor ruling, round 2 Req 3: the chain order over every feature is M7a's; tau-session reads E4's estimator, outside the unit). */
const ESTIMATORS = (): AnyEstimator[] => [...((SESSION_LEVELS_ESTIMATORS ?? []) as readonly AnyEstimator[])];

/** This practice session (its laps at a field level 1 % off) and a round of basis sessions. */
const [LIVE_PRACTICE, LIVE_QUALIFYING] = pushRound({ round: 'live', practice: 0.01, qualifying: -0.01 }) as [PushSession, PushSession];

/** E8's entries in the snapshot: T of track 3 (90 s ± 80 ms) and its τ_W (0.3 %), the global T, τ_W and their between spreads, δ_diff. */
const OTHERS: ProfileValues = {
  'track:3': { [BASE]: learnedPv(90_000, 80), [TAU_W]: learnedPv(0.003, 0.001) },
  [TRACK_POPULATION]: { [TAU_W]: learnedPv(0.0021, 0.001), [TAU_W_BETWEEN]: learnedPv(0.4, 0.2), [BASE_BETWEEN]: learnedPv(15_000, 5000), [BASE]: learnedPv(95_000, 8000) },
  [AI_POPULATION]: { [DELTA]: learnedPv(-0.0008, 0.0002) },
};

/** E8's values no run moves (kinds 2 and 3, and the populations' values; R24a, R30). */
const FIXED_REFS: readonly [ProfileId, EntryKey][] = [
  ['track:3', TAU_W],
  [TRACK_POPULATION, TAU_W],
  [TRACK_POPULATION, TAU_W_BETWEEN],
  [TRACK_POPULATION, BASE_BETWEEN],
  [TRACK_POPULATION, BASE],
  [AI_POPULATION, DELTA],
];

/** This session's track. */
const TRACK: ProfileId = 'track:3';

/** The snapshot's values: the field's learned values, track 3's τ_S learned at 0.6 % ± 0.1 %, the global τ_S at 0.5 % ± 0.1 % and their between spread 0.3 ± 0.1, the unit's other entries. */
const VALUES: ProfileValues = mergeValues(fieldValues(), OTHERS, {
  [TRACK]: { [TAU_S]: learnedPv(0.006, 0.001) },
  [TRACK_POPULATION]: { [TAU_S]: learnedPv(0.005, 0.001), [TAU_S_BETWEEN]: learnedPv(0.3, 0.1) },
});

/** Every τ_S value of the snapshot (track 3's, the global one, the between spread). */
const TAU_REFS: readonly [ProfileId, EntryKey][] = [
  [TRACK, TAU_S],
  [TRACK_POPULATION, TAU_S],
  [TRACK_POPULATION, TAU_S_BETWEEN],
];

/** A stored basis session of `s` (its practice or qualifying), every car AI-driven throughout. */
const storedOf = (s: PushSession): StoredSession => {
  const slice = pushSlice(s);
  const phase = { machine: weekendPhaseSpans.machine, id: 0, kind: s.kind, start: 0, end: 10_000_000, confirmed: true, detail: s.kind === 'qualifying' ? { format: 'oneShot', segment: undefined } : { format: 'p1', segment: undefined }, startFrame: 0, endFrame: 100_000 } as unknown as Span;
  return {
    sessionUid: s.uid as never,
    weekendId: 'w1',
    playerCar: carId(0),
    cars: s.cars.map((_, c) => ({ carId: carId(c), carKey: seatOf(c) })),
    projection: { ...slice.projection, spans: { ...slice.projection.spans, [weekendPhaseSpans.machine]: [phase] } } as StoredSession['projection'],
    association: associationOf(s),
    startedAt: '2026-11-20T10:00:00Z',
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(s.laps, 0) },
  };
};

/** This practice's view: its laps (or none), the profiles, the basis (none unless `basis`), the delta. */
const practiceView = (o: { laps?: boolean; upTo?: number; basis?: boolean; delta?: EngineView['delta'] } = {}): EngineView => {
  const projection = pushSlice(LIVE_PRACTICE).projection;
  const laps = o.laps === false ? [] : projection.laps.filter((l) => o.upTo === undefined || l.lapNumber <= o.upTo);
  const view = engineView({
    history: { ...projection, laps, stints: o.laps === false ? [] : projection.stints } as never,
    session: { settings: { raceLength: 'unknown', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 2 } },
    situation: { weekendPhase: { kind: 'practice', format: 'p1', segment: undefined }, byMachine: { [carDriverSpans.machine]: [] } } as unknown as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: associationOf(LIVE_PRACTICE), values: VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  const cars = view.live.cars.map((c, slot) => ({ ...c, identity: { ...c.identity, teamId: seatOf(slot).teamId, raceNumber: seatOf(slot).raceNumber } }));
  return { ...view, live: { ...view.live, cars }, basis: o.basis === true ? basisOf([storedOf({ ...LIVE_PRACTICE, uid: 'b-p' }), storedOf({ ...LIVE_QUALIFYING, uid: 'b-q' })]) : undefined };
};

/** Every round and refined calculator in chain order, then the unit's: what the scheduler hands on. */
const runUnit = (view: EngineView): DeepReadonly<SessionLevelsRefined> => {
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of ESTIMATORS()) {
    outputs.set(roundId(e.id), roundCalculator(e).compute({ ...view, outputs }));
    outputs.set(refinedId(e.id), fromScratch(refinedCalculator(e, { live: SESSION_LEVELS_LIVE }), { ...view, outputs }));
  }
  const out = sessionLevelsRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`session-levels-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<SessionLevelsRefined>, p: ProfileId, k: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[p]?.[k];
  if (v === undefined) throw new Error(`no ${p}|${k} in session-levels-refined`);
  return v;
};

describe('session-levels-refined (M8: unitRefinedCalculator over the unit’s estimators)', () => {
  it("reads each estimator's refined output and the decisions; tau-session is among them", () => {
    expect(sessionLevelsRefinedCalculator.id).toBe(SESSION_LEVELS_REFINED);
    expect(ESTIMATORS().map((e) => e.id)).toContain(TAU_SESSION_ID);
    expect(sessionLevelsRefinedCalculator.reads).toEqual(expect.arrayContaining([...ESTIMATORS().map((e) => ({ calculator: refinedId(e.id) })), 'decisions']));
  });

  it("registers every estimator's round and refined calculator, in chain order (SESSION_LEVELS_LEVEL_CALCULATORS)", () => {
    const ids = SESSION_LEVELS_LEVEL_CALCULATORS.map((c) => c.id);
    expect(ESTIMATORS().length).toBeGreaterThan(0);
    for (const e of ESTIMATORS()) {
      expect(ids).toContain(roundId(e.id));
      expect(ids).toContain(refinedId(e.id));
    }
  });

  it("with no basis and no live data the track's τ_S, the global one and their between spread are unchanged (kind 3: never refined)", () => {
    const out = runUnit(practiceView({ laps: false }));
    for (const [p, k] of TAU_REFS) expect(at(out, p, k), `${p} ${k}`).toEqual(VALUES[p]?.[k]);
  });

  it("this practice's laps and the round's basis sessions move no τ_S, the track's or the global one, nor their between spread (R24a, R30)", () => {
    const out = runUnit(practiceView({ basis: true }));
    for (const [p, k] of TAU_REFS) expect(at(out, p, k), `${p} ${k}`).toEqual(VALUES[p]?.[k]);
  });

  it("E8's estimator is among them: T, τ_W, δ_diff are its, no longer the skeleton's", () => {
    expect(ESTIMATORS().map((e) => e.id)).toContain(LEVELS_ID);
  });

  it("with no basis and no live data track 3's T is its learned value widened by its levels (kind 1; R35: its τ_W and τ_S on the pctLap scale)", () => {
    const out = runUnit(practiceView({ laps: false }));
    const learned = VALUES[TRACK]?.[BASE] as ProfileValue;
    const tauSession = VALUES[TRACK]?.[TAU_S] as ProfileValue;
    const nu = tauSession.source.kind === 'learned' ? tauSession.source.hyper.nu : LEARN_HYPER_DEFAULTS.nu;
    const entry = ALL_ENTRIES.find((d) => d.key === BASE);
    if (entry === undefined) throw new Error(`no entry ${BASE}`);
    const expected = sessionValue(learned, learned.total ** 2, { tauRound: num(VALUES[TRACK]?.[TAU_W]), tauSession: num(tauSession), nu, scale: levelScale(entry, num(learned)) }, [], 'new');
    const t = at(out, TRACK, BASE);
    expect(num(t)).toBeCloseTo(90_000, 6);
    expect(t.total).toBeGreaterThan(learned.total);
    expect(Math.abs(t.total / expected.total - 1), `total ${t.total}, expected ${expected.total}`).toBeLessThan(1e-3);
  });

  it("this practice's laps move track 3's T: the field 1 % slow, its session value rises most of the way toward 90.9 s", () => {
    const none = runUnit(practiceView({ laps: false }));
    const live = runUnit(practiceView());
    expect(num(at(live, TRACK, BASE))).toBeGreaterThan(90_450);
    expect(at(live, TRACK, BASE).total).toBeLessThan(at(none, TRACK, BASE).total);
  });

  it("the round's basis sessions move T's round level: a basis practice and qualifying both 1 % slow raise it with no live laps", () => {
    const none = runUnit(practiceView({ laps: false }));
    const slow = { ...practiceView({ laps: false }), basis: basisOf([storedOf({ ...LIVE_PRACTICE, uid: 'b-p', level: 0.01 }), storedOf({ ...LIVE_QUALIFYING, uid: 'b-q', level: 0.01 })]) } as EngineView;
    expect(num(at(runUnit(slow), TRACK, BASE))).toBeGreaterThan(num(at(none, TRACK, BASE)) + 30);
  });

  it("τ_W, δ_diff, the between spreads and the population's T never move, with or without laps or basis (kinds 2, 3; populations are never refined)", () => {
    for (const view of [practiceView({ laps: false }), practiceView(), practiceView({ basis: true })]) {
      const out = runUnit(view);
      for (const [p, k] of FIXED_REFS) expect(at(out, p, k), `${p} ${k}`).toEqual(VALUES[p]?.[k]);
    }
  });

  it('a snapshot without a learned τ_S passes what it resolved through (the declared defaults)', () => {
    const view = practiceView();
    const values = mergeValues(VALUES, { [TRACK]: { [TAU_S]: declaredPv(TAU_S) }, [TRACK_POPULATION]: { [TAU_S]: declaredPv(TAU_S), [TAU_S_BETWEEN]: declaredPv(TAU_S_BETWEEN) } });
    const withDeclared = { ...view, profiles: known({ snapshot: 'S', association: associationOf(LIVE_PRACTICE), values }, 0) } as EngineView;
    const out = runUnit(withDeclared);
    expect(at(out, TRACK, TAU_S)).toEqual(declaredPv(TAU_S));
    expect(at(out, TRACK_POPULATION, TAU_S)).toEqual(declaredPv(TAU_S));
    expect(at(out, TRACK_POPULATION, TAU_S_BETWEEN)).toEqual(declaredPv(TAU_S_BETWEEN));
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    const full = practiceView();
    const kept = practiceView({ upTo: 6 });
    const rewound = { ...kept, delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 6_500, at: 6 * 180_000 } } as unknown as EngineView['delta'] };
    expect(runUnit(rewound)).toEqual(runUnit(kept));
  });

  // lessons of batch 5 (B5FIX; C41): with profiles, each registered refined calculator reads only what it declares
  // (every projection list and machine its measure reads through liveSlice)
  it('each refined calculator reads only what it declares, with profiles (C41: the guarded view does not throw)', () => {
    const view = practiceView({ basis: true });
    let outputs = new Map(view.outputs);
    const refined = SESSION_LEVELS_LEVEL_CALCULATORS.filter((c) => c.id.startsWith('refined:'));
    expect(ESTIMATORS().length).toBeGreaterThan(0);
    expect(refined.length).toBe(ESTIMATORS().length);
    for (const calc of SESSION_LEVELS_LEVEL_CALCULATORS) {
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      const out = fromScratch(calc, guarded) as { known: boolean };
      expect(out.known, calc.id).toBe(true);
      outputs = new Map([...outputs, [calc.id, out]]);
    }
  });

  it('no profiles: the unknown passes through (C3)', () => {
    const view = { ...practiceView(), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect(sessionLevelsRefinedCalculator.compute(view).known).toBe(false);
  });
});
