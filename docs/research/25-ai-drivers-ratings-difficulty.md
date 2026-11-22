# 25. AI drivers, the game's ratings and AI difficulty

Status: research reference, 2026-11-21/22. Data checks on the stored sessions behind the race-model decisions of 2026-11-21/22 (`docs/superpowers/specs/2026-11-22-race-model-math.md` §5, `2026-11-22-race-model-review-decisions.md`). Scripts and outputs: `~/dev/personal/pitwall-research/ai-teammates-2026-11-21/` (`teammates.cjs` → `teammates.txt`, `ratings.py` → `ratings.txt`, `difficulty.cjs` → `difficulty.txt`). Data: `~/.local/share/pitwall/pitwall.db`, read-only, one feed per session uid, complete sessions only.

> **Re-checked 2026-11-22 (research 26 §6):** these scripts read the raw log, voided (flashback) facts included. On the projection the qualifying gaps and β (25 ms per pace point) are unchanged; four race gaps change and the race slope is 36 ms per point (not 40), r 0.77.

## Summary

1. **AI teammates are not equal.** In the same car, the AI drivers differ by up to 0.4–0.7 s a lap: Verstappen is 0.39 s faster than Tsunoda in qualifying (6 of 6 sessions, sd 0.23 s) and 0.77 s in races (9 of 10). So AI profiles per team mix two drivers; AI profiles are per AI driver.
2. **The game's pace rating explains a good part of it.** Against EA's 2025-season ratings, the qualifying gaps correlate with the pace-rating difference at r 0.62 (about 25 ms per point), the race gaps at r 0.83 (about 40 ms per point, inflated by dirty air). Exceptions remain (Hadjar–Lawson the wrong way round), so the rating is a parent, not the value.
3. **AI difficulty acts globally, as far as the data shows.** The AI field's spread and order are the same at difficulty 62–65, 80–83 and 90; per-driver slopes are small and unpatterned. Only 3 qualifying sessions are at 90.
4. **The data is thin.** Of 233 stored race sessions, 220 are fragments with fewer than 5 laps per car; about 13 real races, 10 qualifying and 9 practice sessions remain.

## 1. Data

- Stored sessions by kind (complete): race 233, qualifying 10, practice 9, none 15. Laps per car in race sessions: under 5 in 220, 5–14 in 5, 15–29 in 2, 30 or more in 6.
- Every team's two race drivers appear as AI in nearly all 257 sessions (names from Participants: `cars.name`); Mercedes and Ferrari are often human-driven (the league's seats), so Mercedes has no all-AI session in the substantial set.
- AI difficulty of the substantial sessions: 62, 65, 80, 83 and 90.
- Pitfall found and fixed: qualifying and practice reuse lap numbers across runs, so de-duplicating laps by lap number (correct for races, where a lap's confirmed record supersedes its provisional one) drops most qualifying laps.

## 2. AI teammate gaps

Method (`teammates.cjs`): sessions where both cars of a team are AI-driven throughout. Qualifying and practice: each driver's best valid clean lap. Race: the two drivers' clean laps on the same lap number (no in- or out-lap, no SC/VSC share, lap > 1, valid), same compound, tyre age within 2, fuel-corrected at 30 ms/kg; per session the median paired difference, kept with at least 5 pairs. Gap = first-named driver's time minus the second's (positive: the second is faster).

| Pair | Qualifying | Practice | Race |
|---|---|---|---|
| Leclerc – Hamilton | −0.05 s (6, t −0.3) | −0.20 (7) | −0.22 (4, 69 laps) |
| Tsunoda – **Verstappen** | **+0.39 (6, t 4.2)** | +0.60 (8) | **+0.77 (10, 212 laps, t 4.3)** |
| Albon – Sainz | +0.10 (6) | +0.17 (8) | −0.02 (8) |
| **Alonso** – Stroll | −0.42 (5, t −2.2) | −0.55 (8) | −0.61 (6) |
| **Gasly** – Colapinto | −0.29 (4) | −1.00 (8, t −3.5) | −0.57 (9, t −2.5) |
| Hadjar – **Lawson** | +0.21 (3) | +0.72 (8) | +0.30 (4) |
| **Ocon** – Bearman | **−0.73 (4, t −7.2)** | −0.01 (8) | −0.30 (10) |
| Norris – Piastri | −0.18 (6) | +0.04 (8) | −0.43 (9, t −2.3) |
| Bortoleto – **Hülkenberg** | +0.47 (4) | +0.81 (7) | +0.36 (6) |

Means over sessions (count). Per-session race values for Red Bull: +0.86 (track 30, difficulty 62), +1.64 (15, 65), +0.37 and +0.39 (13, 80), −0.17 (7, 90), +1.12 (12, 90), +0.70 and +1.64 (15, 80), +0.52 and +0.63 (31, 83); a few are fragments of the same race.

Caveats: race gaps are likely inflated where the slower teammate runs in the faster one's dirty air; qualifying is the cleaner number. Practice best laps mix programmes (fuel, tyres).

## 3. The game's ratings

Source: EA, "EA SPORTS F1 25: 2026 SEASON PACK – 2025 SEASON DRIVER RATINGS", dated 2026-05-20 (https://www.ea.com/games/f1/f1-25/news/f1-25-final-driver-ratings): the ratings for a 2025 season, matching the recordings' grid. The launch ratings (2025-05-08) are not published as a full table; the 2026 Season Pack page covers the 2026 grid. EA updates ratings during a season; which table each recording's game version used is assumed, not verified.

| Driver | Team | Overall | Experience | Racecraft | Awareness | Pace |
|---|---|---|---|---|---|---|
| Max Verstappen | Red Bull | 95 | 88 | 95 | 79 | 97 |
| Lando Norris | McLaren | 92 | 82 | 92 | 82 | 95 |
| Charles Leclerc | Ferrari | 92 | 82 | 91 | 90 | 94 |
| George Russell | Mercedes | 92 | 82 | 93 | 90 | 93 |
| Oscar Piastri | McLaren | 91 | 76 | 95 | 82 | 92 |
| Lewis Hamilton | Ferrari | 91 | 98 | 92 | 92 | 90 |
| Fernando Alonso | Aston Martin | 89 | 99 | 88 | 85 | 89 |
| Nico Hülkenberg | Kick Sauber | 86 | 88 | 87 | 90 | 84 |
| Alexander Albon | Williams | 85 | 83 | 89 | 78 | 84 |
| Pierre Gasly | Alpine | 85 | 83 | 85 | 82 | 85 |
| Carlos Sainz | Williams | 85 | 88 | 87 | 80 | 85 |
| Esteban Ocon | Haas | 83 | 83 | 82 | 85 | 83 |
| Isack Hadjar | Racing Bulls | 82 | 70 | 81 | 81 | 84 |
| Kimi Antonelli | Mercedes | 80 | 69 | 81 | 73 | 81 |
| Oliver Bearman | Haas | 80 | 71 | 83 | 70 | 80 |
| Gabriel Bortoleto | Kick Sauber | 79 | 68 | 78 | 79 | 80 |
| Yuki Tsunoda | Red Bull | 77 | 79 | 77 | 73 | 77 |
| Liam Lawson | Racing Bulls | 77 | 72 | 81 | 71 | 77 |
| Lance Stroll | Aston Martin | 77 | 84 | 79 | 75 | 75 |
| Franco Colapinto | Alpine | 73 | 68 | 71 | 73 | 75 |

### 3.1 Gaps against rating differences

Method (`ratings.py`): x = rating(second) − rating(first), y = the gap of §2 in s; correlation, a slope through 0, and the gaps' spread before and after removing the slope's prediction. Nine pairs (no Mercedes).

| Rating | Session | r | Slope | Spread of gaps: raw → after the slope |
|---|---|---|---|---|
| pace | qualifying | +0.62 | 25.1 ms per point | 392 → 307 ms |
| pace | race | +0.83 | 40.3 ms per point | 472 → 261 ms |
| overall | qualifying | +0.68 | 28.9 ms per point | 392 → 289 ms |
| overall | race | +0.85 | 43.9 ms per point | 472 → 245 ms |

| Pair | Pace difference | Qualifying | Race |
|---|---|---|---|
| Leclerc – Hamilton | −4 | −0.04 | −0.22 |
| Tsunoda – Verstappen | +20 | +0.39 | +0.77 |
| Albon – Sainz | +1 | +0.10 | −0.02 |
| Alonso – Stroll | −14 | −0.42 | −0.61 |
| Gasly – Colapinto | −10 | −0.28 | −0.57 |
| Hadjar – Lawson | −7 | **+0.21** | **+0.30** |
| Ocon – Bearman | −3 | **−0.73** | −0.30 |
| Norris – Piastri | −3 | −0.18 | −0.43 |
| Bortoleto – Hülkenberg | +4 | +0.47 | +0.36 |

Reading: the big rating gaps (Verstappen–Tsunoda, Alonso–Stroll, Gasly–Colapinto) show as big pace gaps; near-equal pairs (Leclerc–Hamilton, Albon–Sainz) as small ones. Hadjar–Lawson goes against the rating (3 qualifying sessions), Ocon–Bearman is larger than 3 points predict. The rating works as the parent of an AI driver's pace, with a per-driver deviation. The overall rating correlates slightly better than pace; nine pairs cannot separate the two.

## 4. AI difficulty

Method (`difficulty.cjs`): substantial sessions (at least 10 all-AI drivers with a pace: race median of at least 8 clean fuel-corrected laps; qualifying and practice best lap); each AI driver's pace relative to the session's AI median, in % of lap (+ = slower); then by difficulty. 22 sessions.

| Difficulty | Kind | Sessions | Field spread (median of |relative pace|) |
|---|---|---|---|
| 62–65 | race | 2 | 0.57 % |
| 62–65 | qualifying | 2 | 0.50 % |
| 62–65 | practice | 3 | 0.71 % |
| 80–83 | race | 4 | 0.39 % |
| 80–83 | qualifying | 3 | 0.67 % |
| 80–83 | practice | 5 | 0.51 % |
| 90 | race | 2 | 0.46 % |
| 90 | qualifying | 1 | 0.69 % |

Per AI driver, relative pace below 85 against 85 and above (sessions), and the least-squares slope per 10 difficulty points:

| Driver | < 85 | ≥ 85 | Slope (% per 10 points) |
|---|---|---|---|
| Verstappen | −0.93 (19) | −1.30 (3) | +0.07 |
| Leclerc | −0.85 (19) | −1.10 (3) | −0.15 |
| Hamilton | −0.73 (17) | −0.69 (1) | +0.15 |
| Russell | −0.67 (6) | −0.68 (1) | −0.00 |
| Norris | −0.57 (19) | −0.71 (3) | +0.04 |
| Piastri | −0.57 (19) | −1.14 (3) | −0.30 |
| Tsunoda | −0.32 (19) | −0.75 (3) | −0.04 |
| Antonelli | −0.14 (9) | −0.66 (3) | +0.13 |
| Alonso | −0.11 (19) | −0.18 (3) | −0.02 |
| Sainz | −0.09 (19) | −0.00 (3) | −0.08 |
| Albon | +0.03 (19) | +0.20 (3) | +0.14 |
| Hülkenberg | +0.10 (18) | +0.05 (2) | −0.29 |
| Ocon | +0.15 (18) | +0.00 (3) | −0.12 |
| Lawson | +0.32 (16) | +0.42 (3) | +0.21 |
| Bearman | +0.38 (17) | +0.77 (3) | +0.08 |
| Stroll | +0.40 (18) | −0.01 (3) | −0.05 |
| Gasly | +0.45 (18) | +0.49 (3) | +0.12 |
| Bortoleto | +0.58 (16) | +0.99 (3) | +0.05 |
| Hadjar | +0.87 (15) | +0.69 (3) | −0.20 |
| Colapinto | +1.17 (17) | +1.09 (3) | −0.14 |

Reading: no trend in the field's spread; the same order at low and high difficulty; per-driver slopes of ±0.3 % per 10 points with no relation to rating. Consistent with one global difficulty slope plus small per-driver deviations; with 3 sessions at 90 a real per-driver effect of that size cannot be excluded.

Not measured here: the global slope's size. It cancels within a session (every AI car shares the lobby's difficulty) and needs a reference that does not depend on difficulty: human laps against the AI field across lobbies, or one track at different difficulties across weekends (a spike item).

## 5. Consequences for the design

- AI profiles per AI driver, keyed by the game's driver id (decision R1-Q1).
- The ratings as entries of AI driver profiles, game-stated, per game version; the AI driver's pace parent `β · (rating.pace − r_ref)` with β ≈ 25 ms per point as the first estimate (decisions R2-Q1, R2-Q6; math §5).
- The car value per team becomes measurable as the team's AI laps minus their rating-based pace (car profile type, R2-Q1).
- One global difficulty slope with per-driver deviations (R2-Q5).

## 6. Open

- Whether each recording's game version used this ratings table.
- The overall rating against pace as the parent (nine pairs cannot separate them).
- Mercedes' pair (no all-AI session).
- More qualifying sessions would firm up β; race β needs dirty air modelled first.
