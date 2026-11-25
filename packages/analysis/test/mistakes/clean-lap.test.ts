// F6's clean-lap rule, exported once (C43; race model Plan 2 M8b): `isCleanLap` is the rule `mistakes` itself applies.
// Behaviour test: a lap counts toward a car's reference (`referenceLaps`) exactly when `isCleanLap` says it is clean,
// whichever field of the record makes it so or not.
import { describe, expect, it } from 'vitest';
import type { LapRecord } from '@pitwall/domain';
import { isCleanLap } from '../../src/mistakes/index.ts';
import { APART_MS, lapsOf, raceOf, run, type CarRun } from './race.ts';

/** Lap records that differ from a clean one in one field each (and the clean one). */
const VARIANTS: Record<string, Partial<LapRecord>> = {
  clean: {},
  invalid: { valid: { lap: false, sectors: [false, true, true] } },
  invalidSectorOnly: { valid: { lap: true, sectors: [true, false, true] } },
  inLap: { inLap: true },
  outLap: { outLap: true },
  sc: { scShare: 1 },
  partSc: { scShare: 0.2 },
  vsc: { vscShare: 0.5 },
};

describe("F6's exported clean-lap rule (C43)", () => {
  for (const [name, over] of Object.entries(VARIANTS)) {
    for (const lapNumber of [1, 2]) {
      it(`${name} lap ${lapNumber}: counts toward the reference exactly when isCleanLap says so`, () => {
        // car 0 drives 2 laps, the variant on lap `lapNumber`, the other lap a plain lap 1 or 2
        const runs: CarRun[] = [
          { car: 0, startAt: 0, laps: 2, lapOver: (n) => (n === lapNumber ? over : {}) },
          { car: 1, startAt: APART_MS, laps: 2 },
        ];
        const out = run(raceOf({ runs }));
        const records = lapsOf(runs[0]!);
        const expected = records.filter((l) => isCleanLap(l)).length;
        expect(out.referenceLaps[0]).toBe(expected);
      });
    }
  }

  it('the plain lap 2 is clean and lap 1 never (a standing start)', () => {
    const records = lapsOf({ car: 0, startAt: 0, laps: 2 });
    expect(isCleanLap(records[0])).toBe(false);
    expect(isCleanLap(records[1])).toBe(true);
    expect(isCleanLap(undefined)).toBe(false);
  });
});
