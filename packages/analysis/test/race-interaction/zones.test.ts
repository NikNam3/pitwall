// `race-interaction-zones` (race model Plan 2 E17 round 2; ruling Q1 (a); C31.3, C41, C43; M8 `liveFrom`): the unit's
// incremental held-zones calculator. Stepped frame by frame through a race (each view's delta from the one before, through
// its guarded view, C41) its output equals the output from scratch at every frame, also across a rewind into another
// timeline (C31.3); both refined calculators read this session through it (`liveFrom`), and its statistic equals
// `measure` of the live slice at every frame of a race (C43: one episode rule). Every frame is numbered by its time
// (`frame = at`, C26), as `passProjection` builds them.
import { known, type MachineId, type OpenSpan, type Span } from '@pitwall/domain';
import type { EngineView, HistoryDelta, IncrementalCalculator, Projection } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { engineView } from '../../../../test-support/builders/index.ts';
import { closeTo } from '../../../engine/test/support/estimator-properties.ts';
import { guarded } from '../../../engine/test/support/scheduler.ts';
import { RACE_INTERACTION_ESTIMATORS, RACE_INTERACTION_LIVE } from '../../src/race-interaction/estimators.ts';
import { RACE_INTERACTION_ZONES, raceInteractionZonesCalculator } from '../../src/race-interaction/zones-calculator.ts';
import { liveSlice, refinedCalculator } from '../../src/shared/refine/index.ts';
import { deltaOf } from '../mistakes/race.ts';
import { associationOf, CTX, estimatorOf, PASS_DIFFICULTY, PASS_TRACK, passProjection, PERIOD_MS, RACECRAFT, type Pair, type Trial } from './estimator-support.ts';

type Race = { projection: Projection; end: number };

const AI = ['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21', 'driver:ai:12', 'driver:ai:22'] as const;
const PERSON = 'driver:person:p1';
/** Pair 1's follower hands over to a person from lap 4 (its human frames: the person's). */
const ASSOCIATION = associationOf([...AI], [null, null, null, PERSON, null, null]);

/** The start of pair 0's lap `n` at the line (the builder's geometry). */
const lapStart = (n: number): number => 1_000 + (n - 1) * PERIOD_MS;

/** Three following pairs, every follower 600 ms a lap faster; `pass` per trial. */
const pairsOf = (pass: (t: Trial) => boolean): Pair[] => [
  { advantageMs: 600, pass },
  { advantageMs: 600, pass, roles: [{ role: 'ai', fromLap: 1 }, { role: 'human', fromLap: 4 }] },
  { advantageMs: 900, pass: (t) => pass({ lap: t.lap, zone: (t.zone + 2) % 5 }) },
];

const LAPS = 8;
/** Before the rewind: a pass where lap + zone is a multiple of 4. */
const passBefore = (t: Trial): boolean => (t.lap + t.zone) % 4 === 0;
/** The other timeline: the same up to lap 5, then a pass where lap + zone is a multiple of 3. */
const passAfter = (t: Trial): boolean => (t.lap < 6 ? passBefore(t) : (t.lap + t.zone) % 3 === 0);

const raceOf = (pass: (t: Trial) => boolean): Race => passProjection({ pairs: pairsOf(pass), association: ASSOCIATION, laps: LAPS });
const BEFORE = raceOf(passBefore);
const AFTER = raceOf(passAfter);

/**
 * The race's view at `t` as the engine hands it on: the projection's facts up to `t`, the spans closed by `t` in the
 * projection and the others open (C20), the track file, the profiles' association, the race's weekend phase.
 */
function viewAt(race: Race, t: number, delta?: HistoryDelta): EngineView {
  const p = race.projection;
  const closed: Record<MachineId, Span[]> = {};
  const open: Record<MachineId, OpenSpan[]> = {};
  for (const [machine, list] of Object.entries(p.spans)) {
    for (const span of list as Span[]) {
      if (span.start > t) continue;
      if (span.end <= t) (closed[machine] ??= []).push(span);
      else {
        const { end: _end, endFrame: _endFrame, ...rest } = span;
        (open[machine] ??= []).push(rest as OpenSpan);
      }
    }
  }
  return engineView({
    history: { ...p, crossings: p.crossings.filter((c) => c.at <= t), laps: p.laps.filter((l) => l.completedAt <= t), weather: p.weather.filter((w) => w.at <= t), spans: closed },
    session: { settings: { raceLength: 'unknown', aiDifficulty: 90 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: open } as EngineView['situation'],
    track: known(PASS_TRACK, 0),
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: {} }, 0),
    sessionTime: t,
    ...(delta !== undefined && { delta }),
  });
}

/** Every frame of the race from `from` to `to`: each crossing's and lap's, and the race's end (where its spans close). */
const framesOf = (race: Race, from = 0, to = race.end): number[] => {
  const p = race.projection;
  const all = new Set<number>([...p.crossings.map((c) => c.frame), ...p.laps.map((l) => l.frame), race.end]);
  return [...all].filter((f) => f >= from && f <= to).sort((a, b) => a - b);
};

/** The calculator through its guarded view (C41): built on first use, so a missing calculator fails each test, not the file. */
const calc = (): IncrementalCalculator<unknown, unknown> => guarded(raceInteractionZonesCalculator) as typeof raceInteractionZonesCalculator;

/** The output from scratch: `init` over the view, then `output` on it, as on a fresh run. */
const fromScratch = (view: EngineView): unknown => {
  const c = calc();
  return c.output(c.init(view), view);
};

/** One stretch of a run: the race's views at `times`; `rewound`: its first view comes from a flashback (C27, C30). */
type Stretch = { race: Race; times: readonly number[]; rewound?: boolean };

/** `init` on the first view, then `update` with each next view's delta; at every step the output equals the output from scratch (C31.3). */
function expectSteps(stretches: readonly Stretch[]): void {
  const c = calc();
  const first = stretches[0] as Stretch;
  let prev = viewAt(first.race, first.times[0] as number);
  let acc = c.init(prev);
  stretches.forEach((stretch, k) => {
    stretch.times.forEach((t, i) => {
      if (k === 0 && i === 0) return;
      const delta = deltaOf(prev, viewAt(stretch.race, t), i === 0 && stretch.rewound === true ? t : undefined);
      const view = viewAt(stretch.race, t, delta);
      acc = c.update(acc, delta, view);
      const got = c.output(acc, view);
      const want = fromScratch(view);
      if (!closeTo(got, want)) expect(got, `stretch ${k} at frame ${t}`).toEqual(want);
      prev = view;
    });
  });
}

describe('race-interaction-zones: an incremental calculator (ruling Q1 (a); C31)', () => {
  it('is incremental, under its own id', () => {
    expect(raceInteractionZonesCalculator.kind).toBe('incremental');
    expect(raceInteractionZonesCalculator.id).toBe(RACE_INTERACTION_ZONES);
  });

  it('stepped through a race, at every frame its output equals the output from scratch (C31.3)', () => {
    expectSteps([{ race: BEFORE, times: framesOf(BEFORE) }]);
  }, 300_000);

  it('across a rewind into another timeline, at every frame, the rewind’s included, its output equals the output from scratch (C31.3, C30)', () => {
    const rewindTo = lapStart(6);
    const rewindFrom = lapStart(7) + 20_000;
    // the two timelines agree up to the rewind's target
    expect(viewAt(AFTER, rewindTo).history).toEqual(viewAt(BEFORE, rewindTo).history);
    expectSteps([
      { race: BEFORE, times: framesOf(BEFORE, 0, rewindFrom) },
      { race: AFTER, times: framesOf(AFTER, rewindTo), rewound: true },
    ]);
    // and the timeline after the rewind is not the one before it
    expect(fromScratch(viewAt(AFTER, AFTER.end))).not.toEqual(fromScratch(viewAt(BEFORE, BEFORE.end)));
  }, 300_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// One episode rule (C43; M8 `liveFrom`): the live statistic from the zones calculator's output = measure of the live slice

describe('both refined calculators read this session through race-interaction-zones (liveFrom; C43)', () => {
  for (const id of [PASS_DIFFICULTY, RACECRAFT]) {
    it(`${id}: its spec reads this session from ${RACE_INTERACTION_ZONES}, a declared read of its refined calculator (C41)`, () => {
      const spec = RACE_INTERACTION_LIVE[id];
      expect(spec?.liveFrom?.unit).toBe(RACE_INTERACTION_ZONES);
      expect(spec?.liveFrom?.statistic).toBeTypeOf('function');
      const calcReads = refinedCalculator(estimatorOf(RACE_INTERACTION_ESTIMATORS, id), spec as Parameters<typeof refinedCalculator>[1]).reads;
      expect(calcReads).toContainEqual({ calculator: RACE_INTERACTION_ZONES });
    });

    it(`${id}: statistic(the zones output, the live slice) equals measure(the live slice) at every frame of a race`, () => {
      const e = estimatorOf(RACE_INTERACTION_ESTIMATORS, id);
      const statistic = RACE_INTERACTION_LIVE[id]?.liveFrom?.statistic;
      expect(statistic).toBeTypeOf('function');
      for (const t of framesOf(BEFORE)) {
        const view = viewAt(BEFORE, t);
        const slice = liveSlice(view);
        const live = statistic?.(fromScratch(view), slice);
        const measured = e.measure(slice, { ...CTX, config: view.config });
        if (!closeTo(live, measured)) throw new Error(`at frame ${t}: the live statistic ${JSON.stringify(live)} differs from measure ${JSON.stringify(measured)}`);
      }
    }, 300_000);
  }

  it("the race's statistic at its end holds held zones, the person's after the handover and the AI driver's before it", () => {
    const view = viewAt(BEFORE, BEFORE.end);
    const statistic = RACE_INTERACTION_LIVE[PASS_DIFFICULTY]?.liveFrom?.statistic;
    const stat = statistic?.(fromScratch(view), liveSlice(view)) as readonly { rows: readonly { profile: string }[] }[];
    const profiles = new Set(stat.flatMap((s) => s.rows.map((r) => r.profile)));
    expect(profiles).toEqual(new Set(['driver:ai:20', 'driver:ai:21', PERSON, 'driver:ai:22']));
  });
});
