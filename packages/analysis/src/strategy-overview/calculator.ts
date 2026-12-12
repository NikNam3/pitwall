// `strategy-overview` (SP4.3d spec §6.4): per our car the competing cars within one green pit loss ahead or behind it on
// its lap (|gap| ≤ loss, the gap at the same point of the road), plus its teammate always, in race order. Every
// judgement is another unit's (C43): the loss is the car's whole green stop (simulator switch Task F, ruling Q1 b:
// `stop-cost`'s values for its driver role through `stopLapsMs` against the green laps, the new set a fresh one of its
// active plan's next compound, else of its current one), the gaps `gaps`', a car's window, next-compound odds
// and whether it still owes a compound `rival-stops`' (its compound-rule judgement is `shared/compound-rule.ts`'s).
// Compound and tyre age are the live state's values; stops and past stints the projection's closed stints. Our rows
// carry our plans from the projection's decisions (R4): A the active plan, B the first other saved slot. Quick (C31).
import {
  activePlan,
  carStatusSpans,
  known,
  ourCars,
  planSlots,
  unknown,
  type CarId,
  type DecisionRecord,
  type GapToCar,
  type Known,
  type NoiseCompound,
  type OverviewRow,
  type Policy,
  type RivalStops,
  type Slot,
  type StintRecord,
  type StrategyOverview,
} from '@pitwall/domain';
import type { EngineView, QuickCalculator } from '@pitwall/engine/readers';
import { gapsToCar } from '../gaps/gaps.ts';
import { GAPS, type GapsOutput } from '../gaps/index.ts';
import { noiseCompound, stretchEndFractionOf, wholeStopReads, wholeStopsOf } from '../stop-cost/whole-stop.ts';
import { RIVAL_STOPS } from '../rival-stops/index.ts';
import { behaviourByCar } from '../shared/behaviour.ts';
import { STRATEGY_OVERVIEW_BEHAVIOUR } from './behaviour.ts';
import { STRATEGY_OVERVIEW } from './id.ts';
import type { StrategyOverviewOutput } from './output.ts';

const INSUFFICIENT = unknown('insufficientData');
const NOT_APPLICABLE = unknown('notApplicable');

/** Plan B's slot: the first saved slot other than the active one, in this order (R4). */
const B_ORDER: readonly Slot[] = ['B', 'C', 'G1', 'G2', 'A'];

const CAR_ROWS = { [carStatusSpans.machine]: STRATEGY_OVERVIEW_BEHAVIOUR[carStatusSpans.machine] ?? {} };

/** Our car's plans (R4, R32): A the active plan (`activePlan`'s policy), B the first saved slot other than its slot. */
function plansOf(view: EngineView, car: CarId): { a: Policy | null; b: Policy | null } {
  // the decisions are facts, never changed (C24): read as the plain records they are
  const history = view.history as { readonly decisions: readonly DecisionRecord[] };
  const slots = planSlots(history, car);
  const active = activePlan(history, car);
  const bSlot = B_ORDER.find((s) => s !== active?.slot && slots[s] !== undefined);
  return { a: active?.policy ?? null, b: bSlot === undefined ? null : (slots[bSlot] ?? null) };
}

/**
 * The compound our car's next stop fits (the whole stop's new set, ruling Q1 b): its active plan's first stop from its
 * current lap on, else its current compound.
 */
function nextCompoundOf(view: EngineView, car: CarId): NoiseCompound | undefined {
  const history = view.history as { readonly decisions: readonly DecisionRecord[] };
  const live = view.live.cars[car];
  const lap = live?.timing.lap ?? 0;
  const next = activePlan(history, car)?.policy.stops.find((s) => s.lap >= lap);
  return next?.compound ?? (live === undefined ? undefined : noiseCompound(live.tyres.visualCompound));
}

/** Per car its closed stints in log order. */
function stintsByCar(stints: readonly Readonly<StintRecord>[]): Map<CarId, Readonly<StintRecord>[]> {
  const byCar = new Map<CarId, Readonly<StintRecord>[]>();
  for (const s of stints) {
    const own = byCar.get(s.carId);
    if (own === undefined) byCar.set(s.carId, [s]);
    else own.push(s);
  }
  return byCar;
}

export const strategyOverviewCalculator: QuickCalculator<StrategyOverviewOutput> = {
  id: STRATEGY_OVERVIEW,
  kind: 'quick',
  reads: [...wholeStopReads, { calculator: GAPS }, { calculator: RIVAL_STOPS }, 'stints', 'decisions', 'identity', 'timing', 'tyres', 'session', 'spans:session-phase-race', 'spans:car-status'],
  // per line crossing (a lap record), a stop (a closed stint), a status change and a decision; `rival-stops` runs on laps
  cadence: { onChange: ['laps', 'stints', 'decisions', 'spans:car-status'] },
  compute: (view): StrategyOverviewOutput => {
    const gaps = view.outputs.get(GAPS) as GapsOutput | undefined;
    const rivalStops = view.outputs.get(RIVAL_STOPS) as RivalStops | undefined;
    if (gaps === undefined || rivalStops === undefined) throw new Error('strategy-overview: gaps and rival-stops run before it');
    const wholeStop = wholeStopsOf(view);
    let stretchEnd: Known<number> | undefined;
    /** Our car's whole green stop onto its next compound (C3: unknown with its reason). */
    const lossOf = (car: CarId): Known<number> => {
      const compound = nextCompoundOf(view, car);
      return compound === undefined ? INSUFFICIENT : wholeStop(car, compound, (stretchEnd ??= stretchEndFractionOf(view)));
    };
    const at = view.live.sessionTime;
    const rowsOfCar = behaviourByCar(CAR_ROWS, view);
    const competing = (id: CarId): boolean => rowsOfCar(id).some((r) => r.competing === true);
    const stints = stintsByCar(view.history.stints);
    const mine = ourCars(view.live);

    const rowOf = (id: CarId, gap: GapToCar['gapMs'], ours: boolean): OverviewRow | undefined => {
      const car = view.live.cars[id];
      if (car === undefined) return undefined;
      const own = stints.get(id) ?? [];
      const rs = rivalStops[id];
      return {
        carId: id,
        position: car.timing.position,
        gapMs: gap,
        compound: known(car.tyres.visualCompound, at),
        tyreAge: known(car.tyres.age, at),
        stops: own.length,
        owesCompound: rs?.owesStop ?? INSUFFICIENT,
        pastStints: own.map((s) => ({ fromLap: s.firstLap, toLap: s.lastLap, compound: s.visualCompound })),
        // `rival-stops`' window as it is (C43)
        window: rs?.window ?? INSUFFICIENT,
        nextCompound: rs?.nextCompound ?? INSUFFICIENT,
        plan: ours ? plansOf(view, id) : null,
      };
    };

    const cars: Record<CarId, StrategyOverview> = {};
    for (const us of mine) {
      if (!competing(us)) continue;
      const lossMs = lossOf(us);
      const toUs = gapsToCar(gaps, us) ?? [];
      const gapOf = new Map(toUs.map((g) => [g.carId, g]));
      const rows: OverviewRow[] = [];
      for (const id of new Set([us, ...mine, ...toUs.map((g) => g.carId)])) {
        if (!competing(id)) continue;
        const g = gapOf.get(id);
        const onLap = g !== undefined && g.lapsDown === 0 && g.gapMs.known ? g.gapMs : undefined;
        const ours = mine.includes(id);
        const within = onLap !== undefined && lossMs.known && Math.abs(onLap.value) <= lossMs.value;
        if (!ours && !within) continue;
        const row = rowOf(id, id === us ? NOT_APPLICABLE : (g?.gapMs ?? INSUFFICIENT), ours);
        if (row !== undefined) rows.push(row);
      }
      rows.sort((a, b) => a.position - b.position || a.carId - b.carId);
      cars[us] = { carId: us, lossMs, rows };
    }
    return { cars };
  },
};
