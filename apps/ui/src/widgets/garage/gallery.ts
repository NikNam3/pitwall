// Gallery declaration of the garage display (race-model Plan 2 Task M9; mockups docs/design/race-model/).
// Test-phase file: the implementer does not edit it. The cases, their options and the fit sizes live in fixtures.ts,
// shared with the tests. An open entry, an override being entered, the learn tab's drill-down, a filter, a selected stored
// session and an open person picker are window-local states (C73): component tests, no case.
import type { GalleryEntry } from '../../kit/gallery-types.ts';
import { caseOptions, cases, fit } from './fixtures.ts';
import type { widget } from './widget.ts';

/** Synthetic cases and fit expectations for `garage`. No recorded moment carries the profiles topics. */
const gallery: GalleryEntry<typeof widget> = { moments: [], cases, caseOptions, fit };

export default gallery;
