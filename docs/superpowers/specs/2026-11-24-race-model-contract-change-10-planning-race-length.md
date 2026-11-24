# Contract change 10: the race assumptions hold the race-length setting (2026-11-24)

Status: **approved by the user 2026-11-24 and applied** (C0). It comes from the review of Plan 2 revision 11 (`docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md`) and decisions R68 and R69.

## 1. Why

- R68 gives some entries one value per race-length setting.
- A planning round forecasts a race that does not exist yet, from a qualifying recording, whose packet carries no race length (`m_sessionLength` 0), and from the race assumptions.
- Without the setting in the race assumptions, planning could only use the pooled values, exactly where short races differ.

## 2. The change, word for word

**Glossary, race assumptions.** Today:

> Race laps; whether race's tyre sets carry over …

New:

> Race laps; race-length setting (C12a); whether race's tyre sets carry over …

**C62d.** Today:

> live state at end with race assumptions in place of its laps, race forecast and, for fresh sets, tyre sets;

New:

> live state at end with race assumptions in place of its laps, race-length setting, race forecast and, for fresh sets, tyre sets;

**ADR 0015:** one line under C62d (contract change 10).

## 3. What code follows

Plan 2:
- `RaceAssumptions` gains `raceLength`;
- the planning view's live state takes it;
- the planning panel's input sends it, validated against its declaration (C73).
