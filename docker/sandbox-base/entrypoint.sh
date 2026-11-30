#!/usr/bin/env bash
set -euo pipefail

mkdir -p /workspace /workspace/data

# Seed starter template only when workspace has no package.json yet.
if [ ! -f /workspace/package.json ]; then
  cp /opt/sandbox-template/package.json /workspace/package.json
  cp /opt/sandbox-template/index.html /workspace/index.html
  cp /opt/sandbox-template/vite.config.ts /workspace/vite.config.ts
  cp /opt/sandbox-template/tsconfig.json /workspace/tsconfig.json
  cp -r /opt/sandbox-template/src /workspace/src
  cp -r /opt/sandbox-template/server /workspace/server
fi

# Share pre-installed node_modules into container writable layer so startup is <1s
# while still allowing `npm install <pkg>` without polluting host bind mounts.
if [ ! -e /workspace/node_modules ]; then
  ln -s /opt/sandbox-template/node_modules /workspace/node_modules
fi

export PATH="/opt/sandbox-template/node_modules/.bin:$PATH"
: > /tmp/dev-server.log

echo "[sandbox] Starting Vite + Express dev servers..." | tee -a /tmp/dev-server.log

# Keep container alive even if user code temporarily crashes Vite or tsx; auto-restart after brief pause.
while true; do
  cd /workspace
  npm run dev >> /tmp/dev-server.log 2>&1 || true
  echo "[sandbox] Dev server exited; restarting in 2s..." >> /tmp/dev-server.log
  sleep 2
done
