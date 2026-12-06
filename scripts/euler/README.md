# Running the held-out check on ETH Euler

The full `profiles check --all` (271 folds, each its own exact chain run, ~19 GB peak at 46 threads) runs on Euler only, never on the laptop. Student share: one node, up to 48 cores, ~120 GB, time limits 24 h / 120 h.

Commit to copy: `f8943677` (race-model/integ, CHECKSPEED merged and reviewed 2026-11-28). Preflight on the laptop: 271/271 sessions complete, 0 stale, rules version `e82b1ec1`.

## 1. Laptop: copy code and data

First `scripts/euler/local-smoke.sh <checkout>` (~12 min): the chain on 14 small recordings (rebuild with 4 workers, check plain and from-neutral with 2 folds each, closure, one thread), so a crash every dataset hits shows before Euler. A failure only the full data reaches still needs the Euler smoke.

```sh
scripts/euler/pack.sh <ethz-user> <commit>     # git archive of that commit + the check data without the recordings (~230 MB: the stored logs and the sidecars) to ~/pitwall-data
```

## 2. Euler login node: set up (once per commit)

```sh
ssh <ethz-user>@euler.ethz.ch
tar xzf pitwall-<sha>.tar.gz
bash pitwall-<sha>/scripts/euler/setup.sh <sha>
```

`setup.sh` installs Node 22 into `~/opt/node` (no module needed), pnpm through corepack, runs `pnpm install` and `pnpm gen`, checks the `better-sqlite3` binding (builds it with the gcc module if the prebuilt download failed) and points `~/pitwall` at the commit. It runs no computation: the login node only installs.

## 3. Smoke job (always first, ~2 h, 4 cores)

```sh
sbatch ~/pitwall/scripts/euler/smoke.sbatch
squeue -u $USER                 # state
tail -f pitwall-smoke-<jobid>.out
```

It stops at the first failing step:
1. the check and learn test suites on Euler;
2. `--preflight`: rules version, sessions, folds, threads; exits 1 when a session would need a rebuild (the data was copied without a current log);
3. and 4. `check --all --max-folds 2` on 1 and on 2 threads (full chain + 2 folds), timed with `/usr/bin/time -v`;
5. `verify-smoke.ts`: the two reports' rows are identical; prints wall time, peak RSS and a suggested `THREADS`.

Send the supervisor the whole `pitwall-smoke-<jobid>.out` and `~/pitwall-out/smoke-<jobid>/`.

## 4. Full check (after a clean smoke)

```sh
sbatch --export=ALL,THREADS=<from smoke>,MODE=plain        ~/pitwall/scripts/euler/check.sbatch
sbatch --export=ALL,THREADS=<from smoke>,MODE=from-neutral --dependency=afterok:<first jobid> ~/pitwall/scripts/euler/check.sbatch
```

The progress lines on stderr (`fold i/N … s rss … MB`) land in `pitwall-check-<jobid>.out`. Results: `~/pitwall-out/check-<mode>-<jobid>/check-all.json`; copy back with `scp -r <ethz-user>@euler.ethz.ch:pitwall-out/check-* .`.

## When the rules version changed (a rebuild first)

The commit's preflight reports stale sessions: rebuild on Euler (needs the recordings there), then chain the jobs:

```sh
WITH_RECORDINGS=1 scripts/euler/pack.sh <ethz-user> <commit>     # laptop: sends only recordings not there yet
# Euler login node:
tar xzf pitwall-<sha>.tar.gz && bash pitwall-<sha>/scripts/euler/setup.sh <sha>
R=$(sbatch --parsable ~/pitwall/scripts/euler/rebuild.sbatch)
S=$(sbatch --parsable --dependency=afterok:$R ~/pitwall/scripts/euler/smoke.sbatch)
P=$(sbatch --parsable --dependency=afterok:$S --export=ALL,THREADS=46,MODE=plain ~/pitwall/scripts/euler/check.sbatch)
N=$(sbatch --parsable --dependency=afterok:$P --export=ALL,THREADS=46,MODE=from-neutral ~/pitwall/scripts/euler/check.sbatch)
sbatch --dependency=afterany:$N ~/pitwall/scripts/euler/closure.sbatch    # the closure check on 46 threads, after the checks (the student share's 48 CPUs)
```

Every job passes `--exclude <data>/exclude-start-practice.json` when that file is in the data dir. The rebuild runs `reprocess --workers` with one worker thread per CPU it asks for (16; `--export=ALL,WORKERS=n` to change), about 0.6 GB per worker since REBUILDLEAN (a replay runs no feature).

## Time limits, memory and the queue

Our fairshare decays with a 21-day half-life (`PriorityDecayHalfLife`), and fairshare outweighs everything else in the priority, so after a few chains our jobs sit at priority 1 and start only when the scheduler backfills them into gaps. Short limits backfill sooner: each job asks for about 1.5–2× its last run (rebuild 2 h for an estimated ~1 h since REBUILDLEAN, smoke 3 h for ~1:40, check 2:30 for ~1:10, closure 3 h for a first threaded run). If a job's real time grows, raise its `--time` with it; a waiting job's limit can be lowered without resubmitting it (`scontrol update JobId=<id> TimeLimit=hh:mm:ss`).

Euler bills a job by its requested memory (about 4,341 units per GB-second; a core costs no more than 1 GB), so memory requests follow measured peaks (`sacct -j <id> --format=MaxRSS`, `time -v` in the job's `.err`), Dec 2026: rebuild 75 GB at 32 workers before REBUILDLEAN, ~0.6 GB per worker after → 1G per CPU at 16; check 17–19 GB at 46 threads → 1G per CPU; smoke 1.9 GB → 1G per CPU. A waiting job's memory can be lowered in place (`scontrol update JobId=<id> MinMemoryCPU=<MB>`).
