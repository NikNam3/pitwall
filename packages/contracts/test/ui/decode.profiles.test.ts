// Race model Plan 1, Task F1 (C62a, C62c, C73, C76): the profile uiActions cross the wire. The decoder checks their shape
// only (sessions by `SessionRef`, roles by kind and car slot); the bridge's profile store checks profiles, keys, ranges
// and sessions.
import { describe, expect, it } from 'vitest';
import { decodeUiAction } from '../../src/ui/decode.ts';

const SESSION = { sessionUid: '4011121896695002375', weekendId: '548397152' };
/** The learning pipeline's hyperparameters (R16, R25): one run fits every profile (R33, R37). */
const HYPER = { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 };

describe('decodeUiAction profile actions', () => {
  it.each([
    { kind: 'profiles.person.create', name: 'Asymetrisch' },
    { kind: 'profiles.override.set', profile: 'track:10', key: 'pit-stop.lossMs', value: 21_000, total: 800, note: 'measured' },
    { kind: 'profiles.override.set', profile: 'car:3', key: 'car-pace.offset', note: 'spread only' },
    { kind: 'profiles.override.clear', profile: 'tyre:16', key: 'tyre-wear.rate' },
    { kind: 'profiles.exclude', profile: 'driver:person:dr', session: SESSION },
    { kind: 'profiles.include', profile: 'driver:ai:42', session: SESSION },
    { kind: 'profiles.learn.preview', sessions: [SESSION], hyper: HYPER },
    { kind: 'profiles.learn.preview', sessions: [], hyper: { halfLifeAiDays: 0.5, halfLifeHumanDays: 30, nu: 2.5 } },
    { kind: 'profiles.learn.save', preview: 'abc123' },
    { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'track' }, profile: 'track:10' },
    { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'humanDriver', car: 3 }, profile: null },
    { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'tyre', compound: 7 }, profile: 'tyre:7' },
    { kind: 'profiles.association.correct', session: SESSION, role: { kind: 'aiDriver', car: 0 }, profile: 'driver:ai:9' },
    { kind: 'profiles.association.correct', session: SESSION, role: { kind: 'car', car: 21 }, profile: null },
  ])('decodes $kind to itself', (action) => expect(decodeUiAction(action)).toEqual(action));

  it('keeps only the known fields', () => {
    expect(decodeUiAction({ kind: 'profiles.learn.save', preview: 'p', extra: 1 })).toEqual({ kind: 'profiles.learn.save', preview: 'p' });
    expect(decodeUiAction({ kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'track', car: 2 }, profile: 'track:1' })).toEqual({
      kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'track' }, profile: 'track:1',
    });
  });

  const invalid: Array<[string, unknown]> = [
    ['a person without a name', { kind: 'profiles.person.create' }],
    ['an override without a note', { kind: 'profiles.override.set', profile: 'track:10', key: 'k', value: 1 }],
    ['an override value that is no number', { kind: 'profiles.override.set', profile: 'track:10', key: 'k', value: '1', note: 'n' }],
    ['an override total that is not finite', { kind: 'profiles.override.set', profile: 'track:10', key: 'k', total: null, note: 'n' }],
    ['a clear without a key', { kind: 'profiles.override.clear', profile: 'track:10' }],
    ['an exclusion naming a session with its feed only', { kind: 'profiles.exclude', profile: 'track:10', session: { sessionUid: '1', feedCar: 0 } }],
    ['a preview without sessions', { kind: 'profiles.learn.preview', hyper: HYPER }],
    ['a preview without hyperparameters', { kind: 'profiles.learn.preview', sessions: [SESSION] }],
    ['a preview with ν = 2 (no finite predictive variance, C73)', { kind: 'profiles.learn.preview', sessions: [SESSION], hyper: { ...HYPER, nu: 2 } }],
    ['a preview with ν below 2', { kind: 'profiles.learn.preview', sessions: [SESSION], hyper: { ...HYPER, nu: 1 } }],
    ['a preview with an AI half-life of 0', { kind: 'profiles.learn.preview', sessions: [SESSION], hyper: { ...HYPER, halfLifeAiDays: 0 } }],
    ['a preview with a negative human half-life', { kind: 'profiles.learn.preview', sessions: [SESSION], hyper: { ...HYPER, halfLifeHumanDays: -90 } }],
    ['a preview with a half-life that is no number', { kind: 'profiles.learn.preview', sessions: [SESSION], hyper: { ...HYPER, halfLifeAiDays: '365' } }],
    ['a save without a preview', { kind: 'profiles.learn.save' }],
    ['a role of no known kind', { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'weather' }, profile: null }],
    ['a car role outside the car slots', { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'car', car: 22 }, profile: 'car:1' }],
    ['a tyre role without a compound', { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'tyre' }, profile: 'tyre:7' }],
    ['no feed', { kind: 'profiles.association.set', role: { kind: 'track' }, profile: 'track:1' }],
    ['a missing profile (none is an explicit null)', { kind: 'profiles.association.set', feedId: 'car19', role: { kind: 'track' } }],
    ['a correction without a session', { kind: 'profiles.association.correct', role: { kind: 'track' }, profile: null }],
  ];
  it.each(invalid)('rejects %s', (_what, raw) => expect(decodeUiAction(raw)).toBeUndefined());
});
