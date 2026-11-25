// B7FIX finding 3 (C25: readers get current versions only through the domain's helpers, never their own matching): the
// held-zones fold keeps the current lap records through `addLaps` (or `currentLaps`) and the current crossing times
// through `foldCurrentCrossing` (or `currentCrossingTimes` / `currentCrossings` / `currentCrossingPositions`), and its
// code restates neither rule (no provisional-versus-confirmed check of its own). The helpers are wrapped, not replaced:
// every result stays the same. Plus the behaviour: a provisional record after a confirmed one, and an earlier crossing a
// later one of the same car, lap and segment supersedes, leave the held zones as without them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as domain from '@pitwall/domain';
import { addLaps, currentCrossingPositions, currentCrossings, currentCrossingTimes, currentLaps, foldCurrentCrossing, type LapRecord, type MiniSectorCrossing } from '@pitwall/domain';
import type { Projection } from '@pitwall/engine/readers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyHeldZones, foldHeldZones, heldZonesOf } from '../../src/race-interaction/held-zones.ts';
import { associationOf, PASS_TRACK, passProjection, type Trial } from './estimator-support.ts';

vi.mock('@pitwall/domain', async (importOriginal) => {
  const real = await importOriginal<typeof domain>();
  return {
    ...real,
    addLaps: vi.fn(real.addLaps),
    currentLaps: vi.fn(real.currentLaps),
    foldCurrentCrossing: vi.fn(real.foldCurrentCrossing),
    currentCrossingTimes: vi.fn(real.currentCrossingTimes),
    currentCrossings: vi.fn(real.currentCrossings),
    currentCrossingPositions: vi.fn(real.currentCrossingPositions),
  };
});

const lapHelpers = [vi.mocked(addLaps), vi.mocked(currentLaps)];
const crossingHelpers = [vi.mocked(foldCurrentCrossing), vi.mocked(currentCrossingTimes), vi.mocked(currentCrossings), vi.mocked(currentCrossingPositions)];
const calls = (fns: readonly { mock: { calls: unknown[] } }[]): number => fns.reduce((n, f) => n + f.mock.calls.length, 0);
const clear = (): void => {
  for (const f of [...lapHelpers, ...crossingHelpers]) f.mockClear();
};

const SOURCE = fileURLToPath(new URL('../../src/race-interaction/held-zones.ts', import.meta.url));
/** `text` without its comments (line and block), so a doc comment naming a rule is no restatement of it. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const pass = (t: Trial): boolean => (t.lap + t.zone) % 4 === 0;
const race = (): Projection => passProjection({ pairs: [{ advantageMs: 600, pass }, { advantageMs: 900, pass }], association: associationOf(['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21']), laps: 6 }).projection;

describe("the held-zones fold keeps no current-version rule of its own (C25; B7FIX finding 3)", () => {
  beforeEach(clear);

  it('its code checks no lap record\'s provisional or confirmed status', () => {
    expect(codeOf(readFileSync(SOURCE, 'utf8'))).not.toMatch(/'provisional'|'confirmed'/);
  });

  it('a fold from scratch goes through the domain\'s lap and crossing helpers', () => {
    heldZonesOf(race(), PASS_TRACK, {});
    expect(calls(lapHelpers)).toBeGreaterThan(0);
    expect(calls(crossingHelpers)).toBeGreaterThan(0);
  });

  it('a fold step over new entries goes through them too', () => {
    const p = race();
    const half = Math.floor(p.laps.length / 2);
    const cut = (p.laps[half] as LapRecord).completedAt;
    const early: Projection = { ...p, laps: p.laps.filter((l) => l.completedAt <= cut), crossings: p.crossings.filter((c) => c.at <= cut) };
    const s = foldHeldZones(emptyHeldZones(PASS_TRACK), early, {}, {});
    clear();
    foldHeldZones(s, p, { laps: early.laps.length, crossings: early.crossings.length }, {});
    expect(calls(lapHelpers)).toBeGreaterThan(0);
    expect(calls(crossingHelpers)).toBeGreaterThan(0);
  });
});

describe('superseded records leave the held zones as without them (C25)', () => {
  it('a provisional record after the confirmed one of the same lap, and an earlier crossing a later one supersedes', () => {
    const p = race();
    const want = heldZonesOf(p, PASS_TRACK, {});
    expect(want.length).toBeGreaterThan(0);
    // every lap record confirmed, then a stale provisional copy of each appended after it (a lap 2 s slower, a frame later)
    const confirmed = p.laps.map((l) => ({ ...l, status: 'confirmed' as const }));
    const stale = confirmed.map((l) => ({ ...l, status: 'provisional' as const, lapTimeMs: l.lapTimeMs + 2_000 }));
    // an earlier pass of every crossing 5 s late, superseded by the real one after it (same car, lap and segment)
    const early: MiniSectorCrossing[] = p.crossings.map((c) => ({ ...c, at: c.at + 5_000 }));
    const crossings: MiniSectorCrossing[] = [];
    early.forEach((c, i) => {
      crossings.push(c);
      crossings.push({ ...(p.crossings[i] as MiniSectorCrossing), supersedes: { list: 'crossings', index: crossings.length - 1 } });
    });
    const laps: LapRecord[] = [];
    confirmed.forEach((l, i) => laps.push(l as LapRecord, stale[i] as LapRecord));
    const withSuperseded: Projection = { ...p, laps, crossings };
    expect(heldZonesOf(withSuperseded, PASS_TRACK, {})).toEqual(want);
  });
});
