// The live bridge's rebuild service stays sequential (task CHECKSPEED rebuildpar; C61 as changed 2026-11-30: only the
// offline `pitwall reprocess` takes `--workers n`; "the live bridge rebuilds one session at a time"). Its options and
// `StaleSessions`' take no worker count, and two stale sessions asked for together are rebuilt one after the other:
// every write of the first, its swap last, before any write of the second (C24). A temporary data dir (C84); the
// stored sessions are committed segments an earlier bridge stored (`rebuild-fixtures.ts`).
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { StaleSessions } from '../../src/cli/rebuild-database.ts';
import { createRebuildService, type RebuildServiceOptions } from '../../src/storage/rebuild-service.ts';
import { NEW, newPlace, OLD, probe, sameKey, silent, storeSegment } from './rebuild-fixtures.ts';

describe('the live rebuild service takes no worker count (C61)', () => {
  it('neither its options nor StaleSessions\' have a workers (or threads) option', () => {
    expectTypeOf<RebuildServiceOptions>().not.toHaveProperty('workers');
    expectTypeOf<RebuildServiceOptions>().not.toHaveProperty('threads');
    type StaleOpts = NonNullable<ConstructorParameters<typeof StaleSessions>[4]>;
    expectTypeOf<StaleOpts>().not.toHaveProperty('workers');
    expectTypeOf<StaleOpts>().not.toHaveProperty('threads');
  });

  it('two stale sessions asked for together are rebuilt one after the other, never interleaved', { timeout: 60_000 }, async () => {
    const place = newPlace();
    const first = await storeSegment(place, 'qualifying-singapore-end.pwrec.gz', OLD);
    const second = await storeSegment(place, 'race-singapore-end.pwrec.gz', OLD);
    const { calls, writeProbe } = probe();
    const service = createRebuildService({ db: place.db, dataDir: place.dirs, rulesVersion: NEW, log: silent, writeProbe });
    try {
      await service.ensureCurrent([first.key, second.key]);
    } finally {
      await service.close();
      place.db.close();
    }
    const sessions = calls.map((c) => (sameKey(c.session, first.key) ? 'first' : sameKey(c.session, second.key) ? 'second' : 'other'));
    expect(sessions).not.toContain('other');
    // each session's writes form one run, ending with its one swap
    const runs = sessions.filter((s, i) => i === 0 || sessions[i - 1] !== s);
    expect([...runs].sort()).toEqual(['first', 'second']);
    for (const key of [first.key, second.key]) {
      const own = calls.filter((c) => sameKey(c.session, key));
      expect(own.at(-1)?.step).toBe('swap');
      expect(own.filter((c) => c.step === 'swap')).toHaveLength(1);
    }
  });
});
