// The forecast's field without profile draws (race model Plan 2 Task C7; math §12; C2, C38): `createField` takes
// `start.profileDraws` only when present; without it (every run in Plan 2) today's draws are unchanged. The hash is
// today's output, pinned before C7's change to `race-forecast/field.ts` and `draws.ts`.
import { createHash } from 'node:crypto';
import type { Policy, StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../../src/race-forecast/index.ts';
import { drawn, NOISY, startingPoint } from '../../race-forecast/start.ts';

/** Today's determinism hash of `outputHash` (sha256, hex), taken on the base before C7. */
const TODAY = 'bbe2131a1c0d866d37e927c85c1d1df5645d20d8f7e6dc498552ea3f6713a088';

const policies = (n: number): Policy[] => Array.from({ length: n }, (_, c) => ({ stops: c % 2 === 0 ? [{ lap: 12, compound: 'hard' }] : [{ lap: 15, compound: 'medium' }] }));

/** Every forecast of six drawn scenarios (one with an SC) under three seeds, hashed: positions, gaps and race times. */
const outputHash = (start: StartingPoint): string => {
  const h = createHash('sha256');
  for (const seed of [1, 2, 3]) {
    for (let s = 1; s <= 6; s++) {
      const scenario = drawn(s, s === 4 ? [{ kind: 'sc', fromLap: 8, toLap: 10 }] : []);
      const r = raceForecast(start, policies(start.cars), scenario, createRng(seed * 100 + s));
      h.update(Buffer.from(r.position.buffer, r.position.byteOffset, r.position.byteLength));
      h.update(Buffer.from(r.gapMs.buffer, r.gapMs.byteOffset, r.gapMs.byteLength));
      h.update(Buffer.from(r.raceTimeMs.buffer, r.raceTimeMs.byteOffset, r.raceTimeMs.byteLength));
    }
  }
  return h.digest('hex');
};

const START = startingPoint({ lap: 5, lapsTotal: 25, cars: [0, 1_500, 3_200, 5_000, 7_400, 9_000].map((gapMs) => ({ ...NOISY, gapMs })) });

describe('createField without profileDraws (C7; C38)', () => {
  it('without profileDraws: today\'s output (determinism hash)', () => {
    expect(START.profileDraws).toBeUndefined();
    expect(outputHash(START)).toBe(TODAY);
  });
});
