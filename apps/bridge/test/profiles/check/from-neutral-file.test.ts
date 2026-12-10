// The from-neutral check keeps a committed file's value (FIXRUN5 lane CHECK, test round 2; run5 revision §3 R85;
// supervisor ruling 2026-12-08, lane CHAIN's open question 1 a; the amended default rule 4; C62a, C62b, C86): an entry
// whose neutral start is `{ fileStated: true }` (`shared/entries/neutral.ts`) has a per-track value a committed track
// file states, an input like a rating. The from-neutral path (`startValues` of `check/held-out.ts`, `declared` of
// `check/registry-chain.ts`) keeps a filed track's file value, as it keeps a game-stated rating; every other profile of
// that entry (the track population, a track without a file value, whose parent is the population) starts at the
// entry's range middle, its spread at least a quarter of the range (`neutral.ts`); `<key>.fileCorrection` starts at its
// neutral 1× (`inLapShare`: log-odds 0).
// - `startValues`: toy entries (the real keys are marked `fileStated` by lane CHAIN's implement phase);
// - `registryChain`: the four real file-defaulted keys (`pit-loss.laneMs.green`, `.vsc`, `.sc`, `pit-loss.inLapShare`)
//   over the committed track files; green once lane CHAIN marks the keys and declares `<key>.fileCorrection`, and this
//   lane's implement phase starts the population and an unfiled track at the range middle.
// Synthetic values and an empty temporary data dir (C84); the committed track files are read only as `registryChain`
// reads them, no value of theirs pinned.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entryOf, neutralOf, type Neutral } from '@pitwall/analysis';
import { known, type EntryDeclaration, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { afterAll, describe, expect, it } from 'vitest';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { startValues } from '../../../src/profiles/check/held-out.ts';
import { registryChain } from '../../../src/profiles/check/registry-chain.ts';
import type { ResolvedValue } from '../../../src/profiles/resolve.ts';
import { TRACKS_DIR } from '../../../src/track-files/load.ts';

const POPULATION: ProfileId = 'track:population';
/** A track whose committed file states the entry's value. */
const FILED: ProfileId = 'track:3';
/** A track id without a committed track file (`view.track` `notApplicable`, C62b). */
const UNFILED: ProfileId = 'track:1';

const num = (v: ProfileValue | undefined, label: string): number => {
  expect(v, `${label}: a value`).toBeDefined();
  const value = v!.value;
  if (!value.known) throw new Error(`${label}: expected a known value, got unknown(${value.reason})`);
  return value.value;
};

const middle = ([lo, hi]: readonly [number, number]): number => (lo + hi) / 2;
const quarter = ([lo, hi]: readonly [number, number]): number => (hi - lo) / 4;

// --- startValues over toy entries -------------------------------------------------------------------------------------

describe('startValues --from-neutral keeps a file-stated value of a filed track (R85)', () => {
  /** A toy lane loss in ms over [5000, 45000] and a toy share over [0, 1], both file-stated, with their file corrections. */
  const LANE: EntryKey = 'toy.laneMs';
  const SHARE: EntryKey = 'toy.inLapShare';
  const LANE_CORRECTION: EntryKey = `${LANE}.fileCorrection`;
  const SHARE_CORRECTION: EntryKey = `${SHARE}.fileCorrection`;
  const RATING: EntryKey = 'ratings.pace';
  const RANGES: Record<EntryKey, readonly [number, number]> = { [LANE]: [5000, 45000], [SHARE]: [0, 1] };
  const NEUTRAL: Record<EntryKey, Neutral> = {
    [LANE]: { fileStated: true, note: 'the track file states it' },
    [SHARE]: { fileStated: true, note: 'the track file states it' },
    [LANE_CORRECTION]: { value: 1, spread: 0.375, note: 'factor 1×' },
    [SHARE_CORRECTION]: { value: 0, spread: 1.5, note: 'log-odds 0' },
    [RATING]: { gameStated: true, note: 'the game states it' },
  };
  /** The committed file's statements: the filed track's only. */
  const FILE: Record<ProfileId, Record<EntryKey, ProfileValue>> = { [FILED]: { [LANE]: pv(18900, 1000), [SHARE]: pv(0.12, 0.25) } };

  const resolved = (value: number, total: number, resolvedFrom: ResolvedValue['resolvedFrom']): ResolvedValue => ({ ...pv(value, total), resolvedFrom });
  /** The store's values: every profile learned away from both its file value and the range middle; the corrections learned off neutral. */
  const RESOLVED: Record<ProfileId, Record<EntryKey, ResolvedValue>> = {
    [POPULATION]: {
      [LANE]: resolved(20000, 800, 'learned'),
      [SHARE]: resolved(0.3, 0.05, 'learned'),
      [LANE_CORRECTION]: resolved(1.15, 0.05, 'learned'),
      [SHARE_CORRECTION]: resolved(-0.4, 0.2, 'learned'),
    },
    [FILED]: { [LANE]: resolved(17000, 500, 'learned'), [SHARE]: resolved(0.2, 0.04, 'override') },
    [UNFILED]: { [LANE]: resolved(21000, 900, 'learned'), [SHARE]: resolved(0.35, 0.06, 'learned') },
    'driver:ai:1': { [RATING]: resolved(85, 0, 'declared') },
  };
  const args = (fromNeutral: boolean) => ({
    fromNeutral,
    neutralOf: (key: EntryKey): Neutral | undefined => NEUTRAL[key],
    fileValueOf: (profile: ProfileId, key: EntryKey): ProfileValue | undefined => FILE[profile]?.[key],
    rangeOf: (key: EntryKey): readonly [number, number] | undefined => RANGES[key],
  });

  it.each([LANE, SHARE])('%s: a filed track keeps its file value (value and spread), learned or overridden over it', (key) => {
    const read = startValues(RESOLVED, args(true));
    const file = FILE[FILED]![key]!;
    const start = read(FILED, key);
    expect(num(start, `${FILED} ${key}`)).toBe(num(file, 'file'));
    expect(start!.total).toBe(file.total);
  });

  it.each([LANE, SHARE])('%s: the track population and a track without a file value start at the range middle, spread ≥ range / 4', (key) => {
    const read = startValues(RESOLVED, args(true));
    const range = RANGES[key]!;
    for (const profile of [POPULATION, UNFILED]) {
      const start = read(profile, key);
      expect(num(start, `${profile} ${key}`)).toBeCloseTo(middle(range), 9);
      expect(start!.total, `${profile} ${key}: spread`).toBeGreaterThanOrEqual(quarter(range));
    }
    // the unfiled track starts where its parent, the population, starts
    expect(num(read(UNFILED, key), UNFILED)).toBe(num(read(POPULATION, key), POPULATION));
  });

  it('each file correction starts at its neutral: 1× for a factor, log-odds 0 for a share', () => {
    const read = startValues(RESOLVED, args(true));
    expect(read(POPULATION, LANE_CORRECTION)!.value).toEqual(known(1, 0));
    expect(read(POPULATION, SHARE_CORRECTION)!.value).toEqual(known(0, 0));
  });

  it('a game-stated rating still stays as the game states it beside a file-stated entry', () => {
    expect(startValues(RESOLVED, args(true))('driver:ai:1', RATING)!.value).toEqual(known(85, 0));
  });

  it('without --from-neutral every file-stated value stays as the store resolved it', () => {
    const read = startValues(RESOLVED, args(false));
    for (const profile of [POPULATION, FILED, UNFILED]) {
      for (const key of [LANE, SHARE]) expect(read(profile, key)!.value, `${profile} ${key}`).toEqual(RESOLVED[profile]![key]!.value);
    }
    expect(read(POPULATION, LANE_CORRECTION)!.value).toEqual(known(1.15, 0));
  });
});

// --- registryChain over the real file-defaulted keys --------------------------------------------------------------------

describe('registryChain --from-neutral over the file-defaulted pit-loss keys (R85; green once lane CHAIN marks them)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitwall-from-neutral-file-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fromNeutral = registryChain({ dataDir: dir, rulesVersion: 'rules-test', fromNeutral: true, warn: () => {} }).chain.declared;
  const plain = registryChain({ dataDir: dir, rulesVersion: 'rules-test', fromNeutral: false, warn: () => {} }).chain.declared;

  /** Each file-defaulted key with its file correction's neutral: 1× for a factor, log-odds 0 for the share. */
  const KEYS: readonly [EntryKey, number][] = [
    ['pit-loss.laneMs.green', 1],
    ['pit-loss.laneMs.vsc', 1],
    ['pit-loss.laneMs.sc', 1],
    ['pit-loss.inLapShare', 0],
  ];

  it('premises: track 3 has a committed track file, track 1 none', () => {
    expect(existsSync(join(TRACKS_DIR, '3.json'))).toBe(true);
    expect(existsSync(join(TRACKS_DIR, '1.json'))).toBe(false);
  });

  it.each(KEYS)('%s is file-stated (its neutral start, lane CHAIN)', (key) => {
    const neutral = neutralOf(key);
    expect(neutral !== undefined && 'fileStated' in neutral, `${key}: ${JSON.stringify(neutral)}`).toBe(true);
  });

  it.each(KEYS)('%s: a filed track keeps its file value; the population and an unfiled track start at the range middle; its file correction at %d', (key, correction) => {
    const e = entryOf(key) as EntryDeclaration;
    expect(e, key).toBeDefined();
    const range = e.range;

    // a filed track: the value its committed file states, as without --from-neutral
    const file = plain(FILED, key);
    const fileValue = num(file, `${FILED} file value`);
    expect(fileValue, `${key}: the file value differs from the range middle (premise)`).not.toBeCloseTo(middle(range), 6);
    const filed = fromNeutral(FILED, key);
    expect(num(filed, `${FILED} ${key}`)).toBe(fileValue);
    expect(filed!.total).toBe(file!.total);

    // the track population and a track without a file value: the range middle
    for (const profile of [POPULATION, UNFILED]) {
      const start = fromNeutral(profile, key);
      expect(num(start, `${profile} ${key}`)).toBeCloseTo(middle(range), 9);
      expect(start!.total, `${profile} ${key}: spread`).toBeGreaterThanOrEqual(quarter(range));
    }

    // the population's file correction: its neutral (factor 1×, log-odds 0)
    const corr = fromNeutral(POPULATION, `${key}.fileCorrection`);
    expect(num(corr, `${key}.fileCorrection`)).toBe(correction);
  });
});
