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
