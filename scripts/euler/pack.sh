#!/usr/bin/env bash
# Laptop side: copy the code (one commit, no node_modules) and the check data to Euler.
# usage: scripts/euler/pack.sh <ethz-user> [commit, default race-model/integ]
set -euo pipefail
U=$1; C=${2:-race-model/integ}
# EULER_HOST: an ssh alias to use instead (e.g. one with a ControlMaster in ~/.ssh/config)
H=${EULER_HOST:-$U@euler.ethz.ch}
R=$(git -C "$(dirname "$0")/../.." rev-parse --show-toplevel)
# the check data lies in the main checkout, also when this runs from a worktree
D=${CHECK_DATA:-$(dirname "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)")/.superpowers/sdd/2026-11-22-race-model/check-data}
SHA=$(git -C "$R" rev-parse --short "$C")
# the commit's code, plus this checkout's scripts/euler (the scripts live on main, the code on the commit named)
git -C "$R" archive --format=tar --prefix="pitwall-$SHA/" "$C" > "/tmp/pitwall-$SHA.tar"
tar --delete -f "/tmp/pitwall-$SHA.tar" "pitwall-$SHA/scripts/euler" 2>/dev/null || true
tar -rf "/tmp/pitwall-$SHA.tar" -C "$R" --transform "s#^#pitwall-$SHA/#" scripts/euler
gzip -f "/tmp/pitwall-$SHA.tar"
scp "/tmp/pitwall-$SHA.tar.gz" "$H:"
# the check reads the stored logs (pitwall.db) and the recordings' sidecars (track file, config, basis), never the
# recordings themselves (preflight: 0 stale, nothing to rebuild), so the 5 GB of .pwrec.gz stay home
# WITH_RECORDINGS=1 also sends the recordings (rsync sends only those not there yet): needed when Euler rebuilds
# the stored logs (pitwall.db) stay Euler's own once there: Euler's rebuild makes them current, the laptop's copy is
# usually older (a rules version behind) and would make every session stale again; SEND_DB=1 sends it anyway
EX=(); [ "${WITH_RECORDINGS:-0}" = 1 ] || EX+=(--exclude='*.pwrec.gz'); [ "${SEND_DB:-0}" = 1 ] || EX+=(--exclude='pitwall.db*')
rsync -a --info=progress2 "${EX[@]}" "$D/" "$H:pitwall-data/"
echo "$D/recordings/" > /tmp/pitwall-data-origin && scp /tmp/pitwall-data-origin "$H:pitwall-data/ORIGIN" && rm /tmp/pitwall-data-origin
rm "/tmp/pitwall-$SHA.tar.gz"
echo "copied commit $SHA and the check data; on Euler run: bash pitwall-$SHA/scripts/euler/setup.sh $SHA (after unpacking, see README)"
