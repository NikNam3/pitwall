// The one reader helper of C39 that says which driver role a car's frame belongs to (from the car-driver spans, C17,
// C26), and which profile a role names (C62c). No other code derives roles from the car-driver spans.
import { carDriverSpans, type CarId, type FrameNumber, type ProfileId, type ProfileRole, type ProfilesView } from '@pitwall/domain';
import type { MembershipSource } from '../log/projection.ts';
import type { DeepReadonly } from '../util/deep-readonly.ts';
import type { FrameRange } from './estimator-types.ts';

const CAR_DRIVER = carDriverSpans.machine;

type DriverRole = 'ai' | 'human';
type CarDriverSpan = { carId?: CarId; kind: string; startFrame: FrameNumber; endFrame?: FrameNumber };

const isRole = (kind: string): kind is DriverRole => kind === 'ai' || kind === 'human';

/** The frames of `car` its AI and its human drove, by its car-driver spans; an open span's range has no `to`. */
export function roleFramesOf(source: MembershipSource, car: CarId): { ai: FrameRange[]; human: FrameRange[] } {
  const frames: { ai: FrameRange[]; human: FrameRange[] } = { ai: [], human: [] };
  const add = (spans: readonly DeepReadonly<CarDriverSpan>[] | undefined) => {
    for (const s of spans ?? []) {
      if (s.carId !== car || !isRole(s.kind)) continue;
      // A zero-length span `[f, f)` covers no frame (C26).
      if (s.endFrame !== undefined && !(s.startFrame < s.endFrame)) continue;
      frames[s.kind].push(s.endFrame === undefined ? { from: s.startFrame } : { from: s.startFrame, to: s.endFrame });
    }
  };
  // Closed spans from the projection, open ones from the situation (C20, C26).
  add(source.history.spans[CAR_DRIVER]);
  add(source.situation?.byMachine[CAR_DRIVER]);
  frames.ai.sort((a, b) => a.from - b.from);
  frames.human.sort((a, b) => a.from - b.from);
  return frames;
}

const covers = (r: FrameRange, frame: FrameNumber): boolean => r.from <= frame && (r.to === undefined || frame < r.to);

/** Who drove `car` at `frame` by its car-driver spans, closed and open; `undefined` where no span covers the frame. */
export function driverRoleAt(source: MembershipSource, car: CarId, frame: FrameNumber): DriverRole | undefined {
  const frames = roleFramesOf(source, car);
  if (frames.ai.some((r) => covers(r, frame))) return 'ai';
  if (frames.human.some((r) => covers(r, frame))) return 'human';
  return undefined;
}

/** The profile the view's association names for `role`; `null` = none (a human role: unassigned, it reads `driver:defaults`). */
export function profileFor(view: DeepReadonly<ProfilesView>, role: ProfileRole): ProfileId | null {
  const a = view.association;
  switch (role.kind) {
    case 'track':
      return a.track;
    case 'car':
      return a.car[role.car] ?? null;
    case 'tyre':
      return Object.hasOwn(a.tyre, role.compound) ? (a.tyre[role.compound] ?? null) : null;
    case 'aiDriver':
      return a.aiDriver[role.car] ?? null;
    case 'humanDriver':
      return a.humanDriver[role.car] ?? null;
  }
}
