#!/usr/bin/env bash
# Euler LOGIN node, once per commit: Node 22 in ~/opt, pnpm through corepack, install, generated files.
# usage: bash ~/pitwall-<sha>/scripts/euler/setup.sh <sha>
set -euo pipefail
SHA=$1; NODE=v22.22.2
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
node -e "require('better-sqlite3')(':memory:')" 2>/dev/null || { module load stack gcc python 2>/dev/null || true; pnpm rebuild better-sqlite3; }
node -e "require('better-sqlite3')(':memory:'); console.log('better-sqlite3 ok')"
pnpm -s gen
ln -sfn "$HOME/pitwall-$SHA" "$HOME/pitwall"
echo "setup done: ~/pitwall -> pitwall-$SHA, node $(node -v), pnpm $(pnpm -v). Next: sbatch ~/pitwall/scripts/euler/smoke.sbatch"
