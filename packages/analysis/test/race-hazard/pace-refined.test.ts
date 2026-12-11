// R83's refinement in a run (race model run5 revision §2.2, R83, R88; math §3, §3.2; C31, C33, C41, C43, C62a "In a
// run"): this race's neutralised laps move the four R83 entries' session levels (`race-hazard.scPaceFactor`,
// `.scDeltaFactor`, `.scQueueGapMs`, `.vscPaceFactor`) through each estimator's round and refined calculator, read
// against T's session value (the upstream `session-levels.levels`, planted as its round and refined outputs,
// `levelsOutputs`), and `race-hazard-refined` (the unit's `unitRefinedCalculator`) hands them on. The τs and the
// population pass through. The learned and planted numbers are this file's own.
import { describe, expect, it } from 'vitest';
import { known, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type Estimator, type ProfileValues, type QuickCalculator } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId } from '../../src/shared/refine/index.ts';
import { RACE_HAZARD_ESTIMATORS } from '../../src/race-hazard/estimators.ts';
import * as refinedModule from '../../src/race-hazard/refined.ts';
import { RACE_HAZARD_REFINED, raceHazardRefinedCalculator, type RaceHazardRefined } from '../../src/race-hazard/refined.ts';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { fromScratch, learned, NU_NORMAL } from '../shared/refine/support.ts';
import { pick } from './estimator-support.ts';
import { GREEN_BEFORE, LEVELS_ID, levelsOutputs, PACE, PACE_IDS, PACE_KEYS, paceRace, paceValues, PLANTED, TRACK_POPULATION, type Pace, type PaceId } from './pace-support.ts';

const T = 90_000;
const TRACK: ProfileId = 'track:3';
const tFactor = NU_NORMAL / (NU_NORMAL - 2);

/** The learned values (off the planted ones, so a race's laps are seen to move them) and their τs: this file's own. */
const LEARNED: Record<PaceId, { value: number; total: number; tauRound: number; tauSession: number }> = {
  scPace: { value: 1.25, total: 0.03, tauRound: 0.02, tauSession: 0.03 },
  scDelta: { value: 1.12, total: 0.03, tauRound: 0.02, tauSession: 0.03 },
  scQueue: { value: 600, total: 300, tauRound: 150, tauSession: 200 },
  vscPace: { value: 1.17, total: 0.03, tauRound: 0.02, tauSession: 0.03 },
};

const VALUES: ProfileValues = (() => {
  const base = paceValues([{ track: TRACK, tMs: T }]);
  const own: Record<EntryKey, ProfileValue> = {};
  for (const id of PACE) {
    const key = PACE_KEYS[id];
    const l = LEARNED[id];
    own[key] = learned(l.value, l.total);
    own[`${key}.tauRound`] = learned(l.tauRound, 0);
    own[`${key}.tauSession`] = learned(l.tauSession, 0);
  }
  return { ...base, [TRACK]: { ...base[TRACK], ...own } };
})();

const E = (id: PaceId): Estimator<unknown> => pick(RACE_HAZARD_ESTIMATORS, PACE_IDS[id]);

/** The unit's exported calculators (whatever their names), by id. */
const EXPORTED: ReadonlyMap<string, QuickCalculator<unknown>> = new Map(
  (Object.values(refinedModule) as unknown[])
    .filter((x): x is QuickCalculator<unknown> => typeof x === 'object' && x !== null && 'id' in x && 'compute' in x)
    .map((c) => [c.id, c] as const),
);
const registered = (id: string): QuickCalculator<unknown> => {
  const c = EXPORTED.get(id);
  if (c === undefined) throw new Error(`race-hazard/refined.ts exports no ${id}`);
  return c;
};

/**
 * This race's view: an SC race (or a VSC race) of the support's cars on track 3, its laps up to lap `upTo`, the
 * profiles, the upstream levels' outputs with T's session value `levelT` (default the race's T).
 */
const raceView = (o: { upTo?: number; tMs?: number; levelT?: number; kind?: 'SC' | 'VSC'; pace?: Pace; delta?: EngineView['delta'] } = {}): EngineView => {
  const { slice } = paceRace({ ref: 'live', rng: createRng(31), neutralisation: o.kind ?? 'SC', ...(o.tMs !== undefined && { tMs: o.tMs }), ...(o.pace !== undefined && { pace: o.pace }) });
  const p = slice.projection;
  const upTo = o.upTo ?? Infinity;
  const view = engineView({
    history: { ...p, laps: p.laps.filter((l) => l.lapNumber <= upTo) } as never,
    session: { settings: { raceLength: 'full', aiDifficulty: 90 }, link: { season: 1, weekend: 7, session: 3 } },
    profiles: known({ snapshot: 'S', association: slice.association as never, values: VALUES }, 0),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  return { ...view, outputs: new Map<string, unknown>([...view.outputs, ...levelsOutputs(TRACK, o.levelT ?? o.tMs ?? T)]) };
};

/** Every estimator's registered round and refined calculator in order, then `race-hazard-refined`. */
const refined = (view: EngineView): DeepReadonly<RaceHazardRefined> => {
  let outputs = new Map(view.outputs);
  for (const e of RACE_HAZARD_ESTIMATORS) {
    const round = (EXPORTED.get(roundId(e.id)) ?? roundCalculator(e)).compute({ ...view, outputs });
    outputs = new Map([...outputs, [roundId(e.id), round]]);
    const live = fromScratch(EXPORTED.get(refinedId(e.id)) ?? refinedCalculator(e, { live: ['laps'] }), { ...view, outputs });
    outputs = new Map([...outputs, [refinedId(e.id), live]]);
  }
  const out = raceHazardRefinedCalculator.compute({ ...view, outputs });
  if (!out.known) throw new Error(`race-hazard-refined unknown: ${out.reason}`);
  return out.value;
};

const at = (out: DeepReadonly<RaceHazardRefined>, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = out.byProfile[TRACK]?.[key];
  if (v === undefined) throw new Error(`no ${TRACK}|${key} in race-hazard-refined`);
  return v;
};
const num = (v: DeepReadonly<ProfileValue>): number => (v.value.known ? v.value.value : Number.NaN);

const SC_IDS: readonly PaceId[] = ['scPace', 'scDelta', 'scQueue'];
const FACTORS: readonly PaceId[] = ['scPace', 'scDelta', 'vscPace'];

describe('R83 in a run: the round and refined calculators (C62a "In a run")', () => {
  it('race-hazard-refined reads each R83 estimator’s refined output', () => {
    expect(raceHazardRefinedCalculator.id).toBe(RACE_HAZARD_REFINED);
    for (const id of PACE) expect(raceHazardRefinedCalculator.reads).toContainEqual({ calculator: refinedId(PACE_IDS[id]) });
  });

  it('race-hazard exports each R83 estimator’s round and refined calculator; each refined one reads T’s session value (R88) and reruns on the laps and the race’s session-phase spans', () => {
    for (const id of PACE) {
      registered(roundId(PACE_IDS[id]));
      const calc = registered(refinedId(PACE_IDS[id]));
      expect(calc.reads, id).toEqual(expect.arrayContaining([{ calculator: refinedId(LEVELS_ID) }]));
      const cadence = calc.cadence;
      expect(typeof cadence === 'object' && cadence !== null && 'onChange' in cadence ? cadence.onChange : [], id).toEqual(expect.arrayContaining(['laps', 'spans:session-phase-race']));
    }
  });

  it('before the neutralisation the refined factors are the learned ones widened by their levels (in logs, kind 1); the queue gap as learned, widened', () => {
    const out = refined(raceView({ upTo: GREEN_BEFORE }));
    for (const id of FACTORS) {
      const l = LEARNED[id];
      const v = at(out, PACE_KEYS[id]);
      const expected = l.value * Math.sqrt((l.total / l.value) ** 2 + l.tauRound ** 2 + l.tauSession ** 2 * tFactor);
      expect(num(v), id).toBeCloseTo(l.value, 9);
      expect(v.total / expected, `${id}: total ${v.total}`).toBeCloseTo(1, 6);
    }
    const q = at(out, PACE_KEYS.scQueue);
    expect(num(q)).toBeCloseTo(LEARNED.scQueue.value, 6);
    expect(q.total).toBeGreaterThan(LEARNED.scQueue.total);
  });

  it('the τs and the population pass through unchanged, with or without neutralised laps', () => {
    for (const view of [raceView({ upTo: GREEN_BEFORE }), raceView()]) {
      const out = refined(view);
      for (const id of PACE) {
        for (const key of [`${PACE_KEYS[id]}.tauRound`, `${PACE_KEYS[id]}.tauSession`]) expect(at(out, key), key).toEqual(VALUES[TRACK]?.[key]);
        const pop = out.byProfile[TRACK_POPULATION]?.[PACE_KEYS[id]];
        if (pop !== undefined) expect(pop).toEqual(VALUES[TRACK_POPULATION]?.[PACE_KEYS[id]]);
      }
    }
  });

  it('this race’s SC laps move the queue’s pace, the delta pace and the queue gap toward the race’s, each within 2 reported spreads; the VSC pace stays as before', () => {
    const before = refined(raceView({ upTo: GREEN_BEFORE }));
    const out = refined(raceView());
    for (const id of SC_IDS) {
      const v = at(out, PACE_KEYS[id]);
      const l = LEARNED[id];
      expect((num(v) - l.value) / (PLANTED[id] - l.value), `${id}: ${num(v)} toward ${PLANTED[id]}`).toBeGreaterThan(0.5);
      expect(Math.abs(num(v) - PLANTED[id]), `${id}: ${num(v)}`).toBeLessThanOrEqual(2 * v.total);
    }
    expect(at(out, PACE_KEYS.vscPace)).toEqual(at(before, PACE_KEYS.vscPace));
  });

  it('this race’s VSC laps move the VSC pace toward the race’s, within 2 reported spreads; the SC entries stay as before', () => {
    const before = refined(raceView({ kind: 'VSC', upTo: GREEN_BEFORE }));
    const out = refined(raceView({ kind: 'VSC' }));
    const v = at(out, PACE_KEYS.vscPace);
    expect((num(v) - LEARNED.vscPace.value) / (PLANTED.vscPace - LEARNED.vscPace.value)).toBeGreaterThan(0.5);
    expect(Math.abs(num(v) - PLANTED.vscPace)).toBeLessThanOrEqual(2 * v.total);
    for (const id of SC_IDS) expect(at(out, PACE_KEYS[id]), id).toEqual(at(before, PACE_KEYS[id]));
  });

  it('the factors read T’s session value from the upstream levels (R88): the race 0.5 % slow with the levels at 90.45 s comes back at the race’s factors; the levels at 90 s instead raise them', () => {
    const tS = T * 1.005;
    const right = refined(raceView({ tMs: tS, levelT: tS }));
    const stale = refined(raceView({ tMs: tS, levelT: T }));
    for (const id of ['scPace', 'scDelta'] as const) {
      const r = at(right, PACE_KEYS[id]);
      expect(Math.abs(num(r) - PLANTED[id]), `${id}: ${num(r)}`).toBeLessThanOrEqual(2 * r.total);
      expect(num(at(stale, PACE_KEYS[id])) - num(r), id).toBeGreaterThan(0.002);
    }
  });

  it('refined = from scratch after a rewind (C31, C33)', () => {
    const full = raceView();
    const kept = raceView({ upTo: 8 });
    const rewound = raceView({
      upTo: 8,
      delta: { before: { laps: full.history.laps.length }, after: { laps: kept.history.laps.length }, rewound: { frameId: 5_000, at: 500_000 } } as unknown as EngineView['delta'],
    });
    expect(refined(rewound)).toEqual(refined(kept));
  });

  it('each R83 refined calculator reads only what it declares, with profiles (C41: the guarded view does not throw)', () => {
    const view = raceView();
    for (const id of PACE) {
      const e = E(id);
      let outputs = new Map(view.outputs);
      // what it reads upstream: sc-delta reads sc-pace's outputs
      for (const up of RACE_HAZARD_ESTIMATORS.slice(0, RACE_HAZARD_ESTIMATORS.indexOf(e))) {
        outputs = new Map([...outputs, [roundId(up.id), registered(roundId(up.id)).compute({ ...view, outputs })]]);
        outputs = new Map([...outputs, [refinedId(up.id), fromScratch(registered(refinedId(up.id)), { ...view, outputs })]]);
      }
      const round = registered(roundId(e.id));
      const roundOut = round.compute(guardedView({ ...view, outputs }, round.reads, { unit: round.id })) as { known: boolean };
      expect(roundOut.known, round.id).toBe(true);
      outputs = new Map([...outputs, [round.id, roundOut]]);
      const calc = registered(refinedId(e.id));
      expect((fromScratch(calc, guardedView({ ...view, outputs }, calc.reads, { unit: calc.id })) as { known: boolean }).known, calc.id).toBe(true);
    }
  });
});
