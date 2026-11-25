// B8FIX finding 2 (C20, C26, C39: role frames from the engine's helper over the closed and the open car-driver spans):
// which laps are dry is judged in a run as in the stored session. In a running race every AI car's car-driver span is
// still open, so the rule's half "no AI-driven car on an inter or wet" must read the open spans too (as fuel's B7FIX
// fix does): an AI car on inters from lap 4 makes every lap overlapping them not dry live exactly as in the same race
// stored, where every span is closed; through `measure` of the live slice and through `wear-factors-live`'s statistic.
import { ActualCompound, carDriverSpans, carId, type LapRecord, type OpenSpan, type Span } from '@pitwall/domain';
import type { DeepReadonly, EngineView, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { liveSlice } from '../../src/shared/refine/index.ts';
import { sliceOf, type SliceInput } from '../../src/shared/slices/index.ts';
import { WEAR_FACTORS_ESTIMATORS } from '../../src/wear-factors/estimators.ts';
import { wearFactorsLiveCalculator, wearLiveStatistic } from '../../src/wear-factors/live.ts';
import { refineView } from '../shared/refine/support.ts';
import { CTX, wearSession, type SessionCar } from './support.ts';

const LAPS = 8;
const CARS: SessionCar[] = Array.from({ length: 6 }, (_, slot) => ({ slot, role: 'ai', driver: `driver:ai:${100 + slot}`, compound: 16, ratios: Array.from({ length: LAPS }, () => 1) }));
/** The AI car on inters, and the lap from which it runs them. */
const ON_INTERS = 5;
const FROM_LAP = 4;

/** The race stored: every car-driver span closed; car `ON_INTERS` on inters from `FROM_LAP` on, or `wet` false none. */
const storedRace = (wet: boolean): DeepReadonly<SessionSlice> => {
  const base = wearSession({ uid: 'live', weekend: 'w1', track: 3, cars: CARS });
  const p = base.projection;
  const laps = (p.laps as readonly LapRecord[]).map((l) => (wet && l.carId === carId(ON_INTERS) && l.lapNumber >= FROM_LAP ? { ...l, actualCompound: ActualCompound.inter } : l));
  return sliceOf({ ...base, projection: { ...p, laps } } as unknown as SliceInput) as DeepReadonly<SessionSlice>;
};

/** The same race running: its projection without the car-driver spans, which are open in its situation (C20). */
const liveView = (stored: DeepReadonly<SessionSlice>): EngineView => {
  const p = stored.projection;
  const open = ((p.spans[carDriverSpans.machine] ?? []) as readonly Span[]).map(({ end: _end, endFrame: _endFrame, ...rest }) => rest as OpenSpan);
  const view = refineView({ laps: [...(p.laps as readonly LapRecord[])], kind: 'race', assoc: stored.association as never, values: {}, open });
  return { ...view, history: { ...(p as EngineView['history']), spans: { ...p.spans, [carDriverSpans.machine]: [] } } } as EngineView;
};

type Stat = readonly { cars: readonly { slot: number; compound: number; laps: readonly number[] }[] }[];
const measure = (slice: DeepReadonly<SessionSlice>): Stat[number]['cars'] => ((WEAR_FACTORS_ESTIMATORS[0] as (typeof WEAR_FACTORS_ESTIMATORS)[number]).measure(slice, CTX) as Stat)[0]?.cars ?? [];
const counted = (cars: Stat[number]['cars']): number => cars.reduce((n, c) => n + c.laps.length, 0);

describe('wear-factors: an AI car on inters makes the overlapping laps not dry live, as stored (C20, C26; B8FIX finding 2)', () => {
  it('the stored race leaves the overlapping laps out (the case is not empty)', () => {
    const dry = measure(storedRace(false));
    const wet = measure(storedRace(true));
    expect(counted(wet)).toBeGreaterThan(0);
    expect(counted(wet)).toBeLessThan(counted(dry));
    // car 0's lap alongside the first inter lap is out
    expect(wet.find((c) => c.slot === 0)?.laps).not.toContain(FROM_LAP);
  });

  it("measure of the running race's live slice (the car-driver spans open) takes exactly the stored race's laps", () => {
    const stored = storedRace(true);
    expect(measure(liveSlice(liveView(stored)))).toEqual(measure(stored));
  });

  it("wear-factors-live's statistic of the running race takes exactly the stored race's laps", () => {
    const stored = storedRace(true);
    const view = liveView(stored);
    const c = wearFactorsLiveCalculator;
    const out = c.output(c.init(view), view);
    expect((wearLiveStatistic(out, liveSlice(view)) as Stat)[0]?.cars ?? []).toEqual(measure(stored));
  });
});
