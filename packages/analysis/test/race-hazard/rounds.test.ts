// B6FIX (finding 3; C62 "Rounds"): `race-hazard`'s estimators group a track's sessions by round (the nested round and
// session levels) through `SessionSlice.round`, never through the sessions' weekend ids (E15's ruling Q3 (a), a round =
// one weekend id, withdrawn).
import type { DeepReadonly, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { RACE_HAZARD_ESTIMATORS } from '../../src/race-hazard/estimators.ts';
import { describeRoundGrouping } from '../shared/round-grouping.ts';
import { CTX, declaredValues, IDS, pick, raceSlice } from './estimator-support.ts';

const VALUES = declaredValues(['track:1']);
const read: ReadValue = (profile, key) => VALUES[profile]?.[key];

const estimateWith =
  (id: string) =>
  (slices: readonly DeepReadonly<SessionSlice>[]): ProfileValues => {
    const e = pick(RACE_HAZARD_ESTIMATORS, id);
    const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    return e.estimate(s, read, read, CTX);
  };

/** Two races on track:1: three safety cars of 3, 5 and 4 laps in one; one of 7 laps in the other. */
const a = () =>
  raceSlice({
    uid: 'round-a',
    track: 'track:1',
    laps: 50,
    periods: [
      { kind: 'SC', fromLap: 5, laps: 3 },
      { kind: 'SC', fromLap: 20, laps: 5 },
      { kind: 'SC', fromLap: 35, laps: 4 },
    ],
  });
const b = () => raceSlice({ uid: 'round-b', track: 'track:1', laps: 50, periods: [{ kind: 'SC', fromLap: 12, laps: 7 }] });

describeRoundGrouping('race-hazard.sc', estimateWith(IDS.sc), a, b);
describeRoundGrouping('race-hazard.sc-duration', estimateWith(IDS.scLaps), a, b);
