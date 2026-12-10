import { describe, expect, it } from "vitest";
import { known, unknown } from "@pitwall/domain";
import { FUEL_ENTRIES, type FuelOutput } from "@pitwall/analysis";
import fuel from "../../../src/features/fuel/register.ts";

const state = (kg: number) => ({
  kg: known(kg, 1),
  burnKgPerLap: known(1.5, 1),
  lapsOfFuel: known(kg / 1.5, 1),
  lapsLeft: known(18, 1),
  marginLaps: known(2, 1),
  saveTargetKgPerLap: unknown("notApplicable"),
  gameRemainingLaps: known(20, 1),
  mix: known("standard" as const, 1),
});

// the row's four and their four scatters (E14 Q1 A)
const ESTIMATOR_IDS = [
  "fuel.base",
  "fuel.sc-burn",
  "fuel.vsc-burn",
  "fuel.burn-factor",
  "fuel.base-noise",
  "fuel.sc-noise",
  "fuel.vsc-noise",
  "fuel.driver-burn-noise",
  "fuel.field-burn-noise",
];

describe("fuel feature", () => {
  it("registers the calculator fuel, per estimator its round and refined calculators, the unit's fuel-refined, and binds fuel.car to fuel", () => {
    expect(fuel.name).toBe("fuel");
    expect(fuel.calculators.map((c) => c.id).sort()).toEqual(
      ["fuel", "fuel-refined", ...ESTIMATOR_IDS.flatMap((id) => [`round:${id}`, `refined:${id}`])].sort(),
    );
    expect(fuel.topics).toHaveLength(1);
    expect(fuel.topics[0]).toMatchObject({
      topic: "fuel.car",
      from: "fuel",
      select: expect.any(Function),
    });
  });

  it("declares fuel's entries and its eight estimators (race model E14; C62a)", () => {
    expect(fuel.entries).toBe(FUEL_ENTRIES);
    expect((fuel.estimators ?? []).map((e) => e.id).sort()).toEqual([...ESTIMATOR_IDS].sort());
  });

  it("each refined:<id> runs on the live tag laps and on profiles (M8)", () => {
    for (const id of ESTIMATOR_IDS) {
      const calc = fuel.calculators.find((c) => c.id === `refined:${id}`);
      expect(calc?.cadence).toEqual({ onChange: ["laps", "weather", "profiles"] });
    }
  });

  it("select returns the value for params.carId and undefined for an unknown car", () => {
    const binding = fuel.topics[0] as unknown as {
      select: (out: FuelOutput, params: object) => unknown;
    };
    const out = { 0: state(30), 5: state(12) } as unknown as FuelOutput;
    expect(binding.select(out, { carId: 0 })).toEqual(state(30));
    expect(binding.select(out, { carId: 5 })).toEqual(state(12));
    expect(binding.select(out, { carId: 7 })).toBeUndefined();
    expect(binding.select(out, {})).toBeUndefined();
  });
});
