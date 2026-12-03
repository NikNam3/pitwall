#!/usr/bin/env bash
#SBATCH --job-name=pitwall-check
#SBATCH --cpus-per-task=46
#SBATCH --mem-per-cpu=2000M
#SBATCH --time=24:00:00
#SBATCH --output=%x-%j.out
# The full held-out check. usage: sbatch --export=ALL,THREADS=40,MODE=plain|from-neutral check.sbatch
# THREADS from the smoke run: floor(110 GB / peak RSS per fold), at most 48.
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
# the sessions left out of learning and the check (the start practice of 2026-11-06), when the list is there
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
T=${THREADS:-40}; M=${MODE:-plain}; F=; [ "$M" = from-neutral ] && F=--from-neutral
O=$HOME/pitwall-out/check-$M-$SLURM_JOB_ID; mkdir -p "$O"
P="node apps/bridge/src/cli/pitwall.ts profiles check --all $X $F --threads $T"
$P --preflight --json "$O/preflight.json"
/usr/bin/time -v $P --json "$O/check-all.json" 2> >(tee "$O/check.err" >&2)
echo "CHECK DONE: $O"
