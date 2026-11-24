# 27. Item 23: the game's `lapDeltaTime` against the real lap-time loss

Status: research reference, 2026-11-24. Task S2 of the race model Plan 2 (`docs/superpowers/plans/2026-11-22-race-model-plan-2-estimators.md`), deferred strategy item 23; math §3.2 "Wear within a stint" (R36), R38, R50, R56, R68. Scripts and outputs: `~/dev/personal/pitwall-research/race-model-item-23/` (`extract.ts` → `laps.json` (gitignored data), `curve.py` → `curve.txt`, `analyse.py` → `results.txt`, `results.json`; `stops_did.py` → `stops_did.txt`). Data: the check data of S1 (`.superpowers/sdd/2026-11-22-race-model/check-data/pitwall.db`, schema 8 with weather records), opened read-only; every complete race **as its projection** (`projectionOfLog(logOfRows(rows))`, research 26 §0), one feed per session uid (the feed with most laps), the current lap per car and lap (`currentLaps`).

## Summary

| Measure (AI laps) | ratio measured / stated | spread | n |
|---|---|---|---|
| all compounds, β per compound, pooled | **1.30** | ± 0.06 within; by session (= by round) 90 % [0.95, 1.34] | 6 races, 6 rounds, 1536 laps |
| all compounds, one β per race | 1.25 | ± 0.08 within; random effects 1.15 ± 0.13 (τ 0.18); by session 90 % [0.72, 1.33] | 6 races, 1536 laps |
| C3 | 1.33 | ± 0.09; by session 90 % [1.24, 1.55] | 5 races, 658 laps |
| C4 | 1.27 | ± 0.13; by session 90 % [0.81, 1.33] | 5 races, 701 laps |
| C5 | 1.27 | ± 0.13 (2 races, no bootstrap) | 2 races, 104 laps |
| C1, C2 | 0.55 ± 3.0, −0.7 ± 2.5 | not identified | 1 race each, 31 and 42 laps |
| setting `full`, one β per race | **1.29** | ± 0.08; random effects 1.26 ± 0.12 (τ 0.13); by session 90 % [0.82, 1.35] | 4 races (Singapore, Austin, Las Vegas, Suzuka), 1269 laps |
| setting `mediumLong`, one β per race | **0.74** | ± 0.28 (2 races, no bootstrap) | 2 races (both Austin), 267 laps |
| E3's linear form (lossPerPct × wear %), β per compound | 1.52 | ± 0.08; by session 90 % [1.09, 1.60] | 1536 laps |
| E3's linear form, `full` / `mediumLong` | 1.51 ± 0.11 / 0.68 ± 0.27 | | 1269 / 267 laps |
| pit-stop difference in differences (no model; `full` only) | 1.33 | by stop 90 % [1.19, 1.50] | 22 stops, 2 races |
| humans | – | not measurable | 27 clean laps in all races |

The game's `lapDeltaTime` **understates** the lap time a worn set really costs the AI in full-distance races by about 25–35 %, and E3's linear form (one loss per % times wear %) by about 50 %. In the two `mediumLong` races the ratio is below 1 (0.74 ± 0.28), 1.9 σ below the full-race value.

## 1. Method

**The stated loss.** The TyreSets values on each lap record (lap end; `LapRecord.tyreSets`) give the fitted set's `lapDeltaMs` (always 0) and each new set's delta against it. The game's stated loss of the fitted set is `S = 0 − delta(new set of its visual compound)` in ms. For a car with no new set of its compound left (about half the laps), S comes from the race's own curve of that number against the set's wear % (median per integer %, linearly interpolated; the variant "direct only" drops these laps). The lap's S is the mean of the previous lap's end (same set) and this lap's end.

The game's curve is **not linear in wear** (`curve.py` → `curve.txt`, e.g. Singapore and Austin): about 25–40 ms/% up to 5–6 %, 70–130 ms/% between 6 and 12 %, then 60–70 ms/%. Over 20 % wear it reaches 1.3–2.1 s (hard/medium) and 2.1 s (soft at Singapore). The curve is the same at both race-length settings (Austin C4: 79 ms/% through 0 in the full race, 79–84 in the `mediumLong` ones). So the stated loss carries no race-length setting of its own.

Two forms are tested: **A**, the game's own number per lap; **B**, E3's form: `lossPerPct × wear %`, where lossPerPct is the slope through 0 of the game's number on set wear % per race and compound (what E3 learns), and wear % is the mean of the four corners at the lap's middle.

**The measurement** (R38's fallback, "cars on different set ages in the same laps"). Per race, a robust (Huber, k 1.345, laps beyond 5 robust σ dropped) two-way fixed-effects regression:

```
lap time(c, l) = a_c + b_l + o_visual compound + β_(compound) · S(c, l) + 30 ms/kg · (fuel(c, l) − field mean fuel at lap l) + e
```

`a_c` is the car (car, driver, difficulty), `b_l` the lap number (evolution and the field's common fuel cancel), `o` the fresh-set compound offset. β = measured / stated. The identification comes from cars pitting on different laps and wearing at different rates. A car's laps are only compared with the field's laps in the same lap.

**Clean laps:** valid; no in- or out-lap; no SC/VSC share; race lap > 1; set age at lap start ≥ 2 (warm-up laps 1–2 out); dry slicks; no rain at any weather record up to the lap's end (`lightRain`, `heavyRain`, `storm`); no AI car on inter or wet up to the lap's start; wing and floor damage ≤ 10 %; fuel, wear and tyre sets known (realism-hidden sets skipped, never read around).

**Spreads:** within a race, a car-cluster bootstrap (300 resamples, robust SD). Pooled, the precision-weighted mean of the races' β; across races, a bootstrap over sessions and over rounds (weekend ids; 2000 resamples), and a moment random-effects estimate with its τ. Here every usable race is its own round, so the two bootstraps are the same.

**Cross-check without a model** (`stops_did.py`). For each green AI stop (in-lap and out-lap not neutralised), the stopper's mean clean lap time over laps p+3…p+5 minus that over p−3…p−1, minus the same for the field of cars with no stop in that span. This is set against the stated change: S after − S before, plus the game's fresh-set offset of the new compound against the old one, minus the field's stated change. The ratio is a regression through 0.

## 2. Data

| Race | track | setting | clean AI laps | used |
|---|---|---|---|---|
| 927133 (wk 132101) | Singapore | full (62) | 580 | yes |
| 662410 (wk 547952) | Austin | full (56) | 403 | yes |
| 791392 (wk 290778) | Las Vegas | full (50) | 173 | yes (most sets realism-hidden; a red flag with free tyre changes) |
| 106587 (wk 145882) | Suzuka | full (53) | 113 | yes (a partial race, 199 laps stored) |
| 131598 (wk 303722) | Austin | mediumLong (20) | 186 | yes |
| 730646 (wk 203671) | Austin | mediumLong (20) | 81 | yes (117 laps with sets hidden) |
| 637999 Miami, 267960 Silverstone | | | 0 | wet (storm; light rain on inters) |
| 776021, 320500, 269305, 155259 Suzuka; 671720 Suzuka; 323341 Las Vegas | | | 0–47 | under 60 clean laps (restarts, sets hidden) |

No other race-length setting was stored (one `short` race had under 100 laps). Practice was not used: "the same laps" in practice needs the race-clock window (R42), and fuel programmes differ by car. Humans are left out: 27 clean human laps in all races (at most 12 in one), too few for a β. Their rows are dropped from the fits, not pooled.

## 3. Results

Per race, form A, one β per race (`results.txt`, "one beta for every AI compound"): Singapore 1.38 ± 0.11, Austin full 1.27 ± 0.12, Las Vegas 0.25 ± 0.63, Suzuka 0.83 ± 0.44, Austin `mediumLong` 0.84 ± 0.33 and 0.46 ± 0.55. The two well-identified races (Singapore, Austin full) agree with each other at 1.3–1.4. The other four are wide and lie below 1, which is what pulls the session bootstrap's lower bound down.

Per track and compound (form A, β per compound): Singapore C3 1.54 ± 0.17, C4 1.30 ± 0.19, C5 1.28 ± 0.13; Austin C3 1.26 ± 0.11, C4 1.26 ± 0.17 (3 races); Suzuka C2, C3 and Las Vegas C4, C5 not identified (SE 1.3–3.0). Per setting and compound: `full` C3 1.33 ± 0.09, C4 1.32 ± 0.13, C5 1.27 ± 0.13; `mediumLong` C3 1.68 ± 0.67, C4 0.82 ± 0.43.

**Robustness** (form A, β per compound, all races pooled): fuel γ 0 → 1.29 ± 0.06, γ 20 → 1.30 ± 0.06; set age ≥ 3 → 1.34 ± 0.07 (`mediumLong` 1.20 ± 0.21); direct laps only (no curve fill, 862 laps) → 1.20 ± 0.11, random effects 1.17 ± 0.13 (`full` 1.29 ± 0.13, `mediumLong` 0.90 ± 0.23). The pit-stop cross-check (Singapore and Austin full only) gives 1.33, by stop 90 % [1.19, 1.50] (22 stops; same compound 1.29 [1.14, 1.47]; strict windows 1.53 [1.32, 1.76], 11 stops). Every variant puts the full-distance ratio at 1.2–1.5.

**Agreement with earlier research.** Research 21 §5 measured 74 ms/% in full races against 48 ms/% in short ones. The game states the same curve at both settings (§1), so the measured ratio falls with the race-length setting, as found here (full 1.29, `mediumLong` 0.74).

## 4. Caveats

- **Few races.** Six usable races in six rounds, and the full-race result rests mainly on two of them (Singapore, Austin 547952). The `mediumLong` slice is two Austin races. The between-race bootstraps run on 4–6 groups with very unequal precision, so their percentile intervals are rough and skewed.
- **The curve fill.** Half the laps take S from the race's curve (no new set of the compound left). Without them the ratio drops to 1.20 ± 0.11, still above 1.
- **What "real" includes.** The measured loss is everything that changes with the set's state in the AI's lap time, including any AI tyre management on worn sets. That is the lap time the model must predict.
- **The S-shape.** E3's linear form fits worse than the game's own curve (1.52 against 1.30). Part of the linear form's ratio comes from the shape, not the level.
- **Humans:** no measurement. Whether a person's loss matches the game's statement is untested.
- **Not separated:** traffic and dirty air (noise in `e`); per-corner wear patterns; wear above about 35 % (no laps there).

## 5. Verdict

The measured-to-stated ratio is **not 1 within its spread overall**: 1.30 ± 0.06 within races. Between races the session bootstrap's 90 % interval [0.95, 1.34] and the random-effects 1.15 ± 0.13 only just reach 1, and only because of four weakly identified races. **Per compound** C3 1.33 ± 0.09 excludes 1. C4 (1.27 ± 0.13) and C5 (1.27 ± 0.13) are above 1 by about 2 σ (C4's between-race interval [0.81, 1.33] reaches 1). C1 and C2 are not identified. **Per race-length setting**, `full` is 1.29 ± 0.08 (random effects 1.26 ± 0.12; pit-stop check 1.33 [1.19, 1.50]): not 1. `mediumLong` is 0.74 ± 0.28 on two Austin races: 1 within its spread, but 1.9 σ below `full`. E3's linear form is further off (`full` 1.51 ± 0.11, `mediumLong` 0.68 ± 0.27). By the S2 rule ("if any setting's measured-to-stated ratio is not 1 within its spread"), the trigger is met for `full`. The data suggest that the real loss per % differs between settings while the game's statement does not. That would make math §3.2's fallback the indicated change: loss per % learned from lap times, with the race-length setting as its condition (R68), as a within-stint block with evolution. This is a spec change for the user. The `mediumLong` value and every human value stay thin until more races are recorded.
