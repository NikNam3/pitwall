// A generated race as a source `projectionAsOf` can cut (SP4.3a plan Task 9, R2): the generator's views keep no append
// frames (`appendedAt`), so this gives the race's final projection the append frames its views show at the given frames:
// an entry counts as appended on the first given frame whose view holds it. A cut at any given frame is then exactly
// that frame's view; a cut between given frames is not tested.
import { known, type CarState, type EntryKey, type FrameNumber, type ModelRoles, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { asOfNow, projectionLengths, type EngineView, type MembershipSource } from '@pitwall/engine/readers';
import type { BuilderRace } from '../../../../test-support/builders/long-race.ts';
import { withDeclaredProfiles } from '../../../../test-support/builders/declared-profiles.ts';
import { withoutInLapShare, zandvoortTrack } from '../../../../test-support/track.ts';
import { modelValuesOf, pointValuesOf, rolesOf } from '../../src/shared/model-values/index.ts';
import { known$, withRefinedOutputs } from '../shared/race-model/support.ts';
import { carWithGameSets } from '../tyre-model/support.ts';

/** The committed track the generated races run on here (Zandvoort): its id names the track's role profile (C62c). */
export const MODEL_TRACK_ID = 26;

/** A refined value's transform by profile and key, given the session's roles (to plant a value in a role's profile). */
export type Plant = (roles: ModelRoles, profile: ProfileId, key: EntryKey, v: ProfileValue) => ProfileValue;

/**
 * `view` on the race model (simulator switch Task W; R92; C39, C62a, C62c): on the committed track, every live car with
 * the game's sets (the slick tyre roles, `rolesOf`), the empty run snapshot (`withDeclaredProfiles`: every key its
 * declared default, the start association from the slots), and every refined output over the snapshot's values as the
 * scheduler hands them over (`plant` may move them). The laps are left as they are: their sets are the game's slick
 * delta, which a test gives where it reads one.
 */
export function onModel(view: EngineView, plant?: Plant): EngineView {
  const cars = view.live.cars.map((c) => carWithGameSets(c as CarState)) as EngineView['live']['cars'];
  const onTrack: EngineView = { ...view, live: { ...view.live, session: { ...view.live.session, trackId: MODEL_TRACK_ID }, cars }, track: known(withoutInLapShare(zandvoortTrack()), 0) };
  const declared = withDeclaredProfiles(onTrack);
  if (plant === undefined) return withCachedRefinedOutputs(declared);
  const roles = known$(rolesOf(asOfNow(declared)), 'roles');
  return withRefinedOutputs(declared, (profile, key, v) => plant(roles, profile, key, v));
}

/** The unplanted refined outputs by run snapshot and association: `withRefinedOutputs` reads nothing else of a view. */
const refinedByProfiles = new Map<string, ReadonlyMap<string, unknown>>();

/** `withRefinedOutputs(view)`, its refined outputs computed once per snapshot and association (the per-lap tests' views share them). */
function withCachedRefinedOutputs(view: EngineView): EngineView {
  if (!view.profiles.known) return withRefinedOutputs(view);
  const key = JSON.stringify([view.profiles.value.snapshot, view.profiles.value.association]);
  let refined = refinedByProfiles.get(key);
  if (refined === undefined) {
    const full = withRefinedOutputs(view).outputs;
    // what it set: every other output is the view's own, the same object
    refined = new Map([...full].filter(([id, v]) => v !== view.outputs.get(id)));
    refinedByProfiles.set(key, refined);
  }
  return { ...view, outputs: new Map([...view.outputs, ...refined]) };
}

/** `plant` moving one role profile's `key` (every setting's copy) by `delta`. */
export const plantedBy =
  (profileOf: (roles: ModelRoles) => ProfileId | null, key: EntryKey, delta: number): Plant =>
  (roles, profile, k, v) =>
    profile === profileOf(roles) && (k === key || k.startsWith(`${key}#`)) && v.value.known ? { ...v, value: { ...v.value, value: v.value.value + delta } } : v;

/** The session's roles and the race model's point values on `view` (Task A's `rolesOf`, `pointValuesOf` with the refined outputs' `live`). */
export function modelOf(view: EngineView): { roles: ModelRoles; read: (profile: ProfileId, key: EntryKey) => number } {
  const asOf = asOfNow(view);
  const roles = known$(rolesOf(asOf), 'roles');
  const m = modelValuesOf(known$(pointValuesOf(asOf, roles, 'live'), 'points'));
  return { roles, read: (profile, key) => known$(m.read(profile, key, roles.raceLength), `${profile}|${key}`) };
}

/** The race's final projection and situation with append frames exact at `frames` (the race's last frame is added). */
export function withAppendFrames(race: BuilderRace, frames: readonly FrameNumber[]): MembershipSource {
  const at = [...new Set([...frames, race.lastFrame])].sort((a, b) => a - b);
  const lengths: Array<Partial<Record<string, number>>> = at.map((frame) => projectionLengths(race.viewAt(frame).history));
  const last = race.viewAt(race.lastFrame);
  const appendedAt: Record<string, FrameNumber[]> = {};
  for (const [list, n] of Object.entries(projectionLengths(last.history))) {
    if (n === undefined || n === 0) continue;
    const of: FrameNumber[] = [];
    let k = 0;
    for (let i = 0; i < n; i++) {
      while ((lengths[k]![list] ?? 0) <= i) k++;
      of.push(at[k]!);
    }
    appendedAt[list] = of;
  }
  return { history: { ...last.history, appendedAt }, situation: last.situation };
}
