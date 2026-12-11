// `runAsOfSeries` over the refined as-of units equals `runAsOf` at each frame (simulator switch Task I). The refined
// calculators stay quick (user 2026-12-11, I Q1 (a): their cost is the fit, not the statistic; converting them to
// incremental is deferred until a cost that grows with the race shows up). Real data only as a committed segment (C84).
import { asOfNow, projectionAsOf, runAsOf, type AsOfView, type EngineView } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { runAsOfSeries } from '@pitwall/engine/readers';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { COVERED, liveOrder, replaySegment, type Replay, type Sample } from './as-of-support.ts';

/** The live calculators the refined ones need, in dependency order (the round, upstream refined and `liveFrom` units included). */
const ORDER = liveOrder(COVERED);

/** A full lap's worth of a 20-car race at its line crossing into lap 10 (`fixtures/index.json`). */
const LAP10 = 'race-zandvoort-lap10.pwrec.gz';

/** `view` as an as-of view of the sample's frame (as `refined-as-of.test.ts` cuts it). */
const asOfAt = (view: EngineView, s: Sample): AsOfView => {
  const cut = projectionAsOf({ history: view.history, situation: view.situation }, s.frame);
  return { ...asOfNow(view), history: cut.history, situation: cut.situation, frame: s.frame, at: s.at, profiles: s.profiles, outputs: new Map() };
};

describe(`runAsOfSeries: ${LAP10} replayed with the declared snapshot`, () => {
  let replay: Replay;
  beforeAll(async () => {
    replay = await replaySegment(LAP10, ORDER, (i, n) => i === Math.floor(n / 4) || i === Math.floor(n / 2) || i === n - 1);
  }, 600_000);

  it('runAsOfSeries over the sampled frames equals runAsOf at each', () => {
    expect(replay.samples.length).toBe(3);
    const series = runAsOfSeries(REFINED_AS_OF, asOfNow(replay.final), replay.samples.map((s) => ({ frame: s.frame, at: s.at, profiles: s.profiles })));
    replay.samples.forEach((s, i) => {
      const one = runAsOf(REFINED_AS_OF, asOfAt(replay.final, s));
      for (const u of REFINED_AS_OF) expect(series[i]?.get(u.id), `${u.id} as of frame ${s.frame}`).toEqual(one.get(u.id));
    });
  }, 600_000);
});
