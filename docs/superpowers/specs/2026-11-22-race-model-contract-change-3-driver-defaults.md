# Contract change 3: driver defaults (2026-11-22)

Status: **approved by the user on 2026-11-22 and applied** (`docs/architecture.md`, ADR 0015). It changes `docs/architecture.md` as changed by contract changes 1 and 2 (2026-11-22) for the user's decision of 2026-11-22: the driver profiles form one tree whose root, **driver defaults**, holds what every driver shares and is the parent of every person and of the AI driver population. Every text below is the new wording, word for word, in the contract's terse style. On approval, in this order (C0): the contract and ADR 0015 change as below; the spec, design and plan follow (§5); only then does F1 start.

Clauses not listed stay as they are.

## 1. Why (for the ADR, §4)

Contract change 2 made the default human (the human population's profile) and the AI driver population two siblings. A value every driver shares, pooled over AI and humans, then had no home: stop time is one entry for all drivers, pooled (user, R3-Q3, fairness), and each sibling would have kept its own. The tree the user chose (2026-11-22):

```
driver defaults                     root; what an unassigned human role reads
 ├─ person profiles                 one per person
 └─ AI driver population
     └─ AI driver profiles          one per AI driver
```

Driver defaults holds what every driver shares (pooled over all drivers' frames, such as stop time) and the human population's values (from human frames, such as the human τ); the AI driver population holds what only AI drivers have (the rating slopes, the difficulty slope: the game rates and applies difficulty only to AI drivers) and the AI population's own values (from AI frames). A human's values never rest on AI data, since humans sit above the AI level, not below it. No profile is added: the default human is renamed, since it now holds more than human values.

## 2. Glossary

**Change** "profile":

| Term | Meaning |
|---|---|
| profile | One named, stored set of entries about one thing: a track, a car (a team), an actual compound, a driver (an AI driver or a person), or a population: a type's, or driver defaults (C62a). |

**Change** "population profile":

| Term | Meaning |
|---|---|
| population profile | Profile of what every profile below it shares: the track, car, tyre and AI driver populations, and driver defaults. Parent of its profiles' entries; fills no role (C62a, C62c). |

**Add** (Computation table, after "population profile"):

| Term | Meaning |
|---|---|
| driver defaults | Root of the driver profiles: parent of every person and of AI driver population. Holds what every driver shares (from every driver's frames) and the human population's values (from human frames); what an unassigned human role reads (C62a, C62c). |

## 3. Clauses, new wording

**C62a**, first sentences (replace "Bridge owns profiles … estimator:" up to the colon):

> **C62a. Profiles and learning.** Bridge owns profiles in `PITWALL_DATA_DIR/profiles/`: one per track, per team (car), per actual compound, per AI driver (game's driver id), one population profile each for tracks, cars, tyres and AI drivers, and driver defaults, created by bridge; one per person, created by user; no copies. Every entry declared by a unit for every profile of its type, or, when it describes what all of them share (their spread, a family value, a slope common to all), for the population profile holding it only; with key, unit, range, declared default (from track file or ratings file where they hold one, C62b), parent (unless declared otherwise: same key one level up: a track's, car's or tyre's in its type's population profile, an AI driver's in AI driver population, a person's and AI driver population's in driver defaults; driver defaults' and other population profiles' entries rest on declared defaults), levels, estimator:

**C62a**, replace "A population profile learns from the sessions of every profile of its type." with:

> A population profile learns from the sessions of the profiles below it, each entry from the frames it declares.

**C62c**, replace "(unassigned: role reads default human profile's values)" with:

> (unassigned: role reads driver defaults' values)

## 4. ADR 0015 (append one line after the "C62a, C62c (population profiles, 2026-11-22)" line)

> - **C62a, C62c (driver defaults, 2026-11-22).** With the default human and the AI driver population as siblings, a value every driver shares had no home: stop time is one entry for all drivers, pooled, so AI drivers and humans meet the same population (user, R3-Q3, fairness). The driver profiles form one tree (user, 2026-11-22): driver defaults at the root, holding what every driver shares and the human population's values, parent of every person and of the AI driver population, which holds what only AI drivers have (the game rates them and applies the difficulty to them) and their population's own values. Humans sit above the AI level, so a human value never rests on AI data. The default human is renamed driver defaults, since it holds more than human values; no profile is added.

## 5. Follow-on changes (not contract text)

- **`docs/specs/2026-11-22-basis-profiles-planning.md` §2:** the placement line names the AI driver population for the rating and difficulty slopes (unchanged) and adds: "What every driver shares, pooled over AI and human frames (stop time), lives in driver defaults."
- **Design and math:** a note at the first use of "default human" in each: "renamed driver defaults (contract change 3): the root of the driver profiles". Math §4.2's rows "human: the default human's" read "driver defaults'"; "stop time: the driver population's (pooled)" reads "driver defaults' (pooled over all drivers)"; "the AI driver population's" rows gain "whose parent is driver defaults".
- **Plan 1:**
  - F1: the profile id `driver:default-human` becomes `driver:defaults`; `driverFrames` keeps `'ai' | 'human' | 'both'` for each-entries and, for population entries, names the holder: `ai` → `driver:ai-population`, `human` or `both` → `driver:defaults` (`both`: learned from every driver's frames, pooled; `human`: from human frames only). Each driver value kind's τ is declared twice, once per population, by `driverFrames: 'ai'` and `'human'` (never pooled).
  - F8: one pace entry `driver-pace.offset` for every driver profile (E7 keeps only the car block `car-pace.offset`; E11 becomes the driver pace estimator, run on AI frames, then on human frames); `driver-pace.raceMode` for every driver (`'both'`); `driverFrames: 'ai'` only where the game makes it so (`driver-pace.difficultyDeviation`, `ratings.*`, the AI population's slopes); `pit-stop.stopMs`'s population value in `driver:defaults`, pooled.
  - M4: `homeOf(entry, profile)` follows the tree: an AI driver's parent is `driver:ai-population`, whose parent is `driver:defaults`; a person's is `driver:defaults`. Tests: "stop time learned from AI and human frames lands once, in driver:defaults"; "an AI driver's pace inherits through AI driver population from driver defaults"; "a human τ never reads AI frames".
  - The graph page: E7 "Cars C_c (block)", E11 "Driver pace (AI, then human frames)".
