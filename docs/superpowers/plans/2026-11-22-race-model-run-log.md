# Race model on profiles: run log

One sub-project, integration branch `race-model/integ`, three plans written one after another (decision R13 and the split of 2026-11-22). Progress page https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt (`docs/superpowers/plans/race-model-progress/`); dependency graph https://claude.ai/artifact/9YB2aeARC9AJL9LpPHWQMT. Ledger (briefs, reports, launcher; gitignored): `.superpowers/sdd/2026-11-22-race-model/`.

| Plan | Document | Status |
|---|---|---|
| 1 Foundation | `2026-11-22-race-model-plan-1-foundation.md` | **approved by the user 2026-11-22, go given**: implementation starts in a fresh session |
| 2 Estimators, consumers, checks | written at Plan 1's ready marker from `2026-11-22-race-model-handoff-plan-2.md` | **ready to be written** (ready marker reached 2026-11-22) |
| 3 Integrate, migrate, accept | written at Plan 2's ready marker | – |

## Tasks

| Task | What | Commits | Review |
|---|---|---|---|
| F1 | types and contracts (supervisor, delegated) | 084f28f6, review fix 7e15c655 | 3 findings, fixed: C39 `view.profiles` is a `ProfilesView` (association at the frame, named + population profiles only), not the whole snapshot; C41 guard pinned by M1's test; C1a/C76 `profiles.association.set` gains `feedId` |
| F5 | ratings file `f1-25-2025` (20 drivers, ids from Participants, cross-checked with the PDF; EA table 2026-05-20), loader, depcruise rule | 4f9986fc, b9021307, merge dc2ad3d3 | clean |
| F7 | stretch helper `shared/pit-stretch` | test 9ebccffd, 966db599, fix d4fc7b02, merge 877157a8 | clean (supervisor fix before merge: the owners guard, C43: uses `lap-classes`' `isNeutralisedLap`) |
| M2 | statistic families `shared/estimation` | test a2508732, 9e43968e, merge d34fd2c9 | clean |
| F4 | forecast-score breakdown, coverage, PIT bins | test eabb7912, ea740608, merge c1a0db15 | clean |
| F2 | storage schema 8: driver id per slot (NULL for 255 and for a slot without a participant), start basis, `finalBasisInputs`; schema 7 migrated in place, sessions stale until rebuilt | test d0bbd43d, port 300565a2, d801a185, fix 3dc3c772, merge 7669e70d | clean; note: a caller of `finalBasisInputs` makes the session current first (C61) |
| M1 | `view.profiles` (`ProfilesView`), `profilesOf`, roles helpers, estimator registry, `checkEstimator` | test 402e88a5, 7c06a00a, readers 062e9765, merge 15d1e6d2, review fix 4978d703 | 1 finding fixed: C26, `driverRoleAt` takes membership from `situationAt` |
| M3 | slices, rounds (sprint rounds merge, open until every race complete), conditions, `finalBasis`, `feedOf` | test 1750b534, f8456545, `stopCondition` e2badb8b (supervisor), merge 09590aa9 | clean |
| F6 | mistake detector `mistakes` (incremental) | test f124267e + 40761b68, b43c386c, guard 9d595d73, C26 fix 2e6488fd, merge a01d3f1f | clean (fix round 1 before merge: span coverage from `spansOverlapping`, C26) |
| F8 | entry catalogue (157 entries), `ZERO_POINTS`, skeletons, entry-keys document | 2239d670, merge 13cc6da2 | clean; notes for Plan 2 in the handoff |
| M4 | profile store, files, defaults, resolution, validation, stats cache, `profiles.*` publishing and action routing | test 7a8b26a0, 901639f4, merge 3f06f931, wiring 9c555773 | clean; notes for M5 in the handoff |
| M11 | held-out check harness, `pitwall profiles check` | test 3e933c5a, registration 8889a492, 8164d634, merge 71541713 | 2 findings (C62a rounds from every row + sidecars; C3 `Known` for n = 0), fix round running |
| H1 | handoff for Plan 2's writer | `2026-11-22-race-model-handoff-plan-2.md` | ready marker reached |
| F3 | garage panel mockups, **approved by the user as drawn** with the five recommended answers | 7490e8d9, merge 69c75dd2 | docs only |

## Rulings and user decisions

- Ruling (run): F8 Q1–Q6 (a): AI-only driver entries have one unsuffixed τ in `driver:ai-population` (one family τ for the rating slopes left to E6's brief); the track files' `pitLossMs` are real-F1 totals, so lane-loss defaults are wide (±4 s green, ±9 s SC/VSC); `race-hazard.sc|vsc` research defaults, shape for E15; wear in factor units; a neutral default without a natural nothing = mid-range ± range/4; every τ default neutral, research τ only as expected values. M4: a declared default has df 0 (estimators take it as a normal prior); every stored non-null driver id counts as an AI driver.
- Ruling (run): M1: roles helpers take a `MembershipSource` (open spans count); a track-null association decision is ignored by the engine and rejected by the bridge (C73); `chainOrder` throws on an unregistered read. M4: `resolvedFrom` 'override' when any part is overridden; a broken profile file rejects changes; file-based `field` = dot path (`defaults.pitLossMs.green`) or `DriverRatings` field name; `against` = `id[@version]` tokens checked on open; session refs checked by shape until Plan 2. F6: the owners guard allows `mistakes`' own per-segment reference; the finished phase gives no entries (per-car finished/cool-down spans when a reader needs them). M3: `stopCondition` sums `lap-classes`' new `neutralisedMsByKind` over in- and out-lap.
- Ruling (run): M3 `finalBasis(startBasis, decisions, ownWeekendEarlier: { ref, kind }[], kind)` (a bare `SessionRef` cannot tell practice from qualifying); M3's conditions use `lap-classes`' helpers, never `scShare`/`vscShare` (owners guard, C43). M2: `linear` takes τ_S, τ_W as inputs (grid in Plan 2), sessions carry their round, Huber cutoff k·σ, τ grid = prior ± 8 log-sd. F2: `startBasis` on storage rows only; every migrated session stale, also one without a recording; `finalBasisInputs` callers make the session current. F4: a case's compound on an out-lap record is the old set (what was known; follow-up); coverage and PIT stay empty until a sampled forecast. F6: a loss's `at`/`frame` = the segment's closing crossing; the supervisor added `mistakes` to the analysis index and the incremental rewind property.
- Ruling (run): after F1's review, `EngineView.profiles: Known<ProfilesView>` (`{ snapshot, association, values }`, C39); M1's `profilesOf` applies the projection's association decisions; `profileFor(view, role)`. F4: a case is sliced by the newest lap record at its predict frame; an unnamed slot is `car <id>`. F7: the helper applies `currentCrossings` itself (C25).
- Run note: the machine rebooted at ~16:15 mid-run; F4/F7 test commits survived, F2/F6/M2/M3 test phases resumed from their uncommitted work, F5's `pnpm check` reruns.
- Ruling (run): F5's id 10 seen as HULKENBERG and HÜLKENBERG is one driver, not a pairing conflict; names compared normalized (NFD, marks stripped, uppercase); the file keeps the game's majority spelling.
- Ruling (run): F1 kept the plan's name `SessionKind` and narrowed the SP4.3c one-vocabulary guard to "declared only in `domain/profiles.ts`"; F1 added the `notYet` action outcome (contract version 16).
- Ruling (run): F2 migrates a schema-7 database in place and marks its sessions stale, so they rebuild on first use (C61); M1's test phase writes `checkEstimator` whole (test/support is read-only in implement), taking the zero points as an argument (C1); M3: rounds sharing a session merge, open until every race in it is complete.
- User, 2026-11-22: **Plan 1 approved as it stands; go for implementation**, started in a fresh session (this session is cleared).

- Plan review 2026-11-22: the parent tables now name the zero points (`wear-factors.driver` → `ai-wear-1`, `race-interaction.racecraft` → `ai-racecraft-0` for AI drivers; `wear-factors.trackCorrection` → `track-wear-1`; `car-pace.offset` → `car-sum-0`), never the population's learned value of the key (which would lose the frame); the fairness guard allows a zero point like `rating` for AI drivers; an F8 test keeps the tables and `ZERO_POINTS` in step.

- Plan review 2026-11-22 (refines the ruling below): an exact mean zero point only for the cars (Σ C_c = 0 over `f1-25-teams`, the set of the session's game version: car offsets and T are otherwise inseparable); the AI drivers' wear factor (1), racecraft (0) and the tracks' wear correction (1) are zero points as parents (`asParentOf`), not averages: a new profile sits at the zero point ± τ_between and moves no other; learned values average about, not exactly, the zero point.

- Plan review 2026-11-22: mean-over zero points average over a fixed, versioned reference set (`f1-25-teams`, `f1-25-2025-grid`, `f1-25-calendar`), never over every profile of a kind (which grows as M4 creates profiles); profiles outside the set are measured in its frame; values record the sets in `against`, and a different set flags them stale.

- User, 2026-11-22: **the amended default rule** (replaces "never cite our research"): (1) a declared default may use our research, source in `from`; (2) its spread covers how much the profiles it serves may differ, AI against human included, plus between-session/round variation, never the research's standard error (AI-only research = humans unknown, wide; stop time 3.32 ± 1.0 s); (3) `expected` stays for the checks; (4) the rediscovery check learns once from neutral starting values (`--from-neutral`, M11; Plan 2 checks; Plan 3's first learning).

- Plan review 2026-11-22: zero points are constraints defined in one place (`ZERO_POINTS`, F8; design §6), never stored values or declared defaults; parents may point to one (`{ zeroPoint }`: exact, spread 0, so no data → zero point ± τ_between); `checkEstimator` checks every estimator keeps its zero points exactly. The `definition` default kind is gone; spread 0 only on ratings-file defaults.

- Plan review 2026-11-22: "no data → parent" is exact: value = parent's value, total = √(τ_between² + parent's total²), own = τ_between, sensitivity 1 to the parent (rating parents: β·(rating − r_ref), sensitivity rating − r_ref); root parents: declared default ± its spread. Written into M1's `checkEstimator` with three numeric tests.

- Plan review 2026-11-22: the spread between profiles of one kind (what an estimator shrinks with) is its own entry too: `<key>.tauBetween` in the type's population, for drivers `.ai` and `.human` (the human one wide); declared from `levels.between`, which every entry with a non-root parent has.

- Plan review 2026-11-22: each level's τ is its own population entry with its own key, never stored inside a value: `<key>.tauRound`, `<key>.tauSession` in the type's population; driver entries `<key>.tauRound|tauSession.ai` (AI driver population) and `.human` (driver defaults). `ProfileValue` loses its `levels` field; estimators read τ from the snapshot.

- User, 2026-11-22: **contract change 4 approved and applied**: a value's parent belongs to its estimator (`Estimator.parents` per profile kind; C86: no data → declared parent); the profile tree says above/below (`profileAbove`). Plan 1: entries lose `parents`/`parent`, `parentOf` goes, the fairness guard and the no-data property move into `checkEstimator` (M1), F8's parent tables become the entry-keys document's specification for Plan 2's estimators. Supersedes the parent rulings above.

- Plan review 2026-11-22: a parent is a full reference (profile or `self`, and a key), `rating`, or null; tyre kinds split into slick, inter, wet; population entries may have a parent. Rows: slick → `tyre:population` · same key (the family value); inter, wet → null; a track's per-compound wear correction → self · its overall correction (new entry `wear-factors.trackCorrection`); an AI driver's own difficulty slope (`driver-pace.difficultySlope`, renamed from `difficultyDeviation`) → `driver:ai-population` · `session-levels.difficultySlope`; rating slopes → self · `rating-slope.family`.

- User, 2026-11-22: **never hardcode what we have learned.** Declared defaults come only from outside pitwall's own learning (committed files, game statements, definitions/zero points, literature) or are neutral with wide spreads; our research numbers become each entry's `expected` value, which Plan 2's checks and Plan 3's first learning must rediscover. F8's Step 0 (measuring human values for defaults) is dropped. Supersedes the stop-time default (3320 ± 1000) and the human-default spread rules above.

- User, 2026-11-22: **one declared default per entry**; differences between AI drivers and humans are learned (driver defaults from human frames, the AI driver population from AI frames), never declared. Corrects the R14 note above that put 2.5 s and 3.32 s into the declared defaults: stop time has one default (3320 ± 1000 ms, AI-only source, wide). The only extension: a declared default may name a field of a committed file (track file per track, ratings file per AI driver), as C62a/C62b already say.

- User, 2026-11-22: human values may default to AI numbers but must stay learnable: spread 0 only on zero points and game-stated values; AI-sourced human defaults carry wide spreads; human τ never defaults to the AI τ (AI drivers vary far less), own wide prior; between-person τ wide (2–3 persons). F8 Step 0 measures the human values (research 26 §7d); guard tests in F8; M2 tests a 2-group τ stays wide; Plan 2's E2/E10 checks split AI and human.

- User, 2026-11-22 (R14): stop time per driver profile, learned per profile, parent per kind: AI driver population 3320 ± 50 ms, driver defaults 2500 ± 100 ms (humans 2.5 s in 99 % of stops). Supersedes R3-Q3's pooling. Known limit: stop time is the game's behaviour by who drives, so a person's profile put on AI frames would predict 2.5 s.

- User, 2026-11-22 (after review findings on driver populations): **parents written out, not inferred.** Every each-entry declares its parent per profile kind (math §4.2 row by row), every population entry its holder and frames; `pooled`, `driverFrames`-for-populations and the nearest-holder search are gone; `parentOf` is a table lookup. The fairness guard (F8 test): a driver entry's AI and person parents take one of three shapes (pooled; each kind's own population; rating-based for AI with driver defaults for persons), `frames: 'ai'` only on the game-input list, every τ paired across kinds. Supersedes the two rulings below on `driverFrames`/`pooled`.

- Plan review 2026-11-22: driver each-entries declare `pooled` (stop time: true, R3-Q3); which profiles hold an entry's population value follows from the declaration (`holdersOf`, M1), and a profile's parent for an entry is the nearest profile above it holding the key (`parentFor`, M1; the store's `homeOf` uses it). No key name is special-cased.

- Plan review 2026-11-22: the store resolves override → learned → declared default only (C62a); a parent's value enters only through the owning estimator's refined value (C43; no data: parent ± τ, math §4.3), so a new AI driver races at the population value from Plan 2 on while its file shows the declared default. Which profile is a parent: `parentProfileOf` in the domain (F1), structure only.

- Plan review 2026-11-22: the estimator interface follows math §8.1 again: no `profileType` (each entry carries its type), `measure` gives one statistic per session, `estimate` returns every profile it concerns at once (`ProfileValues`), so a block may span profiles of different types (the levels block: T per track, τ_W in the track population, δ_diff in the AI driver population). The statistics cache holds one statistic per estimator and session; the held-out check reports per profile and entry.

- User, 2026-11-22: **contract change 3 approved and applied**: driver defaults (the renamed default human) is the root of the driver profiles, parent of every person and of the AI driver population; pooled values (stop time, R3-Q3) live there; each τ declared per population, never pooled. Plan 1: `driver:defaults`; one pace entry `driver-pace.offset` for every driver (E7 = the car block only, E11 = driver pace on AI then human frames); race mode for every driver; `driverFrames: 'ai'` only for the ratings, the difficulty deviation and the AI slopes.

- User, 2026-11-22: **contract change 2 approved and applied**: population profiles (track, car, tyre, AI driver; the default human = the human population's, created by the bridge) hold what every profile of a type shares and are the parent of its entries (`docs/superpowers/specs/2026-11-22-race-model-contract-change-2-population-profiles.md`). Plan 1's F1, F8 and M4 adapted.
- Plan review 2026-11-22: M3's `sliceOf` needs M1's role helper; M3's implement phase waits for M1's merge (tests in parallel), M1 adds `roleFramesOf`, and M3's brief forbids its own role logic (C39).
- Plan review 2026-11-22: F5's driver ids come from the game's Participants packets in the stored recordings, cross-checked against the PDF's appendix (the struct `.txt` has no names); any conflict goes to the user; all twenty 2025 drivers rated from EA's table (`ratings.py` lacks Russell and Antonelli); a test pins the pairing on the committed fixtures.
- Plan review 2026-11-22: entry keys are the catalogue's (F8), binding; the design's and math's names are descriptive (notes added there); F8 writes `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` (name → key) and Plan 2's briefs cite it. Ratings keys `ratings.*`, owner unit `ratings`, estimator `ratings.game-stated` (never learned).
- Plan review 2026-11-22: profiles for every team, track and AI driver a session can name (C62a), not only teams 0–9: on open from storage, and `ProfileStore.ensureFor` at session start (called by M5 in Plan 2). User: unify the storage input: `stored: () => { trackIds, teamIds, aiDriverIds }` replaces `storedAiDrivers`; both paths create through one idempotent function.
- Plan review 2026-11-22: missing profile values carry a reason (C3): `ProfileValue.value` and declared defaults are `Known<number>` (`at` 0; `notApplicable` no source, `insufficientData` too little or never-varying data), not `number | null`.
- Plan review 2026-11-22: driver entries declare `driverFrames: 'ai' | 'human' | 'both'`: for population entries which driver population holds them (both = each its own value, never mixed); for each-entries the frames they act on and learn from, still declared for every driver profile (C62a; any driver profile may drive either kind of frames, design §3). M4's `homeOf(entry, profile)` is the one place that decides where a value resolves and is saved.

- Plan review 2026-11-22 (finding 1): profile data names sessions by `SessionRef` (uid + weekend id), never `StoredSessionRef` (includes the feed; old mechanism); only the statistics cache records the feed. Fixed in the plan before F1.
- Plan review 2026-11-22 (finding 3): the view's new `profiles` field ripples into the bridge pipeline and ~30 test files outside M1's scope; F1 makes the ripple as a C82 port (`SchedulerInput.profiles: … | null`, bridge passes `null` until M5, every view `unknown('notApplicable')`); M1 only replaces the stub. The engine never builds a declared-defaults snapshot (C1: declarations live in analysis); the bridge does (M5).

- User, 2026-11-22: one sub-project, three plans; the session is cleared between plans, so each plan ends with everything written down (handoff file); a progress page with one bar per plan and a ready marker for the next plan's writing.

## Follow-ups (not built)

- **For the user:** a lane-loss field (not the real-F1 total) in the track files (`data/tracks/**`, made outside pitwall), so `pit-loss.laneMs.*` can default from the file with a tight spread.
- Speed: `mistakes.work.test.ts`' C31.1 from-scratch test takes ~5 s and times out under load; profile the from-scratch path to a target (never raise the timeout).
- If a display ever shows both `incidents`' time loss and `mistakes`' loss for one mini-sector, C43 needs a ruling on which is the loss.
- F4: the slicer may use a confirmed lap record appended after the predict frame (it describes the crossing, C25/C26); whether design §13 wants the provisional record there is open. On an out-lap record the compound is the old set.
- Reading one feed per session (`feedOf`) loses what only the other feed sees unhidden under realism (its own player car's values, C8). A per-car choice of feed (each car from the feed whose player car it is) would recover it; it changes no saved reference (profile data uses `SessionRef`). Decide in Plan 2 with learning (M7).

## How to resume

Read `docs/superpowers/plans/2026-11-22-race-model-plan-1-foundation.md` "How this plan runs", then this log's Tasks table and `.superpowers/sdd/2026-11-22-race-model/status.tsv`.
