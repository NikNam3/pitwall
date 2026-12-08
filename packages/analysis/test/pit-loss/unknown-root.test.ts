// Task POPFILE (supervisor ruling, 2026-11-26): the track population's root prior of a file-declared lane loss is what
// the snapshot resolved (`prior`); where it is unknown (no committed track file holds the field) the estimate reports the
// no-data case, its value unknown, never an exception (C3).
import { LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { EstimatorCtx, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { CONDITIONS, laneNoiseValues, estimatorOf, IN_LAP_SHARE, LANE_LOSS, laneKey, merged, populationValues, raceSlice, routineStops, SHARE_KEY } from './support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const POP: ProfileId = 'track:population';

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The population's values with the lane loss's root unknown (its other keys at their declared defaults). */
const unknownRoot = (key: EntryKey): ProfileValues => {
  const values: Record<EntryKey, ProfileValue> = {};
  for (const c of CONDITIONS) Object.assign(values, populationValues(LANE_LOSS(c), { value: 1, spread: 1 }));
  values[key] = pv(null, 0);
  return merged({ [POP]: values }, laneNoiseValues());
};

describe('pit-loss.in-lap-share with an unknown root prior (POPFILE; C3)', () => {
  it('no data: never throws; the population\'s share is unknown', () => {
    const e = estimatorOf(IN_LAP_SHARE);
    const values = merged(unknownRoot(laneKey('green')), { [POP]: { ...populationValues(IN_LAP_SHARE, { value: 1, spread: 1 }), [SHARE_KEY]: pv(null, 0) } });
    expect(() => e.estimate(e.empty, lookup(values), lookup(values), CTX)).not.toThrow();
    expect(e.estimate(e.empty, lookup(values), lookup(values), CTX)[POP]?.[SHARE_KEY]?.value.known).toBe(false);
  });
});

describe.each(CONDITIONS)('pit-loss.lane-loss-%s with an unknown root prior (POPFILE; C3)', (c) => {
  const e = estimatorOf(LANE_LOSS(c));
  const key = laneKey(c);
  const values = unknownRoot(key);
  const neutral = c === 'green' ? undefined : { kind: c, inLapMs: 6000, outLapMs: 6000 };

  it('no data: never throws; the population\'s value is unknown, and so is a named track\'s without data (its parent)', () => {
    expect(() => e.estimate(e.empty, lookup(values), lookup(values), CTX)).not.toThrow();
    const none = e.estimate(e.empty, lookup(values), lookup(values), CTX);
    expect(none[POP]?.[key]?.value.known).toBe(false);

    const onlyPenalty = e.measure(raceSlice({ uid: 'pen', track: 'track:3', stops: [{ car: 4, lap: 5, laneMs: 20_000, penaltyServed: true }] }), CTX);
    expect(() => e.estimate(onlyPenalty, lookup(values), lookup(values), CTX)).not.toThrow();
    const out = e.estimate(onlyPenalty, lookup(values), lookup(values), CTX);
    expect(out[POP]?.[key]?.value.known).toBe(false);
    expect(out['track:3']?.[key]?.value.known).toBe(false);
  });

  it('a prior that holds no value of the root at all is the same unknown case, never an exception', () => {
    const without: ProfileValues = { ...values, [POP]: Object.fromEntries(Object.entries(values[POP] ?? {}).filter(([k]) => k !== key)) };
    expect(() => e.estimate(e.empty, lookup(without), lookup(without), CTX)).not.toThrow();
    expect(e.estimate(e.empty, lookup(without), lookup(without), CTX)[POP]?.[key]?.value.known).toBe(false);
  });

  it('with data: never throws', () => {
    const s = e.measure(raceSlice({ uid: 'data', track: 'track:3', stops: routineStops(17_000, { neutral }) }), CTX);
    expect(() => e.estimate(s, lookup(values), lookup(values), CTX)).not.toThrow();
  });
});
