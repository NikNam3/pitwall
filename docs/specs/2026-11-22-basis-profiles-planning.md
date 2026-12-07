# Basis, profiles and planning: product rules

Status: moved from the contract (C62, C62a, C62d) on 2026-11-22, word for word; changes need the user's approval like any spec. §2 changed by design revision 3 (2026-11-23, R15, R16, R19, R31; approved 2026-11-23) and by the run5 revision (`docs/superpowers/specs/2026-12-07-race-model-run5-revision.md`, R87, R88; approved 2026-12-07). The contract keeps the architecture and points here.

## 1. The basis preselection (C62)

Per kind (practice, qualifying), the preselection is the newer of the session's own weekend's earlier sessions of that kind of the player's seat (those whose player car has the player car's team and race number) and the team's last confirmed choice of that kind on the track; without either, none.

## 2. Learning (C62a)

- An entry declares the session kinds that teach it.
- Every session observes every upstream level a term reads on its own laps, races included, in learning, the held-out check, the closure and a run alike; the session kinds that teach an entry gate only which sessions move its learned value. One named exception: race mode reads its upstream levels at its round's push sessions, formed from those sessions' observations only. In each stage race mode is learned before any race's session value of the session levels or the driver levels is formed, and every race observation subtracts that stage's learned race mode (run5 revision §1 (R88)).
- Estimators run once, in the order of their reads, on AI-driven frames, then on human-driven frames with the AI values fixed.
- Learning skips sessions the user excludes, equal-car-performance sessions for car and level entries, and values hidden by realism. Slick values learn from dry laps (the game's current weather below light rain all session so far, no AI-driven car on inters or wets during the lap); wet values are not learned for now (design revision 3, R19, R31).
- Older sessions weigh less: a session's weight × 0.5^(age / half-life), age in days to the newest session learned from; one half-life for AI frames, one for human frames, hyperparameters of the learning pipeline (defaults 365 and 90 days), recorded in each value's provenance; track, car and tyre values unweighted. A value learned under another game version is flagged stale. The run snapshot holds values and spreads as resolved, never widened (design revision 3, R15, R16).
- A session learned before a round named it counts, for each value learned from it, as history only.
- A value shared by several profile types lives in the population profile of the type its estimator declares: the global τ_S and τ_W in the track population (each track holding its own, pulled toward them: R61, 2026-11-23), the AI difficulty slope and the rating slopes in the AI driver population (contract change 2, 2026-11-22). What every driver shares, pooled over AI and human frames, lives in driver defaults, the root of the driver profiles (contract change 3); stop time is not such a value: its levels and jitter are the track's, learned from routine AI stops, and a driver role's stop-level odds say which level its stops take (run5 revision §2.4 (R87); supersedes R14's per-profile stop time).

Details and reasons: `docs/superpowers/specs/2026-11-22-race-model-math.md` §9, `2026-11-20-race-model-profiles-design.md` §9.

## 3. Planning defaults (C62d)

- At a qualifying's end the bridge opens its round with that qualifying, its own basis's practice, the assumptions `carried` and the qualifying's race forecast as the conditions.
- In a race or sprint, the plan committed is the team's last chosen or saved plan on the track at the first frame with the weekend phase decided and the team known, and any plan chosen later; choosing none commits nothing.
