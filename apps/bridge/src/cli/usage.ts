/** Printed after `usage:` errors and by `--help`. The first line is pinned by the tests. */
export const USAGE = `usage: pitwall <live|replay|tap|reprocess|import> …

  live [--dev]              listen for the game's UDP telemetry, record it and serve the topics
  replay <file> [--realtime] [--paused] [--speed n] [--at-lap n | --at-time ms] [--dev]
                            serve a .pwrec.gz recording; its basis is read from the data dir's database,
                            the replayed session is not stored; --realtime keeps the recorded pace
                            --paused starts paused, --speed sets the playback factor (1 = recorded pace),
                            --at-lap / --at-time jump there before the server reports it is listening
                            --dev publishes per-calculator compute times (dev.calcStats) and the catalogue (dev.catalogue)
  dev --replay <file> [--at-lap n | --at-time ms]
                            replay and restart the bridge at the same moment when its source changes
  tap <topic> [--carId n] [--url ws://…] [--feed id]
                            print the messages of one topic as JSON lines
  reprocess [--weekend id] [--workers n]
                            rebuild the database from the recordings (one weekend, or all), n at once on worker
                            threads (a whole number ≥ 1, default 1); the same database at any n
  import <file>             copy a recording into the data directory and process it
  where <unit> | --topic <name> [--catalogue <file>]
                            print the folders, files and links of a unit, or who binds and reads a topic
                            (reads catalogue.generated.json, written by pnpm gen)
  scan-situations [dir]     run steps 0-2 over every recording of dir (default PITWALL_FIXTURES_DIR) and print each
                            sub-machine's transitions with their counts, the declared ones never seen and the undeclared
                            ones (exit code 1 on those); with --warnings: each penalty of the player car with the
                            warnings count and corner-cutting count of its warned span
  score <file> [--json <out.json>] [--compare <old.json>] [--profiles <snapshots.json>]
        [--defaults <estimatorId>[,…]] [--leave-out-learn [--exclude <file>]] [--predictive-races n]
                            reprocess a recording (its sidecars included) and print the forecast-score tables: each
                            experiment and each forecast horizon, AI and human; --json writes the report without its
                            cases, --compare prints each number beside the old one with its change; --profiles runs
                            the file's run snapshots in place of the recording's, from where its slots are known;
                            --defaults sets the named estimators' entries back to their declared defaults;
                            --leave-out-learn learns from every other round's stored sessions first and runs on that,
                            without the sessions --exclude lists ({ sessions: [{ sessionUid, weekendId }] });
                            --predictive-races n draws n races per forecast case for the coverage rows, for this call
                            only (in place of the recording's own forecast-score config);
                            the session's final association (its correction) applies; recorded association
                            decisions still apply from their frame on; stores nothing
  strategy <file> --at-lap n [--car id] [--runs n] [--json <out.json>]
                            reprocess a recording up to the frame the car (default: the player car) completes lap n
                            and print per our car the strategy job's ranked plans with their metadata; --runs n runs
                            n scenarios per candidate for this call only (the strategy config's n0, with its cap
                            maxScenarioPolicies lifted: the run takes as long as it needs); --json writes the
                            output; stores nothing
  drivers                   list the persons with their profile entries, then the human seats without a link
  drivers add <person> --name "<display name>"
                            add a person (kebab-case id)
  drivers link <team> <raceNumber> <person>
                            link a seat (team name or id, race number) to a person, for every session's human frames
  drivers unlink <team> <raceNumber>
                            remove the seat's link
  drivers exclude <person> <session>
                            leave one session out of the person's profile
  drivers override <person> <key> <value>
                            set one entry of the person's profile by hand
  drivers show <person>     each entry with laps, sessions, age and every linked session's own value
                            <session> is <sessionUid>/<weekendId>/<feedCar>; with a running bridge an edit goes to
                            it and the list reads its topics; show needs the bridge stopped
  basis [--feed id]         print the feed's basis of a running bridge: per kind each session with its date, the plan
  basis choose --practice <session>|none [--practice <session> …] --qualifying <session>|none [--plan <id|name>|none]
                            choose the feed's basis (and its plan; without --plan the plan stays)
  plans [--feed id]         list the team's saved plans of a running bridge's open planning round
  plans open --qualifying <session> [--team n] [--practice <session>|none …] [--laps n --sets carried|fresh [--race-length <setting>]]
                            open a planning round on a qualifying and a practice basis, with its race assumptions;
                            <setting> is veryShort, short, medium, mediumLong, long or full (without it: not entered)
                            <session> is <sessionUid>/<weekendId>; --feed defaults to the bridge's only feed
  profiles check <estimatorId> [--leave session|round] [--track id] [--from-neutral] [--json <out.json>] [--against <today.json>] [--preflight] [--exclude <list.json>]
  profiles check --all [--leave session|round] [--track id] [--from-neutral] [--json <out.json>] [--threads n] [--max-folds n] [--preflight] [--exclude <list.json>]
                            --threads n: the folds on n worker threads (default 1); --max-folds n: the full chain, then the first n folds;
                            --preflight: no fit, what it would read and run; exit 1 when a session is stale or none is complete;
                            --exclude <list.json>: { sessions: [{ sessionUid, weekendId }] } left out, as if not stored
  profiles learn [--from-neutral] [--json <out.json>] [--exclude <list.json>]
                            fit every estimator over the complete stored sessions; saves nothing
  profiles closure [--track id] [--json <out.json>] [--threads n] [--max-folds n] [--exclude <list.json>]   the closure check, leave-round-out, per window kind and track and per race-length setting (--threads: its folds on n worker threads, default 1; --max-folds: only the first n rounds; one progress line per fold on stderr); stores and publishes nothing
                            the held-out check of one estimator over the complete stored sessions; stores and publishes nothing
  migrate seat-links --data-dir <path> [--apply]
                            turn the person files' seat links into person profiles, one correction per stored session
                            and linked human seat, and per-profile exclusions; without --apply it prints the plan and
                            writes nothing; takes only a check copy (check-data.marker), never PITWALL_DATA_DIR or the
                            default data dir, and never beside a running bridge

The WebSocket server listens on 127.0.0.1 only. Ports, the UDP bind address and the data directory
come from PITWALL_WS_PORT, PITWALL_UDP_PORT, PITWALL_UDP_HOST (default 0.0.0.0) and PITWALL_DATA_DIR.`;

/** The command line was used wrongly (a missing argument); the CLI prints the message and the usage. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}
