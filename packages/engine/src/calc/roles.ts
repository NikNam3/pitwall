// Type-only stub of the test phase (race-model M1): the implement phase replaces it with the one reader helper of C39
// that says which driver role a car's frame belongs to (from the car-driver spans, C17, C26), and which profile a role
// names (C62c).
import type { CarId, FrameNumber, ProfileId, ProfileRole, ProfilesView } from '@pitwall/domain';
import type { MembershipSource } from '../log/projection.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import type { FrameRange } from './estimator-types.ts';

/** Who drove `car` at `frame` by its car-driver spans, closed and open; `undefined` where no span covers the frame. */
export declare function driverRoleAt(source: MembershipSource, car: CarId, frame: FrameNumber): 'ai' | 'human' | undefined;

/** The frames of `car` its AI and its human drove, by its car-driver spans; an open span's range has no `to`. */
export declare function roleFramesOf(source: MembershipSource, car: CarId): { ai: FrameRange[]; human: FrameRange[] };

/** The profile the view's association names for `role`; `null` = none (a human role: unassigned, it reads `driver:defaults`). */
export declare function profileFor(view: DeepReadonly<ProfilesView>, role: ProfileRole): ProfileId | null;
