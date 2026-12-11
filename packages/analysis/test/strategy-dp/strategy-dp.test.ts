// `strategy-dp` (SP4.3b spec §6, plan 4.3b1 Task 18; SP4.3c spec §5.4, plan Task 19; simulator switch Task E): one
// car's stops and compounds to the flag by dynamic programming on the point race model, expected over the SC/VSC chances
// of each lap, per weather world; a plan is a stop list (SP4.3d spec §5.1) (C50); pure and without randomness (C2).
// `support.ts` states how these tests read the input and the result, and holds the brute force and the deterministic
// enumeration the rows compare with.
import type { NoiseCompound, StopTimeMixture } from '@pitwall/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { solveDp, type DpInput, type DpPlan, type DpResult } from '../../src/strategy-dp/index.ts';
import { HAZARD } from '../race-hazard/support.ts';
import {
  bestDeterministic,
  bruteForce,
  chancesFrom,
  DRY,
  dpInput,
  everySequence,
  everyStopList,
  LAP,
  meetsLimit,
  meetsRule,
  NO_SETS,
  PACE_MS,
  plansBySequence,
  plansOf,
  raceTimeMs,
  sequenceOf,
  stintsOf,
  WEAR_RATES,
  worldOf,
  type DpSpec,
  type LapSpec,
} from './support.ts';

const TOL_MS = 1e-6;

const dryArb = fc.constantFrom<NoiseCompound>(...DRY);
const scaled = (min: number, max: number, by: number) => fc.integer({ min, max }).map((x) => x / by);
const pmfArb = fc.array(fc.integer({ min: 1, max: 10 }), { minLength: 1, maxLength: 2 }).map((w) => {
  const sum = w.reduce((s, x) => s + x, 0);
  return w.map((x) => x / sum);
});

/**
 * A lap model with every term drawn; neutralised laps wear and burn as green ones (the brute force follows each path's
 * own wear; the neutralised factors are pinned on certain neutralisations, `strategy-dp.model.test.ts`).
 */
const lapModelArb: fc.Arbitrary<LapSpec> = fc
  .record({
    offsets: fc.tuple(fc.integer({ min: -500, max: 800 }), fc.integer({ min: -500, max: 800 }), fc.integer({ min: -500, max: 800 })),
    fuelMsPerKg: fc.integer({ min: 0, max: 40 }),
    convexFromPct: fc.integer({ min: 0, max: 40 }),
    convexMsPerPct2: scaled(0, 20, 10),
    cold: fc.tuple(fc.integer({ min: 0, max: 1_500 }), fc.integer({ min: 0, max: 800 })),
    scPace: scaled(110, 160, 100),
    vscPace: scaled(110, 150, 100),
  })
  .map((r) => ({
    ...LAP,
    compoundOffsetMs: { soft: r.offsets[0], medium: r.offsets[1], hard: r.offsets[2], inter: 0, wet: 0 },
    fuelMsPerKg: r.fuelMsPerKg,
    convexFromPct: r.convexFromPct,
    convexMsPerPct2: r.convexMsPerPct2,
    coldTyreMs: r.cold,
    neutralised: { sc: { paceFactor: r.scPace, wearFactor: 1, fuelFactor: 1 }, vsc: { paceFactor: r.vscPace, wearFactor: 1, fuelFactor: 1 } },
  }));

/** A role's stop-level mixture (R87): three ascending levels, their chances, a jitter the DP never reads. */
export const mixtureArb: fc.Arbitrary<StopTimeMixture> = fc
  .record({
    fast: fc.integer({ min: 1_800, max: 2_600 }),
    slow: fc.integer({ min: 0, max: 2_000 }),
    stuck: fc.integer({ min: 2_000, max: 10_000 }),
    odds: fc.tuple(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 2 })),
  })
  .map((r) => {
    const sum = r.odds[0] + r.odds[1] + r.odds[2];
    return { levelMs: [r.fast, r.fast + r.slow, r.fast + r.slow + r.stuck], probabilities: [r.odds[0] / sum, r.odds[1] / sum, r.odds[2] / sum], jitterMs: 300 };
  });

/** A wear limit (%; sometimes none) and the dry compounds' worst corner shares: the stint limits `lapsToLimitFrom` gives (R90). */
const limitArb = fc.record({
  limitPct: fc.option(fc.integer({ min: 4, max: 40 }), { nil: null }),
  worst: fc.tuple(scaled(100, 150, 100), scaled(100, 150, 100), scaled(100, 150, 100)),
});

/** Per dry compound its corner shares: the front left the worst at `worst`, the rest 1 (R90). */
const sharesOf = (worst: readonly [number, number, number]) => ({
  soft: { fl: worst[0], fr: 1, rl: 1, rr: 1 },
  medium: { fl: worst[1], fr: 1, rl: 1, rr: 1 },
  hard: { fl: worst[2], fr: 1, rl: 1, rr: 1 },
});

const worldArb = fc.record({
  wetness: fc.array(fc.integer({ min: 0, max: 2_000 }), { minLength: 10, maxLength: 10 }),
  traffic: fc.array(fc.integer({ min: 0, max: 3_000 }), { minLength: 10, maxLength: 10 }),
});

/**
 * A small race for the brute force: ≤ 10 laps, ≤ 2 new sets (so ≤ 2 stops), a hazard on at most two laps, one or two
 * weather worlds, each compound its own wear rate and ν, and sometimes a limit on a set's laps.
 */
const smallRaceArb: fc.Arbitrary<DpInput> = fc
  .record({
    laps: fc.integer({ min: 2, max: 10 }),
    fromLap: fc.integer({ min: 1, max: 20 }),
    lap: lapModelArb,
    compound: dryArb,
    tyreAge: fc.integer({ min: 0, max: 10 }),
    rates: fc.tuple(scaled(0, 40, 10), scaled(0, 40, 10), scaled(0, 40, 10)),
    deg: fc.tuple(fc.integer({ min: 0, max: 80 }), fc.integer({ min: 0, max: 80 }), fc.integer({ min: 0, max: 80 })),
    limit: limitArb,
    paceMs: fc.integer({ min: 80_000, max: 100_000 }),
    fuelKg: fc.integer({ min: 0, max: 30 }),
    role: fc.constantFrom<'ai' | 'human'>('ai', 'human'),
    stationary: mixtureArb,
    difficulty: fc.option(fc.integer({ min: 70, max: 110 }), { nil: null }),
    stretchEndFraction: scaled(0, 40, 100),
    sets: fc.array(dryArb, { maxLength: 2 }),
    owes: fc.boolean(),
    green: fc.integer({ min: 15_000, max: 30_000 }),
    vscShare: scaled(50, 80, 100),
    scShare: scaled(40, 60, 100),
    hazardLaps: fc.array(fc.record({ at: fc.nat(9), sc: scaled(0, 50, 100), vsc: scaled(0, 30, 100) }), { maxLength: 2 }),
    scDur: pmfArb,
    vscDur: pmfArb,
    active: fc.option(fc.record({ condition: fc.constantFrom<'sc' | 'vsc'>('sc', 'vsc'), remaining: pmfArb }), { nil: null }),
    worlds: fc.array(worldArb, { minLength: 1, maxLength: 2 }),
  })
  .map((r) => {
    const rates = { ...WEAR_RATES, soft: r.rates[0], medium: r.rates[1], hard: r.rates[2] };
    const scByLap: number[] = [];
    const vscByLap: number[] = [];
    for (const h of r.hazardLaps) {
      if (h.at >= r.laps) continue;
      scByLap[h.at] = h.sc;
      vscByLap[h.at] = h.vsc;
    }
    const sets: Partial<Record<NoiseCompound, number>> = {};
    for (const c of r.sets) sets[c] = (sets[c] ?? 0) + 1;
    return dpInput({
      fromLap: r.fromLap,
      totalLaps: r.fromLap + r.laps - 1,
      lap: r.lap,
      car: {
        compound: r.compound,
        tyreAge: r.tyreAge,
        wearPct: r.tyreAge * rates[r.compound],
        fuelKg: r.fuelKg,
        paceMs: r.paceMs,
        degMsPerLap: { soft: r.deg[0], medium: r.deg[1], hard: r.deg[2] },
        wearRatePct: rates,
        cornerShare: sharesOf(r.limit.worst),
        role: r.role,
        stationary: r.stationary,
        lap: { difficulty: 0.001 },
      },
      ...(r.limit.limitPct !== null && { limitPct: r.limit.limitPct }),
      difficulty: r.difficulty,
      stretchEndFraction: r.stretchEndFraction,
      sets,
      owesSecondCompound: r.owes,
      pitLossMs: { green: r.green, vsc: r.green * r.vscShare, sc: r.green * r.scShare, inLapShare: 0.3 },
      scByLap,
      vscByLap,
      scDur: r.scDur,
      vscDur: r.vscDur,
      active: r.active === null ? null : { condition: r.active.condition, remaining: Float64Array.from(r.active.remaining) },
      worlds: r.worlds.map((w, i) => ({ u: (i + 0.5) / r.worlds.length, wetnessByLap: w.wetness, trafficMsByLap: w.traffic })),
    });
  });

/** A race of up to 30 laps and up to 3 stops, a hazard on every lap. */
const raceArb: fc.Arbitrary<DpInput> = fc
  .record({
    laps: fc.integer({ min: 2, max: 30 }),
    fromLap: fc.integer({ min: 1, max: 30 }),
    lap: lapModelArb,
    compound: dryArb,
    tyreAge: fc.integer({ min: 0, max: 20 }),
    degMsPerLap: fc.integer({ min: 0, max: 80 }),
    sets: fc.tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 })),
    owes: fc.boolean(),
    sc: scaled(0, 10, 100),
    vsc: scaled(0, 5, 100),
    active: fc.option(fc.constantFrom<'sc' | 'vsc'>('sc', 'vsc'), { nil: null }),
  })
  .map((r) =>
    dpInput({
      fromLap: r.fromLap,
      totalLaps: r.fromLap + r.laps - 1,
      lap: r.lap,
      car: { compound: r.compound, tyreAge: r.tyreAge, wearPct: r.tyreAge * WEAR_RATES[r.compound], degMsPerLap: r.degMsPerLap },
      sets: { soft: r.sets[0], medium: r.sets[1], hard: r.sets[2] },
      owesSecondCompound: r.owes,
      scByLap: Array.from({ length: r.laps }, () => r.sc),
      vscByLap: Array.from({ length: r.laps }, () => r.vsc),
      scDur: [0.2, 0.3, 0.3, 0.2],
      vscDur: [0.6, 0.4],
      active: r.active === null ? null : { condition: r.active, remaining: Float64Array.from([0.5, 0.5]) },
    }),
  );

const close = (actual: number, expected: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThanOrEqual(TOL_MS);
};

/** Every plan of a result: its plans, `boxThisLap` (where not `null`) and `continue`. */
const everyPlan = (r: DpResult): DpPlan[] => [...r.plans, ...(r.boxThisLap === null ? [] : [r.boxThisLap]), r.continue];

describe('strategy-dp: exactness', () => {
  // Task 19 row 3 (ported from 4.3b1 Task 18 row 1): per world
  it('equals brute force on races of ≤ 10 laps and ≤ 2 stops, per weather world', () => {
    fc.assert(
      fc.property(smallRaceArb, (input) => {
        const r = solveDp(input);
        expect(new Set(r.plans.map((p) => p.world)).size, 'every plan tagged with a world of the input').toBeLessThanOrEqual(input.worlds.length);
        for (const p of r.plans) expect(p.world >= 0 && p.world < input.worlds.length, `world ${p.world}`).toBe(true);
        input.worlds.forEach((_, w) => {
          const truth = bruteForce(input, w);
          const own = plansOf(r.plans, w);
          const plans = plansBySequence(own);
          expect([...plans.keys()].sort(), `world ${w}: the sequences`).toEqual([...truth.bySequence.keys()].sort());
          for (const [sequence, ms] of truth.bySequence) close(plans.get(sequence)!.expectedMs, ms, `world ${w}, sequence '${sequence}'`);
          for (let i = 1; i < own.length; i++) expect(own[i]!.expectedMs).toBeGreaterThanOrEqual(own[i - 1]!.expectedMs);
        });
        // box this lap and continue: the first world's
        const first = bruteForce(input, 0);
        if (first.boxThisLap === null) expect(r.boxThisLap).toBeNull();
        else {
          close(r.boxThisLap!.expectedMs, first.boxThisLap, 'boxThisLap');
          expect(r.boxThisLap!.world).toBe(0);
        }
        close(r.continue.expectedMs, first.continue, 'continue');
        expect(r.continue.world).toBe(0);
      }),
      { numRuns: 40, seed: 18 },
    );
  });

  // 4.3b1 Task 18 row 2
  it('with no SC chance and no wear an extra stop never shortens the expected time', () => {
    const noWearArb = fc
      .record({
        laps: fc.integer({ min: 2, max: 30 }),
        compound: dryArb,
        offset: fc.integer({ min: -300, max: 300 }),
        cold: fc.tuple(fc.integer({ min: 0, max: 1_500 }), fc.integer({ min: 0, max: 800 })),
        sets: fc.tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 2 })),
        owes: fc.boolean(),
        role: fc.constantFrom<'ai' | 'human'>('ai', 'human'),
        stationary: mixtureArb,
        green: fc.integer({ min: 15_000, max: 30_000 }),
        traffic: fc.array(fc.integer({ min: 0, max: 3_000 }), { minLength: 30, maxLength: 30 }),
      })
      .map((r) =>
        dpInput({
          totalLaps: r.laps,
          lap: { ...LAP, compoundOffsetMs: { soft: r.offset, medium: r.offset, hard: r.offset, inter: r.offset, wet: r.offset }, coldTyreMs: r.cold, convexMsPerPct2: 1 },
          car: { compound: r.compound, degMsPerLap: 60, wearRatePct: { soft: 0, medium: 0, hard: 0, inter: 0, wet: 0 }, role: r.role, stationary: r.stationary },
          sets: { soft: r.sets[0], medium: r.sets[1], hard: r.sets[2] },
          owesSecondCompound: r.owes,
          pitLossMs: { green: r.green, vsc: 0.7 * r.green, sc: 0.5 * r.green, inLapShare: 0.3 },
          trafficMsByLap: r.traffic,
        }),
      );
    fc.assert(
      fc.property(noWearArb, (input) => {
        const best = new Map<number, number>();
        for (const p of solveDp(input).plans) best.set(p.stops.length, Math.min(best.get(p.stops.length) ?? Infinity, p.expectedMs));
        for (const [stops, ms] of best) {
          const more = best.get(stops + 1);
          if (more !== undefined) expect(more, `${stops + 1} stops against ${stops}`).toBeGreaterThanOrEqual(ms - TOL_MS);
        }
      }),
      { numRuns: 40, seed: 18 },
    );
  });

  // 4.3b1 Task 18 row 3
  it('the compound rule always holds in every returned plan', () => {
    fc.assert(
      fc.property(raceArb, (input) => {
        const r = solveDp(input);
        for (const plan of [...r.plans, ...(r.boxThisLap === null ? [] : [r.boxThisLap])]) {
          expect(meetsRule(input, plan.stops), `plan ${sequenceOf(plan.stops)} from ${input.carParams.compound}, owes ${input.owesSecondCompound}`).toBe(true);
        }
      }),
      { numRuns: 30, seed: 18 },
    );
  });

  // 4.3b1 Task 18 row 4
  it("a zero hazard gives the deterministic DP's plan", () => {
    const input = dpInput({
      totalLaps: 20,
      lap: { ...LAP, compoundOffsetMs: { soft: -400, medium: 0, hard: 350, inter: 0, wet: 0 }, fuelMsPerKg: 30, convexFromPct: 30, convexMsPerPct2: 0.5, coldTyreMs: [800, 300] },
      car: { compound: 'medium', tyreAge: 3, wearPct: 6, fuelKg: 40, degMsPerLap: 40, wearRatePct: { ...WEAR_RATES, soft: 3.5, medium: 2, hard: 1.2 } },
      sets: { soft: 1, medium: 1, hard: 1 },
      owesSecondCompound: true,
      pitLossMs: { green: 21_000, vsc: 14_000, sc: 10_000, inLapShare: 0.3 },
      trafficMsByLap: Array.from({ length: 20 }, (_, i) => (i === 9 ? 2_000 : 300 * (i % 3))),
    });
    const truth = bestDeterministic(input);
    // the case has one best plan, clear of the next
    expect(truth.runnerUpMs - truth.ms).toBeGreaterThan(1);
    const best = solveDp(input).plans[0]!;
    expect(best.stops).toEqual(truth.stops);
    close(best.expectedMs, truth.ms, 'the best plan');
  });
});

describe('strategy-dp: base plans per stop count (SP4.3c Task 19, B5)', () => {
  // row 1
  it('the result holds a 0-, 1-, 2- and 3-stop plan whenever feasible', () => {
    const input = dpInput({
      totalLaps: 40,
      lap: { ...LAP, compoundOffsetMs: { soft: -300, medium: 0, hard: 300, inter: 0, wet: 0 } },
      car: { compound: 'medium', degMsPerLap: 40, wearRatePct: { ...WEAR_RATES, soft: 3, medium: 2, hard: 1.2 } },
      sets: { soft: 1, medium: 1, hard: 1 },
      scByLap: Array.from({ length: 40 }, () => 0.04),
      vscByLap: Array.from({ length: 40 }, () => 0.02),
      scDur: [0.3, 0.4, 0.3],
      vscDur: [0.6, 0.4],
    });
    const r = solveDp(input);
    // every sequence within the sets is feasible (no rule, no limit): each is a plan, so every stop count 0–3 is there
    expect(r.plans.map((p) => sequenceOf(p.stops)).sort()).toEqual(everySequence(input).map((s) => s.join('-')).sort());
    expect(new Set(r.plans.map((p) => p.stops.length))).toEqual(new Set([0, 1, 2, 3]));
  });

  // SP4.3d1 Task 3 row 1 (spec §5.1): a plan is a stop list
  it('DP plans: solveDp\'s plans, boxThisLap and continue carry no triggers key', () => {
    const input = dpInput({
      totalLaps: 40,
      lap: { ...LAP, compoundOffsetMs: { soft: -300, medium: 0, hard: 300, inter: 0, wet: 0 } },
      car: { compound: 'medium', degMsPerLap: 40, wearRatePct: { ...WEAR_RATES, soft: 3, medium: 2, hard: 1.2 } },
      sets: { soft: 1, medium: 1, hard: 1 },
      scByLap: Array.from({ length: 40 }, () => 0.04),
      vscByLap: Array.from({ length: 40 }, () => 0.02),
      scDur: [0.3, 0.4, 0.3],
      vscDur: [0.6, 0.4],
    });
    const r = solveDp(input);
    expect(r.boxThisLap, 'the case: box this lap is feasible').not.toBeNull();
    for (const plan of everyPlan(r)) expect(Object.keys(plan), sequenceOf(plan.stops)).not.toContain('triggers');
  });

  // row 4
  it('no rain: one world gives one solve, every plan tagged with it', () => {
    const input = dpInput({ totalLaps: 25, car: { compound: 'medium', degMsPerLap: 40 }, sets: { soft: 1, hard: 1 }, owesSecondCompound: true });
    expect(input.worlds).toHaveLength(1);
    const r = solveDp(input);
    expect(r.plans.length).toBeGreaterThan(0);
    for (const p of everyPlan(r)) expect(p.world, sequenceOf(p.stops)).toBe(0);
    // each sequence once: one solve, not one per draw
    expect(new Set(r.plans.map((p) => sequenceOf(p.stops))).size).toBe(r.plans.length);
  });
});

describe('strategy-dp: the weather worlds (SP4.3c Task 19, O3b, §5.4a)', () => {
  // row 2: the Silverstone shape, synthetic. A car on inters; the wet world stays wet, the dry world's track dries
  // within two laps. Slicks lose 1 ms per ms of wetness (the slick's zero point, R92), inters 1.5 s on a dry track.
  const lap: LapSpec = { ...LAP, compoundOffsetMs: { soft: 0, medium: 0, hard: 0, inter: 1_500, wet: 3_000 } };
  const silverstone = (): DpInput =>
    dpInput({
      totalLaps: 30,
      lap,
      car: { compound: 'inter', degMsPerLap: 0 },
      sets: { medium: 1 },
      worlds: [
        { u: 0.25, weight: 0.5, wetnessByLap: Array.from({ length: 30 }, () => 6_000) },
        { u: 0.75, weight: 0.5, wetnessByLap: Array.from({ length: 30 }, (_, i) => Math.max(0, 6_000 - 3_000 * i)) },
      ],
    });

  it("with rain on every lap of one world its best is no stop on inters, the drying world's a stop to mediums; both returned, tagged", () => {
    const input = silverstone();
    const r = solveDp(input);
    const wet = plansOf(r.plans, 0);
    const dry = plansOf(r.plans, 1);
    expect(wet.length + dry.length, 'every plan is one of the two worlds').toBe(r.plans.length);
    expect(sequenceOf(wet[0]!.stops), 'the wet world: no stop').toBe('');
    expect(sequenceOf(dry[0]!.stops), 'the drying world: a stop to mediums').toBe('medium');
    // each world holds both sequences, valued in its own weather
    for (const [w, plans] of [[0, wet], [1, dry]] as const) {
      expect(plans.map((p) => sequenceOf(p.stops)).sort(), `world ${w}`).toEqual(['', 'medium']);
      for (const p of plans) close(p.expectedMs, raceTimeMs(worldOf(input, w), p.stops), `world ${w}, ${sequenceOf(p.stops)}`);
    }
  });

  it("each world's plans equal a solve of that world alone; boxThisLap, continue and the table are the first world's", () => {
    const input = silverstone();
    const r = solveDp(input);
    input.worlds.forEach((_, w) => {
      const alone = solveDp(worldOf(input, w));
      expect(plansOf(r.plans, w).map((p) => ({ ...p, world: 0 })), `world ${w}`).toEqual(alone.plans);
    });
    const first = solveDp(worldOf(input, 0));
    expect(r.boxThisLap).toEqual(first.boxThisLap);
    expect(r.continue).toEqual(first.continue);
    expect(Array.from(r.table.boxUnderMs)).toEqual(Array.from(first.table.boxUnderMs));
    expect(Array.from(r.table.stayMs)).toEqual(Array.from(first.table.stayMs));
  });
});

describe('strategy-dp: per-compound tyre terms (SP4.3c Task 19, B5, O1)', () => {
  // row 5
  it("after a stop to mediums the medium's own wear rate and ν are used, not the fitted set's", () => {
    const spec = {
      totalLaps: 25,
      car: { compound: 'soft' as const, degMsPerLap: { soft: 60, medium: 10, hard: 5 }, wearRatePct: { ...WEAR_RATES, soft: 3, medium: 1, hard: 0.5 } },
      sets: { medium: 1 },
    };
    const input = dpInput(spec);
    const onMedium = plansBySequence(solveDp(input).plans).get('medium')!;
    // the best one-stop onto mediums by enumeration, each stint on its own compound's terms
    const enumerated = everyStopList(input)
      .filter((stops) => sequenceOf(stops) === 'medium')
      .map((stops) => ({ stops, ms: raceTimeMs(input, stops) }))
      .sort((a, b) => a.ms - b.ms)[0]!;
    expect(onMedium.stops).toEqual(enumerated.stops);
    close(onMedium.expectedMs, enumerated.ms, 'the one-stop onto mediums');
    // the same stops with the medium stint on the soft's terms: far slower, so the terms are the medium's own
    const softTerms = dpInput({ ...spec, car: { ...spec.car, degMsPerLap: { soft: 60, medium: 60, hard: 5 }, wearRatePct: { ...spec.car.wearRatePct, medium: 3 } } });
    expect(raceTimeMs(softTerms, onMedium.stops) - onMedium.expectedMs, 'the soft terms on the medium stint').toBeGreaterThan(1_000);
  });
});

describe('strategy-dp: the wear limit (SP4.3c Task 19, §5.2; R90, review B8: lapsToLimitFrom)', () => {
  // row 6: at a 72 % limit a new soft lasts 8 laps (9 %/lap), a medium 12 (6 %/lap), a hard 18 (4 %/lap); the fitted
  // medium at 30 % has 7 left
  it('no plan holds a stint past its laps to the limit', () => {
    const spec: DpSpec = {
      totalLaps: 40,
      lap: { ...LAP, compoundOffsetMs: { soft: -300, medium: 0, hard: 300, inter: 0, wet: 0 } },
      car: { compound: 'medium', tyreAge: 5, wearPct: 30, degMsPerLap: 10, wearRatePct: { soft: 9, medium: 6, hard: 4 } },
      limitPct: 72,
      sets: { soft: 2, medium: 2, hard: 2 },
      owesSecondCompound: true,
      scByLap: Array.from({ length: 40 }, () => 0.04),
      scDur: [0.3, 0.4, 0.3],
    };
    const input = dpInput(spec);
    const r = solveDp(input);
    expect(r.plans.length, 'some plan meets the limit').toBeGreaterThan(0);
    for (const plan of everyPlan(r)) {
      expect(meetsLimit(input, plan.stops), `${JSON.stringify(plan.stops)}: ${JSON.stringify(stintsOf(input, plan.stops))}`).toBe(true);
    }
    // the fitted set's 7 laps: every plan's first stop by the end of lap 7
    for (const plan of r.plans) expect(plan.stops[0]!.lap, sequenceOf(plan.stops)).toBeLessThanOrEqual(7);
    // without the limit the best plan would run a stint past it (the case)
    const { limitPct: _limit, ...unlimited } = spec;
    const free = dpInput(unlimited);
    expect(meetsLimit(input, solveDp(free).plans[0]!.stops), 'unlimited, the best plan passes the limit').toBe(false);
  });

  it('a car at 74 % (at a 70 % limit: no lap left) has only stop-now plans', () => {
    const input = dpInput({ totalLaps: 30, fromLap: 12, car: { compound: 'medium', tyreAge: 37, wearPct: 74, degMsPerLap: 10 }, limitPct: 70, sets: { medium: 1, hard: 1 } });
    const r = solveDp(input);
    expect(r.plans.length).toBeGreaterThan(0);
    for (const plan of r.plans) expect(plan.stops[0]?.lap, sequenceOf(plan.stops)).toBe(12);
    expect(r.boxThisLap).not.toBeNull();
    close(r.boxThisLap!.expectedMs, r.plans[0]!.expectedMs, 'boxThisLap is the best plan');
    // no set left: no plan at all, and none boxes
    const stuck = solveDp(dpInput({ totalLaps: 30, fromLap: 12, car: { compound: 'medium', tyreAge: 37, wearPct: 74 }, limitPct: 70, sets: NO_SETS }));
    expect(stuck.plans).toEqual([]);
    expect(stuck.boxThisLap).toBeNull();
  });
});

describe('strategy-dp: the hazard', () => {
  // 4.3b1 Task 18 row 5 (Carrasco Heine & Thraves)
  it('a high SC chance around lap 20 moves the best stop towards it or stretches the stint', () => {
    // a one-stop race from softs to hards (the rule); green, the best stop is about lap 15
    const spec = {
      totalLaps: 40,
      lap: { ...LAP, compoundOffsetMs: { soft: 0, medium: 0, hard: 300, inter: 0, wet: 0 } },
      car: { compound: 'soft' as const, degMsPerLap: 40, wearRatePct: { ...WEAR_RATES, soft: 3, hard: 1.5 } },
      sets: { hard: 1 },
      owesSecondCompound: true,
      scDur: [0, 0, 1],
    };
    const green = dpInput(spec);
    const greenStop = bestDeterministic(green).stops[0]!.lap;
    expect(greenStop).toBeLessThan(18);
    const withSc = dpInput({ ...spec, scByLap: Array.from({ length: 40 }, (_, i) => (i + 1 >= 19 && i + 1 <= 22 ? 0.4 : 0)) });
    expect(solveDp(green).plans[0]!.stops[0]!.lap).toBe(greenStop);
    const stop = solveDp(withSc).plans[0]!.stops[0]!.lap;
    expect(stop).toBeGreaterThan(greenStop);
    expect(stop).toBeLessThanOrEqual(22);
  });
});

describe('strategy-dp: edges', () => {
  // 4.3b1 Task 18 row 6
  it('out of new sets: only continue', () => {
    const r = solveDp(
      dpInput({ totalLaps: 25, fromLap: 5, car: { degMsPerLap: 40 }, sets: NO_SETS, scByLap: Array.from({ length: 21 }, () => 0.05), vscByLap: Array.from({ length: 21 }, () => 0.03), scDur: [0.3, 0.4, 0.3] }),
    );
    expect(r.plans.map((p) => p.stops)).toEqual([[]]);
    expect(r.boxThisLap).toBeNull();
    expect(r.continue.stops).toEqual([]);
    close(r.continue.expectedMs, r.plans[0]!.expectedMs, 'continue against the only plan');
  });

  // 4.3b1 Task 18 row 7
  it('one lap left: continue, and boxThisLap only when the rule still demands a stop and a set exists', () => {
    // the last lap a stop can be made on: boxing at its end rejoins for the final lap
    const lastChance = (o: { owes: boolean; sets: Partial<Record<NoiseCompound, number>> }) =>
      solveDp(dpInput({ totalLaps: 30, fromLap: 29, car: { compound: 'medium', tyreAge: 28, wearPct: 56, degMsPerLap: 40 }, sets: o.sets, owesSecondCompound: o.owes }));

    const met = lastChance({ owes: false, sets: { medium: 1, hard: 1 } });
    expect(met.plans[0]!.stops).toEqual([]);
    expect(met.continue.stops).toEqual([]);
    close(met.continue.expectedMs, met.plans[0]!.expectedMs, 'continue is the best');
    if (met.boxThisLap !== null) expect(met.boxThisLap.expectedMs).toBeGreaterThan(met.continue.expectedMs);

    const owed = lastChance({ owes: true, sets: { hard: 1 } });
    expect(owed.boxThisLap?.stops).toEqual([{ lap: 29, compound: 'hard' }]);
    expect(owed.plans[0]!.stops).toEqual([{ lap: 29, compound: 'hard' }]);
    close(owed.plans[0]!.expectedMs, owed.boxThisLap!.expectedMs, 'boxThisLap is the best');
    expect(owed.continue.stops).toEqual([]);

    for (const sets of [NO_SETS, { medium: 1 }]) {
      const none = lastChance({ owes: true, sets });
      expect(none.boxThisLap, `sets ${JSON.stringify(sets)}`).toBeNull();
      expect(none.continue.stops).toEqual([]);
    }
  });

  // 4.3b1 Task 18 row 9
  it('a seeded call is bit-identical', () => {
    const input = dpInput({
      totalLaps: 30,
      lap: { ...LAP, compoundOffsetMs: { soft: -300, medium: 0, hard: 250, inter: 0, wet: 0 }, convexMsPerPct2: 0.4, coldTyreMs: [700, 200] },
      car: { compound: 'soft', degMsPerLap: 35, fuelKg: 45 },
      sets: { soft: 1, medium: 1, hard: 1 },
      owesSecondCompound: true,
      scByLap: chancesFrom(HAZARD, 1, 30, 'sc'),
      vscByLap: chancesFrom(HAZARD, 1, 30, 'vsc'),
      scDur: HAZARD.durationLaps.sc,
      vscDur: HAZARD.durationLaps.vsc,
      worlds: [
        { u: 0.25, trafficMsByLap: Array.from({ length: 30 }, (_, i) => 200 * (i % 4)), wetnessByLap: Array.from({ length: 30 }, (_, i) => 100 * i) },
        { u: 0.75, trafficMsByLap: Array.from({ length: 30 }, (_, i) => 150 * (i % 5)) },
      ],
    });
    const a = solveDp(input);
    const b = solveDp(structuredClone(input));
    expect(b).toEqual(a);
    expect(Array.from(b.table.boxUnderMs)).toEqual(Array.from(a.table.boxUnderMs));
    expect(Array.from(b.table.stayMs)).toEqual(Array.from(a.table.stayMs));
    expect(a.plans[0]!.expectedMs).toBeGreaterThan(30 * PACE_MS);
    // the result is JSON-safe but the table (SP4.3c Task 9's types): plans, boxThisLap, continue round-trip
    const { table: _table, ...rest } = a;
    expect(JSON.parse(JSON.stringify(rest))).toEqual(rest);
  });
});

// SP4.3c Task 15 (O15, C43): the DP burns the starting point's burn (`carParams.fuelBurnKgPerLap`, from
// `shared/fuel-burn.ts`), not its own `fuel ÷ laps left` (`state.ts`'s fuel by lap).
describe('strategy-dp: the fuel burn (SP4.3c Task 15, O15)', () => {
  const MS_PER_KG = 100;
  const fuelled = (fuelBurnKgPerLap: number) =>
    dpInput({ totalLaps: 25, fromLap: 1, lap: { ...LAP, fuelMsPerKg: MS_PER_KG }, car: { degMsPerLap: 0, fuelKg: 30, fuelBurnKgPerLap }, sets: NO_SETS });

  it('a car burning 1.8 kg/lap with 30 kg left plans 16 laps of fuel: 16 full burns, 1.2 kg on lap 17, empty after', () => {
    const r = solveDp(fuelled(1.8));
    // Σ max(0, 30 − 1.8 i), i = 0 … 24: 265.2 kg-laps (30 kg over 25 laps would be 390)
    const kgLaps = Array.from({ length: 25 }, (_, i) => Math.max(0, 30 - 1.8 * i)).reduce((s, kg) => s + kg, 0);
    expect(kgLaps).toBeCloseTo(265.2, 9);
    close(r.continue.expectedMs, 25 * PACE_MS + MS_PER_KG * kgLaps, 'continue: the pace plus the fuel term of the measured burn');
    close(r.continue.expectedMs, raceTimeMs(fuelled(1.8), []), 'and the deterministic race time of the support');
  });

  it('the burn is read, not computed: no burn keeps the fuel to the flag', () => {
    close(solveDp(fuelled(0)).continue.expectedMs, 25 * (PACE_MS + MS_PER_KG * 30), 'no burn');
  });
});
