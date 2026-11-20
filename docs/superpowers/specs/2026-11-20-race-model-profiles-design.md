# The race model on profiles (design, 2026-11-20)

Status: draft for the user's approval. It describes the **end state**; the order of building is left to the plans (see "Left to the builder"). It supersedes the AI-profile design (`2026-11-19-ai-profile-design.md`) and its plan (shelved in `docs/history/plans/2026-11-19-ai-profile.md`). The contract changes it needs are listed under "The contract change"; under C0 they are approved and committed before any code.

Research behind it: `docs/research/23-race-model-inventory.md` (every number of today's model, its equation, owner, human/AI branches, bugs, gaps) and the value checks `23a` (pace, tyres), `23b` (driver, hazards), `23c` (pit, fuel, interaction). Scripts: `~/dev/personal/pitwall-research/race-model-inventory-2026-11-20/`.

## Intent

The race model is pitwall's core: the strategy, the forecasts and the planning round stand on it. Today its numbers are scattered: about 300 distinct numbers in unit config, constants and track files, about 110 of them facts about the world (a driver, a tyre, a track) and the rest measuring knobs. Many world facts are guesses or real-F1 values that are wrong for the game (track-file pit losses off by up to 3.8 s, soft slower than medium at 10 of 17 tracks, a lap-1 safety-car chance of 0.21 at every track). About 23 places treat AI and human cars differently in code. Learning is a set of hard switches (one green lap replaces the weekend pace; the measured wear replaces the prior after 3 laps).

The user wants one model where every world fact has a home, is visible, can be learned from data and edited, carries how sure it is, and is used the same way for every car.

## Goals

1. **No hidden constants.** Every number that describes the world lives in a profile, with a declared default and its source, visible and editable in the garage panel, learnable from stored sessions. Measuring knobs stay config (C47).
2. **Fair.** No code path treats AI and human cars differently. They differ only by the profiles they are associated with and the inputs the game gives.
3. **Clean code.** One profile mechanism (instead of today's calibration sets, driver profiles and track-file sidecar), one association concept, one fitting method, one combining rule.
4. **Better accuracy.** Measured against the Texas race of 2026-11-18 (below).

## Non-goals

- **Checking the measuring knobs.** About 190 knobs (thresholds, minimum laps, sample counts, horizons) stay config and are not reviewed here; research 23 §4 notes they need their own check later.
- **Corner coaching.** The per-mini-sector driver references built here are its foundation; the coaching itself is later.
- **Setup advice.** Setups enter later as inputs (the game's CarSetups); not here.
- **Splitting the model by AI difficulty** beyond the difficulty input below.
- **Automatic learning.** Profiles never learn on their own.

## Anti-goals

- A value that changes behind the user's back.
- Tuning to one race. A change that improves Texas but worsens other stored races is a failure.
- A profile entry added to one profile by hand. Entries exist for every profile of a type, or not at all.
- A replay that behaves differently because a profile was edited later, or that breaks because entries were added or removed.
- An old number read with a new meaning.

## Constraints

- **The contract (C0).** Everything here follows `docs/architecture.md` once it is changed as listed below. Clauses most touched: C39 (the view), C47 (config), C54/C55 (topics), C59 (sidecars), C62–C62d (basis, calibration, track files, driver profiles, planning), C75/C76 (decisions), C1a (feeds), C2 (purity), C26 (membership), C31 (accumulators), C38 (determinism), C43 (one owner per judgement), C61 (rebuilds), C78 (ownership), C84 (tests).
- **Purity (C2).** Learning and live refinement are pure functions over stored projections, profiles and config; the bridge runs them.
- **The game's data only (C77).** Pitwall reads; it never sends.
- **Realism (C8).** Rivals' hidden values stay hidden; the model treats a missing input the same way for every car.
- **Determinism (C38).** The same recording with its sidecars gives the same result with the same code.

## The approaches considered

| Decision | Chosen | Rejected, and why |
|---|---|---|
| Where numbers live | profiles of three types (track, tyre, driver), any number of them; the car folded into the driver | a car profile: teammates' cars differ by setup, and an upgrade really does make both drivers faster; constants per unit: hidden and unlearnable |
| Profile mechanism | calibration (C62a) amended into one mechanism; driver profiles (C62c) and the track file's run role move onto it | a new mechanism from scratch: it would rebuild what calibration has (sources, residuals, cache, snapshots, decisions, panel); keeping three stores |
| Which profile a session uses | profile roles with an association per session, defaulted, switched by decisions | seat links (one human does not always drive one seat); one AI profile for every AI car (AI teams differ) |
| Learning | manual: profile + sessions → preview → save; a chain with iteration; a joint fit offline as a check | automatic (values change behind the user's back); proposals to accept (more machinery than wanted) |
| Zero point | the AI field average at difficulty 90; C3; base state 0 kg, new tyre, dry; defined in one place, references recorded | the game (it states no lap time); real-2025 laps (they fix the scale, not the split between track and driver); a fixed profile (drifts with upgrades) |
| Live refinement | every value ± spread; live data supersedes by spread | today's hard switches and fixed shrink weights |
| Mistakes | one detector for every car; big = classified event or > 5 s (a hazard), small = an imperfection distribution | two detectors (AI 3σ lap, human mini-sector ≥ 2 s); a symmetric σ for everything |

## Glossary (new or changed terms)

| Term | Meaning |
|---|---|
| **profile** | One named, stored set of entries about one thing: a track, an actual compound, or a driver (the car folded in). It has an id, a profile type, entries and exclusions. |
| **profile type** | `track`, `tyre` or `driver`. Every profile has exactly one. Field name in code: `profileType`. |
| **entry** | One named constant of the model, declared by a unit for every profile of a type, with a key, a unit of measure, a range, a declared default and its spread. A key never changes meaning or unit; a changed meaning is a new key. |
| **declared default** | The value and spread a unit declares for an entry, with its source; per thing from committed reference data where it exists (a track file). Shown amber. |
| **profile value** | An entry's value in one profile: value ± spread, each resolved as override → learned → declared default, independently. With provenance (below). |
| **default profile** | The profile pitwall creates for a thing that has none: one per track, per actual compound, per AI team, and one default human profile ("Unknown human"). Ordinary profiles otherwise. |
| **profile role** | A part of a session one profile describes, with the profile type it accepts: the session's track (`track`); each actual compound of the session (`tyre`); each car slot's human-driven frames (`driver`); each car slot's AI-driven frames (`driver`). "Car slot" keeps its meaning (the game's car index). |
| **association** | Per session: which profile (or none) each profile role uses, read at a frame. |
| **start association** | The association the bridge builds once a session's roles are known. Track and compound roles: the thing's default profile. Driver roles: the profile the previous stored session's final association names for the same seat (team and race number) and the same kind of frames, if frames of that kind drove the seat there; else the default human profile (human frames) or the team's AI profile (AI frames). The previous stored session is the newest that started before this one. |
| **association decision** | A recorded decision naming one profile role and a profile (or none), from the frame it is committed at, on every feed of the session. |
| **correction** | A change to a finished session's association, stored as bridge data, never in the session's log. |
| **final association** | A finished session's association per role: its correction, else its newest association decision, else its start association. Learning and the next start association read it. |
| **run snapshot** | Every profile a run uses, resolved, as the bridge hands them to the run at session start; one sidecar per recording. |
| **learning** | A manual action: one profile, the sessions it learns from, a preview, then save. |
| **zero point** | The reference against which constants that add into one measured number are split between owners (below). |
| **measuring knob** | A config value that tunes how pitwall measures or simulates; not a fact about the world. Stays C47 config. |

## The design

### 1. The model uses profiles; it does not have to be a sum

A profile holds named constants; each model (each unit) decides how it uses them: lap time may combine contributions additively, a pass chance through a logistic curve, a hazard as a rate. What is fixed: every world fact a model uses is an entry of a profile type; the model reads it from the profile associated with the role it concerns; no model holds a world fact as a constant.

Inputs are never profile data: the session's state (fuel load, tyre age, wetness, session kind, lap of the race, laps since a stop, traffic) and the game's own statements and measurements:

| Game input | Field | Use |
|---|---|---|
| expected wear | TyreSets `usableLife` (70 / usableLife is the game's rate; includes track, compound and race distance) | the wear prior; corrections are learned against it |
| fresh-set pace offsets | TyreSets `lapDeltaTime` | compound offsets within a track |
| fuel | CarStatus `fuelInTank`, `fuelRemainingLaps`; the setup's fuel load where the game sends it | fuel use and start fuel |
| pit lane and stationary time | LapData `pitLaneTimeInLaneInMS`, `pitStopTimerInMS` | pit loss per track, stop time per driver (measured per stop) |
| damage | CarDamage percentages | damage contributions |
| weather | Session forecast samples, track and air temperature | weather and temperature inputs |
| lobby settings | Session: AI difficulty, equal car performance, damage, surface type, tyre-temperature simulation | inputs that scale or switch contributions |

Measured by research 22: the AI's wear is 0.86 × the game's rate (r 0.977); the game's wear figure is the **mean** of the four corners (research 23a: the model must use mean or worst consistently).

### 2. Profiles

- **Types and defaults.** Track: one default profile per track. Tyre: one per **actual** compound (C0–C6, inter, wet; the game's `m_actualTyreCompound`); soft, medium and hard are labels that map to an actual compound per track. Driver: one per person, one per AI team (the car folded in: setup, style, upgrades), and the default human profile.
- **Any number of profiles.** The user creates more (a second Texas profile, an "Asymetrisch wet" profile) as a **copy** of an existing profile (the default when creating) or **fresh** from declared defaults.
- **Entries** are declared by units, per profile type, for every profile of that type, by key (`<unit>.<name>[.<qualifier>]`), with unit of measure, range, declared default and spread, and source. A new entry is added for every profile of a type at once, never to one profile.
- **A value is value ± spread.** Override, learned value and declared default resolve **independently** for value and spread. The spread is the value's uncertainty: real-F1 declared defaults and bare "pitwall estimates" carry a big declared spread; research measurements their measured spread; learned values the spread the fit found; an override may set either or both.
- **Provenance per learned value:** the sessions it rests on, the other profiles it was learned against, the zero-point reference, the date and the code version.
- **Time.** A profile value is what was last learned; recency enters learning (newer sessions weigh more) and the game version is recorded per session so a learning run can start after a version break. Driver profiles absorb upgrades (both drivers of a team get faster); an AI team relearns within one session's data.
- **Storage.** Profiles live under `PITWALL_DATA_DIR/` with calibration's layout and store amended (Left to the builder: the exact layout). The track file (C62b) stays committed reference data; it supplies per-track declared defaults.

### 3. Profile roles and the association

- Roles per session: the track; each actual compound of the session's tyre allocation; per car slot its human-driven frames and its AI-driven frames (from the car-driver sub-machine, C17).
- Any driver profile can be put on either kind of frames (a human profile on AI frames, the AI's on a human's); the code has no path for it, only the data is wrong.
- The start association, association decisions, corrections and the final association are as in the glossary. An association decision is committed on every feed of the session; a feed that joins later gets the newest decision per role.
- **Unassigned:** a human-driven role with the default human profile counts as unassigned; the top bar shows `unassigned n` for the running sessions.
- Today's seat links migrate once into corrections of the stored sessions (as decided for the shelved plan).

### 4. Learning

- **Manual.** In the garage panel or the CLI (`pitwall`), the user (or an AI developer) picks one profile and the sessions it learns from, runs learning, sees a **preview** (old vs new per value and spread, each session's own value, how far each session sits from the result, flags for disagreeing sessions), excludes sessions if needed, and saves. Nothing learns on its own: no recompute on rebuild, no background store.
- **Which frames count:** within the chosen sessions, the frames the final association gives that profile's roles (DR's laps for DR; every car's laps for a track).
- **One shared fitting method: a chain with iteration.** Order, from least to most doubtful:
  1. game-stated or directly measured: pit-lane time per track, stationary time per driver, fuel per lap, compound offsets within a track;
  2. the AI stage, iterated together until stable: tyre profiles (wear correction to the game's rate, loss per %, cold tyres) from AI stints on every track; track profiles (base pace, evolution, wear correction, pass difficulty, SC and VSC hazard) from AI laps; AI team profiles (pace offset, difficulty slope, wear factor, race mode);
  3. the default human profile, then each person, with everything above fixed.
  Pairs that share one measurement (track base and AI teams; wear corrections per compound and per track) converge when learned alternately.
- **Two kinds of learning run** (user, 2026-11-20):
  - **One profile** (the normal action): that profile alone, every other profile held at its saved values. Repeating runs in chain order converges. The preview shows when a run moves the zero point (for example, relearning one AI team shifts the AI field average) and which profiles that affects.
  - **Fit everything:** every profile of the chosen sessions in chain order, iterated until stable, previewed as a whole and saved together. It serves the leave-one-out check and a clean reset.
- **Guards:** a minimum amount of data per stage; a value whose sessions disagree strongly is flagged in the preview; outlier sessions (wet, laggy) are excluded before the AI stage.
- **What a lap can teach depends on its session kind.** Each entry declares which session kinds teach it. Practice and qualifying teach the components of race pace (wear per compound on the track, loss per % wear, evolution, fuel effect, compound offsets, the AI field's order), not race pace itself; each driver profile's **race mode** entry holds the gap between push and race pace, learned across weekends with both. Example from the user: the AI running about 0.8 s faster in the first race laps than its practice pace predicts becomes that profile's race-mode value, learned as what remains after fuel, tyres and evolution.
- **Offline check:** a joint fit over all sessions (hierarchical or penalised least squares, declared defaults as priors) checks the chain's result; leave-one-out validation sweeps (fit without one race, score it) run offline, where ETH Euler can carry them.
- **Which stage a driver profile's data belongs to** (builder's call): the kind of frames it learns from. Data from AI-driven frames is fitted in the AI stage, data from human-driven frames in the human stage; there is no sub-type of driver profile.
- **Learned values are user data, not a cache.** A saved learned value stays until the user learns again or overrides it. When its sessions change underneath it (a rules-version rebuild, a correction of an association, an excluded session), the value is kept and **flagged stale** in the panel, never silently dropped or recomputed (builder's call). Per-session intermediate results that only speed learning up may be cached and rebuilt freely.
- **Guards on the data** (builder's call): sessions with equal car performance on are excluded from driver-profile learning (none of the 252 stored sessions uses it); a value hidden by realism (`unknown('realism')`) is skipped, never read around (C8, C34; all 252 stored sessions ran with realism off).
- **Learning runs as a job,** off the thread that applies frames (C61), between sessions or during one; it changes no running session (its snapshot is fixed).

### 5. The zero point

Only constants of different owners that add into one measured number need a zero point; slopes, differences within a car, single-owner values and game-stated values do not. Predictions depend on differences, so the zero point changes which numbers are read, not what is predicted.

| Where | Zero point | The profile then holds |
|---|---|---|
| lap time: track base + driver pace | the session's AI field average = 0, converted to difficulty 90 | track: pace of the average AI car at difficulty 90; driver: offset from it |
| AI difficulty | 90 = 0 (144 of 252 stored sessions) | each AI team profile: pace per difficulty point, learned across lobbies at 90, 80 and 65 |
| fixed or per session | the AI field average is re-measured every session | the track base per session absorbs upgrades; the stored track value is its default |
| compound | actual compound C3 = 0 | tyre profiles: pace offset against C3 |
| base state | 0 kg fuel, new tyre, dry | fuel, wear, wetness and evolution measure from it |
| wear beyond the game's rate | AI field average = 1× | track: correction to the game's rate; driver: factor against the AI field |
| mistakes, big events, retirements | none: driver rates only, no track term | a track factor (AI field average = 1×) only if the score shows one |
| pass chance, dirty air | AI field average racecraft = 0 | track: pass difficulty; driver: racecraft |
| SC and VSC hazard | none: the track only | drivers act through their own simulated incidents and retirements |

**Safeguards, so a later change is cheap:** the zero point is defined in one place used by all fitting; every profile value records its reference (`against: aiField@90`) in its provenance; learning keeps its source lists. Changing the zero point is then one code change, one relearning pass in chain order and a review of the flagged overrides; a snapshot's recorded reference lets a replay convert or fall back. The real-2025 fastest race lap per track serves as the track base's declared default and as a reading aid, not as a zero.

### 6. Live refinement

- Three layers: the run snapshot's profile value → the weekend's earlier sessions (the basis, C62) → this session's laps.
- **One rule:** each layer's value is combined with the next by spread (a precision-weighted average). The spread alone decides how fast live data supersedes a value. It replaces today's switches (weekend pace dropped at the first green lap; the wear prior replaced after 3 laps and 5 %; pit loss blended at k = 2; rates shrunk at 8 laps).
- **The chain applies live:** this session's AI laps refine track, tyre and AI team values first (many consistent cars); human values are refined on top.
- **Change within a session is modelled:** track evolution and wear with temperature are contributions with inputs (lap, temperature); what remains is constant; real drift (damage) is caught by older laps weighing less.
- **As fast as correct:** updated per mini-sector where the data allows (the user's rule).
- The run's live values are the run's own estimates; profiles never change during a session (C62c).
- **The spread reaches the simulations** (user, 2026-11-20): the Monte Carlo draws each parameter from its current value ± spread per simulated race, so forecasts are wider while values are uncertain (amber or poorly learned) and narrow as learning and live data improve them. The strategy DP uses the point values. The whole-race spread, now scored (§11), measures whether that width is right.

### 7. Mistakes and incidents

- **One detector for every car:** per mini-sector, the time lost against the driver's own reference for that mini-sector, classified by events and situation into own mistake, contact, traffic and neutralised.
- **Where it lives** (builder's call, within the contract): the detector is a **calculator** in `packages/analysis`, a judgement (C43) that reads what the engine already records: mini-sector crossings, the warnings and lap-validity spans (C17), damage values and collisions as the live state and facts carry them today (`packages/analysis/src/shared/time-loss/` is its starting point). No engine change, so no rules-version rebuild from it. Learning recomputes it from stored projections.
- **The reference:** the driver's best repeatable mini-sector time (a low percentile of the state-corrected times), not the single fastest. The same references are the corner-coaching foundation.
- **Big mistakes:** a classified event (collision, damage, a spin or off-track the game flags) or any loss over 5 s (a measuring knob). Modelled per driver as a chance per lap and a size distribution; lasting damage continues as a damage contribution.
- **Small mistakes:** lap time = the driver's best possible lap in this state + an imperfection ≥ 0, from a one-sided distribution per driver (narrow for the AI, wide with a tail for an erratic driver), measured per mini-sector. It replaces today's symmetric σ, ρ and small-mistake rate and size.
- Retirements are per driver profile (the car folded in), learned as counts; a retired span that opens after the race is finished is no retirement.

### 8. Model quality

- **Confidence per value:** its spread and provenance, shown in the garage panel.
- **`forecast-score` amended:** scored per quantity (lap time, wear, fuel, pit stop, position), per profile instead of AI/human, per horizon, and per input slice (session kind, lap of the race, laps since a stop, compound, wet or dry, track). A slice that is consistently off across several sessions is reported: the hint that an entry is missing. A new entry is added only by a deliberate change, for every profile of its type.
- **The pre-race planning forecast is scored too.**

### 9. Replay and snapshots

- At session start the bridge writes the **run snapshot**: **every stored profile** of the three types, resolved (value and spread, with source), plus the start association, so an association decision during the session chooses among frozen copies (builder's call). A profile created during the session is not in the snapshot: a decision naming it is recorded, and its role uses declared defaults until the next session. It replaces today's priors and profiles sidecars and the track file's run role for new recordings; a replay reads it.
- **Decoding is generic** (key → value and spread). A key the code wants that the snapshot lacks gets the code's declared default, marked "not in this recording". A key the snapshot has that the code no longer uses is ignored and kept. A key never changes meaning (glossary, entry).
- Old recordings: their priors and profiles sidecars decode into the new form where keys match; everything else falls back to declared defaults. Committed sidecars of every past format replay without error (a test).
- A replay is identical only with the code it was recorded with; with newer code it runs today's model on that race and does not break.

### 10. Between sessions

- **Garage panel, fully usable with no session running:** browse every profile; create one (copy or fresh); override value and spread; pick sessions and learn with preview, then save; correct a stored session's associations. During a session it also shows the running session's associations, and a switch there is an association decision.
- **Value display:** a declared default amber (theme role through `emphasis.ts`, C68); a learned value plain, with spread and provenance on demand; an override plain with a small marker.
- **Planning panel, fully usable between sessions,** as SP4.3f made it, with the profiles chosen for the race's roles (track, compounds, each car's drivers).
- The CLI covers the same actions (`pitwall profiles …`), for an AI developer.

### 11. Accuracy target

- Measured with `pitwall score` as on 2026-11-18 (`pitwall-research/live-test-2026-11-18/notes.md`, baseline below), with every profile learned from the **other** stored races (Texas left out).
- **Scoring with other profiles** (builder's call; a contract addition below): a diagnostic CLI command may run a recording with given profiles in place of its run snapshot, as C47 lets one override config. It stores, publishes and writes nothing. The run uses the session's **final association** (corrections applied).
- **Better on Texas** in every row, and **no worse** on the other stored races, each scored leave-one-out.
- **Baseline (both feeds):** AI pace bias −0.37 / −0.24 / −0.70 s at horizon 1 / 5 / 10; AI mean absolute 0.73 / 2.2 s at h1 / h10; human bias about ±0.1 s; position CRPS humans 0.13–0.25, AI 0.3–1.9 places; rejoin AI 2.1 places mean absolute; undercut AI 8.7 s mean absolute.
- The pre-race planning forecast and the whole-race spread are scored from now on (no baseline yet; the first score is the baseline).

### 12. What this fixes on the way

The verified problems of research 23 and 23a–c disappear with the design, because their causes go: two wear measures mixed (worst corner against the game's mean); compound offsets from real F1 while the game's own deltas go unread; retirement and big-event rates shrunk to near zero in a race; the lap-1 safety-car chance; a VSC never turning into an SC; the safety-car stop loss counted twice; the human stop saving (814 ms measured, 500 used); a human's tyre prior using the AI's k; the strategy DP without the safety-car factors; start fuel and start tyres; the cold-tyre penalty on the wrong lap; Baku without braking zones; the two mistake detectors. Each is listed with file:line in research 23 §6 and 23a–c; the plans make each one's fix testable.

## The contract change (C0: contract and ADR first)

To be drafted word for word with the first plan and approved by the user. It covers:

- **Glossary:** replace "driver profile", "driver association", "profile snapshot", "calibration set", "priors", "priors snapshot", "priors store", "profile store" by the terms above (profile, profile type, entry, declared default, profile value, default profile, profile role, association, start association, association decision, correction, final association, run snapshot, learning, zero point, measuring knob).
- **C62a and C62c** merge into one clause on profiles: types, entries by units, value ± spread, overrides, manual learning with preview, the chain, provenance, the zero point and its safeguards. Profiles and their learned values are user data; only intermediate learning results are a cache.
- **C47 (diagnostic runs):** a diagnostic command may also run a recording with given profiles in place of its run snapshot, storing and publishing nothing.
- **C62b:** the track file supplies declared defaults; the run snapshot replaces its sidecar role.
- **C39:** the view's `priors` and `drivers` become `profiles`: per profile role, the run snapshot's profile at the frame (association decisions applied).
- **C47:** config holds measuring knobs only; world facts are entries.
- **C59, C38:** one run snapshot sidecar replaces the priors and profiles sidecars; the replay rules of §9.
- **C62d:** the planning round uses the profiles chosen for the race's roles.
- **C75, C76, C1a:** an association decision covers every profile role, on every feed of the session.
- **C54, C55:** `profiles.*` core topics replace `calibration.*` and `drivers.*`.
- **ADR 0015:** one line per changed clause with the reasons from this conversation.

## Left to the builder (the plans)

- **The order of building and the split into sub-projects.** Dependencies: the contract change first; the profile mechanism (types, entries, values, snapshot, decoding) before any unit moves onto it; roles and association before driver-specific entries; the mistake detector (machine and recorders) before the imperfection distribution; the fitting method before learning in the panel; `forecast-score`'s breakdown early, so every step is measured against the accuracy target.
- **The exact storage layout** of profiles and the cache, within C58 and C60.
- **The entry catalogue:** which entries each unit declares, with declared defaults, spreads and sources, from research 23's per-quantity sections; each world fact there becomes an entry, each knob stays config.
- **The fitting details:** the estimators per entry within the chain-with-iteration method, the convergence test, the minimum-data guards, the recency weighting.
- **The imperfection distribution's family** (gamma, log-normal or empirical) and the percentile of the best repeatable reference, chosen on the stored races.
- **Migration** of today's calibration sets, driver profiles, seat links and old sidecars.
- **Panel layouts** (garage, top bar `unassigned n`), as mockups for the user's approval (memory: verify mockups by screenshot).
- **Speed targets** for learning one profile and for live refinement per mini-sector (memory: speed budgets in the spec), set in the first plan that builds each.
