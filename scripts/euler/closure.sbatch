#!/usr/bin/env bash
#SBATCH --job-name=pitwall-closure
#SBATCH --cpus-per-task=46
#SBATCH --mem-per-cpu=1G
#SBATCH --time=03:00:00
#SBATCH --output=%x-%j.out
# The closure check (race model Plan 2 Task X1): leave-round-out, per window kind and track and per race-length setting.
# One fold per round, on --threads worker threads (CLOSURETHREADS, race-model/euler c45a02d4 or later; ~20 min per fold
# on one core); THREADS defaults to the CPUs asked for. Chain it after the from-neutral check: it takes the 46 CPUs the
# checks use. A first run on the full data: read its per-fold rss lines (stderr) and set memory and time from them.
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
O=$HOME/pitwall-out/closure-$SLURM_JOB_ID; mkdir -p "$O"
/usr/bin/time -v node apps/bridge/src/cli/pitwall.ts profiles closure $X --threads "${THREADS:-$SLURM_CPUS_PER_TASK}" --json "$O/closure.json" > "$O/closure.txt" 2> >(tee "$O/closure.err" >&2)
echo "CLOSURE DONE: $O"
