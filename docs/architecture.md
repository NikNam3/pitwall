# The pitwall contract

Status: approved by user 2026-11-02; loaded into every agent's context via CLAUDE.md. Reasons per clause: ADR 0015 (`docs/decisions/0015-the-pitwall-contract.md`). Until race-model migration done, code it replaces remains; `docs/superpowers/specs/2026-11-22-race-model-contract-change.md` §5 lists where.

This document = the architecture. Every clause binds every change. Tags = enforcement: `[type]` compile error, `[depcruise]` dependency rule, `[lint]`, `[gen]` generator check, `[hooks]` worker hooks, `[test]` / `[test: name]` test, `[review]` review question (C89).

**Style.** Terse. Bare noun = the one in context (this session, this feed, this car, this unit); with none in context = any one (rule holds for each); `any X` = any; `each X` = each one separately; `every X` = all. `→` = goes to / gives; `=` = is / equals.

**C0. No change may violate the contract.** Task needing different contract stops; its worker reports need under "Contract gaps": what task needs, which clause blocks it. Every other task of sub-project stops too, at its next commit, whether change touches it or not. Contract changes only with user's approval, then in order: contract + its ADR line change; existing code adapted; only then further code. Rejected change → task re-briefed within contract. `[review]`

## Glossary

Every clause uses these words in exactly these meanings.

**Packages**

| Term | Meaning |
|---|---|
| the contract | This document. |
| protocol | Package decoding bytes → packets. F1 25 (`packetFormat` 2025) only. |
| domain | Shared vocabulary package: JSON-safe types (`Known`, ids, units, `Corners`), live-state types, fact and span types. Imports nothing; no logic beyond small pure helpers on own types. |
| engine | Race-model package: frame assembly, four steps, projection, scheduler, runner. |
| analysis | Package of calculators, analyses, simulators, one folder per unit. `shared/` = pure helpers several units use; not a unit. |
| contracts package | `packages/contracts`: topic and message types shared by bridge and UI. Not this document. |
| bridge | App = imperative shell: input, runner hosting, storage, jobs, hub, CLI. |
| ui | Svelte app: kit, theme, emphasis, shell, connection, displays, gallery. |
| desktop | Electron host. Loads UI, starts bridge. |

**Input**

| Term | Meaning |
|---|---|
| recording | `.pwrec` file: session's raw packets as received. With its sidecars (C59) = source of truth for everything stored. |
| packet | One decoded UDP message. |
| frame | All packets of one game tick, assembled into one engine input. |
| frame number | Engine's count of frames applied in session: +1 per applied frame; flashback restores it (C27). Several frames can share one race-clock time; no two share a frame number. |
| session | One game session, id = session uid + weekend id. One weekend phase (or `none`), known once its weekend structure arrives. |
| round | A race + sessions its basis names + sessions their bases name (C62); session no later session names = round of one. |
| feed | One stream of frames for one player car; bridge may run several (ADR 0009). Feeds of one session whose player cars have same team = team's feeds (C1a). |
| adapter | Game-specific part: protocol, frame assembly, step 0, step 1, machine. |

**Engine**

| Term | Meaning |
|---|---|
| step 0 … step 3 | Four steps engine applies to every frame, in order: clock, state update, machine, recorders (C7–C10). |
| value | Game field measuring something: time, distance, position, temperature, wear, energy. |
| signal | Game field or event stating a status, permission, obligation or transition of session, a car or race control. Driver controls and car setup (pit limiter, ERS mode, fuel mix, brake bias, TC, ABS, DRS flap open) = values. List closed (C12). |
| condition | One of closed list of inputs changing how entries act (C12a). |
| live state | Current values of session and every car. No signal. |
| machine | Code in `packages/engine/src/situations/` turning signals + values → situations. |
| sub-machine | One registered part of machine, shared (`appliesTo: all`) or for listed weekend phases, exactly one scope. |
| scope | What sub-machine's spans are about: session, one car, or one marshal zone. |
| situation | Sub-machine's decision of what session, a car or race control is doing now. |
| span | One situation start → end: open while it lasts, closed once ended. Records frame numbers it opened and closed on. |
| weekend phase | Practice, qualifying or race, with format (grand prix, sprint, sprint shootout, short and one-shot variants). |
| session phase | Situation of session-phase sub-machine: grid, formation, start lights, racing or running, neutralised, suspended, finished, post-session. |
| car location | Where car physically is: garage, pit lane, track. Shared. |
| car status | Whether car still competes in session: competing, retired (with cause), disqualified, absent. Shared. |
| car driver | Who drives car: AI or human. Shared. |
| car activity | What car does by its weekend phase's rules (race: racing lap, in lap, box stop, serving penalty, out lap, finished, cool-down; qualifying, practice: out lap, push or flying lap, in lap, garage, finished; every phase: not competing while car status not competing). Per phase. |
| recorder | Step-3 module turning values + situations → facts. |
| fact | Recorded, immutable log entry: closed span, lap, stint, pit stop, crossing, event, penalty record, decision, clock fact, void fact. Id = its list + its position in current timeline (C21). Records frame number it describes. |
| membership | Spans a fact belongs to: those open at frame it describes. Computed only by projection (C26). |
| log | Every fact recorded in session, in order. Append-only in memory and storage. |
| void fact | Fact a flashback appends: per list, range of positions that never happened. |
| current timeline | Log minus facts a void fact covers. Hidden facts of formation lap belong to it. |
| projection | Log as readers see it: every hidden fact skipped. Also answers membership (C26). |
| hidden fact | Fact projection skips (C27, C29). |
| flashback | Game's rewind. Everything after its target never happened. |
| race clock | Engine's time: game's session time made continuous. Every time in a fact, span or value is on it. |
| view | Everything a calculator or analysis may see (C39). |

**Computation**

| Term | Meaning |
|---|---|
| scheduler | Runs calculators + analyses each frame by demand, cadence, change. |
| quick | Calculator or analysis that is pure function of view. |
| incremental | Calculator or analysis folding projection into an accumulator; equals from-scratch (C31). |
| accumulator | Private state of incremental calculator or analysis. |
| calculator | Scheduled; produces intermediate value only other units read. No topic, no insights. |
| intermediate value | Calculator's output. |
| analysis | Scheduled; combines calculators + simulators into judgements; output bound to topic or raises insights. |
| judgement | Conclusion from facts, situations, values that two displays must agree on. |
| behaviour table | Unit's map: every kind of a sub-machine it reads → what it computes. |
| simulator | Pure function analyses call to run a model forward from starting point + decisions. Not scheduled. |
| job | Analysis's expensive computation, run in worker thread; result published as `Computed<T>`. |
| insight | Event on insights stream (raised, cleared) with key, category, severity. |
| alarm | Insight of `alarms` analysis. |
| config | Unit's declared thresholds, overridable by `config.json`, fixed for a run. |
| profile | One named, stored set of entries about one thing: a track, a car (a team), an actual compound, a driver (an AI driver or a person), or a population: a type's, or driver defaults (C62a). |
| profile type | `track`, `car`, `tyre` or `driver`. |
| population profile | Profile of what every profile below it shares: the track, car, tyre and AI driver populations, and driver defaults. Fills no role (C62a, C62c). |
| driver defaults | Root of the driver profiles: above every person and AI driver population. Holds what every driver shares (from every driver's frames) and the human population's values (from human frames); what an unassigned human role reads (C62a, C62c). |
| entry | One named race-model constant, declared by a unit for every profile of a type, or for its type's population profile only (C62a). Key never changes meaning or unit. |
| declared default | Entry's value + spread when nothing learned or overridden, with source (C62a, C62b). |
| estimator | Entry's one way: data → value + spreads, same for learning, basis and live, with each value's parent (C62a); entries no measurement can isolate share one = **block**. |
| parent | What an estimator shrinks a value toward while its own data is thin: a value of another profile or entry, a game input (a rating), or a committed file's statement corrected by a learned population value (C62b); declared per kind of profile by the estimator (for a file-defaulted entry: its file value where the file holds one) (C62a). |
| profile value | Entry's value in one profile (C62a). |
| level | Value's variation between rounds and between sessions; never stored itself; its spread stored. |
| learning | User's manual fit of profiles to chosen sessions (C62a). |
| profile role | Part of a session one profile describes (C62c). |
| association | Per session, which profile (or none) each profile role names, at a frame (C62c). |
| run snapshot | Every profile resolved + start association, as bridge hands them to a run, named by fingerprint (C62a). |
| ratings file | Committed table of game's driver ratings for one game version (C62b). |
| track file | Committed reference data of one track layout: outline, official turns, braking zones and DRS zones by lap fraction, per-track defaults (pit loss per condition + in-lap's share of it, compound pace offsets, SC and VSC chances per lap + durations), each default with source. Made outside pitwall. |
| decision | Choice user commits for analyses to use (plan, plan slot, basis, run snapshot, association); recorded as fact (C76). |
| basis | Stored sessions on session's track that session, or a planning round, builds on: practice sessions + at most one qualifying (or sprint shootout), each kind possibly none (C62). Defines session's round (C62). |
| saved plan | Named, stored set of team's slot choices per car (slots, active slot), tied to no session (C62d). |
| race assumptions | Race laps; race-length setting (C12a); whether race's tyre sets carry over from qualifying or are fresh allocation; race's forecast (the conditions: game's forecast samples for race); entered for a planning round (C62d). |
| planning round | Planning of one team's cars from a qualifying, a practice basis, race assumptions (C62d). |

**Publishing and UI**

| Term | Meaning |
|---|---|
| topic | Named stream bridge publishes to UI, defined by one file in contracts package. |
| core topic | Topic publishing facts, spans or live state as they are. |
| analysis topic | Topic publishing one analysis's output. |
| display | Widget: renders topics, computes nothing. |
| shell | Docking, windows, workbooks, layouts, top bar, commands, keys. |
| presentation | How facts + judgements are shown: layout, visible parts, emphasis. |
| presentation table | Display's or shell's map: situation kinds or moments → presentation. |
| emphasis | Pure map: state in topic value → theme role. |
| kit, theme | One place for shared UI pieces; one place for colours and fonts. |
| UI state | Workbooks, layouts + their switch rules, link groups, acknowledgements, mutes, settings. Owned by bridge. |
| command | Named user action in shell's one registry. |
| uiAction | Message changing UI state or committing a decision. |

**Work**

| Term | Meaning |
|---|---|
| unit | One named analysis, calculator, simulator, display or sub-machine with its folders, owned by one worker at a time. |
| feature | Bridge folder wiring a unit's calculators, jobs, config, topics (`register.ts`). |
| supervisor, worker | Supervisor owns shared files, writes briefs, merges; worker does one task in one phase. |
| contract gap | Need of a task that contract blocks (C0). |
| rules version | Hash of source of every module that can change log: protocol decoding, frame assembly, four steps (sub-machines + recorders included), log, runner (C61, C90). |

## 1. Packages

- **C1. Dependency direction.** `protocol` imports nothing; `domain` nothing; `contracts` only `domain`; `engine` only `protocol` and `domain`; `analysis` only `engine` and `domain`; `bridge` all packages; `ui` only `contracts` and `domain`; `desktop` nothing of the workspace. `[depcruise]`
- **C1a. Several feeds.** No code assumes single feed: engine state, view, topics, storage per feed. Team's feeds share team-scoped decisions (C76) + saved plans (C62d); every feed of one session shares session-scoped decisions (C76); feeds share nothing else. `[review]`
- **C2. Purity.** Engine, calculators, analyses, simulators: no clock (`Date`, `performance`), no `Math.random`, no I/O. Randomness only from injected seeded generator. `[lint, test: determinism]`
- **C3. Expected problems are values** (`DecodeResult`, `Known`, `topicStatus`); exception = bug. Missing data = `unknown(reason)`, never 0. `[type, review]`
- **C4. Units of measure.** In `domain`, engine, contracts package: time integer ms, distance m, speed km/h, temperature °C, pressure psi, fuel kg, energy J, angle rad. Game units converted once, in step 1. `[type, review]`

## 2. Parsing, the engine and the machine

### Parsing and the adapter

- **C5. Parsing interprets nothing.** `protocol` decodes only `packetFormat` 2025, keeps game's order (wheels RL, RR, FL, FR). Frame assembly (`engine/frame`): packets → one frame per game tick; splits sessions. Neither interprets a value or signal. `[test]`
- **C6. Only the adapter knows the game.** `protocol` types imported only by frame assembly, step 0, step 1, machine. Recorders, projection, scheduler, calculators, analyses, simulators, bridge's storage and publishing, UI see only `domain` and contracts-package types. Packet value a recorder needs becomes a value in step 1 first. `[depcruise]`

### The four steps

- **C7. Step 0, clock.** Clock sub-machine reads frame's session time, runner's flashback report, receive-time differences, game's pause signal (`gamePaused`, from frame), whether session is online (from previous frame's live state); returns frame on race clock + clock facts (fall carried over, forward jump, pause, simulated end). Runs before every other step. `[test]`
- **C8. Step 1, state update.** Reads frame; writes live state (values only) + signals. Decides no situation. Each value carries when last updated (`updatedAt` per data source). Realism applied here: rival's hidden value = `unknown('realism')` in live state, so in every fact built from it; situations stay public. Step 1 may read signals it writes, to shape values it writes; decides no situation. `[test]`
- **C9. Step 2, machine.** Reads signals, values, own open spans; writes open spans (with frame number each opened on) and closed spans (with frame numbers each opened and closed on). `[test]`
- **C10. Step 3, recorders.** Read live state, situations, own open state; append facts to log. Decision committed by user enters engine as input with frame it was committed at; decision recorder appends it, describing that frame. `[test]`
- **C11. No coupling within a step.** Module reads only its step's inputs + own open state; never another module's open state or same-frame output. One declared exception: order of sub-machines inside step 2 (C15). `[test: each step's modules in shuffled order give identical results]`

### Signals

- **C12. The signal list is closed** (F1 25 adapter's):
  - LapData: `pitStatus`, `driverStatus`, `pitLaneTimerActive`, `resultStatus`, `numPitStops`, `pitStopShouldServePen`, `numUnservedDriveThroughPens`, `numUnservedStopGoPens`, `penalties`, `totalWarnings`, `cornerCuttingWarnings`, `currentLapInvalid`;
  - CarStatus: `vehicleFIAFlags`, `drsAllowed`, `networkPaused`;
  - Session: `safetyCarStatus`, `marshalZones`, `numSafetyCarPeriods`, `numVirtualSafetyCarPeriods`, `numRedFlagPeriods`, `sessionType`, `weekendStructure`, `numSessionsInWeekend`, `ruleSet`, `gamePaused`, `isSpectating`, `spectatorCarIndex`;
  - Participants: `numActiveCars`, `aiControlled`;
  - events SSTA, SCAR, STLG, LGOT, RDFL, CHQF, RCWN, SEND, RTMT, DRSE, DRSD, PENA, DTSV, SGSV, TMPT, FLBK.

  BUTN ignored. Every other game field = value. New signal = contract change. `[review]`
- **C12a. The condition list is closed:** wetness, neutralisation (green, VSC, SC; a stop's by its in-lap and out-lap), session kind (practice, qualifying, race), race-length setting (the game's race length, Session `m_sessionLength`), AI difficulty, equal car performance. Condition = input changing how entries act; never a profile, never a profile copy. New condition = contract change. `[review]`
- **C13. Only the machine reads signals** (and step 1, their writer, as C8 allows). Signals live in engine-internal module only `situations/` may import. No signal in live state, any fact, view or any topic; no `domain` type has signal field. `[type, depcruise]`

### The machine

- **C14. Weekend phase first.** After clock, weekend-phase sub-machine decides weekend phase + format once session's weekend structure known (first Session packet carrying one). Until then weekend phase = `pending`, no per-phase sub-machine runs, readers treat session as on grid. Decided weekend phase: fixed for session; selects which sub-machines run. Sprint = race phase with format `sprint`; race session = sprint when weekend structure lists a later race session. Sprint shootout = qualifying phase with its format. Time trial or unknown session type → weekend phase `none`: only shared sub-machines run; units needing a phase report `notApplicable`. `[test]`
- **C15. Sub-machines are registered by convention.** One folder each, `situations/<name>/`. Each: exactly one scope (`session`, `car` or `zone`), declared in `domain` with its span types, so every reader can read it; declares `appliesTo` (`all` or list of weekend phases), inputs (signals, values, outputs of named upstream sub-machines), transitions (`from → to`). Order follows declared inputs; cycle fails generation. `[gen, test]`
- **C16. Shared only on evidence.** Sub-machine applies to `all` only if recordings of ≥ 2 weekend phases show it with same signals; else per phase. Moving it = contract change. `[review]`
- **C17. The inventory.**
  - Shared: clock, weekend phase (session); car location, car status, car driver, car flags (yellow, green, blue), warnings, lap validity (car); zone flags (zone).
  - Per phase (race, qualifying, practice, each its own): session phase, race control (session); car activity (car).
  - Race only: penalties served or added (drive-through, stop-go, time), compound rule (car).

  Car activity takes car location + car status as upstream inputs. Transition rules live in each sub-machine's declared transitions + tests and in situations catalogue (`docs/research/10-situations-catalogue.md`); not in this contract. `[gen, review]`
- **C18. Confirmation without withdrawal.** Span opens on earliest reliable signal; pending confirmation = sub-machine's open state; span never confirmed closes as fact with `confirmed: false`. No sub-machine withdraws a fact. `[test]`
- **C19. Unseen situations fail safe.** Situation known only from game's specification: implemented, logged when it occurs, marked "not yet seen" in catalogue; never hides or discards facts. `[review]`
- **C20. Situations reach readers two ways only:** open spans in `view.situation`; closed spans in projection (from both: core topics + projection's membership, C26). `[type]`

## 3. The log, the projection and time

- **C21. The log is the session's record of facts.** One list per fact type, one span list per sub-machine (`spans[machineId]`). New session starts empty log. Fact's id = its list + number of facts of that list before it in current timeline; fact may reference earlier facts by id (served drive-through names its penalty and pit visit). `[type]`
- **C22. Who appends.** Only machine (spans, clock facts), recorders (facts, decisions), runner (void facts) append to log. `[type: only they receive a writable log]`
- **C23. Facts only.** Log holds no judgement, no intermediate value, no unit output. `[type]`
- **C24. Append-only, without exception.** Appended fact never changed, replaced, reordered or removed, in memory or storage. Storage holds one log per session and rules version: rebuild (C61) produces session's log again from its recording, replaces cached one as a whole; nothing lost. `[type: read-only entries; test]`
- **C25. Superseding is a new fact.** Superseding = one kind of reference: confirmed lap record names provisional one it supersedes and describes its frame, the crossing (C26); both stay in log and projection. Readers get current version through `domain` helpers (`currentLaps`), never own matching. `[review]`
- **C26. Frame numbers decide membership.** Every fact records frame number it describes: frame it is recorded on, or, for fact about earlier frame, that frame (confirmed lap: its provisional's crossing; served penalty: its pit exit). Every span records frame numbers it opened and closed on; covers frames from opening one up to, not including, closing one. Membership computed only by projection module, from frame numbers, over projection's closed spans + open spans (C20): `situationAt(frame)` → every span covering a frame; `membershipOf(fact)` → session-scoped spans and, for a car's fact, that car's spans covering frame fact describes. Readers get membership only from these, never judged from times: several frames can share one race-clock time. Span's id = number of spans its sub-machine opened before it in projection (per car for car sub-machine), so after rewind re-opened spans get ids a run without undone frames gives them. `[type, test]`
- **C27. A flashback appends a void fact.** Runner decides flashback; restores live state, frame number, every open state, scheduler's bookkeeping (last run times, previous outputs, active insights) from its newest snapshot at or before target; appends one void fact: target (frame, race-clock time) + per list position range `[length at the snapshot, length now)`; replays its kept frames up to target, which append their facts again after void. Nothing removed. No other fact records flashback: no existing timeline contains it. `[test]`
- **C27a. A rewind voids everything after its target,** decisions included: decision rested on facts that no longer happened. `[test]`
- **C28. Readers see the projection, never the log.** View's history + storage read API = projection: log without hidden facts. Exactly one module computes it, and membership with it (C26). Log's only other readers: storage writer (writes it as is) and runner (reads list lengths). Projection only grows, except when void fact appears. No code reads hidden facts until contract change adds a reader. `[type, depcruise]`
- **C29. Formation is hidden, not diverted.** Recorders record during formation lap as always; projection never shows non-span fact whose described frame lies in formation span, whenever recorded. Spans and decisions never hidden that way: formation span itself, every other span, every decision committed during formation lap stay visible; flashback still voids any decision (C27a). At lights out nothing changes; no reader restarts. `[test]`
- **C30. A rewind concerns only state derived from the projection.** `HistoryDelta` = `{ before, after, rewound? }` per list; `rewound` = void fact appeared. Then, and only then: every accumulator rebuilt by `init`; every running job cancelled + re-triggered; scheduler's bookkeeping = restored snapshot's; insight events after target dropped; publisher resends every append topic (insights included) whole. Stateless reader does nothing. `[type, test]`
- **C31. The one exception: an incremental accumulator.** Unit may keep state derived from projection only as accumulator of incremental calculator or analysis, and only if all hold (a kept solve: C31a):
  1. per frame, averaged over lap's frames, on long-race builder (`test-support/builders`, 70 laps, 20 cars), every unit, quick or incremental, reads at lap 70 ≤ 2 × the entries it reads at lap 7; entries = projection entries + entries of its accumulator + entries of lists in outputs it reads. Quick unit above that becomes incremental. Solve needing all its rows is declared by unit with its reason; its rows count only on frames where its input changed `[test: entries counted, no timer]`;
  2. accumulator = pure fold over projection entries + config + run's track file (C62b), holding nothing else: no other unit's output, no frame data, no clock `[type, review]`;
  3. at every frame, also after every rewind, equals `init` over current projection `[test: incremental = from scratch]`;
  4. never stored, never published, never read by another unit except through unit's output `[type]`;
  5. rebuilt by `init` on `rewound` and on nothing else.
- **C31a. A solve may be kept.** Unit may keep result of a pure function together with function's complete input, and reuse it while input is equal. Equal = same content or same fact objects; never judged by a fact's id, a count, a frame number or a time (a flashback hands them out again). Function never starts from an earlier result. Kept result never stored, never published as such, never read by another unit. Dropping it at any time changes no output. `[test: outputs with and without kept solves identical, across flashbacks, profile and association changes]`
- **C32. Derived state lives in memory.** During a run, everything derived from log (intermediate values, outputs, topic values, accumulators, scheduler's bookkeeping) lives only in memory, recomputable from projection any time. Across runs, only persistent derived data = per-session learning statistics (C62a), cache rebuilt freely; learned profile values = user data, not derived. `[type, review]`
- **C33. Rewind exactness.** After flashback, projection (frame numbers + membership included) and every topic, insights included, equal those of a run that never received undone frames; job topics excepted. Insight holding again after rewind = new occurrence, needs new acknowledgement. `[test: property]`
- **C34.** Merged into C28.
- **C35. One time: the race clock.** Every time in any fact, span, value's `Known.at` and view is on race clock. Game's session time appears only in clock facts and diagnostics. `[review]`
- **C36. The race clock is continuous.** Session-time fall that is no flashback (start settling included) carried over by offset; forward jump = clock fact; post-session simulation = session-phase signal. Nothing re-times a recorded fact. `[test]`
- **C37. Wall time only as differences.** Receive-time differences on frames read only by clock sub-machine (pauses, simulated end) and frame assembly's session tracker (SEND grace window). Feed health computed by bridge from receive times (so recording's record times reproduce it); reaches units only as `view.feed`. `[depcruise, review]`
- **C38. Determinism.** Same recording + its sidecars (C59) always → same log, projection, topic stream (job topics excepted); reprocessing = live run. `[test: acceptance]`

## 4. The view and computation

- **C39. The view is all a unit may see.** Read-only; holds: `live` (live state), `situation` (open spans per sub-machine, per car where sub-machine is per car), `history` (projection + membership, C26), `delta`, `changed` (change tags), `basis` (projections of session's basis, each with team + race number of every car slot, its final association, start time and session settings, C62), `config`, `profiles` (per profile role, value of profile that association names at frame, + every population profile's values, from run snapshot in force; C62a, C62c), `feed` (feed health), `outputs` (outputs of units it reads). Nothing else reaches a unit. Which driver role a car's frame belongs to: answered by one engine reader helper from car-driver spans (C17, C26); no unit repeats it. Unit reading `basis` or `profiles` declares `decisions` in its `reads`. `[type]`
- **C40. Change tags come from the registries:** one per live-state area, one per fact list, one per sub-machine. New sub-machine adds its tag without scheduler change. `[gen, type]`
- **C41. Kinds and reads.** Unit = quick or incremental (C31). Declares `reads` (change tags, sub-machines, other units) + `cadence`; reads nothing undeclared. `[test: in tests each unit gets a guarded view that throws on any undeclared access]`
- **C42. Role by output.** Calculator's output: no topic, no insights. Analysis's output: bound to topic or raises insights. `[gen: catalogue]`
- **C43. Who decides what.** Situations decided only by machine. Judgements made only by calculators + analyses; judgement several analyses need = one calculator, so they agree. Displays, shell, bridge make no judgement. Profile entry's refined value (profile value combined with round's basis + this session) computed only by estimator of unit declaring entry (C62a); every other unit reads its output. `[review]`
- **C44. Behaviour tables.** Every unit reading a sub-machine holds one behaviour table covering every kind of that sub-machine. Table type lives in `analysis/src/shared/`. `[test: completeness over every unit's declared sub-machines]`
- **C45. A log reads history only.** Analysis keeping record of what happened (a feed, a list) builds it from projection, never from another unit's current output; logic two need = shared pure function over projection. `[review]`
- **C46. `race-moment` ranks and detects nothing.** Reads situations from view + other analyses' outputs; answers one question: what deserves attention now. Own moments = judgements only (battle, incident, car care, window, weather); situation moments come from machine. `[review]`
- **C47. Config.** Calculator's or analysis's thresholds declared in own `config.ts` (`defineConfig`), overridable by `<data dir>/config.json`, fixed for a run, read through `view.config`. Live session stores effective config as sidecar next to recording; replay uses that copy. Sub-machine's and recorder's thresholds = constants in own folder, part of rules version (C61). Config holds measuring knobs only; fact about the world (track, car, tyre, driver) = profile entry (C62a). Diagnostic CLI command may run with config entries overridden or with given profiles in place of its run snapshots, for its own call only: stores and publishes nothing, writes no sidecar. `[test]`
- **C48. Failure is contained.** Unit that throws → reported as system insight, skipped with its dependents; rest run on. `[test]`
- **C49. On demand; jobs always.** Unit runs only while a subscribed topic is bound to it, it raises insights, or a needed unit reads it; newly needed unit runs at once against current view. Job (C51) + units it reads run on their trigger throughout any session bridge serves (live feed or replay served to UI), subscribed or not; job topic subscribed anew gets job's latest result at once, marked with frame it was computed for. In run serving no UI, job runs on demand like every other unit. `[test]`
- **C50. Simulators.** Simulator = pure function in own unit folder. Takes plain inputs (starting point built by one shared builder from view + calculator outputs, for strategy `forecast-field`, plus decisions); returns typed results. No `reads`, no cadence, no topic; not run by scheduler; randomness only from injected generator. Only analyses, job modules, other simulators call it. `[depcruise, gen]`
- **C51. Jobs.** Analysis's expensive work runs as job: trigger `job:<id>` with `reads` + cadence; `prepare(view)` makes structured-cloneable input; `run(input, rng)` runs in worker; result reaches its topic as `Computed<T>`. Declared job without binding, or binding without job, fails at startup. Job topics excluded from determinism hash. `[test]`
- **C52. Insights.** Only analyses raise and clear insights, through their `insights` hook; one exception: scheduler raises category `system` only (failing unit, C48); bridge raises category `feed` (feed health within a session; between sessions none) and `system` (write failures) only. Acknowledging, muting = UI state. `[type]`

## 5. Topics, the bridge and the UI

### Topics

- **C53. One file per topic** in `packages/contracts/src/topics/<name>.ts`, collected by generated index. Topic declares owner (a unit or `core`), mode (`state`, or `append`: appends new projection entries, resent whole on `rewound`, C30), `maxHz`, params. `[gen, test]`
- **C54. Two kinds.** Core topic publishes, as they are: projection lists, sub-machine spans (open + closed), parts of live state, state bridge owns (UI state, C70; profiles, learned values, learning previews, C62a; associations, C62c; saved plans, planning results, stored sessions, C62d), or each feed's run inputs (its run snapshot in force, basis and plan choice, effective config). Analysis topic publishes one analysis's output. No topic value contains a signal. `[type]`
- **C55. Typed bindings only:** `bindState` (unit's output), `bindHistory` (projection list), `bindSituation` (sub-machine's spans), `bindLive` (part of live state), `bindInsights`, `bindJob`. Binding compiles only when source type matches topic's. Bridge's state + feed's run inputs (C54) published by module owning them, typed by their topic files, not through a binding. `[type]`
- **C56. Names follow owners.** Unit's topics carry its camelCase name as prefix (`battle-cards` owns `battleCards.*`); core topics carry no unit's name. `[gen: catalogue]`
- **C57.** Merged into C53.

### The bridge

- **C58. All I/O is in the bridge:** UDP + recording input, hosting runner, storage, job runner, hub + WebSocket, CLI, UI-state files. Rebuilds (C61), learning (C62a), planning round's replay (C62d), jobs run off thread applying frames; running session never waits for them. Ports + paths from environment (`PITWALL_WS_PORT`, `PITWALL_UDP_PORT` (comma-separated list, one feed per port), `PITWALL_UDP_HOST`, `PITWALL_UI_PORT`, `PITWALL_DATA_DIR`, `PITWALL_FIXTURES_DIR`). `[depcruise, review]`
- **C59. Recordings are the source of truth.** Every live session writes raw packets to `.pwrec` file, with its sidecars: effective config, run snapshots, track file, decisions, basis. Session's recording continues across bridge restarts: restarted run replays it, appends to it. User may end session's recording early by uiAction: run finishes as at session's end; bridge records nothing more of that session; its later packets ignored until another session starts. Session ends when its end signal's grace window has passed, whether or not another packet arrives. `[test]`
- **C60. Storage is a rebuildable cache of the logs.** SQLite holds every session's log per feed, keyed by session uid, weekend id, feed's player car; append-only; generic tables (facts by list, spans by sub-machine id): new sub-machine adds rows, not tables. Schema version changes only when storage layout changes. `[test]`
- **C61. Rules version.** Storage records rules version (glossary) that produced each session; computed, never kept by hand (C90). On mismatch bridge rebuilds that session from its recording before it is used: one rebuild service, one session at a time (C58); whoever needs a session waits for it or does without: confirmed basis (C62) enters engine only once current; running session never waits (its frames never held; goes on without stale session, C62); every other reader waits at its first read; nothing at bridge start. Exception: the offline rebuild (`pitwall reprocess`, refused while a bridge holds the data dir) takes `--workers n` (default 1): up to n sessions rebuilt in parallel worker threads; one writer stores each session's log whole, one session at a time (C24). The live bridge rebuilds one session at a time. Planning round replays its qualifying itself. Session whose recording replayed to its end and on which no session runs any more = complete, whether or not it ended by end signal. `[test]`
- **C62. Basis.** Car = same car across sessions when team + race number same. Storage keeps, per stored session, team + race number of every car slot (values from Participants). Session's basis = stored sessions it builds on. Once session's team known, bridge preselects it per kind (practice, qualifying; rule: `docs/specs/2026-11-22-basis-profiles-planning.md` §1). Session starts with preselection's current sessions (C61); stale preselected session rebuilt, enters by basis-chosen decision naming whole preselection once current, with frame current then, unless user has chosen a basis since. Bridge writes basis sidecar next to recording: `start` (sessions session started with), display only the preselection, and each basis session's final association (C62c) as bridge read it when that session entered the basis (at start, or by the basis-chosen decision naming it), with the record index it entered at; replay reads them from sidecar. User changes basis any time by basis-chosen decision (C76), naming sessions by session uid + weekend id, or none, per kind; each of team's feeds loads named sessions of its own player's seat (session feed has not stored = missing from its context). Basis enters engine only with every named session current (C61). `view.basis` → projections of basis named by newest basis-chosen decision in projection, else of session-start basis, each with team + race number of every car slot, its recorded final association, its start time and its session settings (AI difficulty, equal car performance, race laps) as stored; recording without basis sidecar has session's own weekend's earlier sessions as basis; basis session without recorded association → association from its slots alone (track's, each slot's team's, each compound's, each AI driver's profile; human frames none). No accumulator holds it (C31). **Rounds.** Round (glossary) holds its sessions whatever their weekend ids. Where race model speaks of a weekend (its weekend levels), it means the round. `[type, test]`
- **C62a. Profiles and learning.** Bridge owns profiles in `PITWALL_DATA_DIR/profiles/`: one per track, per team (car), per actual compound, per AI driver (game's driver id), one population profile each for tracks, cars, tyres and AI drivers, and driver defaults, created by bridge; one per person, created by user; no copies. Every entry declared by a unit for every profile of its type, or, when it describes what all of them share (their spread, a family value, a slope common to all), for the population profile holding it only; with key, unit, range, declared default (from track file or ratings file where they hold one, C62b), levels, estimator: measurement isolating it, earlier entries it reads, parent of each value per kind of profile (never used by resolution), pure functions `measure` (one session's statistic, using no value it reads), `combine` (associative), `subtract`, `estimate` (many sessions → value + spreads, applying read values and parents), `observe` (one session's statistic → that session's own value of each entry it concerns, with its spread and its sensitivities to the values it reads, or its counts and exposure); entries no measurement can isolate share one estimator, reason declared. Profile value holds value, total spread, own spread, sensitivities to values it read, provenance (sessions, fingerprints of values it read, game version, estimator version); resolved: override, else learned, else declared default. **Learning** manual: user picks sessions (and per profile, sessions it excludes), sees preview of every profile, saves all; one run fits every profile; bridge runs it in worker, reading stored projections (C28). Learning never reads a session of a round whose race is not stored complete; estimator order + which frames and sessions each learns from: `docs/specs/2026-11-22-basis-profiles-planning.md` §2. Learned value = user data: changes only when user learns again or overrides; flagged stale, never recomputed, when what it rests on changed (by fingerprint). Per-session statistics = cache bridge rebuilds freely. A population profile learns from the sessions of the profiles below it, each entry from the frames it declares. **Run snapshot:** once session's slots known, bridge resolves every profile (`docs/specs/2026-11-22-basis-profiles-planning.md` §2), reading no stored session, hands it to run with start association (C62c), named by fingerprint, written to snapshot sidecar next to recording with the record index it entered at; fixed for run. Until then `view.profiles` = `unknown('notApplicable')`; replay hands it over at the same record index. Profile edit or learning save while session runs → new snapshot, added to sidecar, named by snapshot-chosen decision (C76). Run snapshot in force = snapshot named by projection's newest snapshot-chosen decision, else session-start one. Replay reads snapshots from sidecar; key declared by code, missing from snapshot → its declared default; key no longer declared by code → ignored. **In a run** each estimator's refined value of a profile its roles name = its run-snapshot value updated by `observe` of each of round's other sessions in `view.basis` (each with its own session level, through entry's round level) and of this session (through entry's session level), τ as in run snapshot; population entries not refined; weekend evidence only from basis, history only from profiles; no session counts twice. Profiles, learned values, learning previews published as `profiles.*` core topics (C54). `[type, test]`
- **C62b. Track files and ratings files.** One track file per track id in `data/tracks/<trackId>.json`, one ratings file per game version in `data/ratings/<version>.json` (game's driver ratings); committed, produced outside pitwall. Bridge loads session's track file at session start; fixed for run, written as sidecar, also when session has no valid file (sidecar then records `notApplicable`); replay uses sidecar; recording without any sidecar loads committed file as live session does. Track without valid file → `view.track` = `unknown('notApplicable')`. Declared defaults of both files reach a run only through run snapshot (C62a); unknown game version uses newest ratings file, shown as such. Test validates every committed file against its type in `domain`. No module that can change log reads a track file or ratings file. `[type, test]`
- **C62c. Roles and the association.** Session's profile roles: its track, each car slot's car, each actual compound of session, each car slot's AI-driven and human-driven frames (which applies at a frame: C39). Population profiles fill no role: every run reads them. Once session's slots known, bridge builds start association: track's, each slot's team's, each compound's, each AI driver's one profile; for each slot's human frames, person that newest earlier association decision or correction for that seat (team + race number) named, else none (unassigned: role reads driver defaults' values); newest = naming made last (a decision's naming as its decisions-sidecar entry records it, with seat and time; a correction's as its file records it). User changes it any time by association decision (C76). An actual compound first seen in session after start association, with no role → bridge commits association decision naming its one profile, with frame current then (C76). After session user may correct its association; correction = bridge's data, never a fact of session's log (C24); session's final association (its correction, else its newest association decision, else its start association) = what learning reads, and what a later session's basis records of it (C62). `[type, test]`
- **C62d. The planning round.** Planning round = function of a qualifying (or shootout) recording, a practice basis of same team, race assumptions. Stored session's team = its player car's team; practice of another team rejected. Round plans that team's cars, qualifying's player car + teammate, each by team + race number (C62); its team, so its saved plans and last choice, = qualifying's, never a feed's. On uiAction, any time, bridge replays qualifying's recording in own engine instance to its end, runs planning job on it as of its end (its projection, situations at end, current run snapshot of every profile in place of its snapshot sidecar, with qualifying's final association (C62c), live state at end with race assumptions in place of its laps, race-length setting, race forecast and, for fresh sets, tyre sets; calculators job reads run on that view), with practice basis as its `basis` in place of recording's basis sidecar and basis-chosen decisions, each practice session with its final association (C62c) as of when round opens; race's starting point from one shared builder (C50); strategy analysis's job modules in job runner; result published as `plans.*` core topic, never stored, excluded from determinism hash. User saves round's slot choices as saved plan through uiActions; saved plans belong to team (C1a); bridge stores them in `PITWALL_DATA_DIR/plans/`. In race or sprint, choosing a saved plan commits its slots + active slot as plan decisions (C76), by race number; which round opens at each qualifying's end and which plan a race starts with: `docs/specs/2026-11-22-basis-profiles-planning.md` §3. Saved-plan edit changes nothing of a running race; plan decisions on race's own board stay possible throughout. Race's roles use profiles round names for them. `[test]`
- **C63. Registration by convention.** Features (`apps/bridge/src/features/<name>/register.ts`), topics, widgets, sub-machines each collected by generated index; no central lists. `[gen]`

### The UI

- **C64. One path in.** Data flows WebSocket → connection (topic store) → shell (panel) → display. Only `connection/` talks to bridge. `[depcruise]`
- **C65. Displays render.** Display formats values, applies emphasis + its presentation table, nothing else: no arithmetic beyond formatting, no fetch, subscribe or measure. Panel resolves display's declared data, passes it as props. `[review, depcruise]`
- **C66. Presentation tables.** Display reading a sub-machine's output or `raceMoment` holds pure `presentation.ts`: situation kind or moment → layout variant, visible parts, emphasis. `[test: completeness over what it reads]`
- **C67. One layout controller.** Shell's layout controller = only code switching active workbook or layout. Manual switches arrive as commands; automatic switches from switch rules in UI state ("SC layout while neutralised", a workbook per weekend phase), keyed on machine facts + `raceMoment`. Manual choice pins layout: rules pause until user unpins or session changes; top bar shows pin. `[test]`
- **C68. Presentation is centralised.** Numbers + units in `kit/values/format.ts`; wording in `kit/text.ts` + each widget's `text.ts`; colours + fonts as theme roles; state → role in `emphasis.ts`. No colour literal outside `theme/`. `[lint, test]`
- **C69. Folder rules.** `kit` imports only `theme`, `emphasis`, contracts package, `domain`. `shell` = only importer of `dockview-core` and, with gallery, of widget index. Widget imports only `kit`, `theme`, `emphasis`, own folder. Only gallery imports `gallery.ts` files. `[depcruise]`
- **C70. UI state is owned by the bridge.** Stored in `PITWALL_DATA_DIR/ui/`, published as `ui.*` topics, changed only by uiActions. Windows hold no persistent state. `[test]`
- **C71. Host-agnostic.** Everything host-specific goes through `Host`. `[depcruise]`

### Interaction

- **C72. Every user action is a command** in shell's one registry (`shell/commands/`). Palette, keys, menus, buttons invoke commands by id. Only shell binds keys: defaults + `keys.json`. `[test, review]`
- **C73. Two kinds of change.** Persistent change (UI state or decision) → uiAction to bridge; takes effect when bridge publishes it; window keeps no copy. Window-local change (focus, overlays, panel size, highlight, draft in input field) stays in window, rebuilt on reload. Text or number input commits one uiAction with its value; bridge validates it against its declaration (type, range), answers invalid value with rejection UI shows, never stores it. `[type, test]`
- **C74. What a widget may do.** Widget sends only uiActions its declaration lists, through its panel. Never changes link groups, layouts, workbooks or settings; any other click stays inside widget as local highlight. `[type]`
- **C75. Settings are declared once,** with type + default, in contracts package's UI types; stored by bridge, read through `ui.settings`. Setting affecting engine (realism) takes effect at next session start, fixed for session. No uiAction changes engine or analysis results within a session, except a decision (C76) and ending session's recording (C59). `[type, test]`
- **C76. Decisions are recorded facts.** Committed decision → uiAction to bridge. Scope per decision: plan + basis-chosen → team's feeds (team-scoped); association + snapshot-chosen → every feed of session (session-scoped). Bridge writes it to decisions sidecar of each feed in scope, hands it to each of their engines with that engine's current frame; each feed's decision recorder appends it (C10), so each recording replays alone. Feed joining its scope later handed newest decision per key (per car: newest plan decision per plan slot + active plan; basis; per role: association; run snapshot) at its first frame with its team (team-scoped) or slots (session-scoped) known. Replay or reprocess feeds sidecar back at same position in recording (record index), not at a frame id. Decision names, never carries data: basis → its sessions (or none); run snapshot → its fingerprint; association → profile role + profile or none. Choosing saved plan commits its slots as plan decisions (C62d). Flashback voids decisions like any fact (C27a). Analyses read decisions from projection. `[test: determinism]`
- **C77. Read-only toward the game.** Nothing in pitwall sends input to game. `[review]`

## 6. Work and verification

### Ownership

- **C78. Supervisor-owned.** `packages/domain/**`; contracts package except a unit's own topic files; engine core (`state/`, signals module, machine interface + registry, projection module, runner, step order); UI kit, shell, connection, theme, emphasis; every `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, root configs, generated indexes; `data/tracks/**`; `data/ratings/**`. Workers request changes in report; supervisor may delegate one named change to one agent. `[hooks, review]`
- **C79. The contract and the ADRs change only under C0.** `[review]`
- **C80. One worker per unit.** Unit kebab-case named. `PITWALL_WORKER_UNIT` grants its folders: analysis or calculator → `packages/analysis/src/<name>/` + its tests, its feature, its own topic files; display → `apps/ui/src/widgets/<name>/`; sub-machine → `packages/engine/src/situations/<name>/` + its tests. Its domain types = supervisor change. `[hooks]`
- **C81. Bottom-up, shared first.** Contracts first: types, topic files, unit ids, config declarations committed by supervisor before any test agent starts. Then sub-machines, calculators, analyses, displays. Anything two parallel workers would share built before both. `[review]`
- **C82. Two phases per task.** Test agent writes failing tests, commits them; implement agent makes them pass without touching tests or `gallery.ts`; supervisor checks `git diff <test-commit>..HEAD` on tests is empty. Test of deleted mechanism deleted with it; test of behaviour that stays ported, never dropped. Minor change = no task: wording or literal fix, test ported to changed type, one-line fix; supervisor makes it in one commit, tests + code together, runs tests related to it (`vitest related`) with typecheck, lint, depcruise before its merge instead of `pnpm check`. `[hooks, review]`
- **C83. Briefs and reports cite the contract.** Brief names clauses its task touches; report lists every contract gap. `[review]`

### Verification

- **C84. Real data only as segments.** Test on real data uses segment ≤ 1 MB (or one of ≤ 3 full-lap segments of ~8 MB), cut with `pwrec-cut` from normal session, targeting one behaviour. Whole recordings serve only whole-pipeline properties in acceptance suite. No test asserts a fact of a recording; time trial is no fixture. No test reads profile files, per-session statistics cache, storage or `PITWALL_DATA_DIR`: test needing profiles passes them explicitly (declared defaults or committed fixture file). `[review, test: the test setup points the data dir at an empty temporary directory]`
- **C85. Every transition is tested.** Each sub-machine's test file holds transition table, one row per declared transition and per join; completeness tests check both ways that rows and declared transitions match; one property test per sub-machine feeds random signal sequences, checks invariants (no undeclared transition, no throw, one open span per scope, contiguous spans). Recorded transitions covered by segment tests on produced span sequence. Adopting or widening a rule requires `pitwall scan-situations` output over every recording in report. `[test, review]`
- **C86. Required properties:** determinism; incremental = from scratch across rewinds; rewind exactness; shuffle within a step; projection only grows except at a void; reprocess = live; every estimator: `combine` associative, incremental = from scratch, `subtract` undoes `combine`, with no data of its own its estimate = its declared parent ± its spread; estimators recover known values from simulated data in order of their reads. `[test]`
- **C87. Required completeness tests:** transitions (C85), behaviour tables (C44), presentation tables (C66), guarded views (C41). Each = one generic test over its registry. `[test]`
- **C88. Test levels.** Worker runs only its task's own test files (its brief names them), one run at a time, + typecheck, lint, depcruise; never a broader run. Every broader run (tests related to a change, `vitest related`; budgets) = supervisor's, one at a time, before the task's merge. Supervisor runs `pnpm check` before every merge to main, except of a minor change (C82) and of a docs-only change (only `docs/**`, `CLAUDE.md`), which runs the docs test (`test/docs/agent-docs.test.ts`); a merge into an integration branch runs the tests related to it (`vitest related`) + typecheck, lint, depcruise. `pnpm test:ui` + `pnpm test:acceptance` at end of each sub-project; Stryker once at MVP end. Vitest's `Errors` line read as well as `Tests`. `[review]`
- **C89. The one review question: did this change violate the contract?** If not, review clean; naming, style, tighter tests are not findings. If yes, reviewer cites clause and decides: fixable within contract (finding, fixed in two phases before next task) or contract gap for user (C0). `[review]`
- **C90. Nothing keeps a version by hand.** Any change to a module that can change log changes rules version by itself and rebuilds stored sessions (C61), comment edit included. `[test: changing any such file changes the rules version; changing a file outside them does not]`
