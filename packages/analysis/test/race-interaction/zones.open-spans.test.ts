// B7FIX finding 1 (C26: membership over the closed and the open spans; C20, C43): the held-zones calculator judges a
// lap's membership over the projection's closed spans and the view's open ones (`view.situation`), so a lap inside an
// excluding span that is still open (session phase `neutralised`; car status `retired`) is left out live, exactly as the
// same race's stored projection (every span closed) leaves it out: live and stored judgements of one race agree. Both
// from scratch (`init`, then `output`) and stepped (`init` before the span opened, `update` with the delta, then
// `output`). Every frame is numbered by its time (`frame = at`, C26), as `passProjection` builds them.
import { carStatusSpans, known, sessionPhaseRaceSpans, type MachineId, type OpenSpan, type Span } from '@pitwall/domain';
import type { EngineView, HistoryDelta, IncrementalCalculator, Projection } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { engineView } from '../../../../test-support/builders/index.ts';
import { guarded } from '../../../engine/test/support/scheduler.ts';
import { heldZonesOf, type HeldZone } from '../../src/race-interaction/held-zones.ts';
import { raceInteractionZonesCalculator } from '../../src/race-interaction/zones-calculator.ts';
import { chain, deltaOf } from '../mistakes/race.ts';
import { associationOf, PASS_TRACK, passProjection, PERIOD_MS, type Trial } from './estimator-support.ts';

type Race = { projection: Projection; end: number };

const AI = ['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21', 'driver:ai:12', 'driver:ai:22'] as const;
const ASSOCIATION = associationOf([...AI]);
const LAPS = 8;
const pass = (t: Trial): boolean => (t.lap + t.zone) % 4 === 0;

/** The start of pair 0's lap `n` at the line (the builder's geometry). */
const lapStart = (n: number): number => 1_000 + (n - 1) * PERIOD_MS;

/** The excluding span opens here (lap 4) and the views are taken before it closes. */
const OPENS = lapStart(4);
const NOW = lapStart(7) + 10_000;
/** Pair 0's follower. */
const FOLLOWER = 1;

const baseRace = (): Race => passProjection({ pairs: [{ advantageMs: 600, pass }, { advantageMs: 600, pass }, { advantageMs: 900, pass }], association: ASSOCIATION, laps: LAPS });

/** `race` with `machine`'s spans (of `car`, or the session's) replaced by `steps`, closed at the race's end. */
function withSpans(race: Race, machine: MachineId, owner: { car?: number }, steps: { kind: string; at: number }[]): Race {
  const kept = ((race.projection.spans[machine] ?? []) as Span[]).filter((s) => (owner.car === undefined ? false : s.carId !== owner.car));
  const spans = [...kept, ...(chain(machine, owner, steps, race.end) as Span[])].sort((a, b) => a.endFrame - b.endFrame);
  return { ...race, projection: { ...race.projection, spans: { ...race.projection.spans, [machine]: spans } } };
}

/** The race's facts up to `t`, every span as stored (closed): what a stored race that ended at `t` gives the fold. */
const storedAt = (race: Race, t: number): Projection => {
  const p = race.projection;
  return { ...p, crossings: p.crossings.filter((c) => c.at <= t), laps: p.laps.filter((l) => l.completedAt <= t), weather: p.weather.filter((w) => w.at <= t) };
};

/** The running race's view at `t`: its facts up to `t`, the spans closed by `t` in the projection, the others open (C20). */
function viewAt(race: Race, t: number, delta?: HistoryDelta): EngineView {
  const closed: Record<MachineId, Span[]> = {};
  const open: Record<MachineId, OpenSpan[]> = {};
  for (const [machine, list] of Object.entries(race.projection.spans)) {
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
    history: { ...storedAt(race, t), spans: closed },
    session: { settings: { raceLength: 'unknown', aiDifficulty: 90 } },
    situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: open } as EngineView['situation'],
    track: known(PASS_TRACK, 0),
    profiles: known({ snapshot: 'S', association: ASSOCIATION, values: {} }, 0),
    sessionTime: t,
    ...(delta !== undefined && { delta }),
  });
}

const calc = (): IncrementalCalculator<unknown, unknown> => guarded(raceInteractionZonesCalculator) as typeof raceInteractionZonesCalculator;

const fromScratch = (view: EngineView): unknown => {
  const c = calc();
  return c.output(c.init(view), view);
};

const CASES: { name: string; race: () => Race; dropped: (z: HeldZone) => boolean }[] = [
  {
    name: "the session phase neutralised (open from lap 4): every car's laps from then on",
    race: () => withSpans(baseRace(), sessionPhaseRaceSpans.machine, {}, [
      { kind: 'racing', at: 0 },
      { kind: 'neutralised', at: OPENS },
    ]),
    dropped: (z) => z.frame >= OPENS,
  },
  {
    name: "a car's status retired (open from lap 4): that car's laps from then on",
    race: () => withSpans(baseRace(), carStatusSpans.machine, { car: FOLLOWER }, [
      { kind: 'competing', at: 0 },
      { kind: 'retired', at: OPENS },
    ]),
    dropped: (z) => z.follower === FOLLOWER && z.frame >= OPENS,
  },
];

describe('race-interaction-zones judges a lap over the open spans too (C26, C20; B7FIX finding 1)', () => {
  for (const c of CASES) {
    describe(c.name, () => {
      it('the stored race leaves those laps out (the case is not empty)', () => {
        const base = heldZonesOf(storedAt(baseRace(), NOW), PASS_TRACK, {});
        expect(base.some(c.dropped)).toBe(true);
        const stored = heldZonesOf(storedAt(c.race(), NOW), PASS_TRACK, {});
        expect(stored.some(c.dropped)).toBe(false);
      });

      it('from scratch, while the span is open, the output equals the stored race\'s held zones', () => {
        const race = c.race();
        const view = viewAt(race, NOW);
        // the span is open in the view, not in its history
        expect(Object.values(view.situation.byMachine).flat().some((s) => s.kind === 'neutralised' || s.kind === 'retired')).toBe(true);
        const live = fromScratch(view) as HeldZone[];
        expect(live.some(c.dropped)).toBe(false);
        expect(live).toEqual(heldZonesOf(storedAt(race, NOW), PASS_TRACK, view.config));
      }, 120_000);

      it('stepped from before the span opened, the output equals the stored race\'s held zones', () => {
        const race = c.race();
        const calcUnderTest = calc();
        const early = viewAt(race, OPENS - 20_000);
        let acc = calcUnderTest.init(early);
        let prev = early;
        for (const t of [OPENS + 5_000, lapStart(5) + 30_000, lapStart(6) + 50_000, NOW]) {
          const delta = deltaOf(prev, viewAt(race, t));
          const view = viewAt(race, t, delta);
          acc = calcUnderTest.update(acc, delta, view);
          const got = calcUnderTest.output(acc, view) as HeldZone[];
          expect(got, `at ${t}`).toEqual(heldZonesOf(storedAt(race, t), PASS_TRACK, view.config));
          prev = view;
        }
      }, 120_000);
    });
  }
});
