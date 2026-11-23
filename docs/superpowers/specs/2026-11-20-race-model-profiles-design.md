# The race model on profiles (design, 2026-11-20; revision 2, 2026-11-22; revision 3, 2026-11-23)

Status: **revision 2, approved by the user on 2026-11-22.** It describes the **end state**; the order of building is left to the plans ("Left to the builder"). It supersedes the AI-profile design (`2026-11-19-ai-profile-design.md`) and its plan (shelved in `docs/history/plans/2026-11-19-ai-profile.md`). Under C0 the contract changes it needs ("The contract change") are approved and committed before any code.

**Revision 3 (2026-11-23, decisions R15–R21, `2026-11-22-race-model-review-decisions.md` §3.18; approved by the user 2026-11-23):** drift dropped (values change by relearning; old sessions weighted by age with one half-life for AI and one for human frames); two levels only (the field's, and each driver role's relative to the field; heavy-tailed session effects; no car level, no level zero points); uncertainty along the chain (no multiple imputation); dry and wet laps by the game's weather and the AI's tyre choice; the human start association by naming; the start snapshot reads no stored session (C61 back to nothing at bridge start). Sections changed: glossary, §2, §3, §6, §7, §8, §9, §10, §12, §14, the contract-change list. **Revision 3 review** (`2026-11-23-race-model-design-revision-3-review.md`, DR1–DR9, DT1–DT5) applied as decisions R22–R34 (review-decisions §3.19). **Review of Plan 2 revision 7** (2026-11-23): decisions R44–R47 (review-decisions §3.20): §8 observations subtract every learned value, levels from push sessions, the full-prediction field reference; §10 the term's start spread, basis laps by seat and profile.

Revision 2 applies the review of revision 1 (commit `0a6f3fad`) and every decision since: `2026-11-22-race-model-review-decisions.md` (findings §2, decisions R1–R3 §3, the change list §4) and the spike (`docs/research/26-race-model-spike.md`). **Every formula and structure is in the companion `2026-11-22-race-model-math.md`**; this document states the design and cites the math by section (math §n).

Research behind it: `docs/research/23-race-model-inventory.md` (+ 23a–c: every number of today's model), `24-grey-box-literature.md` (the methods), `25-ai-drivers-ratings-difficulty.md` (AI drivers, ratings, difficulty), `26-race-model-spike.md` (pit loss, between-session spread, units, difficulty slope, levels).

## Intent

The race model is pitwall's core: the strategy, the forecasts and the planning round stand on it. Today its numbers are scattered: about 300 distinct numbers in unit config, constants and track files, about 110 of them facts about the world (a driver, a car, a tyre, a track) and the rest measuring knobs. Many world facts are guesses or real-F1 values that are wrong for the game (track-file pit losses 9–26 % off the game, research 26 §1; soft slower than medium at 10 of 17 tracks; a lap-1 safety-car chance of 0.21 at every track). About 23 places treat AI and human cars differently in code. Learning is a set of hard switches (one green lap replaces the weekend pace; the measured wear replaces the prior after 3 laps; a pit-loss prior always worth two stops).

The user wants one model where every world fact has a home, is visible, can be learned from data and edited, carries how sure it is, and is used the same way for every car.

## Goals

1. **No hidden constants.** Every number that describes the world is an entry of a profile, with a declared default and its source, visible and editable in the garage panel, learnable from stored sessions. Measuring knobs stay config (C47).
2. **Fair.** No code path treats an AI and a human car differently at run time; they differ only by the profiles their roles name and the inputs the game gives (the AI difficulty acts on AI-driven frames because the game applies it there). Learning runs the same estimators on both and orders them by frame kind, AI-driven frames first, humans with the AI values fixed (the cut, §9): human data is the likelier to be wrong.
3. **Clean code.** One profile mechanism (instead of today's calibration sets, driver profiles and the track file's run role), one association, **one estimator per value**, each from the measurement that isolates it, used for learning, the basis and live, and **one owning unit per estimator**, the one owner of its refined values.
4. **Better accuracy.** Measured against the Texas race of 2026-11-18 (§16), with honest spreads (§13).

## Non-goals

- **Checking the measuring knobs.** About 190 knobs stay config and are not reviewed here (research 23 §4).
- **Corner coaching.** The per-mini-sector references built here are its foundation; the coaching is later.
- **Setup advice.** Setups enter later as inputs (the game's CarSetups).
- **Automatic learning.** Profiles never learn on their own.
- **Temperature as a condition** (research 21: no measurable effect on wear).

## Anti-goals

- A value that changes behind the user's back.
- Tuning to one race, or to the recordings we have: a change that improves Texas but worsens other stored races is a failure, and the condition list is not extended because held-out scores improve (decision R1-Q2).
- A profile entry added to one profile by hand. Entries exist for every profile of a type, or not at all.
- A second profile for the same thing (a copy), for a condition ("Asymetrisch wet") or anything else: one profile per thing (R5).
- A replay that behaves differently because a profile was edited later, or that breaks because entries were added or removed.
- An old number read with a new meaning.
- A unit that blends a profile value with live data on its own.

## Constraints

- **The contract (C0).** Everything here follows `docs/architecture.md` once it is changed as listed below. Clauses most touched: C39 (the view), C43 (one owner per judgement), C47 (config), C51 (jobs), C54/C55 (topics), C59 (sidecars), C62–C62d (basis, calibration, track files, driver profiles, planning), C75/C76 (decisions), C1a (feeds), C2 (purity), C17 (car driver), C26 (membership), C31 (accumulators), C38 (determinism), C61 (rebuilds), C78 (ownership), C84 (tests).
- **Purity (C2).** Learning and live refinement are pure functions over stored projections, profiles and config; the bridge runs them.
- **Projections only (C28, C34).** Learning reads stored sessions through storage's read API, the projection; never the log (research 26 §0: reading the log counts facts a flashback undid).
- **The game's data only (C77).** Pitwall reads; it never sends.
- **Realism (C8).** Rivals' hidden values stay hidden; a missing input is treated the same way for every car.
- **Determinism (C38).** The same recording with its sidecars gives the same result with the same code.

## The approaches considered

| Decision | Chosen | Rejected, and why |
|---|---|---|
| Where numbers live | profiles of **four** types: track, car, tyre, driver (math §1.1) | the car folded into the driver (revision 1): a team swap needs a profile copy and an upgrade makes both drivers faster; constants per unit: hidden and unlearnable |
| Separating car and driver | the game's **driver ratings** as entries of AI driver profiles, the parent of their pace; the car takes what both AI teammates share (math §5) | AI profiles per team (AI teammates differ by up to 0.7 s, research 25); "movers" between teams (too rare in a season) |
| AI profiles | **per AI driver**, keyed by the game's driver id (R1-Q1) | per team |
| Human pace | an offset against the same car's reference, parent the default human (math §5.2) | an absolute human value (mixes car and driver) |
| Profile mechanism | calibration's mechanism (C62a: sources, snapshots by fingerprint, decisions, panel) generalised to every profile type; learned values move to their own user-data files | a new mechanism from scratch; keeping three stores; calibration's recompute-on-mismatch for learned values (they must never change behind the user's back) |
| Which profile a session uses | profile roles with an association per session, defaulted, switched by decisions; **null = unassigned** | seat links; the default human as "unassigned" (two ways to say "no person") |
| Copies | **none: one profile per thing** (R5); seasons and patches by relearning; a value learned under another game version is flagged stale (R15) | copies per profile (the car zero point `Σ C_c = 0` undefined with two profiles of one team; the start association blind to them); copies as whole sets (machinery without a present need) |
| Conditions | a **closed list** (wetness, neutralisation, session kind, race-distance setting, AI difficulty, equal car performance; math §14; R2-Q2) | copies per condition (mid-race association decisions, hand-sorted learning); conditions "added when held-out scores improve" (overfits our few recordings) |
| Zero point | `Σ C_c = 0` over **all** teams, AI drivers at `r_ref`, difficulty 90, base state (math §6) | the session's AI field average (moves with the cars present; revision 1) |
| Session effect | three **levels**: track `T`, weekend `W`, session `E`, with learned τ_W, τ_S (math §3; R2-Q4, R3-Q2) | one session effect (practice would be just another session of the track) |
| Combining | **one estimator per value**, each from the measurement that isolates it, earlier values fixed (a cut); a block only where nothing isolates (the cars; γ with evolution) (math §8); spreads predictive | fixed blends (`k = 2` stops; 3 laps/5 %; 8 laps; the first green lap); blocks that solve many values jointly (review 2026-11-22): values trade against each other and the formulas collapse into one another (user) |
| Learning | manual with preview; **a one-pass chain of independent estimators**, AI frames first, humans with the AI values fixed; the joint solve as an offline check (math §9.4) | automatic; one joint solve of the AI stage (revision 2 as first written: values not independent); iterating one-profile fits "until stable" (Gauss–Seidel stalls where values are near-collinear) |
| Where learning runs | a **bridge worker**, off the frame thread, like the rebuild service | a C51 job (a job is an analysis's work bound to a topic) |
| Units of pace offsets | **% of lap** (R3-Q1) | ms (the spike cannot tell them apart on the stored tracks, research 26 §3; across the calendar % follows the lap length, and the difficulty effect acts in %) |
| Mistakes | one detector for every car; big = classified event or > 5 s, small = a one-sided imperfection | two detectors; a symmetric σ for everything |

## Glossary (new or changed terms)

> **Renamed** (contract change 3, 2026-11-22): the default human is now **driver defaults**, the root of the driver profiles: parent of every person and of the AI driver population; it holds what every driver shares (pooled, such as stop time) and the human population's values. Where this document says "default human", read driver defaults.


| Term | Meaning |
|---|---|
| **profile** | One named, stored set of entries about one thing: a track, a car (team), an actual compound, or a driver (an AI driver, a person, or the default human). It has an id, a profile type, entries and exclusions (no drift, R15). |
| **profile type** | `track`, `car`, `tyre` or `driver`. Every profile has exactly one. Field name in code: `profileType`. |
| **default profile** | The profile pitwall creates for a thing that has none: one per track, per team (car), per actual compound, per AI driver (by the game's driver id), and one default human profile. Since there are no copies (R5), it is that thing's only profile; a person's profile is created by the user, fresh from declared defaults. |
| **entry** | One named constant of the model, declared for every profile of a type by the unit that owns its **estimator** (§8): key, unit of measure, range, declared default with source and spread, the isolating measurement, the values it reads as fixed, and its **parent** (§6). A key never changes meaning or unit; a changed meaning is a new key. |
| **block** | Entries no measurement can isolate from each other, estimated together by one estimator, with the reason stated: today the cars (`Σ C_c = 0`), a track's fuel effect with its evolution, and the levels (`T`, τ_W, `δ_diff`). Every other entry has its own estimator. |
| **declared default** | The value and spread a unit declares for an entry, with its source; per thing from committed reference data where it exists (a track file, a ratings file). Shown amber. |
| **rating entries** | `rating.pace`, `rating.awareness`, `rating.racecraft`, `rating.experience` of an AI driver profile: game-stated declared defaults from the ratings file of the game version, never learned, overridable; `unknown` for humans (C3). |
| **parent** | The value an entry's value is pulled toward by its spread τ: `x = parent + δ, δ ~ 0 ± τ` (math §4). The parent tree lives in learning and in the garage panel only. |
| **profile value** | An entry's value in one profile, as stored (math §9.2): value, total spread (labelled parameter or predictive), own spread and sensitivities to the values it read (§8, §12), effective sample size or degrees of freedom, its block where it has one (with the covariance), provenance. Resolved override → learned → declared default, value and spread independently. |
| **age weight** | A session's weight factor in learning, 0.5^(age / half-life), age in days to the newest session of the whole learn; one half-life for AI frames, one for human frames, hyperparameters of the learning pipeline (R16). Replaces drift (R15). |
| **session effect** | What every car shares in a session beyond the track's base pace: `W + E` (math §3). |
| **round** | The sessions one race weekend is made of, as the user names them: the race and its confirmed basis (practice, qualifying), the qualifying and its basis, whatever their game weekend ids (R12). A session nobody names is a round of one. Wherever this design says weekend, it means the round. |
| **level** | One layer of variation between sessions, never stored itself, only its spread. Every quantity that predicts a new session has at most two (R17, R30): the **field's** (on its track or field entry; `W`, `E` of `T` for pace) and each **driver role's** relative to the field (on its driver entry), each with a round and a session spread (math §3.2). |
| **condition** | One of the closed list of inputs that change how entries act: wetness, neutralisation, session kind, race-distance setting, AI difficulty, equal car performance (math §14). |
| **estimator** | A value's one way to turn data into value ± spread, from the measurement that isolates it, with earlier values fixed: `measure`, `combine`, `subtract`, `discount`, `estimate`, `fromValue` over a mergeable statistic (math §8.1). |
| **refined value** | An entry's value for a role during a run: profile value ⊕ basis ⊕ this session, ± predictive spread; computed only by the unit that owns the entry's estimator (§10). |
| **profile role** | A part of a session one profile describes, with the type it accepts: the session's track (`track`); each car slot's car (`car`); each actual compound of the session (`tyre`); each car slot's AI-driven frames (`driver`); each car slot's human-driven frames (`driver`). |
| **association** | Per session: which profile (or **null**) each profile role names, read at a frame. Null on a human role = **unassigned**: the role reads the default human profile's values. |
| **start association** | The association the bridge builds once a session's roles are known (§3). |
| **association decision** | A recorded decision naming one profile role and a profile (or null), from the frame it is committed at, on every feed of the session. |
| **correction** | A change to a finished session's association, stored as bridge data, never in the session's log. |
| **final association** | A finished session's association per role: its correction, else its newest association decision, else its start association. Learning and the next start association read it. |
| **run snapshot** | Every profile a run uses, resolved, plus the start association, as the bridge hands them to the run; named by its fingerprint; kept in one sidecar per recording, to which later snapshots of the same session are added (§14). |
| **learning** | A manual action: the user picks the sessions (and, per profile, sessions it excludes); one run fits every profile; a preview of every profile, then one save for the run (R33, R37). |
| **zero point** | The reference against which constants that add into one measured number are split between owners (§6). |
| **measuring knob** | A config value that tunes how pitwall measures or simulates; not a fact about the world. Stays C47 config. |

## The design

### 1. The model uses profiles; it does not have to be a sum

A profile holds named constants; each unit decides how it uses them: lap time combines contributions, a pass chance runs through a logistic curve, a hazard is a rate. Fixed: every world fact a model uses is an entry of a profile type; the model reads it as the refined value for the role it concerns (§10); no model holds a world fact as a constant.

**The lap formula** (math §2.1) for a lap of car `c` driven by `d` in session `s`, with the pace offsets in **% of lap** (R3-Q1) scaling the track's base lap:

```
t = T_track · (1 + W + E + evo + C_c + (p_d + u_d,s) + δ_diff·(D_s − 90)[AI frames] + m_d·[race] + offset_k)
  + loss_k · wear% + warm_k(set age) + (slope_k + κ_d) · w + γ · fuel kg
  + neutralised lap time + damage term + interaction + imperfection ε_d ≥ 0 + big events
```

Offsets that scale with the lap (the levels `W` and `E`, evolution, car, driver, difficulty, race mode, a compound's fresh offset) are fractions of the track's base lap `T` (ms); the game's `lapDeltaTime` (ms) enters as a measured offset divided by `T`; terms that do not (wear loss per %, wetness in ms of the slick's scale, fuel per kg, pit loss, stationary time) stay in ms. Wear rates and hazards are written in logs (math §2.2, §2.6).

**Inputs are never profile data:** the session's state (fuel, tyre age, wear, wetness, session kind, lap of the race, laps since a stop, traffic) and the game's own statements:

| Game input | Field | Use |
|---|---|---|
| expected wear | TyreSets `usableLife` (70 / usableLife is the game's rate; includes track, compound and race distance) | the wear prior; corrections are learned against it |
| fresh-set pace offsets | TyreSets `lapDeltaTime` | compound offsets within a track (stage 1) |
| fuel | CarStatus `fuelInTank`, `fuelRemainingLaps`; the setup's fuel load where sent | fuel use and start fuel |
| pit lane and stationary time | LapData `pitLaneTimeInLaneInMS`, `pitStopTimerInMS` | lane loss per track and condition; stop time |
| damage | CarDamage percentages | the damage term |
| weather | Session forecast samples, track and air temperature | wetness paths |
| lobby settings | Session: AI difficulty, equal car performance, damage, surface type, tyre-temperature simulation | conditions (§4) and guards |
| game version | the UDP header | which ratings file applies; a value learned under another version is flagged stale |

**One wear measure:** the model uses the game's own wear figure, the **mean of the four corners** (research 23a). In that measure the AI field wears **0.56–0.69 ×** the game's rate (research 26 §2, median about 0.64); research 22's 0.86 is the worst corner. The tyre entry's declared default is restated in the mean measure (R3-Q4); a display that needs the worst corner reads it as a value, never as the model's rate.

### 2. Profiles

- **Four types** (math §1.1): track, car (per team id), tyre (per **actual** compound C0–C6, inter, wet; soft, medium and hard are labels the game maps per track), driver (per AI driver by the game's driver id, per person, and the default human). **Each type has a population profile** (the default human is the human population's): the parent of its type's entries and the home of what they share, such as τ_S and τ_W (track population) or the rating and difficulty slopes (AI driver population); it fills no role and every run reads it (contract change 2, 2026-11-22).
- **One profile per thing** (decision R5, 2026-11-22). Every track, car (team), actual compound and AI driver has exactly one profile, created by pitwall; the user creates a profile per person, fresh from declared defaults. **No copies:** a second profile of one thing leaves the car zero point undefined (which Red Bull counts in `Σ C_c = 0`?) and the start association blind to it (every session would need a decision). A new season or game patch is relearned; a value learned under another game version is flagged stale, and the user leaves old-version sessions out by hand (R15, R22); lobbies with other car settings through the equal-car-performance guard. If copies are ever needed, they come as whole sets (all ten cars, all compounds) with the start association taken from the previous session, a design change.
- **Entries** are declared by the unit that owns their estimator, per profile type for every profile of that type, by key (`<unit>.<name>[.<qualifier>]`), with unit of measure, range, declared default, spread, source, isolating measurement, reads and parent. A new entry is added for every profile of a type at once.
- **What a stored value holds** (math §9.2): value, spread (parameter or predictive), its own spread given the values it read and its sensitivity to each of them (for the chained draws, §12), n_eff or df, covariance group and covariance, provenance (the sessions, the fingerprints of the values it was learned against, the zero-point reference `against: carSum0@90, r_ref`, the data window, the game version, the estimator version, the date). Override, learned value and declared default resolve independently for value and spread.
- **Ratings** (math §5.1): a committed ratings file per game version (EA's published table; the 2025-season table of 2026-05-20 for the recordings so far), updated by hand; an unknown game version uses the newest file, shown amber (R2-Q6). **An AI driver missing from the file** (a new or replacement driver) gets the AI population's mean as its parent (as if rated `r_ref`), with a wider τ (τ_u plus the spread of the ratings times the slope), and its `rating.*` entries `unknown`.
- **Storage.** Profiles and their learned values are **user data** under `PITWALL_DATA_DIR/` in their own files; per-session learning statistics are a cache (the drivers' per-session sample cache, `profiles.sqlite`, generalised), rebuilt freely. The track file (C62b) and the ratings files stay committed reference data that supply declared defaults.

### 3. Profile roles and the association

| Role | Type | Start association |
|---|---|---|
| the session's track | `track` | the track's default profile |
| each car slot's car | `car` | the slot's team's car profile |
| each actual compound of the session | `tyre` | the compound's default profile |
| each car slot's AI-driven frames | `driver` | the AI driver profile of the game's driver id in that slot |
| each car slot's human-driven frames | `driver` | the person the **newest earlier association decision or correction for that seat (team and race number)** named; else **null** (bridge data, no stored log read; an empty restart in between does not reset it; R20). The bridge's decisions-sidecar entry of an association decision records the seat and the time it was committed, and a correction file records them too, so "newest" is the naming made last; the decision fact itself is unchanged (R27, DT5) |

- Earlier means started before this one. The car, compound, track and AI roles need no history: they have one profile each (R5).
- **Null means unassigned:** the role reads the default human profile's values; the top bar shows `unassigned n` for the running sessions' null human roles.
- Which of a slot's two driver roles applies at a frame is the car-driver sub-machine's (C17). **One engine reader helper** resolves it (`driverRoleAt(car, frame)`, `profileFor(role)`); no unit repeats the lookup. A human-to-AI handover never mixes laps: the projection's membership through the car-driver spans (C26) gives every lap its role.
- Any driver profile can be put on either kind of frames; the code has no path for it, only the data is wrong.
- An association decision is committed on every feed of the session; a feed that joins later gets the newest decision per role. Corrections and the final association are as in the glossary. Today's seat links migrate once into corrections of the stored sessions.

### 4. Conditions: the closed list

Conditions are a closed list, like the signal list (C12); a new one is a design change with a reason, never something the data proposes (R2-Q2; math §14):

| Condition | Enters | Values it drives |
|---|---|---|
| wetness `w` | lap time, wear | tyre `wet.slope`, `wear.dryingPerS`; driver κ |
| neutralisation (green, VSC, SC) | pit loss, lap time, wear, burn | track lane loss per condition, neutralised lap time; tyre neutralised wear; SC/VSC burn |
| session kind (practice, qualifying, race) | lap time | driver race mode; the rating slope per kind (§5); which session kinds teach which entries |
| race-distance setting | wear; loss per % only if the item 23 spike shows it (R50) | wear: none of its own, inside the game's `usableLife`; every other entry pooled across distances until a check's per-distance slice shows a difference (R50) |
| AI difficulty | lap time on AI frames | the global slope + per-AI-driver deviation (§5) |
| equal car performance (lobby setting) | lap time | such sessions teach **driver values only**: excluded from car values, `T` and the levels, since the equalised car need not be the average car and its offset would land in `W` and `E`; within a session that offset cancels, so driver values stay clean (R8; none of the 252 stored sessions uses it) |

A stop's neutralisation is judged by its in-lap and out-lap, not only by the flag at the stop: a stop whose in- or out-lap has ≥ 2 s under SC or VSC is not green (R3-Q4; research 26 §0 found 17 such stops counted green today, with losses of 30–69 s). Fuel, tyre age, wear % and damage are state, not conditions.

### 5. Drivers, cars and ratings

One formula for every driver (math §5.2); only the parent of the driver's pace differs:

```
AI driver d in car c:  p_d = β_kind · (rating.pace_d − r_ref) + δ_d,     δ_d ~ 0 ± τ_u      (β_kind: the session kind's rating slope)
human h in car c:      p_h = p_defaultHuman + δ_h,                 δ_h ~ 0 ± τ_human
```

- **The rating slope, one per session kind** (decision R9, 2026-11-22): `pace.ratingSlope.practice`, `pace.ratingSlope.qualifying`, `pace.ratingSlope.race` (global, % of lap per pace-rating point). Each is the pace difference per rating point in sessions of its kind, net of whatever the model already explains there (in races: net of the modelled interaction; until the interaction model exists the race slope still carries dirty air, and relearning removes it without the meaning changing). Each is measured on its own: AI teammates in one car, only in sessions of its kind. The three share a parent (one family value, a learned spread between kinds), so a kind with thin data (practice: programmes make its gaps noisy) stays near the others. A lap uses its own session's slope; race simulations (planning from qualifying included) use the race slope. The driver's own deviation `δ_d` is shared by every kind; race mode `m_d` holds only what the race slope leaves. Humans have no rating: no slope applies to them. Measured: qualifying about 25 ms per point (≈ 0.026 %, r 0.62), race about 36 ms (≈ 0.036 %, r 0.77, dirty air not yet modelled), practice not measured (research 25, 26 §6).
- **The car** `C_c` takes what both AI teammates share beyond their ratings; `Σ_c C_c = 0` over all teams. A human's pace is measured against the same car: cleanest with an AI teammate. A team change just works: `C_c` changes, `p_h` does not.
- **Accepted assumption:** the rating effect is linear and the same in every car; a team whose two AI drivers both miss their ratings the same way counts it as car pace.
- **AI difficulty:** one **global** slope `δ_diff` with a per-AI-driver deviation pulled hard toward it (R2-Q5; kept in R8, stated honestly: it shows only as a trend of the driver's weekend levels across weekends at several difficulties, and until then rests on its penalty). Its size, measured: **about −0.08 % of lap per point** (−0.8 % per 10 points; Suzuka 2026-11-06, difficulty 65 and 90 run 47 minutes apart, research 26 §4); the declared default with a spread of about ±0.02 % per point, learned in the AI stage. It is estimated in the **levels block** with `T` and τ_W (§8): one track's field level at different difficulties, weekend against weekend, with τ_S fixed, and human laps across lobbies as further data (the same person and car against itself; no human value is learned there). Without it the weekend level absorbs the lobby's difficulty (research 26 §5).
- **Other driver entries** (math §5.3): wear factor and burn factor relative to the AI field (1×); noise, mistakes, racecraft, race mode and stop time absolute per driver. **Stop time is an entry of every driver, pooled** (R3-Q3, fairness): the data show no AI driver effect (stationary 3.32 s ± 9 ms between races, research 26 §2), so AI drivers' values sit at the population value through pooling; a person's own data can move theirs. **Superseded (R14, user 2026-11-22):** humans stop in 2.5 s in 99 % of stops, AI drivers in 3.3 s, so stop time stays an entry of every driver, learned per profile, with each kind's own population as parent (AI driver population, driver defaults); one pooled population would start every person 0.8 s slow.
- **Later, same pattern:** awareness as the parent of an AI driver's incident rate, racecraft of its racecraft entry (math §5.5).

### 6. Zero points, parents and levels

- **Zero points** (math §6.1): only constants of different owners that add into one measured number need one. Lap time: `Σ_c C_c = 0` over all teams (never the cars present in one session), AI drivers at `r_ref`, difficulty 90, base state (0 kg, new tyre, dry); compound C3 = 0; the slick's wet slope = 1; wear beyond the game's rate: the AI field = 1×; pass chance: the AI field's racecraft = 0; SC and VSC hazard: the track only. Defined in one place used by all fitting; every value records its reference.
- **Constraints make blocks** (math §6.2): values tied by one constraint are estimated together: all car profiles are the car block (`Σ C_c = 0`), so no run moves the zero point.
- **Parents** (math §4; contract change 4: declared by each value's estimator, checked by C86): every coefficient is its parent plus a deviation with spread τ; the parent tree (math §4.2) covers slick families, track corrections per compound, AI pace from the rating, humans from the default human, drivers' wear factors and wet values from their population, per-driver difficulty deviations from the global slope, each τ from the τ of its kind. Extreme things are capped against over-shrinking (limited translation, about 0.8).
- **Three levels of the session effect** (math §3; R2-Q4, R3-Q2): `S = T_track + W_weekend + E_session (+ evo)`. Stored: `T`, τ_W, τ_S (global, shared by all tracks). Measured on the stored weekends after the difficulty term: τ_W about 0.21 % [0.06, 0.50], τ_S about 0.44 % [0.29, 0.66] (research 26 §5); τ_W is learned, so a small one makes `W` ≈ 0 by itself. The three layers of live refinement are these levels (§10).
- **Two levels, the field's and each driver role's** (R17, revision 3; replaces revision 2's per-value car and driver levels with zero points). The field's levels `W` and `E` are the round and session levels of `T`. Each driver role (the driver in its car) has its own round and session level relative to the field, `u_d,w ~ 0 ± τ_d,W`, `u_d,s ~ 0 ± τ_d,S`, per kind of value (pace; wear per compound, relative to the field's wear level). No separate car level, no split between car and driver, no level zero points: a day's swing of one driver role is that role's (a teammate's slow car day does not move the other car's forecast; its own laps show it). Each level's τ is learned by its value's own estimator (§8), heavy-tailed: in learning a session effect is Student-t, so a bad day mostly widens the spread and barely moves the value (user, R17).
  - **What carries from practice and qualifying into the race** (third outside review, 2026-11-22; research 26 §7): for the whole field almost nothing (with the measured τ_W 0.21 % and τ_S 0.44 %, practice at +600 ms shifts the race prior by about +110 ms and narrows it by about 2 %); for each AI driver its weekend level, τ_d,W ≈ 0.17–0.26 % of the 0.40 % per-session swing: qualifying at +0.50 % shifts that driver's race prior by about +0.13 % and narrows it from ± 0.40 to ± 0.38 %. Earlier sessions shift priors by about a third of what they showed; the race's own laps do most of the narrowing. Measured (research 26 §2–3): an AI driver role's swing about 0.40 s (of which about 0.16 s is shared with the teammate; revision 3 keeps it inside each role's level, R17), the AI field's wear factor about 6 %; stationary time 9 ms, negligible. Consequences:
  - (revision 3: no level zero points; a level is 0 ± its τ, R17)
  - each levelled value (§6, the two kinds) is estimated by the **pooled-sessions** family: per session its own estimate ± its within-session SE, then the value and its τ; its spread counts **sessions, not laps** (math §4.3);
  - live, this session's own level is the third layer (§10), starting at 0 ± its session τ (Student-t, R25);
  - the Monte Carlo draws each level per simulated race (§12), so a forecast before the session is as wide as a new session really is;
  - **old sessions weigh less** (R16): a session's weight in learning is multiplied by `0.5^(age / half-life)`, with one half-life for AI frames and one for human frames (math §9.6); a new session is predicted to `± √(SE_v² + τ_W² + τ_S²)` with the levelled value's τs (no drift, R15).
- **Spreads are predictive** where a value predicts a new session: `√(τ² + SE²)`. The spike measured why: an AI driver's race pace moves ±0.40 s between races, three times its in-race error; the AI field's wear factor ±6 %, five times (research 26 §2). τ comes from a boundary-avoiding estimator (grid posterior or Chung-penalised REML), never DerSimonian–Laird (math §4.3).

### 7. Tyres and wetness

- **Tyre entries** per actual compound (math §7.1): fresh offset against C3, wet slope, wear factor (in the mean measure, §1), drying and heat wear terms, loss per % wear, warm-up on laps 1 and 2, neutralised wear factor. The seven slicks share a parent per entry; inter and wet stand alone.
- **One formula for dry, semi-wet and wet races** (math §7.3): wetness `w` as an input on the slick's scale; slicks and inters cross at w ≈ 7 s with today's numbers; the model never picks wets below w ≈ 18 s.
- **Wet values are not learned for now** (R31): inter and wet tyre values, wet slopes, κ, wetting and drying and the drying-wear term keep their declared defaults until wet races are recorded; the rule below stays, since slick learning needs the dry laps.
- **Which laps teach which tyre values** (R19, revision 3): a lap is **dry** when the game's current weather (`m_weather`, not the forecast) has stayed below light rain all session so far and no AI-driven car is on an inter or wet tyre that lap (the AI picks tyres from the game's own track water; a wet start without rain is negligibly rare and covered by it). Slick values (pace, warm-up, wear, fuel) learn from dry laps, where `w` = 0. Inter and wet values learn only from laps where slicks and inters run together, so `w` is measured from the slicks' loss against their dry prediction (never from a filter's estimate). A human's inter lap on a dry track teaches nothing. Weather becomes a fact list, written by a recorder, so stored sessions hold it.
- **Identification limit** (math §7.4): the wet slopes rest on one race each; the crossover is identified only when two tyre classes run at the same wetness. The structure is ready; the data needs a drying race or wet start with switches on different laps, and a heavy-rain session with inters and wets together (only the user can record them).

### 8. The estimator: one per value

> **Keys** (Plan 1 F8, 2026-11-22): entry names in this document are descriptive; the binding keys (`<owner unit>.<name>[.<qualifier>]`) are listed in `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` once F8 has written it, and in Plan 1's F8 table until then.

- **The invariant: every value has exactly one estimator,** used for learning, the basis and live. No unit estimates a value outside its estimator, and no value has a second way to be computed (finding 1: today's pit loss has a median in learning and a blend live).
- **Values stay independent** (user, 2026-11-22: "otherwise we're collapsing the formulas unintentionally"). Each value is estimated **on its own, from the measurement that isolates it**: a difference that cancels every value it does not concern (two AI teammates in one car and session; a driver against the field in the same session; one track at two difficulties close in time; the game's own statement), with the values it needs fixed from earlier estimators (a cut). No joint solve lets values trade against each other (the track base against the car offsets, fuel against evolution).
- **A block of several entries only where no measurement isolates them, or where the chain check (§9) shows a leak,** and the block states why. Three remain:
  - **the cars:** `Σ C_c = 0` ties every car profile; no car value exists without the others;
  - **fuel effect γ and evolution (per track):** in a race both run with the lap number; they split into two estimators once sessions with different fuel loads on the same track state exist (practice programmes, research 24), and the identifiability check (§9) says when.
  - **the levels: `T` per track, τ_W and `δ_diff`:** the weekends' field levels differ by track, lobby difficulty and the weekend's own level at once, and difficulty changes only between weekends, so no difference isolates one of them; fitted with τ_S fixed in two steps (R51, R53): `δ_diff` and the global τ_W from one track's rounds at different difficulties (AI laps only, R54), then `T` per track with both fixed (outside review, 2026-11-22: estimated in sequence they formed two cycles).
- **Each entry declares** its estimator (or its block and why), the isolating measurement, the values it reads as fixed, its parent and its statistic family. The lap formula and the stop-loss formula stay one formula each; every estimator uses them with the other values fixed.
- **A levelled value's between-session spreads belong to its own estimator** (§6; math §3.2): the pooled-sessions family returns the value and its τ together by marginal likelihood, never as a separate step before or after the value. The field's τs (τ_S, τ_W of `T`) have their own places in the chain.
- **The interface** (math §8.1): `measure` (one session's slices for the roles the value concerns → a mergeable statistic), `combine`/`empty` (associative), `subtract` (exact on per-session statistics: leave-one-session-out), `discount` (layer boundaries), `estimate` (many sessions: per role value ± spread, n_eff/df, labelled parameter or predictive), `observe` (one session: that session's own value of each entry, with its spread and its sensitivities to the values it reads, or its counts; contract change 5), `fromValue` (a stored value as a prior). A slice is the part of a session's projection that concerns one role (the projection's membership, C26).
- **Estimators read estimators:** the values an estimator fixes are earlier estimators' refined values, declared in its `reads` (C41), without cycles. That order is the chain (§9). The earlier values' uncertainty reaches later ones along the chain (§9, R18).
- **Observations subtract every learned value** (R44): an estimator's `reads` (learned values it fixes in `estimate`) stay acyclic, the chain; its `observe` subtracts any learned value, also of a later estimator (race mode, warm-up, `δ_diff`), from the snapshot in a run and from the stage before in learning. Only session values (levels) keep the one-way order `E` → warm-up (math §3.2). `E`'s block and the driver levels learn from push sessions only; both leave out warm-up windows. In the field reference each other car's lap is its residual against its full learned prediction, AI-driven laps only in the AI stage (R46).
- **Read values enter only at `estimate`, never at `measure`** (C31; outside review, 2026-11-22). An estimator's statistic, and so its live accumulator, holds only what does not depend on any value it reads: raw in-lap, out-lap and stationary times for the lane loss; sums and cross-products of the raw lap data for a linear model (in logs for wear); raw values for robust and logistic estimators. `estimate(statistic, reads)` applies the current read values (stop time, the reference pace, `C_c` for `p_h`). So the accumulator is a pure fold over the projection that holds no other unit's output (C31.2), equals `init` over the current projection at every frame and after every rewind (C31.3), however often the values it reads are refined during the session. The same holds in learning: a relearned earlier value never invalidates the per-session statistics, only the estimate.
- **Raw-value estimators are quick units, not accumulators** (C31.1; outside review, 2026-11-22): the robust, logistic and percentile estimators (the pit stops' robust centre, the pass rate, the mistake reference) read their raw lists again at every `estimate`, so their work grows with the race; under C31 they are quick (a pure function of the view), each with a speed target per mini-sector (Left to the builder). Estimators with fixed-size statistics (sums, cross-products, counts) are the incremental ones.
- **Ownership:** each estimator belongs to one unit (a calculator in `packages/analysis`, C80), the one owner of its refined values (C43); a unit may own several estimators of one quantity (all pace estimators, all pit estimators).
- **The same estimator serves learning, the basis and live:** combine over stored sessions; combine over this weekend's sessions of `view.basis` (below); incremental in the run (an accumulator equal to the from-scratch result because `combine` is associative, C31). One generic property test over the estimator registry checks associativity, incremental = from scratch and `subtract(combine(a, b), b) = a`; a second recovers known values from simulated data, each estimator in chain order (the cut does not leak). The garage preview is each session's own estimate against the combined one (replaces today's per-entry `residual`).
- **A round is defined by its names** (decision R12, 2026-11-22): the qualifying names its practice, the race names its qualifying and practice (C62's basis choices), whatever their game weekend ids and days (the Texas round of 2026-11-17/18 spans three game weekends). A session no later session names belongs to no round; it is a round of one (its weekend level cannot be told from its session level). **Wherever this design says weekend** (`W`, the driver roles' round levels, their τs), **it means the round.**
- **A session counts once** (decisions R6, R11, R12): **learning skips the sessions of an open round** (open until its race is stored complete; a sprint and its race: open until the last race the round's names lead to), and **the basis feeds the race model only with the round's own sessions** (the race's confirmed basis, and through its qualifying the qualifying's), into `W` and the driver roles' round levels. Every session can be learned from once its round is complete, or at any time while no round names it. **One guard:** a session learned while it belonged to no round and named later by a round counts, for each value learned from it, as history and not as that round's evidence (the panel shows it); this is the only way to never count it twice without guessing in advance which sessions will be named. No value is relearned at session start; the snapshot holds the values as learned and previewed. `subtract` stays exact on per-session statistics (leave-one-session-out in learning and the preview).
- **The estimators in chain order** (first cut; the catalogue is the builder's, below). AI-driven frames first; then each again on human-driven frames with the AI values fixed (§9).

| Quantity | Estimator (profile type) | Isolating measurement | Reads as fixed |
|---|---|---|---|
| pace | fresh offset (tyre) | the game's `lapDeltaTime`, new sets | – |
| | loss per % wear (tyre) | the game's `lapDeltaTime`, fitted against new set of a compound (research 22 §6) | – |
| | **γ and evolution (track): block** | a session's laps against lap number and fuel, everything else differenced out against the field | offsets, loss per % |
| | τ_S (global) | the spread of the field's level between push sessions (practice, qualifying) of one round: one track, one difficulty, one weekend level, so `T`, `δ_diff` and `W` cancel. Data rule: driven sessions only (at least N clean laps per driver for ten drivers), one session per kind per round (the most substantial: restarts minutes apart would pull τ_S down), pairs whose difficulties differ skipped | γ, evolution |
| | rating slope per session kind: practice, qualifying, race (global; one family parent) | AI teammates' lap difference, same car, in sessions of that kind, against their rating difference | offsets, loss per %, γ |
| | **`C_c` (car): block of all cars** | each team's AI mean against the field in a **push session** (practice, qualifying; R58), minus the rating-based pace; `Σ C_c = 0` | β |
| | AI driver deviation `δ_d` (driver) | the driver against its rating-and-car prediction, in **push sessions only** (practice, qualifying; races teach race mode `m_d`, so `δ_d` never absorbs it) | β, `C_c` |
| | **`T` (track), τ_W, `δ_diff` (global): block** | the weekends' field levels with every offset fixed, by track and lobby difficulty, τ_S fixed, in two steps (R51, R53): `δ_diff` and τ_W where `T` cancels (AI laps only, R54), then `T` | all above |
| | difficulty deviation (driver) | the trend of the driver's weekend levels against lobby difficulty, across weekends at several difficulties (one weekend has one difficulty, so within a weekend it looks like `u_d,w`); until such weekends exist it stays near 0, held only by its penalty toward the global slope (R8) | `δ_diff`, `δ_d`, `u_d,w` |
| | race mode (driver) | race pace against push pace across weekends | all above |
| | warm-up laps 1, 2 (tyre) | a set's first laps against the driver's later laps on it; after a stop **only the out-lap outside the pit-exit stretch** (from the first mini-sector boundary after pit exit), which lane loss already covers; the lap model applies it there (outside review, 2026-11-22) | all above |
| | wet slope (tyre), κ (driver) | wet laps against the dry prediction: the slope from the field, κ from the driver against the field on the same laps | all above |
| | human pace `p_h` (driver) | human laps against the same car's prediction | all above |
| wear | factor (tyre) | the AI field against 70/usableLife over every track | – |
| | correction per compound (track) | the field on one track against the tyre factor | factor |
| | wear factor (driver) | the driver against the field, same session and compound | factor, correction |
| | drying, heat, neutralised (tyre) | drying laps; inter carcass heat; SC and VSC laps | the above |
| fuel | base burn (track); SC, VSC burn (track); burn factor (driver) | field burn on green laps; on neutralised laps; the driver against the field | in that order |
| pit (the pilot) | stop time (driver; parent per kind: AI population 3.3 s, driver defaults 2.5 s; R14) | the game's stationary time | – |
| | σ_stop (track, parent global) | the spread of a session's stops around their own centre | stop time |
| | lane loss per condition (track) | **the lane against the field over the same stretch** (decision R10): the stopping car's time from the last mini-sector boundary before pit entry to the first after pit exit, minus the field's median time over the same boundaries in the same lap (**scaled by the stopping car's own ratio to the field over its last green laps**, so a car far off the field is compared with its own pace; **cars that pit in that lap left out of the field**, as many do under a safety car), minus its stationary time. Lane, approach and exit only: the old set's wear, the new compound and the cold out-lap do not enter (they are tyre values the simulator adds through the lap model); the stopping car's own pace enters only over the short approach | stop time, σ_stop |
| | repair time, double-stack release gap (driver; R41) | repair stops (front-wing change); a double stack's second car's wait | stop time |
| | in-lap share (track) | the part of that stretch's loss before the timing line | lane loss |
| hazards | each rate its own (track: SC, VSC chance and durations; driver: retirements, big mistakes) | counts over exposure | – |
| interaction | pass difficulty (track); racecraft (driver) | the field's pass rate; the driver against the field | in that order |
| imperfection | small-mistake distribution (driver) | per mini-sector losses against the driver's reference | pace |
| wetness | wetting, drying (track) | wetness changes against weather | – |

- **Statistic families** (math §8.2): normal, rate, linear fit (the blocks), pooled sessions, robust centre (raw values per slice, Student-t or Huber weights, where today uses a median).
- **Fixed blends are replaced** (math §8.3). Today's pit loss `(n·median + 2·prior)/(n + 2)` is the precision-weighted formula with `k = σ²/τ_prior²` fixed at 2. Measured with today's in-lap + out-lap definition (research 26 §1): against the track file the data want k ≈ 0.1–0.5 (the file is about 3 s, 15 %, off the game; a stop ±1.5 s), and the spread formula cuts the error by about a third from the second stop on; against earlier races on the same track three Austin races cannot decide. So the track file's pit-loss defaults carry a wide declared spread (about 15 %, R3-Q4), σ_stop is its own estimator, read by the lane loss's, and the same mechanism replaces the 8-lap noise shrink, the 3-lap/5 % wear switch, the first-green-lap pace switch and the 20 pseudo-episodes of the pass curve.

### 9. Learning

- **Manual, previewed, user data** (math §9.1). In the garage panel or the CLI, the user (or an AI developer) picks the sessions (learning always fits everything, R33); learning previews old against new per value and spread, each session's own value, its distance from the result and flags; the user excludes sessions and saves. Nothing learns on its own. Within the chosen sessions, the frames the final association gives the profile's roles count.
- **The chain** (math §9.4):
  1. game-stated or directly measured: lane time per track and condition, stationary time, fuel per lap, compound offsets from `lapDeltaTime`, the ratings;
  2. **the AI stage: the estimators in chain order (§8) on AI-driven frames, one pass,** each from its isolating measurement with the earlier values fixed; penalties from the parent tree; in logs for wear and rates; no iteration, so nothing stalls on near-collinear values;
  3. **humans**, each estimator again on human-driven frames with its AI-stage values fixed (a cut model).
  The earlier values' uncertainty reaches later values **along the chain** (R18, revision 3; replaces multiple imputation): each value stores its **own spread** `σ_own` given the values it read and its **sensitivities** to them (finite differences at each read's own spread); its **total spread** is one joint covariance computed along the chain, ties such as `Σ C_c = 0` kept. The cut-respecting joint solve is the offline check (below).
- **Learning always fits everything** (R33): one run over the chosen sessions learns every profile and saves all together; the user picks the sessions (and, per profile, sessions it excludes), sees each profile's old against new values, and saves the run. Every saved value rests on the same sessions, hyperparameters and upstream values.
- **Session kinds teach components:** each entry declares which session kinds teach it; practice and qualifying teach push pace and the components of race pace (the driver deviation `δ_d` only from them); race mode comes from weekends with both; each rating slope from its own kind.
- **Identifiability check before saving** (math §9.5): the graph of drivers, cars and sessions (components, bridges), near-zero eigenvalues of the solve beyond the declared constraints, and any coefficient whose input never varied in its data window, which is reported `unknown` (C3), not saved.
- **Staleness by fingerprint** (math §9.3): a learned value is flagged stale, never dropped or recomputed, when the per-session statistics it rests on changed (by fingerprint, so a rules-version rebuild that changes nothing flags nothing), a value it read changed (its estimate is then recomputed from the unchanged statistics in the preview), its estimator version changed, or a session it rests on was excluded or its association corrected.
- **Age weighting** (R16, replaces drift, R15): a session's weight is multiplied by `0.5^(age / half-life)`, age in days to the newest session of the whole learn (R26), one half-life for AI frames and one for human frames (hyperparameters of the learning pipeline, defaults 365 and 90 days, changeable in the preview, recorded in provenance), applied to each session's own statistic before combining (`discount`, R26); track, car and tyre values unweighted. No game-version break (user, R22): a value learned under another game version is flagged stale as a hint, and the user leaves old-version sessions out by hand. Nothing is widened between learning and use; a value changes by relearning.
- **Guards:** sessions of an open weekend are skipped (§8, R6); a minimum of data per stage; sessions that disagree strongly are flagged; equal-car-performance sessions teach **driver values only** (excluded from car values, `T` and the levels, §4); values hidden by realism are skipped, never read around (C8).
- **Learning runs in a bridge worker** off the thread that applies frames (C61), like the rebuild service; it is not a C51 job. It changes no running session.
- **The chain check is offline** (decision R7, 2026-11-22; math §9.7): a joint solve that respects the cut (the AI stage on AI-driven frames only, the human stage with the AI values fixed; a joint solve over all frames would let human laps move AI values and disagree with every human value by construction) and the known-values recovery test, run in the test suite and in offline sweeps, never behind a save. A chained value that disagrees with it beyond its spread names a leak: the isolating measurement is corrected, or the values become a block with the leak as the stated reason (a design change). The joint fit is also judged by held-out predictive score stage by stage; leave-one-session-out and leave-future-out validation; offline sweeps may run on ETH Euler.

### 10. Live refinement

- **One owner per estimator** (C43): its unit outputs, per role, the refined value ± predictive spread with its own spread and sensitivities. **What is refined** (R30; math §3.2): every quantity that predicts a new session has at most the field's level and each driver role's level; in a run only the levels move (the basis moves the round levels, this session the session levels), and values change only by learning, so a session's data is counted once. Population entries are never refined. Units read only the owner's output; nobody blends privately.
- **A term's start** (R35, R45): its learned value with the whole term's spread (the sum of its kind-1 value and every kind-2 value inside it for this car and session, from the chain covariance), widened by its round and session spread.
- **Basis laps by seat and profile** (R47): a basis session's frames count for a driver role only where that session's own final association names the profile this role has now; car and field terms match by seat.
- **The live chain:** this session's AI laps refine track, tyre, car and AI driver values first (many consistent cars); human values on top.
- **As fast as correct:** per mini-sector where the data allows.
- Change within a session is modelled (evolution, wear with wetness); older laps weigh less only through the models' inputs.
- Profiles never change during a session; an edit makes a new snapshot (§14).

### 11. Mistakes and incidents

- **One detector for every car** (math §2.7): per mini-sector, the time lost against the driver's own best repeatable reference (a low percentile of state-corrected times), classified by events and situation into own mistake, contact, traffic and neutralised. A calculator in `packages/analysis` (from `shared/time-loss/`), reading what the engine already records; no engine change.
- **Big mistakes:** a classified event or a loss over 5 s (a measuring knob): a chance per lap (counts over exposure) and a size distribution per driver; lasting damage continues as the damage term.
- **Small mistakes:** lap = the best possible lap in this state + an imperfection ≥ 0 from a one-sided distribution per driver; replaces today's symmetric σ, ρ and small-mistake rate and size. Mistakes stay out of the Gaussian noise that pace and wear are fitted under.
- Retirements per driver; mechanical failures may move to the car where the game's RTMT reasons allow the split (open). A retired span that opens after the race is finished is no retirement.

### 12. The Monte Carlo

- Per simulated race the parameter vector is drawn **once, in chain order** (math §12): each value from its own spread given its reads, shifted by its stored sensitivity to the draws of the values it read; a block's values jointly from its covariance; the field's and each driver role's levels from their τ (Student-t with ν, R25), given what this session has already shown (§10); the noise scale drawn too (Student-t predictive); then the laps. Independent values keep their meaning, but their uncertainty is linked through the chain (a β drawn high moves the car values computed from it): drawing them as unrelated would overstate sums such as `T + C_c + p_d`, and per-lap draws would average the uncertainty away.
- **Only the own spread enters the draw** (outside review, 2026-11-22): the total spread already contains the earlier values' uncertainty, which the chained draw adds through the sensitivities; drawing a later value (a human's `p_h`) from its total spread would count the AI stage twice and widen sums such as `S + C_c + p_h`. The total spread is for a value used or shown on its own (the panel, a unit that reads one value).
- One seeded sub-stream per race index (C2). The strategy DP uses point values.
- Forecasts are wide while values are amber or poorly learned and narrow as learning and live data improve them.

### 13. Model quality and checking

- **Confidence per value:** its spread and provenance, shown in the garage panel.
- **`forecast-score`** (math §13) per quantity (lap time, wear, fuel, pit stop, position), per profile, per horizon, per slice (session kind, lap of the race, laps since a stop, compound, wetness, track), slicing only by what was known when the forecast was made; CRPS with skill against a reference; PIT histograms; 50 % and 90 % coverage per slice, horizon and laps-seen bucket. A slice consistently off across sessions is reported as the hint that an entry is missing; a new entry is added only by a deliberate change, for every profile of its type.
- τ is checked by leaving one session out: its 80 % interval for the held-out session's effect should contain about 80 % of them.
- The pre-race planning forecast and the whole-race spread are scored from now on.

### 14. Replay and snapshots

- At session start the bridge writes the **run snapshot**: every stored profile of the four types resolved (value, total and own spread, sensitivities, n_eff/df, covariance, source) and the start association, named by its fingerprint. **Values and spreads are frozen in the snapshot as resolved** (no widening, R15); a replay reads them from the snapshot (C38). The snapshot reads no stored session (R15, R20), so it enters once the session's slots are known, at a recorded record index that a replay repeats (contract change 5, R21). It replaces today's priors and profiles sidecars and the track file's run role for new recordings.
- **Mid-session edits** (R1-Q3 B): an edit or a new profile makes a new snapshot; the bridge adds it to the sidecar by fingerprint and commits a decision naming it (as C62a does today). A profile created mid-session is usable with its own values.
- **Decoding is generic** (key → value and spread). A key the code wants that the snapshot lacks gets the declared default, marked "not in this recording"; a key the code no longer uses is kept and ignored. Old recordings' priors and profiles sidecars decode where keys match; committed sidecars of every past format replay without error (a test).
- A replay is identical only with the code it was recorded with; with newer code it runs today's model on that race and does not break.

### 15. Between sessions

- **The learning run** (R37): a `learn` view lists every profile per type, ranked by its largest move (Δσ), filtered by new sessions, moved ≥ 0.5σ or all; a row opens the per-profile preview; one save for the run (mockup `docs/design/race-model/learning-run.html`).
- **Garage panel, fully usable with no session running:** browse every profile by type; create a person's profile; override value and spread; learn with preview, then save; see each value's parent, provenance and stale flag; correct a stored session's associations. During a session it also shows the running session's associations; a switch there is an association decision.
- **Value display:** a declared default amber (theme role through `emphasis.ts`, C68); a learned value plain, with spread and provenance on demand; an override plain with a small marker; a stale value flagged. A human's equivalent rating `r_ref + p_h / β` may be shown (computed, not stored).
- **Planning panel** as SP4.3f made it, with the profiles chosen for the race's roles (track, cars, compounds, each car's drivers).
- The CLI covers the same actions (`pitwall profiles …`).

### 16. Accuracy target

- Measured with `pitwall score` as on 2026-11-18 (`pitwall-research/live-test-2026-11-18/notes.md`), with every profile learned from the **other** stored races (Texas left out).
- **Scoring with other profiles:** a diagnostic CLI command may run a recording with given profiles in place of its run snapshot, as C47 lets one override config; it stores, publishes and writes nothing; it uses the session's final association.
- **Better on Texas** in every row and **no worse** on the other stored races, each scored leave-one-out; **calibrated**: coverage of the 50 % and 90 % intervals within a few points per slice (§13).
- **Baseline (both feeds):** AI pace bias −0.37 / −0.24 / −0.70 s at horizon 1 / 5 / 10; AI mean absolute 0.73 / 2.2 s at h1 / h10; human bias about ±0.1 s; position CRPS humans 0.13–0.25, AI 0.3–1.9 places; rejoin AI 2.1 places mean absolute; undercut AI 8.7 s mean absolute.
- The pre-race planning forecast and the whole-race spread get their first score as their baseline.

### 17. What this fixes on the way

The verified problems of research 23 and 23a–c disappear with the design, because their causes go: two wear measures mixed; compound offsets from real F1 while the game's own deltas go unread; retirement and big-event rates shrunk to near zero in a race; the lap-1 safety-car chance; a VSC never turning into an SC; the safety-car stop loss counted twice; the human stop saving (814 ms measured, 500 used); a human's tyre prior using the AI's k; the strategy DP without the safety-car factors; start fuel and start tyres; the cold-tyre penalty on the wrong lap; Baku without braking zones; the two mistake detectors. Added by the spike (research 26): stops with neutralised in- or out-laps counted as green; the track file's pit-loss defaults trusted as two stops. Each is listed with file:line in research 23 §6, 23a–c and 26; the plans make each fix testable (R1-Q6 B: they are fixed with the redesign, not before).

## The contract change (C0: contract and ADR first)

To be drafted word for word with the first plan and approved by the user (decisions record §5). It covers:

- **Glossary:** replace "driver profile", "driver association", "profile snapshot", "calibration set", "priors", "priors snapshot", "priors store", "profile store" by the terms above; add car profile, rating entries, parent, level, age weight, session effect, refined value, estimator, condition; null association = unassigned.
- **C62a and C62c merge** into one profile clause: four types; one estimator per value, from its isolating measurement, declared with its entry; blocks only where nothing isolates; value storage; manual learning with preview; learned values user data, per-session statistics a cache; staleness by fingerprint; age weighting; constraints within blocks; mid-session snapshots by fingerprint + decision; the zero point and its safeguards. The human role's start association takes the seat's newest naming (R20, contract change 7).
- **C62b:** the track files and the ratings files (one per game version) are committed reference data that supply declared defaults; the run snapshot replaces the track file's sidecar role.
- **C39:** the view's `priors` and `drivers` become `profiles`: per profile role, the run snapshot's profile at the frame (association decisions applied); the role helper.
- **C31 (no change; the design is checked against it):** live estimators are incremental units whose accumulators hold only read-independent statistics; read values enter at `estimate` (§8).
- **C32:** across runs the persistent derived data also include the per-session learning statistics (a cache, rebuilt freely); learned profile values are user data, not derived data.
- **C84:** "no test reads the priors store, the profile store …" becomes the profile files and the per-session statistics cache; a test that needs profiles passes them explicitly (declared defaults or a committed fixture).
- **C43:** each estimator's unit is the one owner of its refined values; an estimator reads others only through their output, without cycles (C41).
- **C80:** an estimator belongs to one unit; its folder declares its entries.
- **C47:** config holds measuring knobs only; world facts are entries. A diagnostic command may also run a recording with given profiles in place of its run snapshot, storing and publishing nothing.
- **C51:** learning is a bridge worker, not a job.
- **The closed condition list:** a clause parallel to C12 (where it sits in the contract: open, to be proposed with the first plan).
- **C59, C38:** one run snapshot sidecar (with its later snapshots) replaces the priors and profiles sidecars; the replay rules of §14.
- **C62d:** the planning round uses the profiles chosen for the race's roles.
- **C75, C76, C1a:** an association decision covers every profile role, on every feed of the session.
- **C54, C55:** `profiles.*` core topics replace `calibration.*` and `drivers.*`.
- **ADR 0015:** one line per changed clause with the reasons from the decisions record.

## Left to the builder (the plans)

- **The order of building and the split into sub-projects.** Dependencies: the contract change first; the profile mechanism (types, entries, values, snapshot, decoding) and the estimator interface before any unit moves onto it; roles and association before driver-specific entries; the mistake detector before the imperfection distribution; `forecast-score`'s breakdown early, so every step is measured against the accuracy target. **The first plan was a pilot on pit loss end to end** (dropped 2026-11-22 after Task 0a and the overnight experiment, R13, research 26 §7c: the lane loss ships with the tyre entries that take the stop's tyre part) (its four estimators in chain order: stop time, σ_stop, lane loss, in-lap share; their unit as the owner of refined values; snapshot; learning with preview; panel): research 26 §1 shows the clearest fixed-blend failure and measurable σ_stop and τ, and its chain of estimators across two profile types (driver, track) is the pattern every other quantity follows; it reads no lap-model value (the field's mini-sector crossings over the stretch, R10), so it needs nothing of the pace chain.
- **The exact storage layout** of profiles and the cache, within C58 and C60.
- **The estimator and entry catalogue:** the estimators in chain order (from §8's first cut) with each one's isolating measurement and reads, their owning units, and the entries with declared defaults, spreads, sources and parents, from research 23's per-quantity sections and the numbers in math §15; each world fact there becomes an entry, each knob stays config.
- **The fitting details:** the solver, the minimum-data guards, the half-life defaults (R16).
- **`r_ref`** (for example the grid's mean pace rating), recorded with every value.
- **The imperfection distribution's family** and the reference percentile, chosen on the stored races.
- **Migration** of today's calibration sets, driver profiles, seat links and old sidecars.
- **Panel layouts** (garage, top bar `unassigned n`), as mockups for the user's approval.
- **Speed targets** for a learning run (fit everything, R33), the AI-stage solve and live refinement per mini-sector, set in the first plan that builds each; also for every quick estimator (raw-value statistics, §8), which runs per mini-sector.

## Open items and data gaps

From the decisions record §6, as far as still open:

| Item | Status |
|---|---|
| driver and car effects within a weekend | first measured (research 26 §7): AI driver role τ_d,W ≈ 0.17–0.26 %, car noisy (revision 3 keeps the car's day inside the role level, R17); thin (5–6 weekends with two session kinds); separating form, driver-by-track fit and per-driver difficulty needs repeated tracks at one difficulty |
| rounds with a sprint | a sprint and the grand prix share practice and qualifying; which race closes the round and whether the sprint is its own round is left to the plan that builds rounds (R12) |
| the wet slopes and the crossover | data gap: a drying race or wet start, a heavy-rain session with inters and wets together |
| lane loss measured over the stretch (R10) | new; validate on the stored races in the pilot before relying on it (σ_stop should come out narrower than research 26's 1.1–1.9 s, which used today's in-lap + out-lap measure) |
| pit loss against same-track history | three Austin races cannot decide k (research 26 §1); more races with stops on one track |
| which ratings table each recording's game version used | the 2025-season table assumed |
| retirements: car against driver | depends on the game's RTMT reasons |
| ms against % across the calendar | decided % (R3-Q1); the stored tracks cannot test it; a short and a long track recorded would |
| limited mobility bias at single-digit movers | unmeasured (research 24) |
| where the closed condition list sits in the contract | proposed with the first plan |
