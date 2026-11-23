# Contract change 7: the start snapshot reads no stored session (draft, 2026-11-23)

Status: **draft, for the user's approval** (C0). It comes from design revision 3, decisions R15, R20 and R21, and its review (R24, R27) (`docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` §3.18). It **withdraws** draft contract change 6 (`2026-11-22-race-model-contract-change-6-rebuild-yields.md`, never applied), and takes back the parts of contract change 5 that only served waiting for stored sessions. `observe`, refinement through the levels, and the record index of the start snapshot stay.

## 1. Why

Contract change 5 let the start snapshot wait until every stored session it reads was rebuilt. It read stored sessions for two things:
- drift ages, counted in sessions driven;
- the human seat history, from the newest earlier session with human frames on the seat.

To keep that wait short, C61 then gained rebuilding from bridge start. That pulled locks, pre-emption and a second contract change into the plan.

Design revision 3 removes both reads:
- **R15:** drift is dropped, so no ages.
- **R20:** the human role's start association comes from the newest naming for the seat, an association decision or a correction. Both are bridge data, so no stored log is read.

The start snapshot now reads no stored session, so it never waits, and C61 can go back to rebuilding at first read only.

## 2. The change, word for word

**C61.** Today:

> every other reader waits at its first read; from bridge start rebuild service works through every stale session, newest first, a session someone waits for moved to front.

New (the text before contract change 5):

> every other reader waits at its first read; nothing at bridge start.

**C62a**, the run snapshot. Today:

> **Run snapshot:** once session's slots known and every stored session it reads (start association, sessions driven since each learned value) is current (C61), bridge resolves every profile, spreads as of then (`docs/specs/2026-11-22-basis-profiles-planning.md` §2), hands it to run with start association (C62c), named by fingerprint, written to snapshot sidecar next to recording with the record index it entered at; fixed for run.

New:

> **Run snapshot:** once session's slots known, bridge resolves every profile (`docs/specs/2026-11-22-basis-profiles-planning.md` §2), reading no stored session, hands it to run with start association (C62c), named by fingerprint, written to snapshot sidecar next to recording with the record index it entered at; fixed for run.

(The next sentence, "Until then `view.profiles` = `unknown('notApplicable')`; replay hands it over at the same record index.", stays.)

**C62c.** Today:

> for each slot's human frames, person that final association names in newest earlier session in which that seat (team + race number) had human frames, else none (unassigned: role reads driver defaults' values).

New:

> for each slot's human frames, person that newest earlier association decision or correction for that seat (team + race number) named, else none (unassigned: role reads driver defaults' values).

And at the clause's end. Today:

> session's final association (its correction, else its newest association decision, else its start association) = what learning and next start association read.

New:

> session's final association (its correction, else its newest association decision, else its start association) = what learning reads.

**C62a**, the run sentence (design revision 3 review, R24). Today:

> τ as in run snapshot; population entries not refined;

New:

> τ as in run snapshot; population entries, and entries declared unrefined (their session data is another entry's level), not refined;

**C62c**, the start association, adds after "…for that seat (team + race number) named, else none (…)":

> ; newest = naming made last;

**C76**, what a decision names. Today:

> association → profile role + profile or none.

New (R27):

> association → profile role (with its seat: team + race number) + profile or none.

**ADR 0015**, appended to the line of contract change 5:

> Contract change 7 (2026-11-23): design revision 3 dropped drift (values change by relearning) and takes the human start association from the seat's newest naming. An association decision names its seat, so a later session needs no storage row to read it. Entries whose session data another entry's level holds (the car, a compound's wear factor) are not refined, so a car's day counts once. The start snapshot therefore reads no stored session and never waits. C61's rebuild from bridge start, added only to shorten that wait, goes back to rebuilding at first read; draft contract change 6 is withdrawn (user, 2026-11-23).

## 3. What it costs

- **A seat's person follows the newest naming, not the newest human driving.** It differs from the old rule only when someone was named on a seat that never had human frames.
- **What counts as a naming:** an association decision the user committed is read from the decisions sidecars, which is bridge data, and a correction from its file. A decision that a flashback later voided still counts as a naming. It voids the decision's effect on that session's analyses (C27a), not the fact that the user named that person for the seat. No derived record is kept (C32).
