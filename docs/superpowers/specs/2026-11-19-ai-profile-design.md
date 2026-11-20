# Driver association and the AI profile (design, 2026-11-19, revised 2026-11-20)

Status: approved by the user, 2026-11-20 (the AI profile on 2026-11-19; the per-session driver association replacing seat links on 2026-11-20).

## Intent

The model's AI is mostly hardcoded config defaults: retire rate, mistake and big-event rates, lap scatter (outside the session's own AI median), the wear factor. The Texas race (2026-11-18) showed how far off they are. One example: the AI retires 1.5–2.7 times per 1000 laps against the model's 1.0 (`pitwall-research/ai-profile-2026-11-19/notes.md`). Every AI car behaves like the same driver, so pitwall should learn that driver the way it learns DR and Asymetrisch.

Persons are linked to seats today (team and race number), once, for every session. That assumes one human always drives the same car. It does not hold: friends swap cars, change teams across seasons, join or miss a night. A person drives a car in a session, so the association is per session.

## Goals

- **One profile system for every driver.** A driver is a person or the AI. Both have the same entries, samples, exclusions and overrides.
- **The AI is associated automatically.** Every AI-driven frame of every car is the AI's (car driver, C17).
- **A human car gets its person per session.** At session start each human-driven car slot is associated with a person or `unknown`. The default comes from the previous session: if the same seat was human-driven there, it gets the person it had; otherwise `unknown`, and the user picks. Example: last session Antonelli's Mercedes was Asymetrisch and Russell's was DR; if both Mercedes are human-driven again, those are the defaults.
- **The user can change an association at any time,** in a running session as a decision, after a session as a correction.
- **The AI profile replaces the config's AI defaults** as the prior in `driver-noise` and `tyre-model`, in races and in the planning round.

## Non-goals

- **No split by AI difficulty.** The data check (8 races, one or two tracks per difficulty) shows no difficulty dependence and is too thin to split. The profile stores nothing for it, because storage already holds each session's difficulty.
- **No in-race correction of the AI's pace.** It is a strategy-model change, designed separately with items 23–30.
- **No new entries for the cold tyre lap or the AI's race-vs-practice offset.** The mechanism lets a unit declare them later (items 26, 30).
- **No name matching.** Online the game hides names (`name: null`); the default comes from the previous session only.

## Anti-goals

- Linking or maintaining AI seats.
- An association or profile that changes the log or the rules version: they stay analysis inputs and decisions (C62c, C76, C90).
- A correction that rewrites a stored session's log (C24).

## Approaches considered

1. **One person "AI" linked to every AI seat.** Rejected: a profile applies only to frames a human drives, and seats are not AI or human; frames are.
2. **Seat links plus a per-session override.** Rejected by the user: the normal case would still assume one human per seat.
3. **Association per session, defaulted from the previous session (chosen).**

## The design

### Drivers and associations

- A **driver** is a person (`drivers/<id>.json`: display name, exclusions, overrides) or the AI (`ai`, reserved, cannot be added, renamed or deleted; exclusions and overrides as for a person, written to `drivers/ai.json` on the first edit).
- Persons hold no links any more.
- The **driver association** of a session maps each car slot to a person or none, for the frames a human drives it. The AI's frames need no association.
- A session's association is shared by every feed of that session: DR's and Asymetrisch's feeds of one race see the same association.

### At session start: the default

- Once the session's slots are known, the bridge builds the start association: per human-driven slot, the person associated with the same seat (team and race number) in the **previous stored session**, if a human drove that seat there; otherwise none.
- The previous stored session is the newest stored session that started before this one, whatever its track or feed, read with its corrections. Only that one session: if Asymetrisch missed it, his seat starts as `unknown`.
- A slot that becomes human-driven after the start (a late join) starts as none.
- The start association goes into the profile snapshot (as `bySlot` does today) and the profiles sidecar.

### During the session: association decisions

- The user changes a slot's person with an `associationChosen` decision (C76), naming the car slot and the person or none.
- The decision is written to the decisions sidecar of every feed of the session and handed to each feed's engine with its current frame. A replay reproduces it.
- It takes effect at once: from that frame `view.drivers` gives the new person's profile for that slot.
- The snapshot holds every person's profile, not only the associated ones, so a decision needs no new snapshot. A person added during the session is not in the snapshot: associating them records the decision, and the model uses the human defaults for that slot until the next session.

### After a session: corrections

- The user corrects a stored session's association through a uiAction. The correction is kept in the bridge's driver data (`drivers/associations/<sessionUid>-<weekendId>.json`), like exclusions today.
- The profile store and the next session's default read the association as corrected: the start association, then the session's decisions, then the corrections.
- The session's log and its replay keep what the run used (C24, C38).

### Migration

- Once, at the first start of the new bridge: every stored session's human-driven slots get the person their seat link names today, written as corrections. Then the seat links are removed from the person files.
- Old recordings replay unchanged: their profiles sidecar's `bySlot` is their start association, and they have no AI profile, so the AI keeps the config defaults (C38).

### Computing profiles

- **Samples per stored session, for every car.** Each profile unit declares a `sample` function. It runs once per stored session row (session uid, weekend id, feed), runs `runAsOf` once, and returns every car's estimates split by span kind: `{ carId, human?: C, ai?: C }[]`. A session with five humans costs as much as one with one.
- **Cached** in `profiles.sqlite` per unit and row, keyed by the unit's sample version, the row's rules version, the track file's content and the config. A sample reads no association, exclusion or override: changing one recomputes no sample.
- **Computed off the thread that applies frames** (C61: a running session's frames are never held), in a worker, one session at a time; the store publishes when its samples are ready.
- **One row per session and driver:**
  - a person: the row of the feed whose player car they drove (full data, no realism hiding); otherwise the lowest `feedCar`;
  - the AI: the lowest `feedCar`.
- **A driver's sessions** are those where they drove frames: for a person, the slots the corrected association names; for the AI, every session with an `ai` span. Exclusions name a session by session uid and weekend id, so every copy of it drops.
- **Entries.** Each unit declares entries with a key, a version, a range, which drivers they apply to (`human`, `ai` or both) and an `aggregate` over the driver's samples (the `human` part of their car, or the `ai` part of every car). Aggregates are cheap and rerun on every edit, at a session end and after a rebuild.
- In this change:
  - `driver-noise`: σ, ρ, mistake rate, mistake size (median, σ log) for both; big-event rate and retire rate for the AI only (no human has retired in any stored race).
  - `tyre-model`: the wear factor k per compound, for both.
  - The human entries move to the same sample shape, unchanged in value.

### Using profiles in a run

- `view.drivers` = `{ ai, slots }`: the AI profile, and per car slot the profile of the person its association names (the newest `associationChosen` decision in the projection, else the start association), from the snapshot; `unknown('notApplicable')` without one.
- A unit picks by the car's current car-driver span: `human` uses `slots[car]` (else the human config default), `ai` uses `ai` (else the AI config default). The session's own estimates shrink towards that prior, as now.
- A unit that reads `view.drivers` declares `decisions` in its `reads`.
- The planning round uses the current snapshot of every driver, with the qualifying's association as corrected.

### Display

- The drivers panel lists the persons, then the AI. Each shows its entries, overrides, and sessions with laps and exclude toggles.
- A session section lists this session's human-driven slots (team, number, game name where shown) with a person selector, `unknown` included. A change sends the association uiAction.
- A stored session's association can be corrected from its row in the person's session list and from `pitwall drivers`.

### What this deletes

- Seat links: `DriverLink`, `drivers.link`, `drivers.links`'s links, `unlinkedSlots` and `unlinkedSeats` (replaced by the session section).
- The per-person aggregate that reruns every session on every change, and `runAsOf` running once per entry.
- The double count of a person whose race two feeds stored, and the per-feed exclusion.

## The contract change (C0: contract and ADR first, then the code)

**Glossary, driver profile:**
> What pitwall knows of one driver across sessions (lap scatter, mistakes, wear): of a person, or of the AI, the one driver of every AI-driven car. Its entries are computed from the frames the driver drove in stored sessions, minus the sessions the user excludes, plus the user's overrides. Owned by the bridge (C62c).

**Glossary, new term, driver association:**
> Per session and car slot, the person who drives the slot while a human drives it, or none. Defaulted from the previous stored session, changed by decisions and corrected after the session (C62c). AI-driven frames need none.

**Glossary, profile snapshot:**
> Every driver profile and the session's start association as the bridge hands them to a run, named by their fingerprint; kept in the recording's profiles sidecar (C62c).

**C62c, replaced:**
> **C62c. Driver profiles.** A driver profile belongs to one driver: a person or the AI. The AI drives every car slot for the frames the AI drives it (car driver, C17). A person drives a car slot for the frames a human drives it while the session's driver association names the person for that slot. A session's association is shared by every feed of the session. Once the session's slots are known, the bridge builds its start association: per human-driven slot, the person the previous stored session's association names for the same seat (team and race number from Participants) if a human drove that seat there, else none; the previous stored session is the newest that started before this one. The user changes the association at any time by an association-chosen decision (C76). After a session the user may correct its association; the correction is the bridge's driver data, never a fact of the session's log (C24). Each profile entry is declared by a unit with a key and pure functions over the driver's stored sessions (read from their stored projections, each session counted once, whichever feeds stored it), the frames the driver drove in them by the association as corrected, the user's exclusions and overrides, and the unit's config. The profile store is a cache: each entry records its aggregate's version and its inputs' fingerprint, a mismatch recomputes it, deleting the store loses nothing. Only the bridge writes it, between runs, on a profile edit or correction and after a rebuild (C61), off the thread that applies frames; units never write it. Profiles and corrections live in `PITWALL_DATA_DIR/drivers/`. Once the session's slots are known, the bridge hands the run the snapshot of every driver profile with the start association and writes it to the profiles sidecar next to the recording; it is fixed for the run. `view.drivers` gives the AI profile from the snapshot, and per car slot the profile of the person named by the newest association-chosen decision in the projection, else by the start association; `unknown('notApplicable')` without one (no person, a person not in the snapshot, a recording without a profiles sidecar, the AI in a sidecar that holds none). Which frames of the car each applies to is the car-driver sub-machine's (C17). A unit that reads `view.drivers` declares `decisions` in its `reads`. A replay reads the snapshot from the sidecar. A profile edit takes effect at the next session start. Profiles and associations are published as `drivers.*` core topics (C54).

**C1a:** add "Every feed of one session shares its driver association (C62c)." after the team's-feeds sentence.

**C39:** `drivers` reads "the run's profile snapshot: the AI profile and, per car slot, its associated person's profile (C62c)".

**C62d:** "the current profile snapshot of the qualifying's linked drivers, every car slot as a session start builds it (C62c)" becomes "the current snapshot of every driver profile, with the qualifying's association as corrected (C62c)".

**C75:** in "No uiAction changes engine or analysis results within a session, except a decision (C76) and ending a session's recording (C59)", nothing changes (an association is a decision). Add: "a driver-association correction takes effect only on the profile store and the next session's default (C62c)".

**C76:** add "Choosing a driver association is a decision: it names a car slot and a person or none, never profile values; it is written to the decisions sidecar of every feed of the session and handed to each of their engines with that engine's current frame; a feed that joins the session later is handed, per car slot, its newest association-chosen decision at its first frame with its slots known (C62c)."

**ADR 0015 line (C62c, driver association and the AI profile):**
> Seat links assumed one human always drives the same car; friends swap cars, change teams and miss nights, so a person drives a car per session, defaulted from the previous session where the seat was human again (user, 2026-11-20). The AI's priors were config defaults, and the Texas race (2026-11-18) showed them off: retirements at 1.5–2.7 per 1000 laps against 1.0. Every AI car drives like the same driver, so one AI profile, learned from every stored session's AI-driven frames, replaces them; it follows the car-driver sub-machine and needs no association. Persons and the AI share one profile system. No split by AI difficulty: 8 stored races, no measured difference (user, 2026-11-19).

## Speed targets

- A sample of one long-race session (70 laps, 20 cars, real `driver-noise` and `tyre-model`): ≤ 1.5 s in a worker.
- All aggregates of every driver over 252 cached sessions: ≤ 200 ms.
- A cold cache of 252 sessions (after a rules-version change) runs in the background; it holds no frame and needs no target beyond the per-session one.

## Open points for the plan

- The worker that computes samples: the job runner's pool or the rebuild worker.
- The drivers-panel layout of the session section, within the approved drivers-panel mockup's style (a mockup for approval).
- Whether a person added during a session should enter that session's snapshot (today: no, the human defaults apply until the next session).
