// The profile references (C62a, C62c; race model Plan 2 P0, R0): the names a log fact, a basis sidecar or a UI type
// uses for profiles, entries, roles and values. A leaf of the log path (C90): `profiles.ts`, which declares the entries
// and holds the pipeline's runtime defaults, re-exports these and stays outside the rules version's walk.
import type { CarId } from './ids.ts';

/** `track:<trackId>`, `car:<teamId>`, `tyre:<actualCompound>` (game id, inter 7, wet 8), `driver:ai:<driverId>`, `driver:person:<slug>`; the population profiles (contract change 2) `track:population`, `car:population`, `tyre:population`, `driver:ai-population`, and `driver:defaults` (the root of the driver profiles: contract change 3). */
export type ProfileId = string;
/** `<unit>.<name>[.<qualifier>][#<raceLength>]`; never changes meaning or unit (R68: a per-setting value `<key>#<rl>` shares its key's meaning and unit). */
export type EntryKey = string;
/** One value of one profile (math §8.1): what sensitivities, block covariances and used-value fingerprints are keyed by. */
export type ValueRef = `${ProfileId}|${EntryKey}`;
/** Math §3.2's three-kind rule (R34); 'deferred': a wet value not learned for now (R31), it keeps its declared default. */
export type EntryKind = 1 | 2 | 3 | 'deferred';
/** The learning pipeline's hyperparameters (R16, R25): recorded with every learned value. */
export type LearnHyper = { halfLifeAiDays: number; halfLifeHumanDays: number; nu: number };
/** A part of a session one profile describes (C62c). */
export type ProfileRole =
  | { kind: 'track' } | { kind: 'car'; car: CarId } | { kind: 'tyre'; compound: number }
  | { kind: 'aiDriver'; car: CarId } | { kind: 'humanDriver'; car: CarId };
/** Which profile each role names; index = car slot; `null` human = unassigned (reads `driver:defaults`, C62c). */
export type Association = { track: ProfileId; car: (ProfileId | null)[]; tyre: Record<number, ProfileId>; aiDriver: (ProfileId | null)[]; humanDriver: (ProfileId | null)[] };
