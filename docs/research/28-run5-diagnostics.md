# 28. Run5 diagnostics: the race model against the Euler run5 learning and closure

Status: research reference, 2026-12-07 (written up 2026-12-09, FIXRUN5). The evidence the run5 revision (`docs/superpowers/specs/2026-12-07-race-model-run5-revision.md`, R82–R88) and the `race-start` defaults cite. Sources: the Euler run5 jobs (race-model/euler 0c1433cb; jobs 23838959–63, 23841795–800; logs in `.superpowers/sdd/2026-11-22-race-model/h3/euler/run5/`), the agent reports `.superpowers/sdd/2026-11-22-race-model/reports/run5/diag.md` (§1–§4 here) and `research-closure.md` (§5 here), scripts in `reports/run5/diag-scripts/`. Data: the stored projections of the run5 learning set (38 rounds), every complete race.

## 1. Racecraft never read the race's pass difficulty

- `race-interaction`'s racecraft read the track's learned pass difficulty, never the race's own session value (`read` without a session ref in `estimate` and `observe`); the other `levelReads` estimators pass the session.
- Its learned shift follows (the track's difficulty − the race's own) with slope about 1: e.g. +0.74 → +1.11, +0.50 → +0.88, +0.30 → +0.51, −0.28 → +0.05, −0.48 → −0.05, Singapore −1.67 → −0.90 (six races).
- The remaining +0.2…+0.8 is the unweighted mean of per-driver fits (drivers with 1–5 zones high); weighted by zones 0.04–0.34. Racecraft's τ (about 0.31) is inflated by it.
- Fixed in FIXRUN5 (D11): the race's value read in `estimate` and `observe`, each session fitted on its own.

## 2. Stationary stop times come in three levels

- AI routine stops sit at three discrete levels, each ± 20 ms: about **2.5 s (14 %)**, **2.9 s (18 %)** and **3.33 s (68 %)**; no pattern by team, stop, flag or position.
- Human-driven stops are always at the lowest level: 2483–2516 ms.
- One race (session 17704413, Austin) has all 19 routine AI stops at 3290–3352 ms (sd 18; one repair 8529 ms; the human 2502 ms): p ≈ 7·10⁻⁴ if the stops were independent, so the level odds move per race (a session level). Its measure is sound: lane less stationary 19.86–19.97 s, as the other Austin race.
- So one normal stop time (σ_stop) is mis-specified. The shares give the track's baseline log-odds against level 3: ln(0.14 / 0.68) = −1.58, ln(0.18 / 0.68) = −1.33 (`pit-stop.levelOdds.1`, `.2`, R87).

## 3. Lap 1 is timed from lights out: the grid slope

- The game times lap 1 from lights out for every car: the line crossing less the lap-1 time agrees within 10–70 ms in 12 races; the stored lap-1 time is the game's last lap time.
- Lap 1 grows with the grid place: raw 400–690 ms per place; net of pace (each car's median of laps 2–6) 274–521 ms per race, pooled **384 ± 23 ms per place** (220 cars, 12 races; slots 8 m apart) (`race-start.gridSlopeMs`, R82).
- The gap at the end of lap 1 per grid place is 482–747 ms, mean about 620 ms: the forecast field's `gridGapMsPerPlace` 630 is that raw gap, about 40 % of it pace order.
- The grid slot is in the live state only (step 1's `gridPosition`): hence the `grid` fact (R82). A pit-lane starter is a `pitLane` car-location span at the frame racing opens on; none in the data (every car on track at lights out).

## 4. Big mistakes were masked by the flags they raised

- 13 mini-sectors more than 5 s slow, all classified neutralised, so none counted as a big mistake.
- In 12 of 13 the yellow, SC or VSC span opens after the mini-sector began (10–231 frames in): the incident raised the flag that masked it; the old rule counted a neutralisation covering any frame of the mini-sector.
- About 11 events, matching the declared 0.003 per lap.
- Laps 1–2 never get a reference (lap 1 is never clean; the reference uses earlier clean laps only), so mistakes there are undetectable.
- Fixed in FIXRUN5 (D15): a neutralisation counts for a mini-sector only if its span covers the mini-sector's start frame.

## 5. The closure's start windows

- Residual = measured − model, summed over the window's laps (start window: race laps 1–2).
- Over race laps 1–2 the model is **1.4–3.1 s per lap too optimistic** on every track (start windows +2.9…+6.2 s per two laps): no term acted on those laps (`shared/closure/index.ts`'s window table), and `tyre-warmup` learns nothing from race lap 1.
- Hence the learned race-laps-1–2 term per track with the track population as parent, one model for humans and AI (`race-start.lap1Ms`, `.lap2Ms`, `.driverMs`; declared 1500 ± 3000 ms, R82); expected none known yet (the split between lap 1 and lap 2 and between tracks is what learning finds).
