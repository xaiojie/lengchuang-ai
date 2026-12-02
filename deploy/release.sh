#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
target=${LC_SSH_HOST:-sub2api-US}
base=/srv/lengchuang-ai
service=${1:-}
tag=${2:-}
if [[ $# != 2 || $service != web || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$ || ! $target =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
  echo "Usage: deploy/release.sh web <new-release-tag>" >&2; exit 2
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

test -s .next/standalone/server.js && test -s .next/standalone/.next/BUILD_ID && test -d .next/static
mkdir -p "$tmp/app/.next/static" "$tmp/app/public"
# Install server modules from the lock on Linux. The compiled routes and browser assets are portable.
rsync -a --exclude='/node_modules/' --exclude='.env*' --exclude='.dev.vars*' --exclude='*.pem' --exclude='.DS_Store' .next/standalone/ "$tmp/app/"
rsync -a .next/static/ "$tmp/app/.next/static/"
rsync -a --exclude='.DS_Store' public/ "$tmp/app/public/"
mkdir -p "$tmp/app/docker/sandbox-base/template"
rsync -a --exclude='.DS_Store' --exclude='node_modules/' docker/sandbox-base/template/ "$tmp/app/docker/sandbox-base/template/"
cp package.json package-lock.json "$tmp/"
cp deploy/Web.Dockerfile "$tmp/Dockerfile"
mkdir -p "$tmp/app/scripts" "$tmp/app/db/mysql"
cp scripts/migrate-mysql.mjs scripts/mysql-maintenance.mjs scripts/verify-migration-state.mjs "$tmp/app/scripts/"
cp db/connection.mjs db/legacy-threads.mjs "$tmp/app/db/"
cp db/mysql/*.sql "$tmp/app/db/mysql/"
cp scripts/verify-server-backup.sh "$tmp/app/scripts/"

dest="$base/releases/$tag/$service"
ssh -o BatchMode=yes "$target" "set -eu; docker_name='lengchuang-${service}:${tag}'; if docker image inspect \"\$docker_name\" >/dev/null 2>&1; then echo 'Choose a new release tag or activate the existing image.' >&2; exit 1; fi; install -d -m 700 '$base/deploy' '$base/releases/$tag'; mkdir -m 700 '$dest'"
rsync -a deploy/ "$target:$base/releases/$tag/deploy/"
ssh -o BatchMode=yes "$target" "install -d -m 700 '$base/releases/$tag/services/app-runtime' '$base/releases/$tag/public'"
rsync -a public/lc-app-frame-v1.js "$target:$base/releases/$tag/public/"
rsync -a --exclude='__pycache__' --exclude='*.pyc' --exclude='.DS_Store' services/app-runtime/ "$target:$base/releases/$tag/services/app-runtime/"
rsync -az "$tmp/" "$target:$dest/"

ssh -o BatchMode=yes "$target" "set -eu; docker build --memory=850m --cpu-period=100000 --cpu-quota=150000 -t 'lengchuang-$service:$tag' '$dest' >'$base/releases/$tag/$service-build.log' 2>&1 || { tail -20 '$base/releases/$tag/$service-build.log'; exit 1; }"

if [[ ${LC_BUILD_ONLY:-0} == 1 ]]; then
  echo "Built $service $tag. The active service continues running."
else
  ssh -o BatchMode=yes "$target" "bash '$base/releases/$tag/deploy/activate.sh' '$service' '$tag'"
fi
