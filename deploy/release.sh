#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
target=${LC_SSH_HOST:-sub2api-US}
base=/srv/lengchuang-ai
service=${1:-}
tag=${2:-}
if [[ $# != 2 || ! $service =~ ^(runner|web)$ || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ || ! $target =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
  echo "Usage: deploy/release.sh {web|runner} <new-release-tag>" >&2; exit 2
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ $service == web ]]; then
  test -s .next/standalone/server.js && test -s .next/standalone/.next/BUILD_ID && test -d .next/static
  mkdir -p "$tmp/app/.next/static" "$tmp/app/public"
  # Install server modules from the lock on Linux. The compiled routes and browser assets are portable.
  rsync -a --exclude='/node_modules/' --exclude='.env*' --exclude='.dev.vars*' --exclude='*.pem' --exclude='.DS_Store' .next/standalone/ "$tmp/app/"
  rsync -a .next/static/ "$tmp/app/.next/static/"
  rsync -a --exclude='.DS_Store' public/ "$tmp/app/public/"
  cp package.json package-lock.json "$tmp/"
  cp deploy/Web.Dockerfile "$tmp/Dockerfile"
else
  for file in Dockerfile .dockerignore package.json package-lock.json start.mjs profile.mjs project.mjs access.mjs models.json local-broker.mjs editor-proxy.mjs; do
    cp "services/harness/$file" "$tmp/"
  done
fi
dest="$base/releases/$tag/$service"
ssh -o BatchMode=yes "$target" "set -eu; if docker image inspect 'lengchuang-$service:$tag' >/dev/null 2>&1; then echo 'Choose a new release tag or activate the existing image.' >&2; exit 1; fi; install -d -m 700 '$base/deploy' '$base/releases/$tag'; mkdir -m 700 '$dest'"
rsync -a deploy/ "$target:$base/deploy/"
rsync -az "$tmp/" "$target:$dest/"
ssh -o BatchMode=yes "$target" "set -eu; docker build --memory=850m --cpu-period=100000 --cpu-quota=150000 -t 'lengchuang-$service:$tag' '$dest' >'$base/releases/$tag/$service-build.log' 2>&1 || { tail -20 '$base/releases/$tag/$service-build.log'; exit 1; }"
if [[ $service == runner ]]; then
  ssh -o BatchMode=yes "$target" "docker run --rm -i --init --network none --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --memory 600m --pids-limit 100 --cpus 2 --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m,mode=1777 --tmpfs /fixture:rw,nosuid,nodev,noexec,size=32m,uid=1000,gid=1000,mode=0700 --entrypoint node 'lengchuang-runner:$tag' --input-type=module <'$base/deploy/verify-runner.mjs'"
fi
if [[ ${LC_BUILD_ONLY:-0} == 1 ]]; then
  echo "Built $service $tag. The active service continues running."
else
  ssh -o BatchMode=yes "$target" "bash '$base/deploy/activate.sh' '$service' '$tag'"
fi
