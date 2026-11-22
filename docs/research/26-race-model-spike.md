# 26. Race model spike: pit loss, between-session spread, units, difficulty slope, levels

Status: research reference, 2026-11-22. The spike the race-model decisions asked for (decision R1-Q5 B; `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` §7) before the draft `2026-11-20-race-model-profiles-design.md` is revised. Scripts, outputs and the working notes: `~/dev/personal/pitwall-research/race-model-spike-2026-11-22/` (`extract-sessions.ts`, `check1_pitloss.py` … `check6_research25_recheck.py`, each with its `.txt`). Data: `~/.local/share/pitwall/pitwall.db`, read-only, every complete race, qualifying and practice session as its projection.

## Summary

| Check | Result | Decides |
|---|---|---|
| 1 pit loss | vs track file: data want k ≈ 0.1–0.5, not 2; spread formula −35 % error from n = 2; vs same-track history (3 races): undecided; neutralised-lap filter matters most | pit loss is a good pilot |
| 2 between sessions | pace τ 0.40 s vs SE 0.14; wear field τ 6 % vs SE 1.3 %; stationary τ 9 ms, no driver effect | predictive spreads needed for pace and wear |
| 3 ms vs % | indistinguishable on these tracks (±3.5 % lap length) | needs a reasoned default (Q1) |
| 4 difficulty slope | −0.8 % of lap per 10 points (Suzuka one day; humans −0.64 ± 0.26) | declared default δ_diff |
| 5 τ_W vs τ_S | after difficulty: τ_W 0.21 % [0.06, 0.50], τ_S 0.44 % [0.29, 0.66] | weekend level weak; difficulty before levels |
| 6 research 25 | β quali unchanged 25 ms/pt; race 36 (was 40) | numbers updated |
| 8 lane loss over the stretch (added, pilot Task 0a) | σ_stop 0.13–0.37 s (old 0.86–2.73 s); Austin races agree within 0.1 s; stretch + stationary ≈ the track file (−2.5 %, +4 %); early stops +0.5–1.7 s; SC/VSC stops ≈ green against the field | **go** for the pilot; research 26 §1's k ≈ 0.1–0.5 was an artefact of the old measure |
| 7 weekend levels (added) | AI driver τ_v,W ≈ 0.17–0.26 % of a 0.40 % per-session swing; car noisy | earlier sessions shift a driver's race prior by about a third of what they showed |
| 9 the stretch lane loss through the simulator (added, §7c) | rejoin +0.15–0.18 places worse on both tracks, lap rows unchanged; the old measure carried the out-lap's tyre effect (Singapore +0.9 s, Austin −0.6 to −1.9 s against the field); today's cold term is one constant | lane loss ships with the tyre entries that take the stop's tyre part; every step is guarded by `pitwall score` through the simulator |

Method notes. Data: `~/.local/share/pitwall/pitwall.db`, read-only, every complete race, qualifying and practice
session **as its projection** (`extract-sessions.ts`: `projectionOfLog(logOfRows(rows))`, the engine's own module, so
void (flashback) and formation-hidden facts are skipped), one feed per session uid (the feed with the most laps).
Data files `sessions.json`, `stops.json` are gitignored; regenerate with `node --experimental-strip-types extract-sessions.ts`, then run `python3 checkN_*.py` (each writes its `.txt`).

## 0. Data found on the way

- **Research scripts must read the projection, not the log.** By design the DB stores the append-only log (C24): a
  flashback appends a void fact and removes nothing (C27), and readers see the projection (C28, C34). The research
  23/25 scripts queried the `facts` table directly, so they counted facts a flashback undid (69 void facts; 22 laps,
  and in Singapore 132101 four stops that appear twice, once voided). This spike reads the projection; the research 25 scripts
  are re-run on the projection in §6.
- **Usable sessions:** 38 sessions with ≥ 15 projected laps: 6 qualifying (Austin 2, Suzuka 3, Las Vegas 1, most
  one-shot), 8 practice, and races of which 6 have ≥ 10 AI drivers with ≥ 8 clean laps (Singapore, Austin ×3, Las Vegas,
  Suzuka 10 laps). Races with stops: 5 (Austin ×3, Singapore, Miami 2 counted green stops). Las Vegas: a red flag at
  lap 15–16 with free tyre changes, no stops; Silverstone 302743: about 6 cars stored.
- **Stops flagged `green` with neutralised laps:** the stop's flag is the flag at the stop; 5 Austin 303722 stops (lap
  11, out-lap 42–61 % under SC) and 12 Singapore stops (in- or out-lap 26–34 % under VSC) count as green with losses of
  30–36 s (55–69 s for two). Today's `pit-loss` counts them. Filter "clean" below drops stops whose in- or out-lap has
  ≥ 2 s neutralised.

## 1. Pit loss: today's blend against the spread formula

Script `check1_pitloss.py` → `check1_pitloss.txt`.

**Method.** Leave one race out. For a held-out race, its first n counted green stops (lap order) are known, n = 0, 1,
2, 3, 5; the prediction of the race's level is scored against the median of its remaining stops (absolute error, ms),
and the spread's 80 % interval against that median (level coverage) and against each remaining stop (stop coverage).
Two prior regimes: **file** (the track file's real-world default only: the cold start every new track has today) and
**history** (the other stored races on the same track: the calibration median; only Austin has them).
- today: `(n·median + 2·prior)/(n + 2)`.
- spread: precision-weighted `μ0 ± τ0` against the session centre `± σ_stop·√(c/n)`, centre mean, median or Huber
  (k 1.5); σ_stop the pooled robust SD of stops around their race median in the other races; τ0 from the other races
  (file: the spread of log(race median / file) across other tracks, grid posterior; history: race-to-race τ on the
  same track, grid posterior, plus the SE of their mean). `k_eff = σ²/τ0²` is the prior weight in stops the formula
  implies (today: 2 always).
- Also a sweep of fixed k ∈ {0, 0.25, 0.5, 1, 2, 4, 8}, and a variant learning a bias of the track file from other tracks.

**Data.** Clean green stops: Singapore 24 (median 25.1 s, file 22.0), Austin 46 / 12 / 17 (17.7, 19.4, 18.6 s; file
20.2), Miami 2 (15.7 and 33.4 s; left out of the averages). Stop noise σ_stop 1.1–1.9 s (Austin 203671 2.7 s with
contaminated stops). Race-to-race at Austin τ ≈ 0.8–1.0 s. Game against track file: Austin −9 %, Singapore +14 %,
Miami +26 % (2 stops): **τ_file ≈ 15 % ≈ 3 s**.

**Result (clean filter, no learned bias, mean absolute error in ms over 4 races, Miami out):**

| regime | n | today (k=2) | spread, mean | spread, Huber | best fixed k | k_eff |
|---|---|---|---|---|---|---|
| file | 0 | 2014 | 2014 | 2014 | – | 0.10–0.30 |
| file | 1 | 1379 | 1762 | 1749 | 1 (1138) | |
| file | 2 | 1389 | 921 | 920 | 0.25 (902) | |
| file | 3 | 1406 | 1015 | 1108 | 0 (1032) | |
| file | 5 | 953 | 676 | 560 | 0 (612) | |
| history | 0 | 1014 | 822 | 822 | – | 0.41–2.92 |
| history | 1 | 1171 | 1646 | 1638 | 8 (991) | |
| history | 2 | 1018 | 1299 | 1301 | 8 (985) | |
| history | 3 | 922 | 1272 | 1224 | 0 (773) | |
| history | 5 | 671 | 636 | 482 | 0 (542) | |

Level coverage of the spread's 80 % interval: file 0.75–1.0 (n ≥ 2), history 0.67–1.0; stop coverage 0.62–0.81
(single stops have heavier tails than normal).

**Reading.**
1. Against the track file, today's k = 2 trusts the file too much: the file is ~3 s off for the game, a stop is ±1.5 s,
   so the data want k ≈ 0.1–0.5 (formula and sweep agree); the spread formula cuts the error by a third from n = 2.
2. Against same-track history (three Austin races) the data cannot decide: k_eff 0.4–2.9, the best fixed k flips from
   8 (n ≤ 2) to 0 (n ≥ 3). Two Austin races have first stops ~1 s above their race's later median (an early-race effect
   or chance); three races cannot tell.
3. A learned bias of the file from other tracks is harmful (two or three tracks with opposite signs): keep the file as
   centre, widen its spread.
4. The robust centre (Huber) helps from n = 5; the neutralised-lap filter matters more than the centre.
5. Learned bias aside, the **filter matters more than the estimator**: today's counting of neutralised-lap stops as
   green adds 0.3–0.6 s error (see `check1_pitloss.txt`, filter "today").
6. SC and VSC: too few stops (Singapore VSC 25.3 s, Miami VSC 27.4 s, both against a file of 10–12 s; Austin SC 29–56 s
   against 9 s, the known double count, decision R1-Q6). No score possible.

**Decides.** Pit loss works as the pilot for the estimator mechanism: it has the clearest failure of a fixed blend
(k = 2 against a prior 3 s off) and a measurable σ_stop and τ. The data cannot yet show the spread formula better
than today against same-track history (3 races); that is a data limit, not a result against it.

## 2. Between-session variation

Script `check2_between_sessions.py` → `check2_between_sessions.txt` (and `check2_same_compound.txt`).

**Method.** Per value, the within-session SE of one session's estimate and the between-session spread τ (grid
posterior with a log-normal prior, `spike.py tau_posterior`; each thing its own mean, τ pooled across things).

| Value | Within SE | τ between sessions | τ / SE | Data |
|---|---|---|---|---|
| AI driver race pace offset vs the AI field (paired per lap number, fuel-corrected) | 143 ms (0.14 %) | **403 ms [361, 454]** (0.40 %) | 2.8 | 110 driver-sessions, 6 races, 20 drivers |
| same, each lap only against the same compound | 129 ms | 403 ms [357, 454] | 3.1 | 108 |
| AI driver best-lap offset, qualifying (τ + noise, upper bound) | – | ≤ 0.41 % (~390 ms) | – | 6 sessions |
| same, practice | – | ≤ 0.79 % | – | 8 sessions (programmes differ) |
| field wear factor per compound (log), wear/lap ÷ 70/usableLife | 0.013 | **0.059 [0.045, 0.081]** (≈ 6 %) | 4.5 | 14 session-compounds |
| AI driver wear factor vs the field (log) | stint noise 0.042 | persistent driver effect ≈ 0.024 (sd of driver means 0.028 vs 0.014 from noise) | – | 20 drivers |
| stationary time, field level | 8 ms | **9 ms [3, 25]** | ~1 | 4 races, 107 stops (3.32 s) |
| stationary time, driver effect | stop sd 313 ms | none (sd of driver means 134 vs 137 expected from noise) | – | 19 drivers |

**Reading.**
1. **Pace: the predictive spread dominates.** An AI driver's race offset moves ±0.4 s from race to race, three times its
   in-race SE. A profile learned from many races still predicts the next race only to ±0.4 s; the spread a run uses
   must be predictive (τ² + SE²), not the posterior SE (finding 5 confirmed). Part of τ is race-specific (dirty air,
   strategy, position), and qualifying gives the same size (≤ 0.41 %), so it is not only race traffic.
2. **Wear: the field factor moves ~6 % between sessions** (0.56–0.69), 4–5× its SE; it is a session effect for wear,
   learned like `E` (finding 5 applies). A driver's own wear factor is small (~2.4 %) and hard to learn.
3. **Stationary time is a constant** (3.32 s ± 9 ms between races) with no AI driver effect: no per-driver stop-time
   entry for AI drivers is supported by the data; a human's may still differ.
4. The wear factor here (0.56–0.69) is below research 22's 0.86: a different measure (mean of four corners per lap
   here). The model must use one measure (research 23a), so the declared default needs restating in that measure.

## 3. ms against % of lap

Script `check3_ms_vs_pct.py` → `check3_ms_vs_pct.txt`.

**Method.** The AI driver offsets of check 2 (race, paired per lap number) and the qualifying best-lap offsets, each in
ms and in % of the session's AI median lap (the % one expressed in ms at the grand mean lap, so both compare); per team
the mean of its two AI drivers (the car value). Pooled between-session τ in each unit, and leave one session out
(predict a driver's offset from his other sessions, in each unit, converted at the held-out session's lap).

| Measure | unit | driver τ | team τ | held-out MAE |
|---|---|---|---|---|
| race pace (6 races) | ms | 403 [361, 454] | 307 [262, 368] | 380 ms |
| | % | 407 [364, 459] | 314 [267, 376] | 382 ms |
| qualifying best lap (6) | ms | 354 [314, 403] | 314 [267, 376] | 362 ms |
| | % | 361 [320, 407] | 323 [273, 387] | 367 ms |

**Reading.** The data cannot tell the units apart: the stored tracks' lap lengths span only −3.4 % … +3.8 % of their
mean (Suzuka 91–98 s, Singapore 99 s, Las Vegas 96–102 s, Austin 97–104 s), so a 1 s offset carried in % moves by
±0.05 s, far inside τ 0.4 s. Across the calendar (Monaco ~72 s, Spa ~106 s) the difference would be −0.20 … +0.18 s
per second of offset: the decision matters, but only data from short and long tracks can make it.
Side result: of a driver's 0.40 s session-to-session spread about 0.16 s is shared with the teammate (team τ 0.31 s
against 0.40/√2 = 0.28 s for independent drivers): a car-by-track (or car-by-session) effect exists but is small.

**Decides.** Nothing from data (decision R2-Q3 C cannot be met by the spike). A reasoned default is needed: see
questions (§7).

## 4. The global AI difficulty slope

Script `check4_difficulty_slope.py` → `check4_difficulty_slope.txt`.

**Method.** Two references that do not depend on difficulty. (1) Humans: per session the AI field (median of AI
drivers' best lap, or median clean fuel-corrected race lap) minus the human's, %; slope on difficulty within each
person × team × session kind, pooled by inverse variance (per-session noise floored at check 2's τ 0.4 %). Persons by
memory "league drivers" (Asymetrisch: Spieler:in/Player and the Mercedes seats in Japan, Miami, Texas 11-04; DR:
david-reinhardt and the Ferrari #44 seat; Las Vegas 11-20 unattributed). (2) One track, one day, one player: Suzuka
2026-11-06 at difficulty 65, 80 and 90, the AI field's own pace.

| Reference | Result (% of lap per 10 difficulty points; − = AI faster) |
|---|---|
| Suzuka 11-06 qualifying, AI median best: 93.466 s (65), 92.210 s (80), 91.545 s (90) | −0.90 (65→80), −0.72 (80→90) |
| Suzuka 11-06 practice: 95.620 s (65), 94.409 s (80) | −0.85 |
| Suzuka 11-06 qualifying, AI top-5 median: 92.432, 91.097, 90.539 s | −0.96, −0.61 |
| Humans, pooled (Asymetrisch practice −1.17 ± 0.54, qualifying +0.15 ± 0.58, race −0.81 ± 0.44; DR race −0.53 ± 0.57) | **−0.64 ± 0.26** |

**Reading.** The slope is about **−0.8 % of lap per 10 points** (≈ −75 ms per point at a 95 s lap), close to linear
from 65 to 90 (slightly flatter at the top). In rating terms 10 difficulty points ≈ 30 pace-rating points at β 25 ms.
- **Difficulty against date (side-agent caveat).** Every 62–65 lobby is from 10-30 to 11-06 and the 80–90 lobbies are
  later, so the human-referenced slope mixes difficulty with the humans' improvement; improvement makes the AI look
  relatively slower at the later, higher difficulties, biasing that slope toward 0. The Suzuka check has no human
  reference and its three qualifying sessions lie within one day, so it separates difficulty from date. Best of all,
  difficulty 65 (01:00) and 90 (01:47) ran 47 minutes apart: 93.466 → 91.545 s, **−0.82 % per 10 points**, with no
  time for improvement or track change between them; the 80 session (22:47) fits between them in pace, not in time.
  The human-referenced slope (−0.64) is the smaller, as the improvement bias predicts.
- Per-driver slopes were already shown small (research 25 §4).

**Decides.** The global slope's size for the declared default: δ_diff ≈ −0.08 % per point (or −75 ms per point),
spread ~±0.02 %/point; learned in the AI stage as decided (R2-Q5 A).

## 5. τ_W against τ_S

Script `check5_weekend_vs_session.py` → `check5_weekend_vs_session.txt`.

**Method.** Per session the AI field's pace (log, %), tracks with ≥ 2 weekends (Suzuka 4 weekends, Austin 4; 15
sessions, 5 weekends with ≥ 2 sessions). Model `y = T_track + κ_kind + δ·(D − 90) + W + E + noise`, T and κ fixed
(evolution between session kinds systematic), W ~ N(0, τ_W²), E ~ N(0, τ_S²); REML likelihood on a 2-D grid with a
log-normal prior on each τ (median 0.5 %, sd log 1.5).

| δ | τ_W | τ_S | P(τ_W > τ_S) |
|---|---|---|---|
| −0.08 %/point (check 4) | 0.21 % [0.06, 0.50] | 0.44 % [0.29, 0.66] | 0.18 |
| 0 (no correction) | 0.80 % [0.41, 1.35] | 0.52 % [0.31, 0.94] | 0.74 |

Kind offsets against the race (log %): qualifying −3.6, practice −1.3.

**Reading.** Without the difficulty term a large weekend level appears, and it is the lobby's difficulty. With it the
weekend level is small (~0.2 %, ~0.2 s) and the session level dominates (~0.45 %). The intervals are wide (5
multi-session weekends; the three Suzuka "weekends" of 11-06 are one evening with three lobbies). Caveats: race-session
pace mixes race length (20 vs 56 laps) and strategy, which here land in τ_S; practice best laps mix programmes.

**Decides.** The weekend level does not clearly show beyond difficulty. The three-level structure (R2-Q4 A) costs
nothing if τ_W is learned (a small τ_W makes W ≈ 0); the practice → race carry-over it was meant to give is then
small. The difficulty term must come before the levels, or the weekend level absorbs it.

## 6. Research 25 on the projection

Script `check6_research25_recheck.py` → `check6_research25_recheck.txt` (prompted by a side note: research 25's
`teammates.cjs` read the raw log).

- Qualifying teammate gaps: identical to research 25 (no voided qualifying laps). **β (pace, qualifying) 25.1 ms per
  point, r 0.62: unchanged.**
- Race paired gaps change for four pairs (Albon–Sainz −0.02 → +0.17 s, Alonso–Stroll −0.61 → −0.40, Bortoleto–Hülkenberg
  +0.36 → +0.12, Hadjar–Lawson +0.30 → +0.39): voided laps and the session set (complete, ≥ 15 projected laps). Race
  slope 40.3 → **35.9 ms per point**, r 0.83 → 0.77.
- Research 25's conclusions stand; its race numbers should be replaced by these.

## 7a. Weekend levels of AI drivers and cars (check 7, added after the third outside review)

Script `check7_weekend_driver_levels.py` → `check7_weekend_driver_levels.txt`.

**Method.** Per AI driver and session the offset against the AI field (% of lap; race paired per lap number, practice and
qualifying best clean lap); per driver and session kind the deviation from the driver's mean over that kind; over pairs
of sessions of different kinds of one driver, the mean product of deviations in the same weekend against different
weekends: τ_v,W² ≈ cov(same) − cov(different), 80 % bootstrap interval. Cars: the team's mean of its two AI drivers.

| Pair | AI driver τ_v,W | difference [80 %] | Car τ_v,W |
|---|---|---|---|
| qualifying / race (40 same-weekend pairs) | 0.26 % | +0.067 [+0.030, +0.106] %² | 0.26 % |
| practice / qualifying (77) | 0.24 % | +0.057 [+0.024, +0.091] | 0.18 % |
| practice / race (72) | 0.17 % | +0.031 [−0.010, +0.073] | ≈ 0 |

**Reading.** About 0.2–0.25 % of an AI driver's 0.40 % per-session swing (§2) is shared within a weekend. A weekend is
one track and one difficulty, so this mixes form, driver-by-track fit and the per-driver difficulty deviation; for the
race of the same weekend they act alike. Worked through (τ_d,W 0.22 %, τ_d,S 0.33 %, qualifying +0.50 ± 0.15 %): the
race prior shifts +0.13 % and narrows from ± 0.40 to ± 0.38 %. For the field (§5) practice at +600 ms shifts the race
prior by about +110 ms and narrows it by about 2 %. Earlier sessions shift priors by about a third of what they showed;
the race's own laps do most of the narrowing.

## 7b. Task 0a of the pit-loss pilot: lane loss over the stretch (check 8) — GO

Scripts `extract-crossings.ts` → `crossings.json` (gitignored), `check8_stretch_lane_loss.py` → `check8_stretch_lane_loss.txt`, `stops_stretch.json` (gitignored); leave-one-race-out with check 1's code: `STOPS=stops_stretch.json OUT=check8_loro.txt python3 check1_pitloss.py`.

**Method** (design R10, findings 35, 43): per counted stop, the car's last mini-sector boundary at or before pit-lane entry and first at or after exit; its elapsed time between them; every car that made no stop in the stop's lap or the next, its elapsed time between its own crossings of the same two segments nearest in time; the median, scaled by the car's pace ratio to the field over its last 3 clean green laps; loss = elapsed − scaled median − stationary.

| Race | stretch: n, median, robust SD | old in-lap + out-lap: n, median, robust SD | track file (real F1, incl. stationary) |
|---|---|---|---|
| Singapore 132101 | 26, 19 630, **196** ms | 24, 25 136, 1 277 | 22 036 |
| Austin 547952 | 46, 16 428, **212** | 46, 17 733, 1 082 | 20 208 |
| Austin 303722 | 12, 16 529, **374** | 12, 19 360, 859 | 20 208 |
| Austin 203671 | 18, 16 532, **129** | 17, 18 573, 2 727 | 20 208 |
| Miami 619431 | 2, 16 250 | 2, 24 529 | 19 398 |

**Reading.**
1. **σ_stop falls 5–20×** (0.13–0.37 s against 0.86–2.73 s) and **the three Austin races agree within 0.1 s** (16.43, 16.53, 16.53 s). The go criterion (σ_stop at most the old one; no race median moving without a reason) holds by a wide margin.
2. **The track file was not wrong; the old measure was.** Stretch loss + the game's stationary time (3.32 s) = 19.7 s at Austin, 22.9 s at Singapore, against the file's real-F1 20.2 and 22.0 s (−2.5 %, +4 %). Research 26 §1's "file 9–26 % off" (and so its k ≈ 0.1–0.5) came from the in-lap + out-lap measure, which mixes in the fresh-tyre gain and traffic (paired difference stretch − old: −1.2 to −5.5 s per race). Against the stretch measure the file is a good prior (about ±1 s). The declared default needs the file's stationary time replaced by the game's (lane = file total − real-F1 stationary, then + the game's stop time where a total is wanted).
3. **Leave one race out** (clean filter, no learned bias, mean absolute error over 4 races, Miami out): against history (Austin) **69 ms at n = 0** (old measure: 822–1014 ms); against the file 3.4 s at n = 0 (the file's real stationary and other differences), 0.43–0.49 s after 1–2 stops with a robust centre (old: 0.9–1.8 s). With 1–5 stops against history the error grows to 0.3–0.7 s: see 4.
4. **Early stops read high:** stops in the first ~13 laps are 0.5–1.7 s above the race's later ones (Austin 547952 laps 4–13: 16.8, 18.1, 17.5; 203671 lap 6: 17.0); likely damage repairs (front wing) or a bunched field. A race's first stops are exactly these, so "the first n stops" is the worst sample. For the pilot: check damage (CarDamage) on those stops, and consider the stop's lap as an input or a guard.
5. **Gross outliers:** two Austin stops of 116–118 s (lap 14, repairs or garage), one of 9.4 s: the robust centre and a sanity range (for example ±40 % of the prior) handle them; the plain mean does not (MAE 10.6 s at n = 5).
6. **SC and VSC stops** lose about as much against the (also neutralised) field as green ones on these few stops: Austin SC 16.0–16.5 s (green 16.4), Singapore VSC 19.1 s (green 19.6); Miami SC splits into 14.4–15.3 s and 21.1–21.5 s (the second group likely queued behind a teammate: double stacking). Against the track file's SC 9.1 s and VSC 12.1 s this is a large difference. Most of these stops were made early in the neutralisation (in-lap 27–68 s neutralised), when the field had not yet slowed for the whole stretch. A question for the user (§11), not a model change.
7. A stop with a neutralised out-lap but a green stretch reads like a green stop (Singapore lap 41: 19.6–19.9 s): on the stretch measure the condition is the stretch's, not the lap's.

## 7c. The pit-loss experiment through the simulator (overnight 2026-11-22; the pilot dropped after it)

Temporary branch `experiment/pit-loss-fixes` (deleted; its diff kept as `pitwall-research/pit-loss-experiment-2026-11-22/experiment.patch`): today's `pit-loss` calculator with the stretch lane loss of §7b (+ the session's stationary median), the track file as the only prior, the precision-weighted blend (τ = 15 % of the prior, σ_stop default 300 ms, floor 150, the π/2 factor of a median from n ≥ 3), an outlier guard (±40 % of the prior), the in-lap share from the stretch. Scored with `pitwall score` against main 159dd7ce on the Texas race (two feeds of the same race) and Singapore (`pitwall-research/pit-loss-experiment-2026-11-22/`: `score.sh`, `compare.py`, `notes.md`). The user then dropped the pilot as its own step (2026-11-22): the full project is built instead; these findings carry into its plan.

Error = actual − predicted (`forecast-score/tables.ts`): a rejoin bias > 0 means the simulator charges a stop too little.

| Race | rejoin AI: mean abs / bias, main → experiment | undercut AI (ms) | lap-time rows |
|---|---|---|---|
| Singapore (n 32, 11) | 0.88 / +0.63 → 1.06 / +1.00 | 2682 / −1319 → 2719 / −1204 | unchanged (±1 ms) |
| Austin car 00 (n 39, 26) | 2.13 / −0.59 → 2.28 / −0.79 | 8715 / −1952 → 8743 / −2350 | unchanged |
| Austin car 01 (n 40, 27) | 2.17 / −0.57 → 2.33 / −0.82 | 8890 / −1423 → 9009 / −1651 | unchanged |

**Reading.**
1. **The right pit loss alone makes rejoin slightly worse** (+0.15–0.18 places) on both tracks, in opposite directions: Austin's stop already cost too much and gains ~2 s; Singapore's cost too little and loses ~2.2 s.
2. **Why: the old measure carried the out-lap's tyre effect, which differs by track.** Check 9 (`pitwall-research/race-model-spike-2026-11-22/check9_outlap_remainder.py`): the rest of the out-lap after the stretch, car against the scaled field, is +0.9 s at Singapore (n 25) and −0.6 to −1.9 s at Austin (three races); the next lap −1.2 s and −2.0 to −2.4 s. Today's lap model gives every compound and track one cold term (`coldTyreLap1Ms` 410, lap 2 0, on the wrong lap). Check 9 is raw: it still holds the fresh-set gain (old set's wear, new compound), so whether the design's per-compound warm-up + fresh offset + wear explain the track difference is not yet shown.
3. **Consequence for the build order:** the stretch lane loss must not reach the simulator before the tyre entries that take over the stop's tyre part (warm-up on the out-lap outside the stretch, finding 42; fresh offset; loss per % wear). They ship together, or the rejoin and undercut rows regress.
4. **An estimator's own check is not enough.** Leave one race out on the lane loss (§7b) passed by a wide margin; only the simulator rows (rejoin, undercut, SC stop) showed the regression. Every migration step's accuracy guard runs `pitwall score` through the simulator, not only the estimator's error.
5. **Pit loss is not the main rejoin error:** about 0.1 places per second of stop cost, against mean absolute errors of 0.9–2.2 places; undercut errors of 2.7–9 s and the SC stop's +11.9 s bias (Singapore, n 6; likely the SC stop loss counted twice, research 23) lie elsewhere.
6. **Build notes for the stretch helper** (from the branch): a binary-search window of ±200 s of crossings around the stop; at least 3 cars to compare with; pace ratio over the car's last 3 clean green laps against the field's median (≥ 5 cars); the field excludes cars pitting in that lap or the next; penalty stops none; crossings must be in log order; the calculator's `reads` gains `miniSectors`; unit tests built without crossings need a defined fallback (none, `noReference`, not the old measure). Scoring three races takes ~65 min serially; a fresh worktree needs `pnpm gen` before `pitwall score`.

## 7. Questions for the user (findings that touch a decision)

Answered 2026-11-22 (decisions record §3.6, R3): 1 % of lap; 2 keep three levels, τ_W learned; 3 all drivers, pooled (fairness); 4 and 5 taken.

1. **ms or % of lap (R2-Q3 C).** The spike cannot decide (§3). Options: (a) % of lap (offsets scale with lap length:
   a car or driver gap comes per corner, and the game's difficulty acts in % (§4); recommended), (b) ms, (c) keep it
   open until a short and a long track are recorded (Monaco/Spa-type).
2. **The weekend level (R2-Q4 A).** After the difficulty term it is small and uncertain (§5). Keep the three levels with
   learned τ_W (recommended: no cost, the data decides later), or drop W?
3. **Stop time per AI driver.** No AI driver effect in stationary time (§2 c); keep the entry for humans only, with AI
   drivers reading the population value (recommended), or keep it for all with pooling?
4. **Track-file pit losses.** The real-world OpenF1 defaults are 9–26 % off the game; their declared spread should be
   wide (~15 %), and green stops with neutralised laps must not count as green (both into the pit-loss pilot).
5. **Wear measure.** The field factor is 0.56–0.69 in the mean-of-four-corners measure, against 0.86 in research 22:
   restate the declared default in the one measure the model uses.
