// B6FIX (finding 3; C62 "Rounds"): `incident-rates`' estimators let a profile's sessions deviate by their round and
// session level with the round level shared by the sessions of one round, read from `SessionSlice.round` (never from
// the sessions' weekend ids, nor each session a round of its own): the rates (events over laps driven) and the sizes.
import { createRng, type DeepReadonly, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { INCIDENT_RATES_ESTIMATORS } from '../../src/incident-rates/estimators.ts';
import { describeRoundGrouping } from '../shared/round-grouping.ts';
import { BIG_MISTAKE, BIG_MISTAKE_SIZE, BIG_MISTAKE_VALUES, CTX, estimatorOf, mergeValues, RETIREMENT, RETIREMENT_VALUES, SIGMA_VALUES, simulateBigMistakes, simulateRetirements, SIZE_VALUES } from './support.ts';

const estimateWith =
  (id: string, values: ProfileValues) =>
  (slices: readonly DeepReadonly<SessionSlice>[]): ProfileValues => {
    const e = estimatorOf(INCIDENT_RATES_ESTIMATORS, id);
    const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
    const read: ReadValue = (profile, key) => values[profile]?.[key];
    return e.estimate(s, read, read, CTX);
  };

/** Two simulated races of one draw (`races[0]`, `races[1]`). */
const pair = (sessions: () => readonly DeepReadonly<SessionSlice>[]): [() => DeepReadonly<SessionSlice>, () => DeepReadonly<SessionSlice>] => {
  let cached: readonly DeepReadonly<SessionSlice>[] | undefined;
  const at = (i: number) => (): DeepReadonly<SessionSlice> => {
    cached ??= sessions();
    const s = cached[i];
    if (s === undefined) throw new Error(`no simulated race ${i}`);
    return s;
  };
  return [at(0), at(1)];
};

const SIZE_DRAW = simulateBigMistakes(createRng(21), 'size', 'rounds-size');
const [sizeA, sizeB] = pair(() => SIZE_DRAW.sessions);
/** The size reads each driver's learned log spread: the draw's values. */
const SIZE_READ = mergeValues(mergeValues(SIZE_VALUES, SIGMA_VALUES), SIZE_DRAW.values ?? {});
const [rateA, rateB] = pair(() => simulateBigMistakes(createRng(22), 'rate', 'rounds-rate').sessions);
const [retA, retB] = pair(() => simulateRetirements(createRng(23), 'rounds-ret').sessions);

describeRoundGrouping('incident-rates.big-mistake-size', estimateWith(BIG_MISTAKE_SIZE, SIZE_READ), sizeA, sizeB);
describeRoundGrouping('incident-rates.big-mistake', estimateWith(BIG_MISTAKE, BIG_MISTAKE_VALUES), rateA, rateB);
describeRoundGrouping('incident-rates.retirement', estimateWith(RETIREMENT, RETIREMENT_VALUES), retA, retB);
