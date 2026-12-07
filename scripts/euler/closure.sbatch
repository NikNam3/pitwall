#!/usr/bin/env bash
#SBATCH --job-name=pitwall-closure
#SBATCH --cpus-per-task=40
#SBATCH --mem-per-cpu=512M
#SBATCH --time=01:00:00
#SBATCH --output=%x-%j.out
# The closure check (race model Plan 2 Task X1): leave-round-out, per window kind and track and per race-length setting.
# One fold per round, on --threads worker threads (CLOSURETHREADS, race-model/euler c45a02d4 or later); THREADS defaults
# to the CPUs asked for. Measured (job 23838963, 62 sessions): 38 folds = rounds held out, ~19-22 min each, 26 min on 46
# threads, peak RSS 14.4 GB (~0.37 GB per busy thread): 40 CPUs x 512M, 1 h. More rounds than CPUs: raise both.
# Chain it after the from-neutral check (the student share's 48 CPUs).
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
O=$HOME/pitwall-out/closure-$SLURM_JOB_ID; mkdir -p "$O"
/usr/bin/time -v node apps/bridge/src/cli/pitwall.ts profiles closure $X --threads "${THREADS:-$SLURM_CPUS_PER_TASK}" --json "$O/closure.json" > "$O/closure.txt" 2> >(tee "$O/closure.err" >&2)
echo "CLOSURE DONE: $O"
