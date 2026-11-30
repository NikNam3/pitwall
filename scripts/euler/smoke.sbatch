#!/usr/bin/env bash
#SBATCH --job-name=pitwall-smoke
#SBATCH --cpus-per-task=4
#SBATCH --mem-per-cpu=4G
#SBATCH --time=04:00:00
#SBATCH --output=%x-%j.out
# Before any full run: tests pass on Euler, the data needs no rebuild, two folds give identical rows on 1 and 2
# threads, and each fold's time and peak RSS are measured (they size check.sbatch's --threads).
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
# the sessions left out of learning and the check (the start practice of 2026-11-06), when the list is there
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
O=$HOME/pitwall-out/smoke-$SLURM_JOB_ID; mkdir -p "$O"
P="node apps/bridge/src/cli/pitwall.ts profiles check --all $X"
echo "== 1 tests";      if [ "${SKIP_TESTS:-0}" = 1 ]; then echo "skipped (SKIP_TESTS=1)"; else pnpm vitest run apps/bridge/test/profiles/check apps/bridge/test/profiles/learn --maxWorkers=4; fi
echo "== 2 preflight";  $P --preflight --threads 2 --json "$O/preflight.json"
echo "== 3 threads 1";  /usr/bin/time -v $P --max-folds 2 --threads 1 --json "$O/t1.json" 2> >(tee "$O/t1.err" >&2)
echo "== 4 threads 2";  /usr/bin/time -v $P --max-folds 2 --threads 2 --json "$O/t2.json" 2> >(tee "$O/t2.err" >&2)
echo "== 5 verify";     node scripts/euler/verify-smoke.ts "$O/t1.json" "$O/t2.json"
echo "SMOKE OK: $O"
