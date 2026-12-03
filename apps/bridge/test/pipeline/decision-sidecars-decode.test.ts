// Race model Plan 2 P1 (C38, C62a, C62c, C76; R27; review C3, I13): the decisions sidecar decodes the two profile
// decisions, `snapshotChosen` (the run snapshot's fingerprint) and `association` (a profile role and the profile it
// names, or none), the role by the shape rule of `profiles.association.set`; an association decision of a human role
// carries its seat (team + race number) and when it was committed, both read back as written; an entry without them
// decodes, so every past sidecar replays (C38). A sidecar with an entry of a broken shape is ignored as a whole, as any
// other. Files live in a temporary directory this test makes (C84).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { carId } from '@pitwall/domain/ids';
import { decisionsSidecarPath, recordingDecisions, writeSidecar, type RecordedDecision } from '../../src/pipeline/decision-sidecars.ts';

const recording = (): string => join(mkdtempSync(join(tmpdir(), 'decision-sidecars-')), 'session.pwrec');
/** The decisions a sidecar holding `entries` (as JSON) decodes to. */
const decode = (entries: unknown): RecordedDecision[] => {
  const file = recording();
  writeFileSync(decisionsSidecarPath(file), JSON.stringify(entries));
  return recordingDecisions(file).decisions;
};

const SNAPSHOT: RecordedDecision = { recordIndex: 120, decision: { kind: 'snapshotChosen', snapshot: 'f00dcafe' } };
const HUMAN: RecordedDecision = {
  recordIndex: 300,
  decision: { kind: 'association', role: { kind: 'humanDriver', car: carId(4) }, profile: 'driver:person:dr' },
  seat: { teamId: 1, raceNumber: 16 },
  committedAt: '2026-11-24T19:02:11.000Z',
};

describe('decodeGivenDecision: snapshotChosen and association (C62a, C62c, C76)', () => {
  it('snapshotChosen decodes to itself', () => expect(decode([SNAPSHOT])).toEqual([SNAPSHOT]));

  it("a human role's association decodes with its seat and committedAt", () => expect(decode([HUMAN])).toEqual([HUMAN]));

  it.each([
    ['the track', { kind: 'track' }, 'track:26'],
    ["a car slot's car", { kind: 'car', car: 0 }, 'car:3'],
    ['a compound', { kind: 'tyre', compound: 18 }, 'tyre:18'],
    ["a car slot's AI driver", { kind: 'aiDriver', car: 21 }, 'driver:ai:12'],
    ['an unassigned human', { kind: 'humanDriver', car: 4 }, null],
  ])('an association of %s decodes to itself', (_what, role, profile) => {
    const entry = { recordIndex: 7, decision: { kind: 'association', role, profile } };
    expect(decode([entry])).toEqual([entry]);
  });

  it('an entry without seat and committedAt decodes (C38: every past sidecar replays)', () => {
    const { seat: _seat, committedAt: _at, ...without } = HUMAN;
    expect(decode([without])).toEqual([without]);
    expect(decode([without])[0]).not.toHaveProperty('seat');
    expect(decode([without])[0]).not.toHaveProperty('committedAt');
  });

  it('a sidecar mixing the old kinds with the new ones decodes in order', () => {
    const basis = { recordIndex: 50, decision: { kind: 'basisChosen', basis: { practice: [], qualifying: null } } };
    expect(decode([basis, SNAPSHOT, HUMAN])).toEqual([basis, SNAPSHOT, HUMAN]);
  });

  it('what writeSidecar writes, recordingDecisions reads back (seat and committedAt included)', () => {
    const file = recording();
    writeSidecar(decisionsSidecarPath(file), [SNAPSHOT, HUMAN]);
    expect(recordingDecisions(file).decisions).toEqual([SNAPSHOT, HUMAN]);
  });

  it.each([
    ['a snapshot that is no string', { recordIndex: 1, decision: { kind: 'snapshotChosen', snapshot: 42 } }],
    ['a snapshotChosen without its snapshot', { recordIndex: 1, decision: { kind: 'snapshotChosen' } }],
    ['an unknown role', { recordIndex: 1, decision: { kind: 'association', role: { kind: 'pilot', car: 1 }, profile: 'driver:person:dr' } }],
    ['a role car outside the 22 slots', { recordIndex: 1, decision: { kind: 'association', role: { kind: 'aiDriver', car: 22 }, profile: 'driver:ai:1' } }],
    ['a profile that is no string or null', { recordIndex: 1, decision: { kind: 'association', role: { kind: 'track' }, profile: 3 } }],
    ['an association without its profile', { recordIndex: 1, decision: { kind: 'association', role: { kind: 'track' } } }],
    ['a seat without its race number', { ...HUMAN, seat: { teamId: 1 } }],
    ['a committedAt that is no string', { ...HUMAN, committedAt: 1_700_000_000 }],
  ])('a sidecar with %s is ignored as a whole', (_what, entry) => {
    expect(decode([SNAPSHOT, entry])).toEqual([]);
  });
});
