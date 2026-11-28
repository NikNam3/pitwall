#!/usr/bin/env bash
# Laptop side: copy the code (one commit, no node_modules) and the check data to Euler.
# usage: scripts/euler/pack.sh <ethz-user> [commit, default race-model/integ]
set -euo pipefail
U=$1; C=${2:-race-model/integ}
R=$(git -C "$(dirname "$0")/../.." rev-parse --show-toplevel)
D=$R/.superpowers/sdd/2026-11-22-race-model/check-data
SHA=$(git -C "$R" rev-parse --short "$C")
git -C "$R" archive --format=tar.gz --prefix="pitwall-$SHA/" "$C" > "/tmp/pitwall-$SHA.tar.gz"
scp "/tmp/pitwall-$SHA.tar.gz" "$U@euler.ethz.ch:"
# the check reads the stored logs (pitwall.db) and the recordings' sidecars (track file, config, basis), never the
# recordings themselves (preflight: 0 stale, nothing to rebuild), so the 5 GB of .pwrec.gz stay home
rsync -a --info=progress2 --exclude='*.pwrec.gz' "$D/" "$U@euler.ethz.ch:pitwall-data/"
echo "$D/recordings/" > /tmp/pitwall-data-origin && scp /tmp/pitwall-data-origin "$U@euler.ethz.ch:pitwall-data/ORIGIN" && rm /tmp/pitwall-data-origin
rm "/tmp/pitwall-$SHA.tar.gz"
echo "copied commit $SHA and the check data; on Euler run: bash pitwall-$SHA/scripts/euler/setup.sh $SHA (after unpacking, see README)"
