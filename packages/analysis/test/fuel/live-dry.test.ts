// B7FIX finding 2 (C26, C39: role frames from the engine's helper over the closed and the open car-driver spans): which
// laps are dry is judged in a run as in the stored session. In a running race an AI car's car-driver span is still open,
// so the rule's half "no AI-driven car on an inter or wet" must read the open spans too (the live slice's role frames,
// or a source with the situation): an AI car on inters from lap 4 makes every overlapping lap not dry live exactly as
// in the same race stored, where every span is closed.
import { ActualCompound, carDriverSpans, carId, known, unknown, type LapRecord, type OpenSpan, type SessionUid } from '@pitwall/domain';
import type { DeepReadonly, EngineView, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { history } from '../../../../test-support/builders/index.ts';
import { FUEL_ESTIMATORS } from '../../src/fuel/estimators.ts';
import { liveSlice } from '../../src/shared/refine/index.ts';
import { sliceOf } from '../../src/shared/slices/index.ts';
import { refineView } from '../shared/refine/support.ts';
import { associationOf, CTX, lapsOf, spansOf, weatherOf, type FuelSession } from './support.ts';

const DRIVERS = Array.from({ length: 6 }, (_, i) => `driver:ai:${i + 1}`);
const RACE: FuelSession = { uid: 'live', kind: 'race', track: 'track:3', cars: DRIVERS.map((d) => ({ driver: d, role: 'ai', factor: 1 })), laps: 8, base: 1.8 };
/** The AI car on inters, and the lap from which it runs them. */
const ON_INTERS = 5;
const FROM_LAP = 4;

/** The race's laps, car `ON_INTERS` on inters from lap `FROM_LAP` on (clear weather throughout). */
const lapsWithInters = (): LapRecord[] =>
  lapsOf(RACE).map((l) => (l.carId === carId(ON_INTERS) && l.lapNumber >= FROM_LAP ? { ...l, actualCompound: ActualCompound.inter, visualCompound: 'inter' as LapRecord['visualCompound'] } : l));

/** The same race stored: every car-driver span closed (`fuelSlice`'s form). */
const storedSlice = (laps: LapRecord[]): DeepReadonly<SessionSlice> =>
  sliceOf({
    ref: { sessionUid: 'stored' as SessionUid, weekendId: 'w1' },
    round: 'w1',
    feedCar: carId(0),
    kind: 'race',
    startedAt: '2026-11-01T10:00:00Z',
    projection: history({ laps, weather: weatherOf(RACE), spans: spansOf(RACE) }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(RACE.laps, 0), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: associationOf(RACE),
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;

/** The race running: its laps and weather, every car's car-driver span still open (C20). */
const liveView = (laps: LapRecord[]): EngineView => {
  const open: OpenSpan[] = RACE.cars.map((c, slot) => ({ machine: carDriverSpans.machine, id: 0, carId: carId(slot), kind: c.role, start: 0, confirmed: true, detail: undefined, startFrame: 0 }) as OpenSpan);
  const view = refineView({ laps, kind: 'race', assoc: associationOf(RACE), values: {}, open });
  return { ...view, history: { ...view.history, weather: weatherOf(RACE) } };
};

type Counted = { sums: readonly { driver: string; n: number; s1: number; s2: number }[]; laps: readonly unknown[] }[];
const counted = (id: string, slice: DeepReadonly<SessionSlice>): { sums: Counted[number]['sums']; laps: Counted[number]['laps'] } => {
  const e = FUEL_ESTIMATORS.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  const stat = e.measure(slice, CTX) as Counted;
  return { sums: stat[0]?.sums ?? [], laps: stat[0]?.laps ?? [] };
};
const total = (c: { sums: Counted[number]['sums'] }): number => c.sums.reduce((n, s) => n + s.n, 0);

describe('fuel: an AI car on inters makes the overlapping laps not dry live, as stored (C26, C39; B7FIX finding 2)', () => {
  for (const id of ['fuel.base', 'fuel.burn-factor']) {
    it(`${id}: the stored race leaves the overlapping laps out (the case is not empty)`, () => {
      const dry = counted(id, storedSlice(lapsOf(RACE)));
      const wet = counted(id, storedSlice(lapsWithInters()));
      expect(total(wet)).toBeGreaterThan(0);
      expect(total(wet)).toBeLessThan(total(dry));
    });

    it(`${id}: in the running race (the car-driver spans open) it counts exactly the stored race's laps`, () => {
      const laps = lapsWithInters();
      const live = counted(id, liveSlice(liveView(laps)));
      const stored = counted(id, storedSlice(laps));
      expect(total(live)).toBe(total(stored));
      expect(live.sums).toEqual(stored.sums);
      expect(live.laps).toEqual(stored.laps);
    });
  }
});
