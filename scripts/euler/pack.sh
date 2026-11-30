#!/usr/bin/env bash
# Laptop side: copy the code (one commit, no node_modules) and the check data to Euler.
# usage: scripts/euler/pack.sh <ethz-user> [commit, default race-model/integ]
set -euo pipefail
U=$1; C=${2:-race-model/integ}
R=$(git -C "$(dirname "$0")/../.." rev-parse --show-toplevel)
D=$R/.superpowers/sdd/2026-11-22-race-model/check-data
SHA=$(git -C "$R" rev-parse --short "$C")
# the commit's code, plus this checkout's scripts/euler (the scripts live on main, the code on the commit named)
git -C "$R" archive --format=tar --prefix="pitwall-$SHA/" "$C" > "/tmp/pitwall-$SHA.tar"
tar --delete -f "/tmp/pitwall-$SHA.tar" "pitwall-$SHA/scripts/euler" 2>/dev/null || true
tar -rf "/tmp/pitwall-$SHA.tar" -C "$R" --transform "s#^#pitwall-$SHA/#" scripts/euler
gzip -f "/tmp/pitwall-$SHA.tar"
scp "/tmp/pitwall-$SHA.tar.gz" "$U@euler.ethz.ch:"
# the check reads the stored logs (pitwall.db) and the recordings' sidecars (track file, config, basis), never the
# recordings themselves (preflight: 0 stale, nothing to rebuild), so the 5 GB of .pwrec.gz stay home
# WITH_RECORDINGS=1 also sends the recordings (rsync sends only those not there yet): needed when Euler rebuilds
if [ "${WITH_RECORDINGS:-0}" = 1 ]; then rsync -a --info=progress2 "$D/" "$U@euler.ethz.ch:pitwall-data/";
else rsync -a --info=progress2 --exclude='*.pwrec.gz' "$D/" "$U@euler.ethz.ch:pitwall-data/"; fi
echo "$D/recordings/" > /tmp/pitwall-data-origin && scp /tmp/pitwall-data-origin "$U@euler.ethz.ch:pitwall-data/ORIGIN" && rm /tmp/pitwall-data-origin
rm "/tmp/pitwall-$SHA.tar.gz"
echo "copied commit $SHA and the check data; on Euler run: bash pitwall-$SHA/scripts/euler/setup.sh $SHA (after unpacking, see README)"
