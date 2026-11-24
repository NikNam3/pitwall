// The namings by seat (C62c; contract change 7; R20, R27; race model Plan 2 Task M6): every association decision of a
// human role in a decisions sidecar of the recordings folder, with its seat and the time it was committed, and every
// human role of a correction file. A sidecar is append-only, so a decision a flashback voided still counts as a naming
// (contract change 7 §3). Reads no storage and no projection.
import type { SeatNaming } from './association.ts';

/** Every naming by seat: the decisions sidecars in `recordingsDir`, the correction files in `<dataDir>/profiles/associations/`. */
export function seatNamings(_dataDir: string, _recordingsDir: string): SeatNaming[] {
  throw new Error('M6');
}
