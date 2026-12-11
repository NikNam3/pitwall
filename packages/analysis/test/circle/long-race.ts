// The long race (`test-support/builders`, 70 laps, 20 cars) as `circle` sees it: each frame's view with the upstream
// outputs on it, computed from scratch outside any timer: `gaps` (init over the view), `stop-cost` and the lane values'
// sources (the built races' stops, `../rejoin/field.ts`; simulator switch Task F) and `rejoin` (on the same view).
// Shared by the budget test and the rewind test.
import type { FrameNumber } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import type { BuilderRace } from '../../../../test-support/builders/long-race.ts';
import { gapsCalculator } from '../../src/gaps/calculator.ts';
import { GAPS } from '../../src/gaps/index.ts';
import { rejoinCalculator } from '../../src/rejoin/calculator.ts';
import { REJOIN } from '../../src/rejoin/index.ts';
import { rejoinUpstream } from '../rejoin/field.ts';

/** The view after `frame` (its delta from `from`, default the frame before) with `gaps`, `stop-cost` and `rejoin` on it. */
export function circleViewAt(race: BuilderRace, frame: FrameNumber, from?: FrameNumber): EngineView {
  const view = race.viewAt(frame, from === undefined ? undefined : { from });
  const stops = rejoinUpstream(view.live.cars.map((c) => c.id));
  const upstream: EngineView = {
    ...view,
    profiles: stops.profiles,
    outputs: new Map<string, unknown>([[GAPS, gapsCalculator.output(gapsCalculator.init(view), view)], ...stops.outputs]),
  };
  const outputs = new Map<string, unknown>(upstream.outputs);
  outputs.set(REJOIN, rejoinCalculator.compute(upstream));
  return { ...upstream, outputs };
}
