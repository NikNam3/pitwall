// The garage's emphasis (C68; mockups docs/design/race-model/): colour only to highlight. A rejection and an unassigned
// person amber; the labels faint, the secondary cells dim; our car white and bold. A value's source and the stale mark
// take their roles from the presentation table (presentation.ts).
import type { Role } from '../../theme/roles.ts';

/** The bridge's rejection (C73). */
export const rejectedRole: Role = 'warning';
/** A human role no person is named for (C62c). */
export const unassignedRole: Role = 'warning';
/** Labels, headers, the none mark. */
export const faintRole: Role = 'textFaint';
/** Ids, units, sources, buttons. */
export const dimRole: Role = 'textDim';
/** Plain text: a name, a value. */
export const plainRole: Role = 'text';
/** The panel's own car (the link's primary). */
export const ownRole: Role = 'ownCar';
