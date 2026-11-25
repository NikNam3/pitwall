// B6FIX (finding 3; C62 "Rounds"): `pit-stop`'s estimators pool their sessions by round (`perSessionPooled`, the
// nested round and session levels) through `SessionSlice.round`, never through the sessions' weekend ids.
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { PIT_STOP_ESTIMATORS } from '../../src/index.ts';
import { describeRoundGrouping } from '../shared/round-grouping.ts';
import { CTX, populationValues, simulatedRace, STOP_NOISE, STOP_TIME } from './support.ts';

const estimatorOf = (id: string): Estimator<unknown> => {
  const e = (PIT_STOP_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

const estimateWith =
  (id: string, values: ProfileValues) =>
  (slices: readonly DeepReadonly<SessionSlice>[]): ProfileValues => {
    const e = estimatorOf(id);
    const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const read: ReadValue = (profile, key) => values[profile]?.[key];
    return e.estimate(s, read, read, CTX);
  };

const a = () => simulatedRace(createRng(11), 0, 'round-a').slice;
const b = () => simulatedRace(createRng(12), 1, 'round-b').slice;

describeRoundGrouping('pit-stop.stop-time', estimateWith(STOP_TIME, populationValues({ noise: true })), a, b);
describeRoundGrouping('pit-stop.stop-noise', estimateWith(STOP_NOISE, populationValues()), a, b);
