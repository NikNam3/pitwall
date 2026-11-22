// Every incremental calculator's test calls this: updating step by step must equal initialising from scratch (spec 7.3).
import { feedId, unknown } from '@pitwall/domain';
import { expect } from 'vitest';
import { SessionRunner, situationOf, type EngineView, type FeedMetricsView, type Frame, type IncrementalCalculator, type StepResult } from '../../src/index.ts';

export const IDLE_FEED: FeedMetricsView = {
  framesClosed: 0,
  incompleteFrames: 0,
  latePackets: 0,
  droppedBeforeSession: 0,
  droppedUid0: 0,
  decodeErrors: 0,
  packetsPerSecond: 0,
  connected: true,
  msSinceLastPacket: 0,
  lossPercent: 0,
};

/** Replays `frames`, keeping the accumulator the way the scheduler does, and compares it to a fresh `init` after each frame. */
export function expectIncrementalEqualsFromScratch<Acc, Out>(
  calc: IncrementalCalculator<Acc, Out>,
  frames: readonly Frame[],
  feed: FeedMetricsView = IDLE_FEED,
): void {
  const first = frames.find((frame) => frame.session !== undefined);
  if (first?.session === undefined) throw new Error('expectIncrementalEqualsFromScratch: no frame carries a session');
  const runner = new SessionRunner({ feedId: feedId('test'), sessionUid: first.sessionUid, session: first.session });

  let acc: { value: Acc } | undefined;
  let i = 0;
  const check = ({ state, changed, delta }: StepResult) => {
    const view: EngineView = { live: state, situation: situationOf(state), history: state.history, changed, delta, basis: state.basis, feed, config: {}, priors: unknown('notApplicable'), track: unknown('notApplicable'), drivers: [], profiles: unknown('notApplicable'), outputs: new Map() };
    acc = acc === undefined || delta.rewound !== undefined ? { value: calc.init(view) } : { value: calc.update(acc.value, delta, view) };
    expect(calc.output(acc.value, view), `frame ${i}`).toEqual(calc.output(calc.init(view), view));
    i++;
  };
  // the frames before the first Participants wait in the runner (its identity wait); `end` applies what still waits
  for (const frame of frames) runner.apply(frame, check);
  runner.end(check);
}
