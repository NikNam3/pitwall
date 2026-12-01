// The from-neutral chain over a count rate (task NEUTRALRATE; Euler from-neutral check 23119381's crash
// "settingPoolRate: …'s parent 0 is no positive rate"; user decision 2026-12-01 Q1 a; R43, C62a, C86): with every value
// at the registry's neutral start (`registryChain`'s `fromNeutral` path), a count rate's parent is a positive rate (the
// middle of its range), so `runChain` pools it on the log-rate and its learned rate comes back near the planted one.
// The registry's `race-hazard.sc` entry, a rate toy in its estimator's place; synthetic sessions only (C84), an empty
// temporary data dir; no research value pinned.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entryOf } from '@pitwall/analysis';
import type { EntryDeclaration, ProfileId } from '@pitwall/domain';
import { afterAll, describe, expect, it } from 'vitest';
import { registryChain } from '../../../src/profiles/check/registry-chain.ts';
import { runChain } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, countLaps, num, rateToy, toySession, type RateToyCall } from './support.ts';

const KEY = 'race-hazard.sc';
const TRACKS: readonly ProfileId[] = ['track:0', 'track:1', 'track:2', 'track:4', 'track:5', 'track:6'];
/** The planted rate: 2 events in each 50-lap race, 0.04 per lap. */
const LAPS = 50;
const EVENTS = 2;
const PLANTED = EVENTS / LAPS;

const dir = mkdtempSync(join(tmpdir(), 'pitwall-neutral-rate-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('runChain from neutral over a count rate (NEUTRALRATE)', () => {
  it('pools a count rate from its neutral start without throwing; the planted rate comes back', () => {
    const e = entryOf(KEY) as EntryDeclaration;
    expect(e).toBeDefined();
    const neutral = registryChain({ dataDir: dir, rulesVersion: 'rules-test', fromNeutral: true, warn: () => {} }).chain;
    let uid = 1;
    const sessions = TRACKS.flatMap((track) =>
      Array.from({ length: 8 }, () => toySession({ uid: uid++, kind: 'race', raceLength: 'full', track, slots: [{ ai: AI[0] as ProfileId, laps: countLaps(LAPS, EVENTS) }] })),
    );
    const log: RateToyCall[] = [];
    const input = chainInput({ estimators: [rateToy({ id: e.estimator, key: KEY, log })], sessions, entries: [e], declared: neutral.declared });
    const result = runChain(input);
    for (const track of TRACKS) {
      const v = result.values[track]?.[KEY];
      expect(v, track).toBeDefined();
      const rate = num(v);
      const logSd = (v?.total ?? Number.NaN) / rate;
      expect(Math.abs(Math.log(rate) - Math.log(PLANTED)), `${track}: ${rate} near ${PLANTED}`).toBeLessThan(3 * logSd);
    }
  });
});
