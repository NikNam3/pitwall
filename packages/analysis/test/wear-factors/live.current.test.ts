// B8FIX finding 1 (C25: readers get current versions only through the domain's helpers, never their own matching):
// `wear-factors-live`'s fold keeps the current lap records through the domain's `addLaps` (as B7FIX's held-zones fold),
// and its code restates no part of the rule (no provisional-versus-confirmed check of its own). Plus the behaviour: a
// stale provisional record after a confirmed one leaves the output as without it, from scratch and step by step.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as domain from '@pitwall/domain';
import { addLaps, type LapRecord } from '@pitwall/domain';
import type { EngineView, HistoryDelta } from '@pitwall/engine/readers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { history } from '../../../../test-support/builders/index.ts';
import { wearFactorsLiveCalculator } from '../../src/wear-factors/live.ts';
import { refineView } from '../shared/refine/support.ts';
import { projectionOf, type SessionCar } from './support.ts';

vi.mock('@pitwall/domain', async (importOriginal) => {
  const real = await importOriginal<typeof domain>();
  return { ...real, addLaps: vi.fn(real.addLaps) };
});

const addLapsMock = vi.mocked(addLaps);

const SOURCE = fileURLToPath(new URL('../../src/wear-factors/live.ts', import.meta.url));
/** `text` without its comments (line and block), so a doc comment naming a rule is no restatement of it. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const CARS: SessionCar[] = Array.from({ length: 3 }, (_, slot) => ({ slot, role: 'ai', driver: `driver:ai:${100 + slot}`, compound: 16, ratios: [1, 1.1, 0.9, 1, 1.05] }));
/** Every lap record confirmed, in the log's order. */
const LAPS: LapRecord[] = projectionOf(CARS)
  .laps.map((l) => ({ ...l, status: 'confirmed' as const }))
  .sort((a, b) => a.frame - b.frame);
/** A stale provisional copy of each confirmed record (another wear), appended after it. */
const withStale: LapRecord[] = LAPS.flatMap((l) => [l, { ...l, status: 'provisional' as const, wearAtEndPct: { ...l.wearAtEndPct, fl: { ...l.wearAtEndPct.fl, value: (l.wearAtEndPct.fl as { value: number }).value + 5 } } as LapRecord['wearAtEndPct'] }]);

const viewOf = (laps: LapRecord[], delta?: HistoryDelta): EngineView => {
  const v = refineView({ kind: 'race', values: {}, ...(delta !== undefined && { delta }) });
  return { ...v, history: history({ laps }) } as EngineView;
};
const c = wearFactorsLiveCalculator;
const fromScratch = (laps: LapRecord[]): unknown => {
  const view = viewOf(laps);
  return c.output(c.init(view), view);
};

describe("wear-factors-live's fold keeps no current-version rule of its own (C25; B8FIX finding 1)", () => {
  beforeEach(() => {
    addLapsMock.mockClear();
  });

  it("its code checks no lap record's provisional or confirmed status", () => {
    expect(codeOf(readFileSync(SOURCE, 'utf8'))).not.toMatch(/'provisional'|'confirmed'/);
  });

  it("a fold from scratch goes through the domain's addLaps", () => {
    fromScratch(LAPS);
    expect(addLapsMock).toHaveBeenCalled();
  });

  it('a fold step over new lap records goes through it too', () => {
    const half = Math.floor(LAPS.length / 2);
    const early = viewOf(LAPS.slice(0, half));
    const acc = c.init(early);
    addLapsMock.mockClear();
    const delta = { before: { laps: half }, after: { laps: LAPS.length } } as unknown as HistoryDelta;
    c.update(acc, delta, viewOf(LAPS, delta));
    expect(addLapsMock).toHaveBeenCalled();
  });
});

describe('a provisional record after the confirmed one of its lap leaves the output as without it (C25)', () => {
  it('from scratch', () => {
    const want = fromScratch(LAPS) as { laps: readonly unknown[] };
    expect(want.laps.length).toBeGreaterThan(0);
    expect(fromScratch(withStale)).toEqual(want);
  });

  it('step by step, one record at a time', () => {
    let prev = viewOf([]);
    let acc = c.init(prev);
    for (let i = 1; i <= withStale.length; i++) {
      const delta = { before: { laps: i - 1 }, after: { laps: i } } as unknown as HistoryDelta;
      const view = viewOf(withStale.slice(0, i), delta);
      acc = c.update(acc, delta, view);
      prev = view;
    }
    expect(c.output(acc, prev)).toEqual(fromScratch(LAPS));
  });
});
