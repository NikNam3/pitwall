// The basis sidecar's recorded associations (contract change 8; race model Plan 2 P0): each basis session's final
// association as the bridge read it when the session entered the basis, with the record index it entered at. A sidecar
// without them still decodes (C38); a malformed list is ignored, the rest of the sidecar kept.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { basisSidecarPath, recordingBasis } from '../../src/pipeline/basis-sidecar.ts';

const BASIS = { practice: [{ sessionUid: '11', weekendId: 'w1' }], qualifying: null };
const ASSOCIATION = { track: 'track:3', car: ['car:0', null], tyre: { 18: 'tyre:18' }, aiDriver: ['driver:ai:9', null], humanDriver: [null, 'driver:person:dr'] };

const sidecar = (body: unknown): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'basis-sidecar-')), 'session.pwrec');
  writeFileSync(basisSidecarPath(file), JSON.stringify(body));
  return file;
};

describe('the basis sidecar: recorded associations (contract change 8)', () => {
  it('decodes each entry: session, association, record index', () => {
    const entry = { session: { sessionUid: '11', weekendId: 'w1' }, association: ASSOCIATION, at: 42 };
    expect(recordingBasis(sidecar({ start: BASIS, preselected: BASIS, associations: [entry] }))).toEqual({ start: BASIS, preselected: BASIS, associations: [entry] });
  });

  it('a sidecar without associations decodes without them (C38)', () => {
    expect(recordingBasis(sidecar({ start: BASIS, preselected: BASIS }))).toEqual({ start: BASIS, preselected: BASIS });
  });

  it.each([
    ['a negative record index', { session: { sessionUid: '11', weekendId: 'w1' }, association: ASSOCIATION, at: -1 }],
    ['a session without a weekend id', { session: { sessionUid: '11' }, association: ASSOCIATION, at: 1 }],
    ['an association without a track', { session: { sessionUid: '11', weekendId: 'w1' }, association: { ...ASSOCIATION, track: null }, at: 1 }],
    ['a compound that is no game id', { session: { sessionUid: '11', weekendId: 'w1' }, association: { ...ASSOCIATION, tyre: { soft: 'tyre:16' } }, at: 1 }],
  ])('a list with %s is ignored, the rest of the sidecar kept', (_what, entry) => {
    expect(recordingBasis(sidecar({ start: BASIS, preselected: BASIS, associations: [entry] }))).toEqual({ start: BASIS, preselected: BASIS });
  });
});
