// One session as an estimator reads it (C39, C62a; race model Plan 1 Task M3): its projection, settings, track and
// association, with each car slot's AI and human frames from the engine's one role reader (`roleFramesOf`, C39), and
// the one feed a session stored by several feeds is read from. Stub of the test phase.
import type { CarId } from '@pitwall/domain';
import type { SessionSlice } from '@pitwall/engine/readers';

/** What `sliceOf` takes: the slice without its role frames, which it derives. */
export type SliceInput = Omit<SessionSlice, 'roleFrames'>;

/** The slice of one session: `input` as given, and per car slot of its association the frames of its AI and its human role. */
export function sliceOf(input: SliceInput): SessionSlice {
  void input;
  throw new Error('not implemented');
}

/** The one feed a session is read from: the feed with the most laps, a tie to the lower player car. */
export function feedOf(rows: readonly { playerCar: CarId; laps: number }[]): CarId {
  void rows;
  throw new Error('not implemented');
}
