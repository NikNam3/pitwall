// `race-interaction`'s refined values (race model Plan 2 E17 on M8; math §3, §3.2; R24a, R30, R35, R40; C31, C39, C41,
// C43): each estimator through M8's round and refined calculators with its spec (`RACE_INTERACTION_LIVE`), racecraft
// after the pass difficulty (its levelReads), and the unit's `race-interaction-refined` as the union of their live values.
// This session reaches both through the unit's incremental held-zones calculator (`race-interaction-zones`, M8's
// `liveFrom`; E17 round 2, ruling Q1 (a)): every run here supplies its output, as the scheduler hands it on.
import { known, type EntryKey, type Known, type ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guardedView } from '../../../engine/test/support/scheduler.ts';
import { RACE_INTERACTION_ESTIMATORS, RACE_INTERACTION_LIVE } from '../../src/race-interaction/estimators.ts';
import { raceInteractionRefinedCalculator } from '../../src/race-interaction/refined.ts';
import { RACE_INTERACTION_ZONES, raceInteractionZonesCalculator } from '../../src/race-interaction/zones-calculator.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, sessionValue, type LiveOutput, type RoundOutput } from '../../src/shared/refine/index.ts';
import { fromScratch, learned, NU_NORMAL, num } from '../shared/refine/support.ts';
import { associationOf, DIFFICULTY_KEY, estimatorOf, everyNth, PASS_DIFFICULTY, PASS_TRACK, passProjection, RACECRAFT, RACECRAFT_KEY, type Pair } from './estimator-support.ts';

/** In chain order: racecraft reads the pass difficulty's session value. */
const ALL = [PASS_DIFFICULTY, RACECRAFT] as const;

const est = (id: string): Estimator<unknown> => estimatorOf(RACE_INTERACTION_ESTIMATORS, id);
const specOf = (id: string): Parameters<typeof refinedCalculator>[1] => {
  const spec = RACE_INTERACTION_LIVE[id];
  if (spec === undefined) throw new Error(`no refined spec for ${id}`);
  return spec;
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

const AI = ['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21', 'driver:ai:12', 'driver:ai:22', 'driver:ai:13', 'driver:ai:23'] as const;
const ASSOCIATION = associationOf([...AI]);

/** The learned values (each entry with its own τs, R61), learned under ν `NU_NORMAL`. */
const LEARNED = {
  [DIFFICULTY_KEY]: { v: learned(2.6, 0.3), round: 0.3, session: 0.35 },
  [RACECRAFT_KEY]: { v: learned(0, 0.2), round: 0.25, session: 0.3 },
} as const;
const entriesOf = (key: EntryKey): Record<EntryKey, ProfileValue> => {
  const l = LEARNED[key as keyof typeof LEARNED];
  return { [key]: l.v, [`${key}.tauRound`]: learned(l.round, 0), [`${key}.tauSession`]: learned(l.session, 0) };
};
const VALUES: ProfileValues = {
  'track:3': entriesOf(DIFFICULTY_KEY),
  'track:population': entriesOf(DIFFICULTY_KEY),
  ...Object.fromEntries(AI.map((d) => [d, entriesOf(RACECRAFT_KEY)])),
  'driver:ai-population': entriesOf(RACECRAFT_KEY),
  'driver:defaults': entriesOf(RACECRAFT_KEY),
};

/** A race of four following pairs (leaders `driver:ai:1k`, followers `driver:ai:2k`), every follower 600 ms faster; `pass` per pair. */
const pairs = (pass: (k: number) => Pair['pass'] = () => everyNth(6)): Pair[] => [0, 1, 2, 3].map((k) => ({ advantageMs: 600, pass: pass(k) }));

/** The race's view at its end, as a refined calculator sees it: the projection, the track file, the profiles (pooled setting); `laps: 0` an empty session. */
const viewOf = (o: { pairs?: Pair[]; laps?: number; delta?: EngineView['delta'] } = {}): EngineView => {
  const { projection, end } = passProjection({ pairs: o.laps === 0 ? [] : (o.pairs ?? pairs()), association: ASSOCIATION, laps: o.laps ?? 30 });
  return engineView({
    history: projection,
    session: { settings: { raceLength: 'unknown', aiDifficulty: 90 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: {} } as EngineView['situation'],
    track: known(PASS_TRACK, 0),
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: VALUES }, 0),
    sessionTime: end,
    ...(o.delta !== undefined && { delta: o.delta }),
  });
};

/** The held-zones calculator's output on `view` from scratch (`init`, then `output`), as on a fresh run. */
const zonesOf = (view: EngineView): unknown => raceInteractionZonesCalculator.output(raceInteractionZonesCalculator.init(view), view);

/**
 * Runs the held-zones calculator on `zonesView` (default `view`), then each estimator's `round:<id>` and `refined:<id>`
 * on `view`, in chain order, as the scheduler hands them on.
 */
const runAll = (view: EngineView, zonesView: EngineView = view) => {
  let outputs = new Map<string, unknown>([...view.outputs, [RACE_INTERACTION_ZONES, zonesOf(zonesView)]]);
  const out: Record<string, { round: DeepReadonly<RoundOutput>; live: DeepReadonly<LiveOutput> }> = {};
  for (const id of ALL) {
    const e = est(id);
    const roundOut = roundCalculator(e).compute({ ...view, outputs });
    outputs = new Map([...outputs, [roundId(id), roundOut]]);
    const liveOut = fromScratch(refinedCalculator(e, specOf(id)), { ...view, outputs });
    outputs = new Map([...outputs, [refinedId(id), liveOut]]);
    out[id] = { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut) };
  }
  return { out, outputs };
};

describe('with no basis and no live data the refined value is the learned value widened by its levels (kind 1; R35)', () => {
  const view = viewOf({ laps: 0 });

  for (const [id, key, profile] of [
    [PASS_DIFFICULTY, DIFFICULTY_KEY, 'track:3'],
    [RACECRAFT, RACECRAFT_KEY, 'driver:ai:20'],
  ] as const) {
    it(`${id}: sessionValue of the learned value with no observation (its level in logOdds, the entry's unit)`, () => {
      const l = LEARNED[key];
      const expected = sessionValue(l.v, l.v.total ** 2, { tauRound: l.round, tauSession: l.session, nu: NU_NORMAL, scale: { unit: 'entry' } }, [], 'new');
      const got = at(runAll(view).out[id]?.live.live ?? {}, profile, key);
      expect(num(got)).toBeCloseTo(num(expected), 9);
      expect(got.total).toBeCloseTo(expected.total, 9);
      expect(got.total).toBeGreaterThan(l.v.total);
    });
  }

  it('every population value passes through unchanged (R24a, R30)', () => {
    const { out } = runAll(view);
    expect(at(out[PASS_DIFFICULTY]?.live.live ?? {}, 'track:population', DIFFICULTY_KEY)).toEqual(LEARNED[DIFFICULTY_KEY].v);
    expect(at(out[RACECRAFT]?.live.live ?? {}, 'driver:ai-population', RACECRAFT_KEY)).toEqual(LEARNED[RACECRAFT_KEY].v);
    expect(at(out[RACECRAFT]?.live.live ?? {}, 'driver:defaults', RACECRAFT_KEY)).toEqual(LEARNED[RACECRAFT_KEY].v);
  });
});

describe('this session moves the levels (R35, R40)', () => {
  it("a race with a pass at every third held zone lowers track 3's pass difficulty below its learned value", () => {
    const { out } = runAll(viewOf({ pairs: pairs(() => everyNth(3)) }));
    expect(num(at(out[PASS_DIFFICULTY]?.live.live ?? {}, 'track:3', DIFFICULTY_KEY))).toBeLessThan(num(LEARNED[DIFFICULTY_KEY].v));
  });

  it('a follower passing at every second held zone, the others at every sixth: its racecraft rises above its learned value and above theirs', () => {
    const { out } = runAll(viewOf({ pairs: pairs((k) => (k === 0 ? everyNth(2) : everyNth(6))) }));
    const live = out[RACECRAFT]?.live.live ?? {};
    const often = num(at(live, 'driver:ai:20', RACECRAFT_KEY));
    expect(often).toBeGreaterThan(num(LEARNED[RACECRAFT_KEY].v));
    expect(often).toBeGreaterThan(num(at(live, 'driver:ai:21', RACECRAFT_KEY)));
  });

  it("the refined values read this session through the zones calculator's output (liveFrom), not the projection: an empty race's output gives the no-data values", () => {
    const busy = viewOf({ pairs: pairs(() => everyNth(2)) });
    const fed = runAll(busy, viewOf({ laps: 0 })).out;
    const none = runAll(viewOf({ laps: 0 })).out;
    expect(at(fed[PASS_DIFFICULTY]?.live.live ?? {}, 'track:3', DIFFICULTY_KEY)).toEqual(at(none[PASS_DIFFICULTY]?.live.live ?? {}, 'track:3', DIFFICULTY_KEY));
    expect(at(fed[RACECRAFT]?.live.live ?? {}, 'driver:ai:20', RACECRAFT_KEY)).toEqual(at(none[RACECRAFT]?.live.live ?? {}, 'driver:ai:20', RACECRAFT_KEY));
  });

  for (const id of ALL) {
    it(`${id}: its refined calculator reads only what it declares, the zones calculator among them (C41: the guarded view, with profiles, does not throw)`, () => {
      const view = viewOf();
      const { outputs } = runAll(view);
      const calc = refinedCalculator(est(id), specOf(id));
      expect(calc.reads).toContainEqual({ calculator: RACE_INTERACTION_ZONES });
      const guarded = guardedView({ ...view, outputs }, calc.reads, { unit: calc.id });
      expect(fromScratch(calc, guarded).known).toBe(true);
    });
  }
});

describe('rewinds and the unit calculator (C31, C33)', () => {
  for (const id of ALL) {
    it(`${id}: refined = from scratch after a rewind`, () => {
      const fresh = viewOf();
      const rewound = viewOf({ delta: { ...fresh.delta, rewound: { frameId: fresh.live.sessionTime, at: fresh.live.sessionTime } } });
      expect(runAll(rewound).out[id]?.live).toEqual(runAll(fresh).out[id]?.live);
    });
  }

  it("race-interaction-refined is M8's unit calculator over the two estimators' refined outputs", () => {
    const reads = raceInteractionRefinedCalculator.reads.flatMap((d) => (typeof d === 'object' ? [d.calculator] : []));
    expect(reads.sort()).toEqual(ALL.map(refinedId).sort());
  });
});
