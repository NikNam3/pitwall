// UI state shared by the bridge and every window (spec 7.2, 7.5, 7.7, 7.8). JSON-safe.
import type { RoundRace, SessionBasis, SessionRef } from '@pitwall/domain/basis';
import type { CalibrationSource } from '@pitwall/domain/calibration';
import type { PersonId, StoredSessionRef } from '@pitwall/domain/drivers';
import type { CarId, FeedId, TeamId } from '@pitwall/domain/ids';
import type { InsightCategory } from '@pitwall/domain/insight';
import type { Slot } from '@pitwall/domain/plan-slots';
import type { Policy } from '@pitwall/domain/policy';
import type { EntryKey, LearnHyper, ProfileId, ProfileRole } from '@pitwall/domain/profile-refs';

export type WindowId = string;
export type Geometry = { screen: number; x: number; y: number; width: number; height: number };
/** One widget in a window. The bridge keeps `widget` and `options` opaque; the UI validates them. */
export type PanelSpec = { widget: string; options: Record<string, unknown>; linkGroup: number };
export type WorkbookWindow = { id: WindowId; geometry?: Geometry; fontPx?: number; layout: unknown; panels: Record<string, PanelSpec> };
export type Workbook = { name: string; windows: WorkbookWindow[] };
export type CarRef = 'player' | 'teammate' | CarId;
export type TimeWindow = { kind: 'live' } | { kind: 'lap'; lap: number } | { kind: 'range'; from: number; to: number };
export type LinkGroup = { id: number; feedId?: FeedId; primary: CarRef; compare: CarRef[]; window: TimeWindow };

/** Every change to the UI state goes through one of these (spec 7.2). */
export type UiAction =
  | { kind: 'workbook.open'; name: string }
  | { kind: 'workbook.saveAs'; name: string }
  /** Replaces one workbook with its shipped default (the old file kept as `<name>.bak-<date>`, spec SP4.3c §5.9). */
  | { kind: 'workbook.reset'; name: string }
  | { kind: 'workbook.updateWindow'; window: WorkbookWindow }
  | { kind: 'linkGroup.set'; group: LinkGroup }
  /** `key`/`keys` are occurrence tokens (`ackToken`), not bare insight keys. */
  | { kind: 'alert.ack'; key: string }
  | { kind: 'alert.ackAll'; keys: string[] }
  | { kind: 'alertGroup.mute'; category: InsightCategory; muted: boolean }
  | { kind: 'realism.set'; enabled: boolean }
  // Calibration (C62a, spec 3.1): the bridge validates each against the set's track and the stored sessions and rejects
  // an invalid one with a reason (C73).
  | { kind: 'calibration.set.create'; trackId: number; name: string }
  | { kind: 'calibration.set.copy'; trackId: number; setId: string; name: string }
  | { kind: 'calibration.set.rename'; trackId: number; setId: string; name: string }
  | { kind: 'calibration.set.delete'; trackId: number; setId: string }
  | { kind: 'calibration.source.add' | 'calibration.source.remove'; trackId: number; setId: string; source: CalibrationSource }
  | { kind: 'calibration.lap.exclude' | 'calibration.lap.include'; trackId: number; setId: string; source: CalibrationSource; lap: number }
  /** `value` within the key's declared range (`PriorDecl.range`). */
  | { kind: 'calibration.override.set'; trackId: number; setId: string; key: string; value: number }
  | { kind: 'calibration.override.clear'; trackId: number; setId: string; key: string }
  /** A calibration-chosen decision for the feed's run (C76); `setId` `null` chooses `defaults`. */
  | { kind: 'calibration.choose'; feedId: FeedId; setId: string | null }
  /** Marks `setId` the track's preferred set (the preselection at session start) and clears the others; `null` clears it. No decision (C62a, C75). */
  | { kind: 'calibration.prefer'; trackId: number; setId: string | null }
  // Driver profiles (C62c, SP4.3a spec 4): the bridge's profile module validates each against the persons, the stored
  // sessions and the entries' declarations and rejects an invalid one with a reason (C73); a change takes effect at the
  // next session start (C75).
  /**
   * A new person: `person` kebab-case (its file name), derived by the bridge from `displayName` when absent; with `seat`
   * the bridge links the seat to the new person in the same change.
   */
  | { kind: 'drivers.add'; displayName: string; person?: PersonId; seat?: { team: TeamId; raceNumber: number } }
  /** Links a seat (team and race number) to `person` for every stored session; `null` unlinks the seat (C62c). */
  | { kind: 'drivers.link'; team: TeamId; raceNumber: number; person: PersonId | null }
  | { kind: 'drivers.exclude'; person: PersonId; session: StoredSessionRef }
  /** Undoes `drivers.exclude`. */
  | { kind: 'drivers.include'; person: PersonId; session: StoredSessionRef }
  /** `value` within the entry's declared range (`ProfileEntryDecl.range`). */
  | { kind: 'drivers.override'; person: PersonId; key: string; value: number }
  | { kind: 'drivers.override.clear'; person: PersonId; key: string }
  // Plans (C76, SP4.3b spec §8.2): a plan decision for one of our cars, for every feed of the team; the bridge checks
  // shape and range only (C73), whether the plan can still be followed is the `strategy` job's judgement (C43).
  /** Commits `policy` (a stop list) for `carId`. */
  | { kind: 'plan.commit'; feedId: FeedId; carId: CarId; policy: Policy }
  | { kind: 'plan.clear'; feedId: FeedId; carId: CarId }
  /** Saves `policy` in `slot` of `carId`'s plans (a decision, C76). */
  | { kind: 'plan.save'; feedId: FeedId; carId: CarId; slot: Slot; policy: Policy }
  | { kind: 'plan.remove'; feedId: FeedId; carId: CarId; slot: Slot }
  /** Commits the policy saved in `slot`, naming the slot. */
  | { kind: 'plan.activate'; feedId: FeedId; carId: CarId; slot: Slot }
  /** Saves `policy` in `slot` and commits it as the active plan, in one change (the prefill's accept, SP4.3d spec §7.1). */
  | { kind: 'plan.accept'; feedId: FeedId; carId: CarId; slot: Slot; policy: Policy }
  // The planning round's slots (SP4.3d spec §7.1, §7.4, C62d): per car of the round its prepared plans, changed only by
  // these (C73); saved only as a saved plan (`plans.save`). `carId` is a slot of the qualifying session.
  | { kind: 'plans.prepare.save'; feedId: FeedId; carId: CarId; slot: Slot; policy: Policy }
  /** Saves `policy` in `slot` and makes it the car's active prepared plan. */
  | { kind: 'plans.prepare.accept'; feedId: FeedId; carId: CarId; slot: Slot; policy: Policy }
  | { kind: 'plans.prepare.remove'; feedId: FeedId; carId: CarId; slot: Slot }
  /** Makes the prepared plan in `slot` the car's active one. */
  | { kind: 'plans.prepare.activate'; feedId: FeedId; carId: CarId; slot: Slot }
  /** Ends the feed's session recording now (C59): the run finishes as at the session's end; the rest of that session is ignored. */
  | { kind: 'session.end'; feedId: FeedId }
  // The basis and the saved plans (C62, C62d, C76, SP4.3e spec §4.2–4.3).
  /** Chooses the feed's basis (a `basisChosen` decision on each of the team's feeds) and its plan: an id, `null` for none, `undefined` to keep it. */
  | { kind: 'basis.choose'; feedId: FeedId; basis: SessionBasis; plan: string | null | undefined }
  /** Opens a planning round on a qualifying (of `team`'s seat) and a practice basis; `race` omitted: the bridge's defaults. */
  | { kind: 'plans.round.open'; feedId: FeedId; qualifying: SessionRef; team: TeamId; practice: SessionRef[]; race?: RoundRace }
  /**
   * The round's race assumptions (laps a whole number of at least 1; conditions imported or 1 to 64 entered samples;
   * the race-length setting, `null` until entered: contract change 10, R73).
   */
  | { kind: 'plans.race.set'; feedId: FeedId; race: RoundRace }
  /** Saves the round's (or the race board's) slot choices as a saved plan of the team; `replaces` names the plan it overwrites. */
  | { kind: 'plans.save'; feedId: FeedId; name?: string; replaces?: string }
  | { kind: 'plans.rename'; feedId: FeedId; id: string; name: string }
  | { kind: 'plans.delete'; feedId: FeedId; id: string }
  // Profiles and learning (C62a, C62c, C76; race-model design): the bridge's profile store validates each against the
  // profiles, the stored sessions and the entries' declarations and rejects an invalid one with a reason (C73). Sessions
  // are named by `SessionRef` (C62): one session stored by two feeds is one reference.
  /** A new person's driver profile (`driver:person:<slug>`, the slug derived by the bridge from `name`); created by the user (C62a). */
  | { kind: 'profiles.person.create'; name: string }
  /** Overrides an entry's value and/or total spread in one profile, within the entry's declared range; `note` says why. */
  | { kind: 'profiles.override.set'; profile: ProfileId; key: EntryKey; value?: number; total?: number; note: string }
  | { kind: 'profiles.override.clear'; profile: ProfileId; key: EntryKey }
  /** Excludes a stored session from learning `profile`; `profiles.include` undoes it. */
  | { kind: 'profiles.exclude' | 'profiles.include'; profile: ProfileId; session: SessionRef }
  /** Computes a learning preview (`profiles.preview`) from `sessions` under `hyper`: one run fits every profile (R33, R37); saves nothing (C62a). */
  | { kind: 'profiles.learn.preview'; sessions: SessionRef[]; hyper: LearnHyper }
  /** Saves the preview of fingerprint `preview` as the learned values (C62a). */
  | { kind: 'profiles.learn.save'; preview: string }
  /** Names the profile (or none) one profile role of the running session names from now on: an `association` decision on every feed of the session (C62c, C76). */
  | { kind: 'profiles.association.set'; feedId: FeedId; role: ProfileRole; profile: ProfileId | null }
  /** Corrects a stored session's association after the session: the bridge's data, never a fact of its log (C24, C62c). */
  | { kind: 'profiles.association.correct'; session: SessionRef; role: ProfileRole; profile: ProfileId | null };

/** The driver-profile uiActions (C62c), for the CLI's and the driver-profile panel's edits; answered as every uiAction (`ActionOutcome`, C73). */
export type DriverAction = Extract<UiAction, { kind: `drivers.${string}` }>;

/** The profile uiActions (C62a, C62c), the profile store's; answered as every uiAction (`ActionOutcome`, C73). */
export type ProfileAction = Extract<UiAction, { kind: `profiles.${string}` }>;
