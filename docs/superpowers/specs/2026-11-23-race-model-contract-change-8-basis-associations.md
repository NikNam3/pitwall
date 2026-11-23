# Contract change 8: each basis session's final association and settings reach the view (draft, 2026-11-23)

Status: **draft, for the user's approval** (C0). It comes from decision R47 (review of Plan 2 revision 7, A4; `docs/superpowers/specs/2026-11-22-race-model-review-decisions.md` §3.20), the user's choice A of 2026-11-23, and the review's blocker B2 (`docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md`, "Review of revision 7"). Nothing is applied until the user approves this text; then, in order: `docs/architecture.md` and ADR 0015 change (this text, word for word), existing code is adapted (Plan 2's P0), and only then further code.

## 1. Why

R47: a basis session's frames count for a driver role only where that basis session's own **final association** names the profile this role has now (an AI-then-human seat splits by its car-driver spans); car and field terms still match by seat.

The unit that refines a driver role's round level (M8) therefore needs, per basis session, which profile each of its roles named. Today it cannot get it:
- **C39 and C62** give `view.basis` the basis sessions' projections and the team and race number of every car slot, nothing else ("Nothing else reaches a unit"). The AI driver ids per slot are not there either.
- **The final association is mostly bridge data** (C62c): the start association lives in that recording's snapshot sidecar, and a correction is a file. Only association decisions are in the projection.
- **Its settings and start time are not in its projection either** (review B2): the lobby's AI difficulty, equal car performance and race laps are live state (`domain/src/session.ts`), and the start time is a storage row. Refining `E` or a driver role's round level from a basis session subtracts the learned difficulty term at that session's difficulty (R44), skips equal-car sessions for car and level entries (design §4), and builds the session's slice (`SessionSlice.settings`, `startedAt`), so units need them too. They are stored session data, rebuilt from the recording (C60), so they need no sidecar.
- **Determinism (C38):** a correction made to a basis session after this session started would make a replay of this session differ from its live run. So the association a run used must be recorded with this recording, as the basis sessions themselves are.

## 2. The change, word for word

**C39.** Today:

> `basis` (projections of session's basis, each with team + race number of every car slot, C62),

New:

> `basis` (projections of session's basis, each with team + race number of every car slot, its final association, start time and session settings, C62),

**C62.** Today:

> Bridge writes basis sidecar next to recording: `start` (sessions session started with) and, display only, the preselection.

New:

> Bridge writes basis sidecar next to recording: `start` (sessions session started with), display only the preselection, and each basis session's final association (C62c) as bridge read it when that session entered the basis (at start, or by the basis-chosen decision naming it), with the record index it entered at; replay reads them from sidecar.

And. Today:

> `view.basis` → projections of basis named by newest basis-chosen decision in projection, else of session-start basis, each with team + race number of every car slot; recording without basis sidecar has session's own weekend's earlier sessions as basis.

New:

> `view.basis` → projections of basis named by newest basis-chosen decision in projection, else of session-start basis, each with team + race number of every car slot, its recorded final association, its start time and its session settings (AI difficulty, equal car performance, race laps) as stored; recording without basis sidecar has session's own weekend's earlier sessions as basis; basis session without recorded association → association from its slots alone (track's, each slot's team's, each compound's, each AI driver's profile; human frames none).

**C62c.** Today:

> session's final association (its correction, else its newest association decision, else its start association) = what learning reads.

New:

> session's final association (its correction, else its newest association decision, else its start association) = what learning reads, and what a later session's basis records of it (C62).

**ADR 0015**, appended to the line "C62 (rounds, 2026-11-22)":

> Contract change 8 (2026-11-23): a basis session's laps count for a driver role only where that session's final association names the profile the role has now (R47): matching by seat alone put another driver's practice day into this role's round level (Plan 2 review A4). Most of a final association is bridge data (start association, corrections), so it reaches the view with the basis, recorded in the basis sidecar as read when the session entered the basis; a later correction never changes a replay (C38). A basis session's settings and start time reach the view too: refinement subtracts the difficulty term at that session's lobby difficulty and skips equal-car sessions (Plan 2 review B2). An older recording without it takes each basis session's association from its slots, humans none (user, 2026-11-23).

## 3. What it costs

- **A correction made later does not reach a running or replayed session** that already recorded the basis session's association. It reaches the next session whose basis names it, and learning (which reads the final association, C62c).
- **Older recordings** (no associations in their basis sidecar, or no basis sidecar): their basis sessions' human frames are unassigned, so no human driver role's round level takes basis laps there; AI, car and field terms are unaffected (one profile per AI driver, team and track, R5).
- **Code:** `BasisSidecar` (domain) gains the recorded associations; the engine's `StoredSession` (engine core, `state/basis-context.ts`) gains `association: Association`, `startedAt: string` and `settings: { aiDifficulty: Known<number>; equalCars: Known<boolean>; totalLaps: Known<number> }`; the bridge's basis loader (`apps/bridge/src/pipeline/basis-run.ts`, `basis-sidecar.ts`) reads each basis session's final association (M6's `finalAssociation`) when it enters, writes it, and replays it. `state/basis-context.ts` is in the rules version's walk, so the change rebuilds stored sessions once (C90); it lands in Plan 2's P0, whose log-path changes rebuild them anyway.
