// A stored session's final association (C62c, C38; race model Plan 2 Task M5, review I3): M6's `finalAssociation` over
// `storedStartAssociation(readSnapshotSidecar(recording), slots)`, the recording's decisions sidecar and the session's
// correction file (`readCorrection(dataDir, ref)`): the snapshot sidecar's start, else the slots with every human role
// none; never recomputed by naming (a replay sees what the run saw). `readStoredSlices`' default, the association a basis
// session enters a run's basis with (contract change 8) and a planning round's practice and qualifying (contract change 9).
import type { Association, DecisionRecord, SessionRef } from '@pitwall/domain';
import { recordingDecisions } from '../../pipeline/decision-sidecars.ts';
import { finalAssociation, storedStartAssociation } from '../association/association.ts';
import { readCorrection, type AssociationCorrection } from '../association/corrections.ts';
import type { StoredSlots } from '../check/stored-slices.ts';
import { readSnapshotSidecar } from '../snapshot/index.ts';

/** A stored session's association: its ref, its slots and its recording (`null`: none stored). */
export type StoredAssociationOf = (ref: SessionRef, slots: StoredSlots, recording: string | null) => Association;

/**
 * The association decisions of a recording's decisions sidecar, in their order (a decision names, never carries data:
 * the sidecar is the run's record of them, C76). Only their role and profile are read, so no frame is given.
 */
function recordedAssociations(recording: string): DecisionRecord[] {
  return recordingDecisions(recording).decisions.flatMap(({ decision }) => (decision.kind === 'association' ? [{ ...decision, frame: 0 } as DecisionRecord] : []));
}

/** `storedAssociation` with the correction of a session read by `correction` (`() => null`: none is read). */
export function storedAssociationWith(correction: (ref: SessionRef) => AssociationCorrection | null): StoredAssociationOf {
  return (ref, slots, recording) => {
    const start = storedStartAssociation(recording === null ? null : readSnapshotSidecar(recording), slots);
    const decisions = recording === null ? [] : recordedAssociations(recording);
    return finalAssociation(start, decisions, correction(ref));
  };
}

/** A stored session's final association, its correction from `dataDir` (see the header). */
export function storedAssociation(dataDir: string): StoredAssociationOf {
  return storedAssociationWith((ref) => readCorrection(dataDir, ref));
}
