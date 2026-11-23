# Contract change 6: background rebuilds yield to a served session (draft, 2026-11-22)

Status: **withdrawn 2026-11-23** (never applied; contract change 7 reverts C61 instead). It comes from the third Plan 2 review (`docs/superpowers/plans/2026-11-22-race-model-plan-2-review.md`, finding V6). It amends C61 as contract change 5 left it.

## 1. Why

Contract change 5 made the rebuild service work through every stale session from bridge start. That fixed the first session after a code change waiting for one replay after another (F1). As applied, though, it also starts a full reprocess on every bridge start after a log-path change, and keeps it running while a live session and its jobs use the machine (8–16 worker threads; memory: limit parallel compute). `pitwall dev` restarts the bridge on every source change, so the queue restarts with every engine edit.

What the background queue is for: making sessions current *before* anyone needs them. While a session is served, the only rebuilds that matter are the ones a reader waits for. Those are the snapshot's needs and a basis, and they already jump the queue. The rest can wait until no session is served.

## 2. The change, word for word

**C61.** Today:

> every other reader waits at its first read; from bridge start rebuild service works through every stale session, newest first, a session someone waits for moved to front.

New:

> every other reader waits at its first read; from bridge start rebuild service works through every stale session, newest first, while bridge serves no session; a session someone waits for rebuilt first, also while one is served.

**ADR 0015**, appended to the line of contract change 5:

> Background rebuilds pause while a session is served (live or replay, `pitwall dev` included). A served session's machine time belongs to it and its jobs; only the rebuilds a reader waits for run then (third Plan 2 review V6; user, 2026-11-22).

## 3. What it costs

A bridge that serves sessions back to back, with no idle time, only rebuilds what is waited for. A stale session nobody reads stays stale until the bridge is idle. That is today's behaviour, before contract change 5.
