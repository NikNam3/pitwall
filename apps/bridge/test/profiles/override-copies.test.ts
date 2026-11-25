// Race model Plan 2 Task M9b (user's answer Q6 A and Q7, docs/superpowers/plans/2026-11-24-race-model-plan-2-questions.md;
// C62a, C73; R68): a per-setting entry (`isPerRaceLength`) holds a shared (pooled) value `<key>` and six copies
// `<key>#<rl>`, one per `RACE_LENGTHS`, and resolution reads no parent (C62a; P1 review fix 1). So the profile store
// fans an override out: `profiles.override.set` on the shared key writes the same override to `<key>` and every
// `<key>#<rl>` (overwriting a copy's own override); on a copy key it writes that copy only. `profiles.override.clear`
// is its inverse: on the shared key it clears the shared key's and every copy's override; on a copy that copy only.
// Validation (C73) accepts a copy key of a declared per-setting entry and rejects a copy key of any other entry,
// changing nothing. Over the real catalogue (`fuel.base`, a track entry with the race-length condition) and the
// synthetic one (`pit-loss.laneMs.green`, without it). Every test owns a fresh temporary data dir (C84).
import { afterEach, describe, expect, it } from 'vitest';
import type { ProfileAction } from '@pitwall/contracts';
import { ALL_ENTRIES, ZERO_POINTS } from '@pitwall/analysis';
import { isPerRaceLength, known, RACE_LENGTHS, valueAt, type EntryKey } from '@pitwall/domain';
import { LANE, opener, profileFiles, readProfileFile, tempDataDir } from './support.ts';

const stores = opener();
afterEach(() => stores.closeAll());

const TRACK = 'track:26';
const KEY = 'fuel.base';
const copyOf = (rl: (typeof RACE_LENGTHS)[number]): EntryKey => `${KEY}#${rl}`;
const COPIES: readonly EntryKey[] = RACE_LENGTHS.map(copyOf);
const SEVEN: readonly EntryKey[] = [KEY, ...COPIES];

const real = () => {
  const dir = tempDataDir();
  return { dir, store: stores.open(dir, { entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS }) };
};
const set = (key: EntryKey, value: number, note: string, total?: number): ProfileAction =>
  ({ kind: 'profiles.override.set', profile: TRACK, key, value, ...(total !== undefined && { total }), note });
const clear = (key: EntryKey): ProfileAction => ({ kind: 'profiles.override.clear', profile: TRACK, key });
const OK = { ok: true };

describe('the catalogue under test', () => {
  it('fuel.base is per setting and declares its six copies; the lane loss is not and declares none', () => {
    const fuel = ALL_ENTRIES.find((e) => e.key === KEY);
    expect(fuel !== undefined && isPerRaceLength(fuel)).toBe(true);
    for (const k of COPIES) expect(ALL_ENTRIES.some((e) => e.key === k), k).toBe(true);
    expect(isPerRaceLength(LANE)).toBe(false);
  });
});

describe('profiles.override.set on a per-setting entry (Q6 A)', () => {
  it('on the shared key it sets the shared key and all six copies, each to the same override', () => {
    const { dir, store } = real();
    expect(store.apply(set(KEY, 2.4, 'league fuel', 0.1))).toEqual(OK);
    const overrides = readProfileFile(dir, TRACK).overrides;
    expect(Object.keys(overrides).sort()).toEqual([...SEVEN].sort());
    for (const k of SEVEN) expect(overrides[k], k).toEqual({ value: 2.4, total: 0.1, note: 'league fuel' });
    const resolved = store.resolved(TRACK);
    for (const k of SEVEN) expect(resolved[k], k).toMatchObject({ value: known(2.4, 0), total: 0.1, resolvedFrom: 'override', source: { kind: 'override', note: 'league fuel' } });
  });

  it('on the shared key it overwrites a copy\'s own override', () => {
    const { dir, store } = real();
    expect(store.apply(set(copyOf('long'), 2.9, 'long only'))).toEqual(OK);
    expect(store.apply(set(KEY, 2.4, 'shared'))).toEqual(OK);
    expect(readProfileFile(dir, TRACK).overrides[copyOf('long')]).toEqual({ value: 2.4, note: 'shared' });
  });

  it('on one copy it sets only that copy', () => {
    const { dir, store } = real();
    expect(store.apply(set(copyOf('short'), 1.9, 'short races'))).toEqual(OK);
    const overrides = readProfileFile(dir, TRACK).overrides;
    expect(Object.keys(overrides)).toEqual([copyOf('short')]);
    const resolved = store.resolved(TRACK);
    expect(resolved[copyOf('short')]).toMatchObject({ value: known(1.9, 0), resolvedFrom: 'override' });
    for (const k of SEVEN.filter((x) => x !== copyOf('short'))) expect(resolved[k]?.resolvedFrom, k).not.toBe('override');
  });

  it('an entry without the race-length condition: an override on its key sets that key only', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    expect(store.apply({ kind: 'profiles.override.set', profile: TRACK, key: LANE.key, value: 18_000, note: 'n' })).toEqual(OK);
    expect(Object.keys(readProfileFile(dir, TRACK).overrides)).toEqual([LANE.key]);
  });

  it('after a shared override, a run reads the override at every race-length setting (resolution, run snapshot)', () => {
    const { store } = real();
    expect(store.apply(set(KEY, 2.4, 'league fuel'))).toEqual(OK);
    const snapshot = store.resolvedAll()[TRACK] ?? {};
    for (const rl of [...RACE_LENGTHS, 'unknown' as const]) {
      expect(valueAt(snapshot, KEY, rl).value, rl).toEqual(known(2.4, 0));
      expect(valueAt(snapshot, KEY, rl).source, rl).toEqual({ kind: 'override', note: 'league fuel' });
    }
  });
});

describe('profiles.override.clear on a per-setting entry (Q7)', () => {
  it('on the shared key it clears the shared key and all six copies', () => {
    const { dir, store } = real();
    expect(store.apply(set(KEY, 2.4, 'shared'))).toEqual(OK);
    expect(store.apply(clear(KEY))).toEqual(OK);
    expect(readProfileFile(dir, TRACK).overrides).toEqual({});
    const resolved = store.resolved(TRACK);
    for (const k of SEVEN) expect(resolved[k]?.resolvedFrom, k).toBe('declared');
  });

  it('on the shared key it clears a copy overridden alone too', () => {
    const { dir, store } = real();
    expect(store.apply(set(copyOf('full'), 2.0, 'full only'))).toEqual(OK);
    expect(store.apply(clear(KEY))).toEqual(OK);
    expect(readProfileFile(dir, TRACK).overrides).toEqual({});
  });

  it('on one copy it clears only that copy', () => {
    const { dir, store } = real();
    expect(store.apply(set(KEY, 2.4, 'shared'))).toEqual(OK);
    expect(store.apply(clear(copyOf('medium')))).toEqual(OK);
    const overrides = readProfileFile(dir, TRACK).overrides;
    expect(Object.keys(overrides).sort()).toEqual(SEVEN.filter((k) => k !== copyOf('medium')).sort());
    const resolved = store.resolved(TRACK);
    expect(resolved[copyOf('medium')]?.resolvedFrom).toBe('declared');
    for (const k of SEVEN.filter((x) => x !== copyOf('medium'))) expect(resolved[k]?.resolvedFrom, k).toBe('override');
  });
});

describe('validation of copy keys (C73)', () => {
  it('a copy key of a declared per-setting entry is accepted, set and clear', () => {
    const { store } = real();
    for (const k of COPIES) {
      expect(store.apply(set(k, 2.1, 'n')), k).toEqual(OK);
      expect(store.apply(clear(k)), k).toEqual(OK);
    }
  });

  it('a copy key of an entry without the race-length condition is rejected and changes nothing', () => {
    const dir = tempDataDir();
    const store = stores.open(dir);
    const before = profileFiles(dir);
    for (const action of [
      { kind: 'profiles.override.set', profile: TRACK, key: `${LANE.key}#short`, value: 18_000, note: 'n' },
      { kind: 'profiles.override.clear', profile: TRACK, key: `${LANE.key}#long` },
    ] satisfies ProfileAction[]) {
      const answer = store.apply(action);
      expect(answer.ok, action.kind).toBe(false);
      expect(answer).not.toEqual({ ok: false, reason: 'notYet' });
    }
    expect(profileFiles(dir)).toEqual(before);
  });

  it('over the catalogue: a copy key of an entry the track holds without the race-length condition is rejected', () => {
    const { dir, store } = real();
    const plain = ALL_ENTRIES.find((e) => e.type === 'track' && e.scope === 'each' && !isPerRaceLength(e) && !e.key.includes('#') && e.declared !== undefined);
    if (plain === undefined) throw new Error('the catalogue declares no plain track each-entry');
    const before = profileFiles(dir);
    expect(store.apply(set(`${plain.key}#short`, plain.range[0], 'n')).ok).toBe(false);
    expect(profileFiles(dir)).toEqual(before);
  });

  it('a shared override outside the range is rejected and writes no copy', () => {
    const { dir, store } = real();
    const fuel = ALL_ENTRIES.find((e) => e.key === KEY);
    if (fuel === undefined) throw new Error('no fuel.base');
    const before = profileFiles(dir);
    expect(store.apply(set(KEY, fuel.range[1] + 1, 'n')).ok).toBe(false);
    expect(profileFiles(dir)).toEqual(before);
  });
});
