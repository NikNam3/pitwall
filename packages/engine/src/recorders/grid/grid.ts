// The grid recorder (contract C10, C11, C26, C29; race model run5 revision §2.1, R82): a step-3 recorder appending one
// `GridRecord` per car of a race to `grid` at lights out, the frame the race's `racing` span opens on from its start
// lights (`race-start.ts`'s `raceStartStep`; not a red flag's standing restart), holding the car's grid slot from the
// live state (step 1's `gridPosition`, from 1; C6). The race's cars are those in the session by car status (C43) that
// have had LapData. A pit-lane starter is recorded with its slot like every car: a reader tells it by its `car-location`
// span at that frame. The records describe the frame racing opens on (C26), after any formation span, so C29 hides none.
import { carsInSession } from '../cars.ts';
import { initialRaceStartMark, raceStartStep, type RaceStartMark } from '../race-start.ts';
import type { Recorder } from '../../step/types.ts';

/** The grid recorder's own open state (C10): the race-start mark it reads lights out by. */
export type GridOwn = { raceStart: RaceStartMark };

export const gridRecorder: Recorder<GridOwn> = {
  id: 'grid',
  init: () => ({ raceStart: initialRaceStartMark() }),
  apply(input, own, log, out) {
    const start = raceStartStep(own.raceStart, input.situation);
    if (start.started) {
      for (const car of carsInSession(input)) {
        if (car.updatedAt.lapData === undefined || car.timing.gridPosition <= 0) continue;
        log.append('grid', { carId: car.id, slot: car.timing.gridPosition, at: input.at, frame: input.frameNumber });
        out.changed.add('grid');
      }
    }
    return { raceStart: start.mark };
  },
};
