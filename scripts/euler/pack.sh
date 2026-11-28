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
rsync -a --info=progress2 "$D/" "$U@euler.ethz.ch:pitwall-data/"
rm "/tmp/pitwall-$SHA.tar.gz"
echo "copied commit $SHA and the check data; on Euler run: bash pitwall-$SHA/scripts/euler/setup.sh $SHA (after unpacking, see README)"
