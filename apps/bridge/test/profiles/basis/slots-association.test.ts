// B5FIX (C89 review of batch 5, finding 4; C43, C62c): a stored session's slots take which cars were in the session from
// car-status's one reader, `carsInSessionOf` (`engine/situations/car-status/in-session.ts`), over the projection's
// car-status spans, as the live start association does (`feed-pipeline.ts`); the bridge decides no in-session rule of
// its own. Behaviour as before: a slot car-status had absent throughout holds no car; the slots run up to the last car in
// the session; a projection car-status never ran on leaves every slot the row holds.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { carId, type Span } from '@pitwall/domain';
import * as readers from '@pitwall/engine/readers';
import { storedSlotsOf } from '../../../src/profiles/basis/slots-association.ts';
import { ASTON_14, FERRARI_16, history, MERCEDES_44, slot } from '../../storage/records.ts';

vi.mock('@pitwall/engine/readers', async (importOriginal) => {
  const original = await importOriginal<typeof readers>();
  return { ...original, carsInSessionOf: vi.fn(original.carsInSessionOf) };
});

afterEach(() => {
  vi.mocked(readers.carsInSessionOf).mockClear();
});

/** A closed car-status span of `car` of `kind` over frames `[from, to)` (times = frames). */
const status = (car: number, kind: string, from: number, to: number, id = 0): Span =>
  ({ machine: readers.CAR_STATUS, id, kind, carId: carId(car), start: from, end: to, confirmed: true, startFrame: from, endFrame: to }) as Span;

const ROW = { trackId: 26, cars: [slot(0, MERCEDES_44, 'A', 7), slot(1, FERRARI_16, 'B', 8), slot(2, ASTON_14, 'C', 9)] };

describe('storedSlotsOf: the cars in the session from carsInSessionOf (C43)', () => {
  it('a car absent in the session holds no slot; the others keep theirs', () => {
    const spans = [status(0, 'competing', 0, 100), status(1, 'absent', 0, 100), status(2, 'competing', 0, 50), status(2, 'retired', 50, 100, 1)];
    const slots = storedSlotsOf(ROW, history({ spans: { [readers.CAR_STATUS]: spans } }));
    expect(slots.cars).toEqual([{ teamId: MERCEDES_44.teamId, driverId: 7 }, null, { teamId: ASTON_14.teamId, driverId: 9 }]);
  });

  it('the slots run up to the last car in the session: a trailing absent car adds none', () => {
    const spans = [status(0, 'competing', 0, 100), status(1, 'competing', 0, 100), status(2, 'absent', 0, 100)];
    expect(storedSlotsOf(ROW, history({ spans: { [readers.CAR_STATUS]: spans } })).cars).toHaveLength(2);
  });

  it('a projection car-status never ran on leaves every slot the row holds', () => {
    expect(storedSlotsOf(ROW, history()).cars).toHaveLength(3);
  });

  it("asks car-status's one reader, carsInSessionOf, over the projection's car-status spans", () => {
    const spans = [status(0, 'competing', 0, 100), status(1, 'absent', 0, 100)];
    storedSlotsOf(ROW, history({ spans: { [readers.CAR_STATUS]: spans } }));
    expect(readers.carsInSessionOf).toHaveBeenCalledWith(spans);
  });
});
