# Running the held-out check on ETH Euler

The full `profiles check --all` (271 folds, each its own exact chain run, ~2.4 GB per thread) runs on Euler only, never on the laptop. Student share: one node, up to 48 cores, ~120 GB, time limits 24 h / 120 h.

Commit to copy: `f8943677` (race-model/integ, CHECKSPEED merged and reviewed 2026-11-28). Preflight on the laptop: 271/271 sessions complete, 0 stale, rules version `e82b1ec1`.

## 1. Laptop: copy code and data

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
