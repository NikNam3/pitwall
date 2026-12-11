// `rejoin` on real data (contract C84, SP4.2 spec 6.1): the ghost needs gaps of about a pit loss and our own crossings of
// that long ago, so only full-lap segments carry it. The engine runs each segment frame by frame (`SessionTracker`,
// `SessionRunner`), and a scheduler that needs `rejoin` (through its guarded view, C41) runs on every frame, with
// `gaps` and `stop-cost` upstream; the track file is the session's committed one (C62b) and the profiles the empty run
// snapshot's declared defaults (simulator switch Task F; C62a), so `stop-cost` is known for every condition. Behaviour only, never the recording's values (C84):
//  - race-zandvoort-full-lap at its end: for our car every condition has a known rejoin position no better than its
//    position, the order holds exactly one ghost and at most `orderAround` rows either side of it (fewer where the field
//    ends: no wrap around the lap), in `t` order, and `rejoin-ghost`'s map point (SP4.3c §5.7, O18), needed on every
//    frame beside `rejoin`, lies on the outline;
//  - race-mexico-vsc-full-lap while the VSC is out: the VSC row is known, and so is the ghost's VSC map point.
// The runner changes its state in place on every frame, so a kept frame records what the test reads at that frame.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { feedId, known, unknown, type Association, type MapPoint, type RunSnapshot, type RunSnapshots, type TrackData, type TrackFile } from '@pitwall/domain';
import { CalculatorRegistry, Scheduler, SessionRunner, SessionTracker, situationOf, type Calculator, type DeepReadonly, type EngineState, type EngineView, type StepResult } from '@pitwall/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { guarded } from '../../../engine/test/support/scheduler.ts';
import { IDLE_FEED, NO_DRIVERS, NO_PRIORS, NO_PROFILES } from '../../../../test-support/builders/index.ts';
import { withDeclaredProfiles } from '../../../../test-support/builders/declared-profiles.ts';
import { segmentPackets } from '../../../../test-support/segments.ts';
import { rejoinCalculator } from '../../src/rejoin/calculator.ts';
import { REJOIN, REJOIN_CONFIG, type RejoinOutput } from '../../src/rejoin/index.ts';
import { rejoinGhostCalculator } from '../../src/rejoin-ghost/calculator.ts';
import { REJOIN_GHOST, type RejoinGhostOutput } from '../../src/rejoin-ghost/index.ts';
import { CALCULATORS } from '../units.ts';

const ZANDVOORT_LAP = 'race-zandvoort-full-lap.pwrec.gz';
const MEXICO_VSC_LAP = 'race-mexico-vsc-full-lap.pwrec.gz';

/** The committed track file of `trackId` (`data/tracks/`, C62b) as `view.track` holds it: without its provenance. */
function trackOf(trackId: number): DeepReadonly<TrackData> {
  const { source: _source, ...data } = JSON.parse(readFileSync(join(import.meta.dirname, `../../../../data/tracks/${trackId}.json`), 'utf8')) as TrackFile;
  return data;
}

/**
 * The empty run snapshot (`withDeclaredProfiles`) as the scheduler takes it: the snapshot of the frame's start
 * association, `previous` kept while that snapshot is the same, so the scheduler's `profiles` tag changes only with it.
 */
function declaredRunOf(parts: Pick<EngineView, 'live' | 'situation' | 'history'>, previous: RunSnapshots | null): RunSnapshots | null {
  const profiles = withDeclaredProfiles({ ...parts, profiles: unknown('notApplicable') } as Pick<EngineView, 'live' | 'situation' | 'history' | 'profiles'>).profiles;
  if (!profiles.known) return previous;
  const { snapshot, association, values } = profiles.value;
  if (previous?.start === snapshot) return previous;
  return { start: snapshot, startAt: null, snapshots: { [snapshot]: { fingerprint: snapshot, values: values as RunSnapshot['values'], start: association as Association } } };
}

/** A run's output on one frame, with what the test reads of that frame's state, recorded at that frame. */
type Seen = { out: RejoinOutput; ghost: RejoinGhostOutput; playerCar: EngineState['playerCar']; trackId: EngineState['session']['trackId']; vsc: boolean };

/**
 * Runs segment `file` frame by frame with a scheduler that needs `rejoin` and `rejoin-ghost` (both guarded) on every frame; `keep` picks the
 * frames whose output is kept (the newest kept one is returned).
 */
async function runSegment(file: string, keep: (state: DeepReadonly<EngineState>) => boolean): Promise<Seen> {
  const tracker = new SessionTracker({ feedId: feedId(file) });
  const events = (await segmentPackets(file)).flatMap(({ packet, receivedAtMs }) => tracker.push(packet, receivedAtMs));
  const frames = [...events, ...tracker.end()].flatMap((e) => (e.type === 'frame' ? [e.frame] : []));
  const first = frames.find((f) => f.session !== undefined);
  if (first?.session === undefined) throw new Error(`${file}: no frame carried a session`);
  const runner = new SessionRunner({ feedId: feedId(file), sessionUid: first.sessionUid, session: first.session });
  const units = [
    ...CALCULATORS.filter((c) => c.id !== REJOIN && c.id !== REJOIN_GHOST),
    guarded(rejoinCalculator as Calculator) as Calculator,
    guarded(rejoinGhostCalculator as Calculator) as Calculator,
  ];
  const scheduler = new Scheduler(CalculatorRegistry.build(units), { freezeOutputs: true });
  scheduler.setNeeded([REJOIN, REJOIN_GHOST]);
  let track: DeepReadonly<TrackData> | undefined;
  let run: RunSnapshots | null = NO_PROFILES;
  let seen: Seen | undefined;
  const onResult = ({ state, changed, delta }: StepResult): void => {
    track ??= trackOf(state.session.trackId);
    const situation = situationOf(state);
    run = declaredRunOf({ live: state, situation, history: state.history }, run);
    const result = scheduler.run({
      live: state,
      situation,
      history: state.history,
      changed,
      delta,
      basis: state.basis,
      feed: IDLE_FEED,
      config: {},
      priors: NO_PRIORS, drivers: NO_DRIVERS, profiles: run,
      track: known(track, 0),
    });
    expect(result.errors).toEqual([]);
    const out = result.outputs.get(REJOIN) as RejoinOutput | undefined;
    const ghost = result.outputs.get(REJOIN_GHOST) as RejoinGhostOutput | undefined;
    if (out !== undefined && ghost !== undefined && keep(state)) seen = { out, ghost, playerCar: state.playerCar, trackId: state.session.trackId, vsc: vscOut(state) };
  };
  for (const f of frames.slice(frames.indexOf(first))) runner.apply(f, onResult);
  runner.end(onResult);
  if (seen === undefined) throw new Error(`${file}: no frame kept a rejoin output`);
  return seen;
}

/** Whether the session's open race phase is a VSC (`neutralised` with a VSC car). */
const vscOut = (state: DeepReadonly<EngineState>): boolean =>
  (situationOf(state).byMachine['session-phase-race'] ?? []).some((s) => s.kind === 'neutralised' && (s.detail as { car?: string } | undefined)?.car === 'VSC');

let zandvoort: Seen;
let mexico: Seen;

describe('rejoin on real data', () => {
  beforeAll(async () => {
    zandvoort = await runSegment(ZANDVOORT_LAP, () => true);
    mexico = await runSegment(MEXICO_VSC_LAP, vscOut);
  }, 120_000);

  it('race-zandvoort-full-lap at its end: every condition known, no better than our position, one ghost with at most orderAround rows either side in t order, the map point on the outline', () => {
    const { out, ghost, playerCar, trackId } = zandvoort;
    const r = out.cars[playerCar];
    expect(r, `car ${playerCar}`).toBeDefined();
    if (r === undefined) return;
    const outline = trackOf(trackId).outline;
    if (!outline.known) throw new Error('the committed track file has an outline');
    const around = REJOIN_CONFIG.defaults.orderAround;
    for (const c of ['green', 'vsc', 'sc'] as const) {
      const at = r.conditions[c];
      expect(at.lossMs.known, c).toBe(true);
      expect(at.rejoinPosition.known, c).toBe(true);
      if (at.rejoinPosition.known) expect(at.rejoinPosition.value, c).toBeGreaterThanOrEqual(r.position);
      expect(at.order.known, c).toBe(true);
      if (at.order.known) {
        const order = at.order.value;
        expect(order.filter((row) => row.ghost), c).toHaveLength(1);
        const ghostAt = order.findIndex((row) => row.ghost);
        expect(ghostAt, `${c}: rows ahead of the ghost`).toBeLessThanOrEqual(around);
        expect(order.length - ghostAt - 1, `${c}: rows behind the ghost`).toBeLessThanOrEqual(around);
        order.forEach((row, i) => {
          const ahead = order[i - 1];
          if (ahead === undefined || ahead.ghost || row.ghost || !row.intervalMs.known) return;
          expect(row.intervalMs.value, `${c}: row ${i} in t order`).toBeGreaterThanOrEqual(0);
        });
      }
      const point = ghost.cars[playerCar]?.conditions[c].mapPoint;
      expect(point?.known, c).toBe(true);
      if (point?.known === true) expect(onOutline(outline.value, point.value), c).toBe(true);
    }
  });

  it('race-mexico-vsc-full-lap with the VSC out: the VSC row is known', () => {
    const { out, ghost, playerCar, vsc: vscWasOut } = mexico;
    expect(vscWasOut).toBe(true);
    const r = out.cars[playerCar];
    expect(r, `car ${playerCar}`).toBeDefined();
    if (r === undefined) return;
    const vsc = r.conditions.vsc;
    expect(vsc.lossMs.known).toBe(true);
    expect(vsc.rejoinPosition.known).toBe(true);
    expect(vsc.order.known).toBe(true);
    expect(ghost.cars[playerCar]?.conditions.vsc.mapPoint).not.toEqual(unknown('notApplicable'));
  });
});

/** Whether `p` lies on the outline: on one of its segments between neighbouring points, to a micrometre of the map. */
function onOutline(outline: readonly DeepReadonly<MapPoint>[], p: MapPoint): boolean {
  return outline.some((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const along = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
    return Math.abs(cross) <= 1e-6 * Math.max(1, length) && along >= -1e-9 && along <= length * length + 1e-9;
  });
}
