// The run5 retirement's one-time migration (run5 revision §2.5; C62a, C84): `tyre-pace.lapNoiseMs`,
// `wear-factors.lapNoise`, `fuel.burnFactor.noise`, `pit-stop.stopMs`, `pit-stop.noiseMs` and every key generated from
// them leave the catalogue; the profile validator rejects an undeclared key and marks the whole file broken, so the
// migration drops them from every profile file (learned values and overrides), keeping the file as it was in a dated
// `.bak` beside it (the default-workbooks pattern), and touches nothing else. Every test runs on a temporary data dir
// it makes (C84).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import type { EntryKey, Profile, ProfileId, ProfileValue } from '@pitwall/domain';
import { findProfileFiles, profilePath } from '../../../src/profiles/files.ts';
import { isRetiredKey, migrateRetiredKeys } from '../../../src/profiles/migrate/retired-keys.ts';
import { validateProfileFile } from '../../../src/profiles/validate.ts';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { tempDataDir } from '../support.ts';

const DATE = '2026-12-09';
const RETIRED = ['tyre-pace.lapNoiseMs', 'wear-factors.lapNoise', 'fuel.burnFactor.noise', 'pit-stop.stopMs', 'pit-stop.noiseMs'] as const;
/** The keys a generator makes from an entry: its τs, their between spreads, the race-length spread, per-setting copies. */
const GENERATED = ['.tauRound', '.tauSession', '.tauBetween', '.tauRound.tauBetween', '.tauSession.tauBetween', '.raceLengthBetween', '#short', '#short.tauRound', '#full.tauSession'] as const;
/** Keys that stay, some sharing a retired key's prefix (`fuel.burnFactor`, `pit-stop.*`, the new R84/R87 keys). */
const KEPT = [
  'fuel.burnFactor', 'fuel.burnFactor.tauRound', 'fuel.burnFactor.tauSession', 'fuel.burnFactor.tauBetween', 'fuel.base.noise', 'fuel.sc.noise',
  'fuel.fieldBurnNoise', 'fuel.driverBurnNoiseFactor', 'pit-stop.repairMs', 'pit-stop.releaseGapMs', 'pit-stop.levelMs.1', 'pit-stop.levelJitterMs',
  'pit-stop.levelOdds.1', 'pit-stop.driverLevelOdds.2', 'pit-loss.laneMs.noise', 'tyre-pace.lossScale', 'tyre-pace.fieldLapNoiseMs', 'tyre-pace.driverLapNoiseFactor',
  'wear-factors.driver', 'wear-factors.fieldLapNoise', 'wear-factors.driverLapNoiseFactor',
] as const;

const profile = (id: ProfileId, values: Record<EntryKey, ProfileValue>, overrides: Profile['overrides'] = {}): Profile => ({
  id, type: id.split(':')[0] as Profile['type'], name: id, createdBy: 'pitwall', values, overrides, excluded: [{ sessionUid: '11', weekendId: 'w1' }],
});

const write = (dataDir: string, p: Profile): string => {
  const path = profilePath(dataDir, p.id);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(p, null, 2)}\n`);
  return path;
};

const read = (path: string): Profile => JSON.parse(readFileSync(path, 'utf8')) as Profile;

/** A data dir with an AI driver holding every retired key beside a kept one, the AI population holding τs, an untouched track. */
function seeded() {
  const dir = tempDataDir();
  const driver = profile(
    'driver:ai:3',
    { 'fuel.burnFactor': pv(1.01, 0.02), 'tyre-pace.lapNoiseMs': pv(420, 60), 'wear-factors.lapNoise': pv(0.1, 0.02), 'fuel.burnFactor.noise': pv(0.02, 0.005), 'pit-stop.stopMs': pv(3300, 200), 'pit-stop.noiseMs': pv(50, 40) },
    { 'pit-stop.stopMs': { value: 3000, note: 'league' }, 'fuel.burnFactor': { value: 1.02, note: 'league' } },
  );
  const population = profile('driver:ai-population', {
    'fuel.burnFactor.tauRound': pv(0.01, 0.005),
    'pit-stop.stopMs.tauRound': pv(100, 50),
    'pit-stop.stopMs.tauSession': pv(100, 50),
    'tyre-pace.lapNoiseMs.tauBetween': pv(80, 40),
    'wear-factors.lapNoise#short': pv(0.1, 0.05),
  });
  const track = profile('track:3', { 'fuel.base': pv(1.8, 0.05) });
  return {
    dir,
    driver: { profile: driver, path: write(dir, driver) },
    population: { profile: population, path: write(dir, population) },
    track: { profile: track, path: write(dir, track) },
  };
}

describe('isRetiredKey: the five retired keys and every key generated from them (run5 revision §2.5)', () => {
  for (const key of RETIRED) {
    it(`${key} and its generated keys are retired`, () => {
      expect(isRetiredKey(key)).toBe(true);
      for (const suffix of GENERATED) expect(isRetiredKey(`${key}${suffix}`), `${key}${suffix}`).toBe(true);
    });
  }

  it('a kept key is not, whatever prefix it shares with a retired one', () => {
    for (const key of KEPT) expect(isRetiredKey(key), key).toBe(false);
  });

  it('the catalogue declares no retired key (the retirement itself)', () => {
    expect(ALL_ENTRIES.filter((e) => isRetiredKey(e.key)).map((e) => e.key)).toEqual([]);
  });
});

describe('migrateRetiredKeys: every profile file drops the retired keys, keeping a dated .bak (C62a; run5 revision §2.5)', () => {
  it('the retired keys leave the learned values and the overrides; every other key and field stays as it was', () => {
    const s = seeded();
    migrateRetiredKeys(s.dir, DATE);
    const driver = read(s.driver.path);
    expect(driver).toEqual({ ...s.driver.profile, values: { 'fuel.burnFactor': s.driver.profile.values['fuel.burnFactor'] }, overrides: { 'fuel.burnFactor': s.driver.profile.overrides['fuel.burnFactor'] } });
    const population = read(s.population.path);
    expect(population).toEqual({ ...s.population.profile, values: { 'fuel.burnFactor.tauRound': s.population.profile.values['fuel.burnFactor.tauRound'] } });
  });

  it('each rewritten file is kept as it was in <file>.bak-<date>; the result names it with the keys it dropped', () => {
    const s = seeded();
    const before = readFileSync(s.driver.path, 'utf8');
    const out = migrateRetiredKeys(s.dir, DATE);
    expect(out.map((m) => m.path).sort()).toEqual([s.driver.path, s.population.path].sort());
    const d = out.find((m) => m.path === s.driver.path);
    expect(d?.backup).toBe(`${s.driver.path}.bak-${DATE}`);
    expect(readFileSync(`${s.driver.path}.bak-${DATE}`, 'utf8')).toBe(before);
    expect([...(d?.dropped ?? [])].sort()).toEqual([...RETIRED].sort());
    const p = out.find((m) => m.path === s.population.path);
    expect([...(p?.dropped ?? [])].sort()).toEqual(['pit-stop.stopMs.tauRound', 'pit-stop.stopMs.tauSession', 'tyre-pace.lapNoiseMs.tauBetween', 'wear-factors.lapNoise#short'].sort());
  });

  it('a file holding no retired key is not rewritten and gets no backup', () => {
    const s = seeded();
    const before = readFileSync(s.track.path, 'utf8');
    migrateRetiredKeys(s.dir, DATE);
    expect(readFileSync(s.track.path, 'utf8')).toBe(before);
    expect(existsSync(`${s.track.path}.bak-${DATE}`)).toBe(false);
  });

  it('a backup of that date already there is never overwritten: the next one takes a -2 suffix', () => {
    const s = seeded();
    writeFileSync(`${s.driver.path}.bak-${DATE}`, 'an older backup');
    const out = migrateRetiredKeys(s.dir, DATE);
    expect(readFileSync(`${s.driver.path}.bak-${DATE}`, 'utf8')).toBe('an older backup');
    expect(out.find((m) => m.path === s.driver.path)?.backup).toBe(`${s.driver.path}.bak-${DATE}-2`);
    expect(read(`${s.driver.path}.bak-${DATE}-2`)).toEqual(s.driver.profile);
  });

  it('one-time: a second run rewrites nothing and makes no second backup', () => {
    const s = seeded();
    migrateRetiredKeys(s.dir, DATE);
    const listing = () => readdirSync(dirname(s.driver.path)).sort();
    const files = listing();
    const text = readFileSync(s.driver.path, 'utf8');
    expect(migrateRetiredKeys(s.dir, DATE)).toEqual([]);
    expect(listing()).toEqual(files);
    expect(readFileSync(s.driver.path, 'utf8')).toBe(text);
  });

  it('a file that is no valid JSON is left untouched (the store reports it broken as before); the others migrate', () => {
    const s = seeded();
    const brokenPath = profilePath(s.dir, 'driver:ai:9');
    writeFileSync(brokenPath, '{ not json "pit-stop.stopMs"');
    const out = migrateRetiredKeys(s.dir, DATE);
    expect(readFileSync(brokenPath, 'utf8')).toBe('{ not json "pit-stop.stopMs"');
    expect(existsSync(`${brokenPath}.bak-${DATE}`)).toBe(false);
    expect(out.map((m) => m.path)).toContain(s.driver.path);
    expect(out.map((m) => m.path)).not.toContain(brokenPath);
  });

  it('the store finds the same profiles after it: a backup is no profile file', () => {
    const s = seeded();
    const ids = findProfileFiles(s.dir).map((f) => f.id).sort();
    migrateRetiredKeys(s.dir, DATE);
    expect(findProfileFiles(s.dir).map((f) => f.id).sort()).toEqual(ids);
  });

  it('a file the current catalogue rejects only for its retired keys validates after it (no longer marked broken)', () => {
    const dir = tempDataDir();
    const p = profile('driver:ai:3', { 'fuel.burnFactor': pv(1.01, 0.02), 'pit-stop.stopMs': pv(3300, 200), 'tyre-pace.lapNoiseMs': pv(420, 60) }, { 'pit-stop.noiseMs': { value: 40, note: 'league' } });
    const path = write(dir, p);
    expect(validateProfileFile(read(path), 'driver:ai:3', ALL_ENTRIES).ok).toBe(false);
    migrateRetiredKeys(dir, DATE);
    expect(validateProfileFile(read(path), 'driver:ai:3', ALL_ENTRIES)).toEqual({ ok: true, profile: read(path) });
  });

  it('a data dir without profiles: nothing to do', () => {
    const dir = tempDataDir();
    expect(migrateRetiredKeys(dir, DATE)).toEqual([]);
    expect(findProfileFiles(dir)).toEqual([]);
  });
});

describe('the simulator switch retires tyre-pace.lossPerPct (Task G; the loss per % is the loss curve\'s slope, R80)', () => {
  const LOSS = 'tyre-pace.lossPerPct';

  it('tyre-pace.lossPerPct and every key generated from it are retired; the loss curve\'s and its scale\'s keys are not', () => {
    expect(isRetiredKey(LOSS)).toBe(true);
    for (const suffix of GENERATED) expect(isRetiredKey(`${LOSS}${suffix}`), `${LOSS}${suffix}`).toBe(true);
    for (const key of ['tyre-pace.lossScale', 'tyre-pace.lossScale#full', 'tyre-pace.lossCurve.6', 'tyre-pace.lossCurve.spread', 'tyre-pace.freshOffset']) expect(isRetiredKey(key), key).toBe(false);
  });

  it('a profile file holding tyre-pace.lossPerPct loads without it: dropped from its values and overrides, the file kept as it was in a dated .bak', () => {
    const dir = tempDataDir();
    const tyre = profile(
      'tyre:18',
      { 'tyre-pace.lossScale': pv(1.1, 0.1), [LOSS]: pv(52, 10), [`${LOSS}#full`]: pv(48, 12), [`${LOSS}.tauRound`]: pv(5, 2) },
      { [LOSS]: { value: 55, note: 'league' } },
    );
    const path = write(dir, tyre);
    const before = readFileSync(path, 'utf8');
    expect(validateProfileFile(read(path), 'tyre:18', ALL_ENTRIES).ok).toBe(false);
    const out = migrateRetiredKeys(dir, DATE);
    expect(out.map((m) => m.path)).toEqual([path]);
    expect([...(out[0]?.dropped ?? [])].sort()).toEqual([LOSS, `${LOSS}#full`, `${LOSS}.tauRound`].sort());
    expect(read(path)).toEqual({ ...tyre, values: { 'tyre-pace.lossScale': tyre.values['tyre-pace.lossScale'] }, overrides: {} });
    expect(readFileSync(`${path}.bak-${DATE}`, 'utf8')).toBe(before);
    expect(validateProfileFile(read(path), 'tyre:18', ALL_ENTRIES)).toEqual({ ok: true, profile: read(path) });
  });
});
