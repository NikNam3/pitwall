// A pulled kind-3 value's sensitivities are math §8.1's secants (supervisor ruling Task O Q3 a; simulator switch Task X
// item 4): to its parent, and to each read value its own value rests on, each over the read's ± own spread (one-sided at
// its declared range's edge), computed here from two runs of the pull at the read's two points. The read's shift moves
// the own value by its sensitivity (the own value is linear in it). Planted numbers are this file's own, placed by the
// keys' declared ranges; each read's total spread is twice its own (the step is the own spread).
import { describe, expect, it } from 'vitest';
import { type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { pulledToZero, pulledValue, type Own } from '../../src/tyre-pace/common.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { onResult, rangeOf, secantOf, secantPoints } from '../shared/refine/secant.ts';
import { CTX, ref } from './support.ts';

const KEY: EntryKey = 'tyre-pace.freshOffset';
const POP: ProfileId = 'tyre:population';
const PARENT_REF: ValueRef = ref(POP, KEY);
const READ_KEY: EntryKey = 'session-levels.base';
const READ_REF: ValueRef = ref('track:3', READ_KEY);

const [lo, hi] = rangeOf(KEY);
const width = hi - lo;
/** The between spread: a twentieth of the range, so a pull over a few of them is far from linear (Student-t, R65). */
const TB = width / 20;
const SE = TB / 2;

const [rlo, rhi] = rangeOf(READ_KEY);
/** The read value T and its own spread, inside its range both ways. */
const T = (rlo + rhi) / 2;
const T_OWN = (rhi - rlo) / 10;
/** The own value's sensitivity to T: a step of T's own spread moves it by two between spreads. */
const S = (2 * TB) / T_OWN;
const read: ReadValue = (profile, key) => (profile === 'track:3' && key === READ_KEY ? pv(T, 2 * T_OWN, T_OWN) : undefined);

/** The same secant, up to rounding. */
const TOL = (want: number): number => 1e-9 * Math.abs(want) + 1e-15;

const own = (value: number, sensitivities?: Record<ValueRef, number>): Own => ({ value, se: SE, sessions: [], ...(sensitivities !== undefined && { sensitivities }) });
const valueOf = (v: ProfileValue): number => {
  if (!v.value.known) throw new Error('unknown');
  return v.value.value;
};

describe('pulledValue: sensitivities are §8.1 secants', () => {
  const cases = [
    { name: 'a parent mid-range (central)', p: lo + width / 2, o: width / 8 },
    { name: "a parent near its range's lower edge (one-sided upward)", p: lo + width / 40, o: width / 8 },
  ];
  for (const c of cases) {
    it(`${c.name}: the parent's sensitivity is the secant of two pulls at the parent's ± own spread`, () => {
      const [from, to] = secantPoints(c.p, c.o, KEY);
      expect(c.name.includes('central') ? from < 0 && to > 0 : from === 0).toBe(true);
      const x = c.p + 3 * TB;
      const parent = (by: number): ProfileValue => pv(c.p + by, 2 * c.o, c.o);
      const got = pulledValue(own(x), parent(0), PARENT_REF, TB, read, CTX).sensitivities[PARENT_REF] as number;
      const want = secantOf((by) => valueOf(pulledValue(own(x), parent(by), PARENT_REF, TB, read, CTX)), c.p, c.o, KEY, onResult(KEY, valueOf(pulledValue(own(x), parent(0), PARENT_REF, TB, read, CTX))));
      expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThanOrEqual(TOL(want));
    });
  }

  it("a read value's sensitivity is the secant of two pulls at the read's ± own spread (the own value moved by its sensitivity)", () => {
    const p = lo + width / 2;
    const parent = pv(p, width / 8, width / 8);
    const x = p + 2 * TB;
    const got = pulledValue(own(x, { [READ_REF]: S }), parent, PARENT_REF, TB, read, CTX).sensitivities[READ_REF] as number;
    const want = secantOf((by) => valueOf(pulledValue(own(x + S * by), parent, PARENT_REF, TB, read, CTX)), T, T_OWN, READ_KEY, onResult(KEY, valueOf(pulledValue(own(x), parent, PARENT_REF, TB, read, CTX))));
    expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThanOrEqual(TOL(want));
  });
});

describe('pulledToZero: a read value’s sensitivity is a §8.1 secant', () => {
  it("the secant of two pulls toward the zero point at the read's ± own spread (the own value moved by its sensitivity)", () => {
    const zero = lo + width / 2;
    const x = zero + 2 * TB;
    const got = pulledToZero(own(x, { [READ_REF]: S }), zero, TB, read, CTX, 3, KEY).sensitivities[READ_REF] as number;
    const want = secantOf((by) => valueOf(pulledToZero(own(x + S * by), zero, TB, read, CTX, 3, KEY)), T, T_OWN, READ_KEY, onResult(KEY, valueOf(pulledToZero(own(x), zero, TB, read, CTX, 3, KEY))));
    expect(Math.abs(got - want), `${got} against ${want}`).toBeLessThanOrEqual(TOL(want));
  });
});
