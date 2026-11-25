// Race model Plan 2 Task M10b: `dataRoot` lives in `cli/io.ts` (C58: paths from the environment), the one place every
// command reads the data dir's root from, without creating anything. Pure over the env objects it is given (C84: no
// test reads `PITWALL_DATA_DIR`).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataRoot } from '../../src/cli/io.ts';

describe('dataRoot (cli/io.ts; M10b)', () => {
  it('PITWALL_DATA_DIR set: that dir', () => {
    expect(dataRoot({ PITWALL_DATA_DIR: '/data/pitwall', HOME: '/home/someone' })).toBe('/data/pitwall');
  });

  it('PITWALL_DATA_DIR unset or empty: ~/.local/share/pitwall under HOME', () => {
    expect(dataRoot({ HOME: '/home/someone' })).toBe(join('/home/someone', '.local', 'share', 'pitwall'));
    expect(dataRoot({ PITWALL_DATA_DIR: '', HOME: '/home/someone' })).toBe(join('/home/someone', '.local', 'share', 'pitwall'));
  });
});
