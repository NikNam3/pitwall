// The lap formula's wet term (simulator switch Task A; R92; math §2.1, §13): until the wet estimators exist (E19, E20),
// a slick lap adds `1 · w` (its zero point), an inter or wet lap adds its dry offset against medium plus its slope · w,
// from one owner, `wetParamsOf` (forecast-field's config). A dry lap (no wetness, or 0) is the formula as it was.
import type { LapValues, WetParams } from '@pitwall/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { wetParamsOf } from '../../../src/shared/forecast-field/wet-params.ts';
import { lapFormulaMs, type LapState, type RaceStartValues } from '../../../src/shared/lap-formula/index.ts';

const V: LapValues = {
  baseMs: 90_000,
  fieldLevel: 0.001,
  evolution: -0.0002,
  car: 0.003,
  driver: -0.001,
  difficulty: -0.0008,
  raceMode: 0.002,
  freshOffset: -0.006,
  lossCurveMs: [40, 90, 150, 230, 330, 520, 1_100],
  lossScale: 1.1,
  warmupMs: [900, 250],
  fuelEffectMsPerKg: 30,
};

const DRY: LapState = { progressLaps: 12, fuelKg: 60, setAgeLaps: 5, wearPct: 11, difficulty: 95, race: true };

/** The wet values the formula is handed (planted, not config's). */
const WET: WetParams = { slopePerMs: { slick: 1, inter: 0.5, wet: 0.25 }, offsetMs: { inter: 3_500, wet: 8_100 } };

const dry = lapFormulaMs(V, DRY);

describe('lapFormulaMs: the wet term (R92)', () => {
  it('an inter lap at w = 2000 with slope 0.5 and offset 3500 is 4500 ms over the dry lap', () => {
    expect(lapFormulaMs(V, { ...DRY, wetnessMs: 2_000, tyreType: 'inter' }, undefined, WET) - dry).toBeCloseTo(4_500, 9);
  });

  it("a slick's lap at w = 2000 is 2000 ms over the dry lap (slope 1, no offset)", () => {
    expect(lapFormulaMs(V, { ...DRY, wetnessMs: 2_000, tyreType: 'slick' }, undefined, WET) - dry).toBeCloseTo(2_000, 9);
  });

  it('a lap without a tyre type is a slick lap', () => {
    expect(lapFormulaMs(V, { ...DRY, wetnessMs: 1_200 }, undefined, WET) - dry).toBeCloseTo(1_200, 9);
  });

  it("a wet's lap at w = 1000 carries its own offset and slope: 8100 + 0.25 · 1000", () => {
    expect(lapFormulaMs(V, { ...DRY, wetnessMs: 1_000, tyreType: 'wet' }, undefined, WET) - dry).toBeCloseTo(8_350, 9);
  });

  it("an inter's offset acts at w = 0 too: the dry offset against medium", () => {
    expect(lapFormulaMs(V, { ...DRY, wetnessMs: 0, tyreType: 'inter' }, undefined, WET) - dry).toBeCloseTo(3_500, 9);
  });

  it('the wet term adds to the start term on a race-start lap', () => {
    const start: RaceStartValues = { lap1Ms: 3_000, gridSlopeMs: 200, lap2Ms: 800, driverMs: 50 };
    const s: LapState = { ...DRY, raceStart: { lap: 1, slot: 4 } };
    expect(lapFormulaMs(V, { ...s, wetnessMs: 500, tyreType: 'inter' }, start, WET) - lapFormulaMs(V, s, start)).toBeCloseTo(3_750, 9);
  });

  it('absent or zero wetness on a slick: every lap is the formula as it was (with or without wet values)', () => {
    const state = fc.record({
      progressLaps: fc.integer({ min: 0, max: 70 }),
      fuelKg: fc.double({ min: 0, max: 110, noNaN: true }),
      setAgeLaps: fc.integer({ min: 0, max: 40 }),
      wearPct: fc.double({ min: 0, max: 80, noNaN: true }),
      difficulty: fc.option(fc.integer({ min: 0, max: 110 }), { nil: null }),
      race: fc.boolean(),
      raceStart: fc.option(fc.record({ lap: fc.constantFrom(1 as const, 2 as const), slot: fc.option(fc.integer({ min: 1, max: 22 }), { nil: null }) }), { nil: undefined }),
    });
    const start: RaceStartValues = { lap1Ms: 2_500, gridSlopeMs: 300, lap2Ms: 600, driverMs: -40 };
    fc.assert(
      fc.property(state, fc.constantFrom(undefined, 0), fc.constantFrom(undefined, 'slick' as const), ({ raceStart, ...rest }, w, type) => {
        const s: LapState = { ...rest, ...(raceStart === undefined ? {} : { raceStart }) };
        const old = lapFormulaMs(V, s, start);
        const withWet = { ...s, ...(w === undefined ? {} : { wetnessMs: w }), ...(type === undefined ? {} : { tyreType: type }) };
        expect(lapFormulaMs(V, withWet, start, WET)).toBe(old);
        expect(lapFormulaMs(V, withWet, start)).toBe(old);
      }),
      { numRuns: 200 },
    );
  });
});

describe('wetParamsOf: the one owner of the kept wet values (R92; C43)', () => {
  it("the inter's and wet's slopes and offsets are forecast-field's config; the slick's slope is 1", () => {
    const config = { 'forecast-field': { interOffsetMs: 3_100, wetOffsetMs: 7_300, interMsPerWetnessMs: 0.42, wetMsPerWetnessMs: 0.21 } };
    expect(wetParamsOf({ config })).toEqual({ slopePerMs: { slick: 1, inter: 0.42, wet: 0.21 }, offsetMs: { inter: 3_100, wet: 7_300 } });
  });

  it('without overrides: the declared config values, plain numbers', () => {
    const p = wetParamsOf({ config: {} });
    expect(p.slopePerMs.slick).toBe(1);
    for (const x of [p.slopePerMs.inter, p.slopePerMs.wet, p.offsetMs.inter, p.offsetMs.wet]) expect(Number.isFinite(x)).toBe(true);
    expect(structuredClone(p)).toEqual(p);
  });
});
