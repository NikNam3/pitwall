#!/usr/bin/env bash
#SBATCH --job-name=pitwall-rebuild
#SBATCH --cpus-per-task=2
#SBATCH --mem-per-cpu=4G
#SBATCH --time=24:00:00
#SBATCH --output=%x-%j.out
# Rebuild every stored session from its recording under the commit's rules version (C61, C90), then a preflight that
# must report 0 stale. Run it after setup.sh of a commit that changes the rules version; chain the checks after it.
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=$HOME/pitwall-data
X=; [ -f "$PITWALL_DATA_DIR/exclude-start-practice.json" ] && X="--exclude $PITWALL_DATA_DIR/exclude-start-practice.json"
cd "$HOME/pitwall"
/usr/bin/time -v node apps/bridge/src/cli/pitwall.ts reprocess
node apps/bridge/src/cli/pitwall.ts profiles check --all $X --preflight
echo "REBUILD DONE"
