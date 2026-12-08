// B6FIX (finding 3; C62 "Rounds"): `pit-stop`'s estimators pool their sessions by round (the nested round and session
// levels) through `SessionSlice.round`, never through the sessions' weekend ids. FIXRUN5 (R87): `stop-time` and
// `stop-noise` are retired; the stop mixture's odds are kind-1 entries with round and session levels.
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { PIT_STOP_ESTIMATORS } from '../../src/index.ts';
import { describeRoundGrouping } from '../shared/round-grouping.ts';
import { DRIVER_STOP_ODDS, mixtureRace, mixtureValuesFor, STOP_ODDS } from './mixture.ts';
import { CTX } from './support.ts';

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

// two races whose stops sit apart: the first mostly at level 1, the second mostly at level 3
const a = () => mixtureRace(createRng(11), 'round-a', { oddsOf: () => [1.5, 0] }).slice;
const b = () => mixtureRace(createRng(12), 'round-b', { oddsOf: () => [-1.5, -1.5] }).slice;

describeRoundGrouping('pit-stop.stop-odds', estimateWith(STOP_ODDS, mixtureValuesFor(STOP_ODDS)), a, b);
describeRoundGrouping('pit-stop.driver-stop-odds', estimateWith(DRIVER_STOP_ODDS, mixtureValuesFor(DRIVER_STOP_ODDS)), a, b);
