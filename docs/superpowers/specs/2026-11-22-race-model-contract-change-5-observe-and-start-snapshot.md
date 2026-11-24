# Contract change 5: an estimator observes a session; the start snapshot enters once current (draft revision 2, 2026-11-22)

Status: **approved by the user 2026-11-22 and applied** (C0). It comes from the Plan 2 review (`docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md`, findings A1, A2, A5, A6; revision 2: F1) and from rewriting Plan 2 on the model's own structure. Once approved: the contract and ADR 0015 change first, then Plan 2 runs.

## 1. Why

**Refinement and learning are two different operations on one model.** A value of profile `p` in session `s` of round `w` is `θ = v + u_w + u_s`. The estimate of `θ_s` from one session's data alone, with its spread, is the same quantity in three places: the preview ("each session's own value"), the held-out check ("measured"), and live refinement. Refinement updates the run snapshot's `v` with the round's basis sessions and this session through the entry's round and session levels. Each basis session keeps its own session level, and τ is fixed at its learned value. Learning, by contrast, estimates `v` and the τs from many sessions.

The contract gives the estimator only `estimate`, which is learning's operation. Plan 2 had to run refinement through it. That caused two errors:
- it merged the basis sessions as if they were one session without a session level, so the basis moved the race prior about 5 times too much (A1);
- it re-estimated τ from one live session on top of widening by τ, so τ was counted twice and the τ grid ran on every pass (A2).

One more pure function, `observe`, is the model's per-session quantity. With it, refinement becomes one closed-form update over observations, the same for every estimator of a family, with τ fixed.

**The start snapshot reads stored sessions:**
- the start association reads the newest earlier session with human frames on the seat;
- drift widening reads the sessions driven since each value was learned.

After any change to a module in the log path, every stored session is stale (C61, C90), and nothing rebuilds at bridge start. A snapshot built from stale sessions would freeze a wrong association and wrong spreads into the recording for good (A5). The confirmed basis already solves the same problem: it enters the engine once current, at the frame current then (C61, C62). The start snapshot follows that rule. It is recorded with the position at which it entered, so a replay applies it at the same frame (A6, C38).

## 2. The change, word for word

**C62a**, the estimator sentence. Today:

> with key, unit, range, declared default (…), levels, estimator: measurement isolating it, earlier entries it reads, parent of each value per kind of profile (never used by resolution), pure functions `measure` (one session's statistic, using no value it reads), `combine` (associative), `subtract`, `estimate` (applying read values and parents); …

New:

> with key, unit, range, declared default (…), levels, estimator: measurement isolating it, earlier entries it reads, parent of each value per kind of profile (never used by resolution), pure functions `measure` (one session's statistic, using no value it reads), `combine` (associative), `subtract`, `estimate` (many sessions → value + spreads, applying read values and parents), `observe` (one session's statistic → that session's own value of each entry it concerns, with its spread and its sensitivities to the values it reads, or its counts and exposure); …

**C62a**, the run snapshot. Today:

> **Run snapshot:** at session start bridge resolves every profile, spreads as of that start (…), hands it to run with start association (C62c), named by fingerprint, written to snapshot sidecar next to recording; fixed for run.

New:

> **Run snapshot:** once session's slots known and every stored session it reads (start association, sessions driven since each learned value) is current (C61), bridge resolves every profile, spreads as of then (…), hands it to run with start association (C62c), named by fingerprint, written to snapshot sidecar next to recording with the record index it entered at; fixed for run. Until then `view.profiles` = `unknown('notApplicable')`; replay hands it over at the same record index.

**C62a**, the run sentence. Today:

> **In a run** each estimator combines its profile value with round's other sessions in `view.basis` (as round's level) + this session (as session's level); weekend evidence only from basis, history only from profiles; no session counts twice.

New:

> **In a run** each estimator's refined value of a profile its roles name = its run-snapshot value updated by `observe` of each of round's other sessions in `view.basis` (each with its own session level, through entry's round level) and of this session (through entry's session level), τ as in run snapshot; population entries not refined; weekend evidence only from basis, history only from profiles; no session counts twice.

**C61**, revision 2 (review F1). The snapshot builder waiting while frames flow on is already covered by "whoever needs a session waits for it or does without". But with "nothing at bridge start", every stale session is rebuilt only when first read, so the first session after a code change would wait for every session its snapshot reads, one replay at a time. Today:

> every other reader waits at its first read; nothing at bridge start.

New:

> every other reader waits at its first read; from bridge start rebuild service works through every stale session, newest first, a session someone waits for moved to front.

**ADR 0015**, one line under C62a:

> **C62a (observe; start snapshot once current, 2026-11-22).** A session's own value of an entry is one quantity the preview, the held-out check and live refinement all need. Computing it through `estimate`, the many-session operation, merged basis sessions without their session levels and re-estimated τ from one session (Plan 2 review A1, A2). `observe` states it once per estimator, and refinement becomes one update over observations with τ fixed. The start snapshot reads stored sessions, which are stale after any change in the log path. Like the confirmed basis, it enters once they are current, at a recorded position, so a replay applies it at the same frame (review A5, A6).

## 3. What it costs

- `Estimator<S>` gains `observe` (`packages/engine/src/calc/estimator-types.ts`). No estimator exists yet, so nothing is ported.
- The first session after a change in the log path has `view.profiles` = `notApplicable` until the sessions its snapshot reads are rebuilt. Those are the seat-history candidates, plus the sessions after each learned value whose entry has drift > 0. Each one is a whole-recording replay, one at a time, and the queue has been running since bridge start. **There is no time bound**: a session started right after a code change, with values learned long ago, waits for every session since then. The top bar shows `profiles: waiting for n sessions`.
- Two things keep it rare (Plan 2's P0, R0):
  - the rules version covers only the modules the log path imports: domain files by subpath, no longer the whole domain package through its index;
  - drift's declared default is 0, so a value that has never learned a drift needs no ages.
- **Correction (third Plan 2 review, V5):** after the first learning every drifting value has a drift above 0, so the snapshot needs the sessions since each such profile's last learning. What keeps the wait rare is that those sessions are already current: the rebuild service rebuilds them while the bridge serves no session (contract change 6). The default 0 helps only before the first learning.
- The ADR line gains: "from bridge start the rebuild service works through every stale session, newest first: waiting at first read alone made the first session after a code change wait for one replay after another (Plan 2 review F1)".
