// A car's value carries math §8.1's secant as its sensitivity to the learned β (`driver-pace.ratingGuess`; R89, R18;
// simulator switch IM): the whole car estimate at β's two points, over β's own spread, one-sided where a side leaves
// β's declared range, shrunk where both do (before: a central step of β's own spread whatever the range). Computed here
// from two estimates at β's points (the test's own rule, `../shared/refine/secant.ts`).
import { describe, expect, it } from 'vitest';
import type { ProfileValue, ValueRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { CAR_PACE_ESTIMATORS } from '../../src/index.ts';
import { pastEdge, secantAt, withOwn, type Read } from '../shared/refine/secant-spy.ts';
import { secantPoints } from '../shared/refine/secant.ts';
import { carValues, CTX, ID, KEY, num, simulateCars, TEAMS } from './support.ts';

const BETA_KEY = 'driver-pace.ratingGuess';
const BETA_HOLDER = 'driver:ai-population';
const BETA_REF: ValueRef = `${BETA_HOLDER}|${BETA_KEY}`;

const E = (): Estimator<unknown> => {
  const e = (CAR_PACE_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === ID);
  if (e === undefined) throw new Error(`no estimator ${ID}`);
  return e;
};

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const estimateOf = (slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const e = E();
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  return e.estimate(s, lookup(values), lookup(values), CTX);
};

/** `values` with β at `x`, own spread `own`. */
const withBeta = (values: ProfileValues, x: number, own: number): ProfileValues => {
  const beta = values[BETA_HOLDER]?.[BETA_KEY] as ProfileValue;
  return { ...values, [BETA_HOLDER]: { ...values[BETA_HOLDER], [BETA_KEY]: { ...withOwn(beta, own), value: { known: true, value: x, at: 0 } } } };
};

describe('car-pace: a car’s sensitivity to β is the §8.1 secant of the car estimate (R89, R18; simulator switch IM)', () => {
  const sim = simulateCars(createRng(17));
  const values = (sim.values ?? carValues()) as ProfileValues;
  const beta = values[BETA_HOLDER]?.[BETA_KEY] as ProfileValue;
  const central: Read = { key: BETA_KEY, x: num(beta), own: beta.own };
  const edge = pastEdge(central);
  it("β inside its range (central) and its own spread past its range's edge (one-sided): each car's sensitivity equals the secant of two estimates at β's points", () => {
    expect(secantPoints(central.x, central.own, central.key), 'central').not.toContain(0);
    expect(edge, "β's range has a finite edge within reach").toBeDefined();
    expect(secantPoints((edge as Read).x, (edge as Read).own, BETA_KEY), 'one-sided').toContain(0);
    for (const r of [central, edge as Read]) {
      const out = estimateOf(sim.sessions, withBeta(values, r.x, r.own));
      let moved = 0;
      for (const car of TEAMS) {
        const v = out[car]?.[KEY];
        if (v === undefined || v.source.kind !== 'learned' || v.source.noData === true) continue;
        const want = secantAt((by) => num(estimateOf(sim.sessions, withBeta(values, r.x + by, r.own))[car]?.[KEY]), r);
        const got = v.sensitivities[BETA_REF] ?? 0;
        expect(Math.abs(got * (want.points[1] - want.points[0]) - want.rise), `${car}: ${got} against the secant ${want.secant}`).toBeLessThanOrEqual(1e-9 * want.scale);
        if (want.rise !== 0) moved += 1;
      }
      // the teams' drivers are rated apart, so β moves some car
      expect(moved).toBeGreaterThan(0);
    }
  }, 300_000);
});
