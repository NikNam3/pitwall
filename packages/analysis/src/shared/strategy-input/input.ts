// The strategy input (SP4.3b spec §8.1; moved from `strategy/prepare.ts`, SP4.3b2 Task 6): the starting point
// (`forecast-field`), `race-hazard`'s tables, the newest plan decision and the saved plan slots per our car, our cars' race positions and the
// config from the view; structured-cloneable (C51). `strategy` and the calls read the same input (C43).
import { activePlan, planSlots, unknown, type CarId, type DecisionRecord, type Known, type Policy, type RaceHazard, type Slot, type StartingPoint } from '@pitwall/domain';
import { asOfNow, runAsOf, type CalculatorId, type Dependency, type EngineView } from '@pitwall/engine/readers';
import { GAPS } from '../../gaps/index.ts';
import { RACE_HAZARD } from '../../race-hazard/id.ts';
import { STRATEGY_BEHAVIOUR } from '../../strategy/behaviour.ts';
import { behaviourFor } from '../behaviour.ts';
import { CAR_STATUS_READS } from '../car-status.ts';
import { buildStartingPoint, FORECAST_UNITS } from '../forecast-field/index.ts';
import { REFINED_AS_OF } from '../refine/as-of.ts';
import { ourCars } from '@pitwall/domain';

/**
 * The input: the starting point and hazard as of the trigger; our cars, those of them planned (`planned`, by
 * `strategy`'s behaviour table), per our car its committed plan (or `null`) and its race position at the trigger
 * (`positions`); the run's config.
 */
export type StrategyInput = {
  start: Known<StartingPoint>;
  hazard: RaceHazard;
  ourCars: CarId[];
  planned: CarId[];
  committed: Record<CarId, Policy | null>;
  /**
   * Per our car its saved plans (`planSlots`, SP4.3d spec §5.3) and the slot its active plan stands in (`activePlan`,
   * R32: `null` without one or in no slot); absent: no slot saved.
   */
  slots?: Record<CarId, { saved: Partial<Record<Slot, Policy>>; active: Slot | null }>;
  positions: Record<CarId, number>;
  config: EngineView['config'];
  /** The one car of ours a part plans (SP4.3b Q4 D, Task 25); absent: every car planned, one after another. */
  planCar?: CarId;
  /**
   * Whether the job prefills slots A and B (`prefillOf`, SP4.3d spec §7.1 steps 5, 7): the planning job always, the
   * race's job by `strategy`'s behaviour table (its `prefill` rows: on the grid, in the formation lap, C44); absent: no.
   */
  prefill?: boolean;
  /**
   * The planning round's facts (§7.1, `planningInputFrom`): the race's entered laps, per our car its grid place, the
   * race forecast's highest rain chance; absent in the race.
   */
  planning?: { laps: number; gridPlace: Record<CarId, Known<number>>; rainPct: Known<number> };
};

const OWN_READS: Dependency[] = [
  'laps', 'stints', 'pitStops', 'miniSectors', 'events', 'decisions', 'drivers', 'session', 'identity', 'tyres', 'timing',
  'spans:session-phase-race', 'spans:car-activity-race', 'spans:car-driver', 'spans:compound-rule', 'spans:weekend-phase', CAR_STATUS_READS,
  { calculator: 'race-hazard' },
  // the present order and gaps are `gaps`' (SP4.3c Task 13, O10): passed to forecast-field
  { calculator: GAPS },
];

/** The refined and round calculators the race model reads (`REFINED_AS_OF`, simulator switch Task Q): seeded from the view. */
const REFINED_IDS: readonly CalculatorId[] = REFINED_AS_OF.map((u) => u.id);

/**
 * What `strategyInputFrom` reads (C41): its own reads, the live outputs of the refined and round calculators it seeds
 * (`REFINED_AS_OF`, simulator switch Task D; review B3), and those of `forecast-field`'s estimation units, which run
 * inside it.
 */
export const STRATEGY_INPUT_READS: Dependency[] = [...OWN_READS, ...REFINED_IDS.map((calculator) => ({ calculator }))];
for (const unit of FORECAST_UNITS) {
  for (const read of unit.reads) {
    // an estimation unit's upstream unit runs inside too: no output of it is read from the view
    if (typeof read === 'object' || STRATEGY_INPUT_READS.includes(read)) continue;
    STRATEGY_INPUT_READS.push(read);
  }
}

/**
 * The starting point now, `notApplicable` without a track file's braking zones (the forecast's lap points). The as-of
 * view's outputs are the live outputs of `REFINED_AS_OF`'s units the view holds (C41; `runAsOf` reuses them, Task Q, and
 * runs the rest as of the view, N3); no other output is copied.
 */
function startOf(view: EngineView): Known<StartingPoint> {
  const track = view.track;
  if (!track.known || !track.value.brakingZones.known) return unknown('notApplicable');
  const seeded = new Map<CalculatorId, unknown>();
  for (const id of REFINED_IDS) {
    const output = view.outputs.get(id);
    if (output !== undefined) seeded.set(id, output);
  }
  const asOf = { ...asOfNow(view), outputs: seeded };
  const outputs = new Map(runAsOf(FORECAST_UNITS, asOf));
  // a live build: the order and the gaps now are `gaps`' (O10)
  const gaps = view.outputs.get(GAPS);
  if (gaps !== undefined) outputs.set(GAPS, gaps);
  return buildStartingPoint(asOf, outputs);
}

/** The strategy input from the view (≤ 20 ms, spec §8.1). */
export function strategyInputFrom(view: EngineView): StrategyInput {
  const live = view.live;
  const cars = ourCars({ playerCar: live.playerCar, teammateCar: live.teammateCar });
  const committed: Record<CarId, Policy | null> = {};
  const positions: Record<CarId, number> = {};
  // the decisions are facts, never changed (C24): read as the plain records they are
  const history = view.history as { readonly decisions: readonly DecisionRecord[] };
  const slots: NonNullable<StrategyInput['slots']> = {};
  for (const car of cars) {
    const active = activePlan(history, car);
    committed[car] = active?.policy ?? null;
    slots[car] = { saved: planSlots(history, car), active: active?.slot ?? null };
    const position = live.cars.find((c) => c.id === car)?.timing.position;
    if (position !== undefined) positions[car] = position;
  }
  const hazard = (view.outputs.get(RACE_HAZARD) as RaceHazard | undefined) ?? unknown('insufficientData');
  const planned = cars.filter((car) => behaviourFor(STRATEGY_BEHAVIOUR, view, car).every((row) => row !== 'notApplicable'));
  // the session's rows (C44): on the grid and in the formation lap the job prefills slots A and B
  const prefill = behaviourFor(STRATEGY_BEHAVIOUR, view).includes('prefill');
  return { start: startOf(view), hazard, ourCars: cars, planned, committed, slots, positions, config: view.config, prefill };
}
