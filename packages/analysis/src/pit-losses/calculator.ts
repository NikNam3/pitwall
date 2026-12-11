// `pit-losses` (spec 4.3, 4.4, 5; simulator switch Task F, review B17): publishes `pitLosses.track`. Per condition the
// stop of the player car's driver role as `stop-cost` gives it (C43: its lane loss, in-lap share and the stop mixture's
// mean stationary time, `meanStationaryMs`) with the lane value's source (`laneSourceOf`, review A15), and the observed
// stops as `pit-loss` gives them (each stop's loss and use, each condition's median stationary time and counted stops).
// `lossMs` stays `pit-loss`'s until Task Y removes it (ruling Q3 b). No judgement of its own.
import { known, unknown, type Known, type Ms, type PitCondition, type PitLossEstimate, type StopCost } from '@pitwall/domain';
import type { DeepReadonly, QuickCalculator } from '@pitwall/engine/readers';
import { PIT_LOSS, PIT_CONDITIONS, type PitLossOutput } from '../pit-loss/index.ts';
import { laneSourceOf, laneSourceReads } from '../pit-loss/lane-source.ts';
import { meanStationaryMs, STOP_COST, type StopCostOutput } from '../stop-cost/index.ts';
import { PIT_LOSSES, type PitLossesOutput } from './index.ts';

/** The stop-cost values of one condition for the player car: as `stop-cost` gives them, or `reason` for each. */
type StopParts = Pick<PitLossEstimate, 'inLapShare'> & { laneMs: Known<Ms>; stationaryMeanMs: Known<Ms> };

/** One condition's stop values of the player car (C3: an unknown stop cost's reason for each). */
function partsOf(cost: DeepReadonly<StopCost> | Known<never>): StopParts {
  if ('known' in cost) return { laneMs: cost, inLapShare: cost, stationaryMeanMs: cost };
  const s = cost.stationary;
  return {
    laneMs: cost.laneMs,
    inLapShare: cost.inLapShare,
    stationaryMeanMs: s.known ? known(meanStationaryMs(s.value), s.at) : s,
  };
}

export const pitLossesCalculator: QuickCalculator<PitLossesOutput> = {
  id: PIT_LOSSES,
  kind: 'quick',
  reads: [{ calculator: PIT_LOSS }, { calculator: STOP_COST }, ...laneSourceReads, 'identity'],
  cadence: 'frame',
  compute: (view) => {
    const upstream = view.outputs.get(PIT_LOSS) as PitLossOutput | undefined;
    const costs = view.outputs.get(STOP_COST) as StopCostOutput | undefined;
    // The scheduler runs both first and skips this analysis when either failed (C48): a missing output is a bug.
    if (upstream === undefined || costs === undefined) throw new Error(`${PIT_LOSSES}: no output of ${PIT_LOSS} or ${STOP_COST}`);
    const player = view.live.playerCar;
    const ours = costs.known ? costs.value[player] : undefined;
    const missing: Known<never> = costs.known ? unknown('notApplicable') : costs;
    const conditions = {} as Record<PitCondition, PitLossEstimate>;
    for (const c of PIT_CONDITIONS) {
      conditions[c] = { ...upstream.conditions[c], ...partsOf(ours?.[c] ?? missing), source: laneSourceOf(view, c) };
    }
    return { conditions, stops: upstream.stops };
  },
};
