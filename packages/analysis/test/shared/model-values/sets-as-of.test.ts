// The sets each car held as of a frame (simulator switch S1 Q2, ruled at S2; C8, C23, C43): `setsAsOf(laps)` gives per
// car slot its newest current lap's recorded `tyreSets` (the confirmed record over the provisional one it supersedes,
// C25), with the fitted set's index, as `fixed.setsNow` holds them; a realism-hidden car's stay `unknown('realism')`.
// `setsAtEndOf` is its flattening: every car's sets, cars in slot order. Hand-built lap records (planted sets).
import { carId, known, unknown, type LapRecord, type NoiseCompound, type TyreSet } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../../test-support/builders/index.ts';
import { setsAsOf, setsAtEndOf } from '../../../src/shared/model-values/index.ts';
import { tyreSet } from '../../tyre-model/support.ts';

/** A car's sets: the fitted one (on `fitted`, at `wearPct`) first, then a fresh set of each slick. */
const setsOn = (fitted: NoiseCompound, wearPct: number): TyreSet[] => [
  tyreSet(fitted, { fitted: true, wearPct }),
  ...(['soft', 'medium', 'hard'] as const).map((c) => tyreSet(c)),
];

/** The same sets with the fitted one placed at `index`. */
const fittedAt = (sets: TyreSet[], index: number): TyreSet[] => {
  const [first, ...rest] = sets;
  return [...rest.slice(0, index), first as TyreSet, ...rest.slice(index)];
};

/** Car `car`'s lap `n`, completed at `n` · 90 s, holding `tyreSets`. */
const lapOf = (car: number, n: number, tyreSets: LapRecord['tyreSets'], over: Partial<LapRecord> = {}): LapRecord =>
  lap({ carId: carId(car), lapNumber: n, completedAt: n * 90_000, frame: n * 90 + car, tyreSets, ...over });

describe('setsAsOf: the sets each car held as of the laps (S1 Q2)', () => {
  it("a car's sets = its newest current lap's recorded tyreSets, the fitted index the fitted set's", () => {
    const car0Lap1 = setsOn('soft', 4);
    const car0Lap2 = fittedAt(setsOn('soft', 9), 2);
    const car2Lap1 = fittedAt(setsOn('medium', 3), 1);
    // laps in log order: both cars' lap 1, then car 0's lap 2
    const laps = [lapOf(0, 1, known(car0Lap1, 90_000)), lapOf(2, 1, known(car2Lap1, 90_002)), lapOf(0, 2, known(car0Lap2, 180_000))];
    const sets = setsAsOf(laps);
    expect(sets[0]).toEqual(known({ sets: car0Lap2, fittedIdx: 2 }, 180_000));
    expect(sets[2]).toEqual(known({ sets: car2Lap1, fittedIdx: 1 }, 90_002));
  });

  it('as of an earlier cut: the newest lap of that cut, not a later one', () => {
    const early = setsOn('soft', 4);
    const late = setsOn('soft', 9);
    const lap1 = lapOf(0, 1, known(early, 90_000));
    const lap2 = lapOf(0, 2, known(late, 180_000));
    expect(setsAsOf([lap1])[0]).toEqual(known({ sets: early, fittedIdx: 0 }, 90_000));
    expect(setsAsOf([lap1, lap2])[0]).toEqual(known({ sets: late, fittedIdx: 0 }, 180_000));
  });

  it("a confirmed lap supersedes its provisional record: the confirmed one's sets (current laps, C25)", () => {
    const provisional = lapOf(0, 3, known(setsOn('hard', 1), 270_000), { status: 'provisional' });
    const confirmedSets = setsOn('hard', 2);
    const confirmed = lapOf(0, 3, known(confirmedSets, 270_500), { status: 'confirmed', supersedes: { list: 'laps', index: 0 }, frame: 271 });
    expect(setsAsOf([provisional, confirmed])[0]).toEqual(known({ sets: confirmedSets, fittedIdx: 0 }, 270_500));
  });

  it("a realism-hidden car's sets stay unknown('realism') (C8)", () => {
    const hidden = unknown('realism');
    const laps = [lapOf(0, 1, known(setsOn('soft', 4), 90_000)), lapOf(1, 1, hidden), lapOf(1, 2, hidden)];
    const sets = setsAsOf(laps);
    expect(sets[1]).toEqual(hidden);
    expect(sets[0]?.known).toBe(true);
  });
});

describe('setsAtEndOf: setsAsOf flattened (C43: one owner)', () => {
  it('setsAtEndOf = setsAsOf flattened in slot order', () => {
    const laps = [
      lapOf(3, 1, known(setsOn('medium', 3), 90_003)),
      lapOf(0, 1, known(setsOn('soft', 4), 90_000)),
      lapOf(1, 1, unknown('realism')),
      lapOf(3, 2, known(fittedAt(setsOn('medium', 7), 3), 180_003)),
      lapOf(0, 2, known(setsOn('soft', 8), 180_000)),
    ];
    const flattened = setsAsOf(laps).flatMap((s) => (s?.known === true ? s.value.sets : []));
    expect(flattened.length, 'the laps hold sets').toBeGreaterThan(0);
    expect(setsAtEndOf(laps)).toEqual(flattened);
  });
});
