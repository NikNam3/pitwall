// The pit-loss table's columns (mockup docs/design/2026-11-06-sp4.1a/source-badge.html; simulator switch Task U, B17:
// per condition the lane loss, the in-lap share and the mean stationary time, with the lane value's source; priorities
// `COND, LANE > SOURCE > STAT > IN`). Contract assumed of `columns.ts`: `CONDITION_COLUMNS` and `STOP_COLUMNS`, each
// `{ key, widthCols, align, priority }[]` in display order, fitted with the kit's `fitColumns(columns, size.cols, 1)` as
// the other tables do.
import { describe, expect, it } from 'vitest';
import { fitColumns } from '../../kit/size/size.ts';
import { CONDITION_COLUMNS, STOP_COLUMNS } from './columns.ts';

const kept = (cols: number) => fitColumns(CONDITION_COLUMNS, cols, 1);

describe('CONDITION_COLUMNS', () => {
  it('lists COND LANE IN STAT SOURCE, SOURCE 8 cells wide for the lane value\'s resolution in words', () => {
    expect(CONDITION_COLUMNS.map((c) => [c.key, c.widthCols])).toEqual([
      ['cond', 5], ['lane', 5], ['share', 4], ['stat', 4], ['source', 8],
    ]);
  });

  it('left-aligns the condition and the source word and right-aligns every number', () => {
    expect(CONDITION_COLUMNS.map((c) => [c.key, c.align])).toEqual([
      ['cond', 'left'], ['lane', 'right'], ['share', 'right'], ['stat', 'right'], ['source', 'left'],
    ]);
  });

  it('shows every column at the full size (32 cols)', () => {
    expect(kept(32)).toEqual(['cond', 'lane', 'share', 'stat', 'source']);
  });

  it('keeps COND and LANE at the compact size (18 cols)', () => {
    expect(kept(18)).toEqual(['cond', 'lane']);
  });

  it('drops IN first, then STAT, then SOURCE, and never COND or LANE', () => {
    expect(kept(29)).toEqual(['cond', 'lane', 'stat', 'source']);
    expect(kept(24)).toEqual(['cond', 'lane', 'source']);
    expect(kept(19)).toEqual(['cond', 'lane']);
    expect(kept(11)).toEqual(['cond', 'lane']);
  });

  it('ranks the priorities COND, LANE > SOURCE > STAT > IN', () => {
    const priority = Object.fromEntries(CONDITION_COLUMNS.map((c) => [c.key, c.priority]));
    expect(priority['cond']).toBe(priority['lane']);
    expect(priority['lane']).toBeLessThan(priority['source']!);
    expect(priority['source']).toBeLessThan(priority['stat']!);
    expect(priority['stat']).toBeLessThan(priority['share']!);
  });
});

describe('STOP_COLUMNS', () => {
  it('lists the grid of the mockup: LAP DRV COND LOSS STAT', () => {
    expect(STOP_COLUMNS.map((c) => [c.key, c.widthCols, c.align])).toEqual([
      ['lap', 3, 'left'], ['drv', 3, 'left'], ['cond', 5, 'left'], ['loss', 5, 'right'], ['stat', 4, 'right'],
    ]);
  });

  it('fits whole in the full size (32 cols)', () => {
    expect(fitColumns(STOP_COLUMNS, 32, 1)).toEqual(['lap', 'drv', 'cond', 'loss', 'stat']);
  });
});
