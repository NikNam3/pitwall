// DOUBLEG (race model Plan 2; math §3.2, §8.1, §12; R35, R81; C62a, C86): is γ's uncertainty counted twice in a
// session's evolution? `track-evolution`'s `observe` solves the session's (γ, θ_s) with γ at its read value ± its spread
// as a prior, so its observation variance carries γ's uncertainty; it also reports the observation's sensitivity to γ.
// The truth by a seeded Monte Carlo: γ's learned value is the planted γ plus an error of its spread (a fresh one per
// draw), each draw a fresh simulated race; the observation's true error variance is E[(θ̂_s − θ_s)²] over the draws.
// Compared with (1) the observation variance `observe` reports (what the τ step of M7a and `sessionValue` read) and
// (2) the refined value's spread through the chain covariance as the draw and the check read it: `chainCovariance` of
// the evolution's value + its level, its one observation with its sensitivities, γ a learned value of its spread.
// The planted values are this file's own (support.ts); none is a research number.
import { describe, expect, it } from 'vitest';
import { LEARN_HYPER_DEFAULTS, type ChainedValue, type LevelDraw, type ValueRef } from '@pitwall/domain';
import { createRng, type Estimator, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { TRACK_EVOLUTION_ESTIMATORS } from '../../src/index.ts';
import { chainCovariance } from '../../src/shared/estimation/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { CTX, evoSession, EVOLUTION, FUEL_EFFECT, ID, merged, normal, perSetting, pick, PLANTED, ref, valuesFor } from './support.ts';

const E = (): Estimator<unknown> => pick(TRACK_EVOLUTION_ESTIMATORS as readonly Estimator<unknown>[] | undefined, ID);
const lookup =
  (values: Readonly<ProfileValues>): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const T1 = PLANTED[0]!;
const TRACK = T1.track;
const EVO_REF = ref(TRACK, EVOLUTION);
const NOISE = 60;
/** The session's planted evolution (% of lap per lap) and γ's learned spread (ms per kg). */
const THETA = -0.0003;
const SIGMA_GAMMA = 6;
const DRAWS = 3200;

type Draw = { theta: number; variance: number; sGamma: number; gammaRef: ValueRef };

/** Each draw: a fresh race at the planted θ and γ, γ read at γ + its error ± its spread. */
const draws = (): Draw[] => {
  const rng = createRng(20261201);
  const e = E();
  const base = valuesFor({ noiseMs: NOISE });
  const out: Draw[] = [];
  for (let i = 0; i < DRAWS; i++) {
    const slice = evoSession({ ref: `doubleg-${i}`, kind: 'race', track: TRACK, tMs: T1.tMs, rng, evolution: THETA, gamma: T1.gamma, noiseMs: NOISE });
    const gammaRead = T1.gamma + SIGMA_GAMMA * normal(rng);
    const values = merged(base, perSetting(TRACK, FUEL_EFFECT, () => pv(gammaRead, SIGMA_GAMMA)));
    const o = e.observe(e.measure(slice, CTX), lookup(values), CTX).values[EVO_REF];
    if (o?.kind !== 'normal') throw new Error('no evolution observation');
    const gammaRef = Object.keys(o.sensitivities).find((r) => r.startsWith(`${TRACK}|${FUEL_EFFECT}`)) as ValueRef | undefined;
    if (gammaRef === undefined) throw new Error('the observation has no sensitivity to γ');
    out.push({ theta: o.value, variance: o.variance, sGamma: o.sensitivities[gammaRef] as number, gammaRef });
  }
  return out;
};

const mean = (xs: readonly number[]): number => xs.reduce((a, x) => a + x, 0) / xs.length;

describe('DOUBLEG: γ uncertain, its spread counted once in a session evolution (math §8.1, §12)', () => {
  const all = draws();
  const trueVar = mean(all.map((d) => (d.theta - THETA) ** 2));
  const obsVar = mean(all.map((d) => d.variance));
  const sGamma = mean(all.map((d) => d.sGamma));

  it('the case is one where a double count shows: γ moves the observation (its sensitivity × spread is a sizeable part of its variance)', () => {
    expect((sGamma * SIGMA_GAMMA) ** 2 / obsVar).toBeGreaterThan(0.2);
  });

  it("the observation's variance (what the τ step and sessionValue read) is its true error variance over γ's error and the laps' noise", () => {
    expect(Math.abs(obsVar / trueVar - 1), `reported ${obsVar}, truth ${trueVar}`).toBeLessThan(0.1);
  });

  it("the refined value's spread through chainCovariance (value + level, γ a learned value of its spread): the truth's posterior", () => {
    const d = all[0] as Draw;
    // the evolution's learned value wide, so the session's level rests on its observation alone (the truth's posterior)
    const sigmaE = 10 * Math.sqrt(trueVar);
    const values: ChainedValue[] = [
      { ref: d.gammaRef, value: T1.gamma, own: SIGMA_GAMMA, df: 10, sensitivities: {} },
      { ref: EVO_REF, value: T1.evolution, own: sigmaE, df: 10, sensitivities: {} },
    ];
    // as drawObservations hands it (entry unit, scale 1): value − learned, its sensitivities plus −1 on the value itself
    const draw: LevelDraw = {
      ref: EVO_REF,
      target: 'doubleg-0',
      tauRound: 0,
      tauSession: 0,
      nu: LEARN_HYPER_DEFAULTS.nu,
      rate: false,
      observations: [{ session: 'doubleg-0', value: d.theta - T1.evolution, variance: d.variance, sensitivities: { [d.gammaRef]: d.sGamma, [EVO_REF]: -1 } }],
      members: [{ ref: EVO_REF, c: 1 }],
    };
    const reported = (chainCovariance(values, [draw], [EVO_REF])[0] as number[])[0] as number;
    const truth = 1 / (1 / (sigmaE * sigmaE) + 1 / trueVar);
    expect(Math.abs(reported / truth - 1), `reported ${reported}, truth ${truth}`).toBeLessThan(0.1);
  });
});
