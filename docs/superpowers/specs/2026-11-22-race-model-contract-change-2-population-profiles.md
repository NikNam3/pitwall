# Contract change 2: population profiles (2026-11-22)

Status: **approved by the user on 2026-11-22 and applied** (`docs/architecture.md`, ADR 0015). It changes `docs/architecture.md` as changed on 2026-11-22 (contract change 1, `2026-11-22-race-model-contract-change.md`) for the user's decision of 2026-11-22: values every profile of a type shares get a population profile per type (not one global profile). Every text below is the new wording, word for word, in the contract's terse style. On approval, in this order (C0): the contract and ADR 0015 change as below; the spec and design notes in §4 follow; Plan 1 is adapted (§5); only then does F1 start.

Clauses not listed stay as they are.

## 1. Why (for the ADR, §3)

Some values belong to every profile of a type at once: the spreads between sessions and rounds (τ_S, τ_W and each value kind's τ), a family value (the slick family per tyre entry), the rating slopes per session kind, the AI difficulty slope. C62a listed no profile for them. One global profile would mix types under one drift (tracks never drift, AI drivers break at a game patch, humans drift most; math §9.6 keeps one drift per profile) and relearning any type would rewrite and stale every other type's values; a copy in every profile breaks "one profile per thing" (R5). The default human already is the human population's profile; every type gets the same.

## 2. Glossary

**Change** "profile":

| Term | Meaning |
|---|---|
| profile | One named, stored set of entries about one thing: a track, a car (a team), an actual compound, a driver (an AI driver, a person, or the default human), or a type's population (C62a). |

**Change** "entry":

| Term | Meaning |
|---|---|
| entry | One named race-model constant, declared by a unit for every profile of a type, or for its type's population profile only (C62a). Key never changes meaning or unit. |

**Add** (Computation table, after "profile type"):

| Term | Meaning |
|---|---|
| population profile | Profile of what every profile of one type shares: the track, car, tyre and AI driver populations; the default human = the human population's. Parent of its type's entries; fills no role (C62a, C62c). |

## 3. Clauses, new wording

**C39**, the `profiles` item of the view (replace):

> `profiles` (per profile role, value of profile that association names at frame, + every population profile's values, from run snapshot in force; C62a, C62c)

**C62a**, its first two sentences (replace "Bridge owns profiles … estimator:" up to the colon):

> **C62a. Profiles and learning.** Bridge owns profiles in `PITWALL_DATA_DIR/profiles/`: one per track, per team (car), per actual compound, per AI driver (game's driver id), one population profile each for tracks, cars, tyres and AI drivers, and default human (human population's), created by bridge; one per person, created by user; no copies. Every entry declared by a unit for every profile of its type, or, when it describes what all of them share (their spread, a family value, a slope common to all), for its type's population profile only; with key, unit, range, declared default (from track file or ratings file where they hold one, C62b), parent (unless declared otherwise: same key in its type's population profile; a population profile's entries rest on declared defaults), levels, estimator:

(The rest of C62a stays word for word.) Append after "Per-session statistics = cache bridge rebuilds freely.":

> A population profile learns from the sessions of every profile of its type.

**C62c**, append after its first sentence ("Session's profile roles: … (which applies at a frame: C39)."):

> Population profiles fill no role: every run reads them.

## 4. ADR 0015 (append one line after the "C62a, C62c (profiles, 2026-11-22)" line)

> - **C62a, C62c (population profiles, 2026-11-22).** Some values belong to every profile of a type at once: the spreads between sessions and rounds, a family value, the rating slopes, the difficulty slope; the contract had no home for them. One global profile would mix types under one drift (tracks never drift, AI drivers break at a game patch, humans drift most) and relearning one type would rewrite and stale the others; a copy in every profile breaks one profile per thing (R5). The default human already was the human population's profile, so every type gets one: the parent of its type's entries, learned from all its profiles' sessions, filling no role (user, 2026-11-22). A value shared by several types lives in the population of the type its estimator declares. The default human is created by the bridge, not the user: an unassigned human role reads it from the first session on (the earlier wording "created by user" contradicted the design).

## 5. Follow-on changes (not contract text)

- **`docs/specs/2026-11-22-basis-profiles-planning.md` §2**, append: "A value shared by several profile types lives in the population profile of the type its estimator declares: τ_S and τ_W in the track population, the AI difficulty slope and the rating slopes in the AI driver population."
- **Design** (`2026-11-20-race-model-profiles-design.md`) §2 "Four types": add "Each type has a population profile (the default human is the human population's), the parent of its type's entries and the home of what they share (contract change 2)." **Math** §4.2: the "Parent" column's "the … population's" and "the τ across all things of its kind" now name the population profiles; §6.1 unchanged (the car population's mean is fixed by `Σ C_c = 0`, so it holds only spreads).
- **Plan 1:**
  - F1: profile ids gain `track:population`, `car:population`, `tyre:population`, `driver:ai-population` (the default human stays `driver:default-human`); `EntryDeclaration` gains `scope: 'each' | 'population'`; `parent` defaults to the same key in the type's population profile.
  - F8: the "Global values" paragraph is replaced by the placement rule above; the owner-unit table marks population entries.
  - M4: the defaults created on open include the four population profiles and the default human.
  - M1: no change (a run snapshot holds every profile, populations included).
