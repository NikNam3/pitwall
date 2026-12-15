#!/usr/bin/env bash
# Euler LOGIN node, once per commit: Node 22 in ~/opt, pnpm through corepack, install, generated files.
# usage: bash ~/pitwall-<sha>/scripts/euler/setup.sh <sha> [link, default pitwall]: ~/<link> points at the commit
# (score.sbatch reads main's checkout at ~/pitwall-main)
set -euo pipefail
SHA=$1; LINK=${2:-pitwall}; NODE=v22.22.2
cd "$HOME"
if [ ! -x "$HOME/opt/node/bin/node" ]; then
  mkdir -p opt && cd opt
  curl -fsSLO "https://nodejs.org/dist/$NODE/node-$NODE-linux-x64.tar.xz"
  tar xf "node-$NODE-linux-x64.tar.xz" && mv "node-$NODE-linux-x64" node && rm "node-$NODE-linux-x64.tar.xz"
  cd "$HOME"
fi
export PATH=$HOME/opt/node/bin:$PATH
corepack enable --install-directory "$HOME/opt/node/bin"
cd "$HOME/pitwall-$SHA"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
pnpm install --frozen-lockfile
# better-sqlite3 needs its native binding; if the prebuilt download failed, build it:
node -e "require('./apps/bridge/node_modules/better-sqlite3')(':memory:')" 2>/dev/null || { module load stack gcc python 2>/dev/null || true; pnpm -r rebuild better-sqlite3; }
node -e "require('./apps/bridge/node_modules/better-sqlite3')(':memory:'); console.log('better-sqlite3 ok')"
pnpm -s gen
# the stored sessions name their recordings by the laptop's absolute path; the sidecars are read beside it: point them here
node -e "
const D = require('./apps/bridge/node_modules/better-sqlite3');
const from = require('fs').readFileSync(process.env.HOME + '/pitwall-data/ORIGIN', 'utf8').trim();
const to = process.env.HOME + '/pitwall-data/recordings/';
const d = new D(process.env.HOME + '/pitwall-data/pitwall.db');
const n = d.prepare('UPDATE sessions SET pwrec_path = ? || substr(pwrec_path, ?) WHERE substr(pwrec_path, 1, ?) = ?').run(to, from.length + 1, from.length, from).changes;
const left = d.prepare('SELECT count(*) c FROM sessions WHERE pwrec_path IS NOT NULL AND substr(pwrec_path, 1, ?) != ?').get(to.length, to).c;
console.log('recording paths moved: ' + n + ', not under ' + to + ': ' + left);
if (left > 0) process.exit(1);
"
ln -sfn "$HOME/pitwall-$SHA" "$HOME/$LINK"
echo "setup done: ~/$LINK -> pitwall-$SHA, node $(node -v), pnpm $(pnpm -v). Next: sbatch ~/pitwall/scripts/euler/smoke.sbatch"
