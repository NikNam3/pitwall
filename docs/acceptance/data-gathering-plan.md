# Data-gathering plan (race model)

Status: proposed 2026-11-30. What to record next so the learned profiles become useful on every track, including tracks we never race. Why: the held-out check of 2026-11-29 (Euler job 23001238) and the data count in `.superpowers/sdd/2026-11-22-race-model/progress.md`.

## Where we stand

About 4,400 clean race laps (all cars), well covered only at Austin (4 races, 1,627 laps) and Singapore (1 race, 1,159). C2 appears only in Suzuka practice; C1 only at Austin and Suzuka. No person profile has data (every human lap ran unassigned). Safety cars and incidents: far too few full races.

## The goal in one line

**4 full weekends on 4 different anchor tracks**, covering every dry compound in long practice runs, every race run to the flag, every human seat assigned. That roughly triples the clean race data and gives every compound real stints.

## The four anchor weekends

Pick from each row one track that is on the league calendar (or the first in the row). In the game you choose soft, medium and hard only; the track decides which actual compound (C1–C6) each one is. The column below is the real-F1 allocation from memory: the game's may differ, and the first weekend shows it. Pitwall records the actual compound of every lap, so the supervisor ticks the tally after each import.

| # | Track kind | Track (pick one) | Covers | Done |
|---|---|---|---|---|
| 1 | high wear, hard compounds | Bahrain · Barcelona | C1, C2, C3 | [ ] |
| 2 | slow, soft compounds | Hungary · Monaco | C3, C4, C5 | [ ] |
| 3 | fast, long lap | Silverstone · Spa | C1–C3 (Silverstone) / C2–C4 (Spa) | [ ] |
| 4 | street circuit | Baku · Jeddah | C3–C5 (and C6, if the game has it) | [ ] |

Compound tally (ticked by the supervisor after import, when an actual compound has ≥ 2 long stints of 10+ laps somewhere): C1 [ ] · C2 [ ] · C3 [ ] · C4 [ ] · C5 [ ] · C6 [ ]

## Before each weekend

- [ ] A recording runs: your local **bridge** or **pitwall-recorder** (both keep the raw packets; the game's simulated laps are dropped when pitwall processes them, task SIMLAPS). With pitwall-recorder, assign the human seats afterwards as an association correction in the panel (C62c): its files carry no decisions.
- [ ] **Person profiles** exist for every human driver, and each human seat (team + race number) is assigned in the panel's association.
- [ ] **Realism off** (it hides the rivals' tyre wear and fuel: 19 cars' worth of data).
- [ ] **Dry weather** (wet values are deferred in the model and learn nothing yet).
- [ ] The **same race-length setting** every weekend, the league's usual one (values are learned per setting; one setting gathers its data fastest). Suggestion: 50 %.
- [ ] **Equal car performance off** (with it on, a session teaches only driver values).
- [ ] The same AI difficulty as in the league.

## The weekend

**Practice** (one full session, or FP1–FP3):
- [ ] A long run on **soft, medium and hard**: **10+ laps** each, on high fuel, no quali sims in between.
- [ ] A short quali sim at the end (2–3 push laps).
- [ ] At least one in-lap and out-lap through the pit lane (teaches pit-lane loss on this track).
- The AI cars run their own programmes: no action needed, they are most of the data.

**Qualifying:**
- [ ] Normal qualifying.

**Race:**
- [ ] At least 50 % distance, **run to the chequered flag**. Never quit, restart or retire early: the game then simulates the rest, and the race teaches neither safety cars nor incidents.
- [ ] Safety cars, VSCs and damage on (the defaults): their rates need real events.

## After each weekend

- [ ] Tell the supervisor (Claude): it imports the sessions into the check data, runs the data checks (simulated laps, empty sessions) and adds the weekend to the next Euler check.

## Not needed

- Extra effort for the AI drivers: they are in every race.
- More starts: the 211 practice starts of 2026-11-06 are kept for a later start-phase term (deferred item 31) and excluded from learning until then.
