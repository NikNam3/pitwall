// The score job rebuilds the refined values as of each case frame (simulator switch S1; user B1 a; reviews N1, N3, N4;
// contract C39, C41, C51, C62, C62a, C62c, C84): its input carries every list and span machine `REFINED_AS_OF` reads
// (`refinedAsOfReads`), with their append frames, the run snapshot and basis in force now (the view's, supervisor ruling
// Q1 b) and the session's fixed values; the job computes `ROUND_AS_OF`'s outputs once per input and, per case frame,
// the rest of `REFINED_AS_OF` through `runAsOf` on the projection cut there, so each case frame's outputs equal the live
// ones a replay had at that frame, and nothing is carried from one frame to another. Real data only as a committed
// segment replayed by the engine with the declared run snapshot (`withDeclaredProfiles`, R92); behaviour, no value of a
// recording.
import { asOfNow, type CalculatorId } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { FORECAST_SCORE_JOB } from '../../src/forecast-score/index.ts';
import { caseFrames, prepareScore, type ScoreInput } from '../../src/forecast-score/job.ts';
import { REFINED_AS_OF, refinedAsOfReads, ROUND_AS_OF } from '../../src/shared/refine/as-of.ts';
import { COVERED, liveOrder, replaySegment, type Replay, type Sample } from '../shared/refine/as-of-support.ts';

/** A full lap's worth of a 20-car race at its line crossing into lap 10 (`fixtures/index.json`). */
const LAP10 = 'race-zandvoort-lap10.pwrec.gz';

/** The live calculators the as-of set covers, in dependency order. */
const ORDER = liveOrder(COVERED);

/** The tags `refinedAsOfReads` names (its lists, `spans:<machine>` reads and the live areas the fixed values stand for). */
const TAGS: ReadonlySet<string> = new Set(refinedAsOfReads.flatMap((r) => (typeof r === 'string' ? [r] : [])));

/** The span machines `refinedAsOfReads` names. */
const MACHINES: readonly string[] = [...TAGS].flatMap((t) => (t.startsWith('spans:') ? [t.slice('spans:'.length)] : []));

/** A projection list's change tag (C40): its own name, but `crossings`, whose tag is `miniSectors`. */
const tagOfList = (list: string): string => (list === 'crossings' ? 'miniSectors' : list);

let replay: Replay;
let input: ScoreInput;

beforeAll(async () => {
  // a frame before the segment's first lap record, one between its two, the last
  replay = await replaySegment(LAP10, ORDER, (i, n) => i === Math.floor(n / 4) || i === Math.floor(n / 2) || i === n - 1);
  input = structuredClone(prepareScore(replay.final));
}, 120_000);

describe(`the score job's input (${LAP10} replayed with the declared snapshot)`, () => {
  it('declares every list and span machine the refined values as of a frame read (refinedAsOfReads, C41)', () => {
    for (const tag of TAGS) expect(FORECAST_SCORE_JOB.reads, tag).toContain(tag);
  });

  it('carries every list and span machine refinedAsOfReads names, as the view holds them, with their append frames', () => {
    const view = replay.final;
    const history = view.history as unknown as Record<string, unknown>;
    const lists = Object.keys(history).filter((k) => k !== 'spans' && k !== 'appendedAt' && TAGS.has(tagOfList(k)));
    expect(lists.filter((l) => (history[l] as unknown[]).length > 0).length, 'the segment holds entries of the lists').toBeGreaterThan(0);
    expect(MACHINES.filter((m) => (view.history.spans[m]?.length ?? 0) + (view.situation.byMachine[m]?.length ?? 0) > 0).length, 'and spans of the machines').toBeGreaterThan(0);
    const got = input.history as unknown as Record<string, unknown>;
    for (const list of lists) {
      expect(got[list], list).toEqual(history[list]);
      expect(input.history.appendedAt?.[list], `appendedAt ${list}`).toEqual(view.history.appendedAt?.[list]);
    }
    for (const m of MACHINES) {
      expect(input.history.spans[m] ?? [], `spans ${m}`).toEqual(view.history.spans[m] ?? []);
      expect(input.situation.byMachine[m] ?? [], `open ${m}`).toEqual(view.situation.byMachine[m] ?? []);
      expect(input.history.appendedAt?.[`spans:${m}`], `appendedAt spans:${m}`).toEqual(view.history.appendedAt?.[`spans:${m}`]);
    }
  });

  it("carries the run snapshot and basis in force now (the view's, ruling Q1 b) and the session's fixed values", () => {
    const view = replay.final;
    expect(view.profiles.known, 'the declared snapshot is in the view').toBe(true);
    const fixed = asOfNow(view).fixed;
    expect(input).toMatchObject({ profiles: view.profiles, basis: view.basis });
    expect(input.fixed).toMatchObject({ session: fixed.session, equalCars: fixed.equalCars, carKeys: fixed.carKeys, totalLaps: fixed.totalLaps });
    expect(structuredClone(input)).toEqual(input);
  });
});

describe(`as of each case frame (${LAP10} replayed with the declared snapshot)`, () => {
  it('the round outputs, computed once per input, equal the live ones the replay had', () => {
    const rounds = caseFrames(input).rounds;
    const last = replay.samples.at(-1) as Sample;
    expect(ROUND_AS_OF.length).toBeGreaterThan(0);
    for (const id of ROUND_AS_OF) expect(rounds.get(id), id).toEqual(last.outputs.get(id));
  }, 120_000);

  it('every REFINED_AS_OF output equals the live one the replay had at that frame, the later frame rebuilt first (nothing carried across frames)', () => {
    expect(replay.samples.length).toBe(3);
    const frames = caseFrames(input);
    for (const s of [...replay.samples].reverse()) {
      const { view, outputs } = frames.at(s.frame, s.at);
      expect(view.frame, 'the as-of view is cut at the case frame').toBe(s.frame);
      expect(view.profiles, 'the run snapshot in force now').toEqual(replay.final.profiles);
      expect(view.basis, 'the basis in force now').toEqual(replay.final.basis);
      for (const unit of REFINED_AS_OF) expect(outputs.get(unit.id as CalculatorId), `${unit.id} as of frame ${s.frame}`).toEqual(s.outputs.get(unit.id));
    }
  }, 120_000);
});
