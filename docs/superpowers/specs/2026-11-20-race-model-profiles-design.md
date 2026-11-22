# The race model on profiles (design, 2026-11-20; revision 2, 2026-11-22)

Status: **revision 2, a draft for the user's explicit approval.** It describes the **end state**; the order of building is left to the plans ("Left to the builder"). It supersedes the AI-profile design (`2026-11-19-ai-profile-design.md`) and its plan (shelved in `docs/history/plans/2026-11-19-ai-profile.md`). Under C0 the contract changes it needs ("The contract change") are approved and committed before any code.

Revision 2 applies the review of revision 1 (commit `0a6f3fad`) and every decision since: `2026-11-22-race-model-review-decisions.md` (findings §2, decisions R1–R3 §3, the change list §4) and the spike (`docs/research/26-race-model-spike.md`). **Every formula and structure is in the companion `2026-11-22-race-model-math.md`**; this document states the design and cites the math by section (math §n).

Research behind it: `docs/research/23-race-model-inventory.md` (+ 23a–c: every number of today's model), `24-grey-box-literature.md` (the methods), `25-ai-drivers-ratings-difficulty.md` (AI drivers, ratings, difficulty), `26-race-model-spike.md` (pit loss, between-session spread, units, difficulty slope, levels).

## Intent

The race model is pitwall's core: the strategy, the forecasts and the planning round stand on it. Today its numbers are scattered: about 300 distinct numbers in unit config, constants and track files, about 110 of them facts about the world (a driver, a car, a tyre, a track) and the rest measuring knobs. Many world facts are guesses or real-F1 values that are wrong for the game (track-file pit losses 9–26 % off the game, research 26 §1; soft slower than medium at 10 of 17 tracks; a lap-1 safety-car chance of 0.21 at every track). About 23 places treat AI and human cars differently in code. Learning is a set of hard switches (one green lap replaces the weekend pace; the measured wear replaces the prior after 3 laps; a pit-loss prior always worth two stops).

The user wants one model where every world fact has a home, is visible, can be learned from data and edited, carries how sure it is, and is used the same way for every car.

## Goals

1. **No hidden constants.** Every number that describes the world is an entry of a profile, with a declared default and its source, visible and editable in the garage panel, learnable from stored sessions. Measuring knobs stay config (C47).
2. **Fair.** No code path treats AI and human cars differently. They differ only by the profiles their roles name and the inputs the game gives (the AI difficulty acts on AI-driven frames because the game applies it there).
3. **Clean code.** One profile mechanism (instead of today's calibration sets, driver profiles and the track file's run role), one association, **one estimator per block** of entries used for learning, the basis and live, and **one owning unit per block**, the one owner of its refined values.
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
- A profile copy per condition ("Asymetrisch wet"): copies are only for genuinely different things.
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
| Conditions | a **closed list** (wetness, neutralisation, session kind, race-distance setting, AI difficulty; math §14; R2-Q2) | copies per condition (mid-race association decisions, hand-sorted learning); conditions "added when held-out scores improve" (overfits our few recordings) |
| Zero point | `Σ C_c = 0` over **all** teams, AI drivers at `r_ref`, difficulty 90, base state (math §6) | the session's AI field average (moves with the cars present; revision 1) |
| Session effect | three **levels**: track `T`, weekend `W`, session `E`, with learned τ_W, τ_S (math §3; R2-Q4, R3-Q2) | one session effect (practice would be just another session of the track) |
| Combining | **one estimator per block**: a set of entries estimated together, with one mergeable statistic and one solve, owned by one unit (math §8); spreads predictive | fixed blends (`k = 2` stops; 3 laps/5 %; 8 laps; the first green lap); one estimator per entry (revision 2 as first written; review 2026-11-22): it cannot express a joint solve (the AI stage; pit loss's lane loss with σ_stop and stop time) and names no owner for one (C43) |
| Learning | manual with preview; a chain whose AI stage is **one joint penalised solve**; humans by a cut model (math §9.4) | automatic; iterating one-profile fits "until stable" (Gauss–Seidel stalls where blocks are near-collinear) |
| Where learning runs | a **bridge worker**, off the frame thread, like the rebuild service | a C51 job (a job is an analysis's work bound to a topic) |
| Units of pace offsets | **% of lap** (R3-Q1) | ms (the spike cannot tell them apart on the stored tracks, research 26 §3; across the calendar % follows the lap length, and the difficulty effect acts in %) |
| Mistakes | one detector for every car; big = classified event or > 5 s, small = a one-sided imperfection | two detectors; a symmetric σ for everything |

## Glossary (new or changed terms)

| Term | Meaning |
|---|---|
| **profile** | One named, stored set of entries about one thing: a track, a car (team), an actual compound, or a driver (an AI driver, a person, or the default human). It has an id, a profile type, entries, exclusions and a drift value. |
| **profile type** | `track`, `car`, `tyre` or `driver`. Every profile has exactly one. Field name in code: `profileType`. |
| **default profile** | The profile pitwall creates for a thing that has none: one per track, per team (car), per actual compound, per AI driver (by the game's driver id), and one default human profile. Ordinary profiles otherwise. |
| **copy** | A profile made from another for a genuinely different thing: another person, a new season, another career save or lobby whose cars differ. Never for a condition. |
| **entry** | One named constant of the model, declared for every profile of a type by the unit that owns its **block** (§8): key, unit of measure, range, declared default with source and spread, block and **parent** (§6). A key never changes meaning or unit; a changed meaning is a new key. |
| **block** | A set of entries estimated together: one mergeable statistic per session, one solve, one estimator, one owning unit (a calculator). Its entries may belong to several profile types (the pit block: track and driver entries). Every entry belongs to exactly one block, with a declared role (coefficient or noise scale); a block of one entry is the default, and entries join one only for a stated reason. Every value has exactly one estimator, its block's. |
| **declared default** | The value and spread a unit declares for an entry, with its source; per thing from committed reference data where it exists (a track file, a ratings file). Shown amber. |
| **rating entries** | `rating.pace`, `rating.awareness`, `rating.racecraft`, `rating.experience` of an AI driver profile: game-stated declared defaults from the ratings file of the game version, never learned, overridable; `unknown` for humans (C3). |
| **parent** | The value an entry's value is pulled toward by its spread τ: `x = parent + δ, δ ~ 0 ± τ` (math §4). The parent tree lives in learning and in the garage panel only. |
| **profile value** | An entry's value in one profile, as stored (math §9.2): value, spread (labelled parameter or predictive), effective sample size or degrees of freedom, covariance group, provenance. Resolved override → learned → declared default, value and spread independently. |
| **drift** | A profile's one value of how far its values may move per session driven (math §9.6). Humans high, AI drivers and cars low, tracks and tyres zero; a game-version change is a break. |
| **level** | One layer of the session effect: track `T` (stored), weekend `W` and session `E` (computed, never stored), with spreads τ_W and τ_S (math §3). |
| **condition** | One of the closed list of inputs that change how entries act: wetness, neutralisation, session kind, race-distance setting, AI difficulty (math §14). |
| **estimator** | A block's one way to turn data into values ± spreads with their covariance: `measure`, `combine`, `subtract`, `discount`, `estimate`, `fromValues` over its mergeable statistic (math §8.1). |
| **refined value** | An entry's value for a role during a run: profile value ⊕ basis ⊕ this session, ± predictive spread; computed only by the unit that owns the entry's block (§10). |
| **profile role** | A part of a session one profile describes, with the type it accepts: the session's track (`track`); each car slot's car (`car`); each actual compound of the session (`tyre`); each car slot's AI-driven frames (`driver`); each car slot's human-driven frames (`driver`). |
| **association** | Per session: which profile (or **null**) each profile role names, read at a frame. Null on a human role = **unassigned**: the role reads the default human profile's values. |
| **start association** | The association the bridge builds once a session's roles are known (§3). |
| **association decision** | A recorded decision naming one profile role and a profile (or null), from the frame it is committed at, on every feed of the session. |
| **correction** | A change to a finished session's association, stored as bridge data, never in the session's log. |
| **final association** | A finished session's association per role: its correction, else its newest association decision, else its start association. Learning and the next start association read it. |
| **run snapshot** | Every profile a run uses, resolved, plus the start association, as the bridge hands them to the run; named by its fingerprint; kept in one sidecar per recording, to which later snapshots of the same session are added (§14). |
| **learning** | A manual action: one profile (with the profiles its blocks' constraints tie to it, or everything), the sessions it learns from, a preview, then save. |
| **zero point** | The reference against which constants that add into one measured number are split between owners (§6). |
| **measuring knob** | A config value that tunes how pitwall measures or simulates; not a fact about the world. Stays C47 config. |

## The design

### 1. The model uses profiles; it does not have to be a sum

A profile holds named constants; each unit decides how it uses them: lap time combines contributions, a pass chance runs through a logistic curve, a hazard is a rate. Fixed: every world fact a model uses is an entry of a profile type; the model reads it as the refined value for the role it concerns (§10); no model holds a world fact as a constant.

**The lap formula** (math §2.1) for a lap of car `c` driven by `d` in session `s`, with the pace offsets in **% of lap** (R3-Q1) scaling the track's base lap:

```
t = T_track · (1 + W + E + evo + C_c + p_d + δ_diff·(D_s − 90)[AI frames] + m_d·[race] + offset_k)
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
| lobby settings | Session: AI difficulty, equal car performance, damage, surface type, tyre-temperature simulation | conditions and guards |
| game version | the UDP header | which ratings file applies; a drift break |

**One wear measure:** the model uses the game's own wear figure, the **mean of the four corners** (research 23a). In that measure the AI field wears **0.56–0.69 ×** the game's rate (research 26 §2, median about 0.64); research 22's 0.86 is the worst corner. The tyre entry's declared default is restated in the mean measure (R3-Q4); a display that needs the worst corner reads it as a value, never as the model's rate.

### 2. Profiles

- **Four types** (math §1.1): track, car (per team id), tyre (per **actual** compound C0–C6, inter, wet; soft, medium and hard are labels the game maps per track), driver (per AI driver by the game's driver id, per person, and the default human).
- **Any number of profiles.** The user creates more as a **copy** (the default) or **fresh** from declared defaults, only for genuinely different things (glossary).
- **Entries** are declared by the unit that owns their block, per profile type for every profile of that type, by key (`<unit>.<name>[.<qualifier>]`), with unit of measure, range, declared default, spread, source, block and parent. A new entry is added for every profile of a type at once.
- **What a stored value holds** (math §9.2): value, spread (parameter or predictive), n_eff or df, covariance group and covariance, provenance (the sessions, the fingerprints of the values it was learned against, the zero-point reference `against: carSum0@90, r_ref`, the data window, the game version, the estimator version, the date). Override, learned value and declared default resolve independently for value and spread.
- **Ratings** (math §5.1): a committed ratings file per game version (EA's published table; the 2025-season table of 2026-05-20 for the recordings so far), updated by hand; an unknown game version uses the newest file, shown amber (R2-Q6).
- **Storage.** Profiles and their learned values are **user data** under `PITWALL_DATA_DIR/` in their own files; per-session learning statistics are a cache (the drivers' per-session sample cache, `profiles.sqlite`, generalised), rebuilt freely. The track file (C62b) and the ratings files stay committed reference data that supply declared defaults.

### 3. Profile roles and the association

| Role | Type | Start association |
|---|---|---|
| the session's track | `track` | the track's default profile |
| each car slot's car | `car` | the slot's team's car profile |
| each actual compound of the session | `tyre` | the compound's default profile |
| each car slot's AI-driven frames | `driver` | the AI driver profile of the game's driver id in that slot |
| each car slot's human-driven frames | `driver` | the person the previous stored session's final association names for the same seat (team and race number), if human frames drove it there; else **null** |

- The previous stored session is the newest that started before this one.
- **Null means unassigned:** the role reads the default human profile's values; the top bar shows `unassigned n` for the running sessions' null human roles.
- Which of a slot's two driver roles applies at a frame is the car-driver sub-machine's (C17). **One engine reader helper** resolves it (`driverRoleAt(car, frame)`, `profileFor(role)`); no unit repeats the lookup. **Live state is kept per role, not per slot**, so a human-to-AI handover never mixes laps.
- Any driver profile can be put on either kind of frames; the code has no path for it, only the data is wrong.
- An association decision is committed on every feed of the session; a feed that joins later gets the newest decision per role. Corrections and the final association are as in the glossary. Today's seat links migrate once into corrections of the stored sessions.

### 4. Conditions: the closed list

Conditions are a closed list, like the signal list (C12); a new one is a design change with a reason, never something the data proposes (R2-Q2; math §14):

| Condition | Enters | Values it drives |
|---|---|---|
| wetness `w` | lap time, wear | tyre `wet.slope`, `wear.dryingPerS`; driver κ |
| neutralisation (green, VSC, SC) | pit loss, lap time, wear, burn | track lane loss per condition, neutralised lap time; tyre neutralised wear; SC/VSC burn |
| session kind (practice, qualifying, race) | lap time | driver race mode; which session kinds teach which entries |
| race-distance setting | wear | none of its own: inside the game's `usableLife` |
| AI difficulty | lap time on AI frames | the global slope + per-AI-driver deviation (§5) |

A stop's neutralisation is judged by its in-lap and out-lap, not only by the flag at the stop: a stop whose in- or out-lap has ≥ 2 s under SC or VSC is not green (R3-Q4; research 26 §0 found 17 such stops counted green today, with losses of 30–69 s). Fuel, tyre age, wear % and damage are state, not conditions.

### 5. Drivers, cars and ratings

One formula for every driver (math §5.2); only the parent of the driver's pace differs:

```
AI driver d in car c:  p_d = β · (rating.pace_d − r_ref) + δ_d,     δ_d ~ 0 ± τ_u
human h in car c:      p_h = p_defaultHuman + δ_h,                 δ_h ~ 0 ± τ_human
```

- **β** (pace per rating point) is learned in the AI stage from AI teammates (same car, same session). First estimate: about 25 ms per pace point in qualifying (r 0.62), about 36 ms in races (dirty-air inflated), research 25 re-checked on the projection (research 26 §6); in the % unit about 0.026 % of lap per point.
- **The car** `C_c` takes what both AI teammates share beyond their ratings; `Σ_c C_c = 0` over all teams. A human's pace is measured against the same car: cleanest with an AI teammate. A team change just works: `C_c` changes, `p_h` does not.
- **Accepted assumption:** the rating effect is linear and the same in every car; a team whose two AI drivers both miss their ratings the same way counts it as car pace.
- **AI difficulty:** one **global** slope `δ_diff` with a per-AI-driver deviation pulled hard toward it (R2-Q5). Its size, measured: **about −0.08 % of lap per point** (−0.8 % per 10 points; Suzuka 2026-11-06, difficulty 65 and 90 run 47 minutes apart, research 26 §4); the declared default with a spread of about ±0.02 % per point, learned in the AI stage. The difficulty term enters before the session levels (§6), or the weekend level absorbs it (research 26 §5).
- **Other driver entries** (math §5.3): wear factor and burn factor relative to the AI field (1×); noise, mistakes, racecraft, race mode and stop time absolute per driver. **Stop time is an entry of every driver, pooled** (R3-Q3, fairness): the data show no AI driver effect (stationary 3.32 s ± 9 ms between races, research 26 §2), so AI drivers' values sit at the population value through pooling; a person's own data can move theirs.
- **Later, same pattern:** awareness as the parent of an AI driver's incident rate, racecraft of its racecraft entry (math §5.5).

### 6. Zero points, parents and levels

- **Zero points** (math §6.1): only constants of different owners that add into one measured number need one. Lap time: `Σ_c C_c = 0` over all teams (never the cars present in one session), AI drivers at `r_ref`, difficulty 90, base state (0 kg, new tyre, dry); compound C3 = 0; the slick's wet slope = 1; wear beyond the game's rate: the AI field = 1×; pass chance: the AI field's racecraft = 0; SC and VSC hazard: the track only. Defined in one place used by all fitting; every value records its reference.
- **Constraints live in blocks** (math §6.2): values tied by one constraint are in one block and learned together: all car profiles share the lap-time block's `Σ C_c = 0`, so a one-profile run never moves the zero point.
- **Parents** (math §4): every coefficient is its parent plus a deviation with spread τ; the parent tree (math §4.2) covers slick families, track corrections per compound, AI pace from the rating, humans from the default human, drivers' wear factors and wet values from their population, per-driver difficulty deviations from the global slope, each τ from the τ of its kind. Extreme things are capped against over-shrinking (limited translation, about 0.8).
- **Three levels of the session effect** (math §3; R2-Q4, R3-Q2): `S = T_track + W_weekend + E_session (+ evo)`. Stored: `T`, τ_W, τ_S (global, shared by all tracks). Measured on the stored weekends after the difficulty term: τ_W about 0.21 % [0.06, 0.50], τ_S about 0.44 % [0.29, 0.66] (research 26 §5); τ_W is learned, so a small one makes `W` ≈ 0 by itself. The three layers of live refinement are these levels (§10).
- **Spreads are predictive** where a value predicts a new session: `√(τ² + SE²)`. The spike measured why: an AI driver's race pace moves ±0.40 s between races, three times its in-race error; the AI field's wear factor ±6 %, five times (research 26 §2). τ comes from a boundary-avoiding estimator (grid posterior or Chung-penalised REML), never DerSimonian–Laird (math §4.3).

### 7. Tyres and wetness

- **Tyre entries** per actual compound (math §7.1): fresh offset against C3, wet slope, wear factor (in the mean measure, §1), drying and heat wear terms, loss per % wear, warm-up on laps 1 and 2, neutralised wear factor. The seven slicks share a parent per entry; inter and wet stand alone.
- **One formula for dry, semi-wet and wet races** (math §7.3): wetness `w` as an input on the slick's scale; slicks and inters cross at w ≈ 7 s with today's numbers; the model never picks wets below w ≈ 18 s.
- **Identification limit** (math §7.4): the wet slopes rest on one race each; the crossover is identified only when two tyre classes run at the same wetness. The structure is ready; the data needs a drying race or wet start with switches on different laps, and a heavy-rain session with inters and wets together (only the user can record them).

### 8. The estimator: one per block

- **The invariant: every value has exactly one estimator, its block's,** used for learning, the basis and live. No unit estimates a value outside its block, and no value has a second way to be computed (finding 1: today's pit loss has a median in learning and a blend live).
- **A block** is a set of entries estimated together: one mergeable statistic per session, one solve, owned by one unit (a calculator in `packages/analysis`, C80), which declares the block's entries and is the one owner of their refined values (C43). Every entry names its block.
- **Smallest block by default.** A block of one entry is the default. Entries join a block only for a stated reason, and the block lists its reasons: a shared measurement (a lap time involves `T`, `C_c`, `p_d` and the compound's offset at once), a constraint (`Σ C_c = 0`), or one entry weighting another (σ_stop weights the lane loss).
- **Each entry declares its role in its block,** so the structure stays declared per value: a **coefficient**, with the input it multiplies (or the slice it is the level of), its parent and its statistic family; or a **noise scale** (σ_stop, τ_W, τ_S), with what it scales. The block owns the observation model (the lap formula, the stop-loss formula) and the solve; the entries own their meaning. Value, spread, provenance, stale flag and the preview's line stay per entry.
- **The interface** (math §8.1): `measure` (one session's slices for every role the block concerns → its mergeable statistic), `combine`/`empty` (associative), `subtract` (exact leave-one-session-out, overlap removal), `discount` (drift, layer boundaries), `estimate` (per role and entry value ± spread, n_eff/df, labelled parameter or predictive, with the covariance within the block), `fromValues` (stored values as priors). A slice is the part of a session's projection that concerns one role (the projection's membership, C26).
- **Blocks read blocks:** a block may take other blocks' refined values as fixed inputs (the lap-time block reads the wear block's wear; the pit block's stop loss reads the lap-time block's reference lap), declared in its `reads` (C41), without cycles. That ordering is the chain (§9).
- **The same estimator serves learning, the basis and live:** combine over stored sessions; combine over `view.basis` minus the sessions the profile already rests on; incremental in the run (the block's accumulator equals the from-scratch result because `combine` is associative, C31). The session and weekend levels stay mergeable: each session's statistic keeps the sums its own level needs, so the levels are integrated out for any τ at `estimate` (math §8.2). One generic property test over the block registry checks associativity, incremental = from scratch and `subtract(combine(a, b), b) = a`. The garage preview is each session's own estimate against the combined one (replaces today's per-entry `residual`).
- **First cut of the blocks** (the catalogue is the builder's, below):

| Block | Entries (profile type) | Statistic | Solve |
|---|---|---|---|
| pit (the pilot) | lane loss per condition, in-lap share, σ_stop (track, parent global); stop time (driver, pooled) | each session's stops, raw | robust precision-weighted, pooled across drivers and sessions |
| lap time | `T`, evolution, γ (track); τ_W, τ_S (global); `C_c` (car); `p_d`, race mode, κ, difficulty deviation (driver); β, `δ_diff` (global); fresh offset, loss per %, warm-up, wet slope (tyre) | per session the penalised normal equations with the session's level kept separable | one penalised least-squares solve; τ by grid; AI frames first, humans with the AI values fixed (cut, §9) |
| wear | factor, drying, heat, neutralised (tyre); corrections per compound (track); wear factor (driver) | the same, in logs | the same, in logs |
| fuel | base burn, SC and VSC burn (track); burn factor (driver) | normal equations | least squares |
| hazards | SC and VSC chance and durations (track); retirements, big mistakes (driver) | counts over exposure, per entry | gamma–Poisson, one block per rate where no two share data |
| interaction | pass difficulty (track); racecraft (driver) | pass attempts and outcomes | logistic fit (nonlinear: alternating within the block) |
| imperfection | the one-sided small-mistake distribution (driver) | per mini-sector losses | the chosen family's fit |
| wetness dynamics | wetting and drying rates (track) | wetness changes against weather | least squares |

- **Statistic families** (math §8.2): normal, rate, joint linear fit, pooled sessions, robust centre (raw values per slice, Student-t or Huber weights, where today uses a median); a block uses one, a block of one entry is the simplest case.
- **Fixed blends are replaced** (math §8.3). Today's pit loss `(n·median + 2·prior)/(n + 2)` is the precision-weighted formula with `k = σ²/τ_prior²` fixed at 2. Measured (research 26 §1): against the track file the data want k ≈ 0.1–0.5 (the file is about 3 s, 15 %, off the game; a stop ±1.5 s), and the spread formula cuts the error by about a third from the second stop on; against earlier races on the same track three Austin races cannot decide. So the track file's pit-loss defaults carry a wide declared spread (about 15 %, R3-Q4), the stop noise σ_stop is an entry of the pit block, estimated with the lane loss it weights, and the same mechanism replaces the 8-lap noise shrink, the 3-lap/5 % wear switch, the first-green-lap pace switch and the 20 pseudo-episodes of the pass curve.

### 9. Learning

- **Manual, previewed, user data** (math §9.1). In the garage panel or the CLI, the user (or an AI developer) picks one profile (with the profiles a block's constraint ties to it, or "fit everything") and the sessions; learning previews old against new per value and spread, each session's own value, its distance from the result and flags; the user excludes sessions and saves. Nothing learns on its own. Within the chosen sessions, the frames the final association gives the profile's roles count.
- **The chain** (math §9.4):
  1. game-stated or directly measured: lane time per track and condition, stationary time, fuel per lap, compound offsets from `lapDeltaTime`, the ratings;
  2. **the AI stage: each block's one joint solve on AI-driven frames**, blocks in the order of their reads: the lap-time block's penalised least squares over tyre, track, car and AI driver values, β, the difficulty slope, τ_W and τ_S, evolution, γ and the wet slopes in one solve; the wear block in logs; the rate blocks as counts; penalties from the parent tree; alternating fits only inside a genuinely nonlinear block, checked against a joint solve;
  3. **humans**, each block again on human-driven frames with its AI-stage values fixed (a cut model); the AI stage's uncertainty reaches human spreads by multiple imputation (20–50 draws) or inflation.
- **One-profile learning** solves, in every block the profile has entries in, for that profile with every other held at its saved values; the preview shows how far it sits from the block's joint solution. Profiles tied by a block's constraint (all car profiles, `Σ C_c = 0`) are learned together.
- **Session kinds teach components:** each entry declares which session kinds teach it; practice and qualifying teach push pace and the components of race pace; race mode comes from weekends with both.
- **Identifiability check before saving** (math §9.5): the graph of drivers, cars and sessions (components, bridges), near-zero eigenvalues of the solve beyond the declared constraints, and any coefficient whose input never varied in its data window, which is reported `unknown` (C3), not saved.
- **Staleness by fingerprint** (math §9.3): a learned value is flagged stale, never dropped or recomputed, when the per-session statistics it rests on changed (by fingerprint, so a rules-version rebuild that changes nothing flags nothing), a value it was learned against changed, its estimator version changed, or a session it rests on was excluded or its association corrected.
- **Drift** (math §9.6): learning weights session `i` by `1 / (σ_i² + drift² · age_i)`, age in sessions driven (R1-Q4 a), a break at a game-version change; live, a profile value's spread grows by `drift² · sessions since it was learned`.
- **Guards:** a minimum of data per stage; sessions that disagree strongly are flagged; equal-car-performance sessions are excluded from driver learning; values hidden by realism are skipped, never read around (C8).
- **Learning runs in a bridge worker** off the thread that applies frames (C61), like the rebuild service; it is not a C51 job. It changes no running session.
- **Offline checks** (math §9.7): a joint fit over all stages judged by held-out predictive score stage by stage; leave-one-session-out and leave-future-out validation; offline sweeps may run on ETH Euler.

### 10. Live refinement

- **One owner per block** (C43): the block's unit outputs, per role and entry of its block, the refined value ± predictive spread (with the block's covariance): profile value (`T` …) ⊕ the basis (`W`, minus the sessions the profile already rests on) ⊕ this session (`E`, incremental). Units read only its output; nobody blends privately.
- **The live chain:** this session's AI laps refine track, tyre, car and AI driver values first (many consistent cars); human values on top.
- **As fast as correct:** per mini-sector where the data allows.
- Change within a session is modelled (evolution, wear with wetness); older laps weigh less only through drift and the models' inputs.
- Profiles never change during a session; an edit makes a new snapshot (§14).

### 11. Mistakes and incidents

- **One detector for every car** (math §2.7): per mini-sector, the time lost against the driver's own best repeatable reference (a low percentile of state-corrected times), classified by events and situation into own mistake, contact, traffic and neutralised. A calculator in `packages/analysis` (from `shared/time-loss/`), reading what the engine already records; no engine change.
- **Big mistakes:** a classified event or a loss over 5 s (a measuring knob): a chance per lap (counts over exposure) and a size distribution per driver; lasting damage continues as the damage term.
- **Small mistakes:** lap = the best possible lap in this state + an imperfection ≥ 0 from a one-sided distribution per driver; replaces today's symmetric σ, ρ and small-mistake rate and size. Mistakes stay out of the Gaussian noise that pace and wear are fitted under.
- Retirements per driver; mechanical failures may move to the car where the game's RTMT reasons allow the split (open). A retired span that opens after the race is finished is no retirement.

### 12. The Monte Carlo

- Per simulated race the parameter vector is drawn **once, jointly** (math §12): multivariate normal from each covariance group, the noise scale drawn too (Student-t predictive), then the laps. Independent marginals overstate sums such as `T + C_c + p_d` and break correlations within a fit; per-lap draws average the uncertainty away.
- One seeded sub-stream per race index (C2). The strategy DP uses point values.
- Forecasts are wide while values are amber or poorly learned and narrow as learning and live data improve them.

### 13. Model quality and checking

- **Confidence per value:** its spread and provenance, shown in the garage panel.
- **`forecast-score`** (math §13) per quantity (lap time, wear, fuel, pit stop, position), per profile, per horizon, per slice (session kind, lap of the race, laps since a stop, compound, wetness, track), slicing only by what was known when the forecast was made; CRPS with skill against a reference; PIT histograms; 50 % and 90 % coverage per slice, horizon and laps-seen bucket. A slice consistently off across sessions is reported as the hint that an entry is missing; a new entry is added only by a deliberate change, for every profile of its type.
- τ is checked by leaving one session out: its 80 % interval for the held-out session's effect should contain about 80 % of them.
- The pre-race planning forecast and the whole-race spread are scored from now on.

### 14. Replay and snapshots

- At session start the bridge writes the **run snapshot**: every stored profile of the four types resolved (value, spread, n_eff/df, covariance, source) and the start association, named by its fingerprint. It replaces today's priors and profiles sidecars and the track file's run role for new recordings.
- **Mid-session edits** (R1-Q3 B): an edit or a new profile makes a new snapshot; the bridge adds it to the sidecar by fingerprint and commits a decision naming it (as C62a does today). A profile created mid-session is usable with its own values.
- **Decoding is generic** (key → value and spread). A key the code wants that the snapshot lacks gets the declared default, marked "not in this recording"; a key the code no longer uses is kept and ignored. Old recordings' priors and profiles sidecars decode where keys match; committed sidecars of every past format replay without error (a test).
- A replay is identical only with the code it was recorded with; with newer code it runs today's model on that race and does not break.

### 15. Between sessions

- **Garage panel, fully usable with no session running:** browse every profile by type; create one (copy or fresh); override value and spread; learn with preview, then save; see each value's parent, provenance and stale flag; correct a stored session's associations. During a session it also shows the running session's associations; a switch there is an association decision.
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

- **Glossary:** replace "driver profile", "driver association", "profile snapshot", "calibration set", "priors", "priors snapshot", "priors store", "profile store" by the terms above; add car profile, rating entries, parent, drift, level, session effect, refined value, estimator, condition; null association = unassigned.
- **C62a and C62c merge** into one profile clause: four types; entries declared by the unit owning their block, with parent; blocks; value storage; manual learning with preview; learned values user data, per-session statistics a cache; staleness by fingerprint; drift; constraints within blocks; mid-session snapshots by fingerprint + decision; the zero point and its safeguards.
- **C62b:** the track files and the ratings files (one per game version) are committed reference data that supply declared defaults; the run snapshot replaces the track file's sidecar role.
- **C39:** the view's `priors` and `drivers` become `profiles`: per profile role, the run snapshot's profile at the frame (association decisions applied); the role helper.
- **C43:** each block's unit is the one owner of its entries' refined values; a block reads other blocks only through their output, without cycles (C41).
- **C80:** a block is a unit; its folder declares its entries.
- **C47:** config holds measuring knobs only; world facts are entries. A diagnostic command may also run a recording with given profiles in place of its run snapshot, storing and publishing nothing.
- **C51:** learning is a bridge worker, not a job.
- **The closed condition list:** a clause parallel to C12 (where it sits in the contract: open, to be proposed with the first plan).
- **C59, C38:** one run snapshot sidecar (with its later snapshots) replaces the priors and profiles sidecars; the replay rules of §14.
- **C62d:** the planning round uses the profiles chosen for the race's roles.
- **C75, C76, C1a:** an association decision covers every profile role, on every feed of the session.
- **C54, C55:** `profiles.*` core topics replace `calibration.*` and `drivers.*`.
- **ADR 0015:** one line per changed clause with the reasons from the decisions record.

## Left to the builder (the plans)

- **The order of building and the split into sub-projects.** Dependencies: the contract change first; the profile mechanism (types, entries, values, snapshot, decoding) and the block interface before any unit moves onto it; roles and association before driver-specific entries; the mistake detector before the imperfection distribution; `forecast-score`'s breakdown early, so every step is measured against the accuracy target. **The first plan is a pilot on the pit block end to end** (block interface, its unit as the owner of refined values, snapshot, learning with preview, panel): research 26 §1 shows it has the clearest fixed-blend failure and measurable σ_stop and τ, and it already holds several entries of two profile types, so the lap-time block reuses the same interface.
- **The exact storage layout** of profiles and the cache, within C58 and C60.
- **The block and entry catalogue:** the blocks (from §8's first cut), their owning units, and the entries each declares, with declared defaults, spreads, sources and parents, from research 23's per-quantity sections and the numbers in math §15; each world fact there becomes an entry, each knob stays config.
- **The fitting details:** the solver, the multiple-imputation count, the minimum-data guards, the drift defaults per type.
- **`r_ref`** (for example the grid's mean pace rating), recorded with every value.
- **The imperfection distribution's family** and the reference percentile, chosen on the stored races.
- **Migration** of today's calibration sets, driver profiles, seat links and old sidecars.
- **Panel layouts** (garage, top bar `unassigned n`), as mockups for the user's approval.
- **Speed targets** for learning one profile, the AI-stage solve and live refinement per mini-sector, set in the first plan that builds each.

## Open items and data gaps

From the decisions record §6, as far as still open:

| Item | Status |
|---|---|
| the wet slopes and the crossover | data gap: a drying race or wet start, a heavy-rain session with inters and wets together |
| pit loss against same-track history | three Austin races cannot decide k (research 26 §1); more races with stops on one track |
| which ratings table each recording's game version used | the 2025-season table assumed |
| retirements: car against driver | depends on the game's RTMT reasons |
| ms against % across the calendar | decided % (R3-Q1); the stored tracks cannot test it; a short and a long track recorded would |
| limited mobility bias at single-digit movers | unmeasured (research 24) |
| where the closed condition list sits in the contract | proposed with the first plan |
