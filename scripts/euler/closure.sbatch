#!/usr/bin/env bash
#SBATCH --job-name=pitwall-closure
#SBATCH --cpus-per-task=2
#SBATCH --mem-per-cpu=8G
#SBATCH --time=24:00:00
#SBATCH --output=%x-%j.out
# The closure check (race model Plan 2 Task X1): leave-round-out, per window kind and track and per race-length setting.
# One fold per round, in this process (no --threads yet: ~20 min per fold on one core). Independent of the held-out
# checks: chain it after the smoke run, in parallel with them. Needs `profiles closure --exclude` (race-model/euler
# after CHECKEARLY).
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
O=$HOME/pitwall-out/closure-$SLURM_JOB_ID; mkdir -p "$O"
/usr/bin/time -v node apps/bridge/src/cli/pitwall.ts profiles closure $X --json "$O/closure.json" > "$O/closure.txt" 2> >(tee "$O/closure.err" >&2)
echo "CLOSURE DONE: $O"
