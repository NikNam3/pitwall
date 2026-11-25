// B6FIX (C89 review of batch 6, findings 1 and 2; C25, C26, C43): F7 (`shared/pit-stretch`) takes the current crossings
// only through the domain's windowed helper (`currentCrossingPositions`) and keeps no superseding logic of its own (no
// read of a crossing's `supersedes`, no rule of the mini-sector recorder); and it compares no frame against a span
// bound: where a stop's box lies against the timing line it asks its caller (`boxBeforeLine`, answered through the
// projection's readers), never reading a box's start or end frame. The helper is wrapped, not replaced: every result
// stays the same.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as domain from '@pitwall/domain';
import { carId, currentCrossingPositions, type MiniSectorCrossing, type PitStopRecord } from '@pitwall/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stopStretches, stretchLosses } from '../../src/shared/pit-stretch/index.ts';

vi.mock('@pitwall/domain', async (importOriginal) => {
  const real = await importOriginal<typeof domain>();
  return { ...real, currentCrossingPositions: vi.fn(real.currentCrossingPositions) };
});

const windowed = vi.mocked(currentCrossingPositions);

const SOURCE = fileURLToPath(new URL('../../src/shared/pit-stretch/index.ts', import.meta.url));

/** `text` without its comments (line and block), so a doc comment naming a field is no read of it. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const LAP = 90_000;
const SEG = LAP / 50;
/** Crossings of laps 9–12 for `car`, every segment, shifted by `delay` from `after` on; each describes the frame `at`. */
const crossingsOf = (car: number, delay = 0, after = Infinity): MiniSectorCrossing[] => {
  const out: MiniSectorCrossing[] = [];
  for (let n = 9; n <= 12; n++)
    for (let seg = 0; seg < 50; seg++) {
      const t = (n - 1) * LAP + seg * SEG;
      const at = t >= after ? t + delay : t;
      out.push({ carId: carId(car), lap: n, segment: seg, at, frame: at });
    }
  return out;
};
const byTime = (a: MiniSectorCrossing, b: MiniSectorCrossing): number => a.at - b.at;

const entry = 9 * LAP + 45 * SEG + 500;
const exit = 10 * LAP + 2 * SEG + 22_000 + 100;
const stop: PitStopRecord = { carId: carId(0), lap: 10, pitLaneEntry: entry, pitLaneExit: exit, pitLaneTimeMs: 20_000, stationaryTimeMs: 3_000, flag: 'green', penaltyServed: false, frame: 0 };
const all = (field: number): MiniSectorCrossing[] => [...crossingsOf(0, 22_000, entry), ...Array.from({ length: field }, (_, i) => crossingsOf(i + 1)).flat()].sort(byTime);

/** `all(4)` with a stale crossing of car 0's lap 11 segment 3 just after pit-lane exit, superseded by the real one (the recorder's rule: same car, lap, segment, within its current lap). */
const withSuperseded = (): MiniSectorCrossing[] => {
  const stale: MiniSectorCrossing = { carId: carId(0), lap: 11, segment: 3, at: exit + 10, frame: exit + 10 };
  const list = [...all(4), stale].sort(byTime);
  const staleAt = list.indexOf(stale);
  return list.map((c) => (c !== stale && c.carId === carId(0) && c.lap === 11 && c.segment === 3 ? { ...c, supersedes: { list: 'crossings' as const, index: staleAt } } : c));
};

describe("F7 keeps no superseding logic of its own (C25: the domain's helper only)", () => {
  beforeEach(() => {
    windowed.mockClear();
  });

  it('its code reads no crossing\'s `supersedes`', () => {
    expect(codeOf(readFileSync(SOURCE, 'utf8'))).not.toMatch(/\bsupersedes\b/);
  });

  it('a stretch over superseded crossings goes through currentCrossingPositions, its result unchanged', () => {
    expect(stretchLosses([stop], withSuperseded(), []).get('0/10')).toEqual({ laneMs: 19_000, inLapMs: 22_000 });
    expect(windowed.mock.calls.length).toBeGreaterThan(0);
  });
});

describe('F7 compares no frame against a span bound (C26: the box side through its caller, from the readers)', () => {
  it('its code names no span bound and no box end frame', () => {
    const code = codeOf(readFileSync(SOURCE, 'utf8'));
    expect(code).not.toMatch(/\b(?:start|end)Frame\b/);
    expect(code).not.toMatch(/\bboxEnds?\b/);
  });

  it("asks `boxBeforeLine` with the stop and the stopping car's line crossing in the stretch, and reports its answer", () => {
    for (const answer of [true, false]) {
      const asked: [PitStopRecord, MiniSectorCrossing][] = [];
      const out = stopStretches([stop], all(4), [], (s, line) => {
        asked.push([s as PitStopRecord, line as MiniSectorCrossing]);
        return answer;
      });
      expect(out.get('0/10')?.boxBeforeLine).toBe(answer);
      expect(asked.length).toBeGreaterThan(0);
      for (const [s, line] of asked) {
        expect(s).toBe(stop);
        // car 0's crossing of the line ending lap 10: segment 0 of lap 11, 22 s late
        expect(line).toMatchObject({ carId: carId(0), lap: 11, segment: 0, at: 10 * LAP + 22_000 });
      }
    }
  });

  it('an unanswered side (no box) and no caller both leave it undefined; the losses stay as they are', () => {
    const asked = stopStretches([stop], all(4), [], () => undefined).get('0/10');
    expect(asked?.boxBeforeLine).toBeUndefined();
    expect(asked).toMatchObject({ laneMs: 19_000, inLapMs: 22_000 });
    expect(stopStretches([stop], all(4), []).get('0/10')?.boxBeforeLine).toBeUndefined();
  });
});
