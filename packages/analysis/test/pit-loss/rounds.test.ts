// B6FIX (finding 3; C62 "Rounds"): `pit-loss`' estimators pool a track's sessions by round (`nestedLogLik`,
// `perSessionPooled`) through `SessionSlice.round`, never through the sessions' weekend ids.
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import type { DeepReadonly, EstimatorCtx, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { describeRoundGrouping } from '../shared/round-grouping.ts';
import { laneNoiseValues, estimatorOf, IN_LAP_SHARE, LANE_LOSS, laneKey, merged, populationValues, raceSlice, routineStops } from './support.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

const estimateWith =
  (id: string, values: ProfileValues) =>
  (slices: readonly DeepReadonly<SessionSlice>[]): ProfileValues => {
    const e = estimatorOf(id);
    const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const read: ReadValue = (profile, key) => values[profile]?.[key];
    return e.estimate(s, read, read, CTX);
  };

/** Two races on track:3, their lane losses apart, each stop scattered. */
const a = () => raceSlice({ uid: 'round-a', track: 'track:3', stops: routineStops(17_000, { share: 0.35, jitter: (i) => [300, -200, 150, -400, 100][i] ?? 0 }) });
const b = () => raceSlice({ uid: 'round-b', track: 'track:3', stops: routineStops(19_500, { share: 0.45, jitter: (i) => [-250, 350, -100, 200, -300][i] ?? 0 }) });

const LANE_VALUES = merged({ 'track:population': populationValues(LANE_LOSS('green'), { value: 18_000, spread: 3000 }) }, laneNoiseValues());
/** The share reads the track's learned lane losses and share noise. */
const SHARE_VALUES = merged(
  { 'track:population': populationValues(IN_LAP_SHARE, { value: 0.4, spread: 0.2 }) },
  { 'track:3': { [laneKey('green')]: pv(18_000, 500), [laneKey('vsc')]: pv(12_000, 500), [laneKey('sc')]: pv(10_000, 500), 'pit-loss.inLapShare.noise': pv(0.05, 0.01) } },
);

describeRoundGrouping('pit-loss.lane-loss-green', estimateWith(LANE_LOSS('green'), LANE_VALUES), a, b);
describeRoundGrouping('pit-loss.in-lap-share', estimateWith(IN_LAP_SHARE, SHARE_VALUES), a, b);
