#!/usr/bin/env bash
#SBATCH --job-name=pitwall-rebuild
#SBATCH --cpus-per-task=32
#SBATCH --mem-per-cpu=2800M
#SBATCH --time=06:00:00
#SBATCH --output=%x-%j.out
# Rebuild every stored session from its recording under the commit's rules version (C61, C90), then a preflight that
# must report 0 stale. Run it after setup.sh of a commit that changes the rules version; chain the checks after it.
# --workers (C61 offline exception): one replay per worker thread, ~2.2 GB each (REBUILDPAR), the main thread the one
# writer; 32 workers peaked at 75 GB over every recording (Dec 2026); 2800M per CPU (~90 GB) leaves ~20 % headroom. Needs a commit
# with REBUILDPAR (race-model/euler 99635c55 or later).
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
W=${WORKERS:-$SLURM_CPUS_PER_TASK}
/usr/bin/time -v node apps/bridge/src/cli/pitwall.ts reprocess --workers "$W"
node apps/bridge/src/cli/pitwall.ts profiles check --all $X --preflight
echo "REBUILD DONE"
