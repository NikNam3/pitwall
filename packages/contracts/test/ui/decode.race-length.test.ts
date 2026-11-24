// Race model Plan 2 P1 (contract change 10, R56, R73; C73; review L3, M3, N5): a round's race carries the race-length
// setting, the game's `m_sessionLength`, as a `RaceLength` or `null` (not entered yet). `plans.round.open` and
// `plans.race.set` both decode a `RoundRace` through `decodeRoundRace`: a setting of the six or `null`; anything else,
// `'unknown'` included (it appears only in a live race's assumptions), is rejected. `plans.race.set` carries a
// `RoundRace`, so its laps, sets and conditions can be committed with the setting still null and laps not yet entered;
// the old `RaceAssumptions` decoder has no caller and is removed.
import { readFileSync } from 'node:fs';
import { RACE_LENGTHS } from '@pitwall/domain/session';
import { describe, expect, it } from 'vitest';
import { decodeUiAction } from '../../src/ui/decode.ts';

const PRACTICE = { sessionUid: '4011121896695002375', weekendId: '548397152' };
const QUALIFYING = { sessionUid: '1234567890123456789', weekendId: '548397152' };
const race = (raceLength: unknown, laps: number | null = 28): Record<string, unknown> => ({ laps, sets: 'fresh', conditions: { kind: 'imported' }, raceLength });
const raceSet = (r: unknown) => ({ kind: 'plans.race.set', feedId: 'f1', race: r });
const roundOpen = (r: unknown) => ({ kind: 'plans.round.open', feedId: 'f1', qualifying: QUALIFYING, team: 3, practice: [PRACTICE], race: r });

describe('plans.race.set and plans.round.open take a RaceLength or null (contract change 10; C73; review M3)', () => {
  it.each(RACE_LENGTHS)('plans.race.set decodes raceLength %s to itself', (rl) => {
    const action = raceSet(race(rl));
    expect(decodeUiAction(action)).toEqual(action);
  });
  it.each(RACE_LENGTHS)('plans.round.open decodes its race with raceLength %s to itself', (rl) => {
    const action = roundOpen(race(rl));
    expect(decodeUiAction(action)).toEqual(action);
  });
  it('null (not entered yet, R73) decodes on both', () => {
    expect(decodeUiAction(raceSet(race(null)))).toEqual(raceSet(race(null)));
    expect(decodeUiAction(roundOpen(race(null)))).toEqual(roundOpen(race(null)));
  });
  it.each([
    ["'unknown' (a live race's assumptions only)", 'unknown'],
    ['a misspelt setting', 'Short'],
    ['the game code', 3],
    ['an empty string', ''],
    ['an object', { raceLength: 'short' }],
  ])('rejects %s on both', (_what, value) => {
    expect(decodeUiAction(raceSet(race(value)))).toBeUndefined();
    expect(decodeUiAction(roundOpen(race(value)))).toBeUndefined();
  });
  it('rejects a race without the field on both', () => {
    const { raceLength: _rl, ...without } = race(null);
    expect(decodeUiAction(raceSet(without))).toBeUndefined();
    expect(decodeUiAction(roundOpen(without))).toBeUndefined();
  });
});

describe('plans.race.set carries a RoundRace (review N5)', () => {
  it('laps not entered yet (null) decode, the setting entered', () => {
    const action = raceSet(race('medium', null));
    expect(decodeUiAction(action)).toEqual(action);
  });
  it('laps and the setting both not entered decode', () => {
    const action = raceSet(race(null, null));
    expect(decodeUiAction(action)).toEqual(action);
  });
  it('decodeRaceAssumptions is removed: the decoder module no longer declares it', () => {
    const source = readFileSync(new URL('../../src/ui/decode.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/decodeRaceAssumptions/);
  });
});
