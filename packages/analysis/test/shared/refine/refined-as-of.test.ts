// The refined and round calculators as of a frame (simulator switch Task Q; user B1 a; reviews N3, N4; contract C31,
// C33, C39, C41, C62, C62a, C62c, C84): `REFINED_AS_OF` covers every per-estimator round and refined calculator, every
// unit aggregate and what they read (the `liveFrom` units), in dependency order; each as-of form equals its live
// calculator's output at the frame it is given (`AsOfView`: the projection cut there, the run snapshot in force there, the
// basis, `fixed` in place of the live state); the round outputs are frame-independent (`ROUND_AS_OF`); `refinedAsOfReads`
// names what they read. Real data only as committed segments replayed by the engine with the declared run snapshot
// (`withDeclaredProfiles`, R92); behaviour, no value of a recording.
import type { FrameNumber } from '@pitwall/domain';
import { asOfNow, projectionAsOf, runAsOf, type AsOfView, type CalculatorId, type Dependency, type EngineView } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { REFINED_AS_OF, refinedAsOfReads, ROUND_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { calculatorReads, COVERED, LIVE, liveOrder, livePass, longRaceView, race, replaySegment, type Replay, type Sample } from './as-of-support.ts';

/** A full lap's worth of a 20-car race at its line crossing into lap 10 (`fixtures/index.json`). */
const LAP10 = 'race-zandvoort-lap10.pwrec.gz';
/** Flashbacks on lap 7: three passes through the window (`fixtures/index.json`). */
const FLASHBACK = 'race-singapore-wet-flashback.pwrec.gz';

/** The live calculators the as-of set covers, in dependency order. */
const ORDER = liveOrder(COVERED);

/** `view` as an as-of view of `frame`: its projection cut there (`projectionAsOf`), the run snapshot in force there, the race clock then. */
function asOfAt(view: EngineView, s: Sample): AsOfView {
  const cut = projectionAsOf({ history: view.history, situation: view.situation }, s.frame);
  return { ...asOfNow(view), history: cut.history, situation: cut.situation, frame: s.frame, at: s.at, profiles: s.profiles, outputs: new Map() };
}

/** Each as-of output equals what the replay's live calculators gave at the sample's frame. */
function expectSampleMatches(replay: Replay, s: Sample): void {
  const outputs = runAsOf(REFINED_AS_OF, asOfAt(replay.final, s));
  for (const unit of REFINED_AS_OF) expect(outputs.get(unit.id), `${unit.id} as of frame ${s.frame}`).toEqual(s.outputs.get(unit.id));
}

const sameDependency = (a: Dependency, b: Dependency): boolean => (typeof a === 'object' && typeof b === 'object' ? a.calculator === b.calculator : a === b);

describe('REFINED_AS_OF: the set (B1 a, N3)', () => {
  it('holds every per-estimator round and refined calculator, every unit aggregate, and every calculator they read (the liveFrom units), each once', () => {
    const ids = REFINED_AS_OF.map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of COVERED) expect(ids, id).toContain(id);
    // each as-of form stands for its live calculator, under its id
    for (const id of ids) expect(LIVE.has(id), `${id}: no live calculator of that id`).toBe(true);
  });

  it('is in dependency order: each unit after every unit of the set it reads', () => {
    const at = new Map(REFINED_AS_OF.map((u, i) => [u.id, i]));
    REFINED_AS_OF.forEach((u, i) => {
      for (const id of calculatorReads(u.reads)) {
        expect(at.has(id), `${u.id} reads ${id}, outside the set`).toBe(true);
        expect(at.get(id) as number, `${u.id} reads ${id}`).toBeLessThan(i);
      }
    });
  });

  it('declares the reads of its live calculator (C41)', () => {
    for (const u of REFINED_AS_OF) {
      const live = LIVE.get(u.id);
      if (live === undefined) continue;
      for (const r of live.reads) expect(u.reads.some((x) => sameDependency(x, r)), `${u.id}: ${JSON.stringify(r)}`).toBe(true);
    }
  });

  it('ROUND_AS_OF holds exactly its round outputs', () => {
    expect([...ROUND_AS_OF].sort()).toEqual(REFINED_AS_OF.map((u) => u.id).filter((id) => id.startsWith('round:')).sort());
  });

  it('refinedAsOfReads names every list, span machine and output its units read', () => {
    const inSet = new Set<CalculatorId>(REFINED_AS_OF.map((u) => u.id));
    for (const u of REFINED_AS_OF) {
      for (const r of u.reads) {
        if (typeof r === 'object' && inSet.has(r.calculator)) continue;
        expect(refinedAsOfReads.some((x) => sameDependency(x, r)), `${u.id}: ${JSON.stringify(r)}`).toBe(true);
      }
    }
  });
});

describe('as of the current frame (B1 a)', () => {
  it('on the long race with the declared snapshot and a basis, each as-of form equals its live calculator\'s output', () => {
    const view = longRaceView(race.framesOfLap(20)[0] as FrameNumber);
    const live = livePass(ORDER, view);
    const asOf = runAsOf(REFINED_AS_OF, asOfNow(view));
    for (const unit of REFINED_AS_OF) expect(asOf.get(unit.id), unit.id).toEqual(live.get(unit.id));
  }, 120_000);

  it('the round outputs are frame-independent: the same as of two frames of the session', () => {
    const rounds = REFINED_AS_OF.filter((u) => ROUND_AS_OF.includes(u.id));
    expect(rounds.length).toBeGreaterThan(0);
    const earlyView = longRaceView(race.framesOfLap(10)[0] as FrameNumber);
    // the same run snapshot and basis as of a later frame (fixed for the run, C62a)
    const lateView = { ...longRaceView(race.framesOfLap(40)[0] as FrameNumber), profiles: earlyView.profiles, basis: earlyView.basis };
    const early = runAsOf(rounds, asOfNow(earlyView));
    const late = runAsOf(rounds, asOfNow(lateView));
    for (const id of ROUND_AS_OF) expect(late.get(id), id).toEqual(early.get(id));
  }, 120_000);
});

describe(`as of an earlier frame: ${LAP10} replayed with the declared snapshot`, () => {
  let replay: Replay;
  beforeAll(async () => {
    // a frame before the segment's first lap record, one between its two, the last
    replay = await replaySegment(LAP10, ORDER, (i, n) => i === Math.floor(n / 4) || i === Math.floor(n / 2) || i === n - 1);
  }, 120_000);

  it('equals the live output the replay had at that frame', () => {
    expect(replay.samples.length).toBe(3);
    const last = replay.samples.at(-1) as Sample;
    // the frames sampled before the end see fewer laps than the end: the cut is real
    expect(replay.samples.some((s) => s.frame < last.frame && projectionAsOf(replay.final, s.frame).history.laps.length < replay.final.history.laps.length)).toBe(true);
    for (const s of replay.samples) expectSampleMatches(replay, s);
  }, 120_000);
});

describe(`after a flashback: ${FLASHBACK} replayed with the declared snapshot (C27, C33)`, () => {
  let replay: Replay;
  beforeAll(async () => {
    replay = await replaySegment(FLASHBACK, ORDER, (i) => i % 15 === 0);
  }, 120_000);

  it('as of a frame before the target equals a run without the undone frames', () => {
    expect(replay.rewoundTo.length).toBeGreaterThan(0);
    const target = Math.min(...replay.rewoundTo);
    // a frame sampled before any rewind, before its target: the run then had no undone frames
    const before = replay.samples.filter((s) => s.rewinds === 0 && s.frame < target);
    expect(before.length).toBeGreaterThan(0);
    for (const s of before) expectSampleMatches(replay, s);
  }, 120_000);

  it('as of a frame of the timeline after the last rewind equals what the run had there', () => {
    const after = replay.samples.filter((s) => s.rewinds === replay.rewoundTo.length);
    expect(after.length).toBeGreaterThan(0);
    for (const s of after) expectSampleMatches(replay, s);
  }, 120_000);
});
