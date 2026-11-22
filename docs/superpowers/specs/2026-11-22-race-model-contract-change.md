# Contract change: the race model on profiles (draft, 2026-11-22)

Status: **approved by the user on 2026-11-22 and applied** (`docs/architecture.md`, ADR 0015). It changes `docs/architecture.md` for the approved design `2026-11-20-race-model-profiles-design.md` (revision 2, approved 2026-11-22). Every text below is the clause's new wording, word for word. On approval, in this order (C0): the contract and ADR 0015 change as below; the existing code is adapted by the race-model migration, planned per sub-project (the pit-loss pilot, `docs/history/plans/2026-11-22-pit-loss-pilot.md`, was dropped on 2026-11-22: research 26 §7c); only then is further code written.

Clauses not listed stay as they are. C31 does not change; the design is checked against it (design §8: read values enter only at `estimate`; raw-value estimators are quick units).

## 1. The contract's status line

Append to the status paragraph:

> Until the race-model migration is done (contract change of 2026-11-22), calibration sets, the priors store, driver profiles, their stores, sidecars and topics remain in the code as the mechanism C62a and C62c replace; `docs/superpowers/specs/2026-11-22-race-model-contract-change.md` §5 lists where, and each migration plan removes its part.

## 2. Glossary

**Remove:** calibration set, priors, priors store, priors snapshot, driver profile, driver association, profile store, profile snapshot.

**Add** (Engine or Computation table, as marked):

| Term | Meaning |
|---|---|
| profile | One named, stored set of entries about one thing: a track, a car (a team), an actual compound, or a driver (an AI driver by the game's driver id, a person, or the default human). Every track, car, compound and AI driver has exactly one profile; a person has one per person. Owned by the bridge (C62a). (Computation) |
| profile type | `track`, `car`, `tyre` or `driver`. (Computation) |
| entry | One named constant of the race model, declared by a unit for every profile of a type, with its key, unit of measure, range, declared default, parent and estimator. A key never changes meaning or unit. (Computation) |
| declared default | An entry's value and spread when nothing is learned or overridden, with its source; per thing from committed reference data where it exists (a track file, a ratings file). (Computation) |
| estimator | An entry's one way to turn data into a value and its spreads, from the measurement that isolates it, with the values it reads fixed: the same for learning, the basis and live (C62a). Entries no measurement can isolate share one estimator, a **block**, with the reason stated. (Computation) |
| profile value | An entry's value in one profile: value, total spread, own spread, sensitivities to the values it read, provenance. Resolved override, else learned value, else declared default. (Computation) |
| level | A value's variation between rounds (`W`, `u_v,w`) and sessions (`E`, `u_v,s`), never stored itself; its spread (τ) is stored. (Computation) |
| round | A race and the sessions its basis names, and the sessions their bases name (C62); a session no later session names is a round of one. (Input) |
| learning | A manual action of the user: one profile (or everything), the sessions it learns from, a preview, then save (C62a). (Computation) |
| profile role | A part of a session one profile describes: the session's track, each car slot's car, each actual compound of the session, each car slot's AI-driven frames, each car slot's human-driven frames. (Computation) |
| association | Per session, which profile (or none) each profile role names, at a frame (C62c). (Computation) |
| run snapshot | Every profile resolved, with the start association, as the bridge hands them to a run, named by its fingerprint (C62a). (Computation) |
| condition | One of the closed list of inputs that change how entries act (C12a). (Engine) |
| ratings file | The committed table of the game's driver ratings for one game version (C62b). (Computation) |

**Change:** "decision": "A choice the user commits for analyses to use (a plan, a plan slot, a basis, a run snapshot, an association); recorded as a fact (C76)." "basis": add at the end: "It defines the session's round (C62)."

## 3. Clauses, new wording

**C1a** (last two sentences): "The feeds of one session whose player cars have the same team are the team's feeds: they share plan decisions (C76), basis-chosen decisions (C62) and the saved plans (C62d), and nothing else. Every feed of one session shares its association (C62c) and its snapshot-chosen decisions (C62a)."

**C12a. The condition list is closed:** wetness, neutralisation (green, VSC, SC; a stop's by its in-lap and out-lap), session kind (practice, qualifying, race), the race-distance setting, AI difficulty, equal car performance. A condition is an input that changes how entries act; it is never a profile and never a profile copy. A new condition is a contract change. `[review]`

**C32** (second sentence): "Across runs, the only persistent derived data is the per-session learning statistics (C62a), a cache rebuilt freely; learned profile values are user data, not derived data."

**C38** (first sentence): "The same recording with its sidecars (config, run snapshots, track file, decisions, basis) always gives the same log, projection and topic stream (job topics excepted); reprocessing equals the live run."

**C39** (the list): replace "`priors` (the run's priors snapshot, C62a)" and "`drivers` (the run's profile snapshot …, C62c)" by: "`profiles` (per profile role, the value of the profile the association names at the frame, from the run snapshot the projection's newest snapshot-chosen decision names, else the session-start snapshot; C62a, C62c)". Append: "Which driver role a car's frame belongs to is answered by one engine reader helper from the car-driver spans (C17, C26); no unit repeats it."

**C43** (append): "A profile entry's refined value (the profile value combined with the round's basis and this session) is computed only by the estimator of the unit that declares the entry (C62a); every other unit reads its output."

**C47** (append): "Config holds measuring knobs only; a fact about the world (a track, a car, a tyre, a driver) is a profile entry (C62a). A diagnostic command of the CLI may also run a recording with given profiles in place of its run snapshots, storing and publishing nothing."

**C51** (append): "Learning (C62a) is not a job: the bridge runs it in a worker, off the thread that applies frames."

**C54** (the core-topic list): replace "calibration sets and the priors store's entries, C62a; driver profiles and their links, C62c" by "profiles, their learned values and learning previews, C62a; associations, C62c", and "a feed's calibration choice (the set and priors snapshot its run uses, from the projection's decisions and the run's snapshots, C62a)" by "a feed's run snapshot (the one its run uses, from the projection's snapshot-chosen decisions and the run's snapshots, C62a)".

**C55** (third sentence): "The bridge's user state (C54) is published by the bridge module that owns it, and a feed's run snapshot, basis choice and effective config by the feed's pipeline, each typed by its topic file, not through a binding."

**C59** (first sentence): "Every live session writes its raw packets to a `.pwrec` file, with its effective config, its run snapshots, its track file, its decisions and its basis as sidecars."

**C62** (append): "**Rounds.** The basis defines the round: a race and the sessions its basis names, and the sessions their bases name, whatever their weekend ids; a session no later session names is a round of one. Where the race model speaks of a weekend (its weekend levels), it means the round."

**C62a. Profiles and learning.** The bridge owns the profiles in `PITWALL_DATA_DIR/profiles/`: one per track, per team (car), per actual compound and per AI driver (the game's driver id), created by the bridge; one per person and the default human, created by the user; no copies. Every entry is declared by a unit for every profile of its type, with key, unit, range, declared default (from the track file or the ratings file where they hold one, C62b), parent, the session kinds that teach it, its levels, and its estimator: the measurement that isolates it, the earlier entries it reads, and pure functions `measure` (a session's statistic, using no value it reads), `combine` (associative), `subtract` and `estimate` (applying the read values); entries no measurement can isolate share one estimator, with the reason declared. A profile value holds its value, total spread, own spread, sensitivities to the values it read, and provenance (sessions, fingerprints of the values it read, game version, estimator version); it is resolved override, else learned, else declared default. **Learning** is manual: the user picks a profile (or all) and the sessions, sees a preview, and saves; the bridge runs it in a worker off the thread that applies frames, reading stored projections (C34). Estimators run once, in the order of their reads, on AI-driven frames, then on human-driven frames with the AI values fixed. Learning skips the sessions of a round whose race is not stored complete, sessions the user excludes, equal-car-performance sessions for car and level entries, and values hidden by realism; a session counts for a profile's age only if its role had at least the configured number of clean laps. A learned value is user data: it changes only when the user learns again or overrides it, and is flagged stale, never recomputed, when what it rests on changed (by fingerprint). Per-session statistics are a cache the bridge rebuilds freely. **The run snapshot:** at session start the bridge resolves every profile, with each spread widened by its drift for the sessions since it was learned, and hands it to the run with the start association (C62c), named by its fingerprint, written to the snapshot sidecar next to the recording; it is fixed for the run. A profile edit or a learning save while a session runs makes a new snapshot, which the bridge adds to the sidecar and names by a snapshot-chosen decision on every feed of the session (C76). A replay reads the snapshots from the sidecar; a key the code declares that a snapshot lacks resolves to its declared default, and a key the code no longer declares is ignored. **In a run** each estimator combines its profile value with the round's other sessions in `view.basis` (as the round's level) and this session (as the session's level); weekend evidence comes only from the basis and history only from the profiles, so no session counts twice; a session learned before a round named it counts, for each value learned from it, as history only. A unit that reads `view.profiles` declares `decisions` in its `reads`. Profiles, learned values and learning previews are published as `profiles.*` core topics (C54). `[type, test]`

**C62b** (new wording): "**Track files and ratings files.** One track file per track id in `data/tracks/<trackId>.json` (outline, official turns, braking and DRS zones, and per-track declared defaults with their sources), and one ratings file per game version in `data/ratings/<version>.json` (the game's driver ratings), committed and produced outside pitwall. The bridge loads the session's track file at session start; it is fixed for the run and written as a sidecar, also when the session has no valid file (the sidecar then records `notApplicable`); a replay uses the sidecar, and a recording without any sidecar loads the committed file as a live session does. A track without a valid file gives `view.track` as `unknown('notApplicable')`. The declared defaults of both files reach a run only through the run snapshot (C62a); an unknown game version uses the newest ratings file, shown as such. A test validates every committed file against its type in `domain`. No module that can change the log reads a track file or a ratings file. `[type, test]`"

**C62c. Roles and the association.** A session's profile roles are its track, each car slot's car, each actual compound of the session, and each car slot's AI-driven and human-driven frames (which applies at a frame is the car-driver sub-machine's, C17). Once the session's slots are known, the bridge builds the start association: the track's, each slot's team's, each compound's and each AI driver's one profile; for each slot's human frames the person the final association names in the newest earlier session in which that seat (team and race number) had human frames, else none (unassigned: the role reads the default human profile's values). The association is shared by every feed of the session. The user changes it at any time by an association decision (C76). After a session the user may correct its association; the correction is the bridge's data, never a fact of the session's log (C24); a session's final association (its correction, else its newest association decision, else its start association) is what learning and the next start association read. `[type, test]`

**C62d** (the replay sentence): replace "its sidecars' snapshots except its profiles, the current snapshot of every driver profile, with the qualifying's association as corrected (C62c), in place of its profiles sidecar" by "the current run snapshot of every profile in place of its snapshot sidecar, with the qualifying's final association (C62c)". Append: "The race's roles use the profiles the round names for them."

**C75** (the list of exceptions): replace "a calibration edit takes effect only through a calibration-chosen decision or at the next session start (C62a); a driver-profile edit takes effect at the next session start, and a driver-association correction only on the profile store and the next session's default (C62c)" by "a profile edit or a learning save takes effect in a running session only through a snapshot-chosen decision (C62a); an association correction only on learning and the next start association (C62c)".

**C76** (replace the sentences on calibration and driver association): "Choosing a run snapshot is a decision: it names the snapshot by its fingerprint, never the values; a profile edit or learning save while a session runs commits one on every feed of the session (C62a). Choosing an association is a decision: it names a profile role and a profile or none, never profile values; it is written to the decisions sidecar of every feed of the session and handed to each of their engines with that engine's current frame; a feed that joins the session later is handed, per role, its newest association decision at its first frame with its slots known (C62c)."

**C78** (the list): add "`data/ratings/**`".

**C84** (last sentence): "No test reads the profile files, the per-session statistics cache, storage or `PITWALL_DATA_DIR`: a test that needs profiles passes them explicitly (declared defaults or a committed fixture file)."

**C86** (append to the list): "every estimator: `combine` is associative, incremental equals from scratch, `subtract` undoes `combine`; the estimators recover known values from simulated data in the order of their reads."

## 4. ADR 0015 lines

Add to `docs/decisions/0015-the-pitwall-contract.md`, Decision:

- **C62a, C62c (profiles, 2026-11-22).** The race model's world facts were scattered over unit config, constants, track files, calibration sets and driver profiles, many guessed or real-F1 values wrong for the game, with about 23 places treating AI and human cars differently and learning as hard switches (research 23). One mechanism for every fact keeps each visible, editable, learnable and used the same way for every car (user, 2026-11-20). Four types, because a car is measurable once the game's ratings separate the AI driver from it, and a team swap must not copy a driver (user, R2-Q1). One estimator per value, from the measurement that isolates it, with the values it reads fixed: a joint solve lets values trade and collapses the formulas into one another (user, R4); it stays the offline check. One profile per thing: a copy leaves the car zero point undefined and the start association blind (R5). No learning on an open round: its sessions reach its race through the basis, and a session must never count twice (user, R6, R12). Learned values are user data, never recomputed behind the user's back; per-session statistics are the only cache. Spreads are frozen in the run snapshot so a replay never recomputes them from a storage that moved on (C38).
- **C62 (rounds, 2026-11-22).** A league round spans days and lobbies (Texas 2026-11-17/18: three game weekends); the qualifying names its practice and the race names its qualifying and practice, so each round says how its sessions belong together, and a session nobody names belongs to no round (user, R12).
- **C62b (ratings files).** The game's ratings explain much of the AI teammate gaps (research 25); they are the game's statements, so they are committed reference data per game version, never learned (user, R2-Q6).
- **C12a.** Conditions as profile copies needed mid-race association decisions and hand-sorted learning; a list grown when held-out scores improve overfits the few recordings we have; a closed list, like the signals, is the cleaner middle (user, R2-Q2). Equal car performance joined it on review: a setting the game states that switches a whole entry off (2026-11-22).
- **C32, C43, C47, C51, C84, C86.** Follow from C62a: one cache, one owner of every refined value, config only for knobs, learning in a worker, tests without stores, and the estimator properties the design rests on.

## 5. Where the code does not yet follow (the migration)

| Today | Clause | Migrated by |
|---|---|---|
| pit-loss priors entries, calibration median and `(n·median + 2·prior)/(n + 2)` blend | C62a, C43 | the pit-loss pilot |
| calibration sets, priors store, priors sidecar, `calibration.*` topics, calibration-chosen decision, the calibration panel | C62a, C54, C76 | pilot (mechanism beside it), then a migration plan per remaining unit |
| other units' priors declarations (degradation, pace, wear, …) and `forecast-field` lap-model constants | C62a, C47 | later migration plans, one per quantity (design §8's chain) |
| driver profiles, profile store, profiles sidecar, driver association, seat links, `drivers.*` topics | C62a, C62c | the migration plan for roles and the association |
| `view.priors`, `view.drivers` | C39 | removed when their last reader moves to `view.profiles` |
| ratings files | C62b | the migration plan for the pace chain |
| the round (basis naming qualifying and practice) | C62 | the migration plan for the levels |
