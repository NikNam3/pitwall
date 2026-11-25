// The check in chain order and `pitwall profiles check --all` (race model Plan 2 Task M7a; design §13; R50; reviews H2,
// I3, I11; C32, C47, C84): `heldOutChain` runs the chain once per fold over the training sessions, statistics measured
// once; `checkAll` reads the stored slices with their final association (a correction moves a human row) and keeps its
// statistics in memory (a diagnostic stores nothing). Synthetic sessions, a fake repository and temporary dirs the test
// made (C84).
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { carId, RACE_LENGTHS, unknown, type ProfileId, type RaceLength, type SessionRef } from '@pitwall/domain';
import type { Projection } from '@pitwall/engine/readers';
import { checkAll, parseCheckArgs } from '../../../src/cli/commands/profiles.ts';
import { UsageError } from '../../../src/cli/usage.ts';
import { writeCorrection } from '../../../src/profiles/association/corrections.ts';
import { heldOutChain } from '../../../src/profiles/check/held-out.ts';
import type { CheckRepository } from '../../../src/profiles/check/stored-slices.ts';
import { diskStatsCache, memoryStatsCache } from '../../../src/profiles/learn/chain.ts';
import type { SessionKey, StoredSessionRow } from '../../../src/storage/db.ts';
import { pwrecHeader } from '../../pwrec/helpers.ts';
import { history, lap, session as sessionRow, slot, span, stored } from '../../storage/records.ts';
import { callsOf, chainInput, entry, field, toy, toySession, TRACK, type ToyLog } from './support.ts';

let dir: string;
let dataDir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'm7a-check-all-'));
  dataDir = mkdtempSync(join(tmpdir(), 'm7a-data-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

/** A track toy and a driver toy reading it (the chain's order: track first). */
const twoToys = (log: ToyLog) => ({
  estimators: [
    toy({ id: 'toy-track', key: 'toy.track', who: 'track', log }),
    toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, reads: ['toy-track'] }),
  ],
  entries: [entry('toy.track', 'track', { estimator: 'toy-track' }), entry('toy.pace', 'driver', { estimator: 'toy-pace' })],
});

/** Round `r`: a practice and a race of setting `rl`, the track at `base`. */
const round = (r: number, base: number, rl: RaceLength = 'full') => [
  toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, raceLength: rl, slots: field({ base, wobble: 2 }) }),
  toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, raceLength: rl, slots: field({ base: base + 5, wobble: 2 }) }),
];

describe('parseCheckArgs: check --all', () => {
  it('check --all takes no estimator id; one with an id is a usage error', () => {
    expect(parseCheckArgs(['check'], { all: true, leave: 'round', 'from-neutral': true, json: 'out.json' })).toEqual({ all: true, leave: 'round', fromNeutral: true, json: 'out.json' });
    expect(() => parseCheckArgs(['check', 'pit-stop'], { all: true })).toThrow(UsageError);
    expect(() => parseCheckArgs(['check'], {})).toThrow(UsageError);
  });
});

describe('heldOutChain: the check in chain order (design §13)', () => {
  it('check --all runs the chain once per fold and reports every estimator', () => {
    const log: ToyLog = [];
    const toys = twoToys(log);
    const sessions = [1, 2, 3, 4].flatMap((r) => round(r, r === 1 ? 2000 : 1000));
    const result = heldOutChain(chainInput({ ...toys, sessions }), 'round');
    expect(result.folds).toBe(4);
    expect(Object.keys(result.byEstimator).sort()).toEqual(['toy-pace', 'toy-track']);
    for (const id of ['toy-pace', 'toy-track']) expect(result.byEstimator[id]?.n, id).toBeGreaterThan(0);
    // statistics measured once per session and stage, whatever the folds
    for (const id of ['toy-pace', 'toy-track']) {
      const counts = new Map<string, number>();
      for (const c of callsOf(log, id, 'measure')) counts.set(`${c.session}/${c.human}`, (counts.get(`${c.session}/${c.human}`) ?? 0) + 1);
      expect(counts.size).toBe(sessions.length);
      for (const [k, n] of counts) expect(n, `${id} ${k}`).toBe(1);
    }
    // a fold learns without its round: round r1's track (2000) is predicted from the other rounds (1000)
    const r1 = result.byEstimator['toy-track']?.perHeldOut.filter((row) => row.held === 'r1' && row.profile === TRACK) ?? [];
    expect(r1.length).toBeGreaterThan(0);
    for (const row of r1) {
      expect(row.predicted.value.known && row.predicted.value.value).toBeLessThan(1100);
      expect(row.measured.known && row.measured.value).toBeGreaterThan(1900);
    }
  });

  it('check --all reports byRaceLength (R50)', () => {
    const toys = twoToys([]);
    const sessions = [...[1, 2, 3].flatMap((r) => round(r, 1000, 'full')), ...[4, 5, 6].flatMap((r) => round(r, 1000, 'short'))];
    const result = heldOutChain(chainInput({ ...toys, sessions }), 'session');
    for (const id of ['toy-pace', 'toy-track']) {
      const by = result.byEstimator[id]?.byRaceLength;
      expect(Object.keys(by ?? {}).sort()).toEqual([...RACE_LENGTHS, 'unknown'].sort());
      expect(by?.full.n, id).toBeGreaterThan(0);
      expect(by?.short.n, id).toBeGreaterThan(0);
      expect(by?.long.n, id).toBe(0);
    }
  });
});

describe('the statistics caches (C32, C47; review I11)', () => {
  it('memoryStatsCache keeps a statistic for its own life only; diskStatsCache keeps it in its data dir', () => {
    const m = memoryStatsCache();
    expect(m.get('k')).toBeUndefined();
    m.set('k', { n: 3 });
    expect(m.get('k')).toEqual({ n: 3 });
    expect(memoryStatsCache().get('k')).toBeUndefined();
    expect(readdirSync(dataDir)).toEqual([]);

    diskStatsCache(dataDir).set('k', { n: 4, sums: [1, 2] });
    expect(readdirSync(dataDir).length).toBeGreaterThan(0);
    expect(diskStatsCache(dataDir).get('k')).toEqual({ n: 4, sums: [1, 2] });
    expect(diskStatsCache(dataDir).get('other')).toBeUndefined();
  });
});

describe('checkAll: check --all over stored sessions (reviews H2, I3, I11)', () => {
  const CURRENT = 'v-now';
  const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;
  const PERSON: ProfileId = 'driver:person:corrected';

  /** Three races in three weekends: car 0 (team 3 #1) human-driven throughout, car 1 (team 4 #2) the AI driver 9. */
  const rows = (): StoredSessionRow[] =>
    ['w1', 'w2', 'w3'].map((weekendId, i) => {
      const pwrecPath = join(dir, `${weekendId}.pwrec.gz`);
      writeFileSync(pwrecPath, gzipSync(pwrecHeader()));
      return stored(
        sessionRow(String(11 + i), {
          weekendId,
          kind: 'race',
          playerCar: carId(0),
          pwrecPath,
          trackId: 3,
          settings: { raceLength: 'full' },
          cars: [slot(0, { teamId: 3, raceNumber: 1 }), slot(1, { teamId: 4, raceNumber: 2 }, 'AI', 9)],
        }),
        true,
        CURRENT,
      );
    });

  const projection = (i: number): Projection =>
    history({
      laps: [0, 1].flatMap((c) => [1, 2, 3, 4, 5, 6].map((n) => lap(c, n, { frame: 10 * n + c, lapTimeMs: (c === 0 ? 1100 : 1000) + 3 * Math.sin(n + i), completedAt: 1000 * n + c }))),
      spans: {
        'car-driver': [
          span('car-driver', 'human', { carId: carId(0), startFrame: 0, endFrame: 1_000_000 }),
          span('car-driver', 'ai', { carId: carId(1), startFrame: 0, endFrame: 1_000_000 }),
        ],
      },
    }) as Projection;

  const fakeRepo = (all: StoredSessionRow[]): CheckRepository => ({
    sessionsOf: (weekendId) => all.filter((r) => r.weekendId === weekendId),
    sessionOf: (k) => all.find((r) => keyText(r) === keyText(k)),
    projectionOf: async (k) => projection(all.findIndex((r) => keyText(r) === keyText(k))) as Awaited<ReturnType<CheckRepository['projectionOf']>>,
    finalBasisInputs: () => ({ startBasis: null, decisions: [] }),
    seatSessionsBefore: () => [],
  });

  const check = async () => {
    const all = rows();
    const { sessions: _none, stats: _stats, ...chain } = chainInput({ ...twoToys([]), sessions: [] });
    return checkAll({
      slices: {
        repo: fakeRepo(all),
        weekendIds: ['w1', 'w2', 'w3'],
        track: () => unknown('notApplicable'),
        rulesVersion: CURRENT,
        dataDir,
        rebuild: async () => {
          throw new Error('nothing is stale');
        },
        err: () => {},
      },
      chain,
      leave: 'session',
      fromNeutral: false,
      expectedOf: () => undefined,
    });
  };

  it('check --all reads the final association: a correction moves a human row', async () => {
    const before = await check();
    const pace = (r: Awaited<ReturnType<typeof check>>) => r.estimators.find((e) => e.estimator === 'toy-pace');
    expect(before.sessions).toBe(3);
    expect(before.estimators.map((e) => e.estimator).sort()).toEqual(['toy-pace', 'toy-track']);
    expect(pace(before)?.byRole.human.n).toBe(0);
    expect(pace(before)?.byRole.ai.n).toBeGreaterThan(0);

    for (const [i, weekendId] of ['w1', 'w2', 'w3'].entries()) {
      const ref: SessionRef = { sessionUid: String(11 + i), weekendId };
      writeCorrection(dataDir, { session: ref, roles: [{ role: { kind: 'humanDriver', car: carId(0) }, profile: PERSON, seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-24T10:00:00.000Z' }] });
    }
    const after = await check();
    expect(pace(after)?.byRole.human.n).toBeGreaterThan(0);
    const humanRows = pace(after)?.perHeldOut.filter((row) => row.profile === PERSON) ?? [];
    expect(humanRows.length).toBeGreaterThan(0);
    for (const row of humanRows) expect(row.role).toBe('human');
    // the AI driver's rows as before
    expect(pace(after)?.perHeldOut.filter((row) => row.profile === 'driver:ai:9').map((row) => row.held).sort()).toEqual(
      pace(before)?.perHeldOut.filter((row) => row.profile === 'driver:ai:9').map((row) => row.held).sort(),
    );
    expect([...new Set(humanRows.map((row) => row.held))].sort()).toEqual(['11/w1', '12/w2', '13/w3']);
  });

  it('check, closure, learn and score write no statistics cache (review I11): check --all leaves the data dir as it was', async () => {
    writeCorrection(dataDir, { session: { sessionUid: '11', weekendId: 'w1' }, roles: [{ role: { kind: 'humanDriver', car: carId(0) }, profile: PERSON, seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-24T10:00:00.000Z' }] });
    const listing = (): string[] => (readdirSync(dataDir, { recursive: true }) as string[]).sort();
    const before = listing();
    await check();
    expect(listing()).toEqual(before);
  });
});
