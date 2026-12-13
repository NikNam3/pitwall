// `tyre-model` (SP4.3c spec §5.2, O1; simulator switch Task G: on the race model's values) and `tyre-model-fit` (Task
// 12s, ruling R53): two quick calculators (no topic, C42). Their scheduled runs are the as-of form on `asOfNow(view)` with the live state's tyres in place of the
// projection's (the set fitted now, its wear and carcass now, the car's sets); the as-of form reads each car's newest
// lap record (its end wear, carcass mean and the sets the game gave then, Task 9), or the run's sets now where the view
// holds them (`fixed`). The fit computes every term that does not depend on the wear now, on a lap and once a second;
// `tyre-model` runs per frame on it and builds only what the wear now moves.
import { unknown, type CarId, type CarState, type LapRecord, type TyreModelOutput, type TyreSet } from '@pitwall/domain';
import { asOfNow, type AsOfView, type DeepReadonly, type EngineView, type QuickCalculator } from '@pitwall/engine/readers';
import { CAR_STATUS_READS } from '../shared/car-status.ts';
import { modelReads } from '../shared/model-values/index.ts';
import { TYRE_MODEL, TYRE_MODEL_FIT } from './id.ts';
import { carsOf, tyreModelFitOf, tyreModelOf, type CarSets, type TyreModelFitOutput, type TyresNow } from './model.ts';

const NO_LAP = unknown('notReceived');
const NONE = { fl: NO_LAP, fr: NO_LAP, rl: NO_LAP, rr: NO_LAP };

/** A lap record's sets as the live state holds them: the list and the fitted one's index. */
function lapSets(l: LapRecord): CarSets {
  const sets = l.tyreSets;
  if (!sets.known) return sets;
  return { known: true, value: { sets: sets.value as TyreSet[], fittedIdx: sets.value.findIndex((s) => s.fitted) }, at: sets.at };
}

/**
 * A car's tyres as of the projection: the set of its newest lap, aged one lap more than at that lap's start, unless the
 * car's newest stint record ends at a fitting after that lap (a set no recorded lap ran on); the wear and carcass that
 * lap recorded at its end; the sets it recorded (O1a: the projection, so a past build computes what the live run
 * computed), else, where the lap holds none, the sets the view holds now (`fixed`, a run's as-of view; a past one none).
 */
function tyresAsOf(view: AsOfView, car: CarId, laps: readonly LapRecord[]): TyresNow {
  const now = view.fixed.setsNow;
  const held: CarSets = now === null ? NO_LAP : (now[car] ?? NO_LAP);
  const newest = laps.at(-1);
  if (newest === undefined) return { set: undefined, wearPct: NONE, carcassC: NONE, sets: held };
  const stint = view.history.stints.findLast((s) => s.carId === car);
  const refitted = stint !== undefined && (stint.lastLap > newest.lapNumber || (stint.lastLap === newest.lapNumber && newest.inLap));
  const set = refitted ? undefined : { actualCompound: newest.actualCompound, visualCompound: newest.visualCompound, age: newest.tyreAgeAtStart + 1 };
  const recorded = lapSets(newest);
  const sets = recorded.known && recorded.value.sets.length > 0 ? recorded : now === null ? recorded : held;
  return { set, wearPct: newest.wearAtEndPct, carcassC: newest.carcassMeanC, sets };
}

/** `tyre-model`'s output as of the view's frame (its fit computed on the same view). */
export function tyreModelAsOf(view: AsOfView): TyreModelOutput {
  return tyreModelOf(view, carsOf(view), (car, laps) => tyresAsOf(view, car, laps()));
}

/** A car's tyres as the live state holds them now. */
function tyresNow(tyres: DeepReadonly<CarState['tyres']>): TyresNow {
  const { corners } = tyres;
  return {
    set: { actualCompound: tyres.actualCompound, visualCompound: tyres.visualCompound, age: tyres.age },
    wearPct: { fl: corners.fl.wearPct, fr: corners.fr.wearPct, rl: corners.rl.wearPct, rr: corners.rr.wearPct },
    carcassC: { fl: corners.fl.carcassTempC, fr: corners.fr.carcassTempC, rl: corners.rl.carcassTempC, rr: corners.rr.carcassTempC },
    sets: tyres.sets,
  };
}

/** The scheduled run's view: the as-of view now, and each car's tyres from the live state (else as of the projection). */
function scheduled(view: EngineView): { asOf: AsOfView; tyresOf: (car: CarId, laps: () => readonly LapRecord[]) => TyresNow } {
  const asOf = asOfNow(view);
  const live = new Map(view.live.cars.map((c) => [c.id, c.tyres]));
  return {
    asOf,
    tyresOf: (car, laps) => {
      const tyres = live.get(car);
      return tyres === undefined ? tyresAsOf(asOf, car, laps()) : tyresNow(tyres);
    },
  };
}

/**
 * What both read: the tyres, the laps and stints (the as-of form's tyres, the corner shares), the car sub-machines;
 * `session` and `identity` are what `asOfNow` reads for the as-of view's `fixed` (our cars); the race model's values
 * (`modelReads`: every model estimator's refined output, the decisions, the session, the tyres, the car-driver spans;
 * review B3, C41).
 */
const OWN: QuickCalculator<unknown>['reads'] = ['tyres', 'laps', 'stints', 'session', 'identity', 'spans:car-driver', 'spans:car-activity-race', CAR_STATUS_READS, 'spans:weekend-phase'];
const OWN_TAGS: ReadonlySet<unknown> = new Set(OWN);
const READS: QuickCalculator<unknown>['reads'] = [...OWN, ...modelReads.filter((r) => !OWN_TAGS.has(r))];

/**
 * Per car in the session (its rows, `TYRE_MODEL_BEHAVIOUR`): the terms that do not depend on the wear now, on a lap and
 * once a second (a new set reaches it within a second; the sets' `at` it carries is as of its run).
 */
export const tyreModelFitCalculator: QuickCalculator<TyreModelFitOutput> = {
  id: TYRE_MODEL_FIT,
  kind: 'quick',
  reads: READS,
  cadence: { onChange: ['laps'], hz: 1 },
  compute: (view: EngineView): TyreModelFitOutput => {
    const { asOf, tyresOf } = scheduled(view);
    return tyreModelFitOf(asOf, carsOf(asOf), tyresOf);
  },
};

/** Per car in the session (its rows, `TYRE_MODEL_BEHAVIOUR`): per compound and corner its tyre terms with their sources. */
export const tyreModelCalculator: QuickCalculator<TyreModelOutput> = {
  id: TYRE_MODEL,
  kind: 'quick',
  reads: [...READS, { calculator: TYRE_MODEL_FIT }],
  cadence: { onChange: ['laps', 'tyres'] },
  compute: (view: EngineView): TyreModelOutput => {
    const { asOf, tyresOf } = scheduled(view);
    const fit = view.outputs.get(TYRE_MODEL_FIT) as DeepReadonly<TyreModelFitOutput> | undefined;
    return tyreModelOf(asOf, carsOf(asOf), tyresOf, fit);
  },
};
