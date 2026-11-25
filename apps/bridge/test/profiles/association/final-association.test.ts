// B5FIX (C89 review of batch 5, finding 5; C3, C62c): `finalAssociation` reads only each association decision's role and
// profile, so its parameter asks for those fields alone; a stored session's decisions sidecar entry (which names no frame,
// C76) is passed as it is, no `frame: 0` made up. Type-level: the call below compiles only with the narrowed parameter
// (`pnpm typecheck`); behaviour as before: later decisions of a role replace earlier ones, the correction over them.
import { describe, expect, it } from 'vitest';
import { carId, type Association } from '@pitwall/domain';
import { finalAssociation } from '../../../src/profiles/association/association.ts';

const START: Association = { track: 'track:26', car: ['car:3', 'car:4'], tyre: {}, aiDriver: [null, 'driver:ai:9'], humanDriver: [null, null] };
const human = (car: number) => ({ kind: 'humanDriver' as const, car: carId(car) });

describe('finalAssociation takes role and profile per decision (C3: no made-up frame)', () => {
  it('association decisions without a frame: the newest per role, the correction over them', () => {
    const decisions = [
      { kind: 'association' as const, role: human(0), profile: 'driver:person:a' },
      { kind: 'association' as const, role: human(0), profile: 'driver:person:b' },
    ];
    expect(finalAssociation(START, decisions, null).humanDriver).toEqual(['driver:person:b', null]);
    const correction = { session: { sessionUid: '11', weekendId: 'w1' }, roles: [{ role: human(0), profile: 'driver:person:c', seat: { teamId: 3, raceNumber: 1 }, committedAt: '2026-11-24T10:00:00.000Z' }] };
    expect(finalAssociation(START, decisions, correction).humanDriver).toEqual(['driver:person:c', null]);
  });
});
