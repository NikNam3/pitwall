// The one reader helper of C39 that says which driver role a car's frame belongs to (from the car-driver spans, C17,
// C26), and which profile a role names (C62c). No other code derives roles from the car-driver spans.
import { carDriverSpans, type CarId, type FrameNumber, type ProfileId, type ProfileRole, type ProfilesView } from '@pitwall/domain';
import { situationAt, type MembershipSource } from '../log/projection.ts';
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

/**
 * Who drove `car` at `frame` by its car-driver spans, closed and open; `undefined` where no span covers the frame.
 * Membership comes from the projection module (C26): the car-driver spans `situationAt` gives at the frame.
 */
export function driverRoleAt(source: MembershipSource, car: CarId, frame: FrameNumber): DriverRole | undefined {
  const kinds = (situationAt(source, frame)[CAR_DRIVER] ?? []).filter((s) => s.carId === car).map((s) => s.kind);
  if (kinds.includes('ai')) return 'ai';
  if (kinds.includes('human')) return 'human';
  return undefined;
}

/**
 * The driver role of `car` now: the role of its open car-driver span (C17: at most one per car); `null` without one.
 * Reads the open spans only, so an engine view and an as-of view answer alike (C20, C39).
 */
export function driverRoleNow(source: MembershipSource, car: CarId): DriverRole | null {
  const open = (source.situation?.byMachine[CAR_DRIVER] ?? []) as readonly DeepReadonly<CarDriverSpan>[];
  for (const s of open) if (s.carId === car && isRole(s.kind)) return s.kind;
  return null;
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
