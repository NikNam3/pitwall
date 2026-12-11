// A view with the empty run snapshot (simulator switch P1; review B2; R92; C62a, C62c): what a replay of a recording
// without a snapshot sidecar enters at the frame its slots are known, built by the bridge's own pure parts so a test sees
// the same values (`recordedSnapshotOf` for a recording without any sidecar, `SnapshotRun`'s declared snapshot): every key
// its declared default from the committed track files and the newest ratings file, and the start association from the
// view's slots with every human role unassigned (no naming reaches a test). Kept apart from `index.ts`: it loads the
// bridge's modules, which most tests never need. Its own test is the simulator switch's Task Q's.
import { CAR_STATUS, carsInSessionOf, profilesOf, type DeepReadonly, type EngineView } from '../../packages/engine/src/readers.ts';
import type { Association, CarId, RunSnapshots } from '../../packages/domain/src/index.ts';
import { ALL_ENTRIES } from '../../packages/analysis/src/shared/entries/index.ts';
import { committedTrackFiles } from '../../apps/bridge/src/profiles/defaults.ts';
import { associationOf, compoundCode } from '../../apps/bridge/src/profiles/basis/slots-association.ts';
import { declaredDefaults, declaredSnapshot } from '../../apps/bridge/src/profiles/snapshot/index.ts';
import { ratingsFor } from '../../apps/bridge/src/ratings-files/load.ts';
import { loadTrackFile, TRACKS_DIR } from '../../apps/bridge/src/track-files/load.ts';

/** The game's driver id of a human driver's slot (Participants): it names no AI driver (C62c; the feed pipeline's). */
const HUMAN_DRIVER_ID = 255;

/** The view parts the empty snapshot is built from and replaces. */
type ViewParts = Pick<EngineView, 'live' | 'situation' | 'history' | 'profiles'>;

/** Every declared entry's declared default per profile (C62a, C62b): the committed track files, the newest ratings file. */
let declared: ReturnType<typeof declaredDefaults> | undefined;
const declaredOf = (): ReturnType<typeof declaredDefaults> =>
  (declared ??= declaredDefaults({ tracks: committedTrackFiles(TRACKS_DIR, (trackId, dir) => loadTrackFile(trackId, dir)), ratings: ratingsFor(null).file }, ALL_ENTRIES));

/** The empty run snapshot per start association (pure, so built once per association in a test file's run). */
const runs = new Map<string, RunSnapshots>();

/**
 * The view's slots as the feed pipeline takes them at its first frame with slots known (`#slotsKnown`): the slots up to
 * the last one car-status has in the session that Participants named; a view car-status never ran on (no open span),
 * every slot Participants named; a view without Participants (a builder's), every slot. A human slot (driver id 255)
 * names no AI driver. The compounds: every car's actual compound and the player car's sets'.
 */
function startOf(view: DeepReadonly<ViewParts>): Association {
  const cars = view.live.cars;
  const open = view.situation.byMachine[CAR_STATUS] ?? [];
  const named = (slot: number): boolean => cars[slot]?.updatedAt.participants !== undefined;
  const anyNamed = cars.some((_, slot) => named(slot));
  const inSession = new Set<number>(open.length > 0 ? carsInSessionOf(open) : cars.map((_, slot) => slot).filter((slot) => !anyNamed || named(slot)));
  const slots = cars.slice(0, Math.max(-1, ...inSession) + 1);
  const present = slots.map((_, slot) => inSession.has(slot) && (!anyNamed || named(slot)));
  const codes = new Set<number>();
  const add = (compound: Parameters<typeof compoundCode>[0]): void => {
    const code = compoundCode(compound);
    if (code !== undefined) codes.add(code);
  };
  slots.forEach((car, slot) => {
    if (present[slot] === true) add(car.tyres.actualCompound);
  });
  const sets = cars[view.live.playerCar as CarId]?.tyres.sets;
  if (sets?.known === true) for (const set of sets.value.sets) add(set.actualCompound);
  return associationOf({
    trackId: view.live.session.trackId,
    cars: slots.map((car, slot) => (present[slot] === true ? { teamId: car.identity.teamId, driverId: car.identity.driverId === HUMAN_DRIVER_ID ? null : car.identity.driverId } : null)),
    compounds: [...codes].sort((a, b) => a - b),
  });
}

/**
 * The empty run snapshot of `view`'s slots as a run's snapshots (`RunSnapshots`, entered at the slots: `startAt` null):
 * what the scheduler takes as `SchedulerInput.profiles` where `withDeclaredProfiles` gives the view's resolved ones.
 */
export function declaredRunOf(view: DeepReadonly<ViewParts> | ViewParts): RunSnapshots {
  const start = startOf(view as DeepReadonly<ViewParts>);
  const key = JSON.stringify(start);
  let run = runs.get(key);
  if (run === undefined) {
    const snapshot = declaredSnapshot(start, ALL_ENTRIES, declaredOf());
    run = { start: snapshot.fingerprint, startAt: null, snapshots: { [snapshot.fingerprint]: snapshot } };
    runs.set(key, run);
  }
  return run;
}

/**
 * `view` with `profiles` the empty run snapshot (see the header): every profile the start association names and every
 * population profile, each declared key its declared default, through `profilesOf` (the projection's association and
 * snapshot-chosen decisions apply as in a run). Every other field of `view` is kept as it is (getters included).
 */
export function withDeclaredProfiles<V extends ViewParts>(view: V): V {
  const profiles = profilesOf(view.history.decisions, declaredRunOf(view));
  return Object.defineProperties({} as V, { ...Object.getOwnPropertyDescriptors(view), profiles: { value: profiles, enumerable: true } });
}
