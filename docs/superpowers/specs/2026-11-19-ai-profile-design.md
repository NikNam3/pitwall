# The AI profile (design, 2026-11-19)

Status: draft for the user's approval. The contract change in principle was approved by the user on 2026-11-19.

## Intent

The model's AI is mostly hardcoded config defaults: retire rate, mistake and big-event rates, lap scatter (outside the session's own AI median), the wear factor. The Texas race (2026-11-18) showed how far off they are. One example: the AI retires 1.5–2.7 times per 1000 laps against the model's 1.0 (`pitwall-research/ai-profile-2026-11-19/notes.md`). Every AI car behaves like the same driver, so pitwall should learn that driver the way it learns DR and Asymetrisch: one profile computed from the stored sessions, used as the prior wherever the AI drives.

## Goals

- One AI profile for every AI-driven car, computed from the AI-driven laps of every stored session, minus the sessions the user excludes, plus the user's overrides.
- It replaces the config's AI defaults as the prior in `driver-noise` and `tyre-model`, in races and in the planning round.
- No linking: it follows the car-driver sub-machine, not seats. DR's car uses it for the laps the AI drives it after a disconnect.

## Non-goals

- **No split by AI difficulty.** The data check (8 races, one or two tracks per difficulty) shows no difficulty dependence and is too thin to split. The check script can be rerun as data grows; the profile stores nothing for it, because storage already holds each session's difficulty.
- **No in-race correction of the AI's pace** (approach 3 of the brainstorm). It is a strategy-model change, designed separately with items 23–30.
- **No new entries for the cold tyre lap or the AI's race-vs-practice offset in this change.** The mechanism lets a unit declare them later, once item 26 and the cold-lap research have a measurement worth storing (Texas is one pair).

## Anti-goals

- Anything that makes the user link or maintain AI seats.
- An AI profile that changes the log or the rules version: profiles stay analysis inputs (C62c, C90).

## Approaches considered

1. **One person "AI" linked to every AI seat, within the contract** (the user's idea). Rejected: C62c applies a profile only for the frames a human drives the slot, so it would collect no laps. Seats are also not AI or human, frames are (disconnects, seat changes across seasons).
2. **One AI profile per difficulty band**, chosen automatically like `race-interaction`'s pass curve. Rejected for now: one race per difficulty except 80, and no measured difference.
3. **One AI profile following the car-driver sub-machine (chosen).** A small contract change to C62c, the glossary, C39 and C62d's profile wording.

## The contract change (C0: contract and ADR first, then the code)

**Glossary, driver profile:**
> What pitwall knows of one human driver across sessions (lap scatter, mistakes), or of the AI, the one driver of every AI-driven car: entries computed from the driver's stored sessions, minus the sessions the user excludes, plus the user's overrides. Owned by the bridge (C62c).

**Glossary, profile snapshot:**
> The driver profiles of a session's linked drivers and the AI profile as the bridge hands them to a run, named by their fingerprint; kept in the recording's profiles sidecar (C62c).

**C62c, new sentence after "…for the frames a human drives it (car driver, C17).":**
> The AI is one driver with one profile, the AI profile: it applies to every car slot for the frames the AI drives it (car driver, C17), with no link; its entries are computed over the AI-driven frames of every stored session, minus the sessions the user excludes, and the user overrides them like a person's.

**C62c, changed:**
- "Each profile entry is declared by a unit with a key and pure functions over the person's linked sessions" becomes "…over the person's linked sessions (the AI's: every stored session)…".
- "At session start the bridge hands the run the snapshot of the linked drivers' profiles" becomes "…of the linked drivers' profiles and the AI profile…".
- "`view.drivers` gives, per car slot, its linked driver's profile from the snapshot, or `unknown('notApplicable')` (an unlinked slot, a recording without a profiles sidecar)" gets: "and the AI profile from the snapshot, or `unknown('notApplicable')` (a recording whose sidecar holds none)".

**C62d:** "the current profile snapshot of the qualifying's linked drivers" becomes "…of the qualifying's linked drivers and the AI profile".

**C39:** `drivers` reads "the run's profile snapshot per car slot, and the AI profile".

**ADR 0015 line (C62c, AI profile):**
> The AI's priors were config defaults, and the Texas race (2026-11-18) showed them off: retirements at 1.5–2.7 per 1000 laps against 1.0, wear and scatter guessed. Every AI car drives like the same driver, so one profile learned from every stored session's AI laps replaces them. It follows the car-driver sub-machine rather than seats, because a seat is driven by a human in some frames and by the AI in others (a disconnect, a seat change across seasons), and linking about 18 seats per lobby is work the user should not have. No split by AI difficulty: 8 stored races, one or two tracks per difficulty, no measured difference (user, 2026-11-19).

## The how, as decided

- **Profile identity.** The AI profile is a fixed person id (`ai`) in the profile store and `PITWALL_DATA_DIR/drivers/`. It cannot be linked, renamed or deleted. Exclusions and overrides work as for a person, through the same uiActions and `pitwall drivers` commands.
- **Entries.** Units declare AI entries next to their human ones, over a stored session's AI-driven laps (all AI cars of the session pooled, by car-driver membership, C26). In this change:
  - `driver-noise`: σ, ρ, mistake rate, mistake size (median, σ log), big-event rate, and the retire rate. For a human, retire and big-event rate stay config defaults: no human has retired in any stored race.
  - `tyre-model`: the wear factor k per compound.
- **Use.** Wherever a unit uses an AI config default as a prior today, it uses the AI profile's entry when known, else the default. The session's own estimates still shrink towards it as now. In the planning round, AI cars take the AI profile's values instead of the config's.
- **Snapshot and sidecar.** The profile snapshot carries the AI profile alongside the linked persons'. An old recording's sidecar has none, so its replay keeps the config defaults and stays deterministic (C38).
- **Display.** The drivers panel and `pitwall drivers` list the AI as one more driver, with its entries, laps and excluded sessions.

## Left to the builder (the plan)

- The domain type change (`ProfileSnapshot`, `view.drivers`), supervisor-owned (C78).
- How a unit declares an AI entry: a second function on the same entry declaration, or a separate `aiEntries` list.
- How the profile store's fingerprint and cache cover the AI profile, which reads every stored session.
- A speed target for computing the AI profile over all stored sessions, since it runs after a rebuild and on an exclusion edit (memory: speed budgets in the spec). My proposal: under 30 s for the 252 sessions on this machine, recomputing only sessions whose fingerprint changed.
- The drivers panel layout for the AI row, within the approved drivers-panel mockup's style.
