# Contract change 9: a planning round's practice sessions carry their final association (2026-11-23)

Status: **approved by the user 2026-11-23 and applied** (C0). It comes from the review of Plan 2 revision 8, Q1 (`docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md`, "Review of revision 8"). Applied word for word to `docs/architecture.md` and ADR 0015; Plan 2 implements it (the planning loader).

## 1. Why

- R47 counts a basis session's frames for a driver role only where that session's own final association names the profile this role has now.
- Contract change 8 records each basis session's final association in the basis sidecar when a live session takes it as its basis. A basis session without a recorded association gets one from its slots alone, so its human frames are unassigned.
- A planning round (C62d) uses a practice basis chosen in the planning view, in place of the recording's basis sidecar, so nothing recorded those associations. The user's own practice laps would never count for their role in planning.
- The planning round already reads the qualifying's final association (C62c). The practice sessions get the same.
- Determinism: the planning result is never stored and is excluded from the determinism hash (C62d), so reading the association when the round opens breaks no replay.

## 2. The change, word for word

**C62d.** Today:

> with practice basis as its `basis` in place of recording's basis sidecar and basis-chosen decisions;

New:

> with practice basis as its `basis` in place of recording's basis sidecar and basis-chosen decisions, each practice session with its final association (C62c) as of when round opens;

**ADR 0015:** one line under C62d (contract change 9), with the reason above.

## 3. What code follows

- Plan 2: the planning round's basis loader fills each practice `StoredSession.association` with that session's final association (M6's `finalAssociation`) when the round opens; a test: "a planning round's practice laps count for the person its correction names".
