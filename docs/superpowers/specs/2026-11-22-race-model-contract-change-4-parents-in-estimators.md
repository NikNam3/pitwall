# Contract change 4: a value's parent belongs to its estimator (2026-11-22)

Status: **approved by the user on 2026-11-22 and applied** (`docs/architecture.md`, ADR 0015). It changes `docs/architecture.md` as changed by contract changes 1–3 (2026-11-22) for the user's decision of 2026-11-22 to rethink parenting. Every text below is the new wording, word for word, in the contract's terse style. On approval, in this order (C0): the contract and ADR 0015 change as below; the design, math and Plan 1 follow (§5); only then does F1 start.

Clauses not listed stay as they are.

## 1. Why (for the ADR, §4)

A parent is what a value shrinks toward when its own data is thin (partial pooling, math §4). C62a made it part of an entry's declaration, with a default rule ("same key one level up"). But the shrinking happens only inside the entry's estimator, and each estimator has its own model: the same key in a population (an AI driver's race mode), another key of the same profile (a track's wear correction per compound → its overall correction), a computed value (an AI driver's pace → rating slope × rating), a slope (the difficulty slope). Resolution never uses a parent (override, else learned, else declared default). So a parent table in the entry declarations was a second copy of every estimator's model: four review rounds of Plan 1 (2026-11-22) found it diverging, and each fix added a rule. The estimator now declares its parents, and a generic test checks that its estimate with no data of its own equals what it declares: one source.

The profile tree (contract changes 2, 3) stays: it decides which profiles exist and where shared values live. To keep words apart, the tree says **above/below**; **parent** means only what a value shrinks toward.

## 2. Glossary

**Change** "population profile":

| Term | Meaning |
|---|---|
| population profile | Profile of what every profile below it shares: the track, car, tyre and AI driver populations, and driver defaults. Fills no role (C62a, C62c). |

**Change** "driver defaults":

| Term | Meaning |
|---|---|
| driver defaults | Root of the driver profiles: above every person and AI driver population. Holds what every driver shares (from every driver's frames) and the human population's values (from human frames); what an unassigned human role reads (C62a, C62c). |

**Change** "estimator":

| Term | Meaning |
|---|---|
| estimator | Entry's one way: data → value + spreads, same for learning, basis and live, with each value's parent (C62a); entries no measurement can isolate share one = **block**. |

**Add** (Computation table, after "estimator"):

| Term | Meaning |
|---|---|
| parent | What an estimator shrinks a value toward while its own data is thin: a value of another profile or entry, or a game input (a rating); declared per kind of profile by the estimator (C62a). |

## 3. Clauses, new wording

**C62a**, the entry sentence (replace from "with key, unit, range" up to "reason declared."):

> with key, unit, range, declared default (from track file or ratings file where they hold one, C62b), levels, estimator: measurement isolating it, earlier entries it reads, parent of each value per kind of profile (never used by resolution), pure functions `measure` (one session's statistic, using no value it reads), `combine` (associative), `subtract`, `estimate` (applying read values and parents); entries no measurement can isolate share one estimator, reason declared.

(The removed text: "parent (unless declared otherwise: same key one level up: a track's, car's or tyre's in its type's population profile, an AI driver's in AI driver population, a person's and AI driver population's in driver defaults; driver defaults' and other population profiles' entries rest on declared defaults),".)

**C86**, the required properties (append to the estimator item "every estimator: `combine` associative, incremental = from scratch, `subtract` undoes `combine`"):

> , with no data of its own its estimate = its declared parent ± its spread

## 4. ADR 0015 (append one line after the "C62a, C62c (driver defaults, 2026-11-22)" line)

> - **C62a, C86 (parents in the estimator, 2026-11-22).** A parent is what a value shrinks toward when its data is thin, and only the entry's estimator shrinks; each has its own model (a population's same key, another key of the same profile, a rating-based value, a slope), and resolution never uses a parent. Declared on the entry with a default rule, the parents were a second copy of every estimator's model, and four review rounds found it diverging (2026-11-22). The estimator declares its parents per kind of profile, and a required property checks that with no data of its own its estimate equals what it declares, so the declaration cannot drift from the code (user, 2026-11-22). The profile tree only says which profiles exist and where shared values live; it is spoken of as above and below, and "parent" means only what a value shrinks toward.

## 5. Follow-on changes (not contract text)

- **Design §6 "Parents"** and **math §4.1, §4.2:** a note that the parent tree is each estimator's declaration (contract change 4); the §4.2 table stays as the specification Plan 2's estimators implement.
- **Plan 1:**
  - F1: `EntryDeclaration` loses `parents` and `parent`; `ParentRef` and `ProfileKind` stay in the domain and move onto the estimator: `Estimator.parents: Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>>`.
  - F8: the driver, tyre and track parent tables move into the entry-keys document as **the parents each estimator must declare** (math §4.2 row by row), for Plan 2; the catalogue's parent tests go.
  - M1: `parentOf` goes; `checkEstimator` gains two checks: the fairness guard on the estimator's declared `parents` (the three allowed shapes for `aiDriver` and `person`; a fourth, `person = null`, only for an entry a person never learns because the game gives it no input for human frames: the AI difficulty, design goal 2; user 2026-11-26, E9 Q1 c1), and "with no data of its own, the estimate equals its declared parent's value ± spread" (C86).
  - M4: no parent logic at all (it had none left but the tests naming parents); the panel (Plan 2, M9) reads a value's parent from the estimator registry.
