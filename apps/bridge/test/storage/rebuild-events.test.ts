// The rebuild service's completion event (race model Plan 2 Task M7; C61; review H4): `onRebuilt` announces each
// session once its rebuild completed (its new log swapped in, current), what the learning's staleness listens to; a
// session that was current already is not announced, nor after the unsubscribe. Temporary data dirs and committed
// segments only (C84, `rebuild-fixtures.ts`).
import { afterEach, describe, expect, it } from 'vitest';
import { createRebuildService } from '../../src/storage/rebuild-service.ts';
import type { SessionKey } from '../../src/storage/db.ts';
import { NEW, newPlace, OLD, rowOf, silent, storeSegment } from './rebuild-fixtures.ts';

/** A qualifying's last 1.6 s, SEND included. */
const QUALIFYING = 'qualifying-singapore-end.pwrec.gz';
/** A race's last 1.9 s, SEND included. */
const RACE_END = 'race-singapore-end.pwrec.gz';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;

describe('onRebuilt (review H4)', { timeout: 120_000 }, () => {
  it('announces a stale session once its rebuild completed, current by then; a current one never; nothing after the unsubscribe', async () => {
    const place = newPlace();
    const stale = await storeSegment(place, QUALIFYING, OLD);
    const current = await storeSegment(place, RACE_END, NEW);
    const service = createRebuildService({ db: place.db, dataDir: place.dirs, rulesVersion: NEW, log: silent });
    closers.push(() => service.close());

    const announced: { key: string; rulesVersion: string | undefined }[] = [];
    const stop = service.onRebuilt((key) => announced.push({ key: keyText(key), rulesVersion: rowOf(place.db, key)?.rules_version }));
    await service.ensureCurrent([stale.key, current.key]);
    expect(announced).toEqual([{ key: keyText(stale.key), rulesVersion: NEW }]);
    // current now: asked again, not rebuilt, not announced
    await service.ensureCurrent([stale.key]);
    expect(announced).toHaveLength(1);

    stop();
    place.db.prepare('UPDATE sessions SET rules_version = ? WHERE session_uid = ? AND weekend_id = ? AND player_car = ?').run(OLD, stale.key.sessionUid, stale.key.weekendId, stale.key.playerCar);
    await service.ensureCurrent([stale.key]);
    expect(rowOf(place.db, stale.key)?.rules_version).toBe(NEW);
    expect(announced).toHaveLength(1);
  });
});
