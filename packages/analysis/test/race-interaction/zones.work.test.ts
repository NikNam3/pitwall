// `race-interaction-zones` justifies its accumulator by counted work on the long race (contract C31; E17 round 2,
// ruling Q1 (a)): its reads at lap 7 and lap 70 (C31.1) and its accumulator from the projection alone (C31.2), with the
// shared helpers of `work.ts`. The long race carries no track file, so every view the helpers hand the calculator gets
// Zandvoort's (its braking zones, C62b) through a proxy that leaves every other read to the view (a guarded view stays
// guarded). Its C31.3 tests are in zones.test.ts.
import { known } from '@pitwall/domain';
import type { Calculator, EngineView, IncrementalCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { longRace } from '../../../../test-support/builders/long-race.ts';
import { zandvoortTrack } from '../../../../test-support/track.ts';
import { raceInteractionZonesCalculator } from '../../src/race-interaction/zones-calculator.ts';
import { EARLY_LAP, foldedAndFromProjection, fromScratchReads, incrementalReads, LATE_LAP, readsOnlyTheProjection } from '../work.ts';

const TRACK = known(zandvoortTrack(), 0);

/** `view` with Zandvoort's track file; every other read goes to `view` itself. */
const withTrack = (view: EngineView): EngineView =>
  new Proxy(view, {
    get: (t, key, receiver) => (key === 'track' ? TRACK : Reflect.get(t, key, receiver)),
  });

/** The calculator, every view it is handed with the track file. */
const calc: IncrementalCalculator<unknown, unknown> = {
  ...raceInteractionZonesCalculator,
  init: (v) => raceInteractionZonesCalculator.init(withTrack(v)),
  update: (acc, d, v) => raceInteractionZonesCalculator.update(acc, d, withTrack(v)),
  output: (acc, v) => raceInteractionZonesCalculator.output(acc, withTrack(v)),
};

describe('race-interaction-zones: an incremental unit justifies its accumulator by counted work on the long race (C31)', () => {
  it('is an incremental calculator', () => {
    expect(raceInteractionZonesCalculator.kind).toBe('incremental');
  });

  it(`its from-scratch reads per frame at lap ${LATE_LAP} are at least five times those at lap ${EARLY_LAP} (C31.1)`, () => {
    const early = fromScratchReads(calc, EARLY_LAP);
    const late = fromScratchReads(calc, LATE_LAP);
    expect(late, `from scratch: ${early} entries a frame at lap ${EARLY_LAP}`).toBeGreaterThan(early);
    expect(late, `from scratch: ${early} entries a frame at lap ${EARLY_LAP}`).toBeGreaterThanOrEqual(5 * early);
  }, 300_000);

  it(`its incremental reads per frame at lap ${LATE_LAP} are at most twice those at lap ${EARLY_LAP} (C31.1)`, () => {
    const early = incrementalReads(calc, EARLY_LAP);
    const late = incrementalReads(calc, LATE_LAP);
    expect(late, `incremental: ${early} entries a frame at lap ${EARLY_LAP}`).toBeLessThanOrEqual(2 * early);
  }, 300_000);

  it('its accumulator after a run equals init over the projection alone, the live state and situation empty (C31.2)', () => {
    const { folded, fromProjection } = foldedAndFromProjection(calc);
    expect(folded).toEqual(fromProjection);
  }, 300_000);

  it('its init reads no live state, situation, output or feed: they throw (C31.2)', () => {
    const last = longRace().framesOfLap(34).at(-1) as number;
    expect(() => calc.init(readsOnlyTheProjection(raceInteractionZonesCalculator as Calculator, longRace().viewAt(last)))).not.toThrow();
  }, 300_000);
});
