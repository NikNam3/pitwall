// Race model Plan 2 P1 (R31, R57, R61, R68, R74, R76, R77; review F3, K1, M10, N4, O3, P6): the profile helpers every
// estimator reads.
// - `isPerRaceLength`: the race-length setting is among the entry's conditions (R68).
// - `isDeferred(entry, profile, key)`: a deferred value never moves, in learning or in a run (R31, R57): every key of
//   `tyre:7` and `tyre:8` (the inter and the wet), `wear-factors.trackCorrection.7` and `.8` (and their per-setting
//   values) on any track, and every entry of kind 'deferred'; nothing else.
// - `valueAt(values, key, rl, between)`: a session of setting `rl` reads `<key>#<rl>`; an absent one is an unlearned
//   value like any other, its parent (the pooled `<key>`) ± its spread `raceLengthBetween` (R76); 'unknown' reads the
//   pooled value (R68).
// - `tausAt(values, key, rl, population)`: a kind-1 entry's level τs at setting `rl`: `<key>#<rl>.tauRound|.tauSession`
//   (R74), each absent one its population's same key (R61; review P6); 'unknown' the pooled key's (R77).
import { describe, expect, it } from 'vitest';
import {
  isDeferred,
  isPerRaceLength,
  known,
  RACE_LENGTHS,
  tausAt,
  valueAt,
  type EntryDeclaration,
  type EntryKey,
  type ProfileId,
  type ProfileValue,
} from '../src/index.ts';

const entry = (key: EntryKey, over: Partial<EntryDeclaration> = {}): EntryDeclaration => ({
  key,
  type: 'track',
  owner: key.split('.')[0] ?? key,
  estimator: key,
  unit: 'factor',
  range: [0, 3],
  scope: 'each',
  declared: { value: known(1, 0), spread: 0.5, from: { kind: 'neutral', note: 'test' } },
  kind: 1,
  between: true,
  teaches: ['race'],
  conditions: [],
  ...over,
});

/** A value of `value` ± `total` (own = total), as a resolved profile holds one. */
const pv = (value: number, total = 1): ProfileValue => ({
  value: known(value, 0),
  total,
  own: total,
  df: 4,
  spreadKind: 'parameter',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
});

describe('isPerRaceLength (R68)', () => {
  it("holds exactly when the conditions list 'raceLength'", () => {
    expect(isPerRaceLength(entry('fuel.base', { conditions: ['raceLength'] }))).toBe(true);
    expect(isPerRaceLength(entry('fuel.sc', { conditions: ['neutralisation', 'raceLength'] }))).toBe(true);
    expect(isPerRaceLength(entry('pit-stop.stopMs', { conditions: [] }))).toBe(false);
    expect(isPerRaceLength(entry('tyre-pace.offset', { conditions: ['wetness', 'sessionKind'] }))).toBe(false);
  });
});

describe('isDeferred (R31, R57; review F3)', () => {
  const kind1 = entry('tyre-pace.lossPerPct', { type: 'tyre', kind: 1 });
  const kind2 = entry('wear-factors.tyre', { type: 'tyre', kind: 2, in: 'wear-factors.trackCorrection.<compound>' });
  const kind3 = entry('tyre-pace.lossPerPct.tauBetween', { type: 'tyre', kind: 3, scope: 'population', holder: 'tyre:population' });

  it('holds for every key of tyre:7 and tyre:8, whatever the entry declares', () => {
    for (const profile of ['tyre:7', 'tyre:8'] as ProfileId[]) {
      for (const e of [kind1, kind2, kind3]) expect(isDeferred(e, profile, e.key), `${profile} ${e.key}`).toBe(true);
      expect(isDeferred(kind1, profile, 'tyre-pace.lossPerPct#short')).toBe(true);
      expect(isDeferred(kind1, profile, 'tyre-pace.lossPerPct.tauRound')).toBe(true);
    }
  });

  it('holds for wear-factors.trackCorrection.7 and .8 on any track, and for their per-setting values', () => {
    for (const compound of [7, 8]) {
      const key = `wear-factors.trackCorrection.${compound}`;
      const e = entry(key, { kind: 1 });
      for (const track of ['track:0', 'track:10', 'track:26', 'track:population'] as ProfileId[]) {
        expect(isDeferred(e, track, key), `${track} ${key}`).toBe(true);
        for (const rl of RACE_LENGTHS) expect(isDeferred(entry(`${key}#${rl}`, { kind: 1 }), track, `${key}#${rl}`), `${track} ${key}#${rl}`).toBe(true);
      }
    }
  });

  it("holds for every entry of kind 'deferred' on any profile", () => {
    const wet = entry('wet-pace.slope', { type: 'tyre', kind: 'deferred' });
    for (const profile of ['tyre:16', 'tyre:22', 'tyre:population'] as ProfileId[]) expect(isDeferred(wet, profile, wet.key)).toBe(true);
    const wetness = entry('track-wetness.dryingPerLap', { kind: 'deferred' });
    expect(isDeferred(wetness, 'track:3', wetness.key)).toBe(true);
    const driver = entry('wet-pace.driver', { type: 'driver', frames: 'both', kind: 'deferred' });
    expect(isDeferred(driver, 'driver:ai:12', driver.key)).toBe(true);
  });

  it('holds for nothing else: slicks, populations, other compounds and kinds 1, 2 and 3', () => {
    for (const profile of ['tyre:16', 'tyre:17', 'tyre:18', 'tyre:22', 'tyre:population'] as ProfileId[]) {
      for (const e of [kind1, kind2, kind3]) expect(isDeferred(e, profile, e.key), `${profile} ${e.key}`).toBe(false);
      expect(isDeferred(kind1, profile, 'tyre-pace.lossPerPct#short')).toBe(false);
    }
    // the slicks' track corrections (17 ends in a 7, 18 in an 8) and the overall correction
    for (const key of ['wear-factors.trackCorrection.17', 'wear-factors.trackCorrection.18', 'wear-factors.trackCorrection.16', 'wear-factors.trackCorrection']) {
      expect(isDeferred(entry(key, { kind: key.endsWith('Correction') ? 2 : 1 }), 'track:10', key), key).toBe(false);
      expect(isDeferred(entry(`${key}#full`), 'track:10', `${key}#full`), `${key}#full`).toBe(false);
    }
    const driverOffset = entry('driver-pace.offset', { type: 'driver', frames: 'both' });
    for (const profile of ['driver:ai:7', 'driver:ai:8', 'driver:person:dr', 'driver:defaults'] as ProfileId[]) {
      expect(isDeferred(driverOffset, profile, driverOffset.key), profile).toBe(false);
    }
    const carOffset = entry('car-pace.offset', { type: 'car', kind: 2, in: 'driver-pace.offset' });
    expect(isDeferred(carOffset, 'car:7', carOffset.key)).toBe(false);
    expect(isDeferred(carOffset, 'car:8', carOffset.key)).toBe(false);
    expect(isDeferred(entry('pit-loss.laneMs.green'), 'track:7', 'pit-loss.laneMs.green')).toBe(false);
    expect(isDeferred(entry('pit-loss.laneMs.green'), 'track:8', 'pit-loss.laneMs.green')).toBe(false);
  });
});

describe('valueAt (R68, R76; review K1, M10, N4)', () => {
  const values: Record<EntryKey, ProfileValue> = {
    'fuel.base': pv(1.5, 0.2),
    'fuel.base#short': pv(1.7, 0.1),
    'fuel.base#full': pv(1.4, 0.05),
  };

  it("a known setting reads the setting's own value", () => {
    expect(valueAt(values, 'fuel.base', 'short', 0.3)).toEqual(values['fuel.base#short']);
    expect(valueAt(values, 'fuel.base', 'full', 0.3)).toEqual(values['fuel.base#full']);
  });

  it("'unknown' reads the pooled value", () => {
    expect(valueAt(values, 'fuel.base', 'unknown', 0.3)).toEqual(values['fuel.base']);
  });

  it('an absent setting reads its parent, the pooled value (R76)', () => {
    for (const rl of ['veryShort', 'medium', 'mediumLong', 'long'] as const) {
      expect(valueAt(values, 'fuel.base', rl, 0.3).value, rl).toEqual(known(1.5, 0));
    }
  });

  it("an absent setting's spread is its parent's widened by raceLengthBetween: the predictive spread of a new group, √(total² + between²) (math §4.3, R76)", () => {
    const got = valueAt(values, 'fuel.base', 'medium', 0.3);
    expect(got.total).toBeCloseTo(Math.hypot(0.2, 0.3), 12);
    // `between` is the role's own population's, passed in: a wider one widens the value
    expect(valueAt(values, 'fuel.base', 'medium', 0.6).total).toBeGreaterThan(got.total);
  });

  it('every setting of a key with no per-setting values reads the pooled value', () => {
    const only = { 'fuel.sc': pv(0.4, 0.1) };
    for (const rl of RACE_LENGTHS) expect(valueAt(only, 'fuel.sc', rl, 0.05).value).toEqual(known(0.4, 0));
  });
});

describe('tausAt (R61, R74, R77; review O3, P6)', () => {
  const population: Record<EntryKey, ProfileValue> = {
    'fuel.base.tauRound': pv(0.08),
    'fuel.base.tauSession': pv(0.04),
    'fuel.base#short.tauRound': pv(0.12),
    'fuel.base#short.tauSession': pv(0.06),
    'fuel.base#full.tauRound': pv(0.05),
    'fuel.base#full.tauSession': pv(0.03),
  };
  const values: Record<EntryKey, ProfileValue> = {
    'fuel.base.tauRound': pv(0.09),
    'fuel.base.tauSession': pv(0.045),
    'fuel.base#short.tauRound': pv(0.2),
    'fuel.base#short.tauSession': pv(0.1),
    'fuel.base#full.tauRound': pv(0.07),
  };

  it("a short race's level uses #short's τs", () => {
    expect(tausAt(values, 'fuel.base', 'short', population)).toEqual({ round: 0.2, session: 0.1 });
  });

  it("an absent per-setting τ is its population's same key (its parent, R61), each τ on its own", () => {
    const none: Record<EntryKey, ProfileValue> = {};
    expect(tausAt(none, 'fuel.base', 'short', population)).toEqual({ round: 0.12, session: 0.06 });
    // #full: its own round τ, its population's session τ
    expect(tausAt(values, 'fuel.base', 'full', population)).toEqual({ round: 0.07, session: 0.03 });
  });

  it("an unknown setting uses the pooled key's τs (R77), never a setting's", () => {
    expect(tausAt(values, 'fuel.base', 'unknown', population)).toEqual({ round: 0.09, session: 0.045 });
  });
});
