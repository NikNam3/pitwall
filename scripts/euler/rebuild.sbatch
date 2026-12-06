#!/usr/bin/env bash
#SBATCH --job-name=pitwall-rebuild
#SBATCH --cpus-per-task=16
#SBATCH --mem-per-cpu=1G
#SBATCH --time=02:00:00
#SBATCH --output=%x-%j.out
# Rebuild every stored session from its recording under the commit's rules version (C61, C90), then a preflight that
# must report 0 stale. Run it after setup.sh of a commit that changes the rules version; chain the checks after it.
# --workers (C61 offline exception): one replay per worker thread, the main thread the one writer. Since REBUILDLEAN
# (race-model/euler 0c1433cb) a replay runs no feature: ~0.6 GB per worker and ~4.6x less CPU than before (local smoke
# data, 4 workers: 2.4 GB, 581 s CPU vs 10.3 GB, 2683 s). The wall time is set by the biggest weekend's serial chain
# (its race replayed again once its practice and qualifying replied), so more than ~16 workers buys little.
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
W=${WORKERS:-$SLURM_CPUS_PER_TASK}
/usr/bin/time -v node apps/bridge/src/cli/pitwall.ts reprocess --workers "$W"
node apps/bridge/src/cli/pitwall.ts profiles check --all $X --preflight
echo "REBUILD DONE"
