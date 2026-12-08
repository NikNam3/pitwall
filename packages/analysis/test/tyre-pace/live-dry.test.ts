// B8FIX finding 3 (C20, C26, C39: role frames from the engine's helper over the closed and the open car-driver spans):
// which laps of a race are dry is judged in a run as in the stored race. In a running race every AI car's car-driver
// span is still open, so the rule's half "no AI-driven car on an inter or wet" must read the open spans too (as fuel's
// B7FIX fix does): an AI car on inters for a few laps makes every lap overlapping them not dry live exactly as in the
// same race stored, where every span is closed. `lap-noise` and `loss-scale` both measure through the race fit.
import { ActualCompound, carDriverSpans, carId, type LapRecord, type OpenSpan, type Span } from '@pitwall/domain';
import { createRng, type DeepReadonly, type EngineView, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { liveSlice } from '../../src/shared/refine/index.ts';
import { sliceOf, type SliceInput } from '../../src/shared/slices/index.ts';
import { TYRE_PACE_ESTIMATORS } from '../../src/tyre-pace/estimators.ts';
import { refineView } from '../shared/refine/support.ts';
import { CTX, IDS, scaleRace } from './support.ts';

/** The AI car on inters, and the laps it runs them on (after its stop at the end of lap 11, on its second set). */
const ON_INTERS = 3;
const INTER_LAPS = { from: 15, to: 18 } as const;

/** The race stored: every car-driver span closed; car `ON_INTERS` on inters over `INTER_LAPS`, or `dry` none. */
const storedRace = (wet: boolean): DeepReadonly<SessionSlice> => {
  const base = scaleRace({ ref: 'live', rng: createRng(7) });
  const p = base.projection;
  const laps = (p.laps as readonly LapRecord[]).map((l) =>
    wet && l.carId === carId(ON_INTERS) && l.lapNumber >= INTER_LAPS.from && l.lapNumber <= INTER_LAPS.to ? { ...l, actualCompound: ActualCompound.inter } : l,
  );
  return sliceOf({ ...base, projection: { ...p, laps } } as unknown as SliceInput) as DeepReadonly<SessionSlice>;
};

/** The same race running: its projection without the car-driver spans, which are open in its situation (C20). */
const liveView = (stored: DeepReadonly<SessionSlice>): EngineView => {
  const p = stored.projection;
  const open = ((p.spans[carDriverSpans.machine] ?? []) as readonly Span[]).map(({ end: _end, endFrame: _endFrame, ...rest }) => rest as OpenSpan);
  const view = refineView({ laps: [...(p.laps as readonly LapRecord[])], kind: 'race', assoc: stored.association as never, values: {}, open });
  return { ...view, history: { ...(p as EngineView['history']), spans: { ...p.spans, [carDriverSpans.machine]: [] } } } as EngineView;
};

type Fit = { laps: readonly { car: number; lap: number }[] }[];
const lapsOf = (id: string, slice: DeepReadonly<SessionSlice>): Fit[number]['laps'] => {
  const e = TYRE_PACE_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return (e.measure(slice, CTX) as Fit)[0]?.laps ?? [];
};

describe('tyre-pace: an AI car on inters makes the overlapping laps not dry live, as stored (C20, C26; B8FIX finding 3)', () => {
  for (const id of [IDS.fieldLapNoise, IDS.driverLapNoise, IDS.lossScale]) {
    it(`${id}: the stored race leaves the overlapping laps out (the case is not empty)`, () => {
      const dry = lapsOf(id, storedRace(false));
      const wet = lapsOf(id, storedRace(true));
      expect(wet.length).toBeGreaterThan(0);
      expect(wet.length).toBeLessThan(dry.length);
      // another car's lap alongside the inter laps is out
      expect(wet.some((l) => l.car !== ON_INTERS && l.lap === INTER_LAPS.from + 1)).toBe(false);
    });

    it(`${id}: in the running race (the car-driver spans open) it takes exactly the stored race's laps`, () => {
      const stored = storedRace(true);
      const live = lapsOf(id, liveSlice(liveView(stored)));
      expect(live).toEqual(lapsOf(id, stored));
    });
  }
});
