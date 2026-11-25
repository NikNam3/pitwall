// `pitwall profiles learn [--from-neutral] [--json <file>]` (race model Plan 2 Task M7; C47, C61; review I11): the
// supervisor's learn-all run over the complete stored sessions. One chain run, statistics in memory; a diagnostic that
// stores nothing: no profile file, no statistics cache; its report gives the run's duration and peak memory (the 10 min
// target, R37) and every learned value beside its entry's expected value. Synthetic stored sessions written through
// the storage writer into a temporary data dir (C84).
import { readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unknown } from '@pitwall/domain';
import { learnAll, parseLearnArgs } from '../../../src/cli/commands/profiles.ts';
import { UsageError } from '../../../src/cli/usage.ts';
import type { Expected } from '../../../src/profiles/check/report.ts';
import { CURRENT, lapsAround, TRACK_3, TOY_ENTRIES, toys, world, type World } from './bridge-support.ts';
import { chainInput } from './support.ts';

let w: World;
let made = false;
beforeEach(() => {
  made = false;
  w = world();
  made = true;
});
afterEach(async () => {
  if (made) await w.close();
});

describe('parseLearnArgs', () => {
  it('learn takes --from-neutral and --json; another word after learn is a usage error', () => {
    expect(parseLearnArgs(['learn'], {})).toEqual({ fromNeutral: false });
    expect(parseLearnArgs(['learn'], { 'from-neutral': true, json: 'learn-all.json' })).toEqual({ fromNeutral: true, json: 'learn-all.json' });
    expect(() => parseLearnArgs(['learn', 'pit-stop'], {})).toThrow(UsageError);
  });
});

describe('learnAll: profiles learn over the stored sessions (C47; review I11)', () => {
  const EXPECTED: Expected = { value: 1000, source: 'test' };

  it('learns every profile in one run, reports each value beside its expected value, duration and peak memory, and stores nothing', async () => {
    w.storeSession({ uid: '11', weekend: 'w1', daysOld: 10 });
    w.storeSession({ uid: '12', weekend: 'w2', laps: [lapsAround(1000), lapsAround(1020)] });
    // an open round's practice: read, never learned from
    const p = w.storeSession({ uid: '21', weekend: 'w3', kind: 'practice' });
    w.storeSession({ uid: '22', weekend: 'w3', kind: 'race', complete: false, basis: { practice: [p.ref], qualifying: null } });
    const listing = (): string[] => (readdirSync(w.dataDir, { recursive: true }) as string[]).filter((f) => !f.startsWith('pitwall.db')).sort();
    const before = listing();

    const { sessions: _none, stats: _stats, ...chain } = chainInput({ estimators: toys([]), sessions: [], entries: TOY_ENTRIES });
    const report = await learnAll({
      slices: {
        repo: w.repo,
        weekendIds: w.repo.weekendIds(),
        track: () => unknown('notApplicable'),
        rulesVersion: CURRENT,
        dataDir: w.dataDir,
        rebuild: async () => {
          throw new Error('nothing is stale');
        },
        err: () => {},
      },
      chain,
      fromNeutral: false,
      expectedOf: (key) => (key === 'toy.track' ? EXPECTED : undefined),
    });

    expect(report.sessions).toBe(3);
    expect(report.used).toBe(2);
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(report.peakRssBytes).toBeGreaterThan(0);
    const track = report.values.find((v) => v.profile === TRACK_3 && v.key === 'toy.track');
    expect(track?.learned.known && track.learned.value).toBeCloseTo(1010, -1);
    expect(track?.expected).toEqual(EXPECTED);
    expect(track?.noData).toBe(false);
    expect(track?.diff.known && track.diff.value).toBeCloseTo((track?.learned.known ? track.learned.value : Number.NaN) - 1000, 6);
    const pace = report.values.find((v) => v.profile === 'driver:ai:1' && v.key === 'toy.pace');
    expect(pace?.expected).toBeNull();
    expect(pace?.diff).toEqual(expect.objectContaining({ known: false }));
    // a diagnostic stores nothing: no profile file changed, no statistics cache
    expect(listing()).toEqual(before);
  });
});
