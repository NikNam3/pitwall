#!/usr/bin/env bash
# Laptop side, before every pack: a stripped-down run of the Euler chain on a few small rounds (~330 MB of
# recordings, tracks 13 and 15), so a crash every dataset hits shows here in minutes, not after hours on Euler.
# One thread, 4 rebuild workers: a test run, not the full check (which runs on Euler only).
# usage: scripts/euler/local-smoke.sh [checkout to run, default this one]
set -euo pipefail
R=$(git -C "$(dirname "$0")/../.." rev-parse --show-toplevel)
C=$(cd "${1:-$R}" && pwd)
SRC=$R/.superpowers/sdd/2026-11-22-race-model/check-data
D=${LOCAL_SMOKE_DIR:-$HOME/.cache/pitwall-local-smoke}
# the rounds: every recording of these weekends but the excluded start practice (track 13: practice, qualifying, races of 2026-11-06 and 2026-11-10;
# track 15: three two-race weekends of 2026-11-17/18), each with its sidecars
WEEKENDS=(4283270133 1231189886 3607972319 3096046341 3988138887 3025857561 954026825 1367118685)
rm -rf "$D" && mkdir -p "$D/recordings"
for d in basis calibration drivers plans; do [ -d "$SRC/$d" ] && cp -r "$SRC/$d" "$D/"; done
# a recording belongs to a weekend by its stored session (pitwall.db); better-sqlite3 resolves from the bridge package
(cd "$C/apps/bridge" && node --input-type=module -e '
  import Database from "better-sqlite3";
  import fs from "node:fs";
  const [dbPath, exPath, ...ws] = process.argv.slice(1);
  const db = new Database(dbPath, { readonly: true });
  const ex = new Set(JSON.parse(fs.readFileSync(exPath, "utf8")).sessions.map((s) => `${s.sessionUid}/${s.weekendId}`));
  const rows = db.prepare(`select session_uid u, weekend_id w, pwrec_path p from sessions where weekend_id in (${ws.map(() => "?").join(",")})`).all(...ws);
  const keep = new Set(rows.filter((r) => !ex.has(`${r.u}/${r.w}`)).map((r) => r.p.replace(/.*\/recordings\//, "")));
  for (const p of keep) console.log(p);
' "$SRC/pitwall.db" "$SRC/exclude-start-practice.json" "${WEEKENDS[@]}") > "$D/list.txt"
while read -r f; do cp "$SRC/recordings/$f"* "$D/recordings/"; done < "$D/list.txt"
echo "local smoke: $(wc -l < "$D/list.txt") recordings, $(du -sh "$D/recordings" | cut -f1), code $C"
export PITWALL_DATA_DIR=$D
P="node apps/bridge/src/cli/pitwall.ts"
cd "$C"
step() { local name=$1; shift; local t0=$SECONDS; echo "== $name"; "$@" > "$D/$name.log" 2>&1 || { tail -30 "$D/$name.log"; echo "LOCAL SMOKE FAILED at $name ($((SECONDS - t0)) s): $D/$name.log"; exit 1; }; echo "   ok, $((SECONDS - t0)) s"; }
step rebuild $P reprocess --workers 4
step preflight $P profiles check --all --preflight
step check-plain $P profiles check --all --max-folds 2 --threads 1 --json "$D/check-plain.json"
step check-from-neutral $P profiles check --all --from-neutral --max-folds 2 --threads 1 --json "$D/check-from-neutral.json"
step closure $P profiles closure --json "$D/closure.json"
echo "LOCAL SMOKE OK ($SECONDS s): $D"
