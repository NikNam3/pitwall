// B5FIX (C89 review of batch 5, findings 2 and 3; C26, C44): what `racePeriods` makes of a period at a span bound.
// Membership is the projection module's (`situationAt`, `spansOverlapping`, C26): a period ends on the frame the next
// session phase opens on, and the leader's lap in progress is touched only by a span still covering a frame from the
// leader's last crossing on. Whether the next session phase cuts the period short is a row of `race-hazard`'s behaviour
// table (C44), one per `session-phase-race` kind: the finish and a red flag cut it short (rulings Q1–Q3), no other kind.
import { sessionPhaseRaceSpans, type Span } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { racePeriods } from '../../src/race-hazard/periods.ts';
import { neutralisation } from '../../../../test-support/builders/index.ts';
import { periodSpan, raceSlice } from './estimator-support.ts';

const MACHINE = sessionPhaseRaceSpans.machine;

/** A closed `session-phase-race` span of `kind` over frames `[startFrame, endFrame)` (times = frames). */
const phase = (kind: string, startFrame: number, endFrame: number, id: number): Span => {
  if (kind === 'neutralised') return neutralisation({ kind: 'VSC', start: startFrame, end: endFrame, startFrame, endFrame, id });
  if (kind === 'suspended') return neutralisation({ kind: 'red', start: startFrame, end: endFrame, startFrame, endFrame, id });
  return { machine: MACHINE, id, kind, start: startFrame, end: endFrame, confirmed: true, startFrame, endFrame } as Span;
};

/** The kinds after which a period has no duration: the finish and a red flag (rulings Q1–Q3). */
const CUTS_SHORT: ReadonlySet<string> = new Set(['suspended', 'finished', 'postSession']);

describe('a period at a span bound (C26: membership from the projection module)', () => {
  it('a period whose end frame is the last crossing touches the laps up to it, not the lap in progress', () => {
    // 3 leader laps, crossings on frames 100, 200, 300; an SC over [250, 300): lap 3 only
    const sc = periodSpan('SC', 250, 300, 0);
    expect(racePeriods(raceSlice({ uid: 'b1', track: 'track:3', laps: 3, spans: [sc] })).periods).toEqual([{ kind: 'SC', laps: 1 }]);
  });

  it('a period running one frame past the last crossing also touches the lap in progress', () => {
    const sc = periodSpan('SC', 250, 301, 0);
    expect(racePeriods(raceSlice({ uid: 'b2', track: 'track:3', laps: 3, spans: [sc] })).periods).toEqual([{ kind: 'SC', laps: 2 }]);
  });

  it('a period followed on its end frame by the finish is cut short; one frame of racing between them is not', () => {
    const sc = periodSpan('SC', 101, 299, 0);
    const cut = raceSlice({ uid: 'b3', track: 'track:3', laps: 4, spans: [sc, phase('finished', 299, 400, 1)] });
    expect(racePeriods(cut).periods).toEqual([{ kind: 'SC', laps: null }]);
    const notCut = raceSlice({ uid: 'b4', track: 'track:3', laps: 4, spans: [sc, phase('racing', 299, 300, 1), phase('finished', 300, 400, 2)] });
    expect(racePeriods(notCut).periods).toEqual([{ kind: 'SC', laps: 2 }]);
  });
});

describe("the cut-short effect is a behaviour-table row per session-phase-race kind (C44)", () => {
  for (const kind of sessionPhaseRaceSpans.kinds) {
    const cut = CUTS_SHORT.has(kind);
    it(`a period followed by ${kind} is ${cut ? '' : 'not '}cut short`, () => {
      const sc = periodSpan('SC', 101, 299, 0);
      const periods = racePeriods(raceSlice({ uid: `k-${kind}`, track: 'track:3', laps: 4, spans: [sc, phase(kind, 299, 400, 1)] })).periods;
      expect(periods[0]).toEqual({ kind: 'SC', laps: cut ? null : 2 });
    });
  }
});
