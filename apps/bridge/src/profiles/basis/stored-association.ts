// A stored session's final association (C62c, C38; race model Plan 2 Task M5, review I3). TEST-PHASE STUB: the
// signature M5 produces, so its tests typecheck; it throws until the implement phase.
//
// M6's `finalAssociation` over `storedStartAssociation(readSnapshotSidecar(recording), slots)`, the recording's decisions
// sidecar and the session's correction file (`readCorrection(dataDir, ref)`): the snapshot sidecar's start, else the
// slots with every human role none; never recomputed by naming. `readStoredSlices`' default.
import type { Association, SessionRef } from '@pitwall/domain';
import type { StoredSlots } from '../check/stored-slices.ts';

/** A stored session's association: its ref, its slots and its recording (`null`: none stored). */
export type StoredAssociationOf = (ref: SessionRef, slots: StoredSlots, recording: string | null) => Association;

export function storedAssociation(dataDir: string): StoredAssociationOf {
  void dataDir;
  throw new Error('profiles/basis.storedAssociation: not implemented (M5 test phase)');
}
