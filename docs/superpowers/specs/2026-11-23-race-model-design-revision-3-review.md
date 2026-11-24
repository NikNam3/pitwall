# Race model design revision 3: review findings (2026-11-23)

Review of design revision 3 (`f347796a`): decisions R15–R21 (`2026-11-22-race-model-review-decisions.md` §3.18), the changes to the design, the math and `docs/specs/2026-11-22-basis-profiles-planning.md` §2, and draft contract change 7. Checked against the contract as applied (contract change 5 in C61, C62a), the entry catalogue on `race-model/integ` and the code. Scope: bad decisions, contradictions, and gaps that would leave design work to the plan again. Findings only; no fixes.

## Contradictions

**DR1. With no car level, live refinement counts a car's day twice, or breaks R17's own consequence.** R17 removes the car's session level: `C_c` "has a between-profile spread, no session level of its own", and each driver role's level, relative to the field, holds the car's day. C62a as applied refines every value a role names by "`observe` … of this session (through entry's session level)"; only population entries are exempt. `C_c` is no population entry and has no session level, so this session's team mean updates it as if it measured the long-run value, with a spread from laps alone. The car's day then lands in two places:
- in `C̃_c`;
- and again in both teammates' role levels, which are relative to the field.

If instead each role is observed against `C̃_c`, the teammate's slow day moves the other car's forecast. R17 states the opposite as what it gives up: "a teammate's slow car day does not move the other car's forecast". The same holds for every other entry left without a session level that a role names (track and tyre values).

**DR2. Revision 3 does not say which entries keep round and session levels, and the old per-value levels remain in the text.** R17 keeps two levels, the field's (`T`'s `W`, `E`) and each driver role's per kind of value. The following still define a round and session level for every entry that predicts a new session:
- the design's glossary entry **level** (line 90: "each entry's own levels `u_v,w`, `u_v,s`");
- §6's consequence bullets under the new R17 text (lines 201–203: "each such value … its `τ_v,S`", "each value's own `u_v,s`", "the Monte Carlo draws each `u_v,s`");
- §8 (line 225), §10 (line 287) and §12 (line 302);
- the math: §1.3 (line 53, "the τ pair per entry kind"), §4.2 (line 219) and §8.1 (line 365, "into `W` and `u_v,w`").

The binding entry keys and F8's catalogue on integ still generate level τs for entries R17 leaves without a level, for example `car-pace.offset.tauRound` and `.tauSession` (entry-keys lines 58–59), among the 93 generated τ entries. Two things are left open:
- which of the stop-time, fuel, burn-factor, racecraft, imperfection, tyre and track entries still have levels;
- what "wear per compound, relative to the field's wear level" means as a level of a tyre entry.

Plan 2's writer would have to decide this, which is the design work revision 3 set out to take out of the plan.

**DR3. Learning uses heavy-tailed session effects; refinement and the draw treat τ as a normal spread.** R17: in learning a session effect is Student-t. Contract change 5 (applied) makes refinement one closed-form update over observations with "τ as in run snapshot", and math §12 draws the session levels "from its τ". Neither the degrees of freedom nor the meaning of the stored τ (the t's scale, or its standard deviation) is stated. If a t scale is used as a normal standard deviation, live and pre-race spreads are too narrow: with df 3, the standard deviation is √3 × the scale.

## Gaps and costly omissions

**DR4. Age weighting has no game-version break.** Drift had one; R16's weight `0.5^(age / half-life)` counts only days. After a game update, a relearn takes the previous version's sessions at almost full weight (AI half-life 365 days), unless the user excludes each one by hand. "A value learned under another game version is flagged stale" changes nothing in use: the snapshot holds stale values at their stored spreads. Car, track and tyre values are unweighted, so a patch that changes car performance mixes old and new car pace in `C_c` with equal weight.

**DR5. Age weighting needs per-session statistics in every weighted estimator, and its reference point is not defined.**
- The weight depends on the newest session in the learn, so it changes whenever a newer session is added, and it can be applied only at `estimate`. The fixed-size statistics of the `normal`, `linear` and `rate` families, and `combine`d sums generally, cannot be reweighted afterwards. The design states how weights enter only for the pooled estimate (math §9.6).
- "Age in days to the newest session learned from" does not say whether "newest" is per profile or over the whole learn. Population estimators (τs, slopes, the rating family) solve every profile together, and a profile whose newest session is old (an AI driver who left the grid) weighs fully under the per-profile reading.

**DR6. The wet-lap rule leaves inter and wet values almost nothing to learn from.** R19: inter and wet values learn only from laps where slicks and inters run together.
- A fully wet race (no slicks) and a heavy-rain session on inters and wets teach them nothing, and mixed laps are a short crossover window. These values would in practice stay at their declared defaults.
- An inter's or wet's fresh offset is game-stated (`lapDeltaTime` on its sets) and needs no wet lap, yet falls under the rule.
- "No AI-driven car on inters or wets that lap" does not say whose lap: lap numbers differ by car (lapped cars, pit cycles).
- In an all-human lobby the AI condition is vacuous, so the cover R19 gives a wet start without rain is gone there.

**DR7. Naming by seat needs data the decision does not hold.** R20 and contract change 7 take the person from "the newest earlier association decision or correction for that seat (team + race number)". An `association` decision names its role by car slot (`ProfileRole`: slot 0…21, `decodeProfileRole`), not by seat. Mapping an earlier session's slot to its seat needs that session's Participants, which live in storage rows (`cars`), not in the decisions sidecar.
- A session missing from storage loses its namings. Contract change 7's "bridge data, no stored log read" holds for the log, not for storage rows.
- "Newest" is not defined between a correction made later for an older session and a decision in a newer session: by the time of the naming, or by the session's start?

**DR8. Without zero points, the wear levels separate only by their priors where a compound has few cars.** R17 keeps the field's wear level per compound and each role's level relative to it, with no zero point. Pace has 20 cars, so the field's level and the mean of the role levels split almost entirely by data. A compound run by two or three cars in a session has a field wear level and role levels that trade against each other, separated only by their τ priors.

## Leftover text

**DR9. Drift and multiple imputation remain in the design's own text.**
- Glossary **profile** (line 78): "exclusions and a drift value".
- §2 (line 139): "A new season or game patch goes through drift with its game-version break".
- §8 (line 227): "by multiple imputation or inflation".
- "The contract change" section (lines 344–345): drift in the glossary list and in the merged clause, and the human start association "reads the newest earlier session with human frames on the seat".

The domain type `Profile.drift` (F1, on integ) exists in code, and revision 3 does not say it goes.

## Review of the applied review (R22–R28, 2026-11-23)

The changes of `8d1bc7b3`: R22–R28 (review-decisions §3.19), math §3.2, §7.5, §9.6, the design's glossary, §2, §3, §6, §8, §10, §12 and the contract-change list, and contract change 7 as extended. They close DR1–DR9 as far as their own text goes. New findings only; no fixes.

**DT1. Race mode and the per-driver difficulty deviation are refined twice.**
- R24 exempts from refinement only the values whose session data a level holds: `car-pace.offset` and `wear-factors.tyre`. Every other unlevelled entry is refined live "as more evidence of its value".
- `driver-pace.raceMode` (`m_d`, the role's offset on race laps) and the per-AI-driver deviation of `driver-pace.difficultySlope` (`δ_diff·(D − 90)` at the session's one difficulty) are constants within a session. They are exactly confounded with the driver role's session level `u_d,s`.
- This race's laps therefore refine both the role's level and `m_d`, and a role's day is counted twice, the same fault DR1 named for the car. The field's `E` and `δ_diff·(D − 90)` behave the same way for `T`.

**DT2. R24 removes the session spread from every entry but two, which is more than R17 decided.** R17 dropped the car level and the zero points. R24 adds "no other entry has levels": stop time, lane loss, base burn, burn factor, hazards, pass difficulty, racecraft, imperfection, tyre pace and warm-up, and wet values lose their round and session τ, and their sessions count as exchangeable. That changes two things:
- **Learned spreads:** these values' spreads count laps (or stops, events), not sessions. Math §4.3's third spread (`τ² + SE²`, predicting a new session) no longer exists for them, which is the reason revision 2 had added "a session level for every entry that predicts a new session" (second outside review).
- **Live refinement:** it updates them from this session's data at lap-level precision.

Where such a value does swing between sessions (pass difficulty with a safety-car-heavy race, a driver's mistake rate on the day), forecasts and the Monte Carlo come out too narrow, visible only in coverage.

**DT3. Age weighting against the whole learn makes a profile's value depend on which other sessions are in the learn.** R26 measures age "to the newest session of the whole learn". A uniform factor on all of one profile's sessions cancels between them, but not against its parent prior. So the same person, with the same own sessions, gets two different values:
- learned alone (one-profile learning, newest = their own last session): unweighted, tight;
- learned in fit-everything with recent AI sessions: their last race 6 months back has weight 0.25 (90-day half-life), a year back 1/16, so the value shrinks toward the default human.

The same holds for an AI driver against the AI population.

**DT4. ν is not recorded with the values it shaped.** R25: ν is a pipeline hyperparameter (default 4), "the same in learning, refinement and the Monte Carlo". The stored τ is the t's scale, so its meaning depends on ν. The half-lives are recorded in provenance (R16), but ν is not stated to be, neither in the value nor in the run snapshot. A change of ν reinterprets every stored τ: with the same scale, ν 4 → 10 shrinks the predictive sd from 1.41·τ to 1.12·τ, and nothing is flagged stale.

**DT5. "The naming made last" needs a time the records do not hold, and the seat changes the log's types.**
- R27 orders namings by "bridge time of the commit or the correction". A recorded decision holds only its record index and the decision (`RecordedDecision = { recordIndex, decision }`, `apps/bridge/src/pipeline/decision-sidecars.ts:18`). Its time is the recording's receive time at that index, so ordering namings reads each candidate recording, or needs a new sidecar field. `AssociationCorrection` has no time either.
- Adding the seat to the `association` decision (C76 as amended) changes `DecisionRecord` in `packages/domain/src/records.ts`, a file in the rules version's walk. Every stored session becomes stale and is rebuilt, and the decisions sidecar's format changes.

## Review of R24a, R25a, R27 (amended), R29–R32 (2026-11-23)

The changes of `4d1175aa`, `0b5b132f`, `d16e46f3` and `cd77f1dd`: math §3.2 rewritten (levels for every predicting quantity, only levels move), R29 (one feed), R31 (wet learning cut), R32 (round levels kept), the decisions-sidecar entry for namings, and contract change 7 without its C62a amendment. DT1, DT2, DT4 and DT5 are closed as far as this text goes. New findings only; no fixes.

**DU1. DT3 is not answered.** Age is still measured to "the newest session of the whole learn" (R26; math §9.6 line 466; design glossary and §9). The same profile, with the same own sessions, still gets a different value learned alone than in fit-everything. No decision of R22–R32 addresses it.

**DU2. Math §3.2's level table does not cover every predicting entry.** It assigns levels to pace, wear, fuel burn, passing, stop time, lane loss, SC and VSC rates, big mistakes, retirements and imperfection. It names as level-less: the car, race mode, the difficulty terms, the tyre's wear factor, rating slopes, tyre pace and warm-up, and the populations. Several entries are in neither list:
- track evolution and the fuel effect (`track-evolution.*`);
- the in-lap share (`pit-loss.inLapShare`);
- the stop noise σ_stop (`pit-stop.noiseMs`);
- the loss per % wear (`tyre-pace.lossPerPct`);
- the SC and VSC durations (`race-hazard.scLaps`, `.vscLaps`);
- the neutralised burn and wear (`fuel.sc`, `.vsc`, `wear-terms.neutralised.*`).

Track evolution matters most: a session's rubbering rate is a slope over laps, not a constant offset, so `E` cannot hold it. Under "only levels move" it then never follows this session, and the lap forecast drifts through the race whenever this session's evolution differs from the learned one.

**DU3. Which spreads a level's prior carries is not stated.** "A refined value is its learned value plus its levels", and the values inside a levelled quantity are not refined. For lane loss the text says the session value's prior is the wide value itself (±4 s), so the first stop moves it almost all the way. For a driver role it says nothing:
- Pace is `C_c + p_d + m_d + δ_diff·(D − 90) + u_d`. If the role level's prior is only `0 ± τ_d,S` (≈ 0.4 %), a car or person whose value is still a wide declared default cannot be corrected by this session's laps.
- Examples: a new team such as My Team (41), or a person's first sessions, whose `p_h` has a wide spread. These forecasts stay biased all race.
- If instead the prior carries every unrefined value's parameter spread, the text should say so for every levelled quantity, not only for lane loss.

**DU4. "Flagged stale under other hyperparameters" has no reference.** R25a: a value learned under other pipeline hyperparameters (ν, the half-lives) is flagged stale. The half-lives are "changeable in the preview" per learn (R16), so there is no single current setting to compare with. Against the defaults, every value learned with a changed half-life is stale from the moment it is saved. Against the last learn's setting, one learn with another half-life flags every other value.

## Review of R33, R34 (2026-11-23)

The changes of `67fab811`: R33 (learning always fits everything), R34 (the three-kind rule, every entry classified in math §3.2), and contract change 7's C62a learning wording. Checked against the catalogue on `race-model/integ`: every non-τ key there is classified, so DU2 is closed. R33 closes DU1, and with every value from one run sharing its hyperparameters, DU4 too. New findings only; no fixes.

**DV1. DU3 is not answered.** Math §3.2 still states a level's prior only for lane loss ("a session value whose prior is that wide value"). For a driver role's pace level, where the kind-2 values inside it (`C_c`, `p_d`'s parent, race mode, the difficulty terms) are not refined, it does not say whether the level's prior carries their parameter spreads or only `τ_d,S`. Under the second reading, a new team (My Team, 41) or a person on a wide declared default cannot be corrected by the race's own laps.

**DV2. R34's premise that the per-input terms separate does not hold within a stint.** R34: terms multiplying different inputs (lap progress, fuel, wear %, a set's age) "are separable from the offsets and from each other, so each has its own level".
- Within one stint of a race, evolution, fuel (falling linearly) and wear % (rising linearly) all run with the lap number. Their session levels are then identified only as a sum until a stop resets wear.
- γ against evolution never separates in a race. That is the stated reason for their block (design §8, math §8: "in a race fuel and evolution both run with the lap number"), which R34 now contradicts.
- Live, the three session levels trade against each other through their priors during the first stint. The split decides the strategy: a high wear-loss level and a high evolution level predict opposite second stints, because wear resets at a stop and evolution does not.

**DV3. Under R33, age weighting pulls every long-inactive profile toward its parent.** With one run and its newest session as the age reference, a profile whose own sessions are all old has all of them down-weighted against its parent prior. A person who last raced a year ago has a weight of about 1/16 per session at the 90-day half-life, and reverts nearly to the default human, though no newer session of that person exists. The same happens to an AI driver after a season out at the 365-day half-life. Math §9.6 describes the weights as old sessions against new ones; whether reverting an inactive profile to its parent is intended is not stated.

**DV4. R33 changes the learning flow the approved mockups draw.** `docs/design/race-model/learning-preview.html`, approved 2026-11-22 as drawn, shows learning previews of one profile, a person and the car block, with the session columns following one selected entry. One run that previews and saves every profile (about 70) needs a flow that the mockups do not show, and M9 is to build the panel from them. Every learn is now the full run, the fit-everything budget, also after a single new race of one person.

## Review of R35–R37 (2026-11-23)

The changes of `4f8b23d0`, `d04c9a94`, `c6588ebc` and `034c6754`. DV1 is closed by R35, DV2 by R36 (fuel and evolution one term, loss per % game-stated, with a stated fallback), and DV4 by R37 (the learning-run flow, mockup approved). **DV3: not an issue (user, 2026-11-23).** Two new findings; no fixes.

**DW1. Math §12 still draws the parameter uncertainty a second time.** R35 makes a term's starting point in a run its learned value's **total** spread (every kind-2 value inside it, through the chain covariance), widened by its level spreads, and says "the Monte Carlo draws from the same start (§12)". Math §12 is unchanged: it draws the learned values first (`v̂_i + Σ s_ij·(draw_j − v̂_j) + σ_own·z`, which is their total spread), then each level "from its τ, given what the session has already shown". If that level is drawn around a start that already carries the total spread, the parameter uncertainty enters twice, once in layer 1 and once in the level's start. If not, §12 does not draw from R35's start.

**DW2. R36's joint level update has no owner under C43 and design §10.** R36: "Kind-1 levels of one formula are updated jointly: one joint update over the session's observations of all its terms, their covariance kept". The lap formula's kind-1 terms belong to different estimators of different units:
- the field level `T` (`session-levels`);
- the fuel-and-evolution term (`track-evolution`);
- warm-up per compound (`tyre-warmup`);
- each driver role's pace (`driver-pace`).

C43 has a refined value "computed only by estimator of unit declaring entry". Design §10 has "one owner per estimator", and C62a as applied has "each estimator's refined value … updated by `observe`". A joint update across them is none of those estimators: it is either a block across units (no block lists them, and design §8 says "no joint solve lets values trade against each other") or a computation the contract gives no owner.

## Review of R38, R39 (2026-11-23)

The changes of `a29ab202`. DW1 is closed by R39 (two layers; the level's prior is its own τ given the drawn values, so parameter uncertainty enters once) and DW2 by R38 (each level from its isolating measurement, no joint update). One finding; no fixes.

**DX1. The read direction between the field's `E` and the driver role levels is not stated, and reading both ways is a cycle.**
- R38: "The levels read each other's session values", and a driver role's level is observed "against the field (`E` is the field's mean)".
- Design §8's chain has `T`'s block (`session-levels.levels`, whose session level is `E`) reading every value above it, including the driver deviation `δ_d` (`driver-pace.offset`), "with every offset fixed".
- If the role level reads `E`'s session value and `E` reads the roles' session values, the estimators read each other, and so do their refined calculators: the registry rejects the cycle (`packages/engine/src/calc/registry.ts`, review A3).
- It works only one way round: `E` reads the drivers' learned values, and the roles read `E`'s session value; or a role is observed against the field mean of the same laps without reading `E` at all. The spec says neither.

## Review of R40, R41 (2026-11-23)

The changes of `e333ad2c` and `f0d8a54b`. DX1 is closed by R40: drivers are measured against the leave-one-out field of the same laps, `E` from learned values, warm-up after `E`, and no level reads a later one. Three findings; no fixes.

**DY1. Drive-throughs leave no record, and are not the lane loss a stop has.**
- The pit-stop recorder records no drive-through: "a pass through the pit lane, a penalty visit with no stop … are none" (`packages/engine/src/recorders/pit-stops.ts`, `leftPitLane`). R41 counts them as lane-loss data, so a recorder change is needed: a log-path change, so a new rules version and a rebuild of every stored session. The spec does not mention it.
- A drive-through has no box approach and release. A stop's lane loss minus its stationary time includes braking into the box and pulling away. A drive-through at the limiter does neither, so it reads low as a stop's lane loss, and most on the tracks with few stops R41 means it for.
- Stop-gos keep the approach and release, but are recorded like a time-penalty stop (`penaltyServed: true`). Telling the excluded time-penalty stops from the included stop-gos needs the served penalty's kind from the penalties list.

**DY2. A forecast needs a rule for when the front wing is changed.** The stop cost adds `repair_d` "if the front wing is changed", and learning finds repairs from damage before and after. A forecast stop has no after. Whether the game will change the wing at a future stop (a damage threshold, a setting, the AI's or the player's choice) is not stated, so the simulator and the strategy cannot tell which stops carry `repairMs`.

**DY3. "The same laps" is not defined outside a race.** R40 measures a driver role against the field mean of the same laps. In a race, lap N is roughly one time for the field. In practice and qualifying, cars run their laps at different times, with different fuel and programmes, so lap numbers do not align. The basis's round levels come from exactly those sessions (R32). R23 defined "that lap" by frames for the dry rule. For the field comparison, neither a time window nor a frame rule is stated.

**DY2, user (2026-11-23):** whether a stop changes the wing is the driver's or the engineer's decision, so it belongs to the damage strategy: deferred strategy item 27, where a stop's policy may carry a repair. Not a gap of this design. What remains is one sentence in R41: `repairMs` is applied only to a stop whose policy says repair, and until item 27 exists no forecast stop does.

## Review of R41a, R42 (2026-11-23)

DY1 is closed by R41a (drive-throughs and stop-gos are not lane-loss data). DY3 is closed by R42: laps are residuals against each car's learned prediction, and the field reference is the other cars' clean laps in a race-clock window, in every session kind. No new findings. One open edit: the DY2 sentence is not yet in math §2.4 (line 107 still reads "`repair_d` if the front wing is changed"). It should say that `repairMs` applies only to a stop whose policy says repair (deferred strategy item 27), and until then to no forecast stop.
