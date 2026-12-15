#!/usr/bin/env bash
#SBATCH --job-name=pitwall-score
#SBATCH --cpus-per-task=32
#SBATCH --mem-per-cpu=2G
#SBATCH --time=24:00:00
#SBATCH --output=%x-%j.out
# Scores the stored races (`score-races.ts`) on main (~/pitwall-main) and on the switch (~/pitwall), so every switch
# number stands beside main's (`--compare`). Main's score job reads no learned profile and no stored session, so main
# runs plain; the switch learns from every other round first (`--leave-out-learn`, without the excluded sessions) and
# draws RACES races per forecast case. Needs the stored sessions current under the switch's rules version (rebuild.sbatch).
#   smoke first:  sbatch --cpus-per-task=4 --mem-per-cpu=4G --time=24:00:00 --export=ALL,SMOKE=1 ~/pitwall/scripts/euler/score.sbatch
#                 the shortest and the biggest recording, one after the other: wall time and peak RSS per score (*.err)
#   then:         sbatch --export=ALL,PAR=<races at once>,RACES=<n> ~/pitwall/scripts/euler/score.sbatch
# PAR: a score runs on ~2 threads (the replay, then its job's worker). The time, memory and PAR defaults are guesses
# until the smoke has measured them. Main's reports are kept per commit and not run again (~/pitwall-out/score-main-<sha>).
set -euo pipefail
export PATH=$HOME/opt/node/bin:$PATH PITWALL_DATA_DIR=${PITWALL_DATA_DIR:-$HOME/pitwall-data}
export NODE_OPTIONS=--max-old-space-size=12288
export SW=${SW:-$HOME/pitwall} MAIN=${MAIN:-$HOME/pitwall-main} RACES=${RACES:-100}
JOB=${SLURM_JOB_ID:-local}; BASE=$HOME/pitwall-out/score-main-$(basename "$(readlink -f "$MAIN")")
export O=$HOME/pitwall-out/score-$JOB; mkdir -p "$O/main" "$O/switch" "$BASE"; export BASE
export X="$PITWALL_DATA_DIR/exclude-start-practice.json"
[ -f "$X" ] || { echo "no $X: the learning would include the start practice"; exit 1; }
# Track files: the recordings' sidecars are older than `pitLaneLossMs` (2026-12-11), without which the switch has no pit
# lane loss, so no starting point and no case on a track no other round teaches. Moved aside (this copy only), score and
# learning load each checkout's committed file, as for a recording without a sidecar (C62b).
mkdir -p "$PITWALL_DATA_DIR/track-sidecars"
find "$PITWALL_DATA_DIR/recordings" -maxdepth 1 -name '*.track.json' -exec mv -t "$PITWALL_DATA_DIR/track-sidecars" {} +
echo "track sidecars moved aside: $(find "$PITWALL_DATA_DIR/track-sidecars" -name '*.track.json' | wc -l)"
echo "switch $(readlink -f "$SW"), main $(readlink -f "$MAIN"), $RACES drawn races per case"
# every stored session current (a stale one would be rebuilt by each score at once); exits 1 otherwise
(cd "$SW" && node apps/bridge/src/cli/pitwall.ts profiles check --all --exclude "$X" --preflight > "$O/preflight.txt") || { grep -v "not stored" "$O/preflight.txt" | tail -5; echo "SCORE: run rebuild.sbatch first"; exit 1; }
node "$SW/scripts/euler/score-races.ts" "$PITWALL_DATA_DIR" > "$O/races.txt"
P=${PAR:-$((${SLURM_CPUS_PER_TASK:-2} / 2))}
if [ "${SMOKE:-0}" = 1 ]; then sed -n '1p;$p' "$O/races.txt" | tac > "$O/smoke.txt"; mv "$O/smoke.txt" "$O/races.txt"; P=1; fi
score_one() {
  set -euo pipefail
  local f=$1 n; n=$(basename "$f" .pwrec.gz); local t0=$SECONDS
  if [ ! -s "$BASE/$n.json" ]; then
    (cd "$MAIN" && /usr/bin/time -v node apps/bridge/src/cli/pitwall.ts score "$f" --json "$BASE/$n.part" > "$BASE/$n.txt" 2> "$BASE/$n.err") || { echo "FAILED main $n: $BASE/$n.err"; return 1; }
    mv "$BASE/$n.part" "$BASE/$n.json"
  fi
  cp "$BASE/$n.json" "$O/main/$n.json"
  local t1=$SECONDS
  (cd "$SW" && /usr/bin/time -v node apps/bridge/src/cli/pitwall.ts score "$f" --leave-out-learn --exclude "$X" --predictive-races "$RACES" --json "$O/switch/$n.json" --compare "$O/main/$n.json" > "$O/switch/$n.txt" 2> "$O/switch/$n.err") || { echo "FAILED switch $n: $O/switch/$n.err"; return 1; }
  echo "ok $n  main $((t1 - t0)) s, switch $((SECONDS - t1)) s, switch peak rss $(awk '/Maximum resident/ { printf "%.1f GB", $NF / 1048576 }' "$O/switch/$n.err")"
}
export -f score_one
rc=0; xargs -a "$O/races.txt" -d '\n' -P "$P" -I{} bash -c 'score_one "$1"' _ {} || rc=1
node "$SW/scripts/euler/score-summary.ts" "$O" | tee "$O/summary.txt" || rc=1
[ "$rc" = 0 ] && echo "SCORE DONE: $O" || { echo "SCORE FAILED: $O"; exit 1; }
