# The race model on profiles: review and decisions (2026-11-20 to 2026-11-22)

Status: working record, not approved design text. It keeps everything the user and Claude found and decided while reviewing the draft `2026-11-20-race-model-profiles-design.md` (commit `0a6f3fad`), so nothing is lost before that draft is revised. The revision happens after the spike (§7) and needs the user's explicit approval; the contract change follows it (C0).

Companion documents:
- `2026-11-22-race-model-math.md`: every formula and structure decided here, in one place.
- `docs/research/24-grey-box-literature.md`: the literature review the user asked for (2026-11-21).
- `docs/research/25-ai-drivers-ratings-difficulty.md`: the data checks (AI teammates, ratings, difficulty).

## 1. What happened

1. **2026-11-20/21: design review.** The user asked for a review of the draft "mainly for how intelligently the code is designed": places to solve something more cleanly, places that would force workarounds. Claude read the draft against today's code (`engine/src/calc/priors.ts`, `calc/profiles.ts`, `degradation/priors.ts`, `pit-loss/priors.ts`, `forecast-field/lap-model-params.ts`, `apps/bridge/src/{calibration,drivers}`) and reported 14 findings (§2).
2. **2026-11-21: questions and decisions,** in two rounds (§3).
3. **2026-11-21: literature research** (user: "we have an input–output box and need to figure out its internals; there is a lot of literature on this"). Four surveys, one report: research 24.
4. **2026-11-21/22: data checks** on the stored sessions: AI teammates, the game's ratings, AI difficulty: research 25.
5. **2026-11-22: the structure settled** (user: "I think this structure is sound"); these documents written at the user's request before the spike.

## 2. Review findings on the draft

Each finding: the problem, then how it is resolved.

| # | Finding | Resolution |
|---|---|---|
| 1 | Learning (§4) and live refinement (§6) are described separately; today's code already has two estimators per value (`pit-loss/priors.ts` median vs `pit-loss/as-of.ts` blend), which is the source of research 23 §2.12's switches | **One estimator per entry** (`measure`, `combine`, `subtract`, `discount`, `estimate`, `fromValue`), used for learning, the basis layer and live (math §8) |
| 2 | No owner named for the refined value (C43); several units would blend `view.profiles` with live data each on their own (research 23 §6.2 again) | **One refined-value calculator** per role and entry; units read only its output (math §10) |
| 3 | The car folded into the driver contradicts the per-session association: a team swap needs a profile copy; "an upgrade makes both drivers faster" argues for a car value | **Car profile type per team**, made measurable by the game's ratings (math §5; decision R2-Q1) |
| 4 | Zero point "the session's AI field average" moves with the cars present; one-profile learning of an AI team moves it (the draft's preview warning is the symptom) | **`Σ C_c = 0` over all teams**, at difficulty 90 and `r_ref`; coupled groups learned together (math §6) |
| 5 | Spread semantics undefined: a standard error makes well-learned values immovable; the basis layer double counts sessions already in the profile; independent Monte Carlo draws of anticorrelated values (track base vs offsets) are far too wide | Spread is **predictive** (between-session τ); overlap **subtracted**; Monte Carlo draws **jointly** from covariance (math §4.3, §8, §12) |
| 6 | "Value ± spread" does not fit every entry: rates, bounded values, distributions, correlated pairs | **Families** per entry (normal, rate, joint fit, pooled sessions, robust centre), log scale for multiplicative values (math §8.2) |
| 7 | Profile copies per condition ("Asymetrisch wet") need mid-race association decisions and hand-sorted learning | **Closed condition list** (math §14; decision R2-Q2) |
| 8 | Staleness on every rules-version rebuild (C90: any engine edit) would flag everything; residual entries (race mode) silently change meaning when others improve | Staleness **by fingerprint**, plus "learned against" and estimator version (math §9.3) |
| 9 | A profile created mid-session falls back to declared defaults; mid-race overrides dropped without saying so | **C62a's mechanism kept**: new snapshot by fingerprint + decision (math §11; decision R1-Q3) |
| 10 | "Unassigned" encoded as the default human profile: two ways to say "no person"; the default human learned from a mixed group | **Null = unassigned**; the default human learned from all human frames as the population parent (math §1.2, §4.2) |
| 11 | Choosing the driver role per frame would be repeated in every unit; live state per slot mixes laps on a handover | **One reader helper** (`driverRoleAt`, `profileFor`); live state per role (math §1.2) |
| 12 | "Calibration amended" hides a reversal: calibration's store recomputes on mismatch, learned values must never | Learned values in **their own user-data files**; reuse the drivers' per-session sample cache (`profiles.sqlite`) for per-session statistics |
| 13 | "Learning runs as a job" clashes with C51 (a job is an analysis's work bound to a topic) | Learning is a **bridge worker** (like the rebuild service), not a C51 job |
| 14 | §12 ties about 14 independent bugs to the end state | Left for the redesign (decision R1-Q6 B) |
| 15 | (outside review of revision 2, 2026-11-22, forwarded by the user) One estimator per entry does not fit one joint solve: the AI stage and live refinement solve tyre, track, car and driver entries of different units together, and nothing names that solve's owner (C43, C80); even the pit-loss pilot estimates lane loss, σ_stop and stop time together | First answered by blocks (one solve per set of entries); then **decided by the user (R4, below): one estimator per value**, each from the measurement that isolates it, earlier values fixed (a cut); blocks only where nothing isolates (the cars; γ with evolution); the joint solve becomes the offline check (design §8, math §8) |
| 16 | (second outside review, 2026-11-22) No driver × session, car × session or wear × session level although the spike measured them (driver 0.40 s between sessions, 2.8× its SE; wear field 6 %): laps look independent given `p_d`, SEs come out too small, per-session swings leak into `p_d` and `E` | **Session levels for every value that varies between sessions** (`v + u_v,s`, `τ_v,S` per value kind, stored); the pooled-sessions family counts sessions, not laps; live third layer and Monte Carlo draws per value (design §6, math §3.1). The team's 0.31 s is the team mean; the car's own swing is about 0.16 s. Refined on the reviewer's suggestion: every entry that predicts a new session **declares** its level (τ learned, ≈ 0 costs nothing), and drift joins the same sum: weight `1/(SE_i² + τ² + drift²·age_i)`, prediction `√(SE² + τ² + drift²·since)`; τ and drift separate by a variogram over the session gap |
| 17 | (third outside review, 2026-11-22) The worked example in math §3 used τ_W 400 > τ_S 250; the data are the other way round: with τ_W 210, τ_S 440 ms practice barely moves the race prior (W ≈ +110 ms, spread −2 %); if practice is worth anything it is through weekend-level driver and car effects, unmeasured | Example redone with the measured τ; **weekend levels per entry declared** (`u_v,w`, τ learned), consistent with the declared session levels; measured at once (research 26 §7): AI driver τ_v,W ≈ 0.17–0.26 %, car noisy; earlier sessions shift a driver's race prior by about a third of what they showed and narrow it little; "driver and car effects within a weekend" listed as a data gap (thin, confounded with track fit and difficulty) |
| 18 | (outside review, 2026-11-22) Copies break the car zero point and the start association: `Σ C_c = 0` "over all teams" is undefined when a team has a copy ("season 2"), and car, AI-driver, track and tyre roles always start with the default profile, so a copy needs a decision in every session | **No copies** (decision R5): one profile per thing; persons get their own profiles; seasons and patches through drift with the game-version break; copies, if ever needed, as whole sets with the start association from the previous session (a design change) |
| 19 | (outside review, 2026-11-22) The cut model defeats the joint draw for human cars: `p_h` learned with the AI stage fixed and widened by multiple imputation, then drawn independently of `S + C_c`: the AI stage's uncertainty counted twice | Partly fixed already (§12 draws in chain order since c47f4301); made explicit: **two spreads per value**, own (within-imputation) with sensitivities (refit on the draws) and total (Rubin's W + (1 + 1/m) B); only the own spread enters the chained draw, the total is for a value on its own |
| 20 | (outside review, 2026-11-22) "Subtract is exact" is false for stored values (penalised, drift-weighted; `fromValue` gives no session back) | The bridge builds the run snapshot with each value learned **without the session's basis sessions**, from the per-session statistics cache; the run adds the basis back once; a basis change makes a new snapshot; `subtract` is exact only on per-session statistics |
| 21 | The AI-teammate formula for `p_h` lacks the difficulty term | `p_h = t_h − t_AI + β(r_AI − r_ref) + δ_AI + (δ_diff + δ_diff,AI)(D − 90)` |
| 22 | "Difficulty before the levels" has no meaning in a joint solve | Stated as a chain position: `δ_diff` estimated before `T` and the τ's by its own isolating measurement (same track, different difficulties, close in time; human laps as a yardstick, no human value learned) |
| 23 | The equal-car-performance exclusion is backwards | Excluded from **car** learning only; equal car performance joins the closed condition list (every `C_c = 0`): the cleanest sessions for driver values |
| 24 | The drift-widened spread depends on a session count in storage that changes after the run (C38) | Spreads frozen in the run snapshot at session start (drift-widened, leave-basis-out); a replay never recomputes them |
| 25 | (outside review, 2026-11-22) The live estimators break C31: an estimator fixes read values that its owners refine during the session; laps folded with an old value make incremental differ from scratch, and the accumulator holds another unit's output (C31.2); the contract list does not mention C31 | C31 kept (user asked whether it makes sense: yes, it is what makes rewind and replay exact). **Read values enter only at `estimate`, never at `measure`:** statistics are read-independent (raw values, sums and cross-products; the models are linear in the read values or in logs); C31 named in the contract list as a clause the design is checked against, unchanged. Bonus: a relearned earlier value no longer invalidates per-session statistics |
| 26 | (outside review, 2026-11-22) Two cycles in the chain: `T` weighted by τ_W, τ_S, which read `T`; `δ_diff`'s noise is τ_S, estimated after it | τ_S first, from push sessions within weekends (`T`, `δ_diff`, `W` cancel); **`T`, τ_W, `δ_diff` one block** (the weekends differ by all three at once; difficulty changes only between weekends), one marginal-likelihood fit with τ_S fixed, human laps as further data on `δ_diff`; supersedes finding 22's "`δ_diff` by its own measurement before `T`"; rule added: a value's own between-session τ belongs to its own estimator |
| 27 | (outside review, 2026-11-22) The new levels have no zero points: car levels overlap `E`, driver levels overlap their car's; they separate only through penalties, against math §4 | Zero points added (math §6.1): car levels sum to 0 over the teams per session (and weekend), driver levels over a team's drivers per session (and weekend), driver wear levels over the session's drivers per compound; the levels follow their value's constraint |
| 28 | (outside review, 2026-11-22) The leave-basis-out snapshot (finding 20) is a relearning run at every session start: when (C61: a running session never waits), how long (no speed target), and the user never previewed or checked its values | **Dropped** (decision R6): learning skips sessions of an open weekend, so a session reaches this weekend's race only through the basis and the profiles only after the weekend; the basis layer skips sessions a value was learned from (C62's earlier-weekend choices); no relearn at session start; supersedes finding 20 |
| 29 | (outside review, 2026-11-22) The per-save chain check disagrees by design in the human stage (a joint solve over all frames lets human laps move AI values) and puts a full ~300-coefficient solver behind every save, the solver R4 moved out | **Offline only** (decision R7): a cut-respecting joint solve (AI stage on AI frames, human stage with AI fixed) and the known-values test in the test suite and offline sweeps; a leak found there is a design change (corrected measurement or a stated block); supersedes the per-save check of 2026-11-22 (c47f4301) |
| 30 | (outside review, 2026-11-22) The pit-loss pilot depends on the whole pace chain: lane loss reads "pace"; if that is the refined pace value, the lap model must come first | The reference stays today's raw measurement (`referencePaceMs`, the car's own laps before the in-lap): the pit chain reads no lap-model value and stands alone; the loss's meaning (it includes part of the fresh-tyre gain) stated, the simulator must not add that gain again; a model-based reference later is a new key (open item) |
| 31 | (outside review) The per-driver difficulty deviation overlaps the weekend level (one difficulty per weekend) | Kept (R8), stated honestly: the trend of a driver's weekend levels against difficulty across weekends at several difficulties; near 0 by its penalty until then |
| 32 | (outside review) "Equal cars → every C_c = 0" assumes the equalised car is the average car; otherwise its offset distorts `T` and the levels | Such sessions teach driver values only: excluded from car values, `T` and the levels (R8) |
| 33 | (outside review) No break for a new season in career mode; car development gets only the cars' low drift | Not now (R8): league lobbies have no car development; a user-set break would reuse the game-version break if needed |
| 34 | (outside review, open points) live state per role (membership via C26 does it); C32, C84 missing from the contract list; no parent for an AI driver missing from the ratings file; compound offsets in s in math §7; parent tree without race mode, burn, noise, racecraft, stop time, and humans' τ; one β for 25 vs 36 ms; goal 2 broader than the cut; stale math §4.1, §10, §11, §1.3; glossary "level" and "session effect" | Fixed: role via membership (C26); C32, C84 in the contract list; missing AI driver → the AI population's mean as parent, wider τ; offsets in % of lap; parent tree completed, **humans' τ_v,S, τ_v,W from the human population, never the AI's**; **β per session kind** (R9); goal 2 = no difference at run time, learning ordered by frame kind; stale text corrected; glossary rows added |
| 35 | (outside review, 2026-11-22) The pit-loss reference bakes a stop-specific fresh-tyre gain (old set's wear, new compound) into a track value, widens σ_stop, and leaks a tyre effect into a track entry (against R4) | **Lane loss over the stretch against the field** (R10): stopping car's time between the mini-sector boundaries around pit entry and exit, minus the field's median over the same boundaries in that lap, minus stationary; tyre effects of a stop go through the lap model's tyre entries; supersedes finding 30's raw-lap reference; validated in the pilot first |
| 36 | (outside review, 2026-11-22) Earlier-weekend basis sessions (C62's last confirmed choice) are fed into this weekend's level `W`, the wrong level; R6 makes it common | First answered by "the basis by level": this weekend's basis sessions → `W` and `u_v,w`; earlier weekends' → the value's own level as one more session of history, weight `1/(SE² + τ_S² + τ_W² + drift²·age)`, skipped if the value was learned from them ; **then simplified by the user (R11): the basis feeds the model only with this weekend's sessions**; earlier weekends reach it only through learning; no skip rule |
| 37 | (outside review) Empty sessions (132 of 141 at Suzuka 1231189886 under 10 laps) inflate drift age, reset the human start association to null, and pull τ_S down | "Driven" = the role had ≥ N clean laps (a knob); the human start association reads the newest earlier session with human frames on the seat (a C62c wording change, in the contract list); τ_S data rule: driven sessions, one per kind per weekend, pairs of differing difficulty skipped |
| 38 | (outside review) Which sessions teach `δ_d` is unstated; from races it would absorb race mode | `δ_d` from push sessions only (practice, qualifying), declared under "session kinds teach" |
| 39 | (outside review) Raw-value estimators (robust, logistic, percentile) cannot be incremental under C31.1 | They are quick units; speed targets per mini-sector in the plans |
| 40 | (outside review) A sprint would close the weekend; "one difficulty per weekend" unguarded | Open until its **last** race; the τ_S estimator skips pairs whose difficulties differ |
| 41 | (outside review, 2026-11-22) R11 keys "this weekend" on the game's weekend id; the Texas round of 2026-11-17/18 spans three game weekends, so the race would see its own practice and qualifying only as history; C62d planning breaks the same way | **A round is defined by its names** (R12): the qualifying names its practice, the race its qualifying and practice; weekend levels and the open-round learning rule keyed on the round; a session nobody names is a round of one; a session learned before being named counts as history for the values learned from it |
| 42 | (outside review) Warm-up lap 1 would count the pit-exit part the lane loss already covers | Warm-up measured and applied only on the out-lap outside the stretch |
| 43 | (outside review) R10's field reference: the field's median, not the stopping car's pace; under SC the median can land on a pitting car | Reference scaled by the car's own ratio to the field over its last green laps; same-lap pitters left out of the field |

## 3. The user's decisions

### 3.1 Round 1 (2026-11-21)

| Q | Question | Decision | Reason given |
|---|---|---|---|
| R1-Q1 | the AI-driver reference for human offsets | **AI profiles per AI driver** (the user would do this anyway); team changes are too rare to put AI drivers on one scale, so another solution was needed → the ratings (R2) | "changing teams that much is unrealistic" |
| R1-Q2 | conditions: copies, inputs, or two qualifier dimensions | **None of the offered options.** "Added only when held-out scores improve" asks for overfitting onto the recordings we have; per-condition profiles are bulky but code-wise cleaner; keep searching → the closed list (R2-Q2) | overfitting on few recordings |
| R1-Q3 | changing a value mid-race | **B: allowed**, a new snapshot by fingerprint + decision (as C62a) | |
| R1-Q4 | older sessions | **Recency for human drivers** (they improve very quickly), none by default for track and car; one clean per-profile value → **drift per profile**, age in **sessions driven** (sub-choice a) | humans improve fast |
| R1-Q5 | data check before the contract text | **B: a spike** in `pitwall-research` | |
| R1-Q6 | the plain bugs (SC stop loss counted twice; 500 ms stop saving vs 814 ms measured; cold-tyre penalty on the wrong lap; Baku without braking zones) | **B: leave them for the redesign** | |
| R1-Q7 | revising the draft | **B: after the spike** | |

Also in round 1: the user agreed to the estimator-per-entry direction and to the spread formula over fixed blends (after the explanation that `(n·med + 2·prior)/(n + 2)` is the spread formula with `k` fixed at 2), and to measuring human pace against the AI in the same car ("measuring against an AI teammate is something I didn't think of; let's do it your way"). Earlier the user had rejected a car/driver split because the car cannot be measured without a test bench; the AI teammate, and then the ratings, resolved that.

### 3.2 The zero point and the session effect (2026-11-21)

The user found "the average of a session" weak ("as if it's going to change way too often"). Agreed: a fixed zero over profiles (sum to zero over all teams) plus a per-session effect with a learned spread. The user then asked how to keep τ_track from being arbitrary or collapsing the track profile: τ is learned (not set), pooled across tracks, checked by leave-one-session-out coverage; the session effect can only absorb what is common to all cars and constant within a session; a between-session input is visible as a fall in τ (math §3, §4.3).

### 3.3 Ratings (2026-11-21/22)

- Claude looked up EA's ratings (user: "look up the ratings on the web"); they explain much of the AI teammate gaps (research 25).
- The user agreed to the ratings proposal, then refined it: "since it's a fixed id, just add them as more values to the profiles". Result: ratings are **entries of AI driver profiles** (game-stated declared defaults per game version), and the rating is the **parent** of the AI driver's pace (math §5).

### 3.4 Round 2 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R2-Q1 | a car profile per team | **A: a fourth profile type `car`** |
| R2-Q2 | the closed condition list (wetness, neutralisation, session kind, race-length setting, AI difficulty; temperature out) | **A: accepted**, closed like C12 |
| R2-Q3 | pace offsets in ms or % of lap | **C: decided by the spike** |
| R2-Q4 | a weekend level between track and session | **A: three levels**, τ_W and τ_S global |
| R2-Q5 | the AI difficulty slope | **A: one global slope** + per-AI-driver deviation; the user asked to check the data; it is consistent with a global slope (research 25) |
| R2-Q6 | maintaining the ratings | **A: a committed ratings file per game version**, updated by hand; an unknown version falls back to the newest file, amber |

### 3.5 Asked and answered along the way

- "How would the tyre profile look, and how is it used in wet, semi-wet and dry races?" → math §7: one profile per actual compound, wetness as the input `w`, one formula for every race.
- "Does the parenting idea work with the formulas?" → yes: the formulas are linear in their coefficients (multiplicative parts in logs), parents become penalties of one solve; each nested level needs its zero point (math §4).
- "How do the levels work together?" → math §3 with a worked example.

### 3.6 Round 3: after the spike (2026-11-22, research 26 §7)

| Q | Question | Decision |
|---|---|---|
| R3-Q1 | pace offsets in ms or % of lap (R2-Q3 C; the spike cannot tell them apart on the stored tracks) | **% of lap** |
| R3-Q2 | the weekend level, small once the difficulty term is in (τ_W 0.21 % against τ_S 0.44 %) | **keep three levels, τ_W learned**; the difficulty term comes before the levels |
| R3-Q3 | stop time per driver (no AI driver effect in the data) | **all drivers, pooled** (user: fairness: the same entry for AI drivers and humans, pooling shrinks AI drivers to the population) |
| R3-Q4 | spike findings for the pilot and the defaults | **all three taken:** the track file's pit-loss defaults get a wide declared spread (~15 %); green stops with ≥ 2 s neutralised on the in- or out-lap are not green; the wear factor's declared default restated in the one measure the model uses (mean of four corners: 0.56–0.69, research 22's 0.86 is another measure) |

### 3.7 Round 4: blocks (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R4-Q1 | the outside review's blocks undermine "one estimator per value"? | the invariant stays: every value one estimator, used for learning, the basis and live |
| R4-Q2 | the lap-time block (17 entry kinds, ~300 coefficients) | **split as much as possible** (user: "the important thing that needs to survive the structure is that values stay independent; otherwise we're collapsing the formulas unintentionally"): each value from its isolating measurement, earlier values fixed; the AI stage a one-pass chain; blocks only for the cars and for γ with evolution; the joint solve the offline check |

### 3.8 Round 5: copies (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R5 | copies (a second profile of one thing) break `Σ C_c = 0` and the start association | **no copies:** one profile per track, car, compound and AI driver; persons their own; seasons and patches through drift with the game-version break |

### 3.9 Round 6: counting a session once (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R6 | a practice learned into a profile on Saturday would count twice in Sunday's race (inside the long-run value and as this weekend's evidence) | **no learning mid-weekend:** learning skips sessions of an open weekend (user: practice still reaches the race through the weekend levels); the basis layer skips sessions a value was learned from |

### 3.10 Round 7: where the chain check runs (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R7 | the per-save chain check (joint solve) fails by construction for human values and puts a second solver behind every save | **offline only:** a cut-respecting joint solve and the known-values test in the test suite and offline sweeps; no check behind a save (a score check per save was offered and not taken) |

### 3.11 Round 8 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R8-Q1 | the per-AI-driver difficulty deviation overlaps the weekend level (reopens R2-Q5) | **keep, stated honestly:** a trend across weekends at several difficulties, held near 0 by its penalty until then |
| R8-Q2 | equal-car-performance sessions | **driver values only:** excluded from car values, `T` and the levels |
| R8-Q3 | a user-set "new season" break on car and AI-driver profiles | **not now** |

### 3.12 Round 9 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R9 | one rating slope β for qualifying (25 ms/point) and race (36 ms/point)? | **one per session kind** (user: "the cleanest; make sure to name them and that they behave correctly"): `pace.ratingSlope.{practice,qualifying,race}`, each from AI teammates in its kind, net of what the model explains there; one family parent; a lap uses its session's slope, race simulations the race slope; `δ_d` shared, race mode holds what the race slope leaves; no slope for humans |

### 3.13 Round 10 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R10 | how to measure lane loss without the stop's tyre change inside it | **the lane against the field over the same stretch** (mini-sector boundaries around pit entry and exit, same lap, minus stationary); a new key; the pilot validates it first |

### 3.14 Round 11 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R11 | earlier-weekend basis sessions (C62): skip if learned, else history? | **the basis feeds the race model only with this weekend's sessions**; earlier weekends reach it only through learning (their weekends are closed); weekend evidence from the basis, history from the profiles, no session in both; no skip rule |

### 3.15 Round 12 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R12 | what "this weekend" is when a league round spans several days and game weekend ids | **a round is defined by its names** (user: "the quali must name its practice and the race must name its quali and practice, so each weekend tells you exactly how they belong together; a random practice, quali or race alone belongs to no weekend, but that doesn't mean they can't be learned from"); weekend levels and the open-round rule keyed on rounds |

### 3.16 Round 13 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R13 | the pit-loss pilot after Task 0a (GO) and the overnight experiment (research 26 §7c: the stretch lane loss alone makes rejoin slightly worse, the old measure carried the out-lap's tyre effect) | **drop the pilot as its own step; plan the full project, one plan per sub-project** (user: "note down anything we learned from the pilot and trash it and start implementing the full project"; "let's not write one plan for the full project"); the lane loss ships with the tyre entries that take the stop's tyre part; every step guarded by `pitwall score` through the simulator |

### 3.17 Round 14 (2026-11-22)

| Q | Question | Decision |
|---|---|---|
| R14 | stop time: one pooled population (R3-Q3) | **per kind** (user: "human stop times are 2.5 seconds 99 % of the time, AI stop times about 3.3 s 99 % of the time; make sure the driver profiles have the stop time value so it can be learned for each driver profile"): one entry for every driver profile, learned per profile; parent the AI driver population or driver defaults, which learn about 3.32 s and 2.5 s from their own frames (one declared default for the entry, wide; the difference is learned, never declared: user, 2026-11-22). Supersedes R3-Q3's pooling (its data, research 26 §2, was AI-only). Fairness holds: same entry, same estimator; today's human-only code path (`HUMAN_STOP_SAVING_MS`) goes |

### 3.18 Round 15: design revision 3 (2026-11-23, after five Plan 2 reviews)

Six reviews of Plan 2 (`docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md`) kept landing on the seams between the design's rules; the plan had answered them with its own "decisions". These move into the design as spec.

| Q | Question | Decision |
|---|---|---|
| R15 | drift (design §9, math §9.6; Q4 "one drift value per profile", age in sessions driven) | **dropped** (user: "all we need is the spread and the learned value; if values change we relearn"). A value = learned value + parameter spread + round and session level spreads. Change over time: relearning, the user picks the sessions; a value learned under another game version is flagged stale. No snapshot widening; no age at session start. |
| R16 | old sessions in learning | **weighted by age** (user): weight × 0.5^(age / half-life), age in days to the newest session learned from; two half-lives, **one for AI frames, one for human frames** (user: "we're not going to be fair and give two"), hyperparameters of the learning pipeline (defaults 365 days AI, 90 days human), changeable in the preview, recorded in provenance; track, car and tyre values unweighted (they change only with a game version). |
| R17 | session and round levels: car and driver parts with hard zero points (math §3.1) | **two levels only** (user: "a 'typical' split is a fallacy since we're learning what typical means; bad days are clear outliers which impact the spread a little but not much the value"): the field's level (T's round and session level, W and E) and each driver role's own level relative to the field (the driver in its car that day); no separate car level, no split, no level zero points, no nesting. In learning, session effects are heavy-tailed (Student-t): a bad day mostly widens the spread, barely moves the value. Live, the role's own laps measure its day. Each value's τ is learned by its own estimator (design §8). Wear the same: the field's wear level per compound, each driver role's relative to it. Given up: a teammate's slow car day does not move the other car's forecast (its own laps show it). |
| R18 | uncertainty through the chain (design §9: multiple imputation, 20–50 draws) | **along the chain**: each value stores its own spread given its reads and its direct sensitivities to them (finite differences at each read's own spread); every total is one joint covariance computed along the chain (ties such as Σ C_c = 0 kept); the Monte Carlo draws that distribution. Approximate for strongly non-linear estimators, checked by held-out coverage. |
| R19 | wet laps in learning (not specified) | **by the game's own statements**: a lap is dry when the game's current weather (`m_weather`, not the forecast) stayed below light rain all session so far and no AI-driven car is on inters or wets that lap; slick values learn from dry laps; inter and wet values only from laps where slicks and inters run together (wetness measured from the slicks' loss); a human's inter lap on a dry track teaches nothing. A wet start without rain can happen but is negligibly rare (user); the AI-tyre condition covers it. Weather becomes a fact list (a recorder). |
| R20 | the human role's start association (C62c: newest earlier session with human frames on the seat) | **by naming**: the person the newest earlier association decision or correction for that seat named (bridge data, no stored log needed). |
| R21 | rebuilds at bridge start (contract change 5's C61 text; draft contract change 6) | **reverted**: with R15 and R20 the start snapshot reads no stored session, so C61 goes back to "nothing at bridge start"; contract change 6 withdrawn. The start snapshot enters once the slots are known, at a recorded record index (contract change 5 kept for `observe` and the position). |

### 3.19 Round 16: the review of design revision 3 (2026-11-23, `2026-11-23-race-model-design-revision-3-review.md`, DR1–DR9)

| Q | Question | Decision |
|---|---|---|
| R22 | a game-version break in age weighting (DR4) | **none** (user): only age weighting; a value learned under another game version is flagged stale as a hint; the user leaves old-version sessions out by hand. |
| R23 | what a fully wet race teaches (DR6) | **relative values only** (user): a driver role against the field on the same tyre and frames learns from any wet lap (`w` cancels); absolute inter and wet values only where slicks and inters run together; fully wet absolute values stay at their defaults (a stated data gap). Fresh offsets are game-stated (`lapDeltaTime`) and need no lap. "That lap" = a car's lap by its frames; without AI cars the weather alone decides. |
| R24 | which entries have levels, and what live refinement changes (DR1, DR2) | exactly two levelled quantities, pace and wear, each with the field's level and each driver role's level (math §3.2); no other entry has levels. A levelled quantity changes in a run only through its levels; `car-pace.offset` and `wear-factors.tyre` are not refined (their session data is in the levels, so a car's day counts once); every unlevelled entry is refined by the basis and live data as exchangeable evidence; population entries never. |
| R25 | heavy tails against normal spreads (DR3) | one convention: each level is Student-t with ν degrees of freedom (a pipeline hyperparameter, default 4) in learning, refinement and the Monte Carlo; the stored τ is the t's scale, predictive sd `τ·√(ν/(ν−2))`; refinement by the scale-mixture fixed point. |
| R26 | how age weights enter, and age to what (DR5) | every family: each session's own statistic is multiplied by its weight through `discount` before `combine` (statistics stay per session in the cache); age to the newest session of the whole learn. |
| R27 | naming by seat (DR7, amended for DT5) | the bridge's decisions-sidecar entry of an association decision records, beside its record index, the role's **seat** (team + race number) and the **time it was committed**; a correction file records the seat and the time too. So a later session needs no storage row, and "newest" = the naming made last. The decision fact (`DecisionRecord`, domain) is unchanged, so C76 is unchanged. The sidecar decoder changes anyway in Plan 2 (`snapshotChosen`, `association`), so this adds no rebuild of its own. |
| R28 | wear levels with few cars per compound (DR8) | accepted: their sum is measured, the split rests on the τ priors and only reaches a car that later fits that compound, honestly wide; no zero point. |
| R24a | values inside a levelled quantity (DT1) | **none is refined; only the levels move**: `T`, the difficulty term, `C_c`, `p_d`, race mode, the per-driver difficulty deviation, the tyre's wear factor and the track correction are constant within a session, so its data cannot tell them from the levels (math §3.2). |
| R25a | ν recorded (DT4) | ν is a pipeline hyperparameter like the half-lives, recorded in every learned value's provenance (so in the snapshot); refinement and the draw use each τ's own ν; a value learned under other hyperparameters is flagged stale. |
| R29 | which feed learning reads (Q4 of the Plan 2 handoff; Q4 B chose per-car own feeds) | **one feed per session, the one with most laps** (user, 2026-11-23, reverting Q4 B): realism hides values only of cars that are neither the feed's player nor its teammate, realism is off in the user's settings, and 8 of 270 stored sessions have two feeds; own feeds would add a second projection per slice, a cross-feed join rule and frame-domain care in every estimator for almost no data. Values realism hid are skipped, never read around. Revisit if realism with two feeds of different teams becomes common. |
| R30 | which values get levels (DT2; R24 had kept them for pace and wear only) | **every quantity that predicts a new session** (user): at most the field's level (on its track or field entry) and each driver role's level (on its driver entry), each with a learned round and session spread; pace, wear, fuel, passing, stop time, lane loss, SC/VSC rates (as overdispersion). In a run only levels move; values change only by learning (the DT1 rule for every quantity). A value that does not swing learns a spread near 0. Supersedes R24's "no other entry has levels" and its exchangeable-evidence branch. |
| R31 | wet-value learning | **cut for now** (user): inter and wet tyre values, wet slopes, κ, wetting and drying, the drying-wear term stay at their declared defaults until wet races are recorded; the dry-lap rule and the weather recorder stay (slick learning needs dry laps). |
| R32 | round levels | **kept** (user): a practice or qualifying of the same round moves the race forecast (about a third of what it showed for a driver); without them the basis would not move the race at all. Heavy tails and the per-driver difficulty deviation also kept (not cut). |
| – | contract change 7 | its C62a amendment ("entries declared unrefined") is dropped: with R30, an entry without a level has nothing to be updated through, which C62a's run sentence already says. |
| R33 | one-profile learning against fit-everything (DU1) | **always fit everything** (user): one run over the chosen sessions learns every profile and saves all together; per-profile session exclusions and overrides stay; the age reference is that run's newest session, so a value never depends on which profile was learned. C62a's "user picks a profile (or all)" becomes "user picks sessions" (contract change 7). |
| R34 | entries the level table missed (DU2) | **the three-kind rule** (user): every entry is a term with its own level (field or driver role), a value inside such a term, or a shape, spread or game statement; terms multiplying different inputs (lap progress, fuel, wear %, set age) each have their own level, so evolution gets one; math §3.2 lists every entry key by kind. |
| R35 | what spread a level's starting point carries (DU3) | a kind-1 term's start in a run = its learned value's **total** spread (every kind-2 value inside it, through the chain covariance) widened by its round and session spread; a wide default anywhere inside the term (a new team's car, a person's first sessions, lane loss) is corrected by the race's own data in the term's session value; stored values change only by learning. |
| R36 | separability within a stint (DV2) | fuel and evolution are one term with one level (the block's lap slope; γ is a value inside it); loss per % is the game's `lapDeltaTime` and wear % is telemetry, so wear is not learned from the lap-time slope (kind 3; rests on item 23, tested by the closure check; if it fails, loss per % joins the evolution term as a within-stint block). Kind-1 levels of one formula are updated jointly with their covariance, which reaches the Monte Carlo, so an unresolved split shows as width. |
| R37 | the flow for saving every profile in one run (fit everything) | the learn view lists every profile per type, ranked by its largest move in units of its old total spread, filtered by new sessions / moved ≥ 0.5σ / all; a row opens the approved per-profile preview as its drill-down; one save for the whole run (excluding a session for one profile = a rerun); a learn after one race measures only the new sessions (cached statistics), target ≤ 10 min. Mockup `docs/design/race-model/learning-run.html` (on integ), approved by the user 2026-11-23 as drawn. |
| R38 | who updates the lap formula's levels together (DW2) | **per-value estimators with isolating measurements** (user): the field's E on laps outside warm-up windows, warm-up on laps 1–2 and out-laps against E, driver roles against the field, evolution with fuel one term; the levels read each other in chain order and the chain's sensitivities carry their correlation; no joint update, no unit merge, no contract change. Replaces R36's joint update. |
| R39 | the Monte Carlo against R35 (DW1) | two layers: learned values with own spreads and sensitivities, then each level from its posterior given the drawn values (prior its own τ, never the total); integrated, this is R35's starting point, so parameter uncertainty enters once (math §12). |
| R40 | which way E and the driver levels read each other (DX1) | a driver role's level against the leave-one-out field mean of the same laps (reads no level); E from the field's laps outside warm-up windows with every car's learned values fixed (reads no driver level); warm-up reads E, E nothing of warm-up; a level reads only learned values and earlier levels, so no calculator cycle. |
| R41 | the pit model's non-routine stops | stop time and lane loss learn only from routine stops: penalty-served, repair and double-stacked second-car stops left out; (amended R41a, DY1: drive-throughs and stop-gos are not lane-loss data either: drive-throughs are rare (user) and leave no stop record, and stop-gos are penalty-served stops). New entries of `pit-stop`, kind 3, per driver kind by parent (AI population, driver defaults): `repairMs` (front-wing change; user: 2.5 s → 7.7 s, so a declared default about 5200 ± 2000 ms, source the user's game observation), `releaseGapMs` (F1 25 makes a double stack's second car wait; user); `stop-cost` composes the double-stack wait and, only for a stop whose policy says repair (deferred item 27, damage in the model; none until then, R41b), the repair time; the wait = max(0, first car's box exit + release gap − second car's arrival). |
| R42 | "the same laps" in practice and qualifying (DY3) | laps as residuals against each car's learned prediction (fuel, compound, set age, wear, evolution by session progress); a driver's reference = the other cars' clean laps started within a race-clock window around each of its laps (a measuring knob); in a race it is the same lap; sparse windows widen, empty windows give no observation. |
| R43 | the level of a count entry (Plan 2 rewrite: math §3.2's hazard row said gamma, R25 says Student-t everywhere) | **Student-t on the log-rate** (user, 2026-11-23): one convention and one ν for every level; the update against Poisson counts is a one-dimensional numeric integration; math §3.2's hazard row amended. |
| – | leftover text (DR9) | drift and imputation removed from the design's glossary, §2, §8 and the contract-change list; `Profile.drift` (domain, on integ) goes in Plan 2's first task. |


### 3.20 Round 17: the review of Plan 2 revision 7 (2026-11-23, `docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md` "Review of revision 7", A1–A4)

| Q | Question | Decision |
|---|---|---|
| R44 | what an observation subtracts, given R40's one-way order (A1: E and the driver levels could not read race mode, warm-up or `δ_diff`, so in a race they absorbed race mode, which the lap formula then added again) | **every learned value** (user, 2026-11-23): an observation subtracts any learned value, also of an estimator later in the chain; in a run from the snapshot (learned values are no calculator output, so no cycle), in learning from the stage before. Only **session values** (`levelReads`) keep R40's one-way order. In learning, `E` (with `T`, τ_W, `δ_diff`) and the driver levels learn from **push sessions only** (practice, qualifying), so race mode never enters them; race mode comes from rounds with both (as before). The human stage runs after the whole AI chain (math §9.4), so it reads `δ_diff`. Driver levels, like `E`, use laps **outside warm-up windows**. |
| R45 | a term's start spread (A2: R35's "its total" read as one value's stored total, which lacks the values the driver value was not learned against: a person now in another car, race mode) | **the whole term's** (user, 2026-11-23): the start variance of a kind-1 term is the variance of the **sum** of its kind-1 value and every kind-2 value inside it **for this car and session** (the car driven now, race mode only in a race, the difficulty and rating terms at this lobby), from the chain covariance over those values, widened by the term's round and session spread. Each kind-2 entry names the term it belongs to (math §3.2's table). The Monte Carlo's first layer draws the same members (R39). |
| R46 | what the field reference subtracts from the other cars' laps (A3: R42 named only the state part, so a slow human shifted every AI level and the car values scaled by about 10/9) | **the full learned prediction** (user, 2026-11-23): each other car's lap enters the reference as its residual against its full learned prediction (fuel, compound, set age and wear, evolution, car, driver, difficulty, race mode), so only their levels remain and average out. In learning's AI stage the reference uses **AI-driven laps only** (persons are not learned yet); in the human stage and in a run, every car's laps. |
| R47 | which basis laps count for a driver role (A4: matching by seat alone put another driver's practice day into this role's round level) | **same seat and same profile** (user, 2026-11-23): a basis session's frames count for a driver role only where that basis session's own **final association** names the profile this role has now, frame by frame (an AI-then-human seat splits); other frames are left out. Car and field terms still match by seat (C62). |
| R48 | what "session progress" is (review of Plan 2 revision 8, Q2) | **the field's mean completed laps** at the lap's start (user, 2026-11-23): in a race the lap number; evolution is linear in it; a pause adds no evolution. |
| R49 | the field reference where another car's prediction is missing (review of Plan 2 revision 8, Q4) | **left out, bias accepted** (user, 2026-11-23): in a basis session, laps of cars with no learned values in the view (no role of this session names their driver, C39) are left out of the reference; in learning, the other cars' terms that E7 and E11 are estimating are held at their prior, a leave-one-out bias of about 1/19 accepted as R40 accepts it for levels; no joint solve. |
| R50 (superseded in part by R68) | the race-length setting beyond wear (user question, 2026-11-23: research 21 §5 measured 74 ms/% in full races against 48 ms/% in short ones; research 22: Texas C4 393 stated against 155 measured ms/lap) | **wear inside `usableLife`; loss per % only if S2 shows it** (user, 2026-11-23): the race-length setting acts on wear through the game's `usableLife`, nothing of its own. The item 23 spike (S2) also slices `lapDeltaTime` against real loss by race-length setting; if short ≠ full, loss per % is learned with the race-length setting as its condition (a spec change then). The held-out and closure checks report a slice per race-length setting. Evolution, SC and VSC rates and incident rates stay pooled across distances until a check shows a difference. |
| R51 | age weights in the `T`, τ_W, `δ_diff` block (review of Plan 2 revision 8, F8: track values are unweighted, R16, driver-side values age-weighted, and one fit has one weight per session) | **split the block into two steps** (user, 2026-11-23): first `δ_diff` from what `T` cancels in (the rounds' field levels of one track at different lobby difficulties, and human laps across lobbies), each session age-weighted by its frames' kind, `W` integrated out with its τ; then `T` and τ_W per track unweighted, with `δ_diff` fixed (its uncertainty along the chain, math §8.1). A track whose rounds share one difficulty adds nothing to the first step. τ_S stays first (from push sessions within a round). |
| R52 | a pit stop whose damage realism hides (review of Plan 2 revision 8, F8: a rival's bodywork is `unknown('realism')`, so a front-wing change cannot be told from a routine stop) | **routine** (user, 2026-11-23): such a stop counts as routine (R41) and teaches stop time and lane loss; a hidden wing change is a rare outlier the robust centre and the Student-t levels absorb. Any other unknown damage: not routine. |
| R53 (τ_W's placement superseded by R61) | where R51's first step gets τ_W (review of Plan 2 revision 9: step 1 integrated `W` out with a τ_W only step 2 learned, a loop) | **learned in step 1** (user, 2026-11-23): step 1 learns `δ_diff` and τ_W together from the within-track contrasts, where `T` cancels; step 2 fits only `T` per track with both fixed. τ_W is one global value (R51's "per track" was wrong). **Superseded in part by R61** (user, 2026-11-23: "it makes more sense anyway, as long as it is correctly pulled to the default"): τ_W is per track, pulled toward the global value; step 1 still learns it with `δ_diff`. |
| R54 | human laps across lobbies on `δ_diff` (review of Plan 2 revision 9: math §5.4 and R51 fed them in, against the cut) | **the cut holds** (user, 2026-11-23): `δ_diff` learns from AI laps only in Plan 2; human laps across lobbies are not used. |
| R55 | the race's own field level in race mode's observations (review of Plan 2 revision 9: every car's race observation shares the unmeasured `E_race`) | **ignored** (user, 2026-11-23): E9 treats each driver's race observation as independent; a race-mode spread narrower than the shared `E_race` would give is accepted. |
| R56 | the race-length slice key (review of Plan 2 revision 9, R50) | **the game's race-length setting** (user, 2026-11-23): step 1 writes the Session packet's race-length setting into live state and the stored session settings; S2 and the held-out and closure checks slice by it, pooled across tracks (no per-track slice). |
| R57 | deferred values in a run (review of Plan 2 revision 9: R31 covered learning only) | **fixed in a run too** (user, 2026-11-23): a deferred value (R31, by key or by profile: `tyre:7`, `tyre:8`, `trackCorrection.7|8`) never moves, in learning or in a run; its declared default and spread are used as they are. |
| R58 | which session kinds teach the car offset `C_c` (review of Plan 2 revision 9, I14: revision 9 made `car-pace.offset` push-only, but R44 names only `E` and the driver levels) | **push sessions only** (user, 2026-11-23): `car-pace.offset` learns from practice and qualifying, like `δ_d`; races teach race mode only, so a team whose drivers both have a strong race mode never moves its car value. |
| R59 (replaced by R60) | what `driver-pace.offset` stores for an AI driver (review of Plan 2 revision 10: entry keys defined it as `β_kind·(rating.pace − r_ref) + δ_d`, one stored number, so one slope baked in and races forecast with a push slope) | **`δ_d` only** (user, 2026-11-23): an AI driver's stored offset is its own deviation, parent 0 ± τ; the lap formula adds `β_kind·(rating.pace − r_ref)` on AI frames from `rating-slope.<kind>` and the ratings file, each session kind its own slope (math §5.2 as written); race mode is measured against the race slope. Entry keys §1 and §3 (parent of `driver-pace.offset` for AI drivers) change to match. |
| R60 | driver pace and the game's rating (replaces R59; user, 2026-11-23, after discussion) | **the rating is only a declared default** (user: "guess how the slope translates, put that as starting values and let the learning pipeline figure out the rest"): every driver, AI and person, has one learned push pace `p_d` (`driver-pace.offset`) and one learned race mode `m_d` (`driver-pace.raceMode`, added on race laps), so the push-to-race translation is learned per driver. An AI driver's `p_d` has a declared default `β_guess · (rating.pace − r_ref)` from the ratings file (C62b), `β_guess` a research figure with an honest wide spread, source stated; a person's the human default. No rating slope is learned: the `rating-slope` unit and its estimator (E6) are dropped, and the lap formula has no rating term. E7 subtracts each AI driver's declared default (a fixed number) where it subtracted the rating-based pace. Math §5.1–§5.2 and entry keys change to match (Plan 2's P0). |
| R61 | where a level's round and session spread lives (side review of Plan 2 revision 11: the plan kept one τ pair per driver kind, AI and human, on the population profiles, a fifth AI/human difference; user: "why do we need two settings?") | **every spread is a learned value like any other** (user, 2026-11-23: "treat spread in general like any other learned value so the safeguards for thin data apply to it"): each profile's round and session τ of every kind-1 entry (drivers, tracks, cars, compounds) is shrunk toward its population's τ on the log scale, the spread between profiles learned; thin data → the population's τ, a season of sessions → the profile's own, with no recoding. The AI/human difference stays only in the parent (R60). The field's τ_W and τ_S become per-track values with the global one as parent (R53's global τ_W is that parent). |
| R62 | values held fixed between sessions "because too few events per session show a swing" (audit of thin-data workarounds, 2026-11-23) | **levels like every kind-1 value** (user, 2026-11-23): `pit-stop.noiseMs`, `.repairMs`, `.releaseGapMs`, `imperfection.shape` (driver role) and `pit-loss.inLapShare`, `race-hazard.scLaps`, `.vscLaps`, `fuel.sc`, `.vsc`, `wear-terms.neutralised.sc`, `.vsc` (field) become kind 1; with few events their τs stay at the population's (R61). |
| R63 | a coefficient whose input never varied (math §9.5) | **its parent ± spread, flagged "no data"** (user, 2026-11-23): C86's no-data rule, never `unknown`; no cliff. |
| R64 | minimum-data guards (math §9.4, design §9; τ_S's "ten drivers, N clean laps") | **dropped** (user, 2026-11-23): a little data moves a value a little. τ_S's one session per kind per round (restarts) stays: it guards against bias, not thin data. |
| R65 | the limited-translation cap (about 0.8, math §4.3) | **heavy tails instead** (user, 2026-11-23): a profile's deviation from its parent is Student-t with the pipeline's ν, so extreme profiles escape the pull; no fixed cap. |
| R66 | "γ and evolution split into two estimators once data allows" (design §8) | **no later split** (user, 2026-11-23): the block is one joint fit, which separates them by itself when sessions with different fuel loads exist. |
| R67 | other thin-data rules, reviewed (audit, 2026-11-23) | **kept** (user, 2026-11-23): wet values deferred (R31, R57: the wetness estimate is not trustworthy yet, a scope step, not a thin-data rule); ν fixed at 4 (R25); the SC and VSC shape over the race from the track file, only the rates learned. |
| R68 | the race-length setting beyond `usableLife` (R50 pooled every entry until a check showed a difference, then a spec change; user, 2026-11-23: the league runs full GPs for important races and shorter ones for practice and fun events) | **one value per setting for every entry it could act on** (user, 2026-11-23): per profile a value per race-length setting beside the pooled value, its parent the pooled value, the spread between settings learned (R61), so it sits at the pooled value with thin data and splits by itself once settings differ. Entries: `tyre-pace.lossPerPct`, `wear-factors.*`, `wear-terms.neutralised.*`, `fuel.base`, `.burnFactor`, `.sc`, `.vsc`, `track-evolution.evolution`, `.fuelEffect`, `race-hazard.sc`, `.vsc`, `incident-rates.retirement`, `.bigMistake`, `driver-pace.raceMode`. A session reads its own setting's value; an unknown setting reads the pooled value. The checks keep their per-setting slices. Supersedes R50's "pooled until a check shows a difference" and "a spec change then" (wear through `usableLife` stays). |
| R69 | which race-length setting a practice or qualifying session belongs to (review of Plan 2 revision 11: their packets carry `m_sessionLength` 0, and research 21/22 show practice tyre wear follows the weekend race's setting) | **only by link, never inferred** (user, 2026-11-23): a practice or qualifying session linked to a stored race (its round, or the game's weekend link) takes that race's setting. A session with no linked race belongs to no setting and teaches **no** value that might depend on the race length; it still teaches every other value. No inference from `usableLife` or anything else. The set of values that might depend on the race length (R68's per-setting entries) is made **large and fixed**, so no value learns from data of an unknown setting; a live practice or qualifying, whose race does not exist yet, reads those values pooled. The set is R68's list as it stands (user, 2026-11-23: option A); warm-up, the fresh offset, imperfection, durations, pace and pit values stay outside it. |
| R70 | an AI driver's starting push pace from its rating (R60), and the reference rating (review of Plan 2 revision 11: a declared default could not hold a computed value; `r_ref` was fixed nowhere) | **written into each AI driver's profile** (user, 2026-11-24): when the bridge creates an AI driver's profile it writes that driver's declared default `β_guess · (rating.pace − r_ref)` from the ratings file, source "ratings file", as the ratings themselves are (C62b); `r_ref` is declared once (the grid's mean pace rating, with its source); learning corrects it like any starting value. Implemented as a computed declared default (`declaredValue`), so it follows the ratings file; same values (review of Plan 2 revision 12). |
| R71 | σ_stop (`pit-stop.noiseMs`): a driver value (R62) or a track value (entry keys, math §2.4, design §8, E2's cutoff) | **a driver value, as R62 says** (user, 2026-11-24): with one or two routine stops per race its learned spread stays wide and the value stays near its population; the pipeline handles the thin data. E2's lane-loss cutoff reads the stopping driver's σ_stop. The older track-value texts are corrected. |
| R72 | the race-length setting of this weekend's practice and qualifying in a run (review of Plan 2 revision 12: the running or planned race is not stored yet, so R69's stored link gave 'unknown' live and the race's setting on reprocess, breaking C38) | **the race being run** (user, 2026-11-24): in a race run or a planning round, a basis practice or qualifying of the round takes the setting of the race being run: the live race's own setting (live state), or the planning round's race assumptions' setting. R69's stored link applies only to learning and checks over stored sessions (complete rounds). Live and reprocess give a basis session the same setting. |
| R73 | a planning round before a race-length setting is entered (review of Plan 2 revision 12) | **no planning job until it is entered** (user, 2026-11-24): a round opens with the setting empty, as with laps today; the planning job runs only once the user has entered it. No default value is ever put in. A saved plan from before Plan 2 loads with the setting "not set" (it is shown, never used to forecast). |
| R74 | the round and session spreads of a per-setting value (R68; revision 13 read "shares its pooled key's τs") | **its own** (user, 2026-11-24: "otherwise a full-length spread of say 3 laps would influence the short spread of only 1 lap"): each `<key>#<rl>` has its own round and session τ, learned like every spread (R61: shrunk toward its population's τ, so thin data sits at the population's). |
| R75 | a practice or qualifying shared by a sprint and a grand prix (revision 13 gave a practice linked to two disagreeing races 'unknown') | **the sprint and the grand prix share one race-length setting** (user, 2026-11-24): a sprint weekend runs practice → qualifying (shootout) → sprint → grand prix, each building on the ones before; the sprint's basis is the practice and qualifying, the grand prix's all three. The sprint and the grand prix have the same race-length setting by definition, so a shared practice or qualifying takes that setting. Stored data where they differ (research 21 recorded the Shanghai sprint's `m_sessionLength` as 6) is flagged as a data error; such a practice or qualifying then teaches no per-setting value. |
| R76 | a per-setting value not learned yet (revision 13 read the pooled value, widened) | **an unlearned value like any other** (user, 2026-11-24, after discussion: "follow what already exists for unlearned values"): it resolves by the existing rule for a value with no data of its own, C86's "its declared parent ± its spread"; for `<key>#<rl>` the parent is the pooled `<key>` (R68) and the spread its `raceLengthBetween` (R61, R74). No special case. |

## 4. What the draft revision must change (by draft section)

| Draft section | Change |
|---|---|
| Goals | keep; "one fitting method, one combining rule" becomes the estimator interface and the refined-value calculator |
| Approaches table | car profile: now chosen (ratings make it measurable); conditions: closed list; zero point: sum over all teams; learning: joint solve per stage, not iteration |
| Glossary | add car profile, rating entries, parent, drift, level (track, weekend, session), session effect, refined value, estimator; "default profile per AI team" → per AI driver; unassigned = null |
| §1 | the lap formula (math §2.1); inputs table adds the ratings and the game version |
| §2 Profiles | four types; AI drivers keyed by driver id; copies only for different things; value storage (math §9.2); entries declare family and parent |
| §3 Roles | the role table (math §1.2): car role per slot, AI frames by driver id, null human roles; the role helper |
| §4 Learning | the chain with one joint solve per stage, cut + multiple imputation, identifiability check, staleness by fingerprint, drift, coupled groups, bridge worker (not a C51 job) |
| §5 Zero point | the table of math §6.1; delete "the session's AI field average"; levels (math §3) |
| §6 Live refinement | the three layers as levels; one owner; overlap subtraction; drift inflation |
| §7 Mistakes | unchanged in substance; ratings as later parents |
| §8 Model quality | calibration per slice and horizon (math §13) |
| §9 Replay | mid-session snapshots by fingerprint (R1-Q3 B) |
| §10 Between sessions | panel shows parents and stale flags; equivalent rating for humans (optional) |
| §11 Accuracy target | unchanged; add the calibration checks |
| §12 Fixes on the way | unchanged (R1-Q6 B) |
| new section | conditions: the closed list (math §14) |
| new section | the tyre profile and wetness (math §7) |
| new section | the Monte Carlo draws (math §12) |

## 5. The contract change (updated scope)

To be drafted word for word with the first plan and approved by the user (C0). In addition to the draft's list:
- **Glossary:** car profile; rating entries; parent; drift; levels; refined value; estimator; null association = unassigned.
- **C62a/C62c merged** into one profile clause: four types; entries with family and parent; value storage; manual learning; learned values user data, per-session statistics a cache; staleness by fingerprint; drift; mid-session snapshots by fingerprint.
- **C62b:** track files and the ratings files both supply declared defaults (committed reference data, per track or per game version).
- **C39:** `view.profiles` per role; the role helper.
- **C43:** the refined-value calculator as the one owner of refined values.
- **C17/C12 parallel:** the closed condition list (where it lives in the contract: open).
- **C51:** learning is a bridge worker, not a job.

## 6. Open items and data gaps

| Item | Status |
|---|---|
| ms or % of lap for pace offsets | **% of lap** (R3-Q1) |
| the size of the global difficulty slope | ≈ −0.8 % of lap per 10 points (research 26 §4) |
| τ_W against τ_S | weak after the difficulty term (research 26 §5); kept, learned (R3-Q2) |
| pit loss: today's blend against the spread formula | research 26 §1: k ≈ 0.1–0.5 against the track file; undecided against same-track history (3 races) |
| between-session variation of a few values | research 26 §2 |
| the wet slopes and the crossover | **data gap:** a drying race or wet start with switches on different laps; a heavy-rain session with inters and wets together. Only the user can record them |
| which ratings table matches the game version of each recording | the 2025-season table (2026-05-20) assumed for all recordings so far |
| retirements: car (mechanical) against driver (incident) | open; depends on the game's RTMT reasons |
| `r_ref` | builder's choice (for example the grid's mean pace rating) |
| imperfection family, reference percentile | builder's choice on the stored races |
| limited mobility bias at single-digit movers | unmeasured (research 24) |
| where the closed condition list sits in the contract | open |

## 7. Next steps

1. **The spike: DONE 2026-11-22**, results in `docs/research/26-race-model-spike.md`, decisions R3 (§3.6). It was: the full brief (method per check, data access, pitfalls, limits) is `~/dev/personal/pitwall-research/race-model-spike-2026-11-22/BRIEF.md`; scripts and results go there, one computation at a time (memory: limit parallel compute):
   1. pit loss: today's blend against the spread formula with a learned stop σ, leave one race out;
   2. between-session variation of pace offset, wear factor and stop time;
   3. ms against % of lap: which carries car and driver offsets better across tracks;
   4. the global difficulty slope's size: human laps against the AI field across lobbies; one track at different difficulties;
   5. τ_W against τ_S on the stored weekends.
2. **Revise the draft** with §4 and the spike's results; the user approves it explicitly. **Revision 2 written 2026-11-22** (same file, `2026-11-20-race-model-profiles-design.md`), **approved by the user on 2026-11-22** after outside reviews (findings 15–43, rounds R4–R12); the math document updated with it.
3. **The contract change** (§5): approved and applied 2026-11-22. Then the plans; the pilot on pit loss was dropped after Task 0a and the overnight experiment (R13, research 26 §7b, §7c): the project is planned per sub-project.

## 8. Where things are

- Draft: `docs/superpowers/specs/2026-11-20-race-model-profiles-design.md`; shelved plan: `docs/history/plans/2026-11-19-ai-profile.md`.
- Research: 23 (+ 23a–c), 24, 25 in `docs/research/`.
- Scripts: `~/dev/personal/pitwall-research/race-model-inventory-2026-11-20/`, `.../ai-teammates-2026-11-21/` (`teammates.cjs`, `ratings.py`, `difficulty.cjs` with outputs), literature notes in `.../research_notes/Grey box race model literature/`.
- Stored sessions read by the scripts: `~/.local/share/pitwall/pitwall.db` (read-only).
